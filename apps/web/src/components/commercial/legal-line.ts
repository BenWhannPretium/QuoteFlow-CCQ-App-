import type { CommercialDetail } from '@ccq/contracts';
import { isNonStandardPaymentTerms, legalReviewReasons, legalTriggerReason } from '@ccq/domain';

/**
 * FB-41 (N1204-06, N1204-09, Dec 4 sync): the Commercial terms tab's Legal line,
 * worked out from the form as it stands (saved values plus unsaved changes) with the server's own rule
 * (`legalReviewReasons`, `legal_review_triggers` and `legal_review_tooling_commitment_answer`). Before
 * FB-41 it read the saved quote while the select above it showed the unsaved choice, so the tab said "no
 * Legal trigger applies" with "Yes" selected and Final Review said the opposite after saving.
 */
export interface LegalLineInput {
  rule: CommercialDetail['legal']['rule'];
  /** `quote.customerStatus` (existing | not_yet_established). */
  customerStatus: string | null;
  /** The form's tooling commitment ('' = not answered). */
  toolingCommitment: '' | 'yes' | 'no';
  /** The form's payment-terms code and the non-standard box. */
  paymentTermsCode: string;
  nonstandardBox: boolean;
  /** `standard_payment_terms`. */
  standard: readonly string[];
  /** FB-52 (N1210-02): `legal_review_stage`. Omitted = `FINAL_REVIEW`. */
  stage?: CommercialDetail['legal']['stage'];
}

export interface LegalLine {
  /** A trigger applies: the review is needed (and its date and reviewer are shown). */
  required: boolean;
  /** "A Legal review applies: the customer has committed to fund tooling." or the no-trigger line. */
  text: string;
}

/** The no-trigger line. */
export const NO_LEGAL_TEXT =
  'No Legal review needed: no trigger applies (new customer, non-standard terms, tooling commitment)';

/** The non-standard flag as the server will store it (FB-25: a standard code is never non-standard). */
function nonstandardOf(input: LegalLineInput): boolean {
  if (isNonStandardPaymentTerms(input.paymentTermsCode, input.standard)) return true;
  if (input.paymentTermsCode !== '' && input.standard.includes(input.paymentTermsCode))
    return false;
  return input.nonstandardBox;
}

export function legalLine(input: LegalLineInput): LegalLine {
  const answer = input.rule.toolingCommitmentAnswer;
  const reasons = legalReviewReasons(
    input.rule,
    {
      customerStatus: input.customerStatus,
      termsNonstandard: nonstandardOf(input),
      termsToolingCommitment:
        input.toolingCommitment === '' ? null : input.toolingCommitment === 'yes',
    },
    answer,
  );
  if (reasons.length === 0) return { required: false, text: NO_LEGAL_TEXT };
  const why = reasons.map((r) => legalTriggerReason(r, answer)).join('; ');
  // FB-52 (N1210-02): Legal looks once the customer wants to proceed, so it is recorded at hand-off.
  if (input.stage === 'COMMIT_HANDOFF') {
    return {
      required: true,
      text: `A Legal review applies at Commit & Hand Off, once the customer wants to proceed: ${why}. It is recorded on the hand-off card`,
    };
  }
  return { required: true, text: `A Legal review applies: ${why}` };
}
