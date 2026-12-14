import { describe, expect, it } from 'vitest';

import {
  LIKE_ITEM_MAX_RESULTS,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SEED,
  LIKE_ITEM_TOLERANCES_SEED,
  compareLikeItem,
  describeLikeItemDifference,
  describeLikeItemMatch,
  enterToGetSuggestions,
  historyHasSizes,
  likeItemSearchTerms,
  missingMustHaves,
  neckFinishOf,
  normalizeNeckFinish,
  parseCapacityMl,
  parseLikeItemPricingHistoryKeys,
  parseLikeItemSwitch,
  parseLikeItemTolerances,
  rankLikeItemSearch,
  resinMatches,
  suggestLikeItems,
  type LikeItemCandidateInput,
  type LikeItemSpecs,
} from './index';

const TOL = LIKE_ITEM_TOLERANCES_SEED;

/** A 16 oz HDPE Boston round, 28-400, 180 mm tall, 70 mm across, 28 g. Synthetic. */
const ENTERED: LikeItemSpecs = {
  resin: 'HDPE',
  neckFinish: '28-400',
  capacityMl: parseCapacityMl('16 oz'),
  capacityText: '16 oz',
  heightMm: 180,
  widthOrDiameterMm: 70,
  gramWeightG: 28,
};

let n = 0;
const cand = (
  specs: LikeItemSpecs,
  extra: Partial<LikeItemCandidateInput> = {},
): LikeItemCandidateInput => {
  n += 1;
  return {
    key: `k${n}`,
    source: 'salesforce',
    itemNumber: `SYN-${n}`,
    description: `Synthetic item ${n}`,
    specs,
    ...extra,
  };
};

describe('settings', () => {
  it('a switch is on only when true (a missing row is off)', () => {
    expect(parseLikeItemSwitch(true)).toBe(true);
    for (const v of [false, null, undefined, 'true', 1]) expect(parseLikeItemSwitch(v)).toBe(false);
  });
  it('tolerances default to the placeholders and refuse a bad value', () => {
    expect(parseLikeItemTolerances(null)).toEqual(TOL);
    expect(() => parseLikeItemTolerances({ ...TOL, heightMm: 101 })).toThrow(
      /like_item_tolerances/,
    );
    expect(() => parseLikeItemTolerances({ heightMm: 5 })).toThrow();
  });
  it('the history keys are seeded empty, so history rows have no sizes', () => {
    const keys = parseLikeItemPricingHistoryKeys(undefined);
    expect(keys).toEqual(LIKE_ITEM_PRICING_HISTORY_KEYS_SEED);
    expect(historyHasSizes(keys)).toBe(false);
    expect(historyHasSizes({ ...keys, gramWeightG: ['Gram_Weight'] })).toBe(true);
    expect(historyHasSizes({ ...keys, moldNumber: ['Mold'] })).toBe(false);
    expect(() => parseLikeItemPricingHistoryKeys({ neckFinish: [] })).toThrow(
      /like_item_pricing_history_keys/,
    );
  });
});

describe('parsing', () => {
  it('reads a capacity with a unit, never a bare number', () => {
    expect(parseCapacityMl('16 oz')).toBeCloseTo(473.2, 1);
    expect(parseCapacityMl('16oz')).toBeCloseTo(473.2, 1);
    expect(parseCapacityMl('500 ml')).toBe(500);
    expect(parseCapacityMl('1.5 L')).toBe(1500);
    expect(parseCapacityMl('1 gallon')).toBeCloseTo(3785.4, 1);
    expect(parseCapacityMl('16')).toBeNull();
    expect(parseCapacityMl(null)).toBeNull();
  });
  it('normalises the neck finish and skips a custom neck', () => {
    expect(normalizeNeckFinish('28mm 400')).toBe('28-400');
    expect(normalizeNeckFinish('28/400')).toBe('28-400');
    expect(neckFinishOf('28', '400')).toBe('28-400');
    expect(neckFinishOf('28', 'PCO_1881')).toBe('28-PCO-1881');
    expect(neckFinishOf('CUSTOM', '400')).toBeNull();
    expect(neckFinishOf('28', null)).toBeNull();
  });
  it('matches a resin code as a word, never a longer code', () => {
    expect(resinMatches('HDPE', 'HDPE')).toBe(true);
    expect(resinMatches('HDPE', 'hdpe natural')).toBe(true);
    expect(resinMatches('PET', 'PCR-PET')).toBe(true);
    expect(resinMatches('PET', 'PETG')).toBe(false);
    expect(resinMatches('HDPE', 'LDPE')).toBe(false);
  });
});

describe('compareLikeItem', () => {
  it('says what matched, what differed (both values) and what is unknown', () => {
    const cmp = compareLikeItem(
      ENTERED,
      { resin: 'HDPE', neckFinish: '24-410', heightMm: 182, widthOrDiameterMm: 90 },
      TOL,
    );
    expect(cmp.matched.map((m) => m.attribute)).toEqual(['resin', 'heightMm']);
    expect(cmp.differed).toEqual([
      { attribute: 'neckFinish', candidate: '24-410', entered: '28-400' },
      { attribute: 'widthOrDiameterMm', candidate: '90 mm', entered: '70 mm' },
    ]);
    expect(cmp.unknown).toEqual(['capacity', 'depthMm', 'gramWeightG']);
  });
  it('scores closeness within tolerance and differs outside it', () => {
    const near = compareLikeItem(ENTERED, { heightMm: 180 }, TOL);
    const edge = compareLikeItem(ENTERED, { heightMm: 189 }, TOL); // 5 %
    const out = compareLikeItem(ENTERED, { heightMm: 190 }, TOL); // 5.6 %
    expect(near.closeness).toBe(1);
    expect(edge.matched.map((m) => m.attribute)).toContain('heightMm');
    expect(edge.closeness).toBeCloseTo(0, 5);
    expect(out.differed.map((d) => d.attribute)).toEqual(['heightMm']);
  });
  it('words the differences with this item first', () => {
    expect(
      describeLikeItemDifference({ attribute: 'resin', candidate: 'PET', entered: 'HDPE' }),
    ).toBe('different resin (PET)');
    expect(
      describeLikeItemDifference({
        attribute: 'neckFinish',
        candidate: '28-400',
        entered: '24-410',
      }),
    ).toBe('neck 28-400 vs 24-410');
    expect(describeLikeItemMatch({ attribute: 'resin', value: 'HDPE' })).toBe('same resin (HDPE)');
    expect(describeLikeItemMatch({ attribute: 'gramWeightG', value: '28 g' })).toBe(
      'gram weight 28 g',
    );
  });
});

describe('suggestLikeItems', () => {
  it('needs the resin, neck finish, dimensions and gram weight, and never guesses', () => {
    const r = suggestLikeItems(
      { resin: 'HDPE', heightMm: 180 },
      [cand({ resin: 'HDPE', heightMm: 180 })],
      TOL,
    );
    expect(r.status).toBe('needs');
    expect(r.results).toEqual([]);
    if (r.status === 'needs') {
      expect(r.missing).toEqual(['neckFinish', 'dimensions', 'gramWeightG']);
      expect(r.message).toBe(
        'Enter the neck finish, the height and width or diameter and the gram weight to get suggestions.',
      );
    }
    expect(missingMustHaves({})).toEqual(['resin', 'neckFinish', 'dimensions', 'gramWeightG']);
    expect(enterToGetSuggestions(['gramWeightG'])).toBe(
      'Enter the gram weight to get suggestions.',
    );
    expect(enterToGetSuggestions([])).toBeNull();
  });

  it('requires the resin to match: another resin or no resin is excluded, not ranked low', () => {
    const same = cand({ resin: 'HDPE', neckFinish: '28-400', heightMm: 180, gramWeightG: 28 });
    const other = cand({ resin: 'PP', neckFinish: '28-400', heightMm: 180, gramWeightG: 28 });
    const none = cand({ neckFinish: '28-400', heightMm: 180, gramWeightG: 28 });
    const r = suggestLikeItems(ENTERED, [other, none, same], TOL);
    expect(r.status === 'ok' && r.results.map((x) => x.key)).toEqual([same.key]);
  });

  it('requires the neck finish to match when both are known; unknown is not a mismatch', () => {
    const wrongNeck = cand({ resin: 'HDPE', neckFinish: '24-410', heightMm: 180 });
    const noNeck = cand({ resin: 'HDPE', heightMm: 180 });
    const r = suggestLikeItems(ENTERED, [wrongNeck, noNeck], TOL);
    expect(r.status === 'ok' && r.results.map((x) => x.key)).toEqual([noNeck.key]);
    if (r.status === 'ok') expect(r.results[0]!.comparison.unknown).toContain('neckFinish');
  });

  it('needs one attribute beyond the resin and no more misses than matches', () => {
    const resinOnly = cand({ resin: 'HDPE' });
    const mostlyOff = cand({
      resin: 'HDPE',
      heightMm: 180,
      widthOrDiameterMm: 90,
      gramWeightG: 40,
    });
    const r = suggestLikeItems(ENTERED, [resinOnly, mostlyOff], TOL);
    expect(r.status === 'ok' && r.results).toEqual([]);
  });

  it('orders by matches, then fewer differences, then closeness, then the newer', () => {
    const two = cand({ resin: 'HDPE', heightMm: 185, gramWeightG: 29 });
    const three = cand({ resin: 'HDPE', neckFinish: '28-400', heightMm: 186, gramWeightG: 29.5 });
    const twoExact = cand({ resin: 'HDPE', heightMm: 180, gramWeightG: 28 });
    const twoOld = cand(
      { resin: 'HDPE', heightMm: 180, gramWeightG: 28 },
      { newest: '2020-01-01' },
    );
    const twoNew = cand(
      { resin: 'HDPE', heightMm: 180, gramWeightG: 28 },
      { newest: '2026-01-01' },
    );
    const twoMiss = cand({ resin: 'HDPE', heightMm: 180, gramWeightG: 28, depthMm: 10 });
    const r = suggestLikeItems(
      { ...ENTERED, depthMm: 70 },
      [two, twoMiss, twoOld, twoExact, twoNew, three],
      TOL,
    );
    expect(r.status === 'ok' && r.results.map((x) => x.key)).toEqual([
      three.key,
      twoNew.key,
      twoOld.key,
      twoExact.key,
      two.key,
      twoMiss.key,
    ]);
  });

  it('returns at most the limit, nothing when there are no candidates, and drops duplicates', () => {
    const many = Array.from({ length: 15 }, () => cand({ resin: 'HDPE', heightMm: 180 }));
    const r = suggestLikeItems(ENTERED, many, TOL);
    expect(r.status === 'ok' && r.results.length).toBe(LIKE_ITEM_MAX_RESULTS);
    expect(suggestLikeItems(ENTERED, many, TOL, 3).results).toHaveLength(3);
    expect(suggestLikeItems(ENTERED, [], TOL)).toEqual({ status: 'ok', results: [] });
    const dup = cand({ resin: 'HDPE', heightMm: 180 });
    expect(suggestLikeItems(ENTERED, [dup, { ...dup }], TOL).results).toHaveLength(1);
  });

  it('never carries a price, a customer or a score percentage', () => {
    const r = suggestLikeItems(ENTERED, [cand({ resin: 'HDPE', heightMm: 180 })], TOL);
    const keys = Object.keys(r.results[0]!);
    expect(keys).not.toContain('specs');
    expect(JSON.stringify(r)).not.toMatch(/price|customer|confidence|percent/i);
  });
});

describe('rankLikeItemSearch (the name search)', () => {
  const rows: LikeItemCandidateInput[] = [
    cand(
      { resin: 'PET', neckFinish: '24-410', heightMm: 150 },
      {
        key: 'a',
        itemNumber: 'SYN-PB16',
        description: '16 oz PET Boston Round 24-410',
        newest: '2025-01-01',
      },
    ),
    cand(
      { resin: 'HDPE', neckFinish: '28-400', heightMm: 180 },
      {
        key: 'b',
        itemNumber: 'SYN-HB16',
        description: '16 oz HDPE Boston Round 28-400',
        moldNumber: 'M-7781',
        newest: '2024-01-01',
      },
    ),
    cand(
      { resin: 'HDPE' },
      {
        key: 'c',
        itemNumber: 'SYN-HO32',
        description: 'Boston oval 32 oz HDPE',
        newest: '2026-01-01',
      },
    ),
    cand(
      { resin: 'PP' },
      { key: 'd', itemNumber: 'SYN-JAR8', description: 'Wide mouth jar 8 oz PP', newest: null },
    ),
  ];
  const keys = (q: string, limit?: number) =>
    rankLikeItemSearch(q, ENTERED, rows, TOL, limit).map((r) => r.key);

  it('splits the typed text into words', () => {
    expect(likeItemSearchTerms('  Boston  Round, 28-400 boston')).toEqual([
      'boston',
      'round',
      '28-400',
    ]);
  });
  it('finds a partial name, case-insensitively', () => {
    expect(keys('bost')).toEqual(['c', 'a', 'b']);
  });
  it('needs every typed word to match somewhere', () => {
    expect(keys('boston hdpe')).toEqual(['c', 'b']);
    expect(keys('round hdpe 28-400')).toEqual(['b']);
  });
  it('finds an item number and puts the exact one first', () => {
    expect(keys('SYN-HB16')).toEqual(['b']);
    expect(keys('syn-')).toEqual(['c', 'a', 'b', 'd']);
  });
  it('finds a mold number', () => {
    expect(keys('m-7781')).toEqual(['b']);
  });
  it('ranks text that starts with the typed words first', () => {
    // "16 oz" starts two descriptions; "oz" appears inside the others.
    expect(keys('16 oz')).toEqual(['a', 'b']);
    expect(keys('oz')).toEqual(['c', 'a', 'b', 'd']);
    expect(keys('wide')).toEqual(['d']);
  });
  it('returns nothing for no match and at most the limit', () => {
    expect(keys('flask')).toEqual([]);
    expect(keys('syn', 2)).toHaveLength(2);
    expect(rankLikeItemSearch('syn', ENTERED, [], TOL)).toEqual([]);
  });
  it('never excludes a different resin or size: it labels the differences', () => {
    const [pet] = rankLikeItemSearch('SYN-PB16', ENTERED, rows, TOL);
    expect(pet!.comparison.differed.map(describeLikeItemDifference)).toEqual([
      'different resin (PET)',
      'neck 24-410 vs 28-400',
      'height 150 mm vs 180 mm',
    ]);
  });
});
