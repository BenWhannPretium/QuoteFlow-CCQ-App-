import { describe, expect, it } from 'vitest';

import { parseColorMatchFormUrl } from './colour';
import { intakeConfigFromSources } from './config-sources';
import {
  colorIssues,
  drawingOrSpecStatus,
  evaluateIntake,
  inapplicableIntakeFields,
  retiredColor,
} from './intake';
import { isItemField, ITEM_VALUE_FIELDS } from './items';
import { requoteItems } from '../outcome/requote';

/**
 * FB-48 (N1209-01 to N1209-04): "Colour is added to the resin", the two-choice colour list, the like item
 * (required for an in-house colour) and the colour match form link. Synthetic values only.
 */

const NOW = new Date('2026-12-10T15:00:00Z');
const settings = {
  intake_required_fields: [{ field: 'sf_opportunity_id', op: 'present' }],
  intake_volume_placeholder: { values: [], roundMultiple: null },
  intake_default_request_class: 'CCQ',
  intake_allowed_request_classes: ['CCQ'],
  intake_redirect_message: 'Elsewhere.',
};
/** The FB-48 list: In-house (needs a like item) and Custom (needs a description). */
const COLOR_LIST = [
  { code: 'IN_HOUSE', meta: { likeItem: true } },
  { code: 'CUSTOM', meta: { freeText: true } },
];
const config = (lists: Record<string, { code: string; meta: unknown }[]> = {}) =>
  intakeConfigFromSources({ settings, lists: { color_type: COLOR_LIST, ...lists } });
const base = {
  sf_opportunity_id: '006SYN000000000001',
  customer: { status: 'existing', sf_account_id: '001SYN000000000001', name: 'Synthetic Co' },
  request_class: 'CCQ',
  has_drawing_attachment: true,
};
const blocking = (values: Record<string, unknown>) =>
  evaluateIntake({ ...base, ...values }, config(), NOW).blocking.map((b) => `${b.code}:${b.field}`);

describe('FB-48 colour added and the colour choice (N1209-01, N1209-02)', () => {
  it('reads the in-house colour from the list meta (config, not code)', () => {
    expect(config().likeItemColorCodes).toEqual(['IN_HOUSE']);
    expect(intakeConfigFromSources({ settings, lists: {} }).likeItemColorCodes).toEqual([]);
  });

  it('ticked with no colour blocks; a clear box needs no colour', () => {
    expect(blocking({ color_added: true })).toEqual(['MISSING_FIELD:color_type']);
    expect(blocking({ color_added: false })).toEqual([]);
    expect(blocking({})).toEqual([]);
  });

  it('a custom colour keeps its description rule', () => {
    expect(blocking({ color_added: true, color_type: 'CUSTOM' })).toEqual([
      'MISSING_FIELD:color_description',
    ]);
    expect(
      blocking({ color_added: true, color_type: 'CUSTOM', color_description: 'Pantone blue' }),
    ).toEqual([]);
  });

  it('unticking clears the colour and its description, never the like item', () => {
    const cleared = inapplicableIntakeFields(
      { color_added: false, color_type: 'IN_HOUSE', like_item_ref: 'SYN-0001' },
      config(),
    );
    expect(cleared).toEqual(expect.arrayContaining(['color_type', 'color_description']));
    expect(cleared).not.toContain('like_item_ref');
    expect(
      inapplicableIntakeFields({ color_added: true, color_type: 'IN_HOUSE' }, config()),
    ).not.toContain('color_type');
  });

  it('a retired colour on an old item is kept and never blocks (its box was never asked)', () => {
    const old = { color_type: 'NATURAL' };
    expect(retiredColor(old, config())).toBe(true);
    expect(inapplicableIntakeFields(old, config())).not.toContain('color_type');
    // A rework keeps the code it already holds (`keep`), so the list check passes too.
    expect(
      evaluateIntake({ ...base, ...old }, config(), NOW, { color_type: ['NATURAL'] }).blocking,
    ).toEqual([]);
    // Without the active codes nothing is called retired.
    expect(retiredColor(old, intakeConfigFromSources({ settings, lists: {} }))).toBe(false);
  });

  it('"colour not added" answers the minimum spec colour; ticked with none does not', () => {
    const min = { ...config(), minSpecFields: ['color' as const] };
    expect(drawingOrSpecStatus({}, min).missing).toEqual([]);
    expect(drawingOrSpecStatus({ color_added: true }, min).missing).toEqual(['color_type']);
    expect(drawingOrSpecStatus({ color_added: true, color_type: 'CUSTOM' }, min).missing).toEqual(
      [],
    );
  });

  it('no "Engineering may ask" nudge for the colour while no colour is added', () => {
    const warnings = (values: Record<string, unknown>) =>
      evaluateIntake({ ...base, ...values }, config(), NOW).warnings.map((w) => w.field);
    expect(warnings({})).not.toContain('color_type');
  });
});

describe('FB-48 like item (N1209-03)', () => {
  it('in-house colour with no like item blocks; given, it passes', () => {
    expect(blocking({ color_added: true, color_type: 'IN_HOUSE' })).toEqual([
      'MISSING_FIELD:like_item_ref',
    ]);
    expect(
      blocking({ color_added: true, color_type: 'IN_HOUSE', like_item_ref: 'SYN-0001' }),
    ).toEqual([]);
    expect(blocking({ color_added: true, color_type: 'IN_HOUSE', like_item_ref: '  ' })).toEqual([
      'MISSING_FIELD:like_item_ref',
    ]);
  });

  it('optional otherwise, and at most 60 characters', () => {
    expect(blocking({ like_item_ref: 'SYN-0001' })).toEqual([]);
    expect(colorIssues({ like_item_ref: 'x'.repeat(61) }, config()).map((i) => i.code)).toEqual([
      'INVALID_VALUE',
    ]);
    expect(colorIssues({ like_item_ref: 'x'.repeat(60) }, config())).toEqual([]);
  });

  it('is an item field, copied by a re-quote', () => {
    expect(ITEM_VALUE_FIELDS).toEqual(expect.arrayContaining(['color_added', 'like_item_ref']));
    expect(isItemField('like_item_ref')).toBe(true);
    const [copy] = requoteItems(
      [
        {
          key: 'old',
          ownDrawingIds: [],
          linkedDrawingIds: [],
          fields: { colorAdded: true, colorType: 'IN_HOUSE', likeItemRef: 'SYN-0001' },
        },
      ],
      () => 'new',
    );
    expect(copy).toMatchObject({
      colorAdded: true,
      colorType: 'IN_HOUSE',
      likeItemRef: 'SYN-0001',
    });
  });

  it('a multi-item intake names the item that misses its like item', () => {
    const issues = evaluateIntake(
      {
        ...base,
        items: [
          { label: 'A', color_added: false },
          { label: 'B', color_added: true, color_type: 'IN_HOUSE' },
        ],
      },
      config(),
      NOW,
    ).blocking;
    expect(issues).toEqual([
      expect.objectContaining({ code: 'MISSING_FIELD', field: 'like_item_ref', item: 2 }),
    ]);
  });
});

describe('FB-48 colour match form link (N1209-04)', () => {
  it('is empty or an https URL', () => {
    expect(parseColorMatchFormUrl('')).toBe('');
    expect(parseColorMatchFormUrl(null)).toBe('');
    expect(parseColorMatchFormUrl(' https://portal.example.test/colour ')).toBe(
      'https://portal.example.test/colour',
    );
    expect(() => parseColorMatchFormUrl('http://portal.example.test')).toThrow();
    expect(() => parseColorMatchFormUrl('javascript:alert(1)')).toThrow();
    expect(() => parseColorMatchFormUrl(42)).toThrow();
  });
});
