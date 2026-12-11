import { describe, expect, it } from 'vitest';

import {
  OFFER_LETTER_TEMPLATE_SEED,
  buildOfferLetterModel,
  evaluateOfferReadiness,
  offerTermsUrlProblem,
  offerWarnings,
  parseOfferLetterTemplate,
  parseOfferTermsUrl,
  toolingPaymentText,
  upfrontAmount,
  type OfferFacts,
  type OfferItemFacts,
  type OfferLetterTemplate,
  type OfferSettings,
} from '.';
import { DomainError } from '../errors';

/**
 * FB-55 (N1210-10 to N1210-14): the tooling payment wording follows the terms recorded at Final Review, the
 * up-front box, no empty Attention line, and the terms and conditions link. Synthetic facts only.
 */
const APPROVED = new Date('2026-12-10T15:00:00Z');
const FUNDING = [
  'COMPANY_FUNDED',
  'CUSTOMER_FUNDED',
  'ZERO_CER',
  'AMORTIZED',
  'SHARED',
  'NOT_DISCUSSED',
];
const PAYMENT = ['UPFRONT', 'SPLIT_50_50', 'AMORTIZED_PER_PIECE'];
const SENTENCE: Record<string, string> = {
  UPFRONT: 'Tooling payment terms: 100% of the tooling charge is due with the order.',
  SPLIT_50_50:
    'Tooling payment terms: 50% of the tooling charge is due with the order and 50% at qualification.',
  AMORTIZED_PER_PIECE:
    'Tooling payment terms: the tooling charge is amortized into the piece price.',
};
const PRETIUM = 'Tooling: Pretium funds the tooling; there is no tooling charge to the customer.';
const OLD_SPLIT = 'Tooling payment terms:';

function item(itemNo: number, over: Partial<OfferItemFacts> = {}): OfferItemFacts {
  return {
    id: `00000000-0000-7000-8000-00000000005${itemNo}`,
    itemNo,
    label: `${itemNo * 8} oz bottle`,
    containerSize: null,
    standardDescription: 'Round, 38-400',
    plantLabel: 'Plant A',
    annualVolume: 100_000,
    specs: { material: 'PET' },
    engineeringMoldCharge: null,
    ...over,
  };
}

function facts(over: Partial<OfferFacts> = {}): OfferFacts {
  return {
    quoteNumber: 'CCQ-2026-00055',
    quoteVersion: 1,
    stageKey: 'CUSTOMER_DECISION',
    stageName: 'Customer Decision',
    onHold: false,
    proposalIssuedAt: APPROVED,
    validityUntil: '2027-01-09',
    approvedAt: APPROVED,
    customerName: 'Synthetic Beverage Co',
    kamName: 'Kim Example',
    toolingFundingModel: 'CUSTOMER_FUNDED',
    termLabels: { paymentTerms: 'Net 30', toolingFunding: 'Customer funded' },
    items: [item(1, { engineeringMoldCharge: '30000.00' })],
    summaryVisible: true,
    costing: {
      attachmentId: '00000000-0000-7000-8000-0000000000bb',
      version: 1,
      fileName: 'costing.xlsx',
      uploadedAt: new Date('2026-12-09T12:00:00Z'),
      uploadedByName: 'Pat Pricing',
      status: 'complete',
      reasonText: null,
      fields: [
        { key: 'offer_piece_price', itemNo: 1, unit: 'usd_per_unit', state: 'ok', number: 0.09 },
      ],
    },
    ...over,
  };
}

const settings = (over: Partial<OfferSettings> = {}): OfferSettings => ({
  template: OFFER_LETTER_TEMPLATE_SEED,
  wordingApproved: false,
  blockIfCostingChanged: true,
  ...over,
});
const texts = (f: OfferFacts, s = settings()) =>
  buildOfferLetterModel(f, { attention: 'Alex Buyer', partNumbers: {} }, s).assumptions.items.map(
    (a) => a.text,
  );

describe('FB-55: the tooling payment sentence follows the terms', () => {
  it('every payment option × funding model × amortized: one plain sentence, never the old split', () => {
    for (const funding of FUNDING) {
      for (const payment of PAYMENT) {
        for (const amortized of [false, true]) {
          const t = texts(
            facts({
              toolingFundingModel: funding,
              toolingPayment: payment,
              amortized,
              amortizationMonths: amortized ? 36 : null,
            }),
          );
          const label = `${funding} / ${payment} / ${amortized}`;
          expect(t, label).not.toContain(OLD_SPLIT);
          if (funding === 'COMPANY_FUNDED') {
            expect(t, label).toContain(PRETIUM);
            expect(
              t.some((x) => x.includes('amortized over')),
              label,
            ).toBe(false);
          } else {
            expect(t, label).toContain(SENTENCE[payment]);
            expect(t.includes('The capital is amortized over 36 months.'), label).toBe(amortized);
          }
        }
      }
    }
  });

  it('adds the milestone note; amortized without months says nothing about months', () => {
    const t = texts(
      facts({
        toolingPayment: 'SPLIT_50_50',
        amortized: true,
        amortizationMonths: null,
        milestoneNote: '  second half  at first article  ',
      }),
    );
    expect(t).toContain(SENTENCE.SPLIT_50_50);
    expect(t).toContain('Tooling payment milestones: second half at first article.');
    expect(t.some((x) => x.includes('amortized over'))).toBe(false);
  });

  it('terms not set: the old split prints as before (an old quote)', () => {
    const m = buildOfferLetterModel(facts(), { attention: null, partNumbers: {} }, settings());
    const old = m.assumptions.items.find((a) => a.text === OLD_SPLIT);
    expect(old?.points).toEqual([
      'If < $25,000, 50% with order, 50% upon approval of samples.',
      'If > $25,000, 1/3 with order, 1/3 upon completion of molds, 1/3 upon approval of samples.',
    ]);
    // A template from before FB-55 (no wording map) prints it as written whatever the terms.
    const { toolingPaymentWording: _w, ...before } = OFFER_LETTER_TEMPLATE_SEED;
    expect(texts(facts({ toolingPayment: 'UPFRONT' }), settings({ template: before }))).toContain(
      OLD_SPLIT,
    );
  });

  it('a payment option the template does not know prints nothing and warns', () => {
    const f = facts({ toolingPayment: 'QUARTERLY' });
    const t = texts(f);
    expect(t.some((x) => x.startsWith('Tooling payment'))).toBe(false);
    expect(toolingPaymentText(f, OFFER_LETTER_TEMPLATE_SEED)).toEqual({
      kind: 'unmapped',
      code: 'QUARTERLY',
    });
    const warnings = evaluateOfferReadiness(f, settings()).warnings.map((w) => w.code);
    expect(warnings).toContain('tooling_terms_unmapped');
    // A known option, or none recorded, does not warn.
    for (const toolingPayment of [...PAYMENT, null]) {
      expect(
        offerWarnings(facts({ toolingPayment }), settings(), null).map((w) => w.code),
      ).not.toContain('tooling_terms_unmapped');
    }
    // Still a warning, never a blocker.
    expect(evaluateOfferReadiness(f, settings()).canGenerate).toBe(true);
  });
});

describe('FB-55: mold ownership', () => {
  // The payment sentence does not repeat the ownership: the template's own "Mold ownership: …" line prints
  // the ownership recorded at Final Review, beside the payment sentence (deviation recorded in the close-out).
  it('the ownership line follows terms_mold_ownership next to the payment sentence; none when unset', () => {
    for (const owner of ['Pretium', 'Customer']) {
      const t = texts(
        facts({
          toolingPayment: 'SPLIT_50_50',
          termLabels: {
            paymentTerms: 'Net 30',
            toolingFunding: 'Customer funded',
            moldOwnership: owner,
          },
        }),
      );
      expect(t).toContain(`Mold ownership: ${owner}.`);
      expect(t).toContain(SENTENCE.SPLIT_50_50);
    }
    expect(
      texts(facts({ toolingPayment: 'SPLIT_50_50' })).some((x) => x.startsWith('Mold ownership')),
    ).toBe(false);
  });
});

describe('FB-55: the up-front box', () => {
  const box = (f: OfferFacts, s = settings()) =>
    buildOfferLetterModel(f, { attention: null, partNumbers: {} }, s).upfrontNotice;

  it('customer funded, up front: the whole tooling charge; 50/50: half; amortized: none', () => {
    expect(box(facts({ toolingPayment: 'UPFRONT' }))).toBe(
      'Up-front payment required: $30,000.00 for tooling, due with the order.',
    );
    expect(box(facts({ toolingPayment: 'SPLIT_50_50' }))).toBe(
      'Up-front payment required: $15,000.00 for tooling, due with the order.',
    );
    expect(box(facts({ toolingPayment: 'AMORTIZED_PER_PIECE' }))).toBeNull();
    expect(box(facts({ toolingPayment: null }))).toBeNull();
  });

  it('sums the items, and is left out when Pretium funds, with no charge, or under the minimum', () => {
    const two = facts({
      toolingPayment: 'SPLIT_50_50',
      items: [
        item(1, { engineeringMoldCharge: '10000.01' }),
        item(2, { engineeringMoldCharge: '5000.00' }),
      ],
      costing: {
        ...facts().costing!,
        fields: [1, 2].map((itemNo) => ({
          key: 'offer_piece_price',
          itemNo,
          unit: 'usd_per_unit',
          state: 'ok' as const,
          number: 0.09,
        })),
      },
    });
    expect(box(two)).toBe('Up-front payment required: $7,500.01 for tooling, due with the order.');
    expect(
      box(facts({ toolingPayment: 'UPFRONT', toolingFundingModel: 'COMPANY_FUNDED' })),
    ).toBeNull();
    expect(
      box(facts({ toolingPayment: 'UPFRONT', items: [item(1, { engineeringMoldCharge: null })] })),
    ).toBeNull();
    const high: OfferLetterTemplate = {
      ...OFFER_LETTER_TEMPLATE_SEED,
      upfrontNotice: { ...OFFER_LETTER_TEMPLATE_SEED.upfrontNotice!, minimumUsd: 50_000 },
    };
    expect(box(facts({ toolingPayment: 'UPFRONT' }), settings({ template: high }))).toBeNull();
    expect(
      box(
        facts({ toolingPayment: 'UPFRONT' }),
        settings({ template: { ...high, upfrontNotice: null } }),
      ),
    ).toBeNull();
    expect(
      upfrontAmount(
        { toolingFundingModel: 'CUSTOMER_FUNDED', toolingPayment: 'UPFRONT' },
        OFFER_LETTER_TEMPLATE_SEED,
        ['0.10', null, '0.20'],
      ),
    ).toBe('0.30');
  });

  it('the box sentence must say the amount', () => {
    expect(() =>
      parseOfferLetterTemplate({
        ...OFFER_LETTER_TEMPLATE_SEED,
        upfrontNotice: { text: 'Pay up front.', minimumUsd: 0, shares: { UPFRONT: 100 } },
      }),
    ).toThrow(/upfrontAmount/);
  });
});

describe('FB-55: Attention and the terms link', () => {
  it('a blank Attention prints no Attention line (the model holds none)', () => {
    for (const attention of [null, '', '   ']) {
      expect(
        buildOfferLetterModel(facts(), { attention, partNumbers: {} }, settings()).header.attention,
      ).toBeNull();
    }
  });

  it('the terms sentence carries the link when the setting is set, and not otherwise', () => {
    const link = (s: OfferSettings) =>
      buildOfferLetterModel(
        facts(),
        { attention: null, partNumbers: {} },
        s,
      ).assumptions.items.find((a) => a.text === 'Pretium standard terms & conditions apply.')
        ?.link;
    expect(link(settings())).toBeNull();
    expect(link(settings({ termsUrl: '' }))).toBeNull();
    expect(link(settings({ termsUrl: 'https://example.com/terms' }))).toBe(
      'https://example.com/terms',
    );
  });

  it('a set link with no marked terms sentence (an Admin-edited template) warns; marked or unset, no warning', () => {
    const unmarked: OfferLetterTemplate = {
      ...OFFER_LETTER_TEMPLATE_SEED,
      assumptions: OFFER_LETTER_TEMPLATE_SEED.assumptions.map(({ kind: _kind, ...rest }) => rest),
    };
    const codes = (s: OfferSettings) => offerWarnings(facts(), s, null).map((w) => w.code);
    const url = 'https://example.com/terms';
    expect(codes(settings({ template: unmarked, termsUrl: url }))).toContain('terms_link_unplaced');
    expect(codes(settings({ template: unmarked, termsUrl: '' }))).not.toContain(
      'terms_link_unplaced',
    );
    expect(codes(settings({ termsUrl: url }))).not.toContain('terms_link_unplaced');
  });

  it('offer_terms_url: empty or an https address', () => {
    expect(parseOfferTermsUrl(undefined)).toBeNull();
    expect(parseOfferTermsUrl('')).toBeNull();
    expect(parseOfferTermsUrl(' https://example.com/terms ')).toBe('https://example.com/terms');
    for (const bad of [
      'http://example.com/terms',
      'example.com',
      'javascript:alert(1)',
      'https://u:p@example.com',
    ]) {
      expect(offerTermsUrlProblem(bad), bad).not.toBeNull();
      expect(() => parseOfferTermsUrl(bad)).toThrow(DomainError);
    }
    expect(() => parseOfferTermsUrl(42)).toThrow(DomainError);
  });

  it('the seed parses, marks one tooling-payment and one terms assumption, and refuses two of a kind', () => {
    const seed = parseOfferLetterTemplate(OFFER_LETTER_TEMPLATE_SEED);
    expect(seed.assumptions.filter((a) => a.kind === 'tooling_payment')).toHaveLength(1);
    expect(seed.assumptions.filter((a) => a.kind === 'terms')).toHaveLength(1);
    expect(() =>
      parseOfferLetterTemplate({
        ...OFFER_LETTER_TEMPLATE_SEED,
        assumptions: [
          ...OFFER_LETTER_TEMPLATE_SEED.assumptions,
          { text: 'Another.', points: [], kind: 'terms' },
        ],
      }),
    ).toThrow(/only one is marked terms/);
  });
});
