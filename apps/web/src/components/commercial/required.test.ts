import { CAPITAL_TERMS_REQUIRED_SEED, G4_REQUIRED_CHECKS_SEED } from '@ccq/domain';
import { describe, expect, it } from 'vitest';

import { termsRequired } from './required';

describe('termsRequired (FB-37, N1203-02): the Commercial terms tab marks what Final Review needs', () => {
  it('the seed: the tooling commitment and the capital terms; the Legal review is a warning', () => {
    const r = termsRequired({
      requiredChecks: G4_REQUIRED_CHECKS_SEED,
      legalRequired: true,
      capitalRequired: CAPITAL_TERMS_REQUIRED_SEED,
    });
    expect(r).toEqual({
      toolingCommitment: true,
      termsChecked: false,
      legalReview: false,
      capitalTerms: true,
      fundingModel: CAPITAL_TERMS_REQUIRED_SEED.includes('funding_model'),
      any: true,
    });
  });

  it('the Legal review is marked only when it is required and a trigger applies', () => {
    const checks = ['legal_review'];
    expect(
      termsRequired({ requiredChecks: checks, legalRequired: true, capitalRequired: [] }),
    ).toMatchObject({ legalReview: true, any: true });
    expect(
      termsRequired({ requiredChecks: checks, legalRequired: false, capitalRequired: [] }),
    ).toMatchObject({ legalReview: false, any: false });
  });

  it('the terms check, when an Admin requires it', () => {
    expect(
      termsRequired({
        requiredChecks: ['terms_checked'],
        legalRequired: false,
        capitalRequired: [],
      }).termsChecked,
    ).toBe(true);
  });

  it('the capital terms only while the confirmation is required, and the funding model only if listed', () => {
    expect(
      termsRequired({
        requiredChecks: [],
        legalRequired: false,
        capitalRequired: ['funding_model', 'mold_ownership'],
      }),
    ).toMatchObject({ capitalTerms: false, fundingModel: false });
    expect(
      termsRequired({
        requiredChecks: ['terms_finalized'],
        legalRequired: false,
        capitalRequired: ['mold_ownership'],
      }),
    ).toMatchObject({ capitalTerms: true, fundingModel: false });
  });

  it('nothing required: no marker and no key', () => {
    expect(termsRequired({ requiredChecks: [], legalRequired: true, capitalRequired: [] })).toEqual(
      {
        toolingCommitment: false,
        termsChecked: false,
        legalReview: false,
        capitalTerms: false,
        fundingModel: false,
        any: false,
      },
    );
  });
});
