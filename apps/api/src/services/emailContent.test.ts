import { describe, expect, it } from 'vitest';

import { quoteEmailPath } from './emailContent';

const QN = 'CCQ-2026-00042';

/**
 * FB-30 (N19-28): where the engineering and capacity emails open the quote. FB-44 (N1204-25): at the
 * section where the reader acts, from the domain's one table (the in-app notice uses the same one).
 */
describe('quoteEmailPath: the engineering and capacity notices', () => {
  it('opens the capacity evidence for the production scheduler’s notices', () => {
    expect(quoteEmailPath('quote.capacity_assigned', QN)).toBe(
      `/quotes/${QN}?tab=capacity#capacity-evidence`,
    );
    expect(quoteEmailPath('quote.capacity_ready', QN, { plant: 'Aurora', machine: 'EBM' })).toBe(
      `/quotes/${QN}?tab=capacity#capacity-evidence`,
    );
  });

  it('opens a capacity block at the solution, and an assignment at the assignment card', () => {
    expect(quoteEmailPath('quote.capacity_blocked', QN)).toBe(
      `/quotes/${QN}?tab=engineering#engineering-solution`,
    );
    expect(quoteEmailPath('quote.assigned', QN)).toBe(
      `/quotes/${QN}?tab=engineering#engineering-assignment`,
    );
    expect(quoteEmailPath('quote.ready_for_eng_review', QN)).toBe(
      `/quotes/${QN}?tab=engineering#engineering-assignment`,
    );
  });

  it('opens the part that was submitted, the solution when the notice does not say', () => {
    expect(
      quoteEmailPath('quote.part_submitted', QN, { kind: 'engineering', part: 'scheduler' }),
    ).toBe(`/quotes/${QN}?tab=capacity#capacity-evidence`);
    expect(
      quoteEmailPath('quote.part_submitted', QN, { kind: 'engineering', part: 'engineer' }),
    ).toBe(`/quotes/${QN}?tab=engineering#engineering-solution`);
    expect(quoteEmailPath('quote.part_submitted', QN)).toBe(
      `/quotes/${QN}?tab=engineering#engineering-solution`,
    );
  });

  it('opens the lead’s decision for submitted work; the rest as the table says', () => {
    expect(quoteEmailPath('quote.submitted_to_lead', QN, { kind: 'engineering' })).toBe(
      `/quotes/${QN}?tab=engineering#decision`,
    );
    expect(quoteEmailPath('quote.submitted_to_lead', QN, { kind: 'pricing' })).toBe(
      `/quotes/${QN}?tab=quoting#decision`,
    );
    expect(quoteEmailPath('quote.ready_for_final_review', QN)).toBe(`/quotes/${QN}/review`);
    expect(quoteEmailPath('quote.progress', QN)).toBe(`/quotes/${QN}`);
  });
});

/** FB-44 (N1204-25): Finance's payback notices open the payback upload; the pricer's the costing. */
describe('quoteEmailPath: the quoting notices', () => {
  it('opens the payback step', () => {
    for (const type of [
      'quote.ready_for_roi',
      'quote.roi_uploaded',
      'quote.payback_request_withdrawn',
    ]) {
      expect(quoteEmailPath(type, QN)).toBe(`/quotes/${QN}?tab=quoting#payback`);
    }
  });

  it('opens the costing upload for the pricer', () => {
    expect(quoteEmailPath('quote.pricing_assigned', QN)).toBe(`/quotes/${QN}?tab=quoting#costing`);
    expect(quoteEmailPath('quote.ready_for_quoting', QN)).toBe(`/quotes/${QN}?tab=quoting#costing`);
  });

  it('opens the exception card for the terms-exception notices', () => {
    expect(quoteEmailPath('quote.terms_exception_requested', QN)).toBe(
      `/quotes/${QN}?tab=commercial#terms-exception`,
    );
  });
});

/** FB-36 (N1201-11, N1201-12): who receives an award. */
describe('quoteEmailPath: the hand-off notices', () => {
  it('opens the hand-off card on the Overview', () => {
    for (const type of [
      'quote.handoff_npi_review',
      'quote.handoff_csr_review',
      'quote.handoff_assigned',
      'quote.handoff_accepted',
    ]) {
      expect(quoteEmailPath(type, QN)).toBe(`/quotes/${QN}?tab=overview#handoff`);
    }
  });
});
