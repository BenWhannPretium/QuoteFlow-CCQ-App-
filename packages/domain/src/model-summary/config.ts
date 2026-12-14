import { z } from 'zod';

import { DomainError } from '../errors';

/**
 * FB-14 (F-031 summary half, D-013, A-031 partly received): the one-page summary of an uploaded model
 * workbook. QuoteFlow reads a handful of cells from the workbook (cached values only: no formula is
 * evaluated, nothing is recomputed) and shows them next to the file on the Quoting tab and at Final
 * Review. Which cells are read is **data, not code**: `app_setting.model_summary_templates` holds one
 * map per template, an Admin edits it in the console, and every seeded map is provisional until its
 * owner (Finance for the payback calculator, Pricing for the costing workbook) confirms it.
 *
 * A map says which attachment kind it applies to, how to recognise the template (a sheet name plus one
 * or more label cells that must read as expected), and the fields to read. A field's `ref` is a
 * defined name when the workbook has one (preferred: it survives a layout change), otherwise an A1
 * address on `sheet`.
 */

/** The attachment kinds a summary may be read from (FB-07's Quoting models). */
export const MODEL_SUMMARY_KINDS = ['cost_model', 'roi_model', 'price_table'] as const;
export type ModelSummaryKind = (typeof MODEL_SUMMARY_KINDS)[number];

/**
 * How a value is shown. `percent` is a fraction (0.12 → 12.0 %), as Excel stores it. FB-20: the two
 * price units say what a price cell is per (one piece or a thousand pieces), so the offer letter can
 * print every piece price per 1,000 (`toPer1000`).
 */
export const MODEL_SUMMARY_UNITS = [
  'usd',
  'units',
  'years',
  'percent',
  'count',
  'text',
  'usd_per_unit',
  'usd_per_1000',
] as const;
export type ModelSummaryUnit = (typeof MODEL_SUMMARY_UNITS)[number];

/** FB-20: the units a price on the offer letter may be read in. */
export const OFFER_PRICE_UNITS = ['usd_per_unit', 'usd_per_1000'] as const;
export type OfferPriceUnit = (typeof OFFER_PRICE_UNITS)[number];

/**
 * FB-20 (F-070): the field keys the offer letter reads from a costing map, per item. Any costing map
 * may carry them (with an `itemNo`); a key with no value for an item is "not in the workbook".
 */
export const OFFER_FIELD_KEYS = [
  'offer_piece_price',
  'offer_mold_charge',
  'offer_change_parts_charge',
] as const;
export type OfferFieldKey = (typeof OFFER_FIELD_KEYS)[number];
export const isOfferFieldKey = (key: string): key is OfferFieldKey =>
  (OFFER_FIELD_KEYS as readonly string[]).includes(key);

/**
 * FB-54 (N1210-05): the keys the Final Review price check reads from a costing map: Pricing's **floor**
 * and its recommended **target**, per 1,000 pieces or per piece. Optional: the seeded map names neither
 * (the costing workbook seen so far has no floor cell, and whether its "Target Price" row is the floor is
 * Pricing's question), so they stay unmapped until Pricing names the cells and an Admin adds them, as a
 * variant field (one per costing column) or a field per item. `target_price` is FB-14's name for row 16
 * (the offer letter's price), so the target here has its own key.
 */
export const PRICE_CHECK_FIELD_KEYS = ['floor_price', 'recommended_target_price'] as const;
export type PriceCheckFieldKey = (typeof PRICE_CHECK_FIELD_KEYS)[number];
export const isPriceCheckFieldKey = (key: string): key is PriceCheckFieldKey =>
  (PRICE_CHECK_FIELD_KEYS as readonly string[]).includes(key);

/** The units a map field may be read in: a price (offer piece price, floor, target) or a charge. */
function allowedUnits(key: string): readonly string[] {
  return key === 'offer_piece_price' || isPriceCheckFieldKey(key) ? OFFER_PRICE_UNITS : ['usd'];
}

/** The most items a map may name (FB-19's `quote_items_max` is lower; this is a sanity bound). */
export const MODEL_SUMMARY_MAX_ITEM_NO = 50;

export const MODEL_SUMMARY_FIELD_TYPES = ['number', 'text', 'date'] as const;
export type ModelSummaryFieldType = (typeof MODEL_SUMMARY_FIELD_TYPES)[number];

/** An A1 address (no sheet, no range): `K16`, `$K$16`. */
export const A1_REF = /^\$?[A-Z]{1,3}\$?[1-9][0-9]{0,6}$/;
/** An Excel defined name: a letter, `_` or `\` first; no spaces; not an A1 address. */
const DEFINED_NAME = /^[A-Za-z_\\][A-Za-z0-9_.\\]{0,254}$/;

export function isA1Ref(ref: string): boolean {
  return A1_REF.test(ref.trim().toUpperCase());
}

/** `$k$16` → `K16`. */
export function normaliseA1(ref: string): string {
  return ref.trim().toUpperCase().replace(/\$/g, '');
}

const keySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,62}$/, 'use lower_snake_case');

const refSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((r) => isA1Ref(r) || DEFINED_NAME.test(r), 'an A1 address (K16) or a defined name');

const sheetSchema = z.string().trim().min(1).max(100);

export const modelSummaryFieldSchema = z.object({
  key: keySchema,
  label: z.string().trim().min(1).max(120),
  unit: z.enum(MODEL_SUMMARY_UNITS),
  type: z.enum(MODEL_SUMMARY_FIELD_TYPES),
  /** The sheet an A1 `ref` is on. With a defined name, the name wins and this is the fallback sheet. */
  sheet: sheetSchema,
  ref: refSchema,
  /**
   * When `ref` is a defined name and the workbook does not have it yet: the A1 address on `sheet` to
   * read instead (so a map can prefer the name the owner is asked to add, and still work today).
   */
  fallbackRef: z
    .string()
    .trim()
    .refine((r) => isA1Ref(r), 'an A1 address')
    .optional(),
  /**
   * FB-20: the quote item this cell belongs to (1 = the first item). Absent or null = the whole quote
   * (every FB-14 field). A costing workbook with one column per item maps a field once per item.
   */
  itemNo: z.number().int().min(1).max(MODEL_SUMMARY_MAX_ITEM_NO).nullable().optional(),
  /** A headline figure: a blank value is flagged (advisory). */
  headline: z.boolean().default(false),
  /** The mapping is a proposal awaiting the template owner's confirmation. */
  proposed: z.boolean().default(true),
});
export type ModelSummaryField = z.infer<typeof modelSummaryFieldSchema>;

/** A column letter (no row): `B`, `AA`. */
export const COLUMN_REF = /^[A-Z]{1,3}$/;

/** `A` → 1, `Z` → 26, `AA` → 27. */
export function columnIndex(col: string): number {
  let n = 0;
  for (const ch of col.trim().toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** 1 → `A`, 27 → `AA`. */
export function columnLetter(index: number): string {
  let s = '';
  let n = index;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** FB-40: the most variant columns a map may span (the costing workbook seen on 2026-12-04 has 15). */
export const MODEL_SUMMARY_MAX_VARIANTS = 50;

const columnSchema = z
  .string()
  .trim()
  .transform((c) => c.toUpperCase())
  .refine((c) => COLUMN_REF.test(c), 'a column letter (B)');

const rowSchema = z.number().int().min(1).max(1_048_576);

/** FB-40: one figure read for every variant column, from its row (the column is the variant's). */
export const modelSummaryVariantFieldSchema = z.object({
  key: keySchema,
  label: z.string().trim().min(1).max(120),
  unit: z.enum(MODEL_SUMMARY_UNITS),
  type: z.enum(MODEL_SUMMARY_FIELD_TYPES),
  row: rowSchema,
  headline: z.boolean().default(false),
  proposed: z.boolean().default(true),
});
export type ModelSummaryVariantField = z.infer<typeof modelSummaryVariantFieldSchema>;

/**
 * FB-40 (N1204-01): a workbook that prices several variants side by side, one column each (the costing
 * workbook's `Summary` sheet prices 15, B to P). QuoteFlow reads the label row and the named rows of each
 * column from `firstCol` to `lastCol`, and stops at the first column whose label is empty. Nothing else on
 * the sheet is read: a row the map does not name (the customer's name is in one) is never kept.
 */
export const modelSummaryVariantsSchema = z
  .object({
    sheet: sheetSchema,
    firstCol: columnSchema,
    lastCol: columnSchema,
    /** The row holding each variant's label (shown in the "Costing column for Item N" list). */
    labelRow: rowSchema,
    fields: z.array(modelSummaryVariantFieldSchema).min(1).max(10),
  })
  .superRefine((v, ctx) => {
    const span = columnIndex(v.lastCol) - columnIndex(v.firstCol) + 1;
    if (span < 1) {
      ctx.addIssue({ code: 'custom', message: 'lastCol comes before firstCol', path: ['lastCol'] });
    } else if (span > MODEL_SUMMARY_MAX_VARIANTS) {
      ctx.addIssue({
        code: 'custom',
        message: `at most ${MODEL_SUMMARY_MAX_VARIANTS} variant columns`,
        path: ['lastCol'],
      });
    }
    const keys = v.fields.map((f) => f.key);
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup)
      ctx.addIssue({ code: 'custom', message: `duplicate field key ${dup}`, path: ['fields'] });
    v.fields.forEach((f, i) => {
      if (f.row === v.labelRow) {
        ctx.addIssue({
          code: 'custom',
          message: 'a variant field cannot read the label row',
          path: ['fields', i, 'row'],
        });
      }
    });
  });
export type ModelSummaryVariants = z.infer<typeof modelSummaryVariantsSchema>;

export const modelSummaryLabelCheckSchema = z.object({
  /** Sheet to look on; defaults to the recognition sheet. */
  sheet: sheetSchema.optional(),
  ref: z
    .string()
    .trim()
    .refine((r) => isA1Ref(r), 'an A1 address'),
  /** The cell's text must contain this (case and spacing ignored). */
  contains: z.string().trim().min(1).max(200),
});

/** Advisory warnings: which fields are paybacks, and which field holds the hurdle. */
export const modelSummaryWarningsSchema = z
  .object({
    /** Fields where zero or a negative value is flagged ("the payback is negative"). */
    nonPositive: z.array(keySchema).default([]),
    /** Flag `field` above the value read from `limitField` (the hurdle), when both have numbers. */
    hurdle: z.object({ field: keySchema, limitField: keySchema }).nullable().default(null),
  })
  .default({ nonPositive: [], hurdle: null });

export const modelSummaryTemplateSchema = z
  .object({
    templateId: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{0,62}$/, 'use lower_snake_case'),
    label: z.string().trim().min(1).max(200),
    kind: z.enum(MODEL_SUMMARY_KINDS),
    /** Inactive maps are never used: the file shows "summary not configured" (quietly). */
    active: z.boolean(),
    provisional: z.boolean().default(true),
    note: z.string().trim().max(1000).optional(),
    recognise: z.object({
      sheet: sheetSchema,
      labels: z.array(modelSummaryLabelCheckSchema).min(1).max(10),
    }),
    fields: z.array(modelSummaryFieldSchema).min(1).max(40),
    /**
     * FB-40: the variant columns, when the workbook prices several side by side. Absent = none (every map
     * before FB-40, and any Admin-edited map without it, reads `fields` only, exactly as before).
     */
    variants: modelSummaryVariantsSchema.optional(),
    warnings: modelSummaryWarningsSchema,
  })
  .superRefine((t, ctx) => {
    // FB-40: the offer letter's keys follow the same rules in a variant field (FB-54: and the price check's).
    (t.variants?.fields ?? []).forEach((f, i) => {
      if (!isOfferFieldKey(f.key) && !isPriceCheckFieldKey(f.key)) return;
      const units = allowedUnits(f.key);
      if (t.kind !== 'cost_model' || f.type !== 'number' || !units.includes(f.unit)) {
        ctx.addIssue({
          code: 'custom',
          message: `${f.key} is read from a costing map (kind cost_model) as a number in ${units.join(' or ')}`,
          path: ['variants', 'fields', i, 'unit'],
        });
      }
    });
    // FB-20: a key may repeat once per item; (key, item) must be unique.
    const slots = t.fields.map((f) => `${f.key}#${f.itemNo ?? ''}`);
    const dupAt = slots.findIndex((k, i) => slots.indexOf(k) !== i);
    if (dupAt >= 0) {
      const f = t.fields[dupAt]!;
      ctx.addIssue({
        code: 'custom',
        message: `duplicate field key ${f.key}${f.itemNo ? ` for item ${f.itemNo}` : ''}`,
        path: ['fields'],
      });
    }
    t.fields.forEach((f, i) => {
      if (!isOfferFieldKey(f.key) && !isPriceCheckFieldKey(f.key)) return;
      if (t.kind !== 'cost_model') {
        ctx.addIssue({
          code: 'custom',
          message: `${f.key} is read from a costing map (kind cost_model) only`,
          path: ['fields', i, 'key'],
        });
      }
      // A price (FB-54: floor and target too) says what it is per; a mold or change-parts charge is a lump
      // sum in USD.
      const units = allowedUnits(f.key);
      if (f.type !== 'number' || !units.includes(f.unit)) {
        ctx.addIssue({
          code: 'custom',
          message: `${f.key} must be a number in ${units.join(' or ')}`,
          path: ['fields', i, 'unit'],
        });
      }
    });
    const keys = t.fields.map((f) => f.key);
    const known = new Set(keys);
    for (const k of t.warnings.nonPositive) {
      if (!known.has(k))
        ctx.addIssue({ code: 'custom', message: `unknown field ${k}`, path: ['warnings'] });
    }
    if (t.warnings.hurdle) {
      for (const k of [t.warnings.hurdle.field, t.warnings.hurdle.limitField]) {
        if (!known.has(k))
          ctx.addIssue({ code: 'custom', message: `unknown field ${k}`, path: ['warnings'] });
      }
    }
  });
export type ModelSummaryTemplate = z.infer<typeof modelSummaryTemplateSchema>;

const templatesSchema = z.array(modelSummaryTemplateSchema).superRefine((list, ctx) => {
  const ids = list.map((t) => t.templateId);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) ctx.addIssue({ code: 'custom', message: `duplicate templateId ${dup}` });
});

function zodMessage(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || '(value)'}: ${i.message}`).join('; ');
}

/** Validates `app_setting.model_summary_templates`. Null / missing = no templates (nothing is read). */
export function parseModelSummaryTemplates(input: unknown): ModelSummaryTemplate[] {
  if (input === null || input === undefined) return [];
  const parsed = templatesSchema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError('INVALID_CONFIG', `model_summary_templates: ${zodMessage(parsed.error)}`);
  }
  return parsed.data;
}

/**
 * The work cap for one extraction (provisional). A larger file is stored and shows "summary
 * unavailable: the file is too large to read"; a read that runs past `timeoutMs` stops and shows
 * "took too long". Both sit well inside the upload request's budget.
 */
export interface ModelSummaryLimits {
  maxBytes: number;
  timeoutMs: number;
  /** Cells kept in memory across the sheets read (a guard against a bloated workbook). */
  maxCells: number;
}

export const MODEL_SUMMARY_LIMITS_SEED: ModelSummaryLimits = {
  maxBytes: 15 * 1024 * 1024,
  timeoutMs: 5000,
  maxCells: 200_000,
};

const limitsSchema = z.object({
  maxBytes: z
    .number()
    .int()
    .min(1024)
    .max(100 * 1024 * 1024),
  timeoutMs: z.number().int().min(100).max(20_000),
  maxCells: z.number().int().min(100).max(2_000_000),
});

export function parseModelSummaryLimits(input: unknown): ModelSummaryLimits {
  if (input === null || input === undefined) return { ...MODEL_SUMMARY_LIMITS_SEED };
  const parsed = limitsSchema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError('INVALID_CONFIG', `model_summary_limits: ${zodMessage(parsed.error)}`);
  }
  return parsed.data;
}

/** `app_setting.model_summary_visible`: may QuoteFlow show the extracted figures (open, 04 §2a)? */
export function parseModelSummaryVisible(input: unknown): boolean {
  if (input === null || input === undefined) return true;
  if (typeof input !== 'boolean') {
    throw new DomainError('INVALID_CONFIG', 'model_summary_visible must be true or false');
  }
  return input;
}
