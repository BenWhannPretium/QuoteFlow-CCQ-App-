import { describe, expect, it } from 'vitest';

import {
  REQUOTE_COPY_CAPACITY_EVIDENCE,
  REQUOTE_COPY_ENG_REVIEW,
  REQUOTE_NEVER_COPY_CAPACITY_EVIDENCE,
  REQUOTE_NEVER_COPY_ENG_REVIEW,
  REQUOTE_UNCHANGED_SKIP_G1_SEED,
  mapItemsByNumber,
  parseRequoteUnchangedEnabled,
  parseRequoteUnchangedSkipG1,
  pickCopied,
  requoteCopyChanged,
  requoteUnchangedBanner,
  requoteUnchangedEnabled,
  requoteUnchangedSkipG1,
} from './requote-unchanged';
import { SEED_REASON_CODES } from '../workflow/seeds/reason-codes';

describe('FB-62 the "unchanged" re-quote', () => {
  it('copies only the listed keys', () => {
    expect(
      pickCopied(
        { processType: 'EBM', capacitySignoffStatus: 'approved', acceptedAt: 'x', id: '1' },
        REQUOTE_COPY_ENG_REVIEW,
      ),
    ).toEqual({ processType: 'EBM' });
  });

  it('never lists the sign-off or the acceptance as copied', () => {
    for (const k of [
      'capacitySignoffStatus',
      'capacitySignoffNote',
      'acceptedAt',
      'returnedReason',
    ]) {
      expect(REQUOTE_NEVER_COPY_ENG_REVIEW).toContain(k);
      expect(REQUOTE_COPY_ENG_REVIEW).not.toContain(k);
    }
  });

  it('maps items by item number and drops an item the new quote does not have', () => {
    const m = mapItemsByNumber(
      [
        { id: 'o1', itemNo: 1 },
        { id: 'o2', itemNo: 2 },
        { id: 'o3', itemNo: 3 },
      ],
      [
        { id: 'n1', itemNo: 1 },
        { id: 'n2', itemNo: 2 },
      ],
    );
    expect([...m.entries()]).toEqual([
      ['o1', 'n1'],
      ['o2', 'n2'],
    ]);
  });

  it('the banner names the old quote and its expiry, and says when it changed', () => {
    expect(
      requoteUnchangedBanner({
        oldQuoteNumber: 'CCQ-2026-00001',
        expiredOn: 'Dec 1, 2026',
        changed: false,
      }),
    ).toBe(
      'Re-quote of CCQ-2026-00001, expired on Dec 1, 2026. Everything below is copied from it. Confirm it is still right, then send it to Quoting.',
    );
    expect(
      requoteUnchangedBanner({ oldQuoteNumber: 'CCQ-2026-00001', expiredOn: null, changed: true }),
    ).toBe('Re-quote of CCQ-2026-00001. Copied from it, and changed since the earlier quote.');
  });

  it('the switch: a boolean, on unless false', () => {
    expect(parseRequoteUnchangedEnabled(false)).toBe(false);
    expect(() => parseRequoteUnchangedEnabled('yes')).toThrow();
    expect(requoteUnchangedEnabled(undefined)).toBe(true);
    expect(requoteUnchangedEnabled(false)).toBe(false);
  });

  it('skipping G1 is its own switch, seeded off; only true skips it', () => {
    expect(REQUOTE_UNCHANGED_SKIP_G1_SEED).toBe(false);
    expect(parseRequoteUnchangedSkipG1(true)).toBe(true);
    expect(() => parseRequoteUnchangedSkipG1('on')).toThrow();
    expect(requoteUnchangedSkipG1(undefined)).toBe(false);
    expect(requoteUnchangedSkipG1('true')).toBe(false);
    expect(requoteUnchangedSkipG1(true)).toBe(true);
  });

  it('never copies the calculated utilization after', () => {
    expect(REQUOTE_COPY_CAPACITY_EVIDENCE).not.toContain('utilizationAfterPct');
    expect(REQUOTE_NEVER_COPY_CAPACITY_EVIDENCE).toContain('utilizationAfterPct');
  });

  it('"Expired" is a provisional send-back reason, appended so earlier codes keep their order', () => {
    const last = SEED_REASON_CODES.at(-1)!;
    expect(last).toMatchObject({
      context: 'rework',
      code: 'expired',
      label: 'Expired',
      provisional: true,
    });
    expect(SEED_REASON_CODES.findIndex((r) => r.context === 'rework' && r.code === 'other')).toBe(
      3,
    );
  });
});

describe('FB-62 requoteCopyChanged', () => {
  const snap = (cycle: string, rows = 1) => ({
    reviews: [{ itemNo: 1, processType: 'EBM', cycleTimeS: cycle }],
    costLines: [{ itemNo: 1, lineKey: 'molds', amountUsd: '100.00' }],
    capacityRows: Array.from({ length: rows }, (_, i) => ({
      itemNo: 1,
      site: 'AURORA',
      lineAsset: `L${i}`,
    })),
  });
  it('same values in any order are unchanged', () => {
    const a = snap('14.5', 2);
    const b = { ...snap('14.5', 2), capacityRows: [...snap('14.5', 2).capacityRows].reverse() };
    expect(requoteCopyChanged(a, b)).toBe(false);
  });
  it('a changed value, an added or a removed row is a change', () => {
    expect(requoteCopyChanged(snap('14.5'), snap('15'))).toBe(true);
    expect(requoteCopyChanged(snap('14.5', 1), snap('14.5', 2))).toBe(true);
  });
});
