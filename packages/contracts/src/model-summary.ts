import { z } from 'zod';

/**
 * FB-14 (F-031 summary half, D-013): the one-page summary of an uploaded costing or payback model,
 * read from the workbook's cached cell values at upload. Read-only: QuoteFlow never recomputes or edits
 * a figure. Errors, blanks and negatives are shown as the workbook holds them, with advisory warnings.
 */

export const ModelSummaryStatus = z.enum([
  'complete',
  'partial',
  'unavailable',
  'not_configured',
  /** No summary was read for this version (uploaded before FB-14, or a metadata-only row). */
  'none',
]);
export type ModelSummaryStatus = z.infer<typeof ModelSummaryStatus>;

export const ModelSummaryFieldView = z.object({
  key: z.string(),
  label: z.string(),
  unit: z.enum([
    'usd',
    'units',
    'years',
    'percent',
    'count',
    'text',
    // FB-20: a price per piece or per 1,000 pieces (the offer letter's fields).
    'usd_per_unit',
    'usd_per_1000',
  ]),
  /** FB-20: the quote item the figure belongs to; null = the whole quote. */
  itemNo: z.number().int().nullable().default(null),
  /** FB-40: the variant column the figure was read from (B, C, ...); null for a map's own field. */
  variantCol: z.string().nullable().default(null),
  /** FB-40: that column's label (the map's label row). */
  variantLabel: z.string().nullable().default(null),
  type: z.enum(['number', 'text', 'date']),
  /** Where it was read (shown on hover / for an Admin checking the map). */
  sheet: z.string(),
  ref: z.string(),
  definedName: z.string().nullable(),
  state: z.enum([
    'ok',
    'blank',
    'error',
    'not_calculated',
    'not_found',
    'wrong_type',
    'out_of_range',
  ]),
  number: z.number().nullable(),
  /** Text, an Excel error code, or what a number field held instead. */
  text: z.string().nullable(),
  /** ISO date (yyyy-mm-dd) for a date field. */
  date: z.string().nullable(),
  headline: z.boolean(),
  /** The cell mapping is a proposal awaiting the template owner. */
  proposed: z.boolean(),
});
export type ModelSummaryFieldView = z.infer<typeof ModelSummaryFieldView>;

export const ModelSummaryWarningView = z.object({
  code: z.string(),
  fieldKey: z.string().nullable(),
  message: z.string(),
});
export type ModelSummaryWarningView = z.infer<typeof ModelSummaryWarningView>;

export const ModelSummaryView = z.object({
  attachmentId: z.uuid(),
  kind: z.enum(['cost_model', 'roi_model', 'price_table']),
  version: z.number().int(),
  fileName: z.string(),
  uploadedByName: z.string().nullable(),
  uploadedAt: z.string(),
  status: ModelSummaryStatus,
  reason: z.string().nullable(),
  /** Why there is no (complete) summary, in plain words; null when complete or partial. */
  reasonText: z.string().nullable(),
  templateId: z.string().nullable(),
  templateLabel: z.string().nullable(),
  /** The map was provisional when the summary was read. */
  mapProvisional: z.boolean().nullable(),
  extractedAt: z.string().nullable(),
  /** FB-40: which read of this version is shown (1 at upload; 2, 3, ... after "Read the workbook again"). */
  readNo: z.number().int().nullable().default(null),
  /** FB-40: the caller may read this version again now (shown when the status is not complete). */
  canReadAgain: z.boolean().default(false),
  fields: z.array(ModelSummaryFieldView),
  warnings: z.array(ModelSummaryWarningView),
});
export type ModelSummaryView = z.infer<typeof ModelSummaryView>;

/** FB-40 (N1204-01): one variant column of the costing workbook (`Summary` B to P). */
export const CostingVariantView = z.object({
  col: z.string(),
  label: z.string(),
  /** The variant's figures (piece price first), as the summary read them. */
  fields: z.array(ModelSummaryFieldView),
});
export type CostingVariantView = z.infer<typeof CostingVariantView>;

/** FB-40: one quote item's costing column. */
export const CostingColumnItemView = z.object({
  itemId: z.uuid().nullable(),
  itemNo: z.number().int(),
  /** The KAM's short name for the item. */
  label: z.string().nullable(),
  /** The column pricing the item; null while a choice is needed. */
  col: z.string().nullable(),
  /** chosen | default (one variant or one item: column B) | missing (a choice is needed). */
  status: z.enum(['chosen', 'default', 'missing']),
  /** A choice whose column is not in the current costing workbook (asked again). */
  staleCol: z.string().nullable(),
  chosenByName: z.string().nullable(),
  chosenAt: z.string().nullable(),
  /** The choice was a first choice filled after Pricing approval (G3). */
  afterG3: z.boolean(),
  /** The caller may choose (or change) this item's column now (the server decides; it checks again). */
  canChoose: z.boolean(),
  /** Why the caller may not, when they otherwise could (after G3: who may and what to do instead). */
  cannotChooseReason: z.string().nullable(),
});
export type CostingColumnItemView = z.infer<typeof CostingColumnItemView>;

/** FB-40: the costing columns of the current costing workbook and each item's choice. */
export const CostingColumnsView = z.object({
  attachmentId: z.uuid(),
  version: z.number().int(),
  variants: z.array(CostingVariantView),
  items: z.array(CostingColumnItemView),
  /** "The offer letter will need a costing column for Item 2." (advisory; null when none is missing). */
  warning: z.string().nullable(),
});
export type CostingColumnsView = z.infer<typeof CostingColumnsView>;

/**
 * FB-54 Part A (N1210-05): a floor or target price read from the costing workbook, per 1,000 pieces (four
 * decimals). ok | absent ("Not in the workbook") | invalid (an Excel error, text, zero or negative: `why`).
 */
export const PriceFigureView = z.object({
  state: z.enum(['ok', 'absent', 'invalid']),
  per1000: z.string().nullable(),
  why: z.string().nullable(),
});
export type PriceFigureView = z.infer<typeof PriceFigureView>;

/** FB-54: one item's floor, target and the price the offer letter will print, all from the workbook. */
export const PriceCheckItemView = z.object({
  itemNo: z.number().int(),
  /** The KAM's short name for the item. */
  label: z.string().nullable(),
  /** The costing column the item is priced from, and its label; null without variant columns or a choice. */
  col: z.string().nullable(),
  colLabel: z.string().nullable(),
  /** The item still needs a costing column: nothing can be compared yet. */
  columnMissing: z.boolean(),
  floorPrice: PriceFigureView,
  recommendedTargetPrice: PriceFigureView,
  /** The piece price per 1,000 the offer letter will print; null when it could print none. */
  offerPricePer1000: z.string().nullable(),
  belowFloor: z.boolean(),
});
export type PriceCheckItemView = z.infer<typeof PriceCheckItemView>;

/**
 * FB-54: the price check block (Quoting tab and Final Review). Null while `final_review_price_check_enabled`
 * is off, the figures are hidden, or the costing workbook gave no floor. Commercial (Finance never reads it:
 * the route needs `quote.read.commercialFields`, and `price_check` is in the sensitivity registry).
 */
export const PriceCheckView = z.object({
  /** The costing workbook it was read from. */
  attachmentId: z.uuid(),
  version: z.number().int(),
  fileName: z.string(),
  uploadedAt: z.string(),
  items: z.array(PriceCheckItemView),
  /** The PRICE_BELOW_FLOOR message (advisory), or null when no item is below the floor. */
  warning: z.string().nullable(),
});
export type PriceCheckView = z.infer<typeof PriceCheckView>;

export const ModelSummaryListResponse = z.object({
  /** app_setting.model_summary_visible: false hides the figures (the files still show). */
  visible: z.boolean(),
  hiddenText: z.string().nullable(),
  /** The current version of each Quoting model on the quote, costing first. */
  summaries: z.array(ModelSummaryView),
  /**
   * FB-40: each item's costing column, when the current costing workbook's summary reads variant columns;
   * null otherwise (and when the figures are hidden).
   */
  costingColumns: CostingColumnsView.nullable().default(null),
  /** FB-54 Part A: the floor and target check; null while switched off (see `PriceCheckView`). */
  priceCheck: PriceCheckView.nullable().default(null),
});
export type ModelSummaryListResponse = z.infer<typeof ModelSummaryListResponse>;

/** FB-40: POST /quotes/:qn/attachments/:id/model-summary/read-again. */
export const ModelSummaryReadAgainParams = z.object({
  quoteNumber: z.string().regex(/^CCQ-\d{4}-\d{5}$/, 'A quote number looks like CCQ-2026-00001'),
  id: z.uuid(),
});
export const ModelSummaryReadAgainResponse = z.object({
  attachmentId: z.uuid(),
  readNo: z.number().int(),
  previousStatus: ModelSummaryStatus,
  status: ModelSummaryStatus,
  /** The new summary's plain reason when it is still not complete. */
  reasonText: z.string().nullable(),
});
export type ModelSummaryReadAgainResponse = z.infer<typeof ModelSummaryReadAgainResponse>;

/** FB-40: POST /admin/model-summaries/read-again. */
export const ModelSummaryBulkReadAgainResponse = z.object({
  /** Current versions whose newest summary is not_configured or unavailable/not_recognised (before this call). */
  candidates: z.number().int(),
  /** Read again by this call (at most `cap`). */
  read: z.number().int(),
  /** Of those, now complete or partial. */
  nowReadable: z.number().int(),
  /** Of those, still not readable (their status is unchanged or another failure). */
  stillNotReadable: z.number().int(),
  /** Left for another call. */
  remaining: z.number().int(),
  cap: z.number().int(),
});
export type ModelSummaryBulkReadAgainResponse = z.infer<typeof ModelSummaryBulkReadAgainResponse>;

/** FB-40: PUT /quotes/:qn/items/:itemId/costing-column. */
export const CostingColumnParams = z.object({
  quoteNumber: z.string().regex(/^CCQ-\d{4}-\d{5}$/, 'A quote number looks like CCQ-2026-00001'),
  itemId: z.uuid(),
});
export const ChooseCostingColumnBody = z.object({
  /** The costing workbook version the choice was made on (the current one; a stale page is refused). */
  attachmentId: z.uuid(),
  variantCol: z
    .string()
    .trim()
    .regex(/^[A-Z]{1,3}$/, 'a column letter'),
});
export type ChooseCostingColumnBody = z.infer<typeof ChooseCostingColumnBody>;
