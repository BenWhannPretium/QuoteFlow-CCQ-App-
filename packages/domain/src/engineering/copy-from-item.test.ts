import { describe, expect, it } from 'vitest';

import {
  copyFromItem,
  ENG_COPY_FROM_ITEM_ALLOWED,
  ENG_COPY_FROM_ITEM_SEED,
  engCopyFromItemFieldsSchema,
  parseEngCopyFromItemFields,
  planCopyFromItem,
} from './copy-from-item';
import { parseSettingValue } from '../config-admin/settings';

/** FB-43 (N1204-20): "Copy from Item N" on the Solution card (the fields are a provisional setting). */

describe('eng_copy_from_item_fields', () => {
  it('is seeded with plant, machine type and machine platform (the process follows the machine)', () => {
    expect(ENG_COPY_FROM_ITEM_SEED).toEqual(['plant_code', 'machine_type', 'machine_platform']);
    expect(ENG_COPY_FROM_ITEM_ALLOWED).not.toContain('process_type');
  });

  it('accepts Solution card fields only, each once; an empty list is allowed (no button)', () => {
    expect(engCopyFromItemFieldsSchema.safeParse([...ENG_COPY_FROM_ITEM_SEED]).success).toBe(true);
    expect(engCopyFromItemFieldsSchema.safeParse([]).success).toBe(true);
    expect(engCopyFromItemFieldsSchema.safeParse(['process_type']).success).toBe(false);
    expect(engCopyFromItemFieldsSchema.safeParse(['resin']).success).toBe(false);
    expect(engCopyFromItemFieldsSchema.safeParse(['plant_code', 'plant_code']).success).toBe(false);
    expect(engCopyFromItemFieldsSchema.safeParse('plant_code').success).toBe(false);
  });

  it('is validated by the Admin settings API with the same rule', () => {
    expect(parseSettingValue('eng_copy_from_item_fields', ['cavitation'])).toEqual(['cavitation']);
    expect(() => parseSettingValue('eng_copy_from_item_fields', ['market'])).toThrow();
  });

  it('reads a missing row as the seed, and anything unreadable as empty (the button hides)', () => {
    expect(parseEngCopyFromItemFields(undefined)).toEqual(ENG_COPY_FROM_ITEM_SEED);
    expect(parseEngCopyFromItemFields(null)).toEqual([]);
    expect(parseEngCopyFromItemFields([])).toEqual([]);
    expect(parseEngCopyFromItemFields({ plant_code: true })).toEqual([]);
    expect(
      parseEngCopyFromItemFields(['machine_type', 'resin', 'machine_type', 'plant_code']),
    ).toEqual(['machine_type', 'plant_code']);
  });
});

describe('planCopyFromItem / copyFromItem', () => {
  const fields = [...ENG_COPY_FROM_ITEM_SEED];
  const source = { plant_code: 'PLANT_01', machine_type: 'MT_EBM', machine_platform: 'Platform A' };

  it('fills blank fields only, and never changes a field the setting does not list', () => {
    const plan = planCopyFromItem(
      fields,
      { plant_code: '', machine_type: '' },
      {
        ...source,
        cavitation: '8',
      },
    );
    expect(plan).toEqual({
      fill: ['plant_code', 'machine_type', 'machine_platform'],
      overwrite: [],
    });
    expect(copyFromItem(plan, source, false)).toEqual(source);
  });

  it('overwrites a different value only when the engineer confirms', () => {
    const target = { plant_code: 'PLANT_02', machine_type: '', machine_platform: 'Platform A' };
    const plan = planCopyFromItem(fields, target, source);
    expect(plan).toEqual({ fill: ['machine_type'], overwrite: ['plant_code'] });
    expect(copyFromItem(plan, source, false)).toEqual({ machine_type: 'MT_EBM' });
    expect(copyFromItem(plan, source, true)).toEqual({
      machine_type: 'MT_EBM',
      plant_code: 'PLANT_01',
    });
  });

  it('copies nothing the source has blank, and nothing already the same', () => {
    expect(planCopyFromItem(fields, source, source)).toEqual({ fill: [], overwrite: [] });
    expect(planCopyFromItem(fields, {}, { plant_code: '  ', machine_type: null })).toEqual({
      fill: [],
      overwrite: [],
    });
  });

  it('an empty field list copies nothing', () => {
    expect(planCopyFromItem([], {}, source)).toEqual({ fill: [], overwrite: [] });
  });
});
