import { z } from 'zod';

import { DomainError } from '../errors';

/**
 * FB-60 (N1210-23, also N1209-11 and N1209-01 to -04): the like-item finder's settings. All provisional.
 *
 * - `like_item_finder_enabled` (seeded on, Ben asked for the finder; Bailey Schmitt to confirm): off = no
 *   finder anywhere and the route answers 409, so intake and the Engineering tab are exactly as before.
 * - `like_item_salesforce_search_enabled` (seeded off; waits on the Salesforce owner and IT): the
 *   Salesforce product search. The live reader's search is not written ("not enabled") until the object
 *   and field mapping are approved, so on the test site this stays off.
 * - `like_item_tolerances`: how close counts as close, a percentage per attribute. PLACEHOLDERS until
 *   Bailey Schmitt and the engineering lead give real ones.
 * - `like_item_pricing_history_keys`: which pricing-history export columns carry the neck, capacity, sizes,
 *   gram weight and mold number. The export as the repo knows it (`exportColumns.ts`) has none of them,
 *   so every list is seeded empty and those attributes are unknown for history rows (waits on Pricing).
 */

export const LIKE_ITEM_FINDER_ENABLED_SETTING = 'like_item_finder_enabled';
export const LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING = 'like_item_salesforce_search_enabled';
export const LIKE_ITEM_TOLERANCES_SETTING = 'like_item_tolerances';
export const LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING = 'like_item_pricing_history_keys';

export const LIKE_ITEM_FINDER_ENABLED_SEED = true;
export const LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SEED = false;

/** The attributes compared by closeness, each with its tolerance in percent of the entered value. */
export const LIKE_ITEM_NUMERIC_ATTRIBUTES = [
  'capacity',
  'heightMm',
  'widthOrDiameterMm',
  'depthMm',
  'gramWeightG',
] as const;
export type LikeItemNumericAttribute = (typeof LIKE_ITEM_NUMERIC_ATTRIBUTES)[number];

export type LikeItemTolerances = Record<LikeItemNumericAttribute, number>;

/** PLACEHOLDERS (provisional): Bailey Schmitt and the engineering lead set the real tolerances. */
export const LIKE_ITEM_TOLERANCES_SEED: LikeItemTolerances = {
  capacity: 5,
  heightMm: 5,
  widthOrDiameterMm: 5,
  depthMm: 5,
  gramWeightG: 10,
};

/** The attributes a pricing-history row may carry in its `fields` (export columns), by name. */
export const LIKE_ITEM_HISTORY_KEY_ATTRIBUTES = [
  'neckFinish',
  'capacity',
  'heightMm',
  'widthOrDiameterMm',
  'depthMm',
  'gramWeightG',
  'moldNumber',
] as const;
export type LikeItemHistoryKeyAttribute = (typeof LIKE_ITEM_HISTORY_KEY_ATTRIBUTES)[number];
export type LikeItemPricingHistoryKeys = Record<LikeItemHistoryKeyAttribute, string[]>;

/** Empty: the export has no such columns as far as the repo knows (waits on Pricing). */
export const LIKE_ITEM_PRICING_HISTORY_KEYS_SEED: LikeItemPricingHistoryKeys = {
  neckFinish: [],
  capacity: [],
  heightMm: [],
  widthOrDiameterMm: [],
  depthMm: [],
  gramWeightG: [],
  moldNumber: [],
};

/** A switch: anything but `true` is off (a missing row is off, so nothing appears by accident). */
export const parseLikeItemSwitch = (input: unknown): boolean => input === true;

const tolerance = z.number().min(0).max(100);
export const likeItemTolerancesSchema = z
  .object({
    capacity: tolerance,
    heightMm: tolerance,
    widthOrDiameterMm: tolerance,
    depthMm: tolerance,
    gramWeightG: tolerance,
  })
  .strict();

/** `like_item_tolerances`: null / undefined → the seed. Throws INVALID_CONFIG when malformed. */
export function parseLikeItemTolerances(input: unknown): LikeItemTolerances {
  if (input === undefined || input === null) return { ...LIKE_ITEM_TOLERANCES_SEED };
  const parsed = likeItemTolerancesSchema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${LIKE_ITEM_TOLERANCES_SETTING}: a percentage from 0 to 100 for each of ${LIKE_ITEM_NUMERIC_ATTRIBUTES.join(', ')}`,
    );
  }
  return parsed.data;
}

const columnNames = z.array(z.string().trim().min(1).max(80)).max(10);
export const likeItemPricingHistoryKeysSchema = z
  .object({
    neckFinish: columnNames,
    capacity: columnNames,
    heightMm: columnNames,
    widthOrDiameterMm: columnNames,
    depthMm: columnNames,
    gramWeightG: columnNames,
    moldNumber: columnNames,
  })
  .strict();

/** `like_item_pricing_history_keys`: null / undefined → the seed (all empty). Throws INVALID_CONFIG when malformed. */
export function parseLikeItemPricingHistoryKeys(input: unknown): LikeItemPricingHistoryKeys {
  if (input === undefined || input === null) {
    return structuredClone(LIKE_ITEM_PRICING_HISTORY_KEYS_SEED);
  }
  const parsed = likeItemPricingHistoryKeysSchema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING}: for each of ${LIKE_ITEM_HISTORY_KEY_ATTRIBUTES.join(', ')}, a list of up to 10 export column names`,
    );
  }
  return parsed.data;
}

/** True when any export column is named for a size attribute (so history rows can be compared by size). */
export const historyHasSizes = (keys: LikeItemPricingHistoryKeys): boolean =>
  (['neckFinish', ...LIKE_ITEM_NUMERIC_ATTRIBUTES] as const).some((k) => keys[k].length > 0);
