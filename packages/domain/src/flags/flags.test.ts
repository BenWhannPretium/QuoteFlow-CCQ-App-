import { describe, expect, it } from 'vitest';

import {
  defaultPriceBasis,
  FLAGGED_ANSWER_PLACES,
  FLAGGED_ANSWERS_SEED,
  flaggedAnswersEnabled,
  flaggedAnswersFor,
  flaggedAnswersOn,
  flaggedAnswersSchema,
  parseFlaggedAnswers,
  parseIntakePriceBasisDefault,
  type FlaggedAnswerRule,
} from './index';

const on = { enabled: true, rules: FLAGGED_ANSWERS_SEED, readsCommercialFields: true };

describe('FB-58 flagged answers: the rule', () => {
  it('raises the delivered-pricing flag for a delivered price basis', () => {
    const flags = flaggedAnswersFor({ priceBasis: 'DELIVERED' }, on);
    expect(flags).toEqual([
      expect.objectContaining({
        id: 'delivered_pricing',
        field: 'price_basis',
        answer: 'DELIVERED',
        listKey: 'price_basis',
        itemNo: null,
        severity: 'warning',
        label: 'Delivered pricing requested: check the freight before quoting',
      }),
    ]);
  });

  it('raises nothing for another answer or no answer', () => {
    expect(flaggedAnswersFor({ priceBasis: 'FOB_PLANT' }, on)).toEqual([]);
    expect(flaggedAnswersFor({ priceBasis: null }, on)).toEqual([]);
    expect(flaggedAnswersFor({}, on)).toEqual([]);
    expect(flaggedAnswersFor({ priceBasis: '' }, on)).toEqual([]);
  });

  it('raises nothing while the switch is off', () => {
    expect(flaggedAnswersFor({ priceBasis: 'DELIVERED' }, { ...on, enabled: false })).toEqual([]);
    expect(flaggedAnswersEnabled(false)).toBe(false);
    expect(flaggedAnswersEnabled('true')).toBe(false);
    expect(flaggedAnswersEnabled(undefined)).toBe(false);
    expect(flaggedAnswersEnabled(true)).toBe(true);
  });

  it('several rules, several answers, yes/no fields and item fields', () => {
    const rules: FlaggedAnswerRule[] = [
      ...FLAGGED_ANSWERS_SEED,
      {
        id: 'dunnage',
        field: 'returnable_dunnage',
        answers: ['true'],
        label: 'Returnable dunnage',
        help: '',
        severity: 'notice',
        showOn: ['engineering'],
      },
      {
        id: 'pack',
        field: 'packaging_type',
        answers: ['OTHER', 'SOLDIER_PACK'],
        label: 'Unusual pack-out',
        help: '',
        severity: 'notice',
        showOn: ['engineering', 'quote_header'],
      },
    ];
    const flags = flaggedAnswersFor(
      {
        priceBasis: 'DELIVERED',
        returnableDunnage: true,
        items: [
          { itemNo: 2, packagingType: 'SOLDIER_PACK' },
          { itemNo: 1, packagingType: 'OTHER' },
          { itemNo: 3, packagingType: 'BULK' },
        ],
      },
      { ...on, rules },
    );
    expect(flags.map((f) => [f.id, f.answer, f.itemNo])).toEqual([
      ['delivered_pricing', 'DELIVERED', null],
      ['dunnage', 'true', null],
      ['pack', 'OTHER', 1],
      ['pack', 'SOLDIER_PACK', 2],
    ]);
    expect(flaggedAnswersFor({ returnableDunnage: false }, { ...on, rules })).toEqual([]);
  });

  it('a field not on the allowlist raises nothing (and is refused on save)', () => {
    const bad = [{ ...FLAGGED_ANSWERS_SEED[0]!, field: 'target_price' }];
    expect(flaggedAnswersFor({ priceBasis: 'DELIVERED' }, { ...on, rules: bad })).toEqual([]);
    const parsed = flaggedAnswersSchema.safeParse(bad);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('is not a field a flag can read');
    // The read path never fails on a malformed stored list: it shows no flag.
    expect(parseFlaggedAnswers(bad)).toEqual([]);
    expect(parseFlaggedAnswers('nonsense')).toEqual([]);
  });

  it('refuses a yes/no answer other than true or false, a repeated id, an unknown place', () => {
    const base = FLAGGED_ANSWERS_SEED[0]!;
    expect(
      flaggedAnswersSchema.safeParse([{ ...base, field: 'returnable_dunnage', answers: ['yes'] }])
        .success,
    ).toBe(false);
    expect(flaggedAnswersSchema.safeParse([base, base]).success).toBe(false);
    expect(flaggedAnswersSchema.safeParse([{ ...base, showOn: ['dashboard'] }]).success).toBe(
      false,
    );
    expect(flaggedAnswersSchema.safeParse([...FLAGGED_ANSWERS_SEED]).success).toBe(true);
  });

  it('a reader without commercial fields (Finance) gets no flag on a commercial field', () => {
    // price_basis is commercial in the sensitivity registry (the "price" prefix).
    expect(
      flaggedAnswersFor({ priceBasis: 'DELIVERED' }, { ...on, readsCommercialFields: false }),
    ).toEqual([]);
    const dunnage: FlaggedAnswerRule = {
      id: 'dunnage',
      field: 'returnable_dunnage',
      answers: ['true'],
      label: 'Returnable dunnage',
      help: '',
      severity: 'notice',
      showOn: ['quote_header'],
    };
    expect(
      flaggedAnswersFor(
        { returnableDunnage: true },
        { enabled: true, rules: [dunnage], readsCommercialFields: false },
      ),
    ).toHaveLength(1);
  });

  it('the flags for each place', () => {
    const flags = flaggedAnswersFor({ priceBasis: 'DELIVERED' }, on);
    for (const place of FLAGGED_ANSWER_PLACES) {
      const shown = ['quoting', 'final_review', 'offer_letter'].includes(place);
      expect(flaggedAnswersOn(flags, place)).toHaveLength(shown ? 1 : 0);
    }
  });
});

describe('FB-58 the price basis a new intake starts on', () => {
  const active = ['FOB_PLANT', 'DELIVERED'];
  it('keeps the KAM choice', () => {
    expect(defaultPriceBasis('DELIVERED', 'FOB_PLANT', active)).toBe('DELIVERED');
  });
  it('uses the default only when it is an active code', () => {
    expect(defaultPriceBasis(null, 'FOB_PLANT', active)).toBe('FOB_PLANT');
    expect(defaultPriceBasis(undefined, 'FOB_PLANT', ['DELIVERED'])).toBeNull();
  });
  it('no default (the seed) leaves it blank, as today', () => {
    expect(defaultPriceBasis(null, parseIntakePriceBasisDefault(null), active)).toBeNull();
    expect(parseIntakePriceBasisDefault('not a code!')).toBeNull();
    expect(parseIntakePriceBasisDefault('FOB_PLANT')).toBe('FOB_PLANT');
  });
});
