import type { OfferLetterTemplate, OfferLetterToken } from './config';

/**
 * FB-55 (N1210-11, N1210-12): the tooling payment wording and the up-front amount, from the terms Final
 * Review recorded. Pure: the service passes the quote's terms, the template and the letter's tooling charges.
 */

/** The quote's tooling terms, as stored (codes, not labels). */
export interface OfferToolingTerms {
  /** `quote.tooling_funding_model`. */
  toolingFundingModel: string | null;
  /** `quote.terms_tooling_payment` (`tooling_payment_terms` code). */
  toolingPayment?: string | null;
  /** `quote.terms_amortized`. */
  amortized?: boolean | null;
  /** `quote.terms_amortization_months`. */
  amortizationMonths?: number | null;
  /** `quote.terms_milestone_note`. */
  milestoneNote?: string | null;
}

export type ToolingPaymentText =
  /** No wording map, or no payment option recorded: the template's assumption as written (the old split). */
  | { kind: 'as_written' }
  /** The sentences to print in its place (each with its tokens still to fill). */
  | { kind: 'sentences'; sentences: string[] }
  /** A payment option the map does not name: nothing is printed, and the letter warns. */
  | { kind: 'unmapped'; code: string };

const has = (s: string | null | undefined): s is string => !!s?.trim();

/**
 * Which tooling payment sentences the letter prints. A funding model the map names (Pretium funds the
 * tooling) prints its own sentence whatever the payment option. Otherwise the payment option's sentence,
 * then the amortization sentence (when amortized over a number of months) and the milestone sentence (when a
 * note was entered). No payment option recorded: the assumption as written, so an old quote prints as before.
 */
export function toolingPaymentText(
  terms: OfferToolingTerms,
  template: Pick<OfferLetterTemplate, 'toolingPaymentWording'>,
): ToolingPaymentText {
  const w = template.toolingPaymentWording;
  if (!w) return { kind: 'as_written' };
  const funding = terms.toolingFundingModel ?? '';
  const byFunding = funding ? w.byFunding[funding] : undefined;
  if (byFunding) return { kind: 'sentences', sentences: [byFunding] };
  const payment = terms.toolingPayment?.trim() || null;
  if (!payment) return { kind: 'as_written' };
  const sentence = w.byPayment[payment];
  if (!sentence) return { kind: 'unmapped', code: payment };
  const sentences = [sentence];
  if (terms.amortized && terms.amortizationMonths && w.amortized) sentences.push(w.amortized);
  if (has(terms.milestoneNote) && w.milestone) sentences.push(w.milestone);
  return { kind: 'sentences', sentences };
}

/** The tokens the tooling sentences use, from the quote's terms. */
export function toolingTermTokens(
  terms: OfferToolingTerms,
): Partial<Record<OfferLetterToken, string | null>> {
  return {
    amortizationMonths:
      terms.amortized && terms.amortizationMonths ? String(terms.amortizationMonths) : null,
    toolingMilestone: has(terms.milestoneNote)
      ? terms.milestoneNote.replace(/\s+/g, ' ').trim()
      : null,
  };
}

/**
 * The amount due with the order, a decimal string with two places, or null when the box is not printed:
 * the template has no box, the quote is not customer-funded, its payment option has no up-front share, the
 * letter has no tooling charge, or the amount is under the template's minimum. `moldCharges` are the
 * letter's Molds row (decimal strings; null where an item has none).
 */
export function upfrontAmount(
  terms: OfferToolingTerms,
  template: Pick<OfferLetterTemplate, 'upfrontNotice' | 'customerFundedToolingModels'>,
  moldCharges: readonly (string | null)[],
): string | null {
  const notice = template.upfrontNotice;
  if (!notice) return null;
  if (!terms.toolingFundingModel) return null;
  if (!template.customerFundedToolingModels.includes(terms.toolingFundingModel)) return null;
  const share = terms.toolingPayment ? notice.shares[terms.toolingPayment] : undefined;
  if (!share) return null;
  // Cents, to keep the sum exact.
  const cents = moldCharges.reduce((sum, c) => sum + (c ? Math.round(Number(c) * 100) : 0), 0);
  const due = Math.round((cents * share) / 100);
  if (due <= 0 || due < Math.round(notice.minimumUsd * 100)) return null;
  return (due / 100).toFixed(2);
}
