import {
  REQUOTE_COPY_CAPACITY_EVIDENCE,
  REQUOTE_COPY_ENG_COST_LINE,
  REQUOTE_COPY_ENG_REVIEW,
  REQUOTE_NEVER_COPY_CAPACITY_EVIDENCE,
  REQUOTE_NEVER_COPY_ENG_COST_LINE,
  REQUOTE_NEVER_COPY_ENG_REVIEW,
} from '@ccq/domain';
import { getTableColumns, type Table } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { capacityEvidence, engCostLine, engReview } from '../schema/index';

/**
 * FB-62 guard: every column of the three tables an "unchanged" re-quote copies is either in the copy
 * list or in the never-copied list (not both). A new engineering or capacity column fails here until it
 * is placed in one of them, in `packages/domain/src/outcome/requote-unchanged.ts`.
 */
const cases: [string, Table, readonly string[], readonly string[]][] = [
  ['eng_review', engReview, REQUOTE_COPY_ENG_REVIEW, REQUOTE_NEVER_COPY_ENG_REVIEW],
  ['eng_cost_line', engCostLine, REQUOTE_COPY_ENG_COST_LINE, REQUOTE_NEVER_COPY_ENG_COST_LINE],
  [
    'capacity_evidence',
    capacityEvidence,
    REQUOTE_COPY_CAPACITY_EVIDENCE,
    REQUOTE_NEVER_COPY_CAPACITY_EVIDENCE,
  ],
];

describe('FB-62 the re-quote copy lists cover every column', () => {
  it.each(cases)('%s', (_name, table, copy, never) => {
    const columns = Object.keys(getTableColumns(table)).sort();
    expect([...copy, ...never].sort()).toEqual(columns);
    expect(copy.filter((c) => never.includes(c))).toEqual([]);
  });

  it('never copies the capacity sign-off', () => {
    for (const c of ['capacitySignoffStatus', 'capacitySignoffBy', 'capacitySignoffAt']) {
      expect(REQUOTE_COPY_ENG_REVIEW).not.toContain(c);
    }
  });
});
