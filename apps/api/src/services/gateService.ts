import type {
  GateDecisionBody,
  GateDecisionResponse,
  GateQueueResponse,
  QuoteDetail,
} from '@ccq/contracts';
import { GATE_PROBLEM_CODES } from '@ccq/contracts';
import type { Tx } from '@ccq/db';
import {
  getLeadReview,
  getPricingRecord,
  getQuoteSummaryByNumber,
  getSetting,
  insertActivityEvent,
  listCapacityEvidenceWithNames,
  listG4Signoffs,
  listGateQueue,
  listQuoteItems,
  listUsersByIds,
  hasGateDecision,
  loadQuoteState,
  lockQuoteByNumber,
  loadWorkflowConfigInput,
  persistTransition,
  setLeadReview,
  updateQuote,
  upsertPricingRecord,
} from '@ccq/db/repos';
import {
  CUSTOMER_DECISION_STAGE_KEY,
  additionalApprovalErrors,
  capacityEvidenceErrors,
  DomainError as DomainErrorClass,
  ENG_QUEUE_STAGE_KEY,
  HISTORICAL_CAPITAL_OUTCOME,
  asUserId,
  awardDetailErrors,
  isValidityLapsed,
  validityStatus,
  PRICING_QUEUE_STAGE_KEY,
  RECOST_OUTCOME,
  RELEASE_GATE_KEY,
  can,
  canApproveCapacityInDecision,
  capacityApprovalErrors,
  capitalNeed,
  evaluateTransition,
  exceptionNoteErrors,
  isForwardOutcome,
  packOutRequirementErrors,
  flexiblePackOutErrors,
  parseWorkflowConfig,
  planProposalRelease,
  quotingWarnings,
  withoutHiddenWarnings,
  releasesProposal,
  reviewWarnings,
  withCapacityApproved,
  withDerivedFields,
  type Actor,
  type DomainError,
  type PlannedActivityEvent,
  type ProposalReleasePlan,
  type PlannedNotification,
  type PricingRecordValues,
  type QuoteState,
  type TransitionEffects,
  type TransitionRequest,
  type WorkflowConfig,
} from '@ccq/domain';

import { writeCapacitySignoff } from './capacity-signoff';
import { finalReviewChecks, sendCapitalNotice } from './commercial';
import { onEngQueueArrival } from './engineering-arrival';
import { itemEvidenceCounts, loadCapacitySignoffMinEvidence } from './engineering-view';
import { applyFieldFlagsOnDecision } from './field-flags';
import { deliverDecisionNotifications } from './handoff-notifications';
import type { AuditMeta } from './intake';
import { priceBelowFloorInput } from './model-summary';
import { onCustomerOutcome } from './outcome';
import { onPricingArrival, recordColumns, recordValues } from './pricing-view';
import { summaryDto, type QuoteReadService, type QuoteViewContext } from './quotes';
import type { ScoringService } from './scoring';
import type { SfWritebackService } from './sfWriteback';
import { recordAudit } from '../plugins/audit';

export type GateWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** A failure the route turns into problem+json. `errors` carries every domain error, not just the first. */
export class GateError extends Error {
  constructor(
    readonly status: 403 | 404 | 409 | 422,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'GateError';
  }
}

/**
 * After-commit observer of what a decision planned (declared `notify` targets). The notifications
 * themselves are written inside the decision's transaction (FB-05, `deliverDecisionNotifications`); this
 * hook only lets the app log them or a test observe them. A failure here never undoes a decision.
 */
export type NotificationHook = (
  notifications: readonly PlannedNotification[],
  context: { quoteId: string; quoteNumber: string; gateKey: string; outcomeKey: string },
) => Promise<void> | void;

export interface GateServiceOptions {
  scoring: ScoringService;
  quotes: QuoteReadService;
  notify?: NotificationHook;
  /** FB-29: queues the Salesforce write-back in the decision's transaction (never blocks it). */
  sfWriteback?: SfWritebackService;
  now?: () => Date;
}

/** Codes that mean "you may not", reported as 403 rather than 422. */
/**
 * Facts a decision supplies with itself: a hold's review date, the date the customer accepted. A rule
 * that requires one must be met by the decision being recorded, never by what the quote already holds.
 * The stored facts reuse both names for other things: `review_date` is the date left by an earlier
 * hold, and `accepted_at` is the engineering review's (the moment the engineer accepted the work).
 * Read from the quote, a second hold with no date and an Awarded with no acceptance date both passed.
 */
const DECISION_SUPPLIED_FACTS = ['review_date', 'accepted_at'] as const;

function withoutDecisionSuppliedFacts(fields: QuoteState['fields']): QuoteState['fields'] {
  const own: Record<string, unknown> = { ...fields };
  for (const fact of DECISION_SUPPLIED_FACTS) delete own[fact];
  return own;
}

const FORBIDDEN_CODES = new Set(['NOT_PERMITTED', 'SEGREGATION', 'TIER_APPROVER_REQUIRED']);

/** Codes that mean "the quote moved on while you were deciding" (DR-cross-cutting-01), reported as 409. */
const MOVED_ON_CODES = new Set(['WRONG_STAGE', 'QUOTE_CLOSED']);

const problemErrors = (errors: readonly DomainError[]) =>
  errors.map((e) => ({
    path: e.field ? `/${e.field}` : '/',
    message: e.message,
    code: e.code,
  }));

/**
 * The generic gate-decision service (B-08), used for G1 and reused unchanged by G2–G5:
 *
 *   load quote (RLS) → domain `evaluateTransition` (+ qualification exception note) → in ONE transaction:
 *   gate_decision (evidence: score breakdown, warnings, key intake fields) · hold interval · stage_history ·
 *   quote row · activity_event · audit_event · review_date for holds → rescore → commit → notification hook.
 *
 * The service decides nothing itself: every rule (stage, decider permission, segregation, required fields,
 * note / reason / review date) is the domain's, driven by the workflow config tables.
 */
export class GateService {
  private readonly now: () => Date;
  private readonly notify: NotificationHook;

  constructor(private readonly opts: GateServiceOptions) {
    this.now = opts.now ?? (() => new Date());
    this.notify = opts.notify ?? (() => undefined);
  }

  private static async workflow(tx: Tx): Promise<WorkflowConfig> {
    return parseWorkflowConfig(await loadWorkflowConfigInput(tx));
  }

  async decide(
    withTx: GateWithTx,
    actor: Actor,
    quoteNumber: string,
    gateKey: string,
    body: GateDecisionBody,
    meta: AuditMeta,
  ): Promise<GateDecisionResponse> {
    const now = this.now();
    const { response, effects } = await withTx(async (tx) => {
      const workflow = await GateService.workflow(tx);
      const gate = workflow.gates.find((g) => g.key === gateKey);
      if (!gate) {
        throw new GateError(404, GATE_PROBLEM_CODES.unknownGate, `No gate ${gateKey}`);
      }
      // DR-cross-cutting-01: lock the quote row before reading its stage. Two decisions on one quote
      // (two approvers, two tabs) then run one after the other, and the second sees what the first did.
      if (!(await lockQuoteByNumber(tx, quoteNumber))) {
        throw new GateError(404, GATE_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
      }
      const row = await getQuoteSummaryByNumber(tx, quoteNumber);
      if (!row) throw new GateError(404, GATE_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
      const ctx = await this.opts.quotes.context(tx, actor, now);
      // B-26: the rules also read the server-derived fields (Legal review required, pass-through).
      const state = withDerivedFields(
        (await loadQuoteState(tx, row.quote.id))!,
        ctx.commercial.derived,
      );
      const before = summaryDto(row, ctx);

      const request: TransitionRequest = {
        gateKey,
        outcomeKey: body.outcomeKey,
        ...(body.note !== undefined ? { note: body.note } : {}),
        ...(body.reasonCode !== undefined ? { reasonCode: body.reasonCode } : {}),
        ...(body.targetStageKey !== undefined ? { targetStageKey: body.targetStageKey } : {}),
        ...(body.holdUntil !== undefined || body.holdOwnerId !== undefined
          ? {
              payload: {
                ...(body.holdUntil !== undefined ? { review_date: body.holdUntil } : {}),
                // B-26: every hold names its owner.
                ...(body.holdOwnerId !== undefined ? { hold_owner_id: body.holdOwnerId } : {}),
              },
            }
          : {}),
        ...(body.closureOwnerId !== undefined
          ? { closureOwnerId: asUserId(body.closureOwnerId) }
          : {}),
      };

      // B-12: Approve releases the proposition: it sets proposal_issued_at (default now, editable to
      // the actual send date) and validity_until (issued + validity_days_default, config, D-12).
      const extraErrors: DomainError[] = [];
      let proposal: Extract<ProposalReleasePlan, { ok: true }> | null = null;
      if (releasesProposal(workflow, gateKey, body.outcomeKey)) {
        if (ctx.release.validityDays === null) {
          extraErrors.push(
            new DomainErrorClass('INVALID_CONFIG', ctx.release.validityError ?? 'Invalid validity'),
          );
        } else {
          const plan = planProposalRelease({
            now,
            issuedAt: body.proposalIssuedAt ? new Date(body.proposalIssuedAt) : null,
            validityDays: ctx.release.validityDays,
          });
          if (plan.ok) proposal = plan;
          else extraErrors.push(...plan.errors);
        }
      } else if (body.proposalIssuedAt !== undefined) {
        extraErrors.push(
          new DomainErrorClass(
            'INVALID_PROPOSAL_DATE',
            'A proposal date applies only to the decision that releases the proposition',
            'proposalIssuedAt',
          ),
        );
      }
      // B-13: the Customer Decision (G5) fields. The server works out whether the validity has passed
      // ("No response / Expired" needs that, or a note); an award brings its acceptance date and link,
      // a loss may name the competitor. They are kept on the decision (payload) as evidence. FB-34
      // (N1201-01): a Lost closure also writes the competitor to quote.outcome_competitor (reportable),
      // in the same transaction (persistTransition); any other outcome keeps it in the payload only.
      const atCustomer = gate.stageKey === CUSTOMER_DECISION_STAGE_KEY;
      const customerFields = {
        accepted_at: body.acceptedAt,
        acceptance_document_url: body.acceptanceDocumentUrl?.trim() || undefined,
        competitor: body.competitor?.trim() || undefined,
      };
      if (atCustomer) {
        request.payload = {
          ...request.payload,
          validity_lapsed: isValidityLapsed(row.quote.validityUntil, now),
          ...Object.fromEntries(Object.entries(customerFields).filter(([, v]) => v !== undefined)),
        };
        extraErrors.push(
          ...awardDetailErrors(
            {
              acceptedAt: body.acceptedAt ?? null,
              acceptanceDocumentUrl: customerFields.acceptance_document_url ?? null,
            },
            now,
          ),
        );
      } else {
        for (const [key, value] of Object.entries({
          acceptedAt: body.acceptedAt,
          acceptanceDocumentUrl: body.acceptanceDocumentUrl,
          competitor: body.competitor,
        })) {
          if (value !== undefined) {
            extraErrors.push(
              new DomainErrorClass(
                'INVALID_VALUE',
                `${key} applies only to the customer's outcome (Customer Decision)`,
                key,
              ),
            );
          }
        }
      }
      // B-26: a named hold owner must be an active user.
      let holdOwnerName: string | null = null;
      if (body.holdOwnerId !== undefined) {
        const [owner] = await listUsersByIds(tx, [body.holdOwnerId]);
        holdOwnerName = owner?.displayName ?? null;
        if (!owner?.active) {
          extraErrors.push(
            new DomainErrorClass(
              'INVALID_VALUE',
              'The hold owner must be an active CCQ user',
              'holdOwnerId',
            ),
          );
        }
      }
      // B-13 (CR-39): a named closure owner must be an active user.
      if (body.closureOwnerId !== undefined) {
        const [owner] = await listUsersByIds(tx, [body.closureOwnerId]);
        if (!owner?.active) {
          extraErrors.push(
            new DomainErrorClass(
              'INVALID_CLOSURE_OWNER',
              'The closure owner must be an active CCQ user',
              'closureOwnerId',
            ),
          );
        }
      }
      // A malformed approver-tier setting must not silently switch the control off: refuse G4.
      if (gateKey === RELEASE_GATE_KEY && ctx.release.tiersError) {
        extraErrors.push(new DomainErrorClass('INVALID_CONFIG', ctx.release.tiersError));
      }
      // FB-08 (F-082, off until A-035): extra Final Review sign-offs (g4_additional_approvals). A
      // malformed setting refuses G4 Approve rather than silently dropping the control.
      if (gateKey === RELEASE_GATE_KEY && body.outcomeKey === 'approve') {
        const setting = ctx.commercial.additionalApprovals;
        if (!setting) {
          extraErrors.push(
            new DomainErrorClass(
              'INVALID_CONFIG',
              ctx.commercial.additionalApprovalsError ?? 'g4_additional_approvals is invalid',
            ),
          );
        } else {
          extraErrors.push(
            ...additionalApprovalErrors(
              setting,
              state.fields,
              await listG4Signoffs(tx, row.quote.id, row.quote.version),
              gateKey,
              body.outcomeKey,
            ),
          );
        }
      }
      // FB-01 (F-069): open checks owned by other roles (terms, Legal) are warnings for the approver,
      // not blockers (unless `g4_required_checks` names them). The decision records the warnings the
      // approver saw; a screen that is out of date (a warning it did not show) is refused.
      let reviewChecks: Awaited<ReturnType<typeof finalReviewChecks>> | null = null;
      let priceBelowFloor: Awaited<ReturnType<typeof priceBelowFloorInput>>;
      if (gateKey === RELEASE_GATE_KEY) {
        reviewChecks = await finalReviewChecks(tx, ctx.commercial, row.quote, state, actor);
        // FB-54 Part A: while the price check is on, PRICE_BELOW_FLOOR is recomputed here, at decision
        // time, and recorded with the decision whether or not the approver's screen showed it (it is not
        // in the STALE_WARNINGS check below; a hidden warning is left out, as for every FB-41 warning).
        priceBelowFloor = await priceBelowFloorInput(tx, row.quote.id);
        const open = reviewChecks.warnings.map((w) => w.code);
        const seen = body.acknowledgedWarnings;
        const unseen = seen ? open.filter((code) => !seen.includes(code)) : [];
        if (unseen.length > 0) {
          extraErrors.push(
            new DomainErrorClass(
              'STALE_WARNINGS',
              `The quote changed: reload to see ${unseen.join(', ')} before deciding`,
              'acknowledgedWarnings',
            ),
          );
        }
        request.payload = { ...request.payload, acknowledgedWarnings: open };
      } else if (body.acknowledgedWarnings !== undefined) {
        extraErrors.push(
          new DomainErrorClass(
            'INVALID_VALUE',
            'acknowledgedWarnings applies only to Final Review (G4)',
            'acknowledgedWarnings',
          ),
        );
      }
      if (proposal) {
        request.payload = {
          ...request.payload,
          proposal_issued_at: proposal.proposalIssuedAt.toISOString(),
          validity_until: proposal.validityUntil,
          validity_days: proposal.validityDays,
        };
      }
      // FB-16 (W13-18): a decider who holds capacity.signoff signs capacity off with the G2 decision
      // ("Capacity approved (I'm signing it off)"). Only while capacity is not yet signed (a block is never
      // overridden here). The rules then run against the approved sign-off, and the sign-off is written
      // just before the decision, in this transaction. FB-39 (N1203-12): only the assigned production
      // scheduler holds capacity.signoff and they decide no gate, so with the seeded matrix nobody can, and
      // `capacityApproved: true` is refused (422) for the engineering lead.
      const decisionRules = [
        ...gate.requiredFields,
        ...(workflow.outcomes.find((o) => o.gateKey === gateKey && o.key === body.outcomeKey)
          ?.requiredFields ?? []),
      ];
      extraErrors.push(
        ...capacityApprovalErrors(actor, state, decisionRules, body.capacityApproved),
      );
      const approvesCapacity =
        body.capacityApproved === true && canApproveCapacityInDecision(actor, state, decisionRules);
      // FB-44 (N1204-27): an approval inside the decision needs the same evidence as the sign-off route.
      if (approvesCapacity) {
        const [items, rows, minPerItem] = await Promise.all([
          listQuoteItems(tx, row.quote.id),
          listCapacityEvidenceWithNames(tx, row.quote.id),
          loadCapacitySignoffMinEvidence(tx),
        ]);
        extraErrors.push(
          ...capacityEvidenceErrors(
            'approved',
            itemEvidenceCounts(
              items,
              rows.map(({ row: r }) => r),
            ),
            minPerItem,
          ).map((e) => new DomainErrorClass(e.code, e.message, 'capacityApproved')),
        );
      }
      const decisionState = approvesCapacity
        ? { ...state, fields: withCapacityApproved(state.fields) }
        : state;
      // FB-16 (W13-14): one pack-out count on a forward outcome out of Engineering, while
      // `pack_out_rule.requireOneOf` is on (seeded off until Engineering confirms, W13-W7).
      if (
        gate.stageKey === ENG_QUEUE_STAGE_KEY &&
        isForwardOutcome(workflow, gateKey, body.outcomeKey)
      ) {
        extraErrors.push(...packOutRequirementErrors(ctx.packOutRule, state.fields));
        // FB-59 (N1210-20): "Customer accepts several" at intake: Engineering chooses the pack method.
        extraErrors.push(...flexiblePackOutErrors(state.fields, ctx.flexiblePackOutCodes));
      }

      // The rules are judged without the stored facts a decision must supply itself (see
      // DECISION_SUPPLIED_FACTS). Only this copy is stripped: the evidence kept with the decision (the
      // engineer's acceptance time among it) and everything below still read the full state.
      const ruleState: QuoteState = {
        ...decisionState,
        fields: withoutDecisionSuppliedFacts(decisionState.fields),
      };
      const result = evaluateTransition(workflow, ruleState, actor, request, now, {
        approverTiers: ctx.release.approverTiers,
      });
      const errors = [
        ...(result.ok ? [] : result.errors),
        ...exceptionNoteErrors(ctx.qualification, before.warnings, request),
        ...extraErrors,
      ];
      if (errors.length > 0) {
        if (errors.some((e) => FORBIDDEN_CODES.has(e.code))) {
          throw new GateError(
            403,
            GATE_PROBLEM_CODES.notPermitted,
            errors
              .filter((e) => FORBIDDEN_CODES.has(e.code))
              .map((e) => e.message)
              .join('; '),
          );
        }
        // DR-cross-cutting-01 / DR-approver-leadership-admin-13: the gate was already decided (by someone
        // else, or in another tab) and the quote has moved on, or it is already on hold. Plain 409.
        if (errors.some((e) => e.code === 'ALREADY_ON_HOLD')) {
          throw new GateError(
            409,
            GATE_PROBLEM_CODES.alreadyDecided,
            'This quote is already on hold. Record a decision to end the hold.',
            { title: 'This quote is already on hold' },
          );
        }
        if (
          errors.some((e) => MOVED_ON_CODES.has(e.code)) &&
          (await hasGateDecision(tx, row.quote.id, gateKey))
        ) {
          throw new GateError(
            409,
            GATE_PROBLEM_CODES.alreadyDecided,
            'This quote was already decided. Reload the page to see where it is now.',
            { title: 'This quote was already decided' },
          );
        }
        throw new GateError(422, GATE_PROBLEM_CODES.rejected, 'The decision was not accepted', {
          errors: problemErrors(errors),
        });
      }
      const planned = (result as { ok: true; effects: TransitionEffects }).effects;

      // Evidence snapshot: what the decider saw (the domain records the rule fields; we add context).
      const decisionRecord = {
        ...planned.gateDecisionRecord,
        evidence: {
          ...planned.gateDecisionRecord.evidence,
          priority: before.priority.visible
            ? {
                score: before.priority.score,
                tier: before.priority.tier,
                computedTier: before.priority.computedTier,
                modelVersion: before.priority.modelVersion,
                breakdown: before.priority.breakdown,
                unknowns: before.priority.unknowns,
              }
            : null,
          warnings: before.warnings,
          // Who decided, in which role (the audit row keeps the roles too; this keeps them with the decision).
          decidedByRoles: [...actor.roles],
          // B-12: what an approval set, and what the approver was told to weigh.
          ...(proposal
            ? {
                release: {
                  proposalIssuedAt: proposal.proposalIssuedAt.toISOString(),
                  validityUntil: proposal.validityUntil,
                  validityDays: proposal.validityDays,
                },
              }
            : {}),
          ...(gateKey === RELEASE_GATE_KEY
            ? {
                review: {
                  warnings: [
                    ...(reviewChecks?.warnings ?? []),
                    ...finalReviewWarnings(
                      state,
                      before.warnings,
                      ctx.commercial.derived.capitalNeededAboveUsd,
                      ctx.commercial.finalReviewHiddenWarnings,
                      priceBelowFloor,
                    ),
                  ],
                  // FB-01 (F-069): the terms and Legal review as the approver saw them.
                  termsAndLegal: reviewChecks?.termsAndLegal ?? null,
                },
              }
            : {}),
          // B-13: what the KAM saw at the customer's decision (validity countdown, proposal date).
          ...(atCustomer
            ? {
                customer: {
                  proposalIssuedAt: row.quote.proposalIssuedAt?.toISOString() ?? null,
                  validity: validityStatus(row.quote.validityUntil, now, ctx.outcome.warningDays),
                  sfStage: row.sfStage ?? null,
                },
              }
            : {}),
          // B-10: G2 keeps the engineering solution and capacity rows exactly as the decider saw them.
          ...(gate.stageKey === ENG_QUEUE_STAGE_KEY
            ? {
                engineering: {
                  ...engineeringEvidence(decisionState),
                  // FB-16 (W13-18): capacity was signed off by the decider with this decision.
                  capacityApprovedInDecision: approvesCapacity,
                },
              }
            : {}),
          // B-11: G3 keeps what Pricing was warned about (pending capital, costing not attested…).
          ...(gate.stageKey === PRICING_QUEUE_STAGE_KEY
            ? { quoting: { warnings: quotingWarnings(pricingEvidence(state)) } }
            : {}),
          intake: {
            quoteNumber: before.quoteNumber,
            customerName: before.customerName,
            customerStatus: before.customerStatus,
            requestClass: before.requestClass,
            productFamily: before.productFamily,
            market: before.market,
            subMarket: before.subMarket,
            resin: before.resin,
            estAnnualVolume: before.estAnnualVolume,
            estAnnualRevenue: before.estAnnualRevenue,
            expectedCloseDate: before.expectedCloseDate,
          },
        },
      };
      // FB-17 (W13-26): the timeline's hold entry names the owner and the reason in words, as they
      // were when the hold was placed (the domain plans the ids and codes; names are looked up here).
      const decidedOutcome = workflow.outcomes.find(
        (o) => o.gateKey === gateKey && o.key === body.outcomeKey,
      );
      const holdReasonLabel =
        workflow.reasonCodes.find(
          (r) =>
            r.code === planned.gateDecisionRecord.reasonCode &&
            r.context === decidedOutcome?.reasonContext,
        )?.label ?? null;
      const withDetail = (e: PlannedActivityEvent, detail: Record<string, unknown>) => ({
        ...e,
        payload: { ...e.payload, ...detail },
      });
      const activityEvents = planned.activityEvents.map((e) =>
        e.type === 'hold_started'
          ? withDetail(e, { ownerName: holdOwnerName, reasonLabel: holdReasonLabel })
          : e.type === 'hold_ended'
            ? withDetail(e, { outcomeLabel: decidedOutcome?.label ?? null })
            : e,
      );
      const effects: TransitionEffects = {
        ...planned,
        activityEvents,
        gateDecisionRecord: decisionRecord,
      };

      // FB-16 (W13-18): the lead's capacity approval, recorded first (its own timeline entry and audit
      // row), then the decision. One transaction: neither exists without the other.
      if (approvesCapacity) {
        await writeCapacitySignoff(
          tx,
          actor,
          meta,
          row.quote.id,
          { status: 'approved', note: null },
          now,
          { inDecision: true },
        );
      }
      await persistTransition(tx, effects, {
        actorRoles: actor.roles,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        requestId: meta.requestId ?? null,
        clientApp: meta.clientApp ?? null,
      });
      // FB-38 (N1203-10; switched off in the seed): a send-back to the KAM sends the quote's open field
      // flags with it; a decision that moves the quote on clears them. Same transaction as the decision.
      await applyFieldFlagsOnDecision(tx, actor, meta, {
        quoteId: row.quote.id,
        enteredStageKey: effects.stageHistory.enter?.stageKey ?? null,
        source: `gate:${gateKey}/${body.outcomeKey}`,
        at: now,
      });
      if (body.holdUntil && effects.nextStatus === 'on_hold') {
        await updateQuote(tx, row.quote.id, { reviewDate: body.holdUntil });
      }
      // B-26 (slide 12): "Rework (re-cost)" keeps the quote in Quoting and clears the costing
      // attestation, so the cost sheet is redone before the price can advance.
      if (gateKey === 'G3' && body.outcomeKey === RECOST_OUTCOME) {
        const pricing = await getPricingRecord(tx, row.quote.id);
        const current = recordValues(pricing);
        if (current?.costingCompleted) {
          await upsertPricingRecord(tx, {
            ...recordColumns({
              ...current,
              costingCompleted: false,
              costingAttestedBy: null,
              costingAttestedAt: null,
            }),
            quoteId: row.quote.id,
            quoteVersion: effects.nextVersion,
            createdBy: pricing?.createdBy ?? actor.userId,
          });
        }
        // PL-03: the re-cost is the lead sending the pricing work back, so the pricer's Quoting tab
        // shows "Sent back to <pricer> by <lead>" with the decision's note, and a submitted round
        // opens again for them (it would otherwise stay locked as "Submitted to the pricing lead").
        const review = await getLeadReview(tx, row.quote.id, 'pricing');
        const returnNote = body.note?.trim() || null;
        await setLeadReview(tx, row.quote.id, 'pricing', {
          submittedAt: null,
          submittedBy: null,
          returnedAt: now,
          returnedBy: actor.userId,
          returnNote,
        });
        await recordAudit(tx, actor, meta, {
          action: 'update',
          entity: 'quote',
          entityId: row.quote.id,
          quoteId: row.quote.id,
          before: {
            pricingSubmittedAt: review.submittedAt?.toISOString() ?? null,
            pricingSubmittedBy: review.submittedBy,
          },
          after: {
            pricingSubmittedAt: null,
            pricingReturnedAt: now.toISOString(),
            pricingReturnNote: returnNote,
            source: `gate:${gateKey}/${RECOST_OUTCOME}`,
          },
          at: now,
        });
      }
      if (proposal) {
        await updateQuote(tx, row.quote.id, {
          proposalIssuedAt: proposal.proposalIssuedAt,
          validityUntil: proposal.validityUntil,
          // B-13: a new validity date is a fresh countdown for the expiry job.
          validityExpiredFlaggedAt: null,
        });
        await insertActivityEvent(tx, {
          quoteId: row.quote.id,
          type: 'proposal_released',
          actorId: actor.userId,
          at: now,
          payload: {
            issuedAt: proposal.proposalIssuedAt.toISOString(),
            validityUntil: proposal.validityUntil,
            validityDays: proposal.validityDays,
          },
          createdBy: actor.userId,
        });
      }
      // B-13: an award opens the hand-off record (evidence, acceptance date, document link).
      if (atCustomer) {
        await onCustomerOutcome(tx, {
          quoteId: row.quote.id,
          actorId: actor.userId,
          effects,
          acceptedAt: body.acceptedAt ?? null,
          acceptanceDocumentUrl: customerFields.acceptance_document_url ?? null,
          now,
        });
      }
      // B-10: a quote entering Engineering Review waits for acceptance again (the review fields are kept)
      // and may tell Market Development.
      if (effects.stageHistory.enter?.stageKey === ENG_QUEUE_STAGE_KEY) {
        await onEngQueueArrival(tx, row.quote, actor.userId);
      }
      // B-11: entering Quoting starts this version's pricing record (references carried forward) and a
      // new lead-review round.
      const entered = effects.stageHistory.enter?.stageKey;
      if (entered === PRICING_QUEUE_STAGE_KEY) {
        await onPricingArrival(
          tx,
          { id: row.quote.id, quoteNumber, version: effects.nextVersion },
          { actor, meta, at: now },
        );
      }
      // FB-05 (F-079): the declared `notify` targets, the next owner and the KAM are told, once each,
      // in-app and by email (B-18), in this transaction: a rolled-back decision leaves nothing behind.
      await deliverDecisionNotifications(
        tx,
        {
          quote: { id: row.quote.id, quoteNumber },
          actorId: actor.userId,
          state,
          effects,
          workflow,
          proposal,
        },
        undefined,
      );
      // FB-29 (N19-01): queue the Salesforce write-back (switched off by default). In this transaction, so
      // a rolled-back decision leaves no row; it never throws, so it never blocks the decision.
      await this.opts.sfWriteback?.onGateDecision(tx, {
        quote: { id: row.quote.id, quoteNumber, sfOpportunityId: row.quote.sfOpportunityId },
        gateKey,
        gateStageKey: gate.stageKey,
        outcomeKey: body.outcomeKey,
        enteredStageKey: effects.stageHistory.enter?.stageKey ?? null,
        actor,
        meta,
        at: now,
      });
      // FB-17 (W13-22): capital is no longer a choice at G2. When a decision moves the quote on out of
      // Engineering and the preliminary capital says capital is needed (`eng_capital_needed`, from
      // app_setting `capital_needed_above_usd`), the quote is flagged "capital likely" (so G3 asks for
      // capital readiness and the payback step applies), Capital Management gets its early notice, and
      // Pricing's capital readiness starts on pending. Audited, and on the timeline. The switched-off
      // "Advance – capital required" is left to the setting below, as before.
      const capitalNeededNow =
        gate.stageKey === ENG_QUEUE_STAGE_KEY &&
        body.outcomeKey !== HISTORICAL_CAPITAL_OUTCOME &&
        isForwardOutcome(workflow, gateKey, body.outcomeKey) &&
        state.fields.eng_capital_needed === true;
      if (capitalNeededNow) {
        const { prelimCapitalUsd } = capitalNeed(
          state.fields,
          ctx.commercial.derived.capitalNeededAboveUsd,
        );
        const alreadyFlagged = row.quote.capitalLikely;
        if (!alreadyFlagged) {
          await updateQuote(tx, row.quote.id, {
            capitalLikely: true,
            capitalLikelySetBy: actor.userId,
            capitalLikelySetAt: now,
          });
          await recordAudit(tx, actor, meta, {
            action: 'update',
            entity: 'quote',
            entityId: row.quote.id,
            quoteId: row.quote.id,
            before: { capitalLikely: false },
            after: { capitalLikely: true, source: `gate:${gateKey}`, prelimCapitalUsd },
            at: now,
          });
          await sendCapitalNotice(tx, ctx.commercial, row.quote, actor.userId, now);
        }
        await insertActivityEvent(tx, {
          quoteId: row.quote.id,
          type: 'capital_needed',
          actorId: actor.userId,
          at: now,
          payload: { gateKey, prelimCapitalUsd, capitalLikelySet: !alreadyFlagged },
          createdBy: actor.userId,
        });
      }
      // B-10: e.g. G2 "Capital required" starts Pricing's capital readiness on pending (config). FB-17:
      // that outcome is switched off; the lookup stays so it behaves as before wherever it is still on.
      // FB-21 (N17-19): every other entry into Quoting starts on `capital_readiness_default`
      // (`onPricingArrival`, above). Audited when it changes the readiness.
      const readinessByOutcome =
        (await getSetting<Record<string, string>>(tx, 'capital_readiness_on_outcome')) ?? {};
      const readiness = readinessByOutcome[`${gateKey}:${body.outcomeKey}`] ?? null;
      if (readiness) {
        const pricing = await getPricingRecord(tx, row.quote.id);
        const current = recordValues(pricing);
        if (current?.capitalReadiness !== readiness) {
          const saved = await upsertPricingRecord(tx, {
            ...(current ? recordColumns(current) : {}),
            quoteId: row.quote.id,
            quoteVersion: effects.nextVersion,
            capitalReadiness: readiness,
            createdBy: pricing?.createdBy ?? actor.userId,
          });
          await recordAudit(tx, actor, meta, {
            action: 'update',
            entity: 'pricing_record',
            entityId: saved.id,
            quoteId: row.quote.id,
            before: { capitalReadiness: current?.capitalReadiness ?? null },
            after: {
              capitalReadiness: readiness,
              source: `capital_readiness_on_outcome:${gateKey}:${body.outcomeKey}`,
              quoteVersion: effects.nextVersion,
            },
            at: now,
          });
        }
      }
      if (effects.nextStatus !== 'closed') {
        await this.opts.scoring.recalculate(tx, row.quote.id, actor.userId, now, `gate:${gateKey}`);
      }

      const quote = (await this.opts.quotes.detail(tx, workflow, ctx, quoteNumber))!;
      const decision = quote.decisions[0]!;
      return { response: { decision, quote }, effects };
    });

    await this.notify(effects.notifications, {
      quoteId: response.quote.id,
      quoteNumber,
      gateKey,
      outcomeKey: body.outcomeKey,
    });
    return response;
  }

  /**
   * Quotes waiting for a gate, highest priority first: open quotes in the gate's stage that are not back
   * with the KAM for rework. Anyone who can read quotes may look; `canDecide` says whether they decide.
   */
  async queue(withTx: GateWithTx, actor: Actor, gateKey: string): Promise<GateQueueResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const workflow = await GateService.workflow(tx);
      const gate = workflow.gates.find((g) => g.key === gateKey);
      if (!gate) throw new GateError(404, GATE_PROBLEM_CODES.unknownGate, `No gate ${gateKey}`);
      const ctx: QuoteViewContext = await this.opts.quotes.context(tx, actor, now);
      const rows = gate.enabled
        ? await listGateQueue(tx, { stageKey: gate.stageKey, submittedOnly: true })
        : [];
      return {
        gate: { key: gate.key, label: gate.label, stageKey: gate.stageKey, enabled: gate.enabled },
        // A grant limited to the caller's own quotes (the KAM's G6) needs a quote to be judged against.
        canDecide:
          gate.enabled &&
          (can(actor, gate.deciderPermission) ||
            rows.some((r) =>
              can(actor, gate.deciderPermission, {
                kamUserId: asUserId(r.quote.kamUserId),
                assignedEngineerId: r.quote.assignedEngineerId
                  ? asUserId(r.quote.assignedEngineerId)
                  : null,
                stageKey: r.quote.stageKey,
                ...(r.quote.region ? { region: r.quote.region } : {}),
              }),
            )),
        items: rows.map((r) => summaryDto(r, ctx)),
      };
    });
  }

  /** One quote's detail. The route marks the request so the audit plugin records the view. */
  async detail(withTx: GateWithTx, actor: Actor, quoteNumber: string): Promise<QuoteDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      const workflow = await GateService.workflow(tx);
      const ctx = await this.opts.quotes.context(tx, actor, now);
      const dto = await this.opts.quotes.detail(tx, workflow, ctx, quoteNumber);
      if (!dto) throw new GateError(404, GATE_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
      return dto;
    });
  }
}

/**
 * What the approver was told to weigh, as it stood at the G4 decision. FB-41 (N1204-04): less the warnings
 * `final_review_hidden_warnings` hides (the screen did not show them, so the decision does not record them).
 */
function finalReviewWarnings(
  state: QuoteState,
  qualification: readonly { code: string; message: string }[],
  capitalNeededAboveUsd: number | undefined,
  hidden: readonly string[],
  /** FB-54 Part A: the items below Pricing's floor (undefined while the price check is off). */
  priceBelowFloor?: { itemNos: readonly number[]; itemCount: number },
) {
  const pricing = pricingEvidence(state);
  const capacity = state.fields.capacity_evidence;
  const all = reviewWarnings({
    qualification,
    quoting: quotingWarnings(pricing),
    g2Outcome: (state.fields.g2_outcome as string | null | undefined) ?? null,
    g2Note: null,
    // FB-17 (W13-22): capital needed, from the figure, the flag or an old "capital required".
    capital: capitalNeed(state.fields, capitalNeededAboveUsd),
    priceApproved: !!pricing?.priceApprovedBy && !!pricing.priceApprovedAt,
    capacityEvidenceRows: Array.isArray(capacity) ? capacity.length : 0,
    requirement: null,
    ...(priceBelowFloor ? { priceBelowFloor } : {}),
  });
  return withoutHiddenWarnings(all, hidden);
}

/** The current version's pricing record as the G3 rules saw it (snake_case fields → domain values). */
function pricingEvidence(state: QuoteState): PricingRecordValues | null {
  const r = state.fields.pricing_record as Record<string, unknown> | null | undefined;
  if (!r) return null;
  const text = (key: string) => (typeof r[key] === 'string' ? r[key] : null);
  const date = (key: string) => (r[key] instanceof Date ? r[key] : null);
  const refs = (r.pricing_refs ?? {}) as { erf?: unknown };
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  return {
    priceApprovedBy: text('price_approved_by'),
    priceApprovedAt: date('price_approved_at'),
    pricingBasisNote: text('pricing_basis_note'),
    approvedRangeNote: text('approved_range_note'),
    erfRefs: list(refs.erf),
    costingCompleted: r.costing_completed === true,
    costingAttestedBy: text('costing_attested_by'),
    costingAttestedAt: date('costing_attested_at'),
    capitalReadiness: text('capital_readiness') as PricingRecordValues['capitalReadiness'],
    cerReference: text('cer_reference'),
    capitalNotes: text('capital_notes'),
    capitalPendingJustification: text('capital_pending_justification'),
    costModelRequirement:
      r.cost_model_requirement === 'grandfathered' ? 'grandfathered' : 'required',
    toolingMarkupPct: typeof r.tooling_markup_pct === 'number' ? r.tooling_markup_pct : null,
  };
}

/** The Engineering Review as it stood at a G2 decision: solution fields and every capacity row. */
function engineeringEvidence(state: QuoteState) {
  const f = state.fields;
  return {
    solution: {
      processType: f.process_type ?? null,
      machineType: f.machine_type ?? null,
      plantCode: f.plant_code ?? null,
      cavitation: f.cavitation ?? null,
      cycleTimeS: f.cycle_time_s ?? null,
      toolingNotes: f.tooling_notes ?? null,
      downstreamEquipmentNotes: f.downstream_equipment_notes ?? null,
      prelimCapitalUsd: f.prelim_capital_usd ?? null,
      technicalConceptNotes: f.technical_concept_notes ?? null,
      // FB-06 (F-024, F-025, F-058): what Pricing inherits at the decision.
      twoStep: f.two_step ?? false,
      preformPlantCode: f.preform_plant_code ?? null,
      blowPlantCode: f.blow_plant_code ?? null,
      preformNumber: f.preform_number ?? null,
      twoStepFreightNote: f.two_step_freight_note ?? null,
      unitsPerBag: f.units_per_bag ?? null,
      unitsPerTray: f.units_per_tray ?? null,
      unitsPerCase: f.units_per_case ?? null,
      unitsPerPallet: f.units_per_pallet ?? null,
      equipmentBomOnFile: f.equipment_bom_on_file === true,
      acceptedAt: f.accepted_at ?? null,
    },
    capacityEvidence: f.capacity_evidence ?? [],
    // FB-19: each item's own solution and capacity rows (item 1's are also the fields above).
    ...(Array.isArray(f.items) ? { items: f.items } : {}),
    // FB-16: the sign-off as the decision saw it, and both assignees.
    capacitySignoffStatus: f.capacity_signoff_status ?? null,
    assignedEngineerId: state.assignedEngineerId ?? null,
    assignedSchedulerId: state.assignedSchedulerId ?? null,
  };
}
