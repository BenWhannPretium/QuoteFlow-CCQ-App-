import { describe, expect, it } from 'vitest';

import { withDerivedFields, derivedDecisionFields } from './derived';
import { g4CheckWarnings } from './g4-checks';
import {
  CAPITAL_TERM_LABELS,
  LEGAL_REVIEW_STAGE_SEED,
  LEGAL_REVIEW_TRIGGERS_SEED,
  capitalTermsMissing,
  legalReviewOpenAtHandoff,
  parseLegalReviewStage,
  type LegalReviewStage,
  type TermsValues,
} from './terms';
import { DomainError } from '../errors';
import { ROI_REQUIRED_WHEN_SEED } from '../quoting-steps';
import { NOW, makeActor, makeQuote, validCase } from '../test-utils';
import { evaluateTransition } from '../workflow/evaluate';
import { hybridConfig } from '../workflow/seeds';

// FB-52 (N1210-01, N1210-02; Dec 10 Final Review walkthrough): the Legal review moves to Commit & Hand Off
// behind `legal_review_stage`, and "agreement in place" becomes the proposed agreement.

const settings = (stage: LegalReviewStage | undefined, checks: string[] = []) => ({
  legalReviewTriggers: LEGAL_REVIEW_TRIGGERS_SEED,
  passThrough: { maxAnnualRevenueUsd: 0 },
  g4RequiredChecks: checks as never,
  roiRequiredWhen: ROI_REQUIRED_WHEN_SEED,
  ...(stage ? { legalReviewStage: stage } : {}),
});

describe('legal_review_stage (the setting)', () => {
  it('is seeded COMMIT_HANDOFF; unset reads FINAL_REVIEW (the rule before FB-52); anything else is invalid', () => {
    expect(LEGAL_REVIEW_STAGE_SEED).toBe('COMMIT_HANDOFF');
    expect(parseLegalReviewStage(undefined)).toBe('FINAL_REVIEW');
    expect(parseLegalReviewStage(null)).toBe('FINAL_REVIEW');
    expect(parseLegalReviewStage('FINAL_REVIEW')).toBe('FINAL_REVIEW');
    expect(parseLegalReviewStage('COMMIT_HANDOFF')).toBe('COMMIT_HANDOFF');
    expect(() => parseLegalReviewStage('G6')).toThrow(DomainError);
  });
});

describe('the derived fields, both ways', () => {
  const triggered = { customer_status: 'not_yet_established' };

  it('FINAL_REVIEW (and omitted) derives exactly what it did before FB-52', () => {
    for (const stage of [undefined, 'FINAL_REVIEW'] as const) {
      const d = derivedDecisionFields(triggered, settings(stage, ['legal_review']));
      expect(d.legal_review_required).toBe(true);
      expect(d.g4_legal_review_check_required).toBe(true);
      expect(d.handoff_legal_review_required).toBe(false);
    }
  });

  it('COMMIT_HANDOFF ignores legal_review in g4_required_checks and asks for it at hand-off', () => {
    const d = derivedDecisionFields(triggered, settings('COMMIT_HANDOFF', ['legal_review']));
    expect(d.legal_review_required).toBe(true);
    expect(d.g4_legal_review_check_required).toBe(false);
    expect(d.handoff_legal_review_required).toBe(true);
    // No trigger, nothing to record at hand-off either.
    const none = derivedDecisionFields(
      { customer_status: 'existing' },
      settings('COMMIT_HANDOFF', ['legal_review']),
    );
    expect(none.handoff_legal_review_required).toBe(false);
  });
});

describe('Final Review: the Legal warning and the G4 required check', () => {
  const input = {
    checks: [] as never[],
    termsCheckedAt: NOW,
    legalReviewRequired: true,
    legalReviewedOn: null,
  };
  it('FINAL_REVIEW warns as before', () => {
    expect(g4CheckWarnings(input).map((w) => w.code)).toEqual(['LEGAL_REVIEW_NOT_RECORDED']);
    expect(
      g4CheckWarnings({ ...input, legalReviewStage: 'FINAL_REVIEW' }).map((w) => w.code),
    ).toEqual(['LEGAL_REVIEW_NOT_RECORDED']);
  });
  it('COMMIT_HANDOFF does not warn at Final Review', () => {
    expect(g4CheckWarnings({ ...input, legalReviewStage: 'COMMIT_HANDOFF' })).toEqual([]);
  });

  const decideG4 = (stage: LegalReviewStage) => {
    const c = validCase(hybridConfig, 'G4', 'approve');
    return evaluateTransition(
      hybridConfig,
      withDerivedFields(
        makeQuote('FINAL_REVIEW', {
          fields: {
            terms_finalized_at: NOW,
            terms_tooling_commitment: false,
            customer_status: 'not_yet_established',
          },
        }),
        settings(stage, ['legal_review', 'terms_finalized', 'tooling_commitment_answered']),
      ),
      makeActor('Approver'),
      c.request,
      NOW,
    );
  };
  it('FINAL_REVIEW with legal_review required blocks G4 Advance until the review is recorded', () => {
    const r = decideG4('FINAL_REVIEW');
    expect(!r.ok && r.errors.map((e) => e.field)).toEqual([
      'legal_review_required,g4_legal_review_check_required,legal_reviewed_on',
    ]);
  });
  it('COMMIT_HANDOFF never blocks G4 on the Legal review, whatever g4_required_checks says', () => {
    expect(decideG4('COMMIT_HANDOFF').ok).toBe(true);
  });
});

describe('Commit & Hand Off: G6 Advance (close Won)', () => {
  const handoff = { handoff_record: { cer_status: 'not_required', completed_at: NOW } };
  const decideG6 = (stage: LegalReviewStage, fields: Record<string, unknown>) => {
    const c = validCase(hybridConfig, 'G6', 'advance');
    return evaluateTransition(
      hybridConfig,
      withDerivedFields(
        makeQuote('COMMIT_HANDOFF', { fields: { ...c.fields, ...handoff, ...fields } }),
        settings(stage),
      ),
      makeActor('SalesLeader'),
      c.request,
      NOW,
    );
  };

  it('COMMIT_HANDOFF: refused without the Legal review when a trigger applies, accepted with it', () => {
    const r = decideG6('COMMIT_HANDOFF', { customer_status: 'not_yet_established' });
    expect(!r.ok && r.errors.map((e) => e.field)).toEqual([
      'handoff_legal_review_required,legal_reviewed_on',
    ]);
    expect(
      decideG6('COMMIT_HANDOFF', {
        customer_status: 'not_yet_established',
        legal_reviewed_on: '2026-12-10',
      }).ok,
    ).toBe(true);
  });

  it('COMMIT_HANDOFF: unchanged when no trigger applies', () => {
    expect(decideG6('COMMIT_HANDOFF', { customer_status: 'existing' }).ok).toBe(true);
  });

  it('a quote already past Final Review is asked at hand-off from its final terms (the tooling commitment)', () => {
    // Final Review ran under FINAL_REVIEW and did not record it; the commitment was answered later.
    const r = decideG6('COMMIT_HANDOFF', {
      customer_status: 'existing',
      terms_tooling_commitment: true,
    });
    expect(!r.ok && r.errors.map((e) => e.field)).toEqual([
      'handoff_legal_review_required,legal_reviewed_on',
    ]);
  });

  it('FINAL_REVIEW: G6 is exactly as before (no Legal requirement)', () => {
    expect(decideG6('FINAL_REVIEW', { customer_status: 'not_yet_established' }).ok).toBe(true);
  });
});

describe('the Legal fields reopen at hand-off only', () => {
  it('only with COMMIT_HANDOFF, in Commit & Hand Off, on an open quote that needs (or has) a review', () => {
    const at = (
      stage: LegalReviewStage,
      stageKey: string,
      closed = false,
      required = true,
      recorded = false,
    ) => legalReviewOpenAtHandoff({ stage, stageKey, closed, required, recorded });
    // No trigger and nothing recorded: nothing to record.
    expect(at('COMMIT_HANDOFF', 'COMMIT_HANDOFF', false, false, false)).toBe(false);
    // No trigger now, but a review on file: it can still be corrected.
    expect(at('COMMIT_HANDOFF', 'COMMIT_HANDOFF', false, false, true)).toBe(true);
    expect(at('COMMIT_HANDOFF', 'COMMIT_HANDOFF')).toBe(true);
    expect(at('COMMIT_HANDOFF', 'COMMIT_HANDOFF', true)).toBe(false);
    expect(at('COMMIT_HANDOFF', 'CUSTOMER_DECISION')).toBe(false);
    expect(at('COMMIT_HANDOFF', 'AWARDED')).toBe(false);
    expect(at('FINAL_REVIEW', 'COMMIT_HANDOFF')).toBe(false);
  });
});

describe('N1210-01: the proposed agreement', () => {
  it('says "proposed" when the answer is missing (the stored column is unchanged)', () => {
    expect(CAPITAL_TERM_LABELS.agreement).toBe('whether an agreement will be proposed');
    const v = { termsAgreementInPlace: null } as unknown as TermsValues;
    const errors = capitalTermsMissing(v, ['agreement']);
    expect(errors.map((e) => [e.field, e.message])).toEqual([
      [
        'termsAgreementInPlace',
        'Confirming the capital terms needs whether an agreement will be proposed',
      ],
    ]);
  });
});
