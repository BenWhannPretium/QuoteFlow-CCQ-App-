import { describe, expect, it } from 'vitest';

import {
  CAPITAL_TERMS_REQUIRED_SEED,
  LEGAL_REVIEW_TRIGGERS_SEED,
  derivedDecisionFields,
  legalReviewReasons,
  legalTriggerReason,
  parseLegalToolingCommitmentAnswer,
  planTerms,
  type TermsLists,
  type TermsValues,
} from '../commercial';
import { DomainError } from '../errors';
import { ROI_REQUIRED_WHEN_SEED } from '../quoting-steps';
import { KAM_ID, NOW } from '../test-utils';
import {
  FINAL_REVIEW_HIDDEN_WARNINGS_SEED,
  FINAL_REVIEW_WARNING_CODES,
  parseFinalReviewHiddenWarnings,
  reviewWarnings,
  withoutHiddenWarnings,
} from './warnings';

/**
 * FB-41 (Dec 4 QuoteFlow Sync; Bailey Schmitt with Ben Whann): N1204-04 (three warnings hidden by a
 * setting), N1204-05 ("Terms checked" clears only on a real change, and says so) and N1204-06 (which
 * tooling-commitment answer triggers the Legal review is a setting, seeded as before).
 */
describe('FB-41 (N1204-04): final_review_hidden_warnings', () => {
  it('is seeded with the three warnings Bailey asked to drop (provisional)', () => {
    expect(FINAL_REVIEW_HIDDEN_WARNINGS_SEED).toEqual([
      'TERMS_NOT_CHECKED',
      'G2_CAPITAL_REQUIRED',
      'CAPITAL_PENDING',
    ]);
    expect(parseFinalReviewHiddenWarnings(null)).toEqual(FINAL_REVIEW_HIDDEN_WARNINGS_SEED);
    expect(parseFinalReviewHiddenWarnings(undefined)).toEqual(FINAL_REVIEW_HIDDEN_WARNINGS_SEED);
  });

  it('takes only known warning codes, once each; an empty list is valid', () => {
    expect(parseFinalReviewHiddenWarnings([])).toEqual([]);
    expect(parseFinalReviewHiddenWarnings(['CAPITAL_PENDING', 'CAPITAL_PENDING'])).toEqual([
      'CAPITAL_PENDING',
    ]);
    expect(parseFinalReviewHiddenWarnings([...FINAL_REVIEW_WARNING_CODES])).toHaveLength(
      FINAL_REVIEW_WARNING_CODES.length,
    );
    expect(() => parseFinalReviewHiddenWarnings(['NOT_A_WARNING'])).toThrow(DomainError);
    expect(() => parseFinalReviewHiddenWarnings('CAPITAL_PENDING')).toThrow(DomainError);
  });

  const all = reviewWarnings({
    qualification: [{ code: 'BELOW_PLATFORM_MINIMUM', message: 'Below the minimum' }],
    quoting: [{ code: 'CAPITAL_PENDING', message: 'Capital is pending (normal before award)' }],
    g2Outcome: null,
    g2Note: null,
    capital: { needed: true, reasons: ['capital_likely'], prelimCapitalUsd: null },
    priceApproved: false,
    capacityEvidenceRows: 0,
    requirement: null,
  });

  it('an empty list leaves every warning, in order, exactly as before FB-41', () => {
    expect(withoutHiddenWarnings(all, [])).toEqual(all);
    expect(all.map((w) => w.code)).toEqual([
      'PRICE_NOT_APPROVED',
      'G2_CAPITAL_REQUIRED',
      'CAPACITY_EVIDENCE_MISSING',
      'CAPITAL_PENDING',
      'BELOW_PLATFORM_MINIMUM',
    ]);
  });

  it('the seed takes out "capital is needed" and "capital is pending"; the rest stay in order', () => {
    expect(
      withoutHiddenWarnings(all, FINAL_REVIEW_HIDDEN_WARNINGS_SEED).map((w) => w.code),
    ).toEqual(['PRICE_NOT_APPROVED', 'CAPACITY_EVIDENCE_MISSING', 'BELOW_PLATFORM_MINIMUM']);
    // A list with no shared code changes nothing.
    expect(withoutHiddenWarnings(all, ['TERMS_NOT_CHECKED'])).toEqual(all);
  });
});

describe('FB-41 (N1204-06): legal_review_tooling_commitment_answer', () => {
  const quote = (termsToolingCommitment: boolean | null) => ({
    customerStatus: 'existing',
    termsNonstandard: false,
    termsToolingCommitment,
  });

  it('is seeded "yes" (the rule before FB-41); only yes or no is valid', () => {
    expect(parseLegalToolingCommitmentAnswer(null)).toBe('yes');
    expect(parseLegalToolingCommitmentAnswer('no')).toBe('no');
    expect(() => parseLegalToolingCommitmentAnswer('maybe')).toThrow(DomainError);
    expect(() => parseLegalToolingCommitmentAnswer(true)).toThrow(DomainError);
  });

  it('"yes" triggers on Yes only (the default, so every caller before FB-41 is unchanged)', () => {
    const t = LEGAL_REVIEW_TRIGGERS_SEED;
    expect(legalReviewReasons(t, quote(true))).toEqual(['tooling_commitment']);
    expect(legalReviewReasons(t, quote(true), 'yes')).toEqual(['tooling_commitment']);
    expect(legalReviewReasons(t, quote(false), 'yes')).toEqual([]);
  });

  it('"no" triggers on No only', () => {
    const t = LEGAL_REVIEW_TRIGGERS_SEED;
    expect(legalReviewReasons(t, quote(false), 'no')).toEqual(['tooling_commitment']);
    expect(legalReviewReasons(t, quote(true), 'no')).toEqual([]);
  });

  it('an unanswered question never triggers, whichever answer is set; the toggle still switches it off', () => {
    const t = LEGAL_REVIEW_TRIGGERS_SEED;
    expect(legalReviewReasons(t, quote(null), 'yes')).toEqual([]);
    expect(legalReviewReasons(t, quote(null), 'no')).toEqual([]);
    expect(legalReviewReasons({ ...t, toolingCommitment: false }, quote(false), 'no')).toEqual([]);
  });

  it('the derived G4 field reads the setting', () => {
    const settings = {
      legalReviewTriggers: LEGAL_REVIEW_TRIGGERS_SEED,
      passThrough: { maxAnnualRevenueUsd: null },
      g4RequiredChecks: [],
      roiRequiredWhen: ROI_REQUIRED_WHEN_SEED,
    };
    const fields = { customer_status: 'existing', terms_tooling_commitment: false };
    expect(derivedDecisionFields(fields, settings).legal_review_required).toBe(false);
    expect(
      derivedDecisionFields(fields, { ...settings, legalToolingCommitmentAnswer: 'no' })
        .legal_review_reasons,
    ).toEqual(['tooling_commitment']);
  });

  it('says the reason in words, for the answer that triggers', () => {
    expect(legalTriggerReason('tooling_commitment')).toBe(
      'the customer has committed to fund tooling',
    );
    expect(legalTriggerReason('tooling_commitment', 'no')).toBe(
      'the customer has not committed to fund tooling',
    );
    expect(legalTriggerReason('new_customer')).toBe('the customer is not yet established');
    expect(legalTriggerReason('nonstandard_terms')).toBe('the payment terms are non-standard');
  });
});

describe('FB-41 (N1204-05): "Terms checked" clears only on a real change, and says so', () => {
  const checked: TermsValues = {
    toolingFundingModel: 'COMPANY_FUNDED',
    termsToolingCommitment: true,
    termsMoq: '50k',
    termsPaymentTermsCode: 'NET_30',
    termsPaymentTerms: null,
    termsNonstandard: false,
    termsToolingPayment: 'UPFRONT',
    termsMilestoneNote: null,
    termsNotes: null,
    termsCheckedAt: new Date('2026-12-01T15:00:00Z'),
    termsCheckedBy: KAM_ID,
    legalReviewedOn: null,
    legalReviewerName: null,
    legalReviewNote: null,
    legalRecordedBy: null,
    termsMoldOwnership: null,
    termsAmortized: null,
    termsAmortizationMonths: null,
    termsMinSupply: null,
    termsAgreementInPlace: null,
    termsAgreementMonths: null,
    termsFinalizedAt: null,
    termsFinalizedBy: null,
  };
  const lists: TermsLists = {
    fundingModelCodes: ['COMPANY_FUNDED', 'CUSTOMER_FUNDED'],
    paymentTerms: [
      { code: 'NET_30', freeText: false },
      { code: 'NET_60', freeText: false },
    ],
    standardPaymentTerms: ['NET_30'],
    toolingPaymentCodes: ['UPFRONT'],
    moldOwnershipCodes: ['PRETIUM'],
    capitalTermsRequired: CAPITAL_TERMS_REQUIRED_SEED,
  };
  const plan = (edit: Parameters<typeof planTerms>[0]['edit'], scope?: 'sales' | 'engineering') =>
    planTerms({
      current: checked,
      edit,
      lists,
      actorId: KAM_ID,
      now: NOW,
      closed: false,
      ...(scope ? { scope } : {}),
    });

  it('a save that re-sends every term unchanged keeps the check', () => {
    const r = plan({
      termsToolingCommitment: true,
      termsPaymentTermsCode: 'NET_30',
      termsNonstandard: false,
      termsToolingPayment: ' UPFRONT ',
    });
    expect(r.ok && [r.checkCleared, r.checkClearedByChange, r.values.termsCheckedAt]).toEqual([
      false,
      false,
      checked.termsCheckedAt,
    ]);
  });

  it('a Sales edit outside the checked terms (notes, milestone note) keeps it', () => {
    const r = plan({ termsNotes: 'Called the buyer', termsMilestoneNote: 'Qualify in Q1' });
    expect(r.ok && r.checkCleared).toBe(false);
  });

  it('a real change to a checked term clears it, and says the change did it', () => {
    const r = plan({ termsToolingCommitment: false });
    expect(r.ok && [r.checkCleared, r.checkClearedByChange, r.values.termsCheckedAt]).toEqual([
      true,
      true,
      null,
    ]);
  });

  it('Engineering re-saving the same MOQ and funding keeps it; a new MOQ clears it', () => {
    const same = plan({ toolingFundingModel: 'COMPANY_FUNDED', termsMoq: ' 50k ' }, 'engineering');
    expect(same.ok && same.checkCleared).toBe(false);
    const moq = plan({ termsMoq: '75k' }, 'engineering');
    expect(moq.ok && moq.checkClearedByChange).toBe(true);
  });

  it('unticking the box clears it on purpose: not reported as cleared by a change', () => {
    const r = plan({ checked: false });
    expect(r.ok && [r.checkCleared, r.checkClearedByChange]).toEqual([true, false]);
  });
});
