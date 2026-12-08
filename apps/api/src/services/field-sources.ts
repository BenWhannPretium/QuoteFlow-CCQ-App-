import {
  INTAKE_PROBLEM_CODES,
  INTAKE_SOURCE_FIELDS,
  intakeSourceValue,
  intakeSourceIsEmpty,
  saveSetsIntakeSource,
  type IntakeDraftData,
  type IntakeFieldSource,
  type IntakeFieldSourceInput,
} from '@ccq/contracts';
import type { DbOrTx, IntakeSourceClearedReason } from '@ccq/db';
import {
  clearIntakeFieldSources,
  insertAuditEvent,
  insertIntakeFieldSources,
  listOpenDraftFieldSources,
  listOpenQuoteFieldSources,
  listValueList,
  moveIntakeFieldSourceToQuote,
  type IntakeFieldSourceRow,
} from '@ccq/db/repos';
import { isAgent, type Actor } from '@ccq/domain';

import type { AuditMeta } from '../plugins/audit';

/**
 * MCP-04 (P0-4, `11-mcp-agents-plan.md`): where each assistant-filled intake answer came from.
 *
 * - Only an assistant's save (`actor.channel === 'agent'`) may send `sources`; each names an answer the
 *   same save sets, and a kind from the `intake_source_kind` value list (rule 4).
 * - An answer whose stored value a save changes loses its open source: `edited` when a person changed it,
 *   `replaced` when an assistant did (with a new source, or none). A save that resends an unchanged value
 *   (the wizard's autosave sends the whole draft) clears nothing: the stored values are compared, never
 *   the request.
 * - Submit moves the open rows to the quote; discarding the draft clears them first (`discarded`).
 *
 * Every insert and clear is written to the draft's audit (`entity = 'quote_draft'`, `after.fieldSources`):
 * the save's own row (draft saves are not otherwise audited), the discard's row, or one row at submit.
 */

/** Why a save's `sources` were refused (422), with a JSON pointer to each. */
export class FieldSourceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly errors: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'FieldSourceError';
  }
}

/** An open source as the planner needs it. */
export type OpenSource = Pick<IntakeFieldSourceRow, 'id' | 'fieldKey' | 'itemKey'>;

export interface SourcePlan {
  /** The sources to insert, as given (the note trimmed by the contract). */
  add: IntakeFieldSourceInput[];
  /** The open sources to clear, and why. */
  clear: { id: string; reason: IntakeSourceClearedReason }[];
}

const keyOf = (fieldKey: string, itemKey: string | null | undefined) =>
  `${fieldKey}\u0000${itemKey ?? ''}`;

/** Why one source cannot be stored as given, or null. */
function sourceProblem(
  s: IntakeFieldSourceInput,
  ctx: {
    sent: Partial<IntakeDraftData> | undefined;
    /** The draft as this save leaves it (after FB-12 may have dropped a sub-market). */
    after: IntakeDraftData;
    itemKeys: ReadonlySet<string>;
    kinds: ReadonlySet<string>;
    seen: ReadonlySet<string>;
  },
): { field: 'fieldKey' | 'itemKey' | 'kind'; message: string } | null {
  const field = Object.prototype.hasOwnProperty.call(INTAKE_SOURCE_FIELDS, s.fieldKey)
    ? INTAKE_SOURCE_FIELDS[s.fieldKey]
    : undefined;
  if (!field) {
    return { field: 'fieldKey', message: `There is no intake answer called "${s.fieldKey}"` };
  }
  if (field.level === 'item' && !s.itemKey) {
    return { field: 'itemKey', message: `Say which item "${s.fieldKey}" is for (its key)` };
  }
  if (field.level === 'request' && s.itemKey) {
    return {
      field: 'itemKey',
      message: `"${s.fieldKey}" is answered once for the quote, not per item`,
    };
  }
  if (s.itemKey && !ctx.itemKeys.has(s.itemKey)) {
    return { field: 'itemKey', message: 'The draft has no item with this key' };
  }
  if (!saveSetsIntakeSource(ctx.sent, s.fieldKey, s.itemKey)) {
    return {
      field: 'fieldKey',
      message: `This save does not set "${s.fieldKey}"; send the value with its source`,
    };
  }
  if (intakeSourceIsEmpty(ctx.after, s.fieldKey, s.itemKey)) {
    return {
      field: 'fieldKey',
      message: `This save leaves "${s.fieldKey}" empty; a source is only for a value`,
    };
  }
  if (!ctx.kinds.has(s.kind)) {
    return {
      field: 'kind',
      message: `"${s.kind}" is not a source kind (${[...ctx.kinds].join(', ')})`,
    };
  }
  if (ctx.seen.has(keyOf(s.fieldKey, s.itemKey))) {
    return { field: 'fieldKey', message: `"${s.fieldKey}" has two sources in this save` };
  }
  return null;
}

/**
 * What one draft save does to the sources (pure). Throws `FieldSourceError` when `sources` come from a
 * person's save, or name an unknown answer, an answer the save does not set, an item the draft does not
 * hold, an unknown kind, or the same answer twice.
 */
export function planFieldSources(input: {
  actor: Pick<Actor, 'channel'>;
  /** The draft before and after the save (normalized: product fields in `items`). */
  before: IntakeDraftData;
  after: IntakeDraftData;
  /** The save's `data`, as sent. */
  sent: Partial<IntakeDraftData> | undefined;
  sources: readonly IntakeFieldSourceInput[] | undefined;
  open: readonly OpenSource[];
  /** The active `intake_source_kind` codes. */
  kinds: ReadonlySet<string>;
}): SourcePlan {
  const { actor, before, after, sent, open } = input;
  const agent = isAgent(actor);
  if (input.sources !== undefined && !agent) {
    throw new FieldSourceError(
      INTAKE_PROBLEM_CODES.sourcesAssistantOnly,
      'Only an assistant’s save can say where a value came from',
    );
  }
  const sources = input.sources ?? [];
  const errors: { path: string; message: string }[] = [];
  const seen = new Set<string>();
  const itemKeys = new Set((after.items ?? []).map((i) => i.key));
  for (const [i, s] of sources.entries()) {
    const problem = sourceProblem(s, { sent, after, itemKeys, kinds: input.kinds, seen });
    if (problem) {
      errors.push({ path: `/sources/${i}/${problem.field}`, message: problem.message });
      continue;
    }
    seen.add(keyOf(s.fieldKey, s.itemKey));
  }
  if (errors.length > 0) {
    throw new FieldSourceError(INTAKE_PROBLEM_CODES.invalidSource, errors[0]!.message, errors);
  }

  const clear: SourcePlan['clear'] = [];
  for (const row of open) {
    if (seen.has(keyOf(row.fieldKey, row.itemKey))) {
      clear.push({ id: row.id, reason: 'replaced' });
    } else if (
      intakeSourceValue(before, row.fieldKey, row.itemKey) !==
      intakeSourceValue(after, row.fieldKey, row.itemKey)
    ) {
      clear.push({ id: row.id, reason: agent ? 'replaced' : 'edited' });
    }
  }
  return { add: [...sources], clear };
}

/** The open source as the draft returns it. */
export const fieldSourceDto = (row: IntakeFieldSourceRow): IntakeFieldSource => ({
  id: row.id,
  fieldKey: row.fieldKey,
  itemKey: row.itemKey,
  kind: row.sourceKind,
  note: row.sourceNote,
  clientApp: row.clientApp,
  filledAt: row.filledAt.toISOString(),
});

/** The active `intake_source_kind` codes (config, rule 4). */
export async function activeSourceKinds(db: DbOrTx): Promise<Set<string>> {
  return new Set((await listValueList(db, 'intake_source_kind')).map((e) => e.code));
}

type Cleared = { id: string; fieldKey: string; itemKey: string | null; reason: string };

/** The draft's audit row for a change to its sources (entity `quote_draft`, `after.fieldSources`). */
async function auditSources(
  tx: DbOrTx,
  actor: Actor,
  meta: AuditMeta,
  at: Date,
  draftId: string,
  quoteId: string | null,
  change: { added?: unknown[]; cleared?: Cleared[]; moved?: unknown[] },
): Promise<void> {
  await insertAuditEvent(tx, {
    at,
    actorId: actor.userId,
    actorRoles: [...actor.roles],
    action: 'update',
    entity: 'quote_draft',
    entityId: draftId,
    quoteId,
    after: { event: 'quote_draft.field_sources', fieldSources: change },
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
    requestId: meta.requestId ?? null,
    clientApp: meta.clientApp ?? null,
    createdBy: actor.userId,
  });
}

async function clearRows(
  tx: DbOrTx,
  actor: Actor,
  at: Date,
  rows: readonly OpenSource[],
  reasonOf: (row: OpenSource) => IntakeSourceClearedReason,
): Promise<Cleared[]> {
  const cleared: Cleared[] = [];
  for (const reason of ['edited', 'replaced', 'discarded'] as const) {
    const ids = rows.filter((r) => reasonOf(r) === reason).map((r) => r.id);
    for (const r of await clearIntakeFieldSources(tx, ids, { reason, by: actor.userId, at })) {
      cleared.push({ id: r.id, fieldKey: r.fieldKey, itemKey: r.itemKey, reason });
    }
  }
  return cleared;
}

/** A draft save: plans, writes and audits the sources (in the save's transaction). */
export async function saveFieldSources(
  tx: DbOrTx,
  actor: Actor,
  meta: AuditMeta,
  at: Date,
  save: {
    draftId: string;
    before: IntakeDraftData;
    after: IntakeDraftData;
    sent: Partial<IntakeDraftData> | undefined;
    sources: readonly IntakeFieldSourceInput[] | undefined;
  },
): Promise<void> {
  // A person's save is refused before anything is read (the cheapest check first).
  if (save.sources !== undefined && !isAgent(actor)) {
    planFieldSources({ ...save, actor, open: [], kinds: new Set() });
  }
  const open = await listOpenDraftFieldSources(tx, save.draftId);
  if (open.length === 0 && !save.sources?.length) return;
  const plan = planFieldSources({
    ...save,
    actor,
    open,
    kinds: save.sources?.length ? await activeSourceKinds(tx) : new Set(),
  });
  const reasons = new Map(plan.clear.map((c) => [c.id, c.reason]));
  const cleared = await clearRows(
    tx,
    actor,
    at,
    open.filter((r) => reasons.has(r.id)),
    (r) => reasons.get(r.id)!,
  );
  const added = await insertIntakeFieldSources(
    tx,
    plan.add.map((s) => ({
      draftId: save.draftId,
      fieldKey: s.fieldKey,
      itemKey: s.itemKey ?? null,
      sourceKind: s.kind,
      sourceNote: s.note,
      clientApp: actor.clientApp,
      filledBy: actor.userId,
      filledAt: at,
      createdBy: actor.userId,
    })),
  );
  if (added.length === 0 && cleared.length === 0) return;
  await auditSources(tx, actor, meta, at, save.draftId, null, {
    added: added.map((r) => ({
      id: r.id,
      fieldKey: r.fieldKey,
      itemKey: r.itemKey,
      kind: r.sourceKind,
      note: r.sourceNote,
    })),
    cleared,
  });
}

/**
 * Discard: the draft's open sources are cleared (`discarded`) before the draft row is deleted, which then
 * sets their `draft_id` to null. Returns what was cleared, for the discard's own audit row.
 */
export async function discardFieldSources(
  tx: DbOrTx,
  actor: Actor,
  at: Date,
  draftId: string,
): Promise<Cleared[]> {
  const open = await listOpenDraftFieldSources(tx, draftId);
  return clearRows(tx, actor, at, open, () => 'discarded');
}

/**
 * Submit: the draft's open sources move to the quote, each item key mapped to the quote item's id (an item
 * the draft no longer holds clears its source, `edited`). On a rework's resubmit, the quote's sources from
 * an earlier draft are cleared where this draft gives the answer a new source (`replaced`) or the rework
 * changed it (`edited`, comparing `quoteBefore` with what was submitted).
 */
export async function submitFieldSources(
  tx: DbOrTx,
  actor: Actor,
  meta: AuditMeta,
  at: Date,
  submit: {
    draftId: string;
    quoteId: string;
    keyToId: ReadonlyMap<string, string>;
    /** The submitted draft, its items keyed by the quote item ids. */
    submitted: IntakeDraftData;
    /** On a rework: the quote as it was before the resubmit (items keyed by their ids). */
    quoteBefore: IntakeDraftData | null;
  },
): Promise<void> {
  const open = await listOpenDraftFieldSources(tx, submit.draftId);
  const moved: { id: string; fieldKey: string; itemKey: string | null }[] = [];
  const gone: OpenSource[] = [];
  for (const row of open) {
    const itemKey = row.itemKey === null ? null : (submit.keyToId.get(row.itemKey) ?? null);
    if (row.itemKey !== null && itemKey === null) {
      gone.push(row);
      continue;
    }
    await moveIntakeFieldSourceToQuote(tx, row.id, submit.quoteId, itemKey, at);
    moved.push({ id: row.id, fieldKey: row.fieldKey, itemKey });
  }
  const cleared = await clearRows(tx, actor, at, gone, () => 'edited');
  if (submit.quoteBefore) {
    const now = new Set(moved.map((m) => keyOf(m.fieldKey, m.itemKey)));
    const earlier = await listOpenQuoteFieldSources(tx, submit.quoteId, submit.draftId);
    const reasonOf = (r: OpenSource): IntakeSourceClearedReason | null =>
      now.has(keyOf(r.fieldKey, r.itemKey))
        ? 'replaced'
        : intakeSourceValue(submit.quoteBefore!, r.fieldKey, r.itemKey) !==
            intakeSourceValue(submit.submitted, r.fieldKey, r.itemKey)
          ? 'edited'
          : null;
    const stale = earlier.filter((r) => reasonOf(r) !== null);
    cleared.push(...(await clearRows(tx, actor, at, stale, (r) => reasonOf(r)!)));
  }
  if (moved.length === 0 && cleared.length === 0) return;
  await auditSources(tx, actor, meta, at, submit.draftId, submit.quoteId, { moved, cleared });
}
