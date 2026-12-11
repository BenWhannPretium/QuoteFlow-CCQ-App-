import type { AvailableGateAction, ReviewSummary } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import {
  COMMERCIAL_TERMS_BLOCKER_KEY,
  afterDecisionText,
  capitalTermsUnanswered,
  releaseBlockers,
  reviewChecklist,
  signoffBlockerText,
} from './blockers';

type Input = Parameters<typeof releaseBlockers>[0];
type Terms = ReviewSummary['termsAndLegal'];

/** Only what `releaseBlockers` reads; everything is done and nothing is required unless a test says so. */
const terms = (over: {
  requiredChecks?: string[];
  checkedAt?: string | null;
  legalRequired?: boolean;
  legalReviewedOn?: string | null;
  /** FB-37: Legal's reviewer, recorded without the date. */
  legalReviewerName?: string | null;
  exceptionStatus?: 'pending' | 'approved' | 'rejected' | null;
  finalizedAt?: string | null;
  /** FB-25: the customer tooling commitment (answered unless a test says otherwise). */
  toolingCommitment?: boolean | null;
  /** FB-25: the capital terms; every one answered and none required unless a test says otherwise. */
  capital?: Partial<Terms['capital']>;
}): Terms =>
  ({
    requiredChecks: over.requiredChecks ?? [],
    checkedAt: over.checkedAt ?? null,
    legal: {
      required: over.legalRequired ?? false,
      reviewedOn: over.legalReviewedOn ?? null,
      reviewerName: over.legalReviewerName ?? null,
    },
    exception: over.exceptionStatus ? { status: over.exceptionStatus } : null,
    termsToolingCommitment: over.toolingCommitment === undefined ? true : over.toolingCommitment,
    capital: {
      finalizedAt: over.finalizedAt ?? null,
      required: [],
      toolingFundingModel: 'COMPANY_FUNDED',
      moldOwnership: 'PRETIUM',
      amortized: false,
      amortizationMonths: null,
      minSupply: 'None',
      agreementInPlace: false,
      agreementMonths: null,
      ...over.capital,
    },
  }) as Terms;

const action = (
  outcomeKey: string,
  over: Partial<Pick<AvailableGateAction, 'releasesProposal' | 'missing'>> = {},
): AvailableGateAction =>
  ({
    gateKey: 'G4',
    outcomeKey,
    releasesProposal: false,
    missing: [],
    ...over,
  }) as AvailableGateAction;

const review = (over: Partial<Input> = {}): Input => ({
  inFinalReview: true,
  availableActions: [],
  requirement: null,
  termsAndLegal: terms({}),
  ...over,
});

const FINALIZED_KEY = 'g4_terms_finalized_check_required,terms_finalized_at';
const EXCEPTION_KEY = 'g4_terms_exception_check_required,terms_exception_open';

describe('releaseBlockers (UX-010)', () => {
  it('nothing blocks when the release outcome is offered with nothing missing', () => {
    expect(
      releaseBlockers(
        review({
          availableActions: [
            action('approve', { releasesProposal: true }),
            action('hold'),
            action('decline'),
          ],
          // An open check that is not required is a warning only.
          termsAndLegal: terms({ requiredChecks: [], checkedAt: null }),
        }),
      ),
    ).toEqual([]);
  });

  // FB-41 (N1204-07): everything fixed on the Commercial terms tab is one line.
  const tabLine = (left: number, field: string) => ({
    key: COMMERCIAL_TERMS_BLOCKER_KEY,
    message: `Answer the required questions on the Commercial terms tab (${left} left)`,
    fixAt: 'commercial-fields',
    field,
    left,
  });

  it('FB-41 (N1204-07): the Commercial-terms checks of the missing list are one line, to the first field in screen order', () => {
    const blockers = releaseBlockers(
      review({
        availableActions: [
          action('approve', {
            releasesProposal: true,
            missing: [
              { field: FINALIZED_KEY, message: 'server text for the capital terms' },
              { field: EXCEPTION_KEY, message: 'server text for the exception' },
              { field: 'g4_terms_check_required,terms_checked_at', message: 'terms check' },
              {
                field: 'legal_review_required,g4_legal_review_check_required,legal_reviewed_on',
                message: 'legal',
              },
            ],
          }),
          action('hold'),
        ],
      }),
    );
    // Terms check, Legal date, exception, then the capital terms' confirmation (every term answered).
    expect(blockers).toEqual([tabLine(4, 'terms-checked')]);
  });

  it('a missing item that is not one of the Final Review checks points at the full quote, with the server’s message', () => {
    expect(
      releaseBlockers(
        review({
          availableActions: [
            action('approve', {
              releasesProposal: true,
              missing: [{ field: 'some_new_rule', message: 'A rule an Admin added' }],
            }),
          ],
        }),
      ),
    ).toEqual([{ key: 'some_new_rule', message: 'A rule an Admin added', fixAt: 'quote' }]);
  });

  it('lists a requirement once when two rules share its plain words', () => {
    expect(
      releaseBlockers(
        review({
          availableActions: [
            action('approve', {
              releasesProposal: true,
              missing: [
                { field: 'legal_review_required,legal_reviewed_on', message: 'x' },
                {
                  field: 'legal_review_required,g4_legal_review_check_required,legal_reviewed_on',
                  message: 'x',
                },
              ],
            }),
          ],
        }),
      ),
    ).toEqual([tabLine(1, 'terms-legal-review')]);
  });

  it('only the outcome that releases the proposal counts: a hold’s missing fields do not block the release', () => {
    expect(
      releaseBlockers(
        review({
          availableActions: [
            action('approve', { releasesProposal: true }),
            action('hold', { missing: [{ field: 'review_date', message: 'A review date' }] }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  describe('a viewer who is not offered the release (a reader, or an approver below the tier)', () => {
    it('a required check that is still open blocks; one that is done, or not required, does not', () => {
      const open = terms({
        requiredChecks: ['terms_exception', 'terms_finalized'],
        exceptionStatus: 'pending',
        finalizedAt: null,
        // Open but not required: warnings only.
        checkedAt: null,
        legalRequired: true,
        legalReviewedOn: null,
      });
      expect(releaseBlockers(review({ termsAndLegal: open }))).toEqual([
        tabLine(2, 'terms-exception'),
      ]);
      const done = terms({
        requiredChecks: ['terms_checked', 'legal_review', 'terms_exception', 'terms_finalized'],
        checkedAt: '2026-11-01T10:00:00.000Z',
        legalRequired: true,
        legalReviewedOn: '2026-11-02',
        exceptionStatus: 'approved',
        finalizedAt: '2026-11-03T10:00:00.000Z',
      });
      expect(releaseBlockers(review({ termsAndLegal: done }))).toEqual([]);
    });

    it('every required check, each with its own state, counted in the one line', () => {
      const all = ['terms_checked', 'legal_review', 'terms_exception', 'terms_finalized'];
      const blockers = (t: Terms) => releaseBlockers(review({ termsAndLegal: t }));
      expect(
        blockers(terms({ requiredChecks: all, legalRequired: true, exceptionStatus: 'rejected' })),
      ).toEqual([tabLine(4, 'terms-checked')]);
      // No Legal trigger and no exception request: neither is open.
      expect(blockers(terms({ requiredChecks: all }))).toEqual([tabLine(2, 'terms-checked')]);
    });

    it('the approver tier blocks an approver who does not meet it, and names the tier', () => {
      const blockers = releaseBlockers(
        review({
          // The server leaves the release out for this approver; the other outcomes stay.
          availableActions: [action('hold'), action('return'), action('decline')],
          requirement: { tierKey: 't2', tierLabel: 'Tier 2', satisfied: false },
        }),
      );
      expect(blockers).toEqual([
        {
          key: 'approver_tier',
          message: 'An approver in the “Tier 2” tier has to approve this quote',
          fixAt: 'none',
        },
      ]);
      expect(
        releaseBlockers(
          review({
            availableActions: [action('approve', { releasesProposal: true })],
            requirement: { tierKey: 't2', tierLabel: 'Tier 2', satisfied: true },
          }),
        ),
      ).toEqual([]);
    });

    it('FB-41: the tier keeps its own line beside the Commercial-terms line', () => {
      const t = terms({ requiredChecks: ['tooling_commitment_answered'], toolingCommitment: null });
      expect(
        releaseBlockers(
          review({
            termsAndLegal: t,
            availableActions: [action('hold')],
            requirement: { tierKey: 't2', tierLabel: 'Tier 2', satisfied: false },
          }),
        ).map((b) => b.key),
      ).toEqual(['approver_tier', COMMERCIAL_TERMS_BLOCKER_KEY]);
    });
  });

  describe('FB-25 (N17-26, N17-27): the tooling commitment and each required capital term', () => {
    const TOOLING_KEY = 'g4_tooling_commitment_check_required,terms_tooling_commitment';

    it('the tooling commitment from the missing list goes to its field on the Commercial terms tab', () => {
      const blockers = releaseBlockers(
        review({
          availableActions: [
            action('approve', {
              releasesProposal: true,
              missing: [{ field: TOOLING_KEY, message: 'x' }],
            }),
          ],
        }),
      );
      expect(blockers).toEqual([tabLine(1, 'terms-tooling-commitment')]);
    });

    it('a reader sees it as a required check while unanswered', () => {
      const t = terms({ requiredChecks: ['tooling_commitment_answered'], toolingCommitment: null });
      expect(releaseBlockers(review({ termsAndLegal: t }))).toEqual([
        tabLine(1, 'terms-tooling-commitment'),
      ]);
      const answered = terms({
        requiredChecks: ['tooling_commitment_answered'],
        toolingCommitment: false,
      });
      expect(releaseBlockers(review({ termsAndLegal: answered }))).toEqual([]);
    });

    it('FB-41 (N1204-07): each unanswered required capital term counts, and the line goes to the first on screen', () => {
      const t = terms({
        requiredChecks: ['terms_finalized', 'tooling_commitment_answered'],
        toolingCommitment: null,
        capital: {
          required: ['funding_model', 'mold_ownership', 'amortization', 'min_supply', 'agreement'],
          toolingFundingModel: 'NOT_DISCUSSED',
          moldOwnership: null,
          amortized: true,
          amortizationMonths: null,
        },
      });
      // The tooling commitment, the funding model, mold ownership and the amortization months.
      const blockers = releaseBlockers(review({ termsAndLegal: t }), ['NOT_DISCUSSED']);
      expect(blockers).toEqual([tabLine(4, 'terms-tooling-commitment')]);
      // The same from the release outcome's missing list (the approver's view).
      expect(
        releaseBlockers(
          review({
            termsAndLegal: t,
            availableActions: [
              action('approve', {
                releasesProposal: true,
                missing: [
                  { field: FINALIZED_KEY, message: 'x' },
                  { field: TOOLING_KEY, message: 'x' },
                ],
              }),
            ],
          }),
          ['NOT_DISCUSSED'],
        ),
      ).toEqual(blockers);
      // The commitment answered: the funding model (under MOQ & tooling funding) comes first.
      expect(
        releaseBlockers(review({ termsAndLegal: { ...t, termsToolingCommitment: false } }), [
          'NOT_DISCUSSED',
        ]),
      ).toEqual([tabLine(3, 'terms-funding-model')]);
      // Funding answered: mold ownership, on the capital terms.
      expect(
        releaseBlockers(
          review({
            termsAndLegal: {
              ...t,
              termsToolingCommitment: false,
              capital: { ...t.capital, toolingFundingModel: 'COMPANY_FUNDED' },
            },
          }),
          ['NOT_DISCUSSED'],
        ),
      ).toEqual([tabLine(2, 'capital-term-mold_ownership')]);
      // Every term answered: the confirmation itself is what is left.
      const answered = terms({ requiredChecks: ['terms_finalized'] });
      expect(releaseBlockers(review({ termsAndLegal: answered }))).toEqual([
        tabLine(1, 'capital-term-confirm'),
      ]);
      // A term not in capital_terms_required is never listed.
      expect(
        capitalTermsUnanswered({ capital: { ...t.capital, required: ['min_supply'] } }),
      ).toEqual([]);
      // Once confirmed (and the commitment answered), nothing more is listed.
      expect(
        releaseBlockers(
          review({
            termsAndLegal: {
              ...t,
              termsToolingCommitment: true,
              capital: { ...t.capital, finalizedAt: '2026-11-03T10:00:00Z' },
            },
          }),
        ),
      ).toEqual([]);
    });
  });

  describe('FB-37 (N1203-04): each line once', () => {
    it('no line is listed twice, and the other blockers keep their own lines', () => {
      const blockers = releaseBlockers(
        review({
          availableActions: [
            action('approve', {
              releasesProposal: true,
              missing: [
                { field: 'some_new_rule', message: 'A rule an Admin added' },
                { field: FINALIZED_KEY, message: 'x' },
                { field: 'another_rule', message: 'A rule an Admin added' },
              ],
            }),
          ],
          termsAndLegal: terms({ requiredChecks: ['terms_finalized'] }),
        }),
      );
      expect(blockers.map((b) => b.message)).toEqual([
        'A rule an Admin added',
        'Answer the required questions on the Commercial terms tab (1 left)',
      ]);
    });

    it('the Legal review counts as one question, wherever the reviewer stands', () => {
      const open = (reviewerName: string | null) =>
        releaseBlockers(
          review({
            termsAndLegal: terms({
              requiredChecks: ['legal_review'],
              legalRequired: true,
              legalReviewerName: reviewerName,
            }),
          }),
        );
      expect(open(null)).toEqual([tabLine(1, 'terms-legal-review')]);
      expect(open('J. Legal')).toEqual([tabLine(1, 'terms-legal-review')]);
    });
  });

  it('a quote that is no longer waiting in Final Review has nothing to release, so nothing blocks', () => {
    expect(
      releaseBlockers(
        review({
          inFinalReview: false,
          requirement: { tierKey: 't2', tierLabel: 'Tier 2', satisfied: false },
          termsAndLegal: terms({ requiredChecks: ['terms_finalized'], finalizedAt: null }),
        }),
      ),
    ).toEqual([]);
  });
});

describe('FB-31 (N19-08): an extra Final Review sign-off still missing blocks the release', () => {
  const signoff = (signedAt: string | null) =>
    ({
      ruleKey: 'amortized_finance_review',
      ruleLabel: 'Customer funded (amortized): finance review',
      signoffKey: 'finance_review',
      signoffLabel: 'Finance review (Leadership)',
      signedByName: null,
      signedAt,
      note: null,
      canSign: false,
      signerRoles: ['Leadership'],
      ready: true,
    }) as Terms['additionalApprovals'][number];

  // FB-52 (N1210-03) changed the words (who signs) and where the line goes (the sign-off block).
  it('is listed, naming who signs, until it is given, for the approver and for a reader', () => {
    const t = { ...terms({}), additionalApprovals: [signoff(null)] };
    const expected = [
      {
        key: 'signoff:amortized_finance_review:finance_review',
        message:
          'Final Review also needs: Finance review (Leadership). Waiting for Leadership to sign off.',
        fixAt: 'signoff',
      },
    ];
    expect(releaseBlockers(review({ termsAndLegal: t }))).toEqual(expected);
    expect(
      releaseBlockers(
        review({
          termsAndLegal: t,
          availableActions: [action('approve', { releasesProposal: true })],
        }),
      ),
    ).toEqual(expected);
    const given = { ...t, additionalApprovals: [signoff('2026-11-20T10:00:00.000Z')] };
    expect(releaseBlockers(review({ termsAndLegal: given }))).toEqual([]);
  });
});

describe('FB-52 (N1210-03): the sign-off line names who signs and whether the reader can', () => {
  const base = { signoffLabel: 'Finance review (Leadership)', signerRoles: ['Leadership'] };
  it('tells a reader who can sign that they can', () => {
    expect(signoffBlockerText({ ...base, canSign: true, ready: true })).toBe(
      'Final Review also needs: Finance review (Leadership). You can sign it off below.',
    );
  });
  it('tells a reader who cannot sign who is waited for', () => {
    expect(signoffBlockerText({ ...base, canSign: false, ready: true })).toBe(
      'Final Review also needs: Finance review (Leadership). Waiting for Leadership to sign off.',
    );
    expect(
      signoffBlockerText({
        ...base,
        signerRoles: ['Sales leader', 'Leadership'],
        canSign: false,
        ready: true,
      }),
    ).toContain('Waiting for Sales leader or Leadership to sign off.');
  });
  it('says a later sign-off waits for the one before it', () => {
    expect(signoffBlockerText({ ...base, canSign: false, ready: false })).toBe(
      'Final Review also needs: Finance review (Leadership). Leadership signs off after the sign-off before it.',
    );
  });
});

describe('FB-52 (N1210-04): the Final Review checklist', () => {
  const signoff = (signedAt: string | null) =>
    ({
      ruleKey: 'amortized_finance_review',
      ruleLabel: 'Customer funded (amortized): finance review',
      signoffKey: 'finance_review',
      signoffLabel: 'Finance review (Leadership)',
      signedByName: null,
      signedAt,
      note: null,
      canSign: false,
      signerRoles: ['Leadership'],
      ready: true,
    }) as Terms['additionalApprovals'][number];
  const state = (r: ReturnType<typeof reviewChecklist>) =>
    Object.fromEntries(r.map((st) => [st.key, st.next ? 'next' : st.done ? 'done' : 'open']));
  const required = ['terms_finalized', 'tooling_commitment_answered'];

  for (const entered of [true, false]) {
    for (const confirmed of [true, false]) {
      for (const signed of [true, false]) {
        it(`entered ${entered}, confirmed ${confirmed}, signed ${signed}`, () => {
          const t = {
            ...terms({
              requiredChecks: required,
              finalizedAt: confirmed ? '2026-12-10T15:00:00.000Z' : null,
              toolingCommitment: entered ? true : null,
              capital: { required: ['mold_ownership'], moldOwnership: entered ? 'PRETIUM' : null },
            }),
            additionalApprovals: [signoff(signed ? '2026-12-10T16:00:00.000Z' : null)],
          };
          const steps = reviewChecklist(review({ termsAndLegal: t }));
          expect(steps.map((st) => st.key)).toEqual(['entered', 'confirmed', 'signoffs', 'decide']);
          const done = { entered, confirmed, signoffs: signed };
          const first =
            (['entered', 'confirmed', 'signoffs'] as const).find((k) => !done[k]) ?? 'decide';
          const expected = Object.fromEntries(
            (['entered', 'confirmed', 'signoffs', 'decide'] as const).map((k) => [
              k,
              k === first
                ? 'next'
                : k !== 'decide' && done[k]
                  ? 'done'
                  : 'open',
            ]),
          );
          expect(state(steps)).toEqual(expected);
          if (!entered) {
            expect(steps[0]!.field).toBe('terms-tooling-commitment');
          }
        });
      }
    }
  }

  it('counts no sign-offs as done ("None needed") and a confirmation not required as done', () => {
    const steps = reviewChecklist(review({ termsAndLegal: terms({}) }));
    expect(state(steps)).toEqual({
      entered: 'done',
      confirmed: 'done',
      signoffs: 'done',
      decide: 'next',
    });
    expect(steps[2]!.detail).toBe('None needed');
  });

  it('is empty once the quote has left Final Review', () => {
    expect(reviewChecklist(review({ inFinalReview: false }))).toEqual([]);
  });
});

describe('FB-52 (N1210-04): the line after recording the decision', () => {
  it('names the outcome, the new stage, the offer letter and the next step', () => {
    expect(
      afterDecisionText({
        outcomeLabel: 'Advance',
        stageLabel: 'Customer Decision',
        nextStep: 'Waiting on: the KAM. Next: record customer decision.',
        offerLetterReady: true,
      }),
    ).toBe(
      'Decision recorded: Advance. The quote is now in Customer Decision. The offer letter can now be generated. Waiting on: the KAM. Next: record customer decision.',
    );
  });
  it('leaves out what does not apply', () => {
    expect(
      afterDecisionText({
        outcomeLabel: 'Send back',
        stageLabel: 'Quoting',
        nextStep: null,
        offerLetterReady: false,
      }),
    ).toBe('Decision recorded: Send back. The quote is now in Quoting.');
  });
});
