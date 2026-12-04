import type { IntakeDraftData, PublicConfigResponse } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import {
  evaluateDraft,
  FIELD_META,
  fieldElementId,
  flaggedMarks,
  issueTextIn,
  missingMarks,
  SCOPE_CHANGE_ISSUE,
  submitCheck,
  wizardConfig,
} from './model';

/**
 * FB-38 (N1203-08, N1203-09, N1203-10): Submit is no longer greyed out for missing answers. Pressing it
 * runs `submitCheck`: the same missing set that makes `evaluation.ready` false, plus the rework's scope
 * question. The marks put each missing answer's message, and each flagged field's note, on its field.
 * Synthetic values only.
 */

const entry = (code: string, label: string, meta: Record<string, unknown> = {}) => ({
  code,
  label,
  sort: 10,
  meta,
});
const present = (field: string) => ({ field, op: 'present' });

const config: PublicConfigResponse = {
  stages: [],
  gates: [],
  outcomes: [],
  reasonCodes: [],
  tiers: [],
  retiredValues: {},
  valueLists: {
    request_class: [entry('CCQ', 'CCQ')],
    product_family: [entry('BOTTLE', 'Bottle')],
    component: [entry('CONTAINER', 'Container')],
    market: [entry('FOOD', 'Food')],
    sub_market: [entry('FOOD_SNACKS', 'Snacks & Confections', { market: 'FOOD' })],
    resin: [entry('HDPE', 'HDPE')],
    drawing_status: [entry('HAVE_DRAWING', 'Have drawing', { hasDrawing: true })],
    tooling_funding_model: [entry('NOT_DISCUSSED', 'Not discussed', { defaultAtIntake: true })],
  },
  settings: {
    intake_required_fields: [
      present('sf_opportunity_id'),
      present('customer.name'),
      present('ship_to.city'),
      present('ship_to.state'),
      present('product_family'),
      present('resin'),
      present('est_annual_volume'),
      present('quote_needed_by'),
      present('product_needed_by'),
      present('market'),
      present('sub_market'),
    ],
    intake_volume_placeholder: { values: [], roundMultiple: null },
    intake_default_request_class: 'CCQ',
    intake_allowed_request_classes: ['CCQ'],
    intake_redirect_message: 'Stock stays in the pricing application.',
    intake_min_spec_fields: ['height', 'neck', 'resin', 'color'],
    intake_field_help: {},
    intake_description_template: '{container_size} {product_family}',
  },
};
const cfg = wizardConfig(config)!;
const NOW = new Date('2026-12-03T15:00:00Z');
const address = { line1: '1 Test St', city: 'Testville', state: 'MO', postal: null, country: 'US' };
const ready: IntakeDraftData = {
  sfOpportunityId: '006SYN000000000001',
  customer: { status: 'existing', sfAccountId: '001SYN', name: 'Synthetic Co' },
  shipTo: address,
  shipToDefault: address,
  requestClass: 'CCQ',
  productFamily: 'BOTTLE',
  components: ['CONTAINER'],
  market: 'FOOD',
  subMarket: 'FOOD_SNACKS',
  resin: 'HDPE',
  estAnnualVolume: 500_000,
  quoteNeededBy: '2026-12-15',
  productNeededBy: '2027-03-01',
};
const evaluate = (d: IntakeDraftData) => evaluateDraft(d, cfg, true, {}, NOW);
const notAsked = { asked: false, answer: null };

describe('FB-38: the client check is the evaluation (N1203-08)', () => {
  const drafts: [string, IntakeDraftData][] = [
    ['ready', ready],
    ['no market', { ...ready, market: null, subMarket: null }],
    ['no destination city', { ...ready, shipTo: { ...address, city: null } }],
    ['no volume', { ...ready, estAnnualVolume: null }],
    ['several missing', { ...ready, resin: null, quoteNeededBy: null, productFamily: null }],
    ['an invalid value', { ...ready, estAnnualVolume: -5 }],
  ];

  for (const [name, draft] of drafts) {
    it(`${name}: Submit stops exactly when the evaluation is not ready, on the same issues`, () => {
      const evaluation = evaluate(draft);
      const issues = submitCheck(evaluation, notAsked);
      expect(issues.length === 0).toBe(evaluation.ready);
      expect(issues).toEqual(evaluation.blocking);
    });
  }

  it('a complete intake goes straight to the server', () => {
    expect(submitCheck(evaluate(ready), notAsked)).toEqual([]);
  });
});

describe('FB-38: the scope question is a required answer like any other (N1203-09)', () => {
  it('asked and unanswered, it is first in the summary; answered either way, it is not', () => {
    const evaluation = evaluate(ready);
    expect(submitCheck(evaluation, { asked: true, answer: null })).toEqual([SCOPE_CHANGE_ISSUE]);
    expect(submitCheck(evaluation, { asked: true, answer: false })).toEqual([]);
    expect(submitCheck(evaluation, { asked: true, answer: true })).toEqual([]);
    const missing = evaluate({ ...ready, market: null });
    expect(submitCheck(missing, { asked: true, answer: null })[0]).toBe(SCOPE_CHANGE_ISSUE);
  });

  it('it has a label, lands on the review step, and the summary says it in its own words', () => {
    expect(FIELD_META.scope_changed).toEqual({ label: 'Did the scope change?', step: 4 });
    expect(issueTextIn(ready)(SCOPE_CHANGE_ISSUE)).toBe('Answer “Did the scope change?”');
    expect(missingMarks([SCOPE_CHANGE_ISSUE]).get('intake-scope-changed')).toBe(
      'Answer “Did the scope change?”',
    );
  });
});

describe('FB-38: the marks on each field', () => {
  it('every missing field gets its message, by its element id; an invalid value keeps its own', () => {
    const marks = missingMarks([
      { code: 'MISSING_FIELD', field: 'market', message: 'Market is required' },
      {
        code: 'MISSING_FIELD',
        field: 'est_annual_volume,est_annual_revenue',
        message: 'Volume or revenue is required',
      },
      { code: 'SHIP_TO_REASON_REQUIRED', field: 'ship_to_override_reason', message: 'Say why' },
      { code: 'INVALID_VALUE', field: 'customer_share_pct', message: 'Between 0 and 100' },
    ]);
    expect(Object.fromEntries(marks)).toEqual({
      'intake-market': 'Market is required',
      'intake-est-annual-volume': 'Volume or revenue is required',
      'intake-est-annual-revenue': 'Volume or revenue is required',
      'intake-ship-to-override-reason': 'Say why',
    });
  });

  it('an issue that lists its missing fields marks those fields', () => {
    const marks = missingMarks([
      {
        code: 'MISSING_FIELD',
        field: 'drawing_or_min_spec',
        message: 'A drawing or the minimum spec is needed',
        missing: ['height_mm', 'neck_diameter'],
      },
    ]);
    expect([...marks.keys()]).toEqual(['intake-height-mm', 'intake-neck-diameter']);
  });

  it("flags: the request's always, an item's only while that item is open; two notes join", () => {
    const flags = [
      { fieldKey: 'market', itemKey: null, note: 'Food or Beverage?' },
      { fieldKey: 'resin', itemKey: 'item-1', note: 'Customer-specified?' },
      { fieldKey: 'resin', itemKey: 'item-2', note: 'PET, not HDPE' },
      { fieldKey: 'neck', itemKey: 'item-1', note: 'Which finish?' },
      { fieldKey: 'neck', itemKey: 'item-1', note: 'And the diameter' },
    ];
    expect(Object.fromEntries(flaggedMarks(flags, 'item-1'))).toEqual({
      'intake-market': 'Food or Beverage?',
      'intake-resin': 'Customer-specified?',
      'intake-neck': 'Which finish? · And the diameter',
    });
    expect(Object.fromEntries(flaggedMarks(flags, 'item-2'))).toEqual({
      'intake-market': 'Food or Beverage?',
      'intake-resin': 'PET, not HDPE',
    });
    expect(flaggedMarks(undefined, 'item-1').size).toBe(0);
  });

  it('the groups a flag can name have a label and a step', () => {
    for (const f of ['neck', 'dimensions']) {
      expect(FIELD_META[f]?.step).toBe(3);
      expect(fieldElementId(f)).toBe(`intake-${f}`);
    }
  });
});
