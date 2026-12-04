import type { ServerError } from '../forms';

/** The capital-terms fields the form shows an error under (the funding model only where it draws it). */
const INLINE_FIELDS = [
  'termsMoldOwnership',
  'termsAmortized',
  'termsAmortizationMonths',
  'termsMinSupply',
  'termsAgreementInPlace',
  'termsAgreementMonths',
].map((p) => `/${p}`);

const FUNDING_PATH = '/toolingFundingModel';

/** The id of the funding model's field under "MOQ & tooling funding" on the Commercial terms tab. */
export const FUNDING_FIELD_ID = 'terms-funding-model';

/**
 * FB-37 fix-forward: how a refused capital-terms save is shown. Where the form draws the funding model
 * (Final Review), its error sits under that field like the others. On the Commercial terms tab the funding
 * model lives under "MOQ & tooling funding" instead (N1203-03), so its error is returned on its own, for
 * the form to show with a way to that field; otherwise "Confirm capital terms" would be refused with
 * nothing on screen saying why.
 */
export function splitCapitalErrors(
  errors: readonly ServerError[],
  showFunding: boolean,
): { listed: ServerError[]; funding: ServerError | null } {
  const inline = new Set(showFunding ? [...INLINE_FIELDS, FUNDING_PATH] : INLINE_FIELDS);
  const funding = showFunding ? null : (errors.find((e) => e.path === FUNDING_PATH) ?? null);
  return {
    listed: errors.filter((e) => !inline.has(e.path) && e !== funding),
    funding,
  };
}
