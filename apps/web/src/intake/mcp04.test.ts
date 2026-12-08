import { INTAKE_SOURCE_FIELDS } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import {
  assistedMarks,
  assistedSummary,
  FIELD_META,
  fieldElementId,
  firstAssistedAnswer,
} from './model';

/**
 * MCP-04 (P0-4): the wizard marks the answers an assistant filled (the draft's open sources) by element
 * id, as FB-38 marks flags, and the review step counts them and links to the first. Synthetic values only.
 */

const A = '01890000-0000-7000-8000-00000000a001';
const B = '01890000-0000-7000-8000-00000000b002';
const src = (fieldKey: string, itemKey: string | null, note = 'From the RFQ email, 3 Nov') => ({
  fieldKey,
  itemKey,
  kind: 'email',
  note,
});

describe('MCP-04 assistedMarks', () => {
  it('marks a request field always and an item field only for the open item, by element id', () => {
    const sources = [
      src('market', null),
      src('requested_payment_terms', null, 'Bid file, terms page'),
      src('resin', A, 'Drawing title block'),
      src('neck', B),
    ];
    const marks = assistedMarks(sources, A);
    expect([...marks.keys()]).toEqual([
      'intake-market',
      'intake-requested-payment-terms',
      'intake-resin',
    ]);
    expect(marks.get('intake-resin')).toEqual({ kind: 'email', note: 'Drawing title block' });
    expect([...assistedMarks(sources, B).keys()]).toContain('intake-neck');
    expect([...assistedMarks(sources, undefined).keys()]).toEqual([
      'intake-market',
      'intake-requested-payment-terms',
    ]);
  });

  it('is empty with no sources', () => {
    expect(assistedMarks(undefined, A).size).toBe(0);
    expect(assistedMarks([], A).size).toBe(0);
  });

  it('every source field has a step to go to (FIELD_META), so the review link lands on its field', () => {
    for (const key of Object.keys(INTAKE_SOURCE_FIELDS)) {
      expect(FIELD_META[key]?.step, key).toBeDefined();
      expect(fieldElementId(key)).toMatch(/^intake-[a-z-]+$/);
    }
  });
});

describe('MCP-04 the review step line', () => {
  it('counts the answers in plain words', () => {
    expect(assistedSummary(1)).toBe(
      'Your assistant filled 1 answer. Check them before you submit.',
    );
    expect(assistedSummary(2)).toBe(
      'Your assistant filled 2 answers. Check them before you submit.',
    );
  });

  it('links to the first source: its step, field and item (1-based); a gone item is skipped', () => {
    const items = [{ key: A }, { key: B }];
    expect(firstAssistedAnswer([src('neck', B), src('market', null)], items)).toEqual({
      step: 3,
      field: 'neck',
      item: 2,
    });
    expect(firstAssistedAnswer([src('market', null)], items)).toEqual({
      step: FIELD_META.market!.step,
      field: 'market',
    });
    expect(
      firstAssistedAnswer([src('resin', '01890000-0000-7000-8000-00000000ffff')], items),
    ).toBeNull();
    expect(firstAssistedAnswer([], items)).toBeNull();
  });
});
