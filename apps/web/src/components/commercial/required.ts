/**
 * FB-37 (N1203-02; Bailey Schmitt, Dec 2): the Commercial terms tab marks as required exactly what Final
 * Review needs before the offer can be released, from the same config the server's G4 Advance rule reads
 * (`hybrid.ts` OFFER_READY):
 *
 * - `g4_required_checks` (provisional, D-003), which the quote carries as `terms.requiredChecks`. A check
 *   that is not in it is a warning at Final Review, so its field is not marked;
 * - the Legal triggers (`legal_review_triggers`), derived by the server (`legal.required`): the Legal
 *   review blocks only when a trigger applies. Its date is what the rule reads; the reviewer goes with
 *   the date (the save refuses one without the other);
 * - `capital_terms_required`: the capital terms the approver's confirmation needs.
 *
 * A marker is information only: nothing here is refused earlier than before.
 */
export interface TermsRequiredInput {
  requiredChecks: readonly string[];
  legalRequired: boolean;
  /** `capital_terms_required` (`terms.capital.required`). */
  capitalRequired: readonly string[];
}

export interface TermsRequired {
  toolingCommitment: boolean;
  termsChecked: boolean;
  /** The Legal review's date and reviewer. */
  legalReview: boolean;
  /** The capital terms `capital_terms_required` names (`CapitalTerms` `markRequired`). */
  capitalTerms: boolean;
  /** The tooling funding model, one of the capital terms, under MOQ & tooling funding. */
  fundingModel: boolean;
  /** Any marker shows, so the "* Required to submit" key is shown once. */
  any: boolean;
}

export function termsRequired(input: TermsRequiredInput): TermsRequired {
  const has = (check: string) => input.requiredChecks.includes(check);
  const capitalTerms = has('terms_finalized') && input.capitalRequired.length > 0;
  const out = {
    toolingCommitment: has('tooling_commitment_answered'),
    termsChecked: has('terms_checked'),
    legalReview: has('legal_review') && input.legalRequired,
    capitalTerms,
    fundingModel: capitalTerms && input.capitalRequired.includes('funding_model'),
  };
  return { ...out, any: Object.values(out).some(Boolean) };
}
