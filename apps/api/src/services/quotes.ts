import type {
  AvailableGateAction,
  GateDecisionSummary,
  LeadReviewView,
  QualificationWarning,
  QuoteDetail,
  QuotePriority,
  QuoteSummary,
  ReworkRequest,
} from '@ccq/contracts';
import type { DbOrTx, Tx } from '@ccq/db';
import {
  getQuoteSummaryByNumber,
  listGateDecisionsWithNames,
  loadQuoteState,
  type QuoteSummaryRow,
  type StoredPriority,
} from '@ccq/db/repos';
import {
  ENG_QUEUE_STAGE_KEY,
  availableActions,
  blockedGateReasons,
  canApproveCapacityInDecision,
  canSeePriorityScore,
  evaluateQuoteRules,
  fieldsReferenced,
  isForwardOutcome,
  isSupersededDecision,
  isValidityLapsed,
  packOutRequirementErrors,
  flexiblePackOutErrors,
  qualificationWarnings,
  redactScore,
  salesforceOpportunityUrl,
  submissionRules,
  assigneeExclusions,
  capacitySubmissionRules,
  withCapacityApproved,
  withDerivedFields,
  type Actor,
  type EngQueueSettings,
  type OverrideSettings,
  type PackOutRule,
  type QualificationSettings,
  type LeadReviewKind,
  type QuoteState,
  type ScoreResult,
  type ScoringModel,
  type WorkflowConfig,
} from '@ccq/domain';

import { commercialView, loadCommercialSettings, type CommercialSettings } from './commercial';
import {
  engineeringView,
  loadEngQueueSettings,
  loadFlexiblePackOutCodes,
  loadPackOutRule,
} from './engineering-view';
import { reworkFlagsFor } from './field-flags';
import { loadReleaseSettings, type ReleaseSettings } from './final-review-view';
import { flaggedAnswersView } from './flagged-answers';
import { channelConflictFacts, intakeFactsDto } from './intake-facts';
import { engineeringSubmissionExtras } from './lead-review';
import { customerDecisionView, loadOutcomeSettings, type OutcomeSettings } from './outcome-view';
import { loadOverrideSettings, quoteOverridableFields } from './overrides-view';
import { quotingView } from './pricing-view';
import { quoteItemSummaries } from './quote-items-view';
import { quoteNextStep } from './quote-next-step';
import { requoteLinks } from './requote-links';
import type { ScoringService } from './scoring';

/** Request-scoped inputs for building quote DTOs (loaded once per request). */
export interface QuoteViewContext {
  actor: Actor;
  model: ScoringModel | null;
  qualification: QualificationSettings;
  kamCanSeePeerScores: boolean;
  /** B-09 `overridable_fields`: which fields the quote page offers an override for. */
  overrides: OverrideSettings;
  /** B-10 engineering queue settings (aging buckets, backup assigners). */
  engQueue: EngQueueSettings;
  /** B-12 Final Review settings: validity days and the (disabled by default) approver tiers. */
  release: ReleaseSettings;
  /** B-13: validity warning window, hand-off receiving roles, the SF stage map. */
  outcome: OutcomeSettings;
  /** B-26: Legal triggers, pricing pass-through, notices, escalation routes, the Process Owner. */
  commercial: CommercialSettings;
  /** FB-16 (W13-14): `pack_out_rule` (provisional); `requireOneOf` adds a G2 requirement when on. */
  packOutRule: PackOutRule;
  /** FB-59 (N1210-20): the intake pack-out codes meaning "Customer accepts several" (list meta). */
  flexiblePackOutCodes: string[];
  /** The request's clock (validity countdowns are relative to it). */
  now: Date;
}

/**
 * Fields a decision supplies itself (the dialog asks for them, or the server derives them at decision
 * time), so they never count as "missing": the review date, B-13's acceptance date, the decision's own
 * note and whether the validity has lapsed.
 */
const DECISION_FIELDS = new Set([
  'review_date',
  'accepted_at',
  'decision_note',
  'validity_lapsed',
  // B-26: the hold owner is picked in the dialog.
  'hold_owner_id',
]);

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function tierLabel(model: ScoringModel | null, key: string | null): string | null {
  if (!key) return null;
  return model?.tiers.find((t) => t.key === key)?.label ?? key;
}

const HIDDEN_PRIORITY: QuotePriority = {
  visible: false,
  score: null,
  tier: null,
  tierLabel: null,
  computedTier: null,
  computedTierLabel: null,
  tierOverridden: false,
  modelVersion: null,
  breakdown: [],
  unknowns: [],
};

/** The stored priority, with `kam_can_see_peer_scores` and commercial-input redaction applied. */
export function priorityDto(q: QuoteSummaryRow['quote'], ctx: QuoteViewContext): QuotePriority {
  if (!canSeePriorityScore(ctx.actor, q.kamUserId, ctx.kamCanSeePeerScores)) return HIDDEN_PRIORITY;
  const stored = q.priorityBreakdown as StoredPriority | null;
  const computedTier = stored?.computedTier ?? (q.priorityTierOverridden ? null : q.priorityTier);
  const asResult: ScoreResult = {
    total: q.priorityScore ?? 0,
    tier: computedTier ?? '',
    tierLabel: '',
    modelVersion: q.scoringModelVersion ?? 0,
    breakdown: stored?.breakdown ?? [],
    unknowns: stored?.unknowns ?? [],
  };
  const safe = redactScore(asResult, ctx.actor);
  return {
    visible: true,
    score: q.priorityScore,
    tier: q.priorityTier,
    tierLabel: tierLabel(ctx.model, q.priorityTier),
    computedTier,
    computedTierLabel: stored?.computedTierLabel ?? tierLabel(ctx.model, computedTier),
    tierOverridden: q.priorityTierOverridden,
    modelVersion: q.scoringModelVersion,
    breakdown: safe.breakdown,
    unknowns: safe.unknowns,
  };
}

export function warningsFor(row: QuoteSummaryRow, ctx: QuoteViewContext): QualificationWarning[] {
  return qualificationWarnings(ctx.qualification, {
    quote: {
      est_annual_revenue: row.quote.estAnnualRevenue,
      est_annual_volume: row.quote.estAnnualVolume,
    },
    eng_review: { process_type: row.processType },
  });
}

/** FB-19: "16 oz bottle + 2 more" from the count and item 1's label; a one-item quote: its label. */
export function itemsSummaryText(itemCount: number, firstLabel: string | null): string | null {
  const label = firstLabel?.trim() || null;
  if (itemCount <= 1) return label;
  return `${label ?? 'Item 1'} + ${itemCount - 1} more`;
}

export function summaryDto(row: QuoteSummaryRow, ctx: QuoteViewContext): QuoteSummary {
  const q = row.quote;
  const itemCount = Math.max(1, row.itemCount ?? 1);
  return {
    id: q.id,
    quoteNumber: q.quoteNumber,
    // FB-19 (W13-32): "16 oz bottle + 2 more".
    itemCount,
    itemsSummary: itemsSummaryText(itemCount, row.firstItemLabel ?? null),
    stageKey: q.stageKey,
    status: q.status,
    version: q.version,
    sfOpportunityId: q.sfOpportunityId,
    // FB-18 (W13-31): on every summary, so the lists link to the opportunity as the quote page does.
    sfOpportunityUrl: salesforceOpportunityUrl(
      ctx.outcome.salesforceInstanceUrl,
      q.sfOpportunityId,
    ),
    opportunityName: row.opportunityName ?? null,
    customerName: row.customerName ?? null,
    customerStatus: row.customerStatus ?? null,
    kamUserId: q.kamUserId,
    kamName: row.kamName ?? null,
    requestClass: q.requestClass,
    productFamily: q.productFamily,
    market: q.market,
    subMarket: q.subMarket,
    resin: q.resin,
    estAnnualVolume: q.estAnnualVolume,
    estAnnualRevenue: q.estAnnualRevenue,
    // FB-02 (T-009): Salesforce's close date (latest sync); the stored one is deprecated history.
    expectedCloseDate: row.sfCloseDate ?? q.expectedCloseDate,
    submittedAt: iso(q.submittedAt),
    reviewDate: q.reviewDate,
    priority: priorityDto(q, ctx),
    warnings: warningsFor(row, ctx),
  };
}

/**
 * Bailey Schmitt (2026-11-12): the tab offers "Submit to lead" only once the assignee's part is complete.
 * The same rules the submit itself checks (`planSubmitToLead`), listed for the caller who may submit.
 */
function withSubmitMissing<T extends { leadReview: LeadReviewView }>(
  kind: LeadReviewKind,
  view: T,
  workflow: WorkflowConfig,
  state: QuoteState,
  ctx: QuoteViewContext,
): T {
  // FB-22 (N17-14): with a production scheduler assigned, the capacity rows are the scheduler's part.
  const rules = submissionRules(kind, workflow, assigneeExclusions(kind, state));
  // Every field those rules name, so the tab can mark them "(required)" for anyone who edits it.
  const requiredFields = [...new Set(rules.flatMap(fieldsReferenced))];
  const toProblems = (errors: readonly { field?: string | undefined; message: string }[]) =>
    errors.map((e) => ({ field: e.field ?? '', message: e.message }));
  const fields = () => withDerivedFields(state, ctx.commercial.derived).fields;
  // FB-22: what the scheduler's capacity part still needs, for the scheduler who may submit it.
  const capacity =
    kind === 'engineering' && view.leadReview.canSubmitCapacity
      ? {
          capacitySubmitMissing: toProblems(
            evaluateQuoteRules(capacitySubmissionRules(workflow), fields()),
          ),
        }
      : {};
  if (!view.leadReview.canSubmit) {
    return { ...view, leadReview: { ...view.leadReview, requiredFields, ...capacity } };
  }
  const all = fields();
  const submitMissing = toProblems([
    // FB-19: a rule that reads an item's engineering facts is checked for every item.
    ...evaluateQuoteRules(rules, all),
    // FB-16 (W13-14): one pack-out count, while `pack_out_rule.requireOneOf` is on (off in the seed).
    ...engineeringSubmissionExtras(
      kind,
      workflow,
      all,
      ctx.packOutRule,
      ctx.flexiblePackOutCodes,
    ),
  ]);
  return {
    ...view,
    leadReview: { ...view.leadReview, requiredFields, submitMissing, ...capacity },
  };
}

/** The domain's available actions, plus what the decision dialog needs to guide the user. */
export function gateActionsFor(
  workflow: WorkflowConfig,
  state: QuoteState,
  ctx: QuoteViewContext,
  warnings: readonly QualificationWarning[],
): AvailableGateAction[] {
  const lapsed = isValidityLapsed(state.fields.validity_until as string | null, ctx.now);
  // B-26: the server-derived fields (Legal review required, pricing pass-through) count as present.
  const derived = withDerivedFields(state, ctx.commercial.derived);
  return availableActions(workflow, derived, ctx.actor, {
    approverTiers: ctx.release.approverTiers,
  }).map((a) => {
    const referenced = a.requiredFields.flatMap(fieldsReferenced);
    const transition = workflow.transitions.find(
      (t) => t.gateKey === a.gateKey && t.outcomeKey === a.outcomeKey,
    );
    // B-13: a rule a note would satisfy that still fails with the validity as it stands (Expired).
    const noteBeforeValidity =
      referenced.includes('decision_note') &&
      evaluateQuoteRules(a.requiredFields, { ...derived.fields, validity_lapsed: lapsed }).length >
        0;
    // FB-16 (W13-18): a decider who holds capacity.signoff approves a not-yet-signed capacity inside the
    // decision (the required checkbox), so the sign-off is not "missing" for them. A block is. FB-39
    // (N1203-12): the engineering lead no longer holds it, so for them it stays "missing" until the
    // production scheduler signs.
    const capacityApproval = canApproveCapacityInDecision(ctx.actor, derived, a.requiredFields);
    const missing = [
      // FB-19: per item where a rule reads an item's engineering facts.
      ...evaluateQuoteRules(
        a.requiredFields.filter((r) => !fieldsReferenced(r).some((f) => DECISION_FIELDS.has(f))),
        capacityApproval ? withCapacityApproved(derived.fields) : derived.fields,
      ),
      // FB-16 (W13-14): one pack-out count on a forward G2 outcome, while the rule is on (seeded off).
      ...(derived.stageKey === ENG_QUEUE_STAGE_KEY &&
      isForwardOutcome(workflow, a.gateKey, a.outcomeKey)
        ? [
            ...packOutRequirementErrors(ctx.packOutRule, derived.fields),
            // FB-59 (N1210-20): "Customer accepts several": Engineering chooses the pack method.
            ...flexiblePackOutErrors(derived.fields, ctx.flexiblePackOutCodes),
          ]
        : []),
    ].map((e) => ({ field: e.field ?? '', message: e.message }));
    return {
      gateKey: a.gateKey,
      gateLabel: a.gateLabel,
      outcomeKey: a.outcomeKey,
      outcomeLabel: a.outcomeLabel,
      requiresNote: a.requiresNote,
      requiresReasonCode: a.requiresReasonCode,
      reasonCodes: a.reasonCodes.map((r) => ({
        ...r,
        requiresNote:
          workflow.reasonCodes.find(
            (c) =>
              c.code === r.code &&
              c.context ===
                workflow.outcomes.find((o) => o.gateKey === a.gateKey && o.key === a.outcomeKey)
                  ?.reasonContext,
          )?.requiresNote ?? false,
      })),
      targetStageKeys: a.targetStageKeys,
      nextStatus: a.nextStatus,
      requiresReviewDate: referenced.includes('review_date'),
      requiresExceptionNote:
        warnings.length > 0 &&
        ctx.qualification.exceptionNoteOutcomes.includes(`${a.gateKey}:${a.outcomeKey}`),
      missing,
      releasesProposal: a.releasesProposal,
      validityDays: a.releasesProposal ? ctx.release.validityDays : null,
      closesAs: a.nextStatus === 'closed' ? (transition?.closeAs ?? null) : null,
      closureOwnerDefault:
        a.nextStatus === 'closed' ? (transition?.closureOwner ?? 'decider') : null,
      requiresAcceptanceDate: referenced.includes('accepted_at'),
      requiresNoteBeforeValidity: noteBeforeValidity,
      requiresHoldOwner: referenced.includes('hold_owner_id'),
      helpText: a.helpText,
      outcomeGroup: a.outcomeGroup,
      capacityApproval,
    };
  });
}

/** One decision as shown. `quoteVersion` is the quote's current version (for "superseded", CR-38). */
/**
 * The configured label of a decision's reason code. The workflow config holds every code, retired ones
 * included (only the public config leaves those out), so an old decision keeps its words.
 */
export function decisionReasonLabel(
  workflow: WorkflowConfig,
  d: { gateKey: string; outcomeKey: string; reasonCode: string | null },
): string | null {
  if (!d.reasonCode) return null;
  const context = workflow.outcomes.find(
    (o) => o.gateKey === d.gateKey && o.key === d.outcomeKey,
  )?.reasonContext;
  return (
    workflow.reasonCodes.find((r) => r.code === d.reasonCode && r.context === context)?.label ??
    null
  );
}

export function decisionDto(
  d: Awaited<ReturnType<typeof listGateDecisionsWithNames>>[number],
  quoteVersion: number,
  workflow: WorkflowConfig,
): GateDecisionSummary {
  return {
    id: d.decision.id,
    gateKey: d.decision.gateKey,
    outcomeKey: d.decision.outcomeKey,
    decidedBy: d.decision.decidedBy,
    decidedByName: d.decidedByName ?? null,
    decidedAt: d.decision.decidedAt.toISOString(),
    note: d.decision.note,
    reasonCode: d.decision.reasonCode,
    reasonLabel: decisionReasonLabel(workflow, d.decision),
    quoteVersion: d.decision.quoteVersion,
    superseded: isSupersededDecision(d.decision.quoteVersion, quoteVersion),
  };
}

/** The decision that sent a quote back to the KAM, while it waits for a resubmit. */
export function reworkRequestFor(
  workflow: WorkflowConfig,
  q: QuoteSummaryRow['quote'],
  decisions: readonly GateDecisionSummary[],
  rawDecisions: Awaited<ReturnType<typeof listGateDecisionsWithNames>>,
): ReworkRequest | null {
  if (q.stageKey !== 'INTAKE' || q.submittedAt || q.status === 'closed') return null;
  const idx = rawDecisions.findIndex((d) => d.decision.targetStageKey === 'INTAKE');
  const d = decisions[idx];
  if (!d) return null;
  return {
    gateKey: d.gateKey,
    reasonCode: d.reasonCode,
    reasonLabel: decisionReasonLabel(workflow, d) ?? d.reasonCode,
    note: d.note,
    decidedAt: d.decidedAt,
    decidedByName: d.decidedByName,
  };
}

/** FB-38 (N1203-10): the fields the send-back flagged, on the rework, while flags are switched on. */
async function withReworkFlags(
  db: DbOrTx,
  rework: ReworkRequest | null,
  rawDecisions: Awaited<ReturnType<typeof listGateDecisionsWithNames>>,
): Promise<ReworkRequest | null> {
  if (!rework) return null;
  const sent = rawDecisions.find((d) => d.decision.targetStageKey === 'INTAKE');
  const flags = await reworkFlagsFor(db, sent?.decision.id);
  return flags ? { ...rework, flags } : rework;
}

export class QuoteReadService {
  constructor(
    private readonly scoring: ScoringService,
    /**
     * FB-26 (N17-30): a read in system context, used ONLY for a linked re-quote's other quote (its number
     * and date) when the caller cannot read it. Without it the read runs under the caller's RLS.
     */
    private readonly systemTx?: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>,
    /** FB-29: a live Salesforce writer is connected (SF_WRITE_MODE=live), so the reminder may say so. */
    private readonly sfWriterLive: () => boolean = () => false,
  ) {}

  async context(db: DbOrTx, actor: Actor, now: Date): Promise<QuoteViewContext> {
    const [
      model,
      qualification,
      kamCanSeePeerScores,
      overrides,
      engQueue,
      release,
      outcome,
      commercial,
      packOutRule,
      flexiblePackOutCodes,
    ] = await Promise.all([
      this.scoring.model(db, now),
      this.scoring.qualificationSettings(db),
      this.scoring.kamCanSeePeerScores(db),
      loadOverrideSettings(db),
      loadEngQueueSettings(db),
      loadReleaseSettings(db),
      loadOutcomeSettings(db),
      loadCommercialSettings(db),
      loadPackOutRule(db),
      loadFlexiblePackOutCodes(db),
    ]);
    return {
      actor,
      model,
      qualification,
      kamCanSeePeerScores,
      overrides,
      engQueue,
      release,
      outcome,
      commercial,
      packOutRule,
      flexiblePackOutCodes,
      now,
    };
  }

  /** The quote's detail DTO, or undefined when it does not exist or is out of the caller's scope (RLS). */
  async detail(
    db: DbOrTx,
    workflow: WorkflowConfig,
    ctx: QuoteViewContext,
    quoteNumber: string,
  ): Promise<QuoteDetail | undefined> {
    const row = await getQuoteSummaryByNumber(db, quoteNumber);
    if (!row) return undefined;
    const q = row.quote;
    const [state, raw] = await Promise.all([
      loadQuoteState(db, q.id),
      listGateDecisionsWithNames(db, q.id),
    ]);
    const summary = summaryDto(row, ctx);
    const decisions = raw.map((d) => decisionDto(d, q.version, workflow));
    const structured = (q.structuredDescription ?? {}) as { standard?: string | null };
    const shipTo = q.shipTo as QuoteDetail['shipTo'];
    const dto: QuoteDetail = {
      ...summary,
      // FB-19 (W13-32): every item, in item order.
      items: await quoteItemSummaries(db, ctx.actor, q),
      description: q.description,
      standardDescription: structured.standard ?? null,
      components: q.components,
      drawingStatus: q.drawingStatus,
      neckFinish: q.neckFinish,
      packagingType: q.packagingType,
      packagingNotes: q.packagingNotes,
      commentsForEngineering: q.commentsForEngineering,
      shipTo: shipTo ?? null,
      intakeFacts: intakeFactsDto(q, await channelConflictFacts(db, q.id)),
      outcome: q.outcome,
      outcomeReasonCode: q.outcomeReasonCode,
      closedAt: iso(q.closedAt),
      proposalIssuedAt: iso(q.proposalIssuedAt),
      validityUntil: q.validityUntil,
      decisions,
      availableActions: gateActionsFor(workflow, state!, ctx, summary.warnings),
      // SL-07: why a gate the caller could otherwise decide offers them nothing (segregation, tier).
      blockedDecisions: blockedGateReasons(
        workflow,
        withDerivedFields(state!, ctx.commercial.derived),
        ctx.actor,
        { approverTiers: ctx.release.approverTiers },
      ),
      rework: await withReworkFlags(db, reworkRequestFor(workflow, q, decisions, raw), raw),
      overridableFields: await quoteOverridableFields(
        db,
        { actor: ctx.actor, settings: ctx.overrides, kamCanSeePeerScores: ctx.kamCanSeePeerScores },
        { ...q, accountId: state?.accountId ?? null },
      ),
      engineering: withSubmitMissing(
        'engineering',
        await engineeringView(db, ctx.actor, ctx.engQueue, q, state!, workflow),
        workflow,
        state!,
        ctx,
      ),
      quoting: withSubmitMissing(
        'pricing',
        await quotingView(db, ctx.actor, workflow, q, state!),
        workflow,
        state!,
        ctx,
      ),
      customerDecision: await customerDecisionView(db, {
        actor: ctx.actor,
        workflow,
        settings: ctx.outcome,
        now: ctx.now,
        quote: q,
        state: state!,
        sfStage: row.sfStage,
        decisions: raw,
        sfWriterLive: this.sfWriterLive(),
      }),
      commercial: await commercialView(db, ctx.actor, ctx.commercial, q, state!, workflow),
      // FB-58 (N1210-21): the answers that raise a flag; [] while switched off.
      flaggedAnswers: await flaggedAnswersView(db, ctx.actor, q),
    };
    // UX-002: whose move it is, read from the detail itself so it agrees with everything above.
    return {
      ...dto,
      nextStep: quoteNextStep(workflow, ctx.actor, dto),
      // FB-26 (N17-30): the linked re-quote, both ends.
      requote: await requoteLinks(db, this.systemTx, ctx.actor, q, ctx.now),
    };
  }
}
