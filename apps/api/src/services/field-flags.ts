import type {
  CreateFieldFlagRequest,
  FieldFlagsResponse,
  ReworkFieldFlag,
  UpdateFieldFlagRequest,
} from '@ccq/contracts';
import type { DbOrTx, Tx } from '@ccq/db';
import {
  attachFieldFlags,
  clearFieldFlagsForQuote,
  getFieldFlag,
  getQuoteSummaryByNumber,
  getSetting,
  insertFieldFlag,
  listOpenFieldFlags,
  listQuoteItems,
  listSentFieldFlags,
  loadQuoteState,
  loadWorkflowConfigInput,
  lockQuoteByNumber,
  persistedGateDecisionId,
  updateFieldFlag,
  type FieldFlagRow,
} from '@ccq/db/repos';
import {
  FIELD_FLAG_NOTE_MAX_SETTING,
  FIELD_FLAGS_SETTING,
  INTAKE_STAGE_KEY,
  can,
  canFlagField,
  fieldFlagChangeErrors,
  fieldFlagErrors,
  fieldFlagNoteErrors,
  fieldFlagNoteMax,
  fieldFlagsEnabled,
  parseWorkflowConfig,
  type Actor,
} from '@ccq/domain';

import { loadReleaseSettings } from './final-review-view';
import { problemErrors, ServiceProblem } from './problem';
import { recordAudit, type AuditMeta } from '../plugins/audit';

export type FieldFlagsWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** The switch and the note limit (provisional settings). */
export async function loadFieldFlagSettings(
  db: DbOrTx,
): Promise<{ enabled: boolean; noteMax: number }> {
  const [enabled, noteMax] = await Promise.all([
    getSetting(db, FIELD_FLAGS_SETTING),
    getSetting(db, FIELD_FLAG_NOTE_MAX_SETTING),
  ]);
  return { enabled: fieldFlagsEnabled(enabled), noteMax: fieldFlagNoteMax(noteMax) };
}

const ENTITY = 'quote_field_flag';
const flagAudit = (f: FieldFlagRow) => ({
  fieldKey: f.fieldKey,
  itemKey: f.itemKey,
  note: f.note,
  flaggedBy: f.flaggedBy,
  gateDecisionId: f.gateDecisionId,
  clearedAt: f.clearedAt?.toISOString() ?? null,
  clearedBy: f.clearedBy,
});

/** The flags a send-back sent to the KAM, for the rework notice; undefined while the switch is off. */
export async function reworkFlagsFor(
  db: DbOrTx,
  gateDecisionId: string | null | undefined,
): Promise<ReworkFieldFlag[] | undefined> {
  if (!gateDecisionId) return undefined;
  const { enabled } = await loadFieldFlagSettings(db);
  if (!enabled) return undefined;
  return (await listSentFieldFlags(db, gateDecisionId)).map((f) => ({
    fieldKey: f.fieldKey,
    itemKey: f.itemKey,
    note: f.note,
    flaggedByName: f.flaggedByName,
  }));
}

/** Audit each flag the system cleared or attached; `before` is the row as it was (open, unsent or unattached). */
async function auditSystemChange(
  tx: Tx,
  actor: Actor,
  meta: AuditMeta,
  quoteId: string,
  changed: readonly FieldFlagRow[],
  before: (after: FieldFlagRow) => FieldFlagRow,
  source: string,
  at: Date,
): Promise<void> {
  for (const after of changed) {
    await recordAudit(tx, actor, meta, {
      action: 'update',
      entity: ENTITY,
      entityId: after.id,
      quoteId,
      before: flagAudit(before(after)),
      after: { ...flagAudit(after), source },
      at,
    });
  }
}

/**
 * Inside a gate decision's transaction, after it is persisted. A send-back to the KAM (the decision
 * enters Intake) attaches the quote's open flags to it, while the switch is on. Any other stage entry
 * clears the quote's open flags (by the system: they were for the gate it left), and so does a
 * send-back while the switch is off (it sent none), whatever the switch says: a flag made while it was
 * on never outlives its gate to ride along with a later send-back. A decision that keeps the quote where
 * it is (a hold) leaves them. With the switch off nothing is shown, so clearing changes nothing a user
 * sees. Audited per flag.
 */
export async function applyFieldFlagsOnDecision(
  tx: Tx,
  actor: Actor,
  meta: AuditMeta,
  input: {
    quoteId: string;
    enteredStageKey: string | null;
    source: string;
    at: Date;
  },
): Promise<number> {
  if (!input.enteredStageKey) return 0;
  const { enabled } = await loadFieldFlagSettings(tx);
  if (enabled && input.enteredStageKey === INTAKE_STAGE_KEY) {
    const open = await listOpenFieldFlags(tx, input.quoteId);
    if (!open.length) return 0;
    const decisionId = await persistedGateDecisionId(tx, input.quoteId, input.at, actor.userId);
    if (!decisionId) throw new Error('The send-back decision was not persisted');
    const attached = await attachFieldFlags(
      tx,
      open.map((f) => f.id),
      decisionId,
      input.at,
    );
    await auditSystemChange(
      tx,
      actor,
      meta,
      input.quoteId,
      attached,
      (after) => ({ ...after, gateDecisionId: null }),
      input.source,
      input.at,
    );
    return attached.length;
  }
  const cleared = await clearFieldFlagsForQuote(tx, input.quoteId, input.at);
  await auditSystemChange(
    tx,
    actor,
    meta,
    input.quoteId,
    cleared,
    (after) => ({ ...after, clearedAt: null, clearedBy: null }),
    input.source,
    input.at,
  );
  return cleared.length;
}

/**
 * The KAM's resubmit of a rework clears the flags the send-back sent (by the system, `cleared_by` null),
 * and only those: a flag no send-back carried stays as it is. Runs whatever the switch says, so a flag
 * sent while it was on never stays open. Audited per flag.
 */
export async function clearFieldFlagsOnResubmit(
  tx: Tx,
  actor: Actor,
  meta: AuditMeta,
  quoteId: string,
  at: Date,
): Promise<number> {
  const cleared = await clearFieldFlagsForQuote(tx, quoteId, at, { attachedOnly: true });
  await auditSystemChange(
    tx,
    actor,
    meta,
    quoteId,
    cleared,
    (after) => ({ ...after, clearedAt: null, clearedBy: null }),
    'intake:resubmit',
    at,
  );
  return cleared.length;
}

/**
 * FB-38 (N1203-10; provisional, switched off): flag a field. Reading needs `quote.read`; flagging needs
 * `quote.flagField` on the route and, on the quote, whatever the send-back needs (`canFlagField`: the
 * current gate's decider, with a send-back to the KAM open to them). With `field_flags_enabled` off every
 * write is refused (409) and the read says only `enabled: false`.
 */
export class FieldFlagService {
  private readonly now: () => Date;

  constructor(opts: { now?: () => Date } = {}) {
    this.now = opts.now ?? (() => new Date());
  }

  private async load(tx: Tx, actor: Actor, quoteNumber: string, lock: boolean) {
    if (lock) await lockQuoteByNumber(tx, quoteNumber);
    const row = await getQuoteSummaryByNumber(tx, quoteNumber);
    const state = row ? await loadQuoteState(tx, row.quote.id) : undefined;
    if (!row || !state || !can(actor, 'quote.read', state)) {
      throw new ServiceProblem(404, 'not-found', `No quote ${quoteNumber}`);
    }
    const settings = await loadFieldFlagSettings(tx);
    let canFlag = false;
    if (settings.enabled) {
      const [workflow, release] = await Promise.all([
        loadWorkflowConfigInput(tx).then(parseWorkflowConfig),
        loadReleaseSettings(tx),
      ]);
      canFlag = canFlagField(workflow, state, actor, {
        enabled: true,
        submitted: row.quote.submittedAt != null,
        options: { approverTiers: release.approverTiers },
      });
    }
    return { quote: row.quote, settings, canFlag };
  }

  private async response(
    tx: Tx,
    actor: Actor,
    quoteId: string,
    settings: { enabled: boolean; noteMax: number },
    canFlag: boolean,
  ): Promise<FieldFlagsResponse> {
    if (!settings.enabled) {
      return { enabled: false, canFlag: false, noteMaxLength: settings.noteMax, flags: [] };
    }
    const flags = await listOpenFieldFlags(tx, quoteId);
    return {
      enabled: true,
      canFlag,
      noteMaxLength: settings.noteMax,
      flags: flags.map((f) => ({
        id: f.id,
        fieldKey: f.fieldKey,
        itemKey: f.itemKey,
        note: f.note,
        flaggedByName: f.flaggedByName,
        flaggedAt: f.flaggedAt.toISOString(),
        mine: f.flaggedBy === actor.userId,
      })),
    };
  }

  /** Refused unless the switch is on and the caller may flag this quote now. */
  private static guard(ctx: { settings: { enabled: boolean }; canFlag: boolean }) {
    if (!ctx.settings.enabled) {
      throw new ServiceProblem(409, 'field-flags-off', 'Flagging a field is switched off');
    }
    if (!ctx.canFlag) {
      throw new ServiceProblem(
        403,
        'forbidden',
        'Only the person who may send this quote back to the KAM can flag its answers',
      );
    }
  }

  async view(withTx: FieldFlagsWithTx, actor: Actor, quoteNumber: string) {
    return withTx(async (tx) => {
      const ctx = await this.load(tx, actor, quoteNumber, false);
      return this.response(tx, actor, ctx.quote.id, ctx.settings, ctx.canFlag);
    });
  }

  async create(
    withTx: FieldFlagsWithTx,
    actor: Actor,
    quoteNumber: string,
    body: CreateFieldFlagRequest,
    meta: AuditMeta,
  ): Promise<FieldFlagsResponse> {
    return withTx(async (tx) => {
      const ctx = await this.load(tx, actor, quoteNumber, true);
      FieldFlagService.guard(ctx);
      const input = { fieldKey: body.fieldKey, itemKey: body.itemKey ?? null, note: body.note };
      const errors = fieldFlagErrors(input, ctx.settings.noteMax);
      if (!errors.length && input.itemKey) {
        const items = await listQuoteItems(tx, ctx.quote.id);
        if (!items.some((i) => i.id === input.itemKey)) {
          throw new ServiceProblem(422, 'validation', 'The item is not on this quote', {
            errors: [{ path: '/itemKey', message: 'Unknown item', code: 'INVALID_VALUE' }],
          });
        }
      }
      if (errors.length) {
        throw new ServiceProblem(422, 'validation', errors[0]!.message, {
          errors: problemErrors(errors),
        });
      }
      const open = await listOpenFieldFlags(tx, ctx.quote.id);
      if (
        open.some(
          (f) =>
            f.flaggedBy === actor.userId &&
            f.fieldKey === input.fieldKey &&
            (f.itemKey ?? null) === input.itemKey,
        )
      ) {
        throw new ServiceProblem(409, 'already-flagged', 'You already flagged this answer');
      }
      const now = this.now();
      const row = await insertFieldFlag(tx, {
        quoteId: ctx.quote.id,
        fieldKey: input.fieldKey,
        itemKey: input.itemKey,
        note: input.note.trim(),
        flaggedBy: actor.userId,
        flaggedAt: now,
        createdBy: actor.userId,
      });
      await recordAudit(tx, actor, meta, {
        action: 'create',
        entity: ENTITY,
        entityId: row.id,
        quoteId: ctx.quote.id,
        after: flagAudit(row),
        at: now,
      });
      return this.response(tx, actor, ctx.quote.id, ctx.settings, ctx.canFlag);
    });
  }

  /** Edit the note (`body`) or clear the flag (`body` null): the flagger's own, open and unsent. */
  async change(
    withTx: FieldFlagsWithTx,
    actor: Actor,
    quoteNumber: string,
    flagId: string,
    body: UpdateFieldFlagRequest | null,
    meta: AuditMeta,
  ): Promise<FieldFlagsResponse> {
    return withTx(async (tx) => {
      const ctx = await this.load(tx, actor, quoteNumber, true);
      FieldFlagService.guard(ctx);
      const flag = await getFieldFlag(tx, ctx.quote.id, flagId);
      if (!flag) throw new ServiceProblem(404, 'not-found', 'No such flag on this quote');
      const [denied] = fieldFlagChangeErrors(actor, flag);
      if (denied) {
        throw new ServiceProblem(
          denied.code === 'NOT_PERMITTED' ? 403 : 409,
          denied.code === 'NOT_PERMITTED' ? 'forbidden' : 'invalid-state',
          denied.message,
        );
      }
      if (body) {
        const errors = fieldFlagNoteErrors(body.note, ctx.settings.noteMax);
        if (errors.length) {
          throw new ServiceProblem(422, 'validation', errors[0]!.message, {
            errors: problemErrors(errors),
          });
        }
      }
      const now = this.now();
      const after = await updateFieldFlag(
        tx,
        flag.id,
        body ? { note: body.note.trim() } : { clearedAt: now, clearedBy: actor.userId },
        now,
      );
      await recordAudit(tx, actor, meta, {
        action: 'update',
        entity: ENTITY,
        entityId: flag.id,
        quoteId: ctx.quote.id,
        before: flagAudit(flag),
        after: flagAudit(after),
        at: now,
      });
      return this.response(tx, actor, ctx.quote.id, ctx.settings, ctx.canFlag);
    });
  }
}
