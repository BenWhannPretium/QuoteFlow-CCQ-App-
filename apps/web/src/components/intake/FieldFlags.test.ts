import { FLAGGABLE_INTAKE_FIELDS } from '@ccq/domain';
import { describe, expect, it } from 'vitest';

import { ITEM_FLAG_FIELDS, withFieldFlags } from './FieldFlags';
import { INTAKE_FACT_FLAG_KEYS } from './IntakeFacts';
import { FIELD_META } from '../../intake/model';

/** FB-38 (N1203-10): the intake summary's flaggable rows point at fields the server accepts. */
describe('FB-38 flag a field: the summary rows', () => {
  it('every flaggable row names a field the server accepts, with a wizard label and step', () => {
    for (const [row, field] of Object.entries(INTAKE_FACT_FLAG_KEYS)) {
      expect(FLAGGABLE_INTAKE_FIELDS[field], `${row} -> ${field}`).toBeDefined();
      expect(FIELD_META[field], field).toBeDefined();
    }
  });

  it('item fields carry the item key; a row with no key or no item is left as it is', () => {
    expect(ITEM_FLAG_FIELDS.has('resin')).toBe(true);
    expect(ITEM_FLAG_FIELDS.has('market')).toBe(false);
    const rows = [
      { label: 'Market', value: 'Food' },
      { label: 'Resin', value: 'HDPE' },
      { label: 'Customer', value: 'Synthetic Co' },
    ];
    const flagged = withFieldFlags(rows, INTAKE_FACT_FLAG_KEYS, ITEM_FLAG_FIELDS, 'item-1');
    expect(flagged.map((r) => typeof r.label)).toEqual(['object', 'object', 'string']);
    const noItem = withFieldFlags(rows, INTAKE_FACT_FLAG_KEYS, ITEM_FLAG_FIELDS, null);
    expect(noItem.map((r) => typeof r.label)).toEqual(['object', 'string', 'string']);
  });
});
