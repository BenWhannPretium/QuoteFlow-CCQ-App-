import { describe, expect, it } from 'vitest';

import {
  ERF_COSTING_TEMPLATE_SEED,
  FINAL_REVIEW_PRICE_CHECK_ENABLED_SEED,
  MODEL_SUMMARY_TEMPLATES_SEED,
  PRICE_CHECK_FIELD_KEYS,
  activeMapsSource,
  extractModelSummary,
  parseFinalReviewPriceCheckEnabled,
  parseModelSummaryTemplates,
  priceCheck,
  type CellReading,
  type ModelSummaryTemplate,
  type WorkbookSnapshot,
} from './index';
import { parseSettingValue } from '../config-admin';
import {
  FINAL_REVIEW_WARNING_CODES,
  parseFinalReviewHiddenWarnings,
  priceBelowFloorMessage,
  reviewWarnings,
  type ReviewWarningInput,
} from '../final-review';
import { offerItemPrices, offerPiecePrices, type OfferCostingField } from '../offer-letter';
import { isCommercialKey } from '../policy/sensitivity';

/**
 * FB-54 Part A (N1210-05): Pricing's floor and target, read from the costing workbook, beside the price the
 * offer letter will print; `PRICE_BELOW_FLOOR` warns at Final Review. Synthetic figures only.
 */

const n = (value: number): CellReading => ({ kind: 'number', value, formula: false });
const t = (value: string): CellReading => ({ kind: 'text', value, formula: false });

const field = (
  key: string,
  number: number | null,
  extra: Partial<OfferCostingField> = {},
): OfferCostingField => ({
  key,
  itemNo: null,
  unit: 'usd_per_1000',
  state: number === null ? 'blank' : 'ok',
  number,
  variantCol: null,
  variantLabel: null,
  ...extra,
});

/** One variant column's offer price, floor and target. */
const variant = (col: string, price: number | null, floor?: number | null, target?: number) => [
  field('offer_piece_price', price, { variantCol: col, variantLabel: `Size ${col}` }),
  ...(floor === undefined
    ? []
    : [field('floor_price', floor, { variantCol: col, variantLabel: `Size ${col}` })]),
  ...(target === undefined
    ? []
    : [
        field('recommended_target_price', target, { variantCol: col, variantLabel: `Size ${col}` }),
      ]),
];

const one = [{ itemNo: 1 }];

/** The seeded costing map plus the two price-check rows, as an Admin would add them once Pricing names them. */
function mapWithPriceRows(rows: { floor?: number; target?: number }): ModelSummaryTemplate {
  const seed = ERF_COSTING_TEMPLATE_SEED;
  return {
    ...seed,
    variants: {
      ...seed.variants!,
      fields: [
        ...seed.variants!.fields,
        ...(rows.floor
          ? [
              {
                key: 'floor_price',
                label: 'Floor',
                unit: 'usd_per_1000' as const,
                type: 'number' as const,
                row: rows.floor,
                headline: false,
                proposed: true,
              },
            ]
          : []),
        ...(rows.target
          ? [
              {
                key: 'recommended_target_price',
                label: 'Target',
                unit: 'usd_per_1000' as const,
                type: 'number' as const,
                row: rows.target,
                headline: false,
                proposed: true,
              },
            ]
          : []),
      ],
    },
  };
}

function snap(sheets: Record<string, Record<string, CellReading>>): WorkbookSnapshot {
  return {
    sheetNames: Object.keys(sheets),
    definedNames: [],
    cells: new Map(Object.entries(sheets).map(([s, c]) => [s, new Map(Object.entries(c))])),
  };
}

describe('FB-54 · the switch', () => {
  it('is seeded off and parses true / false only', () => {
    expect(FINAL_REVIEW_PRICE_CHECK_ENABLED_SEED).toBe(false);
    expect(parseFinalReviewPriceCheckEnabled(undefined)).toBe(false);
    expect(parseFinalReviewPriceCheckEnabled(null)).toBe(false);
    expect(parseFinalReviewPriceCheckEnabled(true)).toBe(true);
    expect(() => parseFinalReviewPriceCheckEnabled('yes')).toThrow(/true or false/);
    expect(parseSettingValue('final_review_price_check_enabled', true)).toBe(true);
    expect(() => parseSettingValue('final_review_price_check_enabled', null)).toThrow();
  });

  it('off: no check, whatever the workbook says (and so no warning)', () => {
    const fields = variant('B', 70, 80, 90);
    expect(priceCheck({ enabled: false, items: one, fields, choices: [] })).toBeNull();
  });
});

describe('FB-54 · the costing map', () => {
  it('the seeded map names no floor or target cell (unmapped until Pricing names them)', () => {
    const keys = [
      ...ERF_COSTING_TEMPLATE_SEED.fields.map((f) => f.key),
      ...(ERF_COSTING_TEMPLATE_SEED.variants?.fields ?? []).map((f) => f.key),
    ];
    for (const k of PRICE_CHECK_FIELD_KEYS) expect(keys).not.toContain(k);
    // FB-14's `target_price` (row 16, the offer letter's price) is unchanged.
    expect(ERF_COSTING_TEMPLATE_SEED.fields.find((f) => f.key === 'target_price')?.ref).toBe('B16');
  });

  it("the seeded maps' fingerprint is unchanged, so no costing summary is offered a new read", () => {
    // The fingerprint FB-40 stores with each read (`maps_key`): FB-54 adds nothing to the seeded maps.
    const source = activeMapsSource(MODEL_SUMMARY_TEMPLATES_SEED, 'cost_model')!;
    expect(source).not.toMatch(/floor_price|recommended_target_price/);
  });

  it('accepts the two rows as prices on a costing map, and refuses any other unit or kind', () => {
    expect(() =>
      parseModelSummaryTemplates([mapWithPriceRows({ floor: 30, target: 31 })]),
    ).not.toThrow();
    const bad = mapWithPriceRows({ floor: 30 });
    bad.variants!.fields.at(-1)!.unit = 'usd';
    expect(() => parseModelSummaryTemplates([bad])).toThrow(/floor_price/);
    const own: ModelSummaryTemplate = {
      ...ERF_COSTING_TEMPLATE_SEED,
      kind: 'roi_model',
      variants: undefined,
      fields: [
        {
          key: 'recommended_target_price',
          label: 'Target',
          unit: 'usd_per_unit',
          type: 'number',
          sheet: 'Summary',
          ref: 'B31',
          headline: false,
          proposed: true,
        },
      ],
    };
    expect(() => parseModelSummaryTemplates([own])).toThrow(/costing map/);
  });

  it('reads the floor and target from each variant column once mapped', () => {
    const cells: Record<string, CellReading> = {
      A13: t('Total'),
      A15: t('Revenue'),
      A18: t('CM%'),
      B4: t('Size one'),
      B16: n(82.5),
      B30: n(80),
      B31: n(90),
      C4: t('Size two'),
      C16: n(70),
      C30: n(75),
    };
    const out = extractModelSummary(
      snap({ Summary: cells, 'ECE SUMMARY': { C2: t('ECE SUMMARY') } }),
      [mapWithPriceRows({ floor: 30, target: 31 })],
      'cost_model',
    );
    const pick = (key: string, col: string) =>
      out.fields.find((f) => f.key === key && f.variantCol === col);
    expect(pick('floor_price', 'B')?.number).toBe(80);
    expect(pick('recommended_target_price', 'B')?.number).toBe(90);
    expect(pick('floor_price', 'C')?.number).toBe(75);
    expect(pick('recommended_target_price', 'C')?.state).toBe('blank');
  });
});

describe('FB-54 · priceCheck', () => {
  const check = (
    fields: OfferCostingField[],
    items = one,
    choices: { itemNo: number; col: string }[] = [],
  ) => priceCheck({ enabled: true, items, fields, choices });

  it('below the floor warns; at or above it does not', () => {
    expect(check(variant('B', 79.99, 80))!.items[0]!.belowFloor).toBe(true);
    expect(check(variant('B', 80, 80))!.items[0]!.belowFloor).toBe(false);
    expect(check(variant('B', 95, 80))!.items[0]!.belowFloor).toBe(false);
    expect(check(variant('B', 79.99, 80))!.belowFloorItemNos).toEqual([1]);
  });

  it('compares per 1,000 whatever unit each cell is in', () => {
    const fields = [
      field('offer_piece_price', 0.0795, { unit: 'usd_per_unit', variantCol: 'B' }),
      field('floor_price', 80, { variantCol: 'B' }),
    ];
    const c = check(fields)!;
    expect(c.items[0]).toMatchObject({ offerPricePer1000: '79.5000', belowFloor: true });
    expect(c.items[0]!.floor).toEqual({ state: 'ok', per1000: '80.0000' });
  });

  it('no floor in the workbook: nothing to show (a target alone is not enough)', () => {
    expect(check(variant('B', 70))).toBeNull();
    expect(check(variant('B', 70, null, 90))).toBeNull();
    expect(check(variant('B', 70, undefined, 90))).toBeNull();
  });

  it('a target the workbook leaves out is "absent"; an Excel error in the floor is shown, not compared', () => {
    const c = check(variant('B', 70, 80))!;
    expect(c.items[0]!.target).toEqual({ state: 'absent' });
    const err = check([
      field('offer_piece_price', 70, { variantCol: 'B' }),
      field('floor_price', null, { variantCol: 'B', state: 'error' }),
    ])!;
    expect(err.items[0]).toMatchObject({
      floor: { state: 'invalid', why: 'an Excel error' },
      belowFloor: false,
    });
  });

  it('several items: each is checked against its own costing column', () => {
    const fields = [
      ...variant('B', 70, 80, 90),
      ...variant('C', 100, 80, 90),
      ...variant('D', 60, 50),
    ];
    const c = check(
      fields,
      [{ itemNo: 1 }, { itemNo: 2 }, { itemNo: 3 }],
      [
        { itemNo: 1, col: 'C' },
        { itemNo: 2, col: 'B' },
        { itemNo: 3, col: 'D' },
      ],
    )!;
    expect(c.items.map((i) => [i.itemNo, i.col, i.belowFloor])).toEqual([
      [1, 'C', false],
      [2, 'B', true],
      [3, 'D', false],
    ]);
    expect(c.belowFloorItemNos).toEqual([2]);
  });

  it('an item with no costing column chosen yet compares nothing', () => {
    const fields = [...variant('B', 70, 80), ...variant('C', 100, 80)];
    const c = check(fields, [{ itemNo: 1 }, { itemNo: 2 }], [{ itemNo: 1, col: 'C' }])!;
    expect(c.items[1]).toMatchObject({
      col: null,
      columnMissing: true,
      offerPricePer1000: null,
      floor: { state: 'absent' },
      belowFloor: false,
    });
  });

  it('a map without variant columns: the per-item fields, as the offer letter reads them', () => {
    const fields = [
      field('offer_piece_price', 70, { itemNo: 1 }),
      field('floor_price', 80, { itemNo: 1 }),
      field('offer_piece_price', 90, { itemNo: 2 }),
      field('floor_price', 80, { itemNo: 2 }),
    ];
    const c = check(fields, [{ itemNo: 1 }, { itemNo: 2 }])!;
    expect(c.belowFloorItemNos).toEqual([1]);
  });

  it('a map with variant columns but a per-item floor and target: the per-item cells are read', () => {
    const fields = [
      ...variant('B', 70),
      ...variant('C', 100),
      field('floor_price', 80, { itemNo: 1 }),
      field('recommended_target_price', 90, { itemNo: 1 }),
      field('floor_price', 80, { itemNo: 2 }),
    ];
    const c = check(
      fields,
      [{ itemNo: 1 }, { itemNo: 2 }],
      [
        { itemNo: 1, col: 'B' },
        { itemNo: 2, col: 'C' },
      ],
    )!;
    expect(c.items.map((i) => [i.itemNo, i.col, i.floor.state, i.belowFloor])).toEqual([
      [1, 'B', 'ok', true],
      [2, 'C', 'ok', false],
    ]);
    expect(c.items[0]!.target).toEqual({ state: 'ok', per1000: '90.0000' });
    expect(c.items[1]!.target).toEqual({ state: 'absent' });
    // One item: the map's field for the whole quote. A floor in the item's column still comes first.
    expect(
      check([...variant('B', 70), field('floor_price', 80)], one, [{ itemNo: 1, col: 'B' }])!
        .belowFloorItemNos,
    ).toEqual([1]);
    expect(
      check([...variant('B', 70, 60), field('floor_price', 80, { itemNo: 1 })], one, [
        { itemNo: 1, col: 'B' },
      ])!.items[0]!.floor,
    ).toEqual({ state: 'ok', per1000: '60.0000' });
  });

  it('the offer price is exactly the figure the letter prints', () => {
    const fields = [...variant('B', 82.5, 80), ...variant('C', 0, 80)];
    const items = [{ itemNo: 1 }, { itemNo: 2 }];
    const costing = {
      attachmentId: '00000000-0000-7000-8000-000000000001',
      version: 1,
      fileName: 'costing.xlsx',
      uploadedAt: new Date('2026-12-14T15:00:00Z'),
      uploadedByName: null,
      status: 'complete' as const,
      reasonText: null,
      fields,
      choices: [
        { itemNo: 1, col: 'B' },
        { itemNo: 2, col: 'C' },
      ],
    };
    const letter = offerItemPrices({
      items: items.map((i) => ({
        ...i,
        id: null,
        label: null,
        containerSize: null,
        standardDescription: null,
        plantLabel: null,
        annualVolume: null,
        specs: {},
      })),
      costing,
    } as unknown as Parameters<typeof offerItemPrices>[0]);
    const c = check(fields, items, costing.choices)!;
    expect(c.items.map((i) => i.offerPricePer1000)).toEqual(letter.map((p) => p.piecePricePer1000));
    expect(offerPiecePrices({ items, costing }).map((p) => p.piecePricePer1000)).toEqual([
      '82.5000',
      null,
    ]);
  });
});

describe('FB-54 · PRICE_BELOW_FLOOR', () => {
  const base: ReviewWarningInput = {
    qualification: [],
    quoting: [],
    g2Outcome: null,
    g2Note: null,
    priceApproved: true,
    capacityEvidenceRows: 1,
    requirement: null,
  };

  it('is a known Final Review warning an Admin may hide', () => {
    expect(FINAL_REVIEW_WARNING_CODES).toContain('PRICE_BELOW_FLOOR');
    expect(parseFinalReviewHiddenWarnings(['PRICE_BELOW_FLOOR'])).toEqual(['PRICE_BELOW_FLOOR']);
  });

  it('switched off (no input): the warnings are exactly as before FB-54', () => {
    expect(reviewWarnings(base)).toEqual([]);
    expect(reviewWarnings({ ...base, priceBelowFloor: { itemNos: [], itemCount: 1 } })).toEqual([]);
  });

  it('warns (a risk, never a blocker) with the words agreed', () => {
    const w = reviewWarnings({ ...base, priceBelowFloor: { itemNos: [1], itemCount: 1 } });
    expect(w).toEqual([
      {
        code: 'PRICE_BELOW_FLOOR',
        severity: 'risk',
        message:
          "The price in the costing workbook is below Pricing's floor. Send it back to Pricing, or ask Pricing to update the workbook.",
      },
    ]);
  });

  it('names the items on a quote with several', () => {
    expect(priceBelowFloorMessage([2], 3)).toMatch(/^For Item 2, the price/);
    expect(priceBelowFloorMessage([1, 3], 3)).toMatch(/^For Item 1 and Item 3, the price/);
    expect(priceBelowFloorMessage([], 3)).toBeNull();
  });
});

describe('FB-54 · Finance sees neither figure', () => {
  it('the block and its figures are commercial keys (stripped for Finance only)', () => {
    for (const key of [
      'priceCheck',
      'floorPrice',
      'recommendedTargetPrice',
      'offerPricePer1000',
      'floor_price',
    ]) {
      expect(isCommercialKey(key, [])).toBe(true);
    }
  });
});
