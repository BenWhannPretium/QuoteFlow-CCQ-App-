import { describe, expect, it } from 'vitest';

import {
  SF_OPPORTUNITY_RECORD_TYPES_SEED,
  parseSfOpportunityRecordTypes,
  sfOpportunityRecordTypesSchema,
} from './sf-record-types';

// FB-39 (N1203-14, provisional): which Salesforce opportunity record types the intake offers.
describe('salesforce_opportunity_record_types', () => {
  it('is seeded empty: every type is offered', () => {
    expect(SF_OPPORTUNITY_RECORD_TYPES_SEED).toEqual([]);
    expect(parseSfOpportunityRecordTypes(SF_OPPORTUNITY_RECORD_TYPES_SEED)).toEqual([]);
  });

  it('the Admin stores distinct, non-empty names', () => {
    expect(sfOpportunityRecordTypesSchema.parse(['New Product Development', ' Tooling '])).toEqual([
      'New Product Development',
      'Tooling',
    ]);
    expect(sfOpportunityRecordTypesSchema.safeParse(['']).success).toBe(false);
    expect(sfOpportunityRecordTypesSchema.safeParse(['  ']).success).toBe(false);
    const dup = sfOpportunityRecordTypesSchema.safeParse(['Stock', 'stock']);
    expect(dup.success).toBe(false);
    expect(dup.error?.issues[0]?.message).toBe('Each record type name once');
    expect(sfOpportunityRecordTypesSchema.safeParse('Stock').success).toBe(false);
    expect(sfOpportunityRecordTypesSchema.safeParse([1]).success).toBe(false);
  });

  it('reads anything unreadable as empty, so a bad value never hides every opportunity', () => {
    for (const bad of [null, undefined, 'Stock', 7, { names: ['Stock'] }]) {
      expect(parseSfOpportunityRecordTypes(bad)).toEqual([]);
    }
    expect(parseSfOpportunityRecordTypes([' Stock ', 'stock', '', 3, 'Tooling'])).toEqual([
      'Stock',
      'Tooling',
    ]);
  });
});
