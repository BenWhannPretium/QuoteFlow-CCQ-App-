import type { ReviewSummary } from '@ccq/contracts';
import { REQUIREMENT_LABELS, termsExceptionOpen, uniqueRequirements } from '@ccq/domain';

/**
 * Where an item that blocks the release is fixed:
 * - `commercial`: the quote's Commercial terms tab (Sales, Pricing and the pricing lead record it there);
 * - `tooling-commitment`: the customer tooling commitment on that tab (FB-25);
 * - `legal-review`: the Legal review's date on that tab (FB-37);
 * - `terms-legal`: the Terms and Legal section of the review screen (the approver's own confirmation, and
 *   FB-31's extra sign-offs);
 * - `signoff`: FB-52 (N1210-03) an extra sign-off, given in the sign-off block of the Terms and Legal section;
 * - `commercial-fields`: FB-41 (N1204-07) the one line for everything fixed on the Commercial terms tab,
 *   going to the first unanswered required field there (`field` is its DOM id);
 * - `quote`: somewhere else on the full quote;
 * - `none`: nothing to fill in (another approver has to decide).
 *
 * `commercial`, `tooling-commitment` and `legal-review` are what the rule keys map to; `releaseBlockers`
 * folds them (with the capital terms) into the one `commercial-fields` line before returning.
 */
export type FixAt =
  | 'commercial'
  | 'tooling-commitment'
  | 'legal-review'
  | 'terms-legal'
  | 'signoff'
  | 'commercial-fields'
  | 'quote'
  | 'none';

export interface ReleaseBlocker {
  /** The rule's field key (`missing[].field`), `approver_tier`, or `commercial_terms_required`. */
  key: string;
  /** What is open, in the server's plain words (`REQUIREMENT_LABELS`). */
  message: string;
  fixAt: FixAt;
  /** FB-41: for `commercial-fields`, the DOM id on the Commercial terms tab of the first field to answer. */
  field?: string;
  /** FB-41: for `commercial-fields`, how many required questions are still open there. */
  left?: number;
}

/**
 * The decision field each Final Review check reports when it is open (`hybrid.ts` OFFER_READY), and
 * where that check is done.
 */
const CHECK_FIELDS: Readonly<Record<string, FixAt>> = {
  terms_checked_at: 'commercial',
  // FB-37 (N1203-01): straight to the date field on the Commercial terms tab.
  legal_reviewed_on: 'legal-review',
  terms_exception_open: 'commercial',
  terms_finalized_at: 'terms-legal',
  // FB-25 (N17-26): answered on the Commercial terms tab (or by the KAM at intake).
  terms_tooling_commitment: 'tooling-commitment',
};

/** A rule key is its fields joined by commas (`requirementKey`); the first check field it names decides. */
function fixAtFor(key: string): FixAt {
  for (const field of key.split(',')) {
    const at = CHECK_FIELDS[field];
    if (at) return at;
  }
  return 'quote';
}

const blocker = (key: string, fallback: string): ReleaseBlocker => ({
  key,
  message: REQUIREMENT_LABELS[key] ?? fallback,
  fixAt: fixAtFor(key),
});

type Terms = ReviewSummary['termsAndLegal'];

/**
 * The checks `g4_required_checks` names (`termsAndLegal.requiredChecks`), each with the key its rule
 * reports and whether the review says it is still open. The same facts the Terms and Legal section
 * shows as "(required)".
 */
const REQUIRED_CHECKS: readonly {
  check: string;
  key: string;
  /** Shown only if the rule's key ever loses its plain words in `REQUIREMENT_LABELS`. */
  fallback: string;
  open: (t: Terms) => boolean;
}[] = [
  {
    check: 'terms_checked',
    key: 'g4_terms_check_required,terms_checked_at',
    fallback: 'The terms check by Sales or Pricing',
    open: (t) => !t.checkedAt,
  },
  {
    check: 'legal_review',
    key: 'legal_review_required,g4_legal_review_check_required,legal_reviewed_on',
    fallback: 'The Legal review',
    open: (t) => t.legal.required && !t.legal.reviewedOn,
  },
  {
    check: 'terms_exception',
    key: 'g4_terms_exception_check_required,terms_exception_open',
    fallback: 'The approval of the payment-terms exception',
    open: (t) => termsExceptionOpen(t.exception?.status),
  },
  {
    check: 'terms_finalized',
    key: 'g4_terms_finalized_check_required,terms_finalized_at',
    fallback: 'The approver’s confirmation of the capital terms',
    open: (t) => !t.capital.finalizedAt,
  },
  {
    check: 'tooling_commitment_answered',
    key: 'g4_tooling_commitment_check_required,terms_tooling_commitment',
    fallback: 'The customer tooling commitment answered',
    open: (t) => t.termsToolingCommitment === null,
  },
];

/**
 * FB-25: the required capital terms still unanswered (the approver cannot confirm the capital terms
 * until they are). `fundingNotAnswered`: funding codes that are not an answer ("Not discussed").
 */
export function capitalTermsUnanswered(
  t: Pick<Terms, 'capital'>,
  fundingNotAnswered: readonly string[] = [],
): string[] {
  const c = t.capital;
  const value: Record<string, unknown> = {
    funding_model:
      c.toolingFundingModel && !fundingNotAnswered.includes(c.toolingFundingModel)
        ? c.toolingFundingModel
        : null,
    mold_ownership: c.moldOwnership,
    amortization:
      c.amortized === null ? null : c.amortized && c.amortizationMonths === null ? null : true,
    min_supply: c.minSupply,
    agreement:
      c.agreementInPlace === null
        ? null
        : c.agreementInPlace && c.agreementMonths === null
          ? null
          : true,
  };
  return c.required.filter(
    (term) => value[term] === null || value[term] === '' || value[term] === undefined,
  );
}

/**
 * UX-010: what stops the offer being released right now, from what the review summary already says.
 * Nothing is guessed from the stage:
 *
 * - The viewer is offered the outcome that releases the proposal: its `missing` list is the answer (it
 *   is what the decision dialog lists under "Missing before it can move on").
 * - The viewer is not offered it (a reader, or an approver below the quote's tier): the required checks
 *   that are still open, and the tier when that is why.
 *
 * Empty when nothing blocks, and for a quote that is no longer waiting in Final Review.
 */
export function releaseBlockers(
  s: Pick<ReviewSummary, 'inFinalReview' | 'availableActions' | 'requirement' | 'termsAndLegal'>,
  fundingNotAnswered: readonly string[] = [],
): ReleaseBlocker[] {
  if (!s.inFinalReview) return [];
  const release = s.availableActions.find((a) => a.releasesProposal);
  if (release) {
    return finish(
      uniqueRequirements(release.missing).map((m) => blocker(m.field, m.message)),
      s.termsAndLegal,
      fundingNotAnswered,
    );
  }
  const out: ReleaseBlocker[] = [];
  if (s.requirement && !s.requirement.satisfied) {
    out.push({
      key: 'approver_tier',
      message: `An approver in the “${s.requirement.tierLabel}” tier has to approve this quote`,
      fixAt: 'none',
    });
  }
  const t = s.termsAndLegal;
  for (const c of REQUIRED_CHECKS) {
    if (t.requiredChecks.includes(c.check) && c.open(t)) {
      out.push(blocker(c.key, c.fallback));
    }
  }
  return finish(out, t, fundingNotAnswered);
}

/**
 * FB-41 (N1204-07): everything fixed on the Commercial terms tab as one line; the extra sign-offs; and
 * (FB-37, N1203-04) each line once.
 */
function finish(
  list: ReleaseBlocker[],
  t: Terms,
  fundingNotAnswered: readonly string[],
): ReleaseBlocker[] {
  const seen = new Set<string>();
  return withSignoffs(withCommercialFields(list, t, fundingNotAnswered), t).filter((b) => {
    if (seen.has(b.message)) return false;
    seen.add(b.message);
    return true;
  });
}

/**
 * FB-31 (N19-08): the extra Final Review sign-offs still missing (`g4_additional_approvals`, e.g. the
 * finance review of amortized tooling), in the server's words ("Final Review also needs: …"). They are
 * given on the review screen's Terms and Legal section; G4 Approve is refused until they are.
 */
function withSignoffs(list: ReleaseBlocker[], t: Terms): ReleaseBlocker[] {
  const missing = (t.additionalApprovals ?? []).filter((a) => !a.signedAt);
  return [
    ...list,
    ...missing.map((a): ReleaseBlocker => ({
      key: `signoff:${a.ruleKey}:${a.signoffKey}`,
      message: signoffBlockerText(a),
      fixAt: 'signoff',
    })),
  ];
}

/**
 * FB-52 (N1210-03; Matthew Graden, Bailey Schmitt, Ben Whann, Dec 10): "Finance review (Leadership)" stayed
 * on the screen after the capital terms were confirmed because nobody in the signing role had signed, and
 * the screen did not say so. The line now names who signs (the rule's roles, from config) and whether the
 * reader can: "Final Review also needs: Finance review (Leadership). You can sign it off below." or "…
 * Waiting for Leadership to sign off." The rule and the sign-off permission are unchanged.
 */
export function signoffBlockerText(
  a: Pick<
    Terms['additionalApprovals'][number],
    'signoffLabel' | 'signerRoles' | 'canSign' | 'ready'
  >,
): string {
  const head = `Final Review also needs: ${a.signoffLabel}.`;
  if (a.canSign) return `${head} You can sign it off below.`;
  const who = a.signerRoles.length > 0 ? a.signerRoles.join(' or ') : 'the named approver';
  return a.ready
    ? `${head} Waiting for ${who} to sign off.`
    : `${head} ${who} signs off after the sign-off before it.`;
}

/**
 * FB-41 (N1204-07): the DOM ids of the Commercial terms tab's required fields, in screen order (the terms
 * form, the payment-terms exception, MOQ & tooling funding, then the capital terms and their "Confirm").
 */
export const COMMERCIAL_FIELD_ORDER = [
  'terms-tooling-commitment',
  'terms-checked',
  'terms-legal-review',
  'terms-exception',
  'terms-funding-model',
  'capital-term-mold_ownership',
  'capital-term-amortization',
  'capital-term-agreement',
  'capital-term-min_supply',
  'capital-term-confirm',
] as const;

/** A capital term's field on the tab (the funding model lives under MOQ & tooling funding there). */
const capitalTermField = (term: string) =>
  term === 'funding_model' ? 'terms-funding-model' : `capital-term-${term}`;

/** The key of the one line, and of its words in `REQUIREMENT_LABELS`. */
export const COMMERCIAL_TERMS_BLOCKER_KEY = 'commercial_terms_required';

/**
 * The Commercial terms tab fields a blocker needs answered. The capital-terms confirmation (`terms-legal`)
 * needs each required capital term still unanswered, then the confirmation itself.
 */
function fieldsFor(b: ReleaseBlocker, t: Terms, fundingNotAnswered: readonly string[]): string[] {
  const fields = b.key.split(',');
  if (fields.includes('terms_tooling_commitment')) return ['terms-tooling-commitment'];
  if (fields.includes('terms_checked_at')) return ['terms-checked'];
  if (fields.includes('legal_reviewed_on')) return ['terms-legal-review'];
  if (fields.includes('terms_exception_open')) return ['terms-exception'];
  if (fields.includes('terms_finalized_at')) {
    const terms = capitalTermsUnanswered(t, fundingNotAnswered);
    return terms.length > 0 ? terms.map(capitalTermField) : ['capital-term-confirm'];
  }
  return ['commercial'];
}

/**
 * FB-41 (N1204-07, Dec 4 sync: "these things are operating backwards"): every blocker whose fix
 * is on the Commercial terms tab (the tooling commitment, the terms check when required, the Legal review
 * when a trigger applies, the payment-terms exception, the capital terms and their confirmation) becomes
 * one line, "Answer the required questions on the Commercial terms tab (N left)", in the place of the
 * first of them. Its link opens the tab at the first unanswered required field in screen order. Every
 * other blocker keeps its own line.
 */
const onTab = (b: ReleaseBlocker) =>
  b.fixAt === 'commercial' ||
  b.fixAt === 'tooling-commitment' ||
  b.fixAt === 'legal-review' ||
  b.fixAt === 'terms-legal';

/** The Commercial terms tab fields the blockers need answered, in screen order. */
function commercialFields(
  list: readonly ReleaseBlocker[],
  t: Terms,
  fundingNotAnswered: readonly string[],
): string[] {
  const order = (id: string) => {
    const i = (COMMERCIAL_FIELD_ORDER as readonly string[]).indexOf(id);
    return i < 0 ? COMMERCIAL_FIELD_ORDER.length : i;
  };
  return [...new Set(list.filter(onTab).flatMap((b) => fieldsFor(b, t, fundingNotAnswered)))].sort(
    (a, b) => order(a) - order(b),
  );
}

function withCommercialFields(
  list: ReleaseBlocker[],
  t: Terms,
  fundingNotAnswered: readonly string[],
): ReleaseBlocker[] {
  const at = list.findIndex(onTab);
  if (at < 0) return list;
  const fields = commercialFields(list, t, fundingNotAnswered);
  const line: ReleaseBlocker = {
    key: COMMERCIAL_TERMS_BLOCKER_KEY,
    message: `${REQUIREMENT_LABELS[COMMERCIAL_TERMS_BLOCKER_KEY] ?? 'Answer the required questions on the Commercial terms tab'} (${fields.length} left)`,
    fixAt: 'commercial-fields',
    field: fields[0]!,
    left: fields.length,
  };
  return [...list.slice(0, at), line, ...list.slice(at + 1).filter((b) => !onTab(b))];
}

// ── FB-52 (N1210-04): the ordered checklist at the top of the decision area ─────────────────────────

export type ChecklistStepKey = 'entered' | 'confirmed' | 'signoffs' | 'decide';

export interface ChecklistStep {
  key: ChecklistStepKey;
  label: string;
  done: boolean;
  /** The first step not done: highlighted, with the control that does it. */
  next: boolean;
  /** What is left, in a few words (empty when done). */
  detail: string;
  /** For `entered`: the DOM id on the Commercial terms tab of the first field to answer. */
  field?: string;
}

/**
 * FB-52 (N1210-04; Matthew Graden: "the only thing that I struggle with is knowing the sequence of
 * buttons"): "1. Terms entered 2. Terms confirmed 3. Sign-offs 4. Decide", each done or not from what the
 * review summary already says (the same facts the blockers read; no new rule):
 * - entered: nothing on the Commercial terms tab still open apart from the approver's confirmation;
 * - confirmed: the approver confirmed the capital terms (done when `g4_required_checks` does not ask);
 * - signoffs: every extra sign-off that applies is given (done when none applies);
 * - decide: Final Review is decided (the quote is no longer waiting in it).
 * Empty for a quote no longer waiting in Final Review.
 */
export function reviewChecklist(
  s: Pick<ReviewSummary, 'inFinalReview' | 'availableActions' | 'requirement' | 'termsAndLegal'>,
  fundingNotAnswered: readonly string[] = [],
): ChecklistStep[] {
  if (!s.inFinalReview) return [];
  const t = s.termsAndLegal;
  // The raw blockers (before the one Commercial-terms line folds them), so every open field is counted.
  const release = s.availableActions.find((a) => a.releasesProposal);
  const raw: ReleaseBlocker[] = release
    ? uniqueRequirements(release.missing).map((m) => blocker(m.field, m.message))
    : REQUIRED_CHECKS.filter((c) => t.requiredChecks.includes(c.check) && c.open(t)).map((c) =>
        blocker(c.key, c.fallback),
      );
  const confirmRequired = t.requiredChecks.includes('terms_finalized');
  // The capital terms must be answered before they can be confirmed, whether or not it is required.
  const unansweredCapital = t.capital.finalizedAt
    ? []
    : capitalTermsUnanswered(t, fundingNotAnswered).map(capitalTermField);
  const fields = [
    ...new Set([
      ...commercialFields(raw, t, fundingNotAnswered).filter((f) => f !== 'capital-term-confirm'),
      ...unansweredCapital,
    ]),
  ];
  const signoffs = (t.additionalApprovals ?? []).filter((a) => !a.signedAt);
  const steps: Omit<ChecklistStep, 'next'>[] = [
    {
      key: 'entered',
      label: 'Terms entered',
      done: fields.length === 0,
      detail: fields.length === 0 ? '' : `${fields.length} left on the Commercial terms tab`,
      ...(fields[0] ? { field: fields[0] } : {}),
    },
    {
      key: 'confirmed',
      label: 'Terms confirmed',
      done: !!t.capital.finalizedAt || !confirmRequired,
      detail:
        t.capital.finalizedAt || !confirmRequired ? '' : 'The approver confirms the capital terms',
    },
    {
      key: 'signoffs',
      label: 'Sign-offs',
      done: signoffs.length === 0,
      detail:
        signoffs.length === 0
          ? (t.additionalApprovals ?? []).length === 0
            ? 'None needed'
            : ''
          : signoffs.map((a) => a.signoffLabel).join(', then '),
    },
    { key: 'decide', label: 'Decide', done: false, detail: 'Decide Final Review' },
  ];
  const nextAt = steps.findIndex((st) => !st.done);
  return steps.map((st, i) => ({ ...st, next: i === nextAt }));
}

/**
 * FB-52 (N1210-04): after "Record decision" the approver stays on the quote and reads what happens next
 * (instead of being sent back to the queue at once): the outcome, the stage the quote is in now and the
 * next-step sentence (`describeNextStep`, the same words as the quote header). Pure.
 */
export function afterDecisionText(input: {
  outcomeLabel: string;
  stageLabel: string;
  /** `describeNextStep` of the quote's new next step; null when the quote carries none. */
  nextStep: string | null;
  /** The quote is now with the customer (the offer letter can be generated). */
  offerLetterReady: boolean;
}): string {
  const parts = [
    `Decision recorded: ${input.outcomeLabel}. The quote is now in ${input.stageLabel}.`,
  ];
  if (input.offerLetterReady) parts.push('The offer letter can now be generated.');
  if (input.nextStep) parts.push(input.nextStep);
  return parts.join(' ');
}
