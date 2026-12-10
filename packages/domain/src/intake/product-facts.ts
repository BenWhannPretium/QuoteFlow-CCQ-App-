/**
 * FB-02 product facts at intake (Nov 2–3 walkthroughs): the neck as three pick-lists, "Custom" values
 * that need a short description, the customer-specified resin grade, the quote-variants note and the
 * component follow-ups. Pure: the lists and limits come in as config (value lists, app settings), all
 * provisional.
 */

/** A value-list code whose meta has `freeText` ("Custom") needs its description field (≤ 120). */
export const CUSTOM_DESCRIPTION_FIELDS = {
  neck_diameter: 'neck_diameter_custom',
  neck_finish_type: 'neck_finish_type_custom',
  neck_special_feature: 'neck_special_feature_custom',
  color_type: 'color_description',
  // FB-11 (F-080): "Other" payment terms need a short description.
  requested_payment_terms: 'requested_payment_terms_other',
  // FB-09 (Danielle Leu, 2026-11-09): "Other" resin, PCR or additive needs the customer-specified value.
  // Resin reuses `resin_grade`, PCR has its own field, additive reuses the `additives` note.
  resin: 'resin_grade',
  pcr_level: 'pcr_level_other',
  additive: 'additives',
  // FB-09 (F-012, D-016 default): "Other" packaging is reserved for customer-dictated specs and needs the packaging note.
  packaging_type: 'packaging_notes',
  // FB-15 (W13-03, Bailey Schmitt): "Other" product family, component and decoration ask what it is.
  product_family: 'product_family_other',
  component: 'component_other',
  decoration_type: 'decoration_type_other',
} as const;
export type CustomListField = keyof typeof CUSTOM_DESCRIPTION_FIELDS;
export const CUSTOM_LIST_FIELDS = Object.keys(CUSTOM_DESCRIPTION_FIELDS) as CustomListField[];

/**
 * FB-15: the intake field that holds a list's pick when it is not named like the list. Components are a
 * multi-pick (an array): "Other" among them asks for the description.
 */
export const CUSTOM_LIST_VALUE_FIELD: Readonly<Partial<Record<CustomListField, string>>> = {
  component: 'components',
  // FB-24 (N17-02): the decoration types are a multi-pick too.
  decoration_type: 'decoration_types',
};

/**
 * FB-15 (W13-03): the descriptions of an "Other" product family, component or decoration. Their length
 * limit is the setting `intake_other_description_max_length` (seed 200, provisional).
 */
export const OTHER_DESCRIPTION_FIELDS = [
  'product_family_other',
  'component_other',
  'decoration_type_other',
] as const;

/** Short-text limits (characters) from the FB-02 prompt and the Field Inventory. */
export const INTAKE_TEXT_LIMITS = {
  custom_description: 120,
  resin_grade: 120,
  additives: 200,
  // FB-09: the customer-specified PCR level when PCR is "Other".
  pcr_level_other: 120,
  liner_spec: 120,
  existing_mold_ref: 60,
  // FB-48 (N1209-03): the like item, as the contract's `likeItemRef: text(60)`.
  like_item_ref: 60,
  mold_change_description: 500,
  rfp_link: 500,
  // FB-11 (F-085, F-080): the bid / program reference and the freight arrangements note.
  bid_reference: 60,
  freight_special_arrangements: 200,
  // FB-24 (N17-03): what a concept quote assumes; (D4) the stocking agreement note.
  concept_assumptions: 1000,
  stock_hold_note: 300,
} as const;

/**
 * F-013: the follow-up fields a component can ask for, named in the `component` value list's meta
 * (`followUps`). Shown only when the component is picked, then required; cleared when it is not.
 */
export const COMPONENT_FOLLOW_UP_FIELDS = [
  'liner_spec',
  'labels_purchased_by',
  // FB-24 (N17-02): several decoration types at once (was `decoration_type`, one code).
  'decoration_types',
  'decoration_print_colors',
] as const;

/**
 * FB-24 (N17-02): follow-up names a `component` meta may still hold from before FB-24 (an Admin-edited
 * entry migration 0051 left alone), read as their new name.
 */
export const LEGACY_FOLLOW_UP_NAMES: Readonly<Record<string, ComponentFollowUpField>> = {
  decoration_type: 'decoration_types',
};
export type ComponentFollowUpField = (typeof COMPONENT_FOLLOW_UP_FIELDS)[number];

/** F-013: whole number of print colors for a decoration. */
export const PRINT_COLORS_RANGE = { min: 1, max: 12 } as const;

/** The follow-ups the picked components ask for, in list order, without duplicates. */
export function activeFollowUps(
  components: unknown,
  followUps: Readonly<Record<string, readonly ComponentFollowUpField[]>>,
): ComponentFollowUpField[] {
  const picked = Array.isArray(components) ? (components as unknown[]) : [];
  const out = new Set<ComponentFollowUpField>();
  for (const code of picked) {
    if (typeof code === 'string') for (const f of followUps[code] ?? []) out.add(f);
  }
  return COMPONENT_FOLLOW_UP_FIELDS.filter((f) => out.has(f));
}

// ── Neck (F-010, Jim Zweifel's lists, A-001) ──────────────────────────────────────────────────────

/** Codes and labels of a value list, enough to match free text against it. */
export interface ListEntry {
  code: string;
  label: string;
  /** "Custom": the value needs a description. */
  freeText?: boolean;
  /** FB-51 (N1209-06): a "Blend of resins" choice (meta `blend`): never matched from Salesforce text. */
  blend?: boolean;
}

const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

function matchEntry(entries: readonly ListEntry[], text: string): ListEntry | undefined {
  const t = norm(text);
  if (!t) return undefined;
  return entries.find((e) => !e.freeText && (norm(e.code) === t || norm(e.label) === t));
}

export interface NeckParts {
  neckDiameter: string | null;
  neckFinishType: string | null;
  neckFinishTypeCustom: string | null;
}

const NECK_TEXT = /^\s*(\d{2,3}D?)\s*(?:MM)?\s*[-–/ ]\s*(.+?)\s*$/i;

/**
 * "28-410", "38/400", "120 DC", "53mm lug" → diameter + finish. The diameter must be on the list; a
 * finish that isn't becomes "Custom" with the text as its description ("DC", "lug").
 *
 * UAT KAM-03 / KAM-23 (2026-12-01): Salesforce's `Neck_Finish__c` often holds the finish alone ("410").
 * Text that is, as a whole, a listed finish (not "Custom") gives that finish with no diameter: the KAM
 * picks the diameter. Null when neither rule matches: the Salesforce pre-fill then leaves the neck
 * blank (F-010).
 */
export function parseNeckText(
  text: string | null | undefined,
  lists: { diameters: readonly ListEntry[]; finishes: readonly ListEntry[] },
): NeckParts | null {
  if (!text) return null;
  const m = NECK_TEXT.exec(text);
  const diameter = m ? matchEntry(lists.diameters, m[1]!) : undefined;
  if (!m || !diameter) {
    const finishOnly = matchEntry(lists.finishes, text);
    return finishOnly
      ? { neckDiameter: null, neckFinishType: finishOnly.code, neckFinishTypeCustom: null }
      : null;
  }
  const finish = matchEntry(lists.finishes, m[2]!);
  if (finish) {
    return { neckDiameter: diameter.code, neckFinishType: finish.code, neckFinishTypeCustom: null };
  }
  const custom = lists.finishes.find((e) => e.freeText);
  if (!custom) return null;
  return {
    neckDiameter: diameter.code,
    neckFinishType: custom.code,
    neckFinishTypeCustom: m[2]!.slice(0, INTAKE_TEXT_LIMITS.custom_description),
  };
}

/** The pre-FB-02 `neck_finish` codes that split cleanly (migration 0028). */
export const LEGACY_NECK_SPLITS: Readonly<Record<string, [diameter: string, finish: string]>> = {
  '28-410': ['28', '410'],
  '38-400': ['38', '400'],
  '89-400': ['89', '400'],
  '110-400': ['110', '400'],
};

/**
 * Migration 0028's rule for a stored pre-FB-02 `neck_finish` (repeated in SQL there; the integration
 * test checks they agree): the four standard codes split into diameter + finish; `120-DC` becomes 120
 * + Custom "DC"; any other text (the old "Other" free text) becomes finish Custom with the text kept.
 */
export function migrateLegacyNeckFinish(stored: string | null | undefined): NeckParts {
  const value = stored?.trim() ?? '';
  if (!value) return { neckDiameter: null, neckFinishType: null, neckFinishTypeCustom: null };
  const split = LEGACY_NECK_SPLITS[value];
  if (split)
    return { neckDiameter: split[0], neckFinishType: split[1], neckFinishTypeCustom: null };
  if (value === '120-DC' || value === '120 DC') {
    return { neckDiameter: '120', neckFinishType: 'CUSTOM', neckFinishTypeCustom: 'DC' };
  }
  return {
    neckDiameter: null,
    neckFinishType: 'CUSTOM',
    neckFinishTypeCustom: value.slice(0, INTAKE_TEXT_LIMITS.custom_description),
  };
}

/** "28 mm / 410 / Tamper evident" from codes, for headers and the review (labels resolved by the caller). */
export function neckSummary(parts: {
  diameter: string | null;
  diameterCustom?: string | null;
  finish: string | null;
  finishCustom?: string | null;
  feature?: string | null;
  featureCustom?: string | null;
}): string {
  return [
    parts.diameterCustom ?? parts.diameter,
    parts.finishCustom ?? parts.finish,
    parts.featureCustom ?? parts.feature,
  ]
    .filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    .join(' / ');
}

// ── Drawing or minimum spec (F-016, D-018 decided) ────────────────────────────────────────────────

/**
 * The minimum-spec keys `intake_min_spec_fields` may list (D-018: Paul Slomkowski, Jim Zweifel,
 * Matthew Graden, Tania Nazario). "Neck" means diameter and finish.
 * A-024 may add `layerStructure` and a container photo: not fields yet, so not keys yet.
 */
export const MIN_SPEC_KEYS = [
  'height',
  'widthOrDiameter',
  'depth',
  'gramWeight',
  'neck',
  'resin',
  'color',
] as const;
export type MinSpecKey = (typeof MIN_SPEC_KEYS)[number];

/** The intake fields (snake_case) behind each key, with the words the message uses. */
export const MIN_SPEC_FIELDS: Readonly<Record<MinSpecKey, readonly string[]>> = {
  height: ['height_mm'],
  widthOrDiameter: ['width_or_diameter_mm'],
  depth: ['depth_mm'],
  gramWeight: ['gram_weight_g'],
  neck: ['neck_diameter', 'neck_finish_type'],
  resin: ['resin'],
  color: ['color_type'],
};

export const MIN_SPEC_FIELD_LABELS: Readonly<Record<string, string>> = {
  height_mm: 'height',
  width_or_diameter_mm: 'width or diameter',
  depth_mm: 'depth',
  gram_weight_g: 'gram weight',
  neck_diameter: 'neck diameter',
  neck_finish_type: 'neck finish',
  resin: 'resin',
  color_type: 'color',
};

/** F-016: product dimensions in mm and grams, numeric(10,2) in the database. */
export const DIMENSION_FIELDS = [
  'height_mm',
  'width_or_diameter_mm',
  'depth_mm',
  'gram_weight_g',
] as const;
export const DIMENSION_MAX = 99_999_999.99;

/** F-014: an optional customer RFP / portal link: https only, ≤ 500 characters, no spaces. */
export const RFP_LINK_PATTERN = /^https:\/\/[^\s/?#]+\.[^\s/?#]+(?:[/?#]\S*)?$/i;
