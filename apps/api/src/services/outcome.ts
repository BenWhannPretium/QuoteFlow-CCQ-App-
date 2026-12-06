import {
  OUTCOME_PROBLEM_CODES,
  type HandoffAssignBody,
  type HandoffBody,
  type HandoffPromiseDateBody,
  type HandoffResponse,
  type HandoffListItem,
  type MyHandoffsResponse,
  type MyProposalsResponse,
  type OpenProposal,
  type OutcomesReport,
} from '@ccq/contracts';
import type { DbOrTx, Tx } from '@ccq/db';
import {
  findUserById,
  getHandoffRecord,
  getQuoteById,
  getQuoteSummaryByNumber,
  getSetting,
  getUserWithRoles,
  insertActivityEvent,
  listGateDecisionsWithNames,
  listOpenInHandoffStage,
  listOpenProposals,
  listOutcomeReportRows,
  listUsersByIds,
  loadQuoteState,
  loadWorkflowConfigInput,
  updateHandoffPromiseDate,
  updateQuote,
  upsertHandoffRecord,
} from '@ccq/db/repos';
import {
  COMMIT_STAGE_KEY,
  CUSTOMER_DECISION_STAGE_KEY,
  HANDOFF_CSR_ASSIGNMENT_SETTING,
  HANDOFF_NPI_ASSIGNMENT_SETTING,
  NO_HANDOFF_ASSIGNMENTS,
  asUserId,
  assertCan,
  awaitingNpiAssignment,
  can,
  describeNextStep,
  handoffAcceptanceLockErrors,
  handoffFromAward,
  hasPermission,
  parseWorkflowConfig,
  planCsrAssigned,
  planHandoff,
  planHandoffAssignment,
  planHandoffReviewRequested,
  planNpiEngineerAssigned,
  planPromiseDate,
  nextStep,
  sortOpenProposals,
  summarizeOutcomes,
  type Actor,
  type HandoffAssignmentKind,
  type HandoffAssignments,
  type HandoffValues,
  type TransitionEffects,
  type WorkflowConfig,
} from '@ccq/domain';
import type { FastifyBaseLogger } from 'fastify';

import {
  composeAwardReview,
  composeHandoffAssignment,
  deliverPlanned,
} from './handoff-notifications';
import {
  csrTeamOf,
  customerDecisionView,
  handoffAssignments,
  handoffValues,
  sfStageDto,
  validityDto,
} from './outcome-view';
import { ServiceProblem, problemErrors } from './problem';
import { summaryDto, type QuoteReadService } from './quotes';
import { recordAudit, type AuditMeta } from '../plugins/audit';

export type OutcomeWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** FB-44: the lead-review work facts of a stage that has none (Commit & Hand Off). */
const NO_WORK = {
  assigneeId: null,
  assigneeName: null,
  submittedAt: null,
  canAssign: false,
  canWork: false,
  canReview: false,
} as const;

export class OutcomeError extends ServiceProblem {
  override name = 'OutcomeError';
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export interface OutcomeServiceOptions {
  quotes: QuoteReadService;
  log?: FastifyBaseLogger;
  now?: () => Date;
}

/** The hand-off values as columns (the `handoff_record` row shape). */
function handoffColumns(v: HandoffValues) {
  return {
    acceptanceEvidence: v.acceptanceEvidence,
    acceptanceDate: v.acceptanceDate,
    acceptanceDocumentUrl: v.acceptanceDocumentUrl,
    cerId: v.cerId,
    cerStatus: v.cerStatus,
    cerApprovedOn: v.cerApprovedOn,
    receivingRole: v.receivingRole,
    receivingRoleOther: v.receivingRoleOther,
    receivingContactName: v.receivingContactName,
    acceptedOn: v.acceptedOn,
    notes: v.notes,
    completedAt: v.completedAt,
    completedBy: v.completedBy,
    cerReadyAt: v.cerReadyAt,
    cerReadyBy: v.cerReadyBy,
  };
}

/** FB-36: the six assignment columns (the `handoff_record` row shape). */
function assignmentColumns(a: HandoffAssignments) {
  return {
    npiEngineerId: a.npiEngineerId,
    npiAssignedBy: a.npiAssignedBy,
    npiAssignedAt: a.npiAssignedAt,
    csrUserId: a.csrUserId,
    csrAssignedBy: a.csrAssignedBy,
    csrAssignedAt: a.csrAssignedAt,
  };
}

/** FB-36: the permission, the refusal and the timeline event of each assignment. */
const ASSIGNMENT = {
  npi: {
    permission: 'handoff.review',
    denied:
      'Only the NPI hand-off lead or an admin can assign the NPI project engineer (handoff.review)',
    event: 'handoff_npi_assigned',
  },
  csr: {
    permission: 'handoff.assignCsr',
    denied: 'Only a CSR lead or an admin can assign the CSR (handoff.assignCsr)',
    event: 'handoff_csr_assigned',
  },
} as const;

/**
 * B-13 customer decision: "My open proposals", the Awarded hand-off record and the outcomes report.
 * The G5 decision itself goes through the generic gate route; `onCustomerOutcome` runs inside that
 * decision's transaction for what follows it (an award opens the hand-off record).
 */
export class OutcomeService {
  private readonly now: () => Date;

  constructor(private readonly opts: OutcomeServiceOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  private static async workflow(tx: DbOrTx): Promise<WorkflowConfig> {
    return parseWorkflowConfig(await loadWorkflowConfigInput(tx));
  }

  /** The caller's quotes waiting for the customer (Customer Decision, on hold included), soonest validity end first. */
  async myProposals(withTx: OutcomeWithTx, actor: Actor): Promise<MyProposalsResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        OutcomeService.workflow(tx),
      ]);
      const rows = await listOpenProposals(tx, actor.userId, CUSTOMER_DECISION_STAGE_KEY);
      const items: OpenProposal[] = sortOpenProposals(
        rows.map((row) => ({
          ...summaryDto(row, ctx),
          proposalIssuedAt: iso(row.quote.proposalIssuedAt),
          validityUntil: row.quote.validityUntil,
          validity: validityDto(row.quote.validityUntil, now, ctx.outcome),
          validityExpiredFlaggedAt: iso(row.quote.validityExpiredFlaggedAt),
          sf: sfStageDto(workflow, ctx.outcome, row.quote, row.sfStage),
        })),
      ).map(({ validityUntil: _v, ...item }) => item);
      return {
        items,
        counts: {
          total: items.length,
          expiring: items.filter((i) => i.validity.state === 'expiring').length,
          expired: items.filter((i) => i.validity.state === 'expired').length,
          onHold: items.filter((i) => i.status === 'on_hold').length,
          sfMismatch: items.filter((i) => i.sf.mismatch).length,
        },
      };
    });
  }

  /**
   * FB-44 (N1204-26; Ben Whann, Dec 4): GET /quotes/mine/handoffs, the caller's quotes in Commit & Hand
   * Off. The stage is the workflow config's (its key and its name). A row is listed when the caller may
   * work its hand-off (`handoff.edit`, through the policy: the KAM on their own quotes, a sales leader and
   * an Admin on any they read; RLS has already limited the rows to what they may read).
   */
  async myHandoffs(withTx: OutcomeWithTx, actor: Actor): Promise<MyHandoffsResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        OutcomeService.workflow(tx),
      ]);
      const stage = workflow.stages.find((s) => s.key === COMMIT_STAGE_KEY);
      const gate = workflow.gates.find((g) => g.enabled && g.stageKey === COMMIT_STAGE_KEY) ?? null;
      // A grant held only on the KAM's own quotes is narrowed in SQL, before the list's cap; a sales
      // leader's or an Admin's (unqualified) is not. `can` below still decides each row.
      const ownOnly = !hasPermission(actor, 'handoff.edit');
      const listed = await listOpenInHandoffStage(
        tx,
        COMMIT_STAGE_KEY,
        ownOnly ? actor.userId : undefined,
      );
      const rows = listed.filter((row) =>
        can(actor, 'handoff.edit', {
          kamUserId: asUserId(row.quote.kamUserId),
          stageKey: row.quote.stageKey,
          ...(row.quote.region ? { region: row.quote.region } : {}),
        }),
      );
      const people = await listUsersByIds(
        tx,
        [...new Set(rows.flatMap((r) => [r.npiEngineerId, r.csrUserId]))].filter(
          (id): id is string => !!id,
        ),
      );
      const name = (id: string | null) =>
        (id && people.find((p) => p.id === id)?.displayName) ?? null;
      const items: HandoffListItem[] = rows.map((row) => {
        const q = row.quote;
        const resource = { kamUserId: asUserId(q.kamUserId), stageKey: q.stageKey };
        const step = nextStep(workflow, {
          stageKey: q.stageKey,
          status: q.status === 'on_hold' ? 'on_hold' : 'active',
          readerId: actor.userId,
          readerRoles: actor.roles,
          kam: { id: asUserId(q.kamUserId), name: row.kamName ?? null },
          reworkSince: null,
          hold:
            q.status === 'on_hold'
              ? { reviewDate: q.reviewDate, ownerName: null, reasonLabel: null }
              : null,
          work: {
            engineering: NO_WORK,
            pricing: NO_WORK,
          },
          payback: { waiting: false, canUpload: false },
          handoff: {
            awaitingNpi: awaitingNpiAssignment({
              enabled: ctx.outcome.npiAssignmentEnabled,
              stageKey: q.stageKey,
              completedAt: row.handoffCompletedAt,
              hasRecord: row.hasHandoffRecord,
            }),
            canAssignNpi:
              ctx.outcome.npiAssignmentEnabled && can(actor, 'handoff.review', resource),
          },
          // The list does not run G6's rules: the decision is offered as the decider's move, and the
          // quote's page says what it still needs.
          decidableGateKeys: gate && can(actor, gate.deciderPermission, resource) ? [gate.key] : [],
        });
        return {
          ...summaryDto(row, ctx),
          awardedAt: row.awardedAt ? new Date(row.awardedAt).toISOString() : null,
          npiEngineerName: name(row.npiEngineerId),
          csrName: name(row.csrUserId),
          promiseDate: row.promiseDate,
          handoffCompletedAt: row.handoffCompletedAt ? row.handoffCompletedAt.toISOString() : null,
          nextStep: describeNextStep(step, gate?.label),
        };
      });
      return { stageLabel: stage?.label ?? COMMIT_STAGE_KEY, items };
    });
  }

  /**
   * PUT /quotes/:qn/handoff: edit the Awarded hand-off record. Only on AWARDED quotes; `handoff.edit`
   * on the quote (the KAM on their own, SalesLeader, Admin). Only the keys sent change. The timeline
   * gets the field names (never values); the audit row keeps before/after.
   */
  async putHandoff(
    withTx: OutcomeWithTx,
    actor: Actor,
    quoteNumber: string,
    body: HandoffBody,
    meta: AuditMeta,
  ): Promise<HandoffResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        OutcomeService.workflow(tx),
      ]);
      const row = await getQuoteSummaryByNumber(tx, quoteNumber);
      if (!row) {
        throw new OutcomeError(404, OUTCOME_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
      }
      const q = row.quote;
      const state = (await loadQuoteState(tx, q.id))!;
      try {
        assertCan(actor, 'handoff.edit', state);
      } catch {
        throw new OutcomeError(
          403,
          OUTCOME_PROBLEM_CODES.notPermitted,
          'Only the quote’s KAM, a sales leader or an admin can edit the hand-off (handoff.edit)',
        );
      }
      if (ctx.outcome.receivingRolesError && body.receivingRole !== undefined) {
        throw new OutcomeError(
          422,
          OUTCOME_PROBLEM_CODES.rejected,
          ctx.outcome.receivingRolesError,
        );
      }
      const current = await getHandoffRecord(tx, q.id);
      // FB-36 (B.4): with the NPI hand-off lead's assignment switched on, it records the acceptance, so
      // the four acceptance controls are refused here; the rest of the card saves as before.
      const locked = handoffAcceptanceLockErrors({
        enabled: ctx.outcome.npiAssignmentEnabled,
        current: handoffValues(current),
        edit: body,
      });
      if (locked.length > 0) {
        throw new OutcomeError(
          422,
          OUTCOME_PROBLEM_CODES.rejected,
          'The NPI hand-off lead’s assignment records the hand-off acceptance',
          { errors: problemErrors(locked) },
        );
      }
      const plan = planHandoff({
        stageKey: q.stageKey,
        current: handoffValues(current),
        edit: body,
        actorId: actor.userId,
        now,
        receivingRoles: ctx.outcome.receivingRoles,
        // FB-36: while the NPI assignment records the acceptance, its fields are not re-validated.
        acceptanceLocked: ctx.outcome.npiAssignmentEnabled,
      });
      if (!plan.ok) {
        const status = plan.errors.some((e) => e.code === 'NOT_AWARDED') ? 409 : 422;
        throw new OutcomeError(
          status,
          OUTCOME_PROBLEM_CODES.rejected,
          'The hand-off was not saved',
          {
            errors: problemErrors(plan.errors),
          },
        );
      }

      const saved = await upsertHandoffRecord(tx, {
        quoteId: q.id,
        ...handoffColumns(plan.values),
        updatedBy: actor.userId,
        updatedAt: now,
        createdBy: current?.createdBy ?? actor.userId,
      });
      // The quote carries the CER reference too (architecture §5 "Links"), so lists can show it.
      if (plan.changed.includes('cerId')) {
        await updateQuote(tx, q.id, { cerId: plan.values.cerId });
      }
      if (plan.changed.length > 0 || plan.completion || plan.cerReadyChange) {
        await insertActivityEvent(tx, {
          quoteId: q.id,
          type: plan.completion === 'completed' ? 'handoff_completed' : 'handoff_updated',
          actorId: actor.userId,
          at: now,
          payload: {
            fields: plan.changed,
            ...(plan.completion ? { completion: plan.completion } : {}),
            // F-064: "Ready for CER development" ticked or cleared (who and when are in the audit row).
            ...(plan.cerReadyChange ? { cerReady: plan.cerReadyChange } : {}),
          },
          createdBy: actor.userId,
        });
        await recordAudit(tx, actor, meta, {
          at: now,
          action: 'update',
          entity: 'handoff_record',
          entityId: saved.id,
          quoteId: q.id,
          before: current ? { ...handoffValues(current) } : null,
          after: { ...plan.values },
        });
      }

      const raw = await listGateDecisionsWithNames(tx, q.id);
      return {
        customerDecision: await customerDecisionView(tx, {
          actor,
          workflow,
          settings: ctx.outcome,
          now,
          quote: q,
          state,
          sfStage: row.sfStage,
          decisions: raw,
        }),
      };
    });
  }

  /**
   * FB-36: PUT /quotes/:qn/handoff/npi-engineer (`handoff.review`) and /handoff/csr
   * (`handoff.assignCsr`). Assign or change the NPI project engineer (post-award) or the CSR of an
   * awarded quote, while the setting is on. The NPI assignment accepts an open hand-off (G6's
   * `COMMITTED` rule then passes with nobody ticking the old box); on one already accepted by hand it
   * records only the engineer. Audited (before and after), on the timeline, and the people concerned
   * are told once each, all in this transaction.
   */
  async assignHandoff(
    withTx: OutcomeWithTx,
    actor: Actor,
    quoteNumber: string,
    kind: HandoffAssignmentKind,
    body: HandoffAssignBody,
    meta: AuditMeta,
  ): Promise<HandoffResponse> {
    const now = this.now();
    const spec = ASSIGNMENT[kind];
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        OutcomeService.workflow(tx),
      ]);
      const row = await getQuoteSummaryByNumber(tx, quoteNumber);
      if (!row) {
        throw new OutcomeError(404, OUTCOME_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
      }
      const q = row.quote;
      const state = (await loadQuoteState(tx, q.id))!;
      try {
        assertCan(actor, spec.permission, state);
      } catch {
        throw new OutcomeError(403, OUTCOME_PROBLEM_CODES.notPermitted, spec.denied);
      }
      const current = await getHandoffRecord(tx, q.id);
      const assignee = await getUserWithRoles(tx, body.userId);
      const plan = planHandoffAssignment({
        kind,
        enabled:
          kind === 'npi' ? ctx.outcome.npiAssignmentEnabled : ctx.outcome.csrAssignmentEnabled,
        stageKey: q.stageKey,
        current: handoffValues(current),
        assignments: handoffAssignments(current),
        assignee: assignee
          ? {
              id: assignee.id,
              displayName: assignee.displayName,
              active: assignee.active,
              roles: assignee.roles,
              email: assignee.email,
              upn: assignee.upn,
            }
          : null,
        actorId: actor.userId,
        now,
        receivingRoles: ctx.outcome.receivingRoles,
        // FB-42 (N1204-14, N1204-15): who the NPI lead may assign; a CSR lead's own team, when listed.
        npiAssigneeRoles: ctx.outcome.npiAssigneeRoles,
        csrTeam: kind === 'csr' ? await csrTeamOf(tx, actor, ctx.outcome.csrTeams) : null,
      });
      if (!plan.ok) {
        throw new OutcomeError(
          plan.status,
          OUTCOME_PROBLEM_CODES.rejected,
          plan.errors[0]?.message ?? 'The assignment was not saved',
          { errors: problemErrors(plan.errors) },
        );
      }

      if (!plan.unchanged && current && assignee) {
        await upsertHandoffRecord(tx, {
          quoteId: q.id,
          ...handoffColumns(plan.values),
          ...assignmentColumns(plan.assignments),
          updatedBy: actor.userId,
          updatedAt: now,
          createdBy: current.createdBy ?? actor.userId,
        });
        const previous = plan.previousId ? await findUserById(tx, plan.previousId) : undefined;
        await insertActivityEvent(tx, {
          quoteId: q.id,
          type: spec.event,
          actorId: actor.userId,
          at: now,
          payload: {
            from: plan.previousId,
            fromName: previous?.displayName ?? null,
            to: assignee.id,
            toName: assignee.displayName,
            ...(kind === 'npi' ? { accepted: plan.accepted } : {}),
          },
          createdBy: actor.userId,
        });
        await recordAudit(tx, actor, meta, {
          at: now,
          action: 'update',
          entity: 'handoff_record',
          entityId: current.id,
          quoteId: q.id,
          before: { ...handoffValues(current), ...handoffAssignments(current) },
          after: {
            ...plan.values,
            ...plan.assignments,
            source: kind === 'npi' ? 'handoff:npi_assignment' : 'handoff:csr_assignment',
          },
        });
        const actorName = (await findUserById(tx, actor.userId))?.displayName ?? null;
        const entries =
          kind === 'npi'
            ? planNpiEngineerAssigned(asUserId(assignee.id), { kamUserId: asUserId(q.kamUserId) })
            : planCsrAssigned(asUserId(assignee.id));
        await deliverPlanned(
          tx,
          entries,
          actor.userId,
          (d) =>
            composeHandoffAssignment(d, {
              kind,
              quoteNumber: q.quoteNumber,
              assigneeName: assignee.displayName,
              actorName,
              accepted: plan.accepted,
            }),
          q.id,
          { at: now, log: this.opts.log },
        );
      }

      const raw = await listGateDecisionsWithNames(tx, q.id);
      return {
        customerDecision: await customerDecisionView(tx, {
          actor,
          workflow,
          settings: ctx.outcome,
          now,
          quote: q,
          state,
          sfStage: row.sfStage,
          decisions: raw,
        }),
      };
    });
  }

  /**
   * FB-39 (N1203-13; provisional): PUT /quotes/:qn/handoff/promise-date (`handoff.promiseDate`: the KAM
   * on their own quotes, a sales leader, the NPI hand-off lead, an Admin). Sets, changes or clears the
   * promise date on an awarded quote's hand-off record, and nothing else. The first date needs no reason;
   * a change to one already set does. On the timeline (both dates and the reason) and audited (before and
   * after, with the reason). The same date again changes nothing.
   */
  async putPromiseDate(
    withTx: OutcomeWithTx,
    actor: Actor,
    quoteNumber: string,
    body: HandoffPromiseDateBody,
    meta: AuditMeta,
  ): Promise<HandoffResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        OutcomeService.workflow(tx),
      ]);
      const row = await getQuoteSummaryByNumber(tx, quoteNumber);
      if (!row) {
        throw new OutcomeError(404, OUTCOME_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
      }
      const q = row.quote;
      const state = (await loadQuoteState(tx, q.id))!;
      try {
        assertCan(actor, 'handoff.promiseDate', state);
      } catch {
        throw new OutcomeError(
          403,
          OUTCOME_PROBLEM_CODES.notPermitted,
          'Only the quote’s KAM, a sales leader, the NPI hand-off lead or an admin can set the promise date (handoff.promiseDate)',
        );
      }
      const current = await getHandoffRecord(tx, q.id);
      const plan = planPromiseDate({
        stageKey: q.stageKey,
        hasRecord: !!current,
        current: current?.promiseDate ?? null,
        promiseDate: body.promiseDate,
        reason: body.reason,
      });
      if (!plan.ok) {
        throw new OutcomeError(
          plan.status,
          OUTCOME_PROBLEM_CODES.rejected,
          plan.errors[0]?.message ?? 'The promise date was not saved',
          { errors: problemErrors(plan.errors) },
        );
      }
      if (plan.changed && current) {
        await updateHandoffPromiseDate(tx, q.id, {
          promiseDate: plan.to,
          updatedBy: actor.userId,
          updatedAt: now,
        });
        await insertActivityEvent(tx, {
          quoteId: q.id,
          type: 'handoff_promise_date_set',
          actorId: actor.userId,
          at: now,
          payload: { from: plan.from, to: plan.to, reason: plan.reason },
          createdBy: actor.userId,
        });
        await recordAudit(tx, actor, meta, {
          at: now,
          action: 'update',
          entity: 'handoff_record',
          entityId: current.id,
          quoteId: q.id,
          before: { promiseDate: plan.from },
          after: { promiseDate: plan.to, reason: plan.reason, source: 'handoff:promise_date' },
        });
      }

      const raw = await listGateDecisionsWithNames(tx, q.id);
      return {
        customerDecision: await customerDecisionView(tx, {
          actor,
          workflow,
          settings: ctx.outcome,
          now,
          quote: q,
          state,
          sfStage: row.sfStage,
          decisions: raw,
        }),
      };
    });
  }

  /** GET /admin/reports/outcomes: counts by outcome and reason, win rate (expired excluded), capture rate. */
  async report(withTx: OutcomeWithTx): Promise<OutcomesReport> {
    const now = this.now();
    return withTx(async (tx) => {
      const workflow = await OutcomeService.workflow(tx);
      const rows = await listOutcomeReportRows(tx);
      const summary = summarizeOutcomes(rows, workflow, now);
      // D-15: the taxonomy is provisional until approved (reason rows carry `provisional`).
      const closingContexts = new Set(
        workflow.transitions
          .filter((t) => t.nextStatus === 'closed')
          .map(
            (t) =>
              workflow.outcomes.find((o) => o.gateKey === t.gateKey && o.key === t.outcomeKey)
                ?.reasonContext,
          ),
      );
      return {
        generatedAt: now.toISOString(),
        ...summary,
        taxonomyProvisional: workflow.reasonCodes.some(
          (r) => closingContexts.has(r.context) && r.provisional,
        ),
      };
    });
  }
}

/**
 * After a Customer Decision (G5), in the decision's transaction: an award opens the hand-off record
 * with the evidence (the reason code), the acceptance date and the document link, so the KAM only adds
 * the CER and who receives it. B-26: the award moves the quote to Commit & Hand Off (it no longer
 * closes it); G6 closes it Won. Returns whether a record was opened.
 *
 * FB-36: a new award (after a re-quote, too) starts with nobody assigned, and, while each setting is on,
 * tells the NPI hand-off lead(s) and the CSR leads to assign. Never at an earlier gate and never for any
 * other outcome; with both settings off nothing is sent, exactly as before.
 */
export async function onCustomerOutcome(
  tx: DbOrTx,
  input: {
    quoteId: string;
    actorId: string;
    effects: TransitionEffects;
    acceptedAt: string | null;
    acceptanceDocumentUrl: string | null;
    now: Date;
  },
): Promise<boolean> {
  const { effects } = input;
  if (effects.stageHistory.enter?.stageKey !== COMMIT_STAGE_KEY) return false;
  const values = handoffFromAward({
    reasonCode: effects.gateDecisionRecord.reasonCode,
    acceptedAt: input.acceptedAt,
    acceptanceDocumentUrl: input.acceptanceDocumentUrl,
  });
  if (!values) return false;
  await upsertHandoffRecord(tx, {
    quoteId: input.quoteId,
    ...handoffColumns(values),
    ...assignmentColumns(NO_HANDOFF_ASSIGNMENTS),
    // FB-39 (N1203-13): a new award opens a new hand-off, so its promise date starts empty too (the audit
    // trail keeps the earlier one).
    promiseDate: null,
    updatedBy: input.actorId,
    updatedAt: input.now,
    createdAt: input.now,
    createdBy: input.actorId,
  });
  await deliverAwardReviewNotices(tx, input);
  return true;
}

/** FB-36 (B.1, C.1): the award's notices to the reviewers, each behind its own setting (seeded off). */
async function deliverAwardReviewNotices(
  tx: DbOrTx,
  input: { quoteId: string; actorId: string; now: Date },
): Promise<void> {
  const [npiOn, csrOn] = await Promise.all([
    getSetting(tx, HANDOFF_NPI_ASSIGNMENT_SETTING),
    getSetting(tx, HANDOFF_CSR_ASSIGNMENT_SETTING),
  ]);
  const kinds: HandoffAssignmentKind[] = [];
  if (npiOn === true) kinds.push('npi');
  if (csrOn === true) kinds.push('csr');
  if (kinds.length === 0) return;
  const quote = await getQuoteById(tx, input.quoteId);
  if (!quote) return;
  const actorName = (await findUserById(tx, input.actorId))?.displayName ?? null;
  for (const kind of kinds) {
    await deliverPlanned(
      tx,
      planHandoffReviewRequested(kind),
      input.actorId,
      () => composeAwardReview(kind, quote.quoteNumber, actorName),
      input.quoteId,
      { at: input.now },
    );
  }
}
