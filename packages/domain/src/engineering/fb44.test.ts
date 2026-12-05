import { describe, expect, it } from 'vitest';

import {
  CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED,
  capacityEvidenceErrors,
  capacityEvidenceShortText,
  itemsShortOfEvidence,
  parseCapacitySignoffMinEvidence,
} from './capacity-evidence-rule';
import { planCapacitySignoff } from './review';
import { makeActor, makeQuote } from '../test-utils';
import { asUserId } from '../types/ids';

/**
 * FB-44 (N1204-27; Ben Whann, Bailey Schmitt, Dec 4): capacity is never approved with no capacity
 * evidence. `capacity_signoff_min_evidence_per_item`, seeded 1 (provisional); 0 = the rule off.
 */
const SCHEDULER_ID = asUserId('user-scheduler');
const scheduler = makeActor('ProductionScheduler', { userId: SCHEDULER_ID });
const quote = makeQuote('ENG_REVIEW', { assignedSchedulerId: SCHEDULER_ID });

const items = (...rows: number[]) => rows.map((n, i) => ({ itemNo: i + 1, rows: n }));

describe('the setting', () => {
  it('is seeded 1', () => {
    expect(CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED).toBe(1);
    expect(parseCapacitySignoffMinEvidence(null)).toBe(1);
    expect(parseCapacitySignoffMinEvidence(undefined)).toBe(1);
  });

  it('takes a whole number from 0 to 20', () => {
    expect(parseCapacitySignoffMinEvidence(0)).toBe(0);
    expect(parseCapacitySignoffMinEvidence(2)).toBe(2);
    for (const bad of [-1, 1.5, 21, '1', true]) {
      expect(() => parseCapacitySignoffMinEvidence(bad), String(bad)).toThrow(/whole number/);
    }
  });
});

describe('which items are short', () => {
  it('lists the items below the minimum, in order', () => {
    expect(itemsShortOfEvidence(items(0, 1, 0), 1)).toEqual([1, 3]);
    expect(itemsShortOfEvidence(items(2, 1), 2)).toEqual([2]);
    expect(itemsShortOfEvidence(items(0, 0), 0)).toEqual([]);
  });

  it('says what to add, naming items only on a multi-item quote', () => {
    expect(capacityEvidenceShortText(items(0), 1)).toBe(
      'Add capacity evidence before signing off.',
    );
    expect(capacityEvidenceShortText(items(1, 0), 1)).toBe(
      'Add capacity evidence for Item 2 before signing off.',
    );
    expect(capacityEvidenceShortText(items(0, 0, 0), 1)).toBe(
      'Add capacity evidence for Item 1, Item 2 and Item 3 before signing off.',
    );
    expect(capacityEvidenceShortText(items(1, 2), 2)).toBe(
      'Add at least 2 rows of capacity evidence for Item 1 before signing off.',
    );
    expect(capacityEvidenceShortText(items(1, 1), 1)).toBeNull();
    expect(capacityEvidenceShortText(items(0), 0)).toBeNull();
  });

  it('refuses only an approval', () => {
    expect(capacityEvidenceErrors('approved', items(0), 1).map((e) => e.code)).toEqual([
      'CAPACITY_EVIDENCE_REQUIRED',
    ]);
    expect(capacityEvidenceErrors('blocked', items(0), 1)).toEqual([]);
    expect(capacityEvidenceErrors(null, items(0), 1)).toEqual([]);
  });
});

describe('planCapacitySignoff with evidence', () => {
  const plan = (
    status: 'approved' | 'blocked' | null,
    rows: number[],
    minPerItem: number,
    note?: string,
  ) =>
    planCapacitySignoff(scheduler, quote, { status, note }, null, {
      items: items(...rows),
      minPerItem,
    });
  const codes = (p: ReturnType<typeof plan>) => (p.ok ? [] : p.errors.map((e) => e.code));

  it('approving needs one evidence row per item (the seed)', () => {
    expect(codes(plan('approved', [0], 1))).toEqual(['CAPACITY_EVIDENCE_REQUIRED']);
    expect(plan('approved', [1], 1)).toMatchObject({ ok: true, status: 'approved' });
    expect(plan('approved', [2], 1)).toMatchObject({ ok: true, status: 'approved' });
  });

  it('every item, on a multi-item quote', () => {
    const short = plan('approved', [2, 0], 1);
    expect(codes(short)).toEqual(['CAPACITY_EVIDENCE_REQUIRED']);
    expect(!short.ok && short.errors[0]).toMatchObject({
      message: 'Add capacity evidence for Item 2 before signing off.',
      field: 'status',
    });
    expect(plan('approved', [1, 1, 1], 1).ok).toBe(true);
  });

  it('a minimum of 2 counts 0, 1 and 2 rows', () => {
    expect(codes(plan('approved', [0, 2], 2))).toEqual(['CAPACITY_EVIDENCE_REQUIRED']);
    expect(codes(plan('approved', [1, 2], 2))).toEqual(['CAPACITY_EVIDENCE_REQUIRED']);
    expect(plan('approved', [2, 2], 2).ok).toBe(true);
  });

  it('a block with its note needs no evidence; so does clearing', () => {
    expect(plan('blocked', [0, 0], 1, 'Line 4 is full')).toMatchObject({
      ok: true,
      status: 'blocked',
    });
    expect(codes(plan('blocked', [0], 1))).toEqual(['NOTE_REQUIRED']);
    expect(plan(null, [0], 1)).toMatchObject({ ok: true, status: null });
  });

  it('0 restores the rule before FB-44 (and so does no evidence argument)', () => {
    expect(plan('approved', [0, 0], 0)).toMatchObject({ ok: true, status: 'approved' });
    expect(planCapacitySignoff(scheduler, quote, { status: 'approved' }).ok).toBe(true);
  });

  it('still refuses anyone but the assigned scheduler first', () => {
    const other = planCapacitySignoff(
      makeActor('ProductionScheduler'),
      quote,
      { status: 'approved' },
      null,
      { items: items(0), minPerItem: 1 },
    );
    expect(codes(other)).toEqual(['NOT_PERMITTED']);
  });
});
