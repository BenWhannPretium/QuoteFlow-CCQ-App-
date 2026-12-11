import { describe, expect, it } from 'vitest';

import {
  FLEXIBLE_PACK_OUT_MESSAGE,
  FLEXIBLE_PACK_OUT_REQUIREMENT_KEY,
  flexiblePackagingCodes,
  flexiblePackOutErrors,
  freeTextCodes,
  isFlexiblePackOut,
  OFFER_FLEXIBLE_PACKAGING_TEXT_SEED,
  parseOfferFlexiblePackagingText,
  offerPackagingText,
  packOutOtherNoteErrors,
} from './flexible-pack-out';
import { customValuePicked } from '../intake/intake';
import { REQUIREMENT_LABELS } from '../workflow/requirement-labels';

// The seeded packaging_type list, as the value list returns it (FB-59 adds FLEXIBLE).
const PACKAGING = [
  { code: 'BULK', meta: {} },
  { code: 'BAGGED', meta: {} },
  { code: 'OTHER', meta: { freeText: true } },
  { code: 'FLEXIBLE', meta: { freeText: true, flexible: true } },
];
const FLEX = flexiblePackagingCodes(PACKAGING);

describe('FB-59: customer accepts several', () => {
  it('reads the flexible codes from the list meta, and only those', () => {
    expect(FLEX).toEqual(['FLEXIBLE']);
    expect(flexiblePackagingCodes([{ code: 'X' }, { code: 'Y', meta: null }])).toEqual([]);
    expect(isFlexiblePackOut('FLEXIBLE', FLEX)).toBe(true);
    expect(isFlexiblePackOut('OTHER', FLEX)).toBe(false);
    expect(isFlexiblePackOut(null, FLEX)).toBe(false);
  });

  it('the offer letter promises no pack-out for it, and the label for any other', () => {
    const label = (c: string | null | undefined) => (c ? `label:${c}` : null);
    expect(offerPackagingText('FLEXIBLE', PACKAGING, label)).toBe(
      OFFER_FLEXIBLE_PACKAGING_TEXT_SEED,
    );
    expect(offerPackagingText('FLEXIBLE', PACKAGING, label, 'Packed as Engineering confirms')).toBe(
      'Packed as Engineering confirms',
    );
    expect(offerPackagingText('BAGGED', PACKAGING, label)).toBe('label:BAGGED');
    expect(offerPackagingText(null, PACKAGING, label)).toBeNull();
  });

  it('the wording is a setting: a blank or malformed value falls back to the seed', () => {
    expect(parseOfferFlexiblePackagingText('  Per Engineering  ')).toBe('Per Engineering');
    expect(parseOfferFlexiblePackagingText('')).toBe(OFFER_FLEXIBLE_PACKAGING_TEXT_SEED);
    expect(parseOfferFlexiblePackagingText(null)).toBe(OFFER_FLEXIBLE_PACKAGING_TEXT_SEED);
    expect(parseOfferFlexiblePackagingText('x'.repeat(121))).toBe(
      OFFER_FLEXIBLE_PACKAGING_TEXT_SEED,
    );
  });

  it('needs the list of ways at intake, as Other does (meta freeText)', () => {
    const config = {
      customCodes: { packaging_type: freeTextCodes(PACKAGING) },
      componentFollowUps: {},
    } as unknown as Parameters<typeof customValuePicked>[1];
    expect(customValuePicked({ packaging_type: 'FLEXIBLE' }, config, 'packaging_type')).toBe(true);
    expect(customValuePicked({ packaging_type: 'BULK' }, config, 'packaging_type')).toBe(false);
  });

  it('asks Engineering for the pack method on a quote without items', () => {
    const errors = flexiblePackOutErrors({ packaging_type: 'FLEXIBLE' }, FLEX);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe(FLEXIBLE_PACK_OUT_MESSAGE);
    expect(errors[0]!.field).toBe(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    expect(REQUIREMENT_LABELS[FLEXIBLE_PACK_OUT_REQUIREMENT_KEY]).toBeTruthy();
    expect(flexiblePackOutErrors({ packaging_type: 'FLEXIBLE', pack_method: 'BAG' }, FLEX)).toEqual(
      [],
    );
  });

  it('changes nothing for any other pack-out, or when no code is flexible', () => {
    expect(flexiblePackOutErrors({ packaging_type: 'BULK' }, FLEX)).toEqual([]);
    expect(flexiblePackOutErrors({ packaging_type: 'OTHER' }, FLEX)).toEqual([]);
    expect(flexiblePackOutErrors({ packaging_type: 'FLEXIBLE' }, [])).toEqual([]);
  });

  it('reads each item on its own and names the item when there are several', () => {
    const fields = {
      items: [
        { item_no: 1, label: 'Jar', intake_packaging_type: 'FLEXIBLE' },
        { item_no: 2, label: 'Lid', intake_packaging_type: 'FLEXIBLE', pack_method: 'TRAY' },
        { item_no: 3, label: 'Cap', intake_packaging_type: 'BULK' },
      ],
    };
    const errors = flexiblePackOutErrors(fields, FLEX);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('Jar');
    expect(errors[0]!.message).toContain(FLEXIBLE_PACK_OUT_MESSAGE);

    const one = flexiblePackOutErrors(
      { items: [{ item_no: 1, intake_packaging_type: 'FLEXIBLE', pack_method: '' }] },
      FLEX,
    );
    expect(one.map((e) => e.message)).toEqual([FLEXIBLE_PACK_OUT_MESSAGE]);
  });
});

describe('FB-59: Engineering Other pack method or pallet needs words', () => {
  const freeText = { packMethods: ['OTHER'], palletTypes: ['OTHER'] };

  it('asks for the special-packaging note when Other is picked', () => {
    expect(packOutOtherNoteErrors({ packMethod: 'OTHER' }, freeText)[0]!.message).toBe(
      'Say what the other pack method is in "Special packaging"',
    );
    expect(packOutOtherNoteErrors({ palletType: 'OTHER' }, freeText)[0]!.message).toBe(
      'Say what the other pallet is in "Special packaging"',
    );
    const both = packOutOtherNoteErrors({ packMethod: 'OTHER', palletType: 'OTHER' }, freeText);
    expect(both).toHaveLength(1);
    expect(both[0]!.message).toContain('pack method and pallet');
    expect(both[0]!.field).toBe('specialPackagingNote');
  });

  it('is satisfied by a note, and silent for a listed choice', () => {
    expect(
      packOutOtherNoteErrors({ packMethod: 'OTHER', specialPackagingNote: 'Gaylord' }, freeText),
    ).toEqual([]);
    expect(
      packOutOtherNoteErrors({ packMethod: 'OTHER', specialPackagingNote: '   ' }, freeText),
    ).toHaveLength(1);
    expect(packOutOtherNoteErrors({ packMethod: 'BAG', palletType: 'GMA' }, freeText)).toEqual([]);
    expect(
      packOutOtherNoteErrors({ packMethod: 'OTHER' }, { packMethods: [], palletTypes: [] }),
    ).toEqual([]);
  });
});
