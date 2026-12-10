import { z } from 'zod';

import {
  commercialInputIssues,
  inapplicableCommercialFields,
  inapplicableStockHoldFields,
  isSharedFunding,
} from './commercial-inputs';
import { distributorIssues } from './distributor';
import { guardrailWarning, INTAKE_GUARDRAILS_OFF, intakeGuardrailsSchema } from './guardrails';
import { isItemField, itemName } from './items';
import {
  activeFollowUps,
  COMPONENT_FOLLOW_UP_FIELDS,
  CUSTOM_DESCRIPTION_FIELDS,
  CUSTOM_LIST_FIELDS,
  CUSTOM_LIST_VALUE_FIELD,
  type CustomListField,
  DIMENSION_FIELDS,
  DIMENSION_MAX,
  INTAKE_TEXT_LIMITS,
  MIN_SPEC_FIELD_LABELS,
  MIN_SPEC_FIELDS,
  MIN_SPEC_KEYS,
  OTHER_DESCRIPTION_FIELDS,
  PRINT_COLORS_RANGE,
  RFP_LINK_PATTERN,
} from './product-facts';
import { isResinBlend, resinBlendIssues } from './resin-blend';
import type { QuoteStatus } from '../types/quote';
import { requiredRuleSchema } from '../types/workflow-config';
import { evaluateRules, fieldsReferenced, getPath, isPresent } from '../workflow/rules';
import type { FieldValues } from '../workflow/rules';

/**
 * KAM intake (F-03). Sales enters only what Sales can know: there is deliberately no plant, process,
 * machine, capital, engineer, channel, product class or priority field here (REQ-04, X-90).
 *
 * Values are keyed in snake_case like the workflow rules, with two nested objects:
 * `customer { status, sf_account_id, name }` (FB-02, F-007: always the opportunity's SF Account) and
 * `ship_to` / `ship_to_default { line1, city, state, postal, country }`.
 *
 * Which fields BLOCK a submit is config (`intake_required_fields`, the required-field DSL), not code:
 * Danielle Leu and Jim Zweifel finalise "stop vs enrich" at M4 (D-05, CR-08). Every other intake field
 * that is missing is a WARNING ("Engineering may ask about this"), never an error.
 */

/** Every field the KAM can fill in, in wizard order. The enrich warnings walk this list. */
export const INTAKE_FIELDS = [
  'sf_opportunity_id',
  'customer.name',
  'ship_to',
  'request_class',
  'product_family',
  'components',
  'market',
  'resin',
  // FB-02 (F-010, F-055, F-023): the neck as diameter + finish, PCR %, color.
  'neck_diameter',
  'neck_finish_type',
  'pcr_level',
  'color_type',
  // FB-11 (F-080): what Pricing needs for awareness and negotiation. Optional: a blank is amber.
  'requested_payment_terms',
  'price_basis',
  'packaging_type',
  'packaging_notes',
  'est_annual_volume',
  'est_annual_revenue',
  // FB-02 (F-009): the two need-by dates replace the editable close date (the SF close date is read-only).
  'quote_needed_by',
  'product_needed_by',
  'container_size',
  'standard_description',
  'description',
  'drawing_status',
  'comments_for_engineering',
] as const;
export type IntakeField = (typeof INTAKE_FIELDS)[number];

/** Optional text that is fine to leave blank: no "Engineering may ask" nudge for these. */
const NO_ENRICH_NUDGE: readonly string[] = ['description', 'comments_for_engineering'];

export const intakeConfigSchema = z
  .object({
    /** Blocking rules (app_setting `intake_required_fields`). */
    requiredFields: z.array(requiredRuleSchema),
    /** Volume placeholder guard (app_setting `intake_volume_placeholder`). */
    volumePlaceholder: z
      .object({
        /** Exact values that are almost always defaults (seed: 1,000,000). */
        values: z.array(z.number()).default([]),
        /** Any volume that is a whole multiple of this is "suspiciously round" (null = off). */
        roundMultiple: z.number().positive().nullable().default(null),
      })
      .strict(),
    /** The request class a new intake starts with (app_setting `intake_default_request_class`). */
    defaultRequestClass: z.string().min(1),
    /**
     * FB-02 (F-067): the request classes that can be submitted (app_setting
     * `intake_allowed_request_classes`, seeded ["CCQ"], provisional). Anything else stays in the
     * pricing application for now.
     */
    allowedRequestClasses: z.array(z.string().min(1)).min(1),
    /**
     * FB-24 (N17-03): request classes for which the no-drawing minimum spec does not block (app_setting
     * `intake_min_spec_exempt_classes`, seeded ["CONCEPT"], provisional). Such a request needs a drawing
     * or a sample photo / render on file, and its assumptions.
     */
    minSpecExemptClasses: z.array(z.string().min(1)).default([]),
    /** FB-02 (F-067): shown when another class is chosen (app_setting `intake_redirect_message`; D-030). */
    redirectMessage: z.string().min(1),
    /** drawing_status codes that mean a drawing exists (value_list meta `hasDrawing`). */
    drawingProvidedCodes: z.array(z.string()),
    /**
     * FB-02: the "Custom" codes (value-list meta `freeText`) of the neck and color lists; picking one
     * needs a short description.
     */
    customCodes: z
      .partialRecord(z.enum(CUSTOM_LIST_FIELDS as [string, ...string[]]), z.array(z.string()))
      .default({}),
    /**
     * FB-48 (N1209-03): the `color_type` codes whose meta says `likeItem` (In-house colour): picking one
     * makes the like item required. Empty: the like item is never required.
     */
    likeItemColorCodes: z.array(z.string()).default([]),
    /** FB-02 (F-013): component code → the follow-up fields it asks for (`component` meta `followUps`). */
    componentFollowUps: z
      .record(z.string(), z.array(z.enum(COMPONENT_FOLLOW_UP_FIELDS)))
      .default({}),
    /** FB-02 (F-075): longest "Quote variants requested" note (app_setting `intake_variants_note_max_length`). */
    variantsNoteMaxLength: z.number().int().positive().default(300),
    /**
     * FB-34 (N1201-02, provisional): longest "End user" and "Distributor or filler" (app_setting
     * `intake_end_user_distributor_max_length`, seeded 200). The only limit: the columns have no database cap.
     */
    endUserDistributorMaxLength: z.number().int().positive().default(200),
    /**
     * FB-34 (N1201-04, provisional, seeded OFF): each item asks "no channel conflict confirmed" (an
     * optional, unticked box). Off: the answer is not shown and not stored (cleared at submit).
     */
    channelConflictCheckEnabled: z.boolean().default(false),
    /**
     * FB-49 (N1209-05, provisional): the Salesforce account ids Pretium treats as distributors (app_setting
     * `intake_distributor_account_ids`, seeded empty), in their 15-character form. A listed account is a
     * distributor whatever the KAM's box says; the end user is then required.
     */
    distributorAccountIds: z.array(z.string()).default([]),
    /**
     * FB-51 (N1209-06, provisional): the Resin codes that are a blend choice (value-list meta `blend`,
     * seeded `BLEND`). While an item's resin is one, it needs blend rows (`resin_blend`).
     */
    resinBlendCodes: z.array(z.string()).default([]),
    /** FB-51: the ACTIVE Resin codes a blend row may pick (not a blend, not Other, not `blendPart: false`). */
    resinBlendPartCodes: z.array(z.string()).default([]),
    /** FB-51: the most rows in a blend (app_setting `intake_resin_blend_max_rows`, seeded 4, provisional). */
    resinBlendMaxRows: z.number().int().min(2).default(4),
    /**
     * FB-09 (F-019, D-016 default, provisional): longest packaging note (characters) for a NEW edit
     * (app_setting `intake_free_text_max_length`). An older, longer value stays readable.
     */
    freeTextMaxLength: z.number().int().positive().default(500),
    /**
     * FB-02 (F-016, D-018): without a bottle or competitor drawing attached, every one of these must be
     * filled to submit (app_setting `intake_min_spec_fields`, provisional). Empty = no minimum spec.
     */
    minSpecFields: z.array(z.enum(MIN_SPEC_KEYS)).default([...MIN_SPEC_KEYS]),
    /**
     * FB-11 (F-080): payment terms that are standard (app_setting `standard_payment_terms`, seeded
     * ["NET_15","NET_30"], provisional; A-012). Anything else is flagged non-standard, with who must approve it (FB-31: terms_exception_routes).
     */
    standardPaymentTerms: z.array(z.string().min(1)).default([]),
    /** FB-11 (F-080): `price_basis` codes whose meta says `delivered`; the freight fields apply to them. */
    deliveredPriceBasisCodes: z.array(z.string().min(1)).default([]),
    /**
     * FB-15 (W13-03): `freight_type` codes whose meta says `freeText` ("Other"): "Special freight
     * arrangements" is then required.
     */
    freightOtherCodes: z.array(z.string().min(1)).default([]),
    /**
     * FB-15 (W13-09): `tooling_funding_model` codes whose meta says `customerShare` ("Shared"): the
     * optional "Customer share %" applies to them and is cleared otherwise.
     */
    sharedFundingCodes: z.array(z.string().min(1)).default([]),
    /**
     * FB-15 (W13-03): longest description of an "Other" product family, component or decoration
     * (app_setting `intake_other_description_max_length`, seeded 200, provisional).
     */
    otherDescriptionMaxLength: z.number().int().positive().default(200),
    /** FB-19 (W13-32): the most items one quote may hold (app_setting `quote_items_max`, seeded 20, provisional). */
    itemsMax: z.number().int().positive().default(20),
    /**
     * FB-12 (F-073): the active `sub_market` codes and the market each belongs to (value-list meta `market`).
     * A sub-market must belong to the quote's market. FB-15 (W13-02, D-006 owner Bailey Schmitt): required
     * through `intake_required_fields` (provisional), like the market.
     */
    subMarketMarkets: z.record(z.string(), z.string()).default({}),
    /**
     * DR-cross-cutting-02: the ACTIVE codes of each value list an intake field picks from (list key →
     * codes, `value_list`). A list that is absent is not checked (unit tests, older callers).
     */
    listCodes: z.record(z.string(), z.array(z.string())).optional(),
    /**
     * FB-10 (F-066): platform-minimum warning (app_setting `intake_guardrails`, seeded OFF, provisional).
     * A non-blocking amber warning; recorded on the quote for G1.
     */
    guardrails: intakeGuardrailsSchema.default(INTAKE_GUARDRAILS_OFF),
  })
  .strict();

export type IntakeConfig = z.infer<typeof intakeConfigSchema>;
export type IntakeConfigInput = z.input<typeof intakeConfigSchema>;

export const parseIntakeConfig = (input: IntakeConfigInput): IntakeConfig =>
  intakeConfigSchema.parse(input);

export const INTAKE_ISSUE_CODES = [
  // blocking
  'MISSING_FIELD',
  'SHIP_TO_REASON_REQUIRED',
  'INVALID_VALUE',
  /** FB-02 (F-007, D-011): the opportunity has no Salesforce Account; the customer always comes from SF. */
  'SF_ACCOUNT_REQUIRED',
  // warnings
  /** FB-02 (F-067): only the allowed classes (CCQ) can be submitted; the rest go to the pricing app. */
  'REQUEST_CLASS_NOT_ALLOWED',
  /** FB-02 (F-016): no bottle / competitor drawing and the minimum spec is incomplete. */
  'DRAWING_OR_MIN_SPEC_REQUIRED',
  /** FB-24 (N17-03): a concept request has neither a drawing nor a sample photo / render on file. */
  'RENDER_OR_DRAWING_REQUIRED',
  'VOLUME_PLACEHOLDER',
  /** FB-10 (F-066): the volume is below the platform minimum. A warning; the submit still goes. */
  'BELOW_PLATFORM_MINIMUM',
  'DRAWING_MISSING',
  'ENRICH',
] as const;
export type IntakeIssueCode = (typeof INTAKE_ISSUE_CODES)[number];

export interface IntakeIssue {
  code: IntakeIssueCode;
  /** snake_case field (dotted for nested values); comma-separated when several satisfy the rule. */
  field: string;
  message: string;
  /** FB-02 (F-016): for DRAWING_OR_MIN_SPEC_REQUIRED, the minimum-spec fields still missing (snake_case). */
  missing?: string[];
  /** FB-19: the item (1…n) a product-field issue belongs to; absent for a request-level issue. */
  item?: number;
}

export interface IntakeEvaluation {
  /** Stop the submit. */
  blocking: IntakeIssue[];
  /** Shown in amber; never stop the submit. */
  warnings: IntakeIssue[];
  ready: boolean;
}

type Address = Partial<Record<'line1' | 'city' | 'state' | 'postal' | 'country', unknown>>;

const norm = (v: unknown): string => {
  if (typeof v === 'string') return v.trim().toLowerCase().replace(/\s+/g, ' ');
  return typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
};

/**
 * Ship-to differs from the customer default (case, spacing and blank-vs-null ignored). FB-15 (W13-01 d):
 * filling a part Salesforce left blank (a default with no state) is not a change and needs no reason;
 * changing or clearing a part Salesforce has is.
 */
export function shipToChanged(shipTo: unknown, original: unknown): boolean {
  if (!original || typeof original !== 'object') return false;
  const a = (shipTo ?? {}) as Address;
  const b = original as Address;
  return (['line1', 'city', 'state', 'postal', 'country'] as const).some(
    (k) => norm(b[k]) !== '' && norm(a[k]) !== norm(b[k]),
  );
}

/** "Is this the customer's real annual volume?" Today it is "almost always entered as one million". */
export function isPlaceholderVolume(
  volume: unknown,
  guard: IntakeConfig['volumePlaceholder'],
): boolean {
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume <= 0) return false;
  if (guard.values.includes(volume)) return true;
  return guard.roundMultiple !== null && volume % guard.roundMultiple === 0;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A real calendar day. The pattern alone takes 2026-11-31, which a date column refuses: the draft looked
 * ready and the submit failed in the database. A date picker shows such a value as blank, so the issue
 * has to say to pick the date again.
 */
function isCalendarDay(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}
const NOT_A_DAY = 'is not a real calendar date. Pick the date again.';

/** Day of the month of the `n`th Sunday of `month` (0-based) in `year`. */
function nthSunday(year: number, month: number, n: number): number {
  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + ((7 - firstDow) % 7) + (n - 1) * 7;
}

/**
 * Today's calendar date (YYYY-MM-DD) where the need-by dates are judged: US Central, Pretium HQ
 * (CLAUDE.md "Time"). A KAM at 9 PM Central on the 5th is still on the 5th. US daylight time runs
 * from 2 AM on the second Sunday of March to 2 AM on the first Sunday of November (CDT = UTC-5,
 * CST = UTC-6); computed here so the result doesn't depend on the runtime's time-zone data.
 */
export function todayInCentral(now: Date): string {
  const year = now.getUTCFullYear();
  const dstStart = Date.UTC(year, 2, nthSunday(year, 2, 2), 8); // 2 AM CST
  const dstEnd = Date.UTC(year, 10, nthSunday(year, 10, 1), 7); // 2 AM CDT
  const t = now.getTime();
  const offsetHours = t >= dstStart && t < dstEnd ? -5 : -6;
  return new Date(t + offsetHours * 3_600_000).toISOString().slice(0, 10);
}

/**
 * FB-02 (F-009): "Quote needed by" must be after today; "Product needed by" (best estimate of launch
 * need) on or after it. Presence is config (`intake_required_fields`); this only checks the order.
 */
export function needByDateIssues(values: FieldValues, now: Date): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  const quoteBy = values.quote_needed_by;
  const productBy = values.product_needed_by;
  const quoteOk = typeof quoteBy === 'string' && isCalendarDay(quoteBy);
  if (isPresent(quoteBy)) {
    if (!quoteOk) {
      issues.push({
        code: 'INVALID_VALUE',
        field: 'quote_needed_by',
        message:
          typeof quoteBy === 'string' && ISO_DATE.test(quoteBy)
            ? `Quote needed by ${NOT_A_DAY}`
            : 'Quote needed by must be a date (YYYY-MM-DD)',
      });
    } else if (typeof quoteBy === 'string' && quoteBy <= todayInCentral(now)) {
      issues.push({
        code: 'INVALID_VALUE',
        field: 'quote_needed_by',
        message: 'Quote needed by must be after today',
      });
    }
  }
  if (isPresent(productBy)) {
    if (typeof productBy !== 'string' || !isCalendarDay(productBy)) {
      issues.push({
        code: 'INVALID_VALUE',
        field: 'product_needed_by',
        message:
          typeof productBy === 'string' && ISO_DATE.test(productBy)
            ? `Product needed by ${NOT_A_DAY}`
            : 'Product needed by must be a date (YYYY-MM-DD)',
      });
    } else if (quoteOk && typeof quoteBy === 'string' && productBy < quoteBy) {
      issues.push({
        code: 'INVALID_VALUE',
        field: 'product_needed_by',
        message: 'Product needed by must be on or after Quote needed by',
      });
    }
  }
  return issues;
}

/**
 * FB-12 (F-073): the sub-market must be an active one that belongs to the quote's market (Melanie Rasche,
 * 2026-11-09). The API names the problem `subMarket`. Whether a blank blocks is config: FB-15 (W13-02) adds
 * `present('sub_market')` to `intake_required_fields`. That is right while every active market has
 * sub-markets (all 8 do today). The rules DSL cannot say "only if the market has sub-markets": if a market
 * without sub-markets is ever added, that exception belongs here (a blank is fine for such a market), not
 * in the rule.
 */
export function subMarketIssues(values: FieldValues, config: IntakeConfig): IntakeIssue[] {
  const sub = values.sub_market;
  if (!isPresent(sub) || typeof sub !== 'string') return [];
  const parent = config.subMarketMarkets[sub];
  if (parent === undefined) {
    return [
      { code: 'INVALID_VALUE', field: 'sub_market', message: 'Pick a sub-market from the list' },
    ];
  }
  if (values.market !== parent) {
    return [
      {
        code: 'INVALID_VALUE',
        field: 'sub_market',
        message:
          'This sub-market does not belong to the chosen market. Pick one of its sub-markets.',
      },
    ];
  }
  return [];
}

/**
 * DR-cross-cutting-02: the intake fields that pick from a value list (snake_case field → list key and the
 * words for "Pick a … from the list"). `sub_market` and `request_class` have their own checks above.
 */
export const INTAKE_LIST_FIELDS: Readonly<Record<string, { list: string; label: string }>> = {
  product_family: { list: 'product_family', label: 'product family' },
  components: { list: 'component', label: 'component' },
  market: { list: 'market', label: 'market' },
  resin: { list: 'resin', label: 'resin' },
  pcr_level: { list: 'pcr_level', label: 'PCR level' },
  additive: { list: 'additive', label: 'additive' },
  neck_diameter: { list: 'neck_diameter', label: 'neck diameter' },
  neck_finish_type: { list: 'neck_finish_type', label: 'neck finish type' },
  neck_special_feature: { list: 'neck_special_feature', label: 'neck special feature' },
  color_type: { list: 'color_type', label: 'color' },
  labels_purchased_by: { list: 'labels_purchased_by', label: '"labels purchased by" option' },
  // FB-24 (N17-02): several decoration types at once (`decoration_types`, a list of codes).
  decoration_types: { list: 'decoration_type', label: 'decoration type' },
  packaging_type: { list: 'packaging_type', label: 'packaging type' },
  drawing_status: { list: 'drawing_status', label: 'drawing status' },
  requested_payment_terms: { list: 'requested_payment_terms', label: 'payment term' },
  tooling_funding_model: { list: 'tooling_funding_model', label: 'tooling funding model' },
  price_basis: { list: 'price_basis', label: 'price basis' },
  freight_type: { list: 'freight_type', label: 'freight type' },
};

/**
 * DR-cross-cutting-02 (Sev-2): every list-backed intake field must hold an ACTIVE code of its value list
 * (the UI only offers those; the server is the control). `keep` holds the values the quote already had
 * (a rework of an older quote): a retired value it already carries stays readable and resubmittable;
 * only a new write of a retired or unknown code is refused, with the sub-market check's wording.
 */
export function listValueIssues(
  values: FieldValues,
  config: Pick<IntakeConfig, 'listCodes'>,
  keep: FieldValues = {},
): IntakeIssue[] {
  const lists = config.listCodes;
  if (!lists) return [];
  const issues: IntakeIssue[] = [];
  for (const [field, { list, label }] of Object.entries(INTAKE_LIST_FIELDS)) {
    const active = lists[list];
    if (!active) continue;
    const kept = keep[field];
    const allowed = (code: string) =>
      active.includes(code) ||
      code === kept ||
      (Array.isArray(kept) && (kept as unknown[]).includes(code));
    const value = values[field];
    const codes = Array.isArray(value) ? value : isPresent(value) ? [value] : [];
    if (codes.some((code) => typeof code !== 'string' || !allowed(code))) {
      issues.push({
        code: 'INVALID_VALUE',
        field,
        message: `Pick ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label} from the list`,
      });
    }
  }
  return issues;
}

/**
 * FB-19: `listValueIssues` for intake values that may hold `items`: the request's list fields once, each
 * item's list fields against its own values (the issue carries the item's number).
 */
export function intakeListValueIssues(
  values: FieldValues,
  config: Pick<IntakeConfig, 'listCodes'>,
  keep: FieldValues = {},
): IntakeIssue[] {
  const items = intakeItemValues(values);
  if (!items) return listValueIssues(values, config, keep);
  const { items: _items, ...request } = values;
  return [
    ...listValueIssues(request, config, keep).filter((i) => !isItemField(i.field)),
    ...items.flatMap((item, index) =>
      listValueIssues(item, config, keep)
        .filter((i) => isItemField(i.field))
        .map((i) => ({ ...i, item: index + 1 })),
    ),
  ];
}

/**
 * FB-12: the sub-market to store after a market change. Kept while it still belongs to the (new) market,
 * otherwise cleared (a market change must not leave the old market's sub-market behind).
 */
export function subMarketAfterMarketChange(
  subMarket: string | null | undefined,
  market: string | null | undefined,
  subMarketMarkets: Readonly<Record<string, string>>,
): string | null {
  if (!subMarket) return null;
  return market && subMarketMarkets[subMarket] === market ? subMarket : null;
}

/** Detail fields with their own limit (`INTAKE_TEXT_LIMITS` or a setting), checked below rather than at 120. */
const OTHER_DETAIL_OWN_LIMIT = new Set<string>([
  'resin_grade',
  'additives',
  'pcr_level_other',
  'packaging_notes',
  ...OTHER_DESCRIPTION_FIELDS,
]);

/**
 * FB-15: the list's "Other" / "Custom" value (meta `freeText`) is picked, so its description applies.
 * Components are a multi-pick; the decoration type counts only while Decoration is a picked component.
 */
export function customValuePicked(
  values: FieldValues,
  config: Pick<IntakeConfig, 'customCodes' | 'componentFollowUps'>,
  list: CustomListField,
): boolean {
  const codes = config.customCodes[list] ?? [];
  if (codes.length === 0) return false;
  // FB-48 (N1209-01): the colour applies only while "Colour is added to the resin" is ticked.
  if (list === 'color_type' && !colorAdded(values)) return false;
  const field = CUSTOM_LIST_VALUE_FIELD[list] ?? list;
  if (
    (COMPONENT_FOLLOW_UP_FIELDS as readonly string[]).includes(field) &&
    !activeFollowUps(values.components, config.componentFollowUps).includes(
      field as (typeof COMPONENT_FOLLOW_UP_FIELDS)[number],
    )
  ) {
    return false;
  }
  const value = values[field];
  if (typeof value === 'string') return codes.includes(value);
  return Array.isArray(value) && value.some((c) => typeof c === 'string' && codes.includes(c));
}

const tooLong = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > max;

/**
 * FB-02 product facts: a "Custom" neck or color value needs its description (F-010, F-023), a
 * customer-specified resin needs the supplier / grade (F-011), picked components need their
 * follow-ups (F-013), and the short texts stay short.
 */
export function productFactIssues(values: FieldValues, config: IntakeConfig): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  const missing = (field: string, message: string) =>
    issues.push({ code: 'MISSING_FIELD', field, message });
  const invalid = (field: string, message: string) =>
    issues.push({ code: 'INVALID_VALUE', field, message });

  for (const field of CUSTOM_LIST_FIELDS) {
    const description = CUSTOM_DESCRIPTION_FIELDS[field];
    if (customValuePicked(values, config, field)) {
      if (!isPresent(values[description])) missing(description, `${description} is required`);
    }
    // FB-09: resin_grade, pcr_level_other and additives have their own limits (checked below / by the field).
    if (
      !OTHER_DETAIL_OWN_LIMIT.has(description) &&
      tooLong(values[description], INTAKE_TEXT_LIMITS.custom_description)
    ) {
      invalid(description, `Keep it to ${INTAKE_TEXT_LIMITS.custom_description} characters`);
    }
  }
  for (const field of OTHER_DESCRIPTION_FIELDS) {
    if (tooLong(values[field], config.otherDescriptionMaxLength)) {
      invalid(field, `Keep it to ${config.otherDescriptionMaxLength} characters`);
    }
  }
  if (tooLong(values.packaging_notes, config.freeTextMaxLength)) {
    invalid('packaging_notes', `Keep it to ${config.freeTextMaxLength} characters`);
  }
  if (tooLong(values.concept_assumptions, INTAKE_TEXT_LIMITS.concept_assumptions)) {
    invalid(
      'concept_assumptions',
      `Keep the assumptions to ${INTAKE_TEXT_LIMITS.concept_assumptions.toLocaleString('en-US')} characters`,
    );
  }
  if (tooLong(values.pcr_level_other, INTAKE_TEXT_LIMITS.pcr_level_other)) {
    invalid('pcr_level_other', `Keep it to ${INTAKE_TEXT_LIMITS.pcr_level_other} characters`);
  }
  // FB-48 (N1209-01, N1209-03): beside the "Other" details above (PCR Other → pcr_level_other).
  issues.push(...colorIssues(values, config));

  if (
    values.resin_customer_specified === true &&
    !isPresent(values.resin_grade) &&
    !issues.some((i) => i.field === 'resin_grade') // already asked for by an Other resin (FB-09)
  ) {
    missing('resin_grade', 'resin_grade is required');
  }
  if (tooLong(values.resin_grade, INTAKE_TEXT_LIMITS.resin_grade)) {
    invalid('resin_grade', `Keep it to ${INTAKE_TEXT_LIMITS.resin_grade} characters`);
  }
  if (tooLong(values.additives, INTAKE_TEXT_LIMITS.additives)) {
    invalid('additives', `Keep it to ${INTAKE_TEXT_LIMITS.additives} characters`);
  }
  if (tooLong(values.quote_variants_note, config.variantsNoteMaxLength)) {
    invalid(
      'quote_variants_note',
      `Keep the variants note to ${config.variantsNoteMaxLength} characters`,
    );
  }
  // FB-34 (N1201-02): one Admin-editable limit for both, and no database cap above it.
  for (const field of ['end_user_name', 'distributor_or_filler_name'] as const) {
    if (tooLong(values[field], config.endUserDistributorMaxLength)) {
      invalid(field, `Keep it to ${config.endUserDistributorMaxLength} characters`);
    }
  }

  for (const field of activeFollowUps(values.components, config.componentFollowUps)) {
    const value = values[field];
    if (!isPresent(value)) {
      missing(field, `${field} is required`);
    } else if (
      field === 'decoration_print_colors' &&
      !(
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= PRINT_COLORS_RANGE.min &&
        value <= PRINT_COLORS_RANGE.max
      )
    ) {
      invalid(
        field,
        `Number of print colors must be a whole number from ${PRINT_COLORS_RANGE.min} to ${PRINT_COLORS_RANGE.max}`,
      );
    }
  }
  if (tooLong(values.liner_spec, INTAKE_TEXT_LIMITS.liner_spec)) {
    invalid('liner_spec', `Keep it to ${INTAKE_TEXT_LIMITS.liner_spec} characters`);
  }
  return issues;
}

/** FB-48 (N1209-01): the colour box is ticked (an absent box, an item from before FB-48, is not). */
export const colorAdded = (values: FieldValues): boolean => values.color_added === true;

/**
 * FB-48 (N1209-02): the item holds a colour code the list no longer offers (Natural, Stock white or Stock
 * black on an item from before FB-48). It is kept as it is and never blocks. Unknown when the active codes
 * are not known (`listCodes` absent, or no active colour at all): then it counts as offered.
 */
export function retiredColor(
  values: FieldValues,
  config: Pick<IntakeConfig, 'listCodes'>,
): boolean {
  const code = values.color_type;
  const active = config.listCodes?.color_type;
  return (
    typeof code === 'string' &&
    code !== '' &&
    !!active &&
    active.length > 0 &&
    !active.includes(code)
  );
}

/**
 * FB-48 (N1209-01, N1209-03): "Colour is added to the resin" needs a colour; an in-house colour (a code
 * with meta `likeItem`) needs the like item; the like item stays short. Blocks the submit like the other
 * conditional answers. An item whose box is clear, or that keeps a retired colour, is never blocked here.
 */
export function colorIssues(
  values: FieldValues,
  config: Pick<IntakeConfig, 'likeItemColorCodes'>,
): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  if (colorAdded(values)) {
    if (!isPresent(values.color_type)) {
      issues.push({
        code: 'MISSING_FIELD',
        field: 'color_type',
        message: 'Pick the colour: in-house or custom',
      });
    } else if (
      typeof values.color_type === 'string' &&
      config.likeItemColorCodes.includes(values.color_type) &&
      !isPresent(values.like_item_ref)
    ) {
      issues.push({
        code: 'MISSING_FIELD',
        field: 'like_item_ref',
        message: 'An in-house colour needs a like item, so Pricing can read its colour cost',
      });
    }
  }
  if (tooLong(values.like_item_ref, INTAKE_TEXT_LIMITS.like_item_ref)) {
    issues.push({
      code: 'INVALID_VALUE',
      field: 'like_item_ref',
      message: `Keep it to ${INTAKE_TEXT_LIMITS.like_item_ref} characters`,
    });
  }
  return issues;
}

/**
 * F-016: is there a drawing (`has_drawing_attachment`: a bottle or competitor drawing on the draft or
 * quote), and which minimum-spec fields are still empty. Where attachments aren't known (a stored
 * quote's completeness check), a drawing status from `drawingProvidedCodes` stands in for the file.
 */
export function drawingOrSpecStatus(
  values: FieldValues,
  config: IntakeConfig,
): { drawingAttached: boolean; missing: string[]; specComplete: boolean; satisfied: boolean } {
  const attached = values.has_drawing_attachment;
  const drawingAttached =
    typeof attached === 'boolean'
      ? attached
      : typeof values.drawing_status === 'string' &&
        config.drawingProvidedCodes.includes(values.drawing_status);
  // FB-48 (N1209-01): "colour not added" answers the colour; it is missing only while the box is ticked.
  const missing = config.minSpecFields
    .flatMap((key) => MIN_SPEC_FIELDS[key])
    .filter((field) => !isPresent(values[field]) && (field !== 'color_type' || colorAdded(values)));
  const specComplete = missing.length === 0;
  return { drawingAttached, missing, specComplete, satisfied: drawingAttached || specComplete };
}

/** F-015, F-016, F-014: mold modification details, dimensions and the RFP link. */
export function moldAndLinkIssues(values: FieldValues): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  if (values.modify_existing_mold === true) {
    for (const field of ['existing_mold_ref', 'mold_change_description']) {
      if (!isPresent(values[field])) {
        issues.push({ code: 'MISSING_FIELD', field, message: `${field} is required` });
      }
    }
  }
  for (const field of ['existing_mold_ref', 'mold_change_description', 'rfp_link'] as const) {
    if (tooLong(values[field], INTAKE_TEXT_LIMITS[field])) {
      issues.push({
        code: 'INVALID_VALUE',
        field,
        message: `Keep it to ${INTAKE_TEXT_LIMITS[field]} characters`,
      });
    }
  }
  for (const field of DIMENSION_FIELDS) {
    const v = values[field];
    if (
      isPresent(v) &&
      !(typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= DIMENSION_MAX)
    ) {
      issues.push({
        code: 'INVALID_VALUE',
        field,
        message: 'Enter a number above zero',
      });
    }
  }
  const link = values.rfp_link;
  if (isPresent(link) && !(typeof link === 'string' && RFP_LINK_PATTERN.test(link.trim()))) {
    issues.push({
      code: 'INVALID_VALUE',
      field: 'rfp_link',
      message: 'Use a full https:// link',
    });
  }
  return issues;
}

/**
 * Fields whose value no longer applies and is cleared when the intake is stored: a description for a
 * value that isn't "Custom", the resin grade without the checkbox, a follow-up of a component that
 * isn't picked (F-013 "cleared when it is deselected").
 */
export function inapplicableIntakeFields(values: FieldValues, config: IntakeConfig): string[] {
  const out: string[] = [];
  for (const field of CUSTOM_LIST_FIELDS) {
    if (!customValuePicked(values, config, field)) {
      const detail = CUSTOM_DESCRIPTION_FIELDS[field];
      // FB-09: the additives and packaging notes are optional for any other choice, so never cleared here.
      if (detail !== 'additives' && detail !== 'packaging_notes') out.push(detail);
    }
  }
  // The resin grade also stays while the customer specifies the resin (FB-02), independent of "Other".
  if (values.resin_customer_specified === true) {
    const i = out.indexOf('resin_grade');
    if (i >= 0) out.splice(i, 1);
  }
  if (values.modify_existing_mold !== true) {
    out.push('existing_mold_ref', 'mold_change_description');
  }
  // FB-48 (N1209-01): no colour is added, so no colour applies (the like item stays: it is useful without
  // one). A retired colour an old item keeps is not cleared: its box was never asked.
  if (!colorAdded(values) && !retiredColor(values, config)) {
    out.push('color_type', 'color_description');
  }
  const active = activeFollowUps(values.components, config.componentFollowUps);
  out.push(...COMPONENT_FOLLOW_UP_FIELDS.filter((f) => !active.includes(f)));
  // FB-11 (F-080): freight applies only to a delivered price.
  out.push(...inapplicableCommercialFields(values, config.deliveredPriceBasisCodes));
  // FB-15 (W13-09): the customer's share applies only while funding is Shared.
  if (!isSharedFunding(values.tooling_funding_model, config.sharedFundingCodes)) {
    out.push('customer_share_pct');
  }
  // FB-24 (N17-03): the assumptions belong to a concept request only.
  if (!isConceptRequest(values, config)) out.push('concept_assumptions');
  // FB-24 (D4): how long and the note apply only when the customer wants stock held.
  out.push(...inapplicableStockHoldFields(values));
  // FB-34 (N1201-04): the channel-conflict answer is stored only while the check is on.
  if (!config.channelConflictCheckEnabled) out.push('no_channel_conflict_confirmed');
  // FB-51 (N1209-06): the blend rows belong to a blend resin only.
  if (!isResinBlend(values.resin, config)) out.push('resin_blend');
  return out;
}

/**
 * FB-24 (N17-03): a concept / innovation request (its class is in `intake_min_spec_exempt_classes`). It is
 * CCQ work like any other, except that the no-drawing minimum spec does not block it.
 */
export function isConceptRequest(
  values: FieldValues,
  config: Pick<IntakeConfig, 'minSpecExemptClasses'>,
): boolean {
  const cls = values.request_class;
  return typeof cls === 'string' && config.minSpecExemptClasses.includes(cls);
}

/** FB-24 (N17-03): the plain words of the concept's file rule. */
export const RENDER_OR_DRAWING_MESSAGE = "Add the customer's render or photo, or a drawing";

/**
 * FB-24 (N17-03): a concept request's own rules. Its assumptions are required (and kept short), and it
 * needs a drawing (`has_drawing_attachment`) or a sample photo / render (`has_render_attachment`) on
 * file. Where the files are not known (a stored quote's completeness check: neither flag is a
 * boolean) the file rule is not judged.
 */
export function conceptIssues(values: FieldValues, config: IntakeConfig): IntakeIssue[] {
  if (!isConceptRequest(values, config)) return [];
  const issues: IntakeIssue[] = [];
  if (!isPresent(values.concept_assumptions)) {
    issues.push({
      code: 'MISSING_FIELD',
      field: 'concept_assumptions',
      message: 'concept_assumptions is required',
    });
  }
  const drawing = values.has_drawing_attachment;
  const render = values.has_render_attachment;
  if (
    (typeof drawing === 'boolean' || typeof render === 'boolean') &&
    drawing !== true &&
    render !== true
  ) {
    issues.push({
      code: 'RENDER_OR_DRAWING_REQUIRED',
      field: 'drawing_or_render',
      message: RENDER_OR_DRAWING_MESSAGE,
    });
  }
  return issues;
}

/** True for a quote that blocks a second CCQ quote on the same SF opportunity. */
export const isActiveQuoteStatus = (status: QuoteStatus): boolean => status !== 'closed';

/** FB-19: the items of an intake's values (`items`, each an item's snake_case values), or null for a flat one. */
export function intakeItemValues(values: FieldValues): FieldValues[] | null {
  const items = values.items;
  return Array.isArray(items)
    ? items.filter((i): i is FieldValues => !!i && typeof i === 'object')
    : null;
}

/** The issue key that tells two request-level issues apart (they repeat in every item's evaluation). */
const issueKey = (i: IntakeIssue) => `${i.code}|${i.field}|${i.message}`;

/**
 * FB-43 (N1204-17): warnings that name an item field but are about the quote, so a multi-item intake
 * reports them once, unprefixed. Drawings are the quote's (a drawing on the quote counts for every item,
 * `drawingCheck`), so "no drawing" is one line for the quote, not one per item. The per-item rule
 * `DRAWING_OR_MIN_SPEC_REQUIRED` stays per item: without a drawing, each item needs its minimum spec.
 */
const QUOTE_ONCE_WARNINGS: ReadonlySet<string> = new Set(['DRAWING_MISSING']);

/**
 * Blocking vs warning for an intake. Pure: the API calls it on every autosave (to show the review)
 * and again inside the submit transaction (the authority). `now` judges the need-by dates.
 *
 * FB-19 (W13-32): when `values.items` holds the items, the request fields are checked once and the
 * product fields per item: every rule runs against the request values plus one item's, an issue that
 * names an item field (`isItemField`) is that item's (`item` = its number, and with more than one item
 * the message starts "Item 2 (16 oz bottle): "), and the request-level issues are reported once. The
 * configured rules are not split by hand: which issues are per item follows from the fields they name.
 * Values without `items` (older callers, a stored quote) are checked as one flat intake, as before.
 */
export function evaluateIntake(
  values: FieldValues,
  config: IntakeConfig,
  now: Date,
  /** DR-cross-cutting-02: the reworked quote's own values (a retired code it already holds is kept). */
  keep: FieldValues = {},
): IntakeEvaluation {
  const items = intakeItemValues(values);
  if (!items) return evaluateIntakeFlat(values, config, now, keep);
  const { items: _items, ...request } = values;
  const blocking: IntakeIssue[] = [];
  const warnings: IntakeIssue[] = [];
  if (items.length === 0) {
    const flat = evaluateIntakeFlat(request, config, now, keep);
    blocking.push(...flat.blocking.filter((i) => !isItemField(i.field)), {
      code: 'MISSING_FIELD',
      field: 'items',
      message: 'Add at least one item',
    });
    warnings.push(...flat.warnings.filter((i) => !isItemField(i.field)));
    return { blocking, warnings, ready: false };
  }
  // A one-item intake is checked exactly as a flat one (same issues, same order), as before FB-19.
  if (items.length === 1 && config.itemsMax >= 1) {
    return evaluateIntakeFlat({ ...request, ...items[0]! }, config, now, keep);
  }
  if (items.length > config.itemsMax) {
    blocking.push({
      code: 'INVALID_VALUE',
      field: 'items',
      message: `A quote can hold up to ${config.itemsMax} items. Put the rest in a separate quote.`,
    });
  }
  const seenBlocking = new Set<string>();
  const seenWarnings = new Set<string>();
  const perItem: { blocking: IntakeIssue[]; warnings: IntakeIssue[] }[] = [];
  items.forEach((item, index) => {
    const itemNo = index + 1;
    const name = itemName(itemNo, typeof item.label === 'string' ? item.label : null);
    // A one-item intake reads exactly as before FB-19 (no item number, no item name).
    const own = (issue: IntakeIssue): IntakeIssue =>
      items.length > 1 ? { ...issue, item: itemNo, message: `${name}: ${issue.message}` } : issue;
    const result = evaluateIntakeFlat({ ...request, ...item }, config, now, keep);
    const mine = { blocking: [] as IntakeIssue[], warnings: [] as IntakeIssue[] };
    for (const issue of result.blocking) {
      if (isItemField(issue.field)) mine.blocking.push(own(issue));
      else if (!seenBlocking.has(issueKey(issue))) {
        seenBlocking.add(issueKey(issue));
        blocking.push(issue);
      }
    }
    for (const issue of result.warnings) {
      if (isItemField(issue.field) && !QUOTE_ONCE_WARNINGS.has(issue.code))
        mine.warnings.push(own(issue));
      else if (!seenWarnings.has(issueKey(issue))) {
        seenWarnings.add(issueKey(issue));
        warnings.push(issue);
      }
    }
    perItem.push(mine);
  });
  for (const mine of perItem) {
    blocking.push(...mine.blocking);
    warnings.push(...mine.warnings);
  }
  return { blocking, warnings, ready: blocking.length === 0 };
}

/** One flat intake (the request and one product): the rules as they were before FB-19. */
function evaluateIntakeFlat(
  values: FieldValues,
  config: IntakeConfig,
  now: Date,
  keep: FieldValues,
): IntakeEvaluation {
  const blocking: IntakeIssue[] = evaluateRules(config.requiredFields, values).map((e) => ({
    code: 'MISSING_FIELD',
    field: e.field ?? '',
    message: e.message,
  }));
  const warnings: IntakeIssue[] = [];

  // F-007 (D-011): new accounts start in Salesforce, so the customer is always the opportunity's SF
  // Account. An opportunity without one is fixed in Salesforce, not typed here.
  if (
    isPresent(values.sf_opportunity_id) &&
    !isPresent(getPath(values, 'customer.sf_account_id'))
  ) {
    blocking.push({
      code: 'SF_ACCOUNT_REQUIRED',
      field: 'customer.sf_account_id',
      message:
        'This opportunity has no Salesforce Account. Add the account to the opportunity in Salesforce, then pick it again.',
    });
  }

  blocking.push(...needByDateIssues(values, now));
  blocking.push(...productFactIssues(values, config));
  // FB-49 (N1209-05): a distributor customer needs the end user.
  blocking.push(...distributorIssues(values, config));
  // FB-51 (N1209-06): a blend needs its rows, totalling 100.
  blocking.push(...resinBlendIssues(values, config));
  blocking.push(...subMarketIssues(values, config));
  blocking.push(...listValueIssues(values, config, keep));
  blocking.push(...moldAndLinkIssues(values));
  const commercial = commercialInputIssues(values, {
    standardPaymentTerms: config.standardPaymentTerms,
    deliveredPriceBasisCodes: config.deliveredPriceBasisCodes,
    freightOtherCodes: config.freightOtherCodes,
    sharedFundingCodes: config.sharedFundingCodes,
  });
  blocking.push(...commercial.blocking);
  warnings.push(...commercial.warnings);

  // F-016 (D-018): a drawing, or the minimum spec, to advance. FB-24 (N17-03): not for a concept
  // request (the fields stay optional); it needs a render, a photo or a drawing instead.
  const drawingOrSpec = drawingOrSpecStatus(values, config);
  const concept = isConceptRequest(values, config);
  blocking.push(...conceptIssues(values, config));
  if (!drawingOrSpec.satisfied && !concept) {
    const words = drawingOrSpec.missing.map((f) => MIN_SPEC_FIELD_LABELS[f] ?? f).join(', ');
    blocking.push({
      code: 'DRAWING_OR_MIN_SPEC_REQUIRED',
      field: 'drawing_or_min_spec',
      message: `Attach a bottle or competitor drawing, or complete the minimum spec. Missing: ${words}.`,
      missing: drawingOrSpec.missing,
    });
  }

  const volume = values.est_annual_volume;
  if (
    isPresent(volume) &&
    !(typeof volume === 'number' && Number.isInteger(volume) && volume > 0)
  ) {
    blocking.push({
      code: 'INVALID_VALUE',
      field: 'est_annual_volume',
      message: 'Estimated annual volume must be a whole number of units above zero',
    });
  }
  const revenue = values.est_annual_revenue;
  if (isPresent(revenue) && !(typeof revenue === 'number' && revenue >= 0)) {
    blocking.push({
      code: 'INVALID_VALUE',
      field: 'est_annual_revenue',
      message: 'Estimated annual revenue cannot be negative',
    });
  }

  // Ship-to is governed: a change from the customer default needs a reason (B-09 makes it an override).
  if (
    shipToChanged(values.ship_to, values.ship_to_default) &&
    !isPresent(values.ship_to_override_reason)
  ) {
    blocking.push({
      code: 'SHIP_TO_REASON_REQUIRED',
      field: 'ship_to_override_reason',
      message: 'Say why the ship-to differs from the customer default',
    });
  }

  if (
    isPlaceholderVolume(volume, config.volumePlaceholder) &&
    values.est_annual_volume_confirmed !== true
  ) {
    warnings.push({
      code: 'VOLUME_PLACEHOLDER',
      field: 'est_annual_volume',
      message: "Is this the customer's real annual volume? Round defaults lead to rework.",
    });
  }

  // FB-10 (F-066): below the platform minimum is amber, never a block ("You can still submit").
  const belowMinimum = guardrailWarning(config.guardrails, {
    volume,
    processType: values.process_type,
  });
  if (belowMinimum) {
    warnings.push({
      code: belowMinimum.code,
      field: belowMinimum.field,
      message: belowMinimum.message,
    });
  }

  // No drawing on file is amber even when the minimum spec carries the submit (Danielle Leu: quotes
  // without a drawing take longer). A drawing status alone no longer counts (F-016).
  if (!drawingOrSpec.drawingAttached) {
    warnings.push({
      code: 'DRAWING_MISSING',
      field: 'drawing_status',
      message: 'Quotes without a drawing usually take longer.',
    });
  }

  // F-067: only CCQ work is submitted here; stock, stock-plus, price inquiries and pack-out evaluations
  // stay in the pricing application (configurable message, D-030 may move pack-out changes).
  const requestClass = values.request_class;
  if (!isPresent(requestClass)) {
    if (!blocking.some((b) => b.field === 'request_class'))
      blocking.push({
        code: 'MISSING_FIELD',
        field: 'request_class',
        message: 'request_class is required',
      });
  } else if (
    typeof requestClass !== 'string' ||
    !config.allowedRequestClasses.includes(requestClass)
  ) {
    blocking.push({
      code: 'REQUEST_CLASS_NOT_ALLOWED',
      field: 'request_class',
      message: config.redirectMessage,
    });
  }

  // Enrich: every other intake field that is empty is an amber "Engineering may ask about this".
  const flagged = new Set(
    [...blocking, ...warnings]
      .flatMap((i) => i.field.split(','))
      .concat(config.requiredFields.flatMap(fieldsReferenced)),
  );
  for (const field of INTAKE_FIELDS) {
    const covered = flagged.has(field) || [...flagged].some((f) => f.startsWith(`${field}.`));
    if (covered || NO_ENRICH_NUDGE.includes(field)) continue;
    // FB-48 (N1209-01): with no colour added there is no colour to ask about.
    if (field === 'color_type' && !colorAdded(values)) continue;
    if (!isPresent(getPath(values, field))) {
      warnings.push({ code: 'ENRICH', field, message: 'Engineering may ask about this.' });
    }
  }

  return { blocking, warnings, ready: blocking.length === 0 };
}

/**
 * Suggested standard description (Sarah Brennan's suggestion). The template is provisional config
 * (app_setting `intake_description_template`): `{field}` is replaced by its value, and a `[ … ]`
 * segment is dropped when any field inside it is empty. Example:
 * `"{container_size} {product_family}[, {resin}][ with {components}]"` → `16 oz Bottle, HDPE with Closure`.
 */
export function renderDescriptionTemplate(
  template: string,
  parts: Readonly<Record<string, string | readonly string[] | null | undefined>>,
): string {
  const text = (key: string) => {
    const v = parts[key];
    if (Array.isArray(v)) return (v as readonly string[]).filter((s) => s.trim()).join(', ');
    return typeof v === 'string' ? v.trim() : '';
  };
  const fill = (segment: string) => segment.replace(/\{(\w+)\}/g, (_, key: string) => text(key));
  const withOptional = template.replace(/\[([^\]]*)\]/g, (_, inner: string) => {
    const keys = [...inner.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    return keys.every((k) => text(k) !== '') ? fill(inner) : '';
  });
  return fill(withOptional)
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/^[\s,;·-]+|[\s,;·-]+$/g, '')
    .trim();
}
