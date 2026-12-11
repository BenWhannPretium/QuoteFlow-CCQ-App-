import { asQuoteId, asUserId, computeHoldMs, outcomeCompetitor, toSnakeCase } from '@ccq/domain';
import type { HoldInterval, QuoteState, Role, TransitionEffects } from '@ccq/domain';
import { and, asc, desc, eq, getTableColumns, inArray, isNull } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { first } from './_util';
import { capacityEvidenceOrder } from './engineering';
import { listQuoteItemsForQuotes } from './items';
import type { Quote } from './quotes';
import { listCurrentModelVersions, listHolds } from './records';
import {
  activityEvent,
  auditEvent,
  capacityEvidence,
  customer,
  engReview,
  gateDecision,
  handoffRecord,
  pricingRecord,
  quote,
  quoteHold,
  stageHistory,
} from '../schema/index';

/** The stage a KAM's intake lives in (B-07 creates quotes there). */
export const INTAKE_STAGE_KEY = 'INTAKE';

const snake = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [toSnakeCase(key), value]));

/**
 * Assemble the domain's `QuoteState` for a quote: its columns plus the related records the
 * required-field rules look at (eng review fields flattened, `capacity_evidence[]`, `pricing_record{}`).
 * Pure data assembly; the domain decides what is required.
 */
export async function loadQuoteState(db: DbOrTx, quoteId: string): Promise<QuoteState | undefined> {
  return (await loadQuoteStates(db, [quoteId])).get(quoteId);
}

/**
 * `loadQuoteState` for many quotes with one query per table (B-14: the board asks the domain for each
 * card's available actions). Quotes outside the caller's scope (RLS) are simply absent from the map.
 */
export async function loadQuoteStates(
  db: DbOrTx,
  quoteIds: readonly string[],
): Promise<Map<string, QuoteState>> {
  const states = new Map<string, QuoteState>();
  const ids = [...new Set(quoteIds)];
  if (ids.length === 0) return states;
  const rows = await db.select().from(quote).where(inArray(quote.id, ids));
  if (rows.length === 0) return states;
  const found = rows.map((r) => r.id);
  const customerIds = [
    ...new Set(rows.map((r) => r.customerId).filter((id): id is string => !!id)),
  ];
  const [engs, capacity, pricing, holds, decisions, customers, handoffs, models, items] =
    await Promise.all([
      db.select().from(engReview).where(inArray(engReview.quoteId, found)),
      db
        .select()
        .from(capacityEvidence)
        .where(inArray(capacityEvidence.quoteId, found))
        .orderBy(...capacityEvidenceOrder()),
      db
        .select({ record: pricingRecord })
        .from(pricingRecord)
        .innerJoin(quote, eq(quote.id, pricingRecord.quoteId))
        .where(
          and(inArray(pricingRecord.quoteId, found), eq(pricingRecord.quoteVersion, quote.version)),
        ),
      db
        .select({
          quoteId: quoteHold.quoteId,
          startedAt: quoteHold.startedAt,
          endedAt: quoteHold.endedAt,
        })
        .from(quoteHold)
        .where(inArray(quoteHold.quoteId, found))
        .orderBy(asc(quoteHold.startedAt)),
      db
        .select({
          quoteId: gateDecision.quoteId,
          gateKey: gateDecision.gateKey,
          outcomeKey: gateDecision.outcomeKey,
          decidedBy: gateDecision.decidedBy,
          quoteVersion: gateDecision.quoteVersion,
          decidedAt: gateDecision.decidedAt,
          targetStageKey: gateDecision.targetStageKey,
          createdAt: gateDecision.createdAt,
        })
        .from(gateDecision)
        .where(inArray(gateDecision.quoteId, found))
        .orderBy(desc(gateDecision.decidedAt), desc(gateDecision.createdAt), desc(gateDecision.id)),
      customerIds.length
        ? db
            .select({ id: customer.id, sfAccountId: customer.sfAccountId, status: customer.status })
            .from(customer)
            .where(inArray(customer.id, customerIds))
        : Promise.resolve([]),
      // B-26: the hand-off record, for the G6 (Commit & Hand Off) rules.
      db.select().from(handoffRecord).where(inArray(handoffRecord.quoteId, found)),
      // FB-07: the current Quoting models (costing, ROI, price table), for the G3 rules.
      listCurrentModelVersions(db, found),
      // FB-19: the items, so a rule that reads an item's engineering facts is checked per item.
      listQuoteItemsForQuotes(db, found),
    ]);
  const byQuote = <T extends { quoteId: string }>(list: T[]) => {
    const map = new Map<string, T[]>();
    for (const item of list) {
      const bucket = map.get(item.quoteId);
      if (bucket) bucket.push(item);
      else map.set(item.quoteId, [item]);
    }
    return map;
  };
  const itemsBy = byQuote(items);
  // FB-19: one review row per item; the primary item's (item 1) carries the quote-level fields.
  const primaryItem = new Map(items.filter((i) => i.itemNo === 1).map((i) => [i.quoteId, i.id]));
  const engByItem = new Map(engs.map((e) => [e.quoteItemId, e]));
  const engBy = new Map(
    engs.filter((e) => e.quoteItemId === primaryItem.get(e.quoteId)).map((e) => [e.quoteId, e]),
  );
  const capacityBy = byQuote(capacity);
  const pricingBy = new Map(pricing.map((p) => [p.record.quoteId, p.record]));
  const holdsBy = byQuote(holds);
  const decisionsBy = byQuote(decisions);
  const accountBy = new Map(customers.map((c) => [c.id, c.sfAccountId]));
  const customerStatusBy = new Map(customers.map((c) => [c.id, c.status]));
  const handoffBy = new Map(handoffs.map((h) => [h.quoteId, h]));
  const modelKinds = new Map<string, Set<string>>();
  // FB-21: when the current payback model was uploaded (a request is met by one uploaded after it).
  const roiUploadedAt = new Map<string, Date>();
  for (const m of models) {
    if (!m.quoteId) continue;
    const kinds = modelKinds.get(m.quoteId) ?? new Set<string>();
    kinds.add(m.kind);
    modelKinds.set(m.quoteId, kinds);
    if (m.kind === 'roi_model') roiUploadedAt.set(m.quoteId, m.createdAt);
  }

  for (const row of rows) {
    const {
      id: _e,
      quoteId: _q,
      createdAt: _c,
      updatedAt: _u,
      createdBy: _b,
      ...engFields
    } = engBy.get(row.id) ?? {};
    const pricingRow = pricingBy.get(row.id);
    const quoteDecisions = decisionsBy.get(row.id) ?? [];
    const fields: Record<string, unknown> = {
      ...snake(row),
      ...snake(engFields),
      capacity_evidence: (capacityBy.get(row.id) ?? []).map(snake),
      // DR-engineering-02: a capacity row whose utilization after cannot be calculated (G2 Advance reads it).
      capacity_utilization_missing: (capacityBy.get(row.id) ?? []).some(
        (r) => r.utilizationAfterPct === null,
      ),
      pricing_record: pricingRow ? snake(pricingRow) : null,
      handoff_record: handoffBy.has(row.id) ? snake(handoffBy.get(row.id)!) : null,
      // B-26: the customer's status (a Legal review trigger for a new customer).
      customer_status: row.customerId ? (customerStatusBy.get(row.customerId) ?? null) : null,
      // B-11: Engineering's latest feasibility outcome (e.g. capital_required) for the Quoting rules.
      g2_outcome: quoteDecisions.find((d) => d.gateKey === 'G2')?.outcomeKey ?? null,
      // FB-07 (D-001): a current costing / ROI model / price table is on file (G3 reads the first two).
      cost_model_on_file: modelKinds.get(row.id)?.has('cost_model') ?? false,
      roi_model_on_file: modelKinds.get(row.id)?.has('roi_model') ?? false,
      roi_model_uploaded_at: roiUploadedAt.get(row.id) ?? null,
      price_table_on_file: modelKinds.get(row.id)?.has('price_table') ?? false,
      // FB-06 (F-058): the current equipment BOM, which G2 "Capital required" reads.
      equipment_bom_on_file: modelKinds.get(row.id)?.has('equipment_bom') ?? false,
      // FB-26 (N17-32): the current CER proof (hand-off), which G6 Advance reads when the setting is on.
      cer_proof_on_file: modelKinds.get(row.id)?.has('cer_proof') ?? false,
      // FB-19: each item's own engineering facts (its review row and its capacity rows).
      ...(itemsBy.has(row.id)
        ? {
            items: itemsBy.get(row.id)!.map((item) =>
              itemEngineeringFacts(
                item,
                engByItem.get(item.id),
                (capacityBy.get(row.id) ?? []).filter((c) => c.quoteItemId === item.id),
              ),
            ),
          }
        : {}),
    };
    // B-11: who acted as Pricing on this version (segregation `actor_is_price_approver`).
    const priceApproverIds = [
      ...new Set(
        [
          pricingRow?.priceApprovedBy,
          ...quoteDecisions
            .filter((d) => d.gateKey === 'G3' && d.quoteVersion === row.version)
            .map((d) => d.decidedBy),
        ].filter((id): id is string => !!id),
      ),
    ].map(asUserId);
    const accountId = row.customerId ? accountBy.get(row.customerId) : undefined;
    states.set(row.id, {
      id: asQuoteId(row.id),
      stageKey: row.stageKey,
      status: row.status as QuoteState['status'],
      version: row.version,
      kamUserId: asUserId(row.kamUserId),
      assignedEngineerId: row.assignedEngineerId ? asUserId(row.assignedEngineerId) : null,
      // FB-16: the production scheduler (the `assignedScheduler` grants and the owner scope read it).
      assignedSchedulerId: row.assignedSchedulerId ? asUserId(row.assignedSchedulerId) : null,
      assignedPricerId: row.assignedPricerId ? asUserId(row.assignedPricerId) : null,
      engSubmittedAt: row.engSubmittedAt,
      // FB-22: the scheduler's part (the capacity lock reads it).
      capacitySubmittedAt: row.capacitySubmittedAt,
      pricingSubmittedAt: row.pricingSubmittedAt,
      ...(row.region ? { region: row.region } : {}),
      ...(accountId ? { accountId } : {}),
      fields,
      holds: (holdsBy.get(row.id) ?? []).map((h): HoldInterval => ({
        startedAt: h.startedAt,
        endedAt: h.endedAt,
      })),
      priceApproverIds,
      // FB-01 (F-001): the section locks read the whole decision history.
      decisions: quoteDecisions.map((d) => ({
        gateKey: d.gateKey,
        outcomeKey: d.outcomeKey,
        decidedBy: d.decidedBy,
        decidedAt: d.decidedAt,
        targetStageKey: d.targetStageKey,
        recordedAt: d.createdAt,
      })),
    });
  }
  return states;
}

/**
 * FB-19: the review columns that are quote level (kept on the primary item's row) and therefore never an
 * item's own fact, plus the row's bookkeeping.
 */
const NOT_ITEM_FACTS = new Set([
  'id',
  'quoteId',
  'quoteItemId',
  'createdAt',
  'updatedAt',
  'createdBy',
  'acceptedAt',
  'acceptedBy',
  'returnedReason',
  'capacitySignoffStatus',
  'capacitySignoffBy',
  'capacitySignoffAt',
  'capacitySignoffNote',
  'capacityReadyAt',
]);

/** The item-level review columns (snake_case), present even when the item has no review row yet. */
const ITEM_REVIEW_FIELDS = Object.keys(getTableColumns(engReview)).filter(
  (k) => !NOT_ITEM_FACTS.has(k),
);

/**
 * FB-19: one item's facts for the gate rules: its number and label, its review row's item-level columns
 * (null when it has none yet) and its capacity rows. The domain's `evaluateQuoteRules` checks a rule that
 * reads any of these once per item.
 */
export function itemEngineeringFacts(
  item: { id: string; itemNo: number; label: string | null; packagingType?: string | null },
  review: Record<string, unknown> | undefined,
  capacity: { utilizationAfterPct: number | null }[],
): Record<string, unknown> & { item_no: number; label: string | null } {
  const facts: Record<string, unknown> = {};
  for (const key of ITEM_REVIEW_FIELDS) facts[toSnakeCase(key)] = review?.[key] ?? null;
  return {
    item_no: item.itemNo,
    label: item.label,
    quote_item_id: item.id,
    // FB-59 (N1210-20): the item's intake pack-out, so "Customer accepts several" asks Engineering for
    // the pack method per item. Named apart from any review column; no seeded gate rule reads it.
    ...('packagingType' in item ? { intake_packaging_type: item.packagingType ?? null } : {}),
    ...facts,
    capacity_evidence: capacity.map((c) => snake(c as Record<string, unknown>)),
    capacity_utilization_missing: capacity.some((c) => c.utilizationAfterPct === null),
  };
}

export interface PersistTransitionAudit {
  actorRoles: readonly Role[];
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  /** MCP-02: which client made the request (`audit_event.client_app`). */
  clientApp?: string | null;
}

/** Whether a decision has ever been recorded at `gateKey` on this quote (DR-cross-cutting-01). */
export async function hasGateDecision(db: DbOrTx, quoteId: string, gateKey: string) {
  const rows = await db
    .select({ id: gateDecision.id })
    .from(gateDecision)
    .where(and(eq(gateDecision.quoteId, quoteId), eq(gateDecision.gateKey, gateKey)))
    .limit(1);
  return rows.length > 0;
}

/**
 * Persist what `evaluateTransition` decided, inside the caller's transaction: gate_decision,
 * hold interval, stage_history exit/enter, the quote row, activity events and the audit row.
 * Notifications are returned in `effects.notifications` for the caller (B-18) to deliver.
 */
export async function persistTransition(
  db: DbOrTx,
  effects: TransitionEffects,
  audit: PersistTransitionAudit,
): Promise<Quote> {
  const record = effects.gateDecisionRecord;
  const quoteId = record.quoteId;
  const at = record.decidedAt;

  await db.insert(gateDecision).values({
    quoteId,
    gateKey: record.gateKey,
    outcomeKey: record.outcomeKey,
    decidedBy: record.decidedBy,
    decidedAt: at,
    note: record.note,
    reasonCode: record.reasonCode,
    targetStageKey: record.targetStageKey,
    quoteVersion: record.quoteVersion,
    evidence: record.evidence,
    payload: record.payload,
    createdBy: record.decidedBy,
  });

  // B-26: a hold names its owner (`hold_owner_id`, supplied with the decision).
  const holdOwner = record.payload?.hold_owner_id;
  const holdOwnerId = typeof holdOwner === 'string' ? holdOwner : null;
  if (effects.hold.action === 'start') {
    await db.insert(quoteHold).values({
      quoteId,
      stageKey: effects.fromStageKey,
      startedAt: effects.hold.at,
      reasonCode: record.reasonCode,
      ownerId: holdOwnerId,
      createdBy: record.decidedBy,
    });
  } else if (effects.hold.action === 'end') {
    await db
      .update(quoteHold)
      .set({ endedAt: effects.hold.at })
      .where(and(eq(quoteHold.quoteId, quoteId), isNull(quoteHold.endedAt)));
  }

  if (effects.stageHistory.exit) {
    const open = first(
      await db
        .select()
        .from(stageHistory)
        .where(and(eq(stageHistory.quoteId, quoteId), isNull(stageHistory.exitedAt))),
    );
    if (open) {
      const holds = await listHolds(db, quoteId);
      const exitedAt = effects.stageHistory.exit.exitedAt;
      const onHoldMs = computeHoldMs(holds, open.enteredAt, exitedAt, exitedAt);
      await db.update(stageHistory).set({ exitedAt, onHoldMs }).where(eq(stageHistory.id, open.id));
    }
  }
  if (effects.stageHistory.enter) {
    await db.insert(stageHistory).values({
      quoteId,
      stageKey: effects.stageHistory.enter.stageKey,
      enteredAt: effects.stageHistory.enter.enteredAt,
      enteredBy: record.decidedBy,
      quoteVersion: effects.nextVersion,
      createdBy: record.decidedBy,
    });
  }

  const closing = effects.nextStatus === 'closed';
  if (closing && !effects.closure) {
    throw new Error('A closing transition must carry its closure (CR-39): use evaluateTransition');
  }
  // Re-entering INTAKE (a G1/G2 Rework) hands the quote back to the KAM: it is no longer submitted
  // until they resubmit it from a rework draft (B-08). The original submit stays in stage_history.
  const backToKam = effects.stageHistory.enter?.stageKey === INTAKE_STAGE_KEY;
  const competitor =
    closing && effects.closure
      ? outcomeCompetitor(effects.closure.outcome, record.payload?.competitor)
      : null;
  const [updated] = await db
    .update(quote)
    .set({
      stageKey: effects.nextStageKey,
      status: effects.nextStatus,
      version: effects.nextVersion,
      ...(backToKam ? { submittedAt: null } : {}),
      // FB-01 (F-030): where the rework came from and where the KAM's resubmission resumes.
      ...(backToKam
        ? {
            reworkOriginStageKey: effects.reworkReturn?.originStageKey ?? effects.fromStageKey,
            reworkResumeAt: effects.reworkReturn?.resumeAt ?? 'intake',
          }
        : {}),
      ...(effects.nextStatus === 'on_hold' && holdOwnerId ? { holdOwnerId } : {}),
      ...(effects.hold.action === 'end' ? { holdOwnerId: null } : {}),
      // B-13 (CR-39): the domain planned every closure field; the CHECK constraint repeats the rule.
      ...(closing && effects.closure
        ? {
            outcome: effects.closure.outcome,
            outcomeReasonCode: effects.closure.outcomeReasonCode,
            closureOwnerId: effects.closure.closureOwnerId,
            closedAt: effects.closure.closedAt,
            // FB-34 (N1201-01): the reportable "Competitor lost to", from the decision, on a Lost
            // closure only (any other closure clears it). The decision's payload keeps its own copy.
            outcomeCompetitor: competitor,
          }
        : {}),
    })
    .where(eq(quote.id, quoteId))
    .returning();

  if (effects.activityEvents.length > 0) {
    await db.insert(activityEvent).values(
      effects.activityEvents.map((e) => ({
        quoteId,
        type: e.type,
        actorId: e.actorId,
        at: e.at,
        payload: e.payload,
        createdBy: e.actorId,
      })),
    );
  }

  await db.insert(auditEvent).values({
    at,
    actorId: record.decidedBy,
    actorRoles: [...audit.actorRoles],
    action: effects.stageHistory.enter ? 'stage_change' : 'gate_decision',
    entity: 'quote',
    entityId: quoteId,
    quoteId,
    before: { stageKey: effects.fromStageKey, version: record.quoteVersion },
    after: {
      stageKey: effects.nextStageKey,
      status: effects.nextStatus,
      version: effects.nextVersion,
      gateKey: record.gateKey,
      outcomeKey: record.outcomeKey,
      ...(competitor ? { outcomeCompetitor: competitor } : {}),
    },
    ip: audit.ip ?? null,
    userAgent: audit.userAgent ?? null,
    requestId: audit.requestId ?? null,
    clientApp: audit.clientApp ?? null,
    createdBy: record.decidedBy,
  });

  return updated!;
}

/**
 * FB-01 (F-030): a KAM's resubmission after a rework that resumes at its origin (G3 "Rework (back to
 * KAM)", no scope change) goes straight back to that stage. Not a gate decision (nobody decided a gate):
 * it closes the open Intake stay, opens the origin stage at the quote's current version, moves the quote
 * and writes the timeline (`stage_changed`, `resumed: true`) and the audit row (`stage_change`), in the
 * caller's transaction. The domain (`planResubmitRoute`) decided the target.
 */
export async function resumeQuoteAtStage(
  db: DbOrTx,
  input: {
    quoteId: string;
    fromStageKey: string;
    toStageKey: string;
    version: number;
    actorId: string;
    at: Date;
    scopeChanged: boolean;
  },
  audit: PersistTransitionAudit,
): Promise<Quote> {
  const { quoteId, fromStageKey, toStageKey, at, actorId } = input;
  const open = first(
    await db
      .select()
      .from(stageHistory)
      .where(and(eq(stageHistory.quoteId, quoteId), isNull(stageHistory.exitedAt))),
  );
  if (open) {
    const holds = await listHolds(db, quoteId);
    const onHoldMs = computeHoldMs(holds, open.enteredAt, at, at);
    await db
      .update(stageHistory)
      .set({ exitedAt: at, onHoldMs })
      .where(eq(stageHistory.id, open.id));
  }
  await db.insert(stageHistory).values({
    quoteId,
    stageKey: toStageKey,
    enteredAt: at,
    enteredBy: actorId,
    quoteVersion: input.version,
    createdBy: actorId,
  });
  const [updated] = await db
    .update(quote)
    .set({ stageKey: toStageKey, reworkOriginStageKey: null, reworkResumeAt: null })
    .where(eq(quote.id, quoteId))
    .returning();
  const payload = {
    from: fromStageKey,
    to: toStageKey,
    resumed: true,
    scopeChanged: input.scopeChanged,
  };
  await db.insert(activityEvent).values({
    quoteId,
    type: 'stage_changed',
    actorId,
    at,
    payload,
    createdBy: actorId,
  });
  await db.insert(auditEvent).values({
    at,
    actorId,
    actorRoles: [...audit.actorRoles],
    action: 'stage_change',
    entity: 'quote',
    entityId: quoteId,
    quoteId,
    before: { stageKey: fromStageKey, version: input.version },
    after: {
      stageKey: toStageKey,
      version: input.version,
      resumedAt: toStageKey,
      scopeChanged: input.scopeChanged,
    },
    ip: audit.ip ?? null,
    userAgent: audit.userAgent ?? null,
    requestId: audit.requestId ?? null,
    clientApp: audit.clientApp ?? null,
    createdBy: actorId,
  });
  return updated!;
}
