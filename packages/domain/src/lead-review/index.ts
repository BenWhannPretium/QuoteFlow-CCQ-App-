import { ENG_QUEUE_STAGE_KEY } from '../engineering/queue';
import { DomainError } from '../errors';
import { can } from '../policy/can';
import { PRICING_QUEUE_STAGE_KEY } from '../pricing/queue';
import type { Actor } from '../types/actor';
import type { Permission } from '../types/permissions';
import type { QuoteState } from '../types/quote';
import type { RequiredRule, WorkflowConfig } from '../types/workflow-config';
import { evaluateQuoteRules } from '../workflow/item-rules';
import { fieldsReferenced } from '../workflow/rules';

/**
 * Lead review (Ben, 2026-10-30). The engineer or pricer assigned to a quote does their part, then
 * submits it to their lead; the lead is told and finds it under "Ready for my review". The lead
 * either moves the quote on through the gate (G2 / G3) or sends it back with a note. While it is
 * submitted, the assignee's part is locked: only the lead edits.
 *
 * The lead may act at any time, submitted or not (they can fill anything in themselves), so nothing
 * here gates G2 or G3. A lead who is the assignee has nobody to submit to, so is never offered it.
 */
export const LEAD_REVIEW_KINDS = ['engineering', 'pricing'] as const;
export type LeadReviewKind = (typeof LEAD_REVIEW_KINDS)[number];

export interface LeadReviewSpec {
  stageKey: string;
  /** The gate the lead decides next. */
  gateKey: string;
  /** The outcome whose required fields the assignee's submission is checked against. */
  advanceOutcomeKey: string;
  /** Who the lead is: whoever may decide that gate. */
  leadPermission: Permission;
  /** Who does the work: the assignee holding this permission. */
  workPermission: Permission;
  /**
   * Fields that are not the assignee's step, left out of the assignee's check: G2's capacity sign-off is
   * the production scheduler's (FB-39); FB-07, Quoting's ROI model is Finance's (the pricer submits the costing, the lead waits
   * for the ROI before confirming the price).
   */
  leadOnlyFields: readonly string[];
  noun: { assignee: string; lead: string };
}

export const LEAD_REVIEW: Record<LeadReviewKind, LeadReviewSpec> = {
  engineering: {
    stageKey: ENG_QUEUE_STAGE_KEY,
    gateKey: 'G2',
    advanceOutcomeKey: 'proceed',
    leadPermission: 'gate.G2.decide',
    workPermission: 'engReview.edit',
    leadOnlyFields: ['capacity_signoff_status'],
    noun: { assignee: 'engineer', lead: 'engineering lead' },
  },
  pricing: {
    stageKey: PRICING_QUEUE_STAGE_KEY,
    gateKey: 'G3',
    advanceOutcomeKey: 'submit',
    leadPermission: 'gate.G3.submit',
    workPermission: 'quoting.edit',
    // FB-21: "capital not approved" is the pricer's recommendation to stop; the lead decides on it.
    leadOnlyFields: [
      'roi_required',
      'roi_model_on_file',
      'payback_received',
      'capital_not_approved',
    ],
    noun: { assignee: 'pricer', lead: 'pricing lead' },
  },
};

/** The submission state of one kind on one quote (the latest submit and the latest send-back). */
export interface LeadReviewState {
  submittedAt: Date | null;
  submittedBy: string | null;
  returnedAt: Date | null;
  returnedBy: string | null;
  returnNote: string | null;
  /**
   * FB-16 (W13-19): who the latest send-back went to (the engineer, or the production scheduler).
   * Absent or null on rounds from before FB-16 and on pricing: the assignee.
   */
  returnedTo?: string | null;
  /**
   * FB-22 (N17-14): engineering only, the production scheduler's part (the capacity rows), submitted on
   * its own. Absent or null: not submitted (and always on pricing).
   */
  capacitySubmittedAt?: Date | null;
  capacitySubmittedBy?: string | null;
}

export const EMPTY_LEAD_REVIEW: LeadReviewState = {
  submittedAt: null,
  submittedBy: null,
  returnedAt: null,
  returnedBy: null,
  returnNote: null,
  returnedTo: null,
  capacitySubmittedAt: null,
  capacitySubmittedBy: null,
};

export type LeadReviewQuote = Pick<
  QuoteState,
  | 'stageKey'
  | 'status'
  | 'kamUserId'
  | 'assignedEngineerId'
  | 'assignedSchedulerId'
  | 'assignedPricerId'
  | 'engSubmittedAt'
  | 'capacitySubmittedAt'
  | 'pricingSubmittedAt'
  | 'region'
  | 'accountId'
>;

export const assigneeOf = (kind: LeadReviewKind, quote: LeadReviewQuote): string | null =>
  (kind === 'engineering' ? quote.assignedEngineerId : quote.assignedPricerId) ?? null;

/**
 * FB-16 (W13-19): who a lead may send the work back to. The assignee (the engineer or the pricer) is
 * always first and is the default; in Engineering the production scheduler is offered too when one is
 * assigned, so a scheduler's own input error goes to the scheduler.
 */
export const RETURN_TARGETS = ['assignee', 'scheduler'] as const;
export type ReturnTarget = (typeof RETURN_TARGETS)[number];

export interface ReturnTargetOption {
  target: ReturnTarget;
  userId: string;
}

export function returnTargets(kind: LeadReviewKind, quote: LeadReviewQuote): ReturnTargetOption[] {
  const assignee = assigneeOf(kind, quote);
  const scheduler = kind === 'engineering' ? (quote.assignedSchedulerId ?? null) : null;
  return [
    ...(assignee ? [{ target: 'assignee' as const, userId: assignee }] : []),
    ...(scheduler ? [{ target: 'scheduler' as const, userId: scheduler }] : []),
  ];
}

/** The person a send-back to `target` reaches, or null when the quote has nobody in that part. */
export const returnTargetUser = (
  kind: LeadReviewKind,
  quote: LeadReviewQuote,
  target: ReturnTarget,
): string | null => returnTargets(kind, quote).find((t) => t.target === target)?.userId ?? null;

const inStage = (kind: LeadReviewKind, quote: LeadReviewQuote) =>
  quote.stageKey === LEAD_REVIEW[kind].stageKey && quote.status !== 'closed';

/** The actor is a lead for this kind (may decide its gate). */
export const isLead = (kind: LeadReviewKind, actor: Actor, quote: LeadReviewQuote) =>
  can(actor, LEAD_REVIEW[kind].leadPermission, quote);

/** Waiting on the lead: submitted in this stay and not sent back since. */
export const isSubmitted = (review: LeadReviewState) => review.submittedAt !== null;

/**
 * FB-22 (N17-14): anything in this round waits on the lead: the assignee's part or, in Engineering, the
 * production scheduler's. A lead may send work back once either is in.
 */
export const anyPartSubmitted = (review: LeadReviewState) =>
  isSubmitted(review) || (review.capacitySubmittedAt ?? null) !== null;

/**
 * While submitted, only a lead edits the assignee's part. Callers add this to their edit checks
 * (canEditEngReview / canEditQuoting).
 */
export function lockedForActor(
  kind: LeadReviewKind,
  actor: Actor,
  quote: LeadReviewQuote,
  review: LeadReviewState,
): boolean {
  return isSubmitted(review) && !isLead(kind, actor, quote);
}

/** The quote's part is submitted and the actor is not a lead: they may not edit it. */
export function lockedFor(kind: LeadReviewKind, actor: Actor, quote: LeadReviewQuote): boolean {
  const submittedAt = kind === 'engineering' ? quote.engSubmittedAt : quote.pricingSubmittedAt;
  return submittedAt != null && !isLead(kind, actor, quote);
}

/** The assignee (not a lead) may submit their part, once per round. */
export function canSubmitToLead(
  kind: LeadReviewKind,
  actor: Actor,
  quote: LeadReviewQuote,
  review: LeadReviewState,
): boolean {
  return (
    inStage(kind, quote) &&
    !isSubmitted(review) &&
    assigneeOf(kind, quote) === actor.userId &&
    can(actor, LEAD_REVIEW[kind].workPermission, quote) &&
    !isLead(kind, actor, quote)
  );
}

/**
 * DR-pricing-finance-10: why a member of the team sees no "Submit to lead" (the assignee submits, so on
 * an unassigned quote, or one assigned to someone else, nobody else can). Null when there is nothing to
 * explain: the caller may submit, it is already submitted, they are a lead, or the stage has passed.
 */
export function submitBlockedReason(
  kind: LeadReviewKind,
  actor: Actor,
  quote: LeadReviewQuote,
  review: LeadReviewState,
): string | null {
  const { noun, workPermission } = LEAD_REVIEW[kind];
  if (!inStage(kind, quote) || isSubmitted(review) || isLead(kind, actor, quote)) return null;
  if (!can(actor, workPermission, quote)) return null;
  const assignee = assigneeOf(kind, quote);
  if (assignee === actor.userId) return null;
  return assignee === null
    ? `Only the assigned ${noun.assignee} submits to the ${noun.lead}. This quote has no ${noun.assignee} yet: ask the ${noun.lead} to assign it.`
    : `Only the assigned ${noun.assignee} submits to the ${noun.lead}. This quote is assigned to someone else.`;
}

/** DR-pricing-finance-03: the lead-review state once the stage has passed is no longer shown. */
export function leadReviewStatusInStage(
  kind: LeadReviewKind,
  quote: LeadReviewQuote,
  status: 'none' | 'submitted' | 'returned',
): 'none' | 'submitted' | 'returned' {
  return inStage(kind, quote) ? status : 'none';
}

/** A lead may send a submitted part back to the assignee. */
export function canReturnToAssignee(
  kind: LeadReviewKind,
  actor: Actor,
  quote: LeadReviewQuote,
  review: LeadReviewState,
): boolean {
  return inStage(kind, quote) && anyPartSubmitted(review) && isLead(kind, actor, quote);
}

/**
 * The rules a submission is checked against: the gate's and its advance outcome's required fields,
 * minus the lead's own steps. Read from the workflow config, so they follow any admin change.
 * FB-22: `exclude` drops the rules that read other fields too (another person's part).
 */
export function submissionRules(
  kind: LeadReviewKind,
  config: WorkflowConfig,
  exclude: readonly string[] = [],
): RequiredRule[] {
  const spec = LEAD_REVIEW[kind];
  const gate = config.gates.find((g) => g.key === spec.gateKey);
  const outcome = config.outcomes.find(
    (o) => o.gateKey === spec.gateKey && o.key === spec.advanceOutcomeKey,
  );
  const dropped = [...spec.leadOnlyFields, ...exclude];
  return [...(gate?.requiredFields ?? []), ...(outcome?.requiredFields ?? [])].filter(
    (rule) => !fieldsReferenced(rule).some((f) => dropped.includes(f)),
  );
}

function stageErrors(kind: LeadReviewKind, quote: LeadReviewQuote): DomainError[] {
  if (quote.status === 'closed') return [new DomainError('QUOTE_CLOSED', 'The quote is closed')];
  if (quote.stageKey !== LEAD_REVIEW[kind].stageKey) {
    return [
      new DomainError(
        'WRONG_STAGE',
        `The quote is in ${quote.stageKey}, not in ${LEAD_REVIEW[kind].stageKey}`,
      ),
    ];
  }
  return [];
}

/**
 * FB-22 (N17-14): the fields that are the production scheduler's part (the capacity rows and what is
 * calculated from them). With a scheduler assigned they are checked on the scheduler's submit, not the
 * engineer's; with none, the engineer's submission covers them as before.
 */
export const SCHEDULER_PART_FIELDS: readonly string[] = [
  'capacity_evidence',
  'capacity_utilization_missing',
];

/** The fields the assignee's own submission leaves to someone else. */
export const assigneeExclusions = (
  kind: LeadReviewKind,
  quote: Pick<LeadReviewQuote, 'assignedSchedulerId'>,
): readonly string[] =>
  kind === 'engineering' && quote.assignedSchedulerId ? SCHEDULER_PART_FIELDS : [];

export type LeadReviewPlan = { ok: true } | { ok: false; errors: DomainError[] };

/**
 * Submit to the lead. Only the assignee (not a lead); not twice; and the work must pass the gate's
 * checks (less the lead's own steps), so the lead is never handed half-finished work. `fields` are
 * the quote's decision fields (`QuoteState.fields`, with derived fields applied).
 */
export function planSubmitToLead(
  kind: LeadReviewKind,
  actor: Actor,
  quote: LeadReviewQuote,
  review: LeadReviewState,
  config: WorkflowConfig,
  fields: QuoteState['fields'],
): LeadReviewPlan {
  const { noun } = LEAD_REVIEW[kind];
  const stage = stageErrors(kind, quote);
  if (stage.length > 0) return { ok: false, errors: stage };
  if (isSubmitted(review)) {
    return {
      ok: false,
      errors: [new DomainError('ALREADY_SUBMITTED', `Already submitted to the ${noun.lead}`)],
    };
  }
  if (!canSubmitToLead(kind, actor, quote, review)) {
    return {
      ok: false,
      errors: [
        new DomainError(
          'NOT_PERMITTED',
          `Only the assigned ${noun.assignee} submits to the ${noun.lead}`,
        ),
      ],
    };
  }
  // FB-19: the submit-to-lead check is per item, like the gate it mirrors.
  // FB-22: with a production scheduler assigned, the capacity rows are the scheduler's part, not checked here.
  const missing = evaluateQuoteRules(
    submissionRules(kind, config, assigneeExclusions(kind, quote)),
    fields,
  );
  return missing.length > 0 ? { ok: false, errors: missing } : { ok: true };
}

/**
 * Send back with a note saying what to change. A lead only, while submitted. FB-16 (W13-19): `target`
 * says who it goes to: the assignee (default) or, in Engineering, the production scheduler when one is
 * assigned. Either way the submission ends and the work can be edited and resubmitted.
 */
export function planReturnToAssignee(
  kind: LeadReviewKind,
  actor: Actor,
  quote: LeadReviewQuote,
  review: LeadReviewState,
  note: string | null | undefined,
  target: ReturnTarget = 'assignee',
): LeadReviewPlan {
  const { noun } = LEAD_REVIEW[kind];
  const stage = stageErrors(kind, quote);
  if (stage.length > 0) return { ok: false, errors: stage };
  if (!isLead(kind, actor, quote)) {
    return {
      ok: false,
      errors: [new DomainError('NOT_PERMITTED', `Only the ${noun.lead} sends work back`)],
    };
  }
  // FB-22: either part being in is enough; the send-back clears the chosen person's part.
  if (!anyPartSubmitted(review)) {
    return {
      ok: false,
      errors: [new DomainError('NOT_SUBMITTED', `Nothing was submitted by the ${noun.assignee}`)],
    };
  }
  if (!note?.trim()) {
    return {
      ok: false,
      errors: [new DomainError('NOTE_REQUIRED', 'Say what to change', 'note')],
    };
  }
  if (target === 'scheduler' && returnTargetUser(kind, quote, 'scheduler') === null) {
    return {
      ok: false,
      errors: [
        new DomainError(
          'INVALID_VALUE',
          kind === 'engineering'
            ? 'No production scheduler is assigned to this quote: send it back to the engineer'
            : 'Pricing work goes back to the pricer',
          'to',
        ),
      ],
    };
  }
  return { ok: true };
}

/**
 * The status shown in a queue and on the tab: `submitted` (waiting on the lead), `returned` (sent
 * back and not resubmitted) or `none`.
 */
export function leadReviewStatus(review: LeadReviewState): 'none' | 'submitted' | 'returned' {
  if (isSubmitted(review)) return 'submitted';
  return review.returnedAt ? 'returned' : 'none';
}

export * from './parts';
