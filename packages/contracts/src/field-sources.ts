import { z } from 'zod';

import type { IntakeDraftData, IntakeItemData } from './intake';

/**
 * MCP-04 (P0-4, `11-mcp-agents-plan.md`): where an assistant took an intake answer from. An assistant's
 * draft save (`sources` on PATCH /quotes/drafts/:id, agent requests only) names each answer it took from
 * the customer's material; the wizard marks those answers ("Filled by your assistant: …") until a person
 * changes them. Stored in `intake_field_source`.
 */

/** Where a field lives in the intake: once per request, or once per item. */
export type IntakeSourceLevel = 'request' | 'item';

/**
 * The intake answers a source may name, by the wizard's field key (snake_case, as FB-38's flags and the
 * wizard's element ids `intake-<field>`), each with the draft fields it covers (camelCase keys of the
 * draft, or of an item for an item field). A group (`neck`, `dimensions`, a list with its "Other"
 * description) is one answer: changing any of its fields changes the answer.
 *
 * The same keys as `FLAGGABLE_INTAKE_FIELDS` (`packages/domain/src/field-flags`), plus `sub_market` (its
 * own wizard field, which an assistant fills from the customer's market), without the channel-conflict
 * confirmation (a person's confirmation, never an assistant's). The API's `field-sources.test.ts` fails
 * when the two lists drift apart.
 */
export const INTAKE_SOURCE_FIELDS: Readonly<
  Record<string, { level: IntakeSourceLevel; fields: readonly string[] }>
> = {
  // Request level.
  request_class: { level: 'request', fields: ['requestClass'] },
  concept_assumptions: { level: 'request', fields: ['conceptAssumptions'] },
  market: { level: 'request', fields: ['market'] },
  sub_market: { level: 'request', fields: ['subMarket'] },
  end_user_name: { level: 'request', fields: ['endUserName'] },
  distributor_or_filler_name: { level: 'request', fields: ['distributorOrFillerName'] },
  customer_is_distributor: { level: 'request', fields: ['customerIsDistributor'] },
  ship_to: { level: 'request', fields: ['shipTo'] },
  requested_payment_terms: {
    level: 'request',
    fields: ['requestedPaymentTerms', 'requestedPaymentTermsOther'],
  },
  tooling_funding_model: { level: 'request', fields: ['toolingFundingModel'] },
  customer_share_pct: { level: 'request', fields: ['customerSharePct'] },
  returnable_dunnage: { level: 'request', fields: ['returnableDunnage'] },
  tooling_commitment: { level: 'request', fields: ['toolingCommitment'] },
  stock_hold_requested: {
    level: 'request',
    fields: ['stockHoldRequested', 'stockHoldWeeks', 'stockHoldNote'],
  },
  price_basis: { level: 'request', fields: ['priceBasis'] },
  freight_type: { level: 'request', fields: ['freightType', 'freightSpecialArrangements'] },
  bid_reference: { level: 'request', fields: ['bidReference'] },
  est_annual_revenue: { level: 'request', fields: ['estAnnualRevenue'] },
  quote_needed_by: { level: 'request', fields: ['quoteNeededBy'] },
  quote_variants_note: { level: 'request', fields: ['quoteVariantsNote'] },
  rfp_link: { level: 'request', fields: ['rfpLink'] },
  description: { level: 'request', fields: ['description'] },
  comments_for_engineering: { level: 'request', fields: ['commentsForEngineering'] },
  // Item level.
  product_family: { level: 'item', fields: ['productFamily'] },
  product_family_other: { level: 'item', fields: ['productFamilyOther'] },
  components: { level: 'item', fields: ['components'] },
  component_other: { level: 'item', fields: ['componentOther'] },
  // FB-51 (N1209-06): the blend rows are part of the resin answer.
  resin: { level: 'item', fields: ['resin', 'resinCustomerSpecified', 'resinBlend'] },
  resin_grade: { level: 'item', fields: ['resinGrade'] },
  pcr_level: { level: 'item', fields: ['pcrLevel', 'pcrLevelOther'] },
  // FB-48 (N1209-01, N1209-03): the colour box and the like item are their own answers.
  color_added: { level: 'item', fields: ['colorAdded'] },
  color_type: { level: 'item', fields: ['colorType', 'colorDescription'] },
  like_item_ref: { level: 'item', fields: ['likeItemRef'] },
  additive: { level: 'item', fields: ['additive', 'additives'] },
  liner_spec: { level: 'item', fields: ['linerSpec'] },
  labels_purchased_by: { level: 'item', fields: ['labelsPurchasedBy'] },
  decoration_types: {
    level: 'item',
    fields: ['decorationTypes', 'decorationTypeOther', 'decorationPrintColors'],
  },
  neck: {
    level: 'item',
    fields: [
      'neckDiameter',
      'neckDiameterCustom',
      'neckFinishType',
      'neckFinishTypeCustom',
      'neckSpecialFeature',
      'neckSpecialFeatureCustom',
    ],
  },
  dimensions: {
    level: 'item',
    fields: ['heightMm', 'widthOrDiameterMm', 'depthMm', 'gramWeightG'],
  },
  modify_existing_mold: {
    level: 'item',
    fields: ['modifyExistingMold', 'existingMoldRef', 'moldChangeDescription'],
  },
  est_annual_volume: { level: 'item', fields: ['estAnnualVolume'] },
  product_needed_by: { level: 'item', fields: ['productNeededBy'] },
  packaging_type: { level: 'item', fields: ['packagingType', 'packagingNotes'] },
  drawing_status: { level: 'item', fields: ['drawingStatus'] },
};

/** The longest source note, in characters (as `intake_field_source_note_check`). */
export const INTAKE_SOURCE_NOTE_MAX = 200;
/** At most this many sources in one save (more fields than the intake has). */
export const INTAKE_SOURCES_PER_SAVE_MAX = 100;

/** One source as an assistant sends it with a draft save. */
export const IntakeFieldSourceInput = z.object({
  /** The wizard field key (`INTAKE_SOURCE_FIELDS`). The same save must also set the field. */
  fieldKey: z.string().min(1).max(64),
  /** For an item field, the item's key; omitted for a request field (never blank). */
  itemKey: z.string().min(1).max(64).optional(),
  /** An active `intake_source_kind` value-list code (seed: email, drawing, bid_file, salesforce, other). */
  kind: z.string().min(1).max(60),
  /** Where exactly, in a few words, e.g. "RFQ email from the customer, 3 Nov" (1 to 200 characters). */
  note: z.string().trim().min(1).max(INTAKE_SOURCE_NOTE_MAX),
});
export type IntakeFieldSourceInput = z.infer<typeof IntakeFieldSourceInput>;

/** An open source as the draft returns it (for the wizard's marks). */
export const IntakeFieldSource = z.object({
  id: z.string(),
  fieldKey: z.string(),
  /** The item's key for an item field; null for a request field. */
  itemKey: z.string().nullable(),
  kind: z.string(),
  note: z.string(),
  /** The client that filled it (mcp-local, or an MCP client id). */
  clientApp: z.string(),
  filledAt: z.string(),
});
export type IntakeFieldSource = z.infer<typeof IntakeFieldSource>;

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * One stored value, compared as a person reads it: a blank, an empty list, a missing and a null value are
 * the same, and surrounding spaces do not count. `false` stays an answer (tooling commitment "No").
 */
function normalized(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  if (Array.isArray(v)) return v.length === 0 ? null : v.map(normalized);
  if (typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, normalized((v as Record<string, unknown>)[k])])
        .filter(([, x]) => x !== null),
    );
  }
  return v;
}

function holder(
  data: Partial<IntakeDraftData>,
  fieldKey: string,
  itemKey: string | null | undefined,
): Record<string, unknown> | undefined {
  const field = INTAKE_SOURCE_FIELDS[fieldKey];
  if (!field) return undefined;
  if (field.level === 'request') return data;
  const items: IntakeItemData[] = Array.isArray(data.items) ? data.items : [];
  return items.find((i) => i.key === itemKey);
}

/**
 * The answer a source names, as stored in `data` (a normalized draft: product fields in `items`), for
 * comparing before and after a save. An item that is gone reads as empty.
 */
export function intakeSourceValue(
  data: Partial<IntakeDraftData>,
  fieldKey: string,
  itemKey: string | null | undefined,
): string {
  const field = INTAKE_SOURCE_FIELDS[fieldKey];
  const h = holder(data, fieldKey, itemKey);
  return JSON.stringify((field?.fields ?? []).map((k) => normalized(h ? h[k] : undefined)));
}

/**
 * Whether the answer is empty in `data` (a normalized draft): every one of its fields blank, missing or
 * an empty list (`false` is an answer). A source names a value, so it never stands on an empty answer.
 */
export function intakeSourceIsEmpty(
  data: Partial<IntakeDraftData>,
  fieldKey: string,
  itemKey: string | null | undefined,
): boolean {
  const field = INTAKE_SOURCE_FIELDS[fieldKey];
  const h = holder(data, fieldKey, itemKey);
  return (field?.fields ?? []).every((k) => normalized(h ? h[k] : undefined) === null);
}

/**
 * Whether a save's `data` (as sent) sets the answer: it names one of the answer's fields at the top level
 * (a request field), or on the item with `itemKey` in `items` (an item field).
 */
export function saveSetsIntakeSource(
  sent: Partial<IntakeDraftData> | undefined,
  fieldKey: string,
  itemKey: string | null | undefined,
): boolean {
  const field = INTAKE_SOURCE_FIELDS[fieldKey];
  if (!sent || !field) return false;
  const h = holder(sent, fieldKey, itemKey);
  return Boolean(h && field.fields.some((k) => own(h, k)));
}
