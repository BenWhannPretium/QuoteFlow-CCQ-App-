import { z } from 'zod';

/**
 * FB-60 (N1210-23, also N1209-11 and N1209-01 to -04): the like-item finder. A search by item name,
 * item number, description or mold number, and suggestions from what the KAM entered. Suggestions,
 * never decisions: nothing is filled in without a click, and a used suggestion is audited with its source.
 * Sources: the imported pricing-history export (item number, description, plant, request number and the
 * matched attributes; never a customer or a price) and, behind a switch seeded off, a Salesforce product
 * search through the Salesforce reader (a fake only until the Salesforce owner and IT approve the read).
 */

export const LIKE_ITEM_SOURCE_KEYS = ['pricing_history', 'salesforce'] as const;
export const LikeItemSourceKey = z.enum(LIKE_ITEM_SOURCE_KEYS);
export type LikeItemSourceKey = z.infer<typeof LikeItemSourceKey>;

export const LIKE_ITEM_ATTRIBUTE_KEYS = [
  'resin',
  'neckFinish',
  'capacity',
  'heightMm',
  'widthOrDiameterMm',
  'depthMm',
  'gramWeightG',
] as const;
export const LikeItemAttributeKey = z.enum(LIKE_ITEM_ATTRIBUTE_KEYS);

/** The most rows either section returns. */
export const LIKE_ITEM_RESULTS_MAX = 10;

const measure = z.coerce.number().positive().max(100_000).optional();
const code = z.string().trim().max(60).optional();

/** What the KAM (or the engineer, for the item on screen) has entered: the intake item's own fields. */
export const LikeItemSpecsQuery = z.object({
  /** A resin code from the Resin list. A blend or Other is not compared. */
  resin: code,
  neckDiameter: code,
  neckFinishType: code,
  /** As Sales writes it ("16 oz"); read as a capacity only with a unit. */
  containerSize: code,
  heightMm: measure,
  widthOrDiameterMm: measure,
  depthMm: measure,
  gramWeightG: measure,
  limit: z.coerce.number().int().min(1).max(LIKE_ITEM_RESULTS_MAX).default(LIKE_ITEM_RESULTS_MAX),
});

/** GET /api/v1/like-item/search: the typed text (at least two characters) and what was entered. */
export const LikeItemSearchQuery = LikeItemSpecsQuery.extend({
  q: z.string().trim().min(2).max(100),
});
export type LikeItemSearchQuery = z.infer<typeof LikeItemSearchQuery>;

/** GET /api/v1/like-item/suggestions */
export const LikeItemSuggestionsQuery = LikeItemSpecsQuery;
export type LikeItemSuggestionsQuery = z.infer<typeof LikeItemSuggestionsQuery>;

/** One candidate item. No customer, no price, no score or percentage. */
export const LikeItemCandidate = z.object({
  source: LikeItemSourceKey,
  itemNumber: z.string().nullable(),
  description: z.string().nullable(),
  moldNumber: z.string().nullable(),
  plant: z.string().nullable(),
  /** The pricing-history request it came from (ERF / BPR / SPR number). */
  requestNumber: z.string().nullable(),
  /** What "Use this item" copies into the field: the item number, else the description. */
  useValue: z.string(),
  matched: z.array(
    z.object({ attribute: LikeItemAttributeKey, value: z.string(), text: z.string() }),
  ),
  /** Each with this item's value first, then what was entered. */
  differed: z.array(
    z.object({
      attribute: LikeItemAttributeKey,
      candidate: z.string(),
      entered: z.string(),
      text: z.string(),
    }),
  ),
  unknown: z.array(LikeItemAttributeKey),
});
export type LikeItemCandidate = z.infer<typeof LikeItemCandidate>;

/** What the finder could read. */
export const LikeItemSources = z.object({
  /** False until an Admin has imported the pricing-history export: the panel says so. */
  historyImported: z.boolean(),
  /** The history keys name export columns for sizes (`like_item_pricing_history_keys`). */
  historyHasSizes: z.boolean(),
  /** `like_item_salesforce_search_enabled` (seeded off). */
  salesforceEnabled: z.boolean(),
});
export type LikeItemSources = z.infer<typeof LikeItemSources>;

export const LikeItemSearchResponse = z.object({
  sources: LikeItemSources,
  results: z.array(LikeItemCandidate),
});
export type LikeItemSearchResponse = z.infer<typeof LikeItemSearchResponse>;

export const LikeItemSuggestionsResponse = z.object({
  sources: LikeItemSources,
  /** `needs`: too little entered; `message` says what to enter and there are no results. */
  status: z.enum(['needs', 'ok']),
  message: z.string().nullable(),
  missing: z.array(z.string()),
  results: z.array(LikeItemCandidate),
});
export type LikeItemSuggestionsResponse = z.infer<typeof LikeItemSuggestionsResponse>;

/** Where a used suggestion went: the intake item's like item, or Engineering's like-item note. */
export const LIKE_ITEM_TARGET_FIELDS = ['like_item_ref', 'eng_like_item_note'] as const;

export type LikeItemTargetField = (typeof LIKE_ITEM_TARGET_FIELDS)[number];

export const LikeItemUseSection = z.enum(['search', 'suggested']);
export type LikeItemUseSection = z.infer<typeof LikeItemUseSection>;

/** What every "Use this item" audit carries: the item, what was copied, where it came from. */
const likeItemUseFields = {
  itemId: z.uuid().nullable().optional(),
  value: z.string().trim().min(1).max(200),
  source: LikeItemSourceKey,
  section: LikeItemUseSection,
};

/**
 * POST /api/v1/like-item/use (`quote.create`): record (audit) that a suggestion was copied into the
 * intake item's like item, on the caller's own draft. `itemId` is the draft item's key.
 */
export const LikeItemUseBody = z.object({ draftId: z.uuid(), ...likeItemUseFields });
export type LikeItemUseBody = z.infer<typeof LikeItemUseBody>;

/**
 * POST /api/v1/quotes/:quoteNumber/eng-review/like-item-use (`engReview.edit`): the same for
 * Engineering's like-item note. `itemId` is the quote item.
 */
export const LikeItemEngUseBody = z.object(likeItemUseFields);
export type LikeItemEngUseBody = z.infer<typeof LikeItemEngUseBody>;

export const LikeItemUseResponse = z.object({ recorded: z.literal(true) });
export type LikeItemUseResponse = z.infer<typeof LikeItemUseResponse>;
