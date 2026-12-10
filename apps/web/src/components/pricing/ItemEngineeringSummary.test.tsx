import type {
  CapacityEvidenceRow,
  EngReviewFields,
  PublicConfigResponse,
  QuoteDetail,
  QuoteItemSummary,
} from '@ccq/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  DASH,
  engineeringSummaryRows,
  ItemEngineeringSummary,
  OEE_LABEL,
  preformText,
  UTILIZATION_AFTER_LABEL,
  UTILIZATION_HINT,
} from './ItemEngineeringSummary';

/**
 * FB-50 (N1209-07 to N1209-09): Pricing's per-item engineering summary. Rendered to static markup; the
 * Quoting tab itself is covered by `e2e/fb50.spec.ts`. Synthetic values only.
 */
const config = {
  valueLists: {
    plant: [
      { code: 'AURORA', label: 'Aurora, IL' },
      { code: 'CHINO', label: 'Chino, CA' },
    ],
  },
  retiredValues: {},
} as unknown as Pick<PublicConfigResponse, 'valueLists' | 'retiredValues'>;

const review = (over: Partial<EngReviewFields> = {}) =>
  ({
    plantCode: null,
    machineType: null,
    cavitation: null,
    cycleTimeS: null,
    twoStep: false,
    preformPlantCode: null,
    blowPlantCode: null,
    preformNumber: null,
    updatedAt: '2026-12-09T15:00:00Z',
    ...over,
  }) as EngReviewFields;

const capacity = (over: Partial<CapacityEvidenceRow>): CapacityEvidenceRow => ({
  id: over.site ?? 'r',
  site: 'AURORA',
  lineAsset: null,
  utilizationLevel: 'ok',
  analysisDate: '2026-12-09',
  analystId: 'u',
  analystName: null,
  notes: null,
  allocatedAnnualVolume: null,
  scheduledRunDaysPerYear: null,
  ...over,
});

const item = (n: number, over: Partial<QuoteItemSummary> = {}): QuoteItemSummary => ({
  id: `item-${n}`,
  itemNo: n,
  label: null,
  name: `Item ${n} (${n * 8} oz bottle)`,
  productFamily: null,
  productFamilyLabel: null,
  resin: 'HDPE',
  resinLabel: 'HDPE',
  containerSize: null,
  standardDescription: null,
  estAnnualVolume: null,
  productNeededBy: null,
  plantCode: null,
  plantLabel: null,
  machineType: null,
  machineTypeLabel: null,
  cavitation: null,
  ...over,
});

const quote = (
  items: QuoteItemSummary[],
  eng: { review: EngReviewFields | null; capacityEvidence?: CapacityEvidenceRow[] }[],
) =>
  ({
    items,
    engineering: {
      review: eng[0]?.review ?? review({ updatedAt: null }),
      capacityEvidence: eng[0]?.capacityEvidence ?? [],
      items: items.flatMap((it, i) =>
        eng[i]?.review
          ? [
              {
                id: it.id,
                review: eng[i].review,
                capacityEvidence: eng[i].capacityEvidence ?? [],
              },
            ]
          : [],
      ),
    },
  }) as unknown as QuoteDetail;

const row = (q: QuoteDetail, key: string) =>
  engineeringSummaryRows(q, config).find((r) => r.key === key);

describe('the preform line (N1209-08)', () => {
  it('Not entered yet, Not used, or Used with the plants by name and the preform number', () => {
    expect(preformText(null, config)).toBe('Not entered yet');
    expect(preformText(review({ updatedAt: null, twoStep: true }), config)).toBe('Not entered yet');
    expect(preformText(review({ twoStep: false }), config)).toBe('Not used');
    expect(
      preformText(
        review({
          twoStep: true,
          preformPlantCode: 'CHINO',
          blowPlantCode: 'AURORA',
          preformNumber: 'PF-0042',
        }),
        config,
      ),
    ).toBe('Used: preform plant Chino, CA, blow plant Aurora, IL, preform PF-0042');
    // A blank part is left out.
    expect(preformText(review({ twoStep: true, blowPlantCode: 'AURORA' }), config)).toBe(
      'Used: blow plant Aurora, IL',
    );
    expect(preformText(review({ twoStep: true }), config)).toBe('Used');
  });
});

describe('the rows', () => {
  it('a three-item quote: one value per item, in order; several capacity rows stacked', () => {
    const q = quote(
      [
        item(1, { plantLabel: 'Aurora, IL', cavitation: 8, pcrLabel: '25%', colorAdded: false }),
        item(2, {
          plantLabel: 'Chino, CA',
          cavitation: 6,
          colorAdded: true,
          colorLabel: 'In-house colour',
          likeItemRef: 'SYN-LIKE-1',
        }),
        item(3),
      ],
      [
        {
          review: review({ cycleTimeS: 14.5 }),
          capacityEvidence: [
            capacity({ site: 'AURORA', assumedEffectivenessPct: 70, utilizationAfterPct: 84.5 }),
            capacity({
              site: 'CHINO',
              lineAsset: 'Line 4',
              assumedEffectivenessPct: 75,
              utilizationAfterPct: 104.2,
              utilizationLevel: 'over',
            }),
          ],
        },
        { review: review({ twoStep: true, preformPlantCode: 'CHINO', cycleTimeS: 12 }) },
        { review: null },
      ],
    );
    expect(row(q, 'plant')!.cells).toEqual(['Aurora, IL', 'Chino, CA', null]);
    expect(row(q, 'cavitation')!.cells).toEqual(['8', '6', null]);
    expect(row(q, 'cycle-time')!.cells).toEqual(['14.5', '12', null]);
    expect(row(q, 'oee')!.label).toBe(OEE_LABEL);
    expect(row(q, 'oee')!.cells).toEqual([['Aurora, IL: 70%', 'Chino, CA · Line 4: 75%'], [], []]);
    expect(row(q, 'utilization-after')!.label).toBe(UTILIZATION_AFTER_LABEL);
    expect(row(q, 'utilization-after')!.cells[0]).toEqual([
      'Aurora, IL: 84.5%',
      'Chino, CA · Line 4: 104.2% (exceeds line capacity)',
    ]);
    expect(row(q, 'pcr')!.cells).toEqual(['25%', null, null]);
    expect(row(q, 'colour-added')!.cells).toEqual(['No', 'Yes', null]);
    expect(row(q, 'like-item')!.cells).toEqual([null, 'SYN-LIKE-1', null]);
    expect(row(q, 'preform')!.cells).toEqual([
      'Not used',
      'Used: preform plant Chino, CA',
      'Not entered yet',
    ]);
  });

  it('an item from before FB-48 that keeps its colour reads its colour, not "Colour added: No"', () => {
    const q = quote(
      [item(1, { colorAdded: false, colorLabel: 'Custom colour' }), item(2, { colorAdded: false })],
      [{ review: null }, { review: null }],
    );
    expect(row(q, 'colour')!.cells).toEqual(['Custom colour', null]);
    expect(row(q, 'colour-added')!.cells).toEqual([null, 'No']);
  });

  it('FB-46: the letdown and the like-item note per item, left out when no item has them', () => {
    const q = quote(
      [item(1), item(2)],
      [
        { review: review({ colorLetdownPct: 4.5, likeItemNote: 'Bottle 1234' }) },
        { review: review() },
      ],
    );
    expect(row(q, 'colour-letdown')!.cells).toEqual(['4.5 %', null]);
    expect(row(q, 'like-item-reviewed')!.cells).toEqual(['Bottle 1234', null]);
    expect(row(quote([item(1)], [{ review: review() }]), 'colour-letdown')).toBeUndefined();
  });

  it('a row with no value on any item is left out; Preform always shows', () => {
    const q = quote([item(1)], [{ review: null }]);
    const keys = engineeringSummaryRows(q, config).map((r) => r.key);
    expect(keys).toEqual(['resin', 'preform']);
  });

  it('a single-item quote with no per-item view reads the top-level review', () => {
    const q = {
      items: [item(1)],
      engineering: { review: review({ cycleTimeS: 9 }), capacityEvidence: [], items: [] },
    } as unknown as QuoteDetail;
    expect(row(q, 'cycle-time')!.cells).toEqual(['9']);
    expect(row(q, 'preform')!.cells).toEqual(['Not used']);
  });
});

describe('the card', () => {
  const q = quote([item(1, { cavitation: 8 }), item(2)], [{ review: review() }, { review: null }]);
  const html = renderToStaticMarkup(<ItemEngineeringSummary quote={q} config={config} />);

  it('is titled Engineering summary, with one column per item and the hint', () => {
    expect(html).toContain('Engineering summary');
    expect(html).toContain('<table');
    expect(html).toContain('<th scope="col"');
    expect(html).toContain('Item 1 (8 oz bottle)');
    expect(html).toContain('Item 2 (16 oz bottle)');
    expect(html).toContain('<th scope="row"');
    expect(html).toContain(UTILIZATION_HINT);
  });

  it('a missing value is an en dash, never 0', () => {
    expect(html).toContain(DASH);
    expect(html).not.toMatch(/>0</);
  });

  it('has a stacked layout for narrow screens (one block per item)', () => {
    expect(html).toContain('data-testid="engineering-summary-stacked"');
    expect(html).toContain('md:hidden');
    expect(html).toContain('aria-label="Item 2 (16 oz bottle)"');
  });

  it('shows nothing for a quote with no item', () => {
    expect(
      renderToStaticMarkup(<ItemEngineeringSummary quote={quote([], [])} config={config} />),
    ).toBe('');
  });
});
