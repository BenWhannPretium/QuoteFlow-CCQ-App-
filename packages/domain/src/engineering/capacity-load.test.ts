import { describe, expect, it } from 'vitest';

import {
  NO_LINE_LABEL,
  capacityRunsOnText,
  groupCapacityLoad,
  normaliseLineKey,
} from './capacity-load';

describe('FB-61 normaliseLineKey', () => {
  it('ignores case and extra spaces; empty is no line', () => {
    expect(normaliseLineKey('  Line   4 ')).toBe('line 4');
    expect(normaliseLineKey('LINE 4')).toBe('line 4');
    expect(normaliseLineKey('Line\t4')).toBe('line 4');
    expect(normaliseLineKey('   ')).toBeNull();
    expect(normaliseLineKey('')).toBeNull();
    expect(normaliseLineKey(null)).toBeNull();
    expect(normaliseLineKey(undefined)).toBeNull();
  });

  it('guesses no synonyms: two spellings stay two lines', () => {
    expect(normaliseLineKey('Line 4')).not.toBe(normaliseLineKey('L4'));
  });
});

describe('FB-61 groupCapacityLoad', () => {
  type Row = { quote: string; item: number };
  const r = (
    site: string,
    lineAsset: string | null,
    vol: number | null,
    quote: string,
    item = 1,
  ) => ({
    site,
    lineAsset,
    allocatedAnnualVolume: vol,
    row: { quote, item },
  });

  it('groups by site then normalised line, totals the volume and counts quotes once', () => {
    const groups = groupCapacityLoad<Row>(
      [
        r('AURORA', 'Line 4', 100_000, 'Q1', 1),
        r('AURORA', ' line  4', 50_000, 'Q2'),
        r('AURORA', 'LINE 4', 25_000, 'Q1', 2),
        r('AURORA', 'Line 2', null, 'Q3'),
        r('AURORA', null, 10_000, 'Q4'),
        r('AURORA', '  ', 5_000, 'Q5'),
        r('BETHLEHEM', 'Line 4', 70_000, 'Q6'),
      ],
      (row) => row.quote,
    );
    expect(
      groups.map((g) => [g.site, g.lineKey, g.lineLabel, g.quoteCount, g.totalAllocatedVolume]),
    ).toEqual([
      ['AURORA', 'line 2', 'Line 2', 1, 0],
      ['AURORA', 'line 4', 'Line 4', 2, 175_000],
      ['AURORA', null, NO_LINE_LABEL, 2, 15_000],
      ['BETHLEHEM', 'line 4', 'Line 4', 1, 70_000],
    ]);
    expect(groups[1]!.rows.map((x) => `${x.quote}/${x.item}`)).toEqual(['Q1/1', 'Q2/1', 'Q1/2']);
  });

  it('no rows, no groups', () => {
    expect(groupCapacityLoad<Row>([], (row) => row.quote)).toEqual([]);
  });
});

describe('FB-61 capacityRunsOnText (Final Review)', () => {
  it('names the site, line, machine type and the utilization before and after', () => {
    expect(
      capacityRunsOnText({
        siteLabel: 'Aurora',
        lineAsset: ' Line  4 ',
        machineType: 'EBM',
        utilizationBeforePct: 62,
        utilizationAfterPct: 71.25,
      }),
    ).toBe('Runs on Aurora · Line 4 · EBM · utilization 62% to 71.3%');
  });

  it('says "No line entered" when there is none, and when the after is not calculated', () => {
    expect(
      capacityRunsOnText({
        siteLabel: 'Aurora',
        lineAsset: null,
        machineType: null,
        utilizationBeforePct: 62,
        utilizationAfterPct: null,
      }),
    ).toBe('Runs on Aurora · No line entered · utilization 62% before (after not calculated)');
  });
});
