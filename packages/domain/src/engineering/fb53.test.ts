import { describe, expect, it } from 'vitest';

import {
  ENGINEERING_COST_LINES_SEED,
  MARKUP_SOURCE_LABELS,
  TOOLING_MARKUP_DEFAULT_PCT_SEED,
  costTotals,
  effectiveToolingMarkup,
  markupText,
  parseToolingMarkupDefaultPct,
} from './cost-estimate';
import {
  EMPTY_PRICING_RECORD,
  carryForwardPricingRecord,
  planPricingRecord,
  type PricingRecordContext,
} from '../pricing/record';
import { makeActor, makeQuote } from '../test-utils';

/** FB-53 (N1210-06): the tooling markup is Pricing's, else Engineering's note, else the setting (15). */
describe('FB-53: the effective tooling markup', () => {
  it('the seed is 15 and a blank setting reads as the seed', () => {
    expect(TOOLING_MARKUP_DEFAULT_PCT_SEED).toBe(15);
    expect(parseToolingMarkupDefaultPct(undefined)).toBe(15);
  });

  it('Pricing first, then Engineering, then the setting', () => {
    expect(effectiveToolingMarkup({ pricingPct: 12, engineeringPct: 10, defaultPct: 15 })).toEqual({
      pct: 12,
      source: 'pricing',
    });
    expect(
      effectiveToolingMarkup({ pricingPct: null, engineeringPct: 10, defaultPct: 15 }),
    ).toEqual({ pct: 10, source: 'engineering' });
    expect(effectiveToolingMarkup({ engineeringPct: null, defaultPct: 15 })).toEqual({
      pct: 15,
      source: 'default',
    });
  });

  it('a 0 entered by Pricing is a real 0 and beats Engineering and the default', () => {
    expect(effectiveToolingMarkup({ pricingPct: 0, engineeringPct: 10, defaultPct: 15 })).toEqual({
      pct: 0,
      source: 'pricing',
    });
    expect(effectiveToolingMarkup({ pricingPct: null, engineeringPct: 0, defaultPct: 15 })).toEqual(
      {
        pct: 0,
        source: 'engineering',
      },
    );
  });

  it('the cost totals carry the markup and its source; the maximum 100 doubles; rounding to the cent', () => {
    const defs = ENGINEERING_COST_LINES_SEED;
    const lines = [{ lineKey: 'molds', amountUsd: 333.33 }];
    const def = costTotals(lines, defs, { notedPct: null, defaultPct: 15 })!;
    expect(def).toMatchObject({ markupPct: 15, markupSource: 'default', markupNoted: false });
    expect(def.customerToolingPriceUsd).toBe(383.33); // 383.3295 → 383.33
    const pricing = costTotals(lines, defs, { notedPct: 10, defaultPct: 15, pricingPct: 100 })!;
    expect(pricing).toMatchObject({ markupPct: 100, markupSource: 'pricing', markupNoted: true });
    expect(pricing.customerToolingPriceUsd).toBe(666.66);
    const eng = costTotals(lines, defs, { notedPct: 10, defaultPct: 15 })!;
    expect(eng).toMatchObject({ markupPct: 10, markupSource: 'engineering' });
  });

  it('says what was applied and where it came from', () => {
    expect(markupText(15, 'default')).toBe('+15 % markup (default)');
    expect(markupText(12, 'pricing')).toBe('+12 % markup (set by Pricing)');
    expect(markupText(10, 'engineering')).toBe("+10 % markup (Engineering's note)");
    expect(Object.keys(MARKUP_SOURCE_LABELS)).toEqual(['pricing', 'engineering', 'default']);
  });
});

describe('FB-53: Pricing sets the markup on the pricing record', () => {
  const ctx: PricingRecordContext = {
    formats: {
      erf: { label: 'Legacy ERF number', pattern: '^ERF\\d{2}-\\d+$', example: 'ERF25-1' },
    },
    pricingUserIds: new Set(),
    now: new Date('2026-12-10T15:00:00Z'),
    costModelOnFile: true,
  };
  const quote = makeQuote('QUOTING');
  const pricer = makeActor('Pricing');

  it('saves 0 to 100 with two decimals, clears with null, refuses anything else', () => {
    const ok = planPricingRecord(
      pricer,
      quote,
      EMPTY_PRICING_RECORD,
      { toolingMarkupPct: 12.5 },
      ctx,
    );
    expect(ok).toMatchObject({ ok: true, changed: ['toolingMarkupPct'] });
    const cleared = planPricingRecord(
      pricer,
      quote,
      { ...EMPTY_PRICING_RECORD, toolingMarkupPct: 12.5 },
      { toolingMarkupPct: null },
      ctx,
    );
    expect(cleared.ok && cleared.next.toolingMarkupPct).toBeNull();
    for (const bad of [-1, 100.01, 12.345]) {
      const res = planPricingRecord(
        pricer,
        quote,
        EMPTY_PRICING_RECORD,
        { toolingMarkupPct: bad },
        ctx,
      );
      expect(res.ok, String(bad)).toBe(false);
    }
  });

  it('a role without quoting.edit is refused', () => {
    const res = planPricingRecord(
      makeActor('Finance'),
      quote,
      EMPTY_PRICING_RECORD,
      { toolingMarkupPct: 10 },
      ctx,
    );
    expect(res.ok).toBe(false);
  });

  it('a send-back carries Pricing’s markup to the new version', () => {
    expect(
      carryForwardPricingRecord({ ...EMPTY_PRICING_RECORD, toolingMarkupPct: 12 }),
    ).toMatchObject({ toolingMarkupPct: 12 });
    expect(carryForwardPricingRecord(null).toolingMarkupPct).toBeNull();
  });
});
