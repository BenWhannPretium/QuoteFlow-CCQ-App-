import { describe, expect, it } from 'vitest';

import { NO_LEGAL_TEXT, legalLine, type LegalLineInput } from './legal-line';

/**
 * FB-41 (N1204-06, N1204-09): the Commercial terms tab's Legal line follows the form as it stands (saved
 * values plus unsaved changes), with the server's own rule and the setting for which answer triggers.
 */
const base: LegalLineInput = {
  rule: {
    newCustomer: true,
    nonstandardTerms: true,
    toolingCommitment: true,
    toolingCommitmentAnswer: 'yes',
  },
  customerStatus: 'existing',
  toolingCommitment: '',
  paymentTermsCode: 'NET_30',
  nonstandardBox: false,
  standard: ['NET_15', 'NET_30'],
};

describe('legalLine (FB-41)', () => {
  it('no trigger: the one no-Legal line (and the fields stay hidden)', () => {
    expect(legalLine(base)).toEqual({ required: false, text: NO_LEGAL_TEXT });
  });

  it('choosing Yes shows the reason before saving, with the default answer "yes"', () => {
    expect(legalLine({ ...base, toolingCommitment: 'yes' })).toEqual({
      required: true,
      text: 'A Legal review applies: the customer has committed to fund tooling',
    });
    expect(legalLine({ ...base, toolingCommitment: 'no' }).required).toBe(false);
  });

  it('with the setting at "no", No triggers and Yes does not; unanswered never does', () => {
    const rule = { ...base.rule, toolingCommitmentAnswer: 'no' as const };
    expect(legalLine({ ...base, rule, toolingCommitment: 'no' }).text).toBe(
      'A Legal review applies: the customer has not committed to fund tooling',
    );
    expect(legalLine({ ...base, rule, toolingCommitment: 'yes' }).required).toBe(false);
    expect(legalLine({ ...base, rule, toolingCommitment: '' }).required).toBe(false);
  });

  it('non-standard payment terms and a new customer, as the server stores them', () => {
    expect(legalLine({ ...base, paymentTermsCode: 'NET_60' }).text).toBe(
      'A Legal review applies: the payment terms are non-standard',
    );
    // A standard code is never non-standard, even with the box ticked (FB-25).
    expect(legalLine({ ...base, nonstandardBox: true }).required).toBe(false);
    // No code chosen: the box decides.
    expect(legalLine({ ...base, paymentTermsCode: '', nonstandardBox: true }).required).toBe(true);
    expect(
      legalLine({ ...base, customerStatus: 'not_yet_established', toolingCommitment: 'yes' }).text,
    ).toBe(
      'A Legal review applies: the customer is not yet established; the customer has committed to fund tooling',
    );
  });
});
