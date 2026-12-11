import { z } from 'zod';

import { termsExceptionOpen, type LegalReviewStage } from './terms';
import { DomainError } from '../errors';

/**
 * FB-01 (F-069, Nov 3 Sales & Marketing leadership demo): the Final Review approver could not release the
 * offer until the KAM or a sales leader had ticked "terms checked", and the Legal review acted as
 * required. Both are owned by other roles and neither was on the review screen. The tracker's acceptance:
 * "Approver can complete final review without fields owned by other roles; legal review is optional."
 *
 * Which checks block G4 Advance is config (`app_setting.g4_required_checks`), provisional (D-003). A
 * check that is not required but not done is shown to the approver as a warning, and the G4 decision
 * records that they saw it.
 *
 * FB-08 adds two (seeded on, provisional):
 * - `terms_exception` (T-007): non-standard payment terms need an approved exception (FB-31: decided by
 *   the tier `terms_exception_routes` names). A pending or rejected one blocks.
 * - `terms_finalized` (F-068, T-031): the approver has confirmed the capital terms. It is the approver's
 *   own field, so it does not repeat the F-069 problem.
 *
 * FB-25 adds one (seeded on, provisional):
 * - `tooling_commitment_answered` (N17-26, N18-02; Bailey Schmitt, 2026-11-17): the customer's tooling
 *   commitment is answered (yes or no). Optional for the KAM at intake, required to release the offer.
 *   The KAM's intake answer counts (it is the same column).
 */
export const G4_CHECKS = [
  'terms_checked',
  'legal_review',
  'terms_exception',
  'terms_finalized',
  'tooling_commitment_answered',
] as const;
export type G4Check = (typeof G4_CHECKS)[number];

/**
 * Seed (provisional, D-003): the exception, the approver's capital-terms confirmation and (FB-25) the
 * customer tooling commitment answered block.
 */
export const G4_REQUIRED_CHECKS_SEED: G4Check[] = [
  'terms_exception',
  'terms_finalized',
  'tooling_commitment_answered',
];

const schema = z.array(z.enum(G4_CHECKS));

/** `app_setting.g4_required_checks`. Unset falls back to the seed; anything malformed is invalid config. */
export function parseG4RequiredChecks(input: unknown): G4Check[] {
  if (input === undefined || input === null) return [...G4_REQUIRED_CHECKS_SEED];
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_CONFIG',
      `g4_required_checks must be a list of: ${G4_CHECKS.join(', ')}`,
    );
  }
  return [...new Set(parsed.data)];
}

/** The decision fields the G4 Advance rules read (`hybrid.ts` OFFER_READY). */
export function g4CheckFields(checks: readonly G4Check[]): {
  g4_terms_check_required: boolean;
  g4_legal_review_check_required: boolean;
  g4_terms_exception_check_required: boolean;
  g4_terms_finalized_check_required: boolean;
  g4_tooling_commitment_check_required: boolean;
} {
  return {
    g4_terms_check_required: checks.includes('terms_checked'),
    g4_legal_review_check_required: checks.includes('legal_review'),
    g4_terms_exception_check_required: checks.includes('terms_exception'),
    g4_terms_finalized_check_required: checks.includes('terms_finalized'),
    g4_tooling_commitment_check_required: checks.includes('tooling_commitment_answered'),
  };
}

export interface G4CheckWarning {
  code:
    | 'TERMS_NOT_CHECKED'
    | 'LEGAL_REVIEW_NOT_RECORDED'
    | 'TERMS_EXCEPTION_OPEN'
    | 'CAPITAL_TERMS_NOT_FINALIZED'
    | 'TOOLING_COMMITMENT_NOT_ANSWERED';
  severity: 'risk';
  message: string;
}

export interface G4CheckInput {
  checks: readonly G4Check[];
  termsCheckedAt: Date | string | null;
  legalReviewRequired: boolean;
  legalReviewedOn: string | null;
  /**
   * FB-52 (N1210-02): `legal_review_stage`. With `COMMIT_HANDOFF` the Legal review is not a Final Review
   * matter: no warning (and `checks` naming `legal_review` is ignored). Omitted = `FINAL_REVIEW`.
   */
  legalReviewStage?: LegalReviewStage;
  /** FB-08: `quote.terms_exception_status`. */
  termsExceptionStatus?: string | null;
  /** FB-31: who decides the current request ("Leadership"), from its tier. */
  termsExceptionApproverLabel?: string | null;
  /** FB-08: `quote.terms_finalized_at`. */
  termsFinalizedAt?: Date | string | null;
  /** FB-25: `quote.terms_tooling_commitment` (null = not answered). Omitted = not checked. */
  termsToolingCommitment?: boolean | null;
}

/**
 * The checks that are open but do not block (not in `g4_required_checks`): the approver sees them as
 * warnings, with a link to the quote's Commercial panel, and may still approve. A required check that is
 * open blocks G4 Advance through the workflow rules instead, so it is not repeated here.
 */
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function g4CheckWarnings(input: G4CheckInput): G4CheckWarning[] {
  const out: G4CheckWarning[] = [];
  if (!input.termsCheckedAt && !input.checks.includes('terms_checked')) {
    out.push({
      code: 'TERMS_NOT_CHECKED',
      severity: 'risk',
      message: 'The commercial terms have not been checked by Sales or Pricing',
    });
  }
  if (
    input.legalReviewStage !== 'COMMIT_HANDOFF' &&
    input.legalReviewRequired &&
    !input.legalReviewedOn &&
    !input.checks.includes('legal_review')
  ) {
    out.push({
      code: 'LEGAL_REVIEW_NOT_RECORDED',
      severity: 'risk',
      // FB-37 (N1203-01): the date is what counts.
      message: 'A Legal review is triggered but the date Legal reviewed it is not recorded',
    });
  }
  if (termsExceptionOpen(input.termsExceptionStatus) && !input.checks.includes('terms_exception')) {
    out.push({
      code: 'TERMS_EXCEPTION_OPEN',
      severity: 'risk',
      // FB-31 (N19-07): who decides comes from the request's tier (terms_exception_routes).
      message:
        input.termsExceptionStatus === 'rejected'
          ? `${capitalize(input.termsExceptionApproverLabel ?? 'the approver')} rejected the non-standard payment terms`
          : `The non-standard payment terms are waiting for ${input.termsExceptionApproverLabel ?? 'the approver'}`,
    });
  }
  if (
    input.termsFinalizedAt !== undefined &&
    !input.termsFinalizedAt &&
    !input.checks.includes('terms_finalized')
  ) {
    out.push({
      code: 'CAPITAL_TERMS_NOT_FINALIZED',
      severity: 'risk',
      message: 'The capital terms have not been confirmed',
    });
  }
  if (
    input.termsToolingCommitment === null &&
    !input.checks.includes('tooling_commitment_answered')
  ) {
    out.push({
      code: 'TOOLING_COMMITMENT_NOT_ANSWERED',
      severity: 'risk',
      message: 'The customer tooling commitment has not been answered',
    });
  }
  return out;
}
