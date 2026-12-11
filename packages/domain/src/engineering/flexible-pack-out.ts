import { z } from 'zod';

import { DomainError } from '../errors';
import { itemName } from '../intake/items';
import { quoteItemFacts } from '../workflow/item-rules';

/**
 * FB-59 (N1210-20; provisional, waits on Bailey Schmitt and the engineering lead): "Customer accepts several" at intake.
 *
 * A KAM whose customer will take the item packed several ways picks the intake pack-out entry whose list
 * meta says `flexible` (seed: FLEXIBLE, "Customer accepts several") and lists the acceptable ways in the
 * packaging note (required, as for Other). That is not a pack-out: Engineering must choose the pack method
 * it will quote before a forward G2 outcome or the engineer's submission to the lead, as though the KAM had
 * named none. Nothing changes for any other pack-out choice, and the pack-out maths (`pack-out.ts`) is
 * untouched. Pure: the flexible codes come from the `packaging_type` value list.
 */

/** What a missing pack method reports as its field (a key in `REQUIREMENT_LABELS`). */
export const FLEXIBLE_PACK_OUT_REQUIREMENT_KEY = 'pack_method_flexible';
export const FLEXIBLE_PACK_OUT_MESSAGE =
  'Pack-out: the customer accepts several, so choose the pack method you will quote';

/** The Engineering product fact that carries the KAM's "Customer accepts several" and its note. */
export const FLEXIBLE_PACK_OUT_FACT_KEY = 'pack_out_flexible';

/** The `packaging_type` codes whose meta marks them flexible ("Customer accepts several"). */
export function flexiblePackagingCodes(
  entries: readonly { code: string; meta?: unknown }[],
): string[] {
  return entries
    .filter((e) => {
      const meta = e.meta as { flexible?: unknown } | null | undefined;
      return meta?.flexible === true;
    })
    .map((e) => e.code);
}

/**
 * What the offer letter's Packaging row says for "Customer accepts several" (the KAM's list is internal).
 * Letter wording, so a setting (provisional, seeded below); the seed is used when it is missing or blank.
 */
export const OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING = 'offer_letter_flexible_packaging_text';
export const OFFER_FLEXIBLE_PACKAGING_TEXT_SEED = 'To be confirmed with Engineering';
export const offerFlexiblePackagingTextSchema = z.string().trim().min(1).max(120);

/** The stored wording, or the seed when it is missing or not a usable sentence. */
export function parseOfferFlexiblePackagingText(value: unknown): string {
  const parsed = offerFlexiblePackagingTextSchema.safeParse(value);
  return parsed.success ? parsed.data : OFFER_FLEXIBLE_PACKAGING_TEXT_SEED;
}

/**
 * The offer letter's Packaging row: `flexibleText` (the setting) for a flexible pack-out, otherwise the
 * list label (`label`, the caller's value-list lookup).
 */
export function offerPackagingText(
  packagingType: string | null | undefined,
  entries: readonly { code: string; meta?: unknown }[],
  label: (code: string | null | undefined) => string | null,
  flexibleText: string = OFFER_FLEXIBLE_PACKAGING_TEXT_SEED,
): string | null {
  return isFlexiblePackOut(packagingType, flexiblePackagingCodes(entries))
    ? flexibleText
    : label(packagingType);
}

/** Is this intake pack-out the "customer accepts several" choice (not a real pack-out)? */
export function isFlexiblePackOut(
  packagingType: string | null | undefined,
  flexibleCodes: readonly string[],
): boolean {
  return typeof packagingType === 'string' && flexibleCodes.includes(packagingType);
}

const blank = (v: unknown) => v === null || v === undefined || v === '';

/**
 * The pack method Engineering still owes: per item (its intake pack-out is `intake_packaging_type` on the
 * item facts) or, for a quote without items, the quote's own `packaging_type` and `pack_method`. `fields`
 * are the quote's decision fields (snake_case, as the gate rules read them).
 */
export function flexiblePackOutErrors(
  fields: Readonly<Record<string, unknown>>,
  flexibleCodes: readonly string[],
): DomainError[] {
  if (flexibleCodes.length === 0) return [];
  const items = quoteItemFacts(fields);
  if (items) {
    return items
      .filter(
        (item) =>
          isFlexiblePackOut(item.intake_packaging_type as string | null, flexibleCodes) &&
          blank(item.pack_method),
      )
      .map(
        (item) =>
          new DomainError(
            'MISSING_FIELD',
            items.length > 1
              ? `${itemName(item.item_no, item.label)}: ${FLEXIBLE_PACK_OUT_MESSAGE}`
              : FLEXIBLE_PACK_OUT_MESSAGE,
            FLEXIBLE_PACK_OUT_REQUIREMENT_KEY,
          ),
      );
  }
  return isFlexiblePackOut(fields.packaging_type as string | null, flexibleCodes) &&
    blank(fields.pack_method)
    ? [
        new DomainError(
          'MISSING_FIELD',
          FLEXIBLE_PACK_OUT_MESSAGE,
          FLEXIBLE_PACK_OUT_REQUIREMENT_KEY,
        ),
      ]
    : [];
}

/**
 * FB-59 (N1210-20): Engineering's "Other" pack method or pallet type (list meta `freeText`) asks for words,
 * in the existing special-packaging note (300 characters, the pack-out card's only note), so no column is
 * added. The codes come from the `pack_method` and `pallet_type` value lists.
 */
export function packOutOtherNoteErrors(
  values: {
    packMethod?: string | null;
    palletType?: string | null;
    specialPackagingNote?: string | null;
  },
  freeText: { packMethods: readonly string[]; palletTypes: readonly string[] },
): DomainError[] {
  if (!blank(values.specialPackagingNote?.trim())) return [];
  const method =
    typeof values.packMethod === 'string' && freeText.packMethods.includes(values.packMethod);
  const pallet =
    typeof values.palletType === 'string' && freeText.palletTypes.includes(values.palletType);
  if (!method && !pallet) return [];
  const what = method && pallet ? 'pack method and pallet' : method ? 'pack method' : 'pallet';
  return [
    new DomainError(
      'MISSING_FIELD',
      `Say what the other ${what} is in "Special packaging"`,
      'specialPackagingNote',
    ),
  ];
}

/** The codes of a value list whose meta says `freeText` (an "Other" that needs words). */
export function freeTextCodes(entries: readonly { code: string; meta?: unknown }[]): string[] {
  return entries
    .filter((e) => (e.meta as { freeText?: unknown } | null | undefined)?.freeText === true)
    .map((e) => e.code);
}
