import { randomUUID } from 'node:crypto';

import {
  INTAKE_ITEM_FIELDS,
  INTAKE_PERSON_ONLY_FIELD_NAMES,
  INTAKE_ITEMS_HARD_MAX,
  INTAKE_SOURCE_FIELDS,
  INTAKE_SOURCE_NOTE_MAX,
  INTAKE_SOURCES_PER_SAVE_MAX,
  IntakeDraftData,
  IntakeItemData,
  type IntakeFieldSourceInput,
  type PublicConfigResponse,
  type PublicValueListEntry,
} from '@ccq/contracts';
import { z } from 'zod';

/**
 * The draft fields that pick from a value list (camelCase draft key → value-list key), so the assistant
 * is given each one's ACTIVE codes from `GET /config/public` and never invents one. The same fields as
 * `INTAKE_LIST_FIELDS` in `packages/domain/src/intake/intake.ts` (which this package may not import),
 * plus `subMarket` and `requestClass`, which the domain checks on their own. `intake-schema.test.ts` fails
 * when the two drift apart. Which field uses which list is code; the codes themselves are config (rule 4)
 * and are always read live.
 */
export const LIST_FIELDS: Readonly<Record<string, string>> = {
  productFamily: 'product_family',
  components: 'component',
  market: 'market',
  subMarket: 'sub_market',
  requestClass: 'request_class',
  resin: 'resin',
  pcrLevel: 'pcr_level',
  additive: 'additive',
  neckDiameter: 'neck_diameter',
  neckFinishType: 'neck_finish_type',
  neckSpecialFeature: 'neck_special_feature',
  colorType: 'color_type',
  labelsPurchasedBy: 'labels_purchased_by',
  decorationTypes: 'decoration_type',
  packagingType: 'packaging_type',
  drawingStatus: 'drawing_status',
  requestedPaymentTerms: 'requested_payment_terms',
  toolingFundingModel: 'tooling_funding_model',
  priceBasis: 'price_basis',
  freightType: 'freight_type',
};

/**
 * Confirmations a person gives in the wizard (rule 9: AI never decides): "starting a separate quote
 * beside an open one", "this round volume is real", "no channel conflict". The one list is
 * `INTAKE_PERSON_ONLY_FIELDS` in the contracts. The API refuses a ticked one from any assistant (MCP-06:
 * 422 `person_only_confirmation`); the tools go further and refuse the field whatever its value, so the
 * assistant never sends it at all.
 */
export const HUMAN_ONLY_FIELDS: readonly string[] = INTAKE_PERSON_ONLY_FIELD_NAMES;

/**
 * Fields left out of the schema the assistant reads (it may still send the ones `get_opportunity`'s
 * `prefill` holds). Kept short so the schema stays readable.
 */
export const LEFT_OUT_OF_SCHEMA = {
  fromTheOpportunity: [
    'sfProductSpecs',
    'sfProductSpecsStatus',
    'sfShipToLocations',
    'estAnnualRevenueSf',
    'shipToDefault',
    'shipToSource',
  ],
  itemInternals: ['sfPrefill', 'linkedDrawingIds', 'duplicatedFrom'],
  deprecated: [
    'decorationType (use decorationTypes)',
    'the product fields at the top level (put them on an item in items)',
  ],
  humanOnly: HUMAN_ONLY_FIELDS,
} as const;

/** The fields of `shape` except `drop`. */
const without = (shape: Record<string, z.ZodType>, drop: readonly string[]) =>
  Object.fromEntries(Object.entries(shape).filter(([k]) => !drop.includes(k)));

/** One item as the assistant fills it: `key` may be left out for a new item (the tool makes one). */
const AssistantItem = z
  .object(
    without(IntakeItemData.shape, [
      'sfPrefill',
      'linkedDrawingIds',
      'duplicatedFrom',
      'decorationType',
      ...HUMAN_ONLY_FIELDS,
    ]),
  )
  .extend({
    key: z
      .string()
      .optional()
      .describe("The item's key. Leave it out for a new item; keep it to change an existing one."),
  });

/** The draft as the assistant fills it (for the JSON Schema `get_intake_schema` returns). */
export const AssistantDraftData = z
  .object(
    without(IntakeDraftData.shape, [
      ...INTAKE_ITEM_FIELDS,
      ...LEFT_OUT_OF_SCHEMA.fromTheOpportunity,
      ...HUMAN_ONLY_FIELDS,
    ]),
  )
  .extend({
    items: z
      .array(AssistantItem)
      .max(INTAKE_ITEMS_HARD_MAX)
      .optional()
      .describe('Every item of the quote. Sending items replaces the whole list.'),
  });

/** The JSON Schema of the draft fields, from the contracts (never copied). */
export function draftJsonSchema(): unknown {
  return z.toJSONSchema(AssistantDraftData, { io: 'input', unrepresentable: 'any' });
}

const ITEM_FIELD_SET = new Set<string>(INTAKE_ITEM_FIELDS);

interface ListView {
  list: string;
  /** `item`: set on each item in `items`; `request`: set once on the draft. */
  where: 'item' | 'request';
  many: boolean;
  codes: { code: string; label: string; meta?: Record<string, unknown> }[];
}

const codeOf = (e: PublicValueListEntry) => ({
  code: e.code,
  label: e.label,
  ...(Object.keys(e.meta).length > 0 ? { meta: e.meta } : {}),
});

/** The intake's public settings the assistant needs to fill a draft (all config, rule 4). */
const INTAKE_SETTINGS = [
  'intake_required_fields',
  'intake_min_spec_fields',
  'intake_min_spec_exempt_classes',
  'intake_default_request_class',
  'intake_allowed_request_classes',
  'intake_field_help',
  'intake_free_text_max_length',
  'intake_other_description_max_length',
  'intake_variants_note_max_length',
  'intake_end_user_distributor_max_length',
  'quote_items_max',
  'standard_payment_terms',
] as const;

/**
 * `get_intake_schema`'s answer: the draft's JSON Schema, each list-backed field's active codes and labels,
 * the intake settings and the file kinds a draft takes, all read from the contracts and the live config.
 */
export function intakeSchemaView(config: PublicConfigResponse) {
  const lists: Record<string, ListView> = {};
  for (const [field, list] of Object.entries(LIST_FIELDS)) {
    lists[field] = {
      list,
      where: ITEM_FIELD_SET.has(field) ? 'item' : 'request',
      many: field === 'components' || field === 'decorationTypes',
      codes: (config.valueLists[list] ?? []).map(codeOf),
    };
  }
  const settings = Object.fromEntries(
    INTAKE_SETTINGS.filter((k) => k in config.settings).map((k) => [k, config.settings[k]]),
  );
  const kinds = config.settings.attachment_kinds_by_place;
  const attachmentKinds =
    kinds && typeof kinds === 'object' && Array.isArray((kinds as { intake?: unknown }).intake)
      ? (kinds as { intake: unknown[] }).intake
      : [];
  return {
    howToRead:
      'draftFields is the JSON Schema of the fields you may set. A field listed in lists takes only one of its codes (an array of codes when many is true); a code with meta.freeText needs the matching "…Custom" or "…Other" description (a packagingType code with meta.freeText, Other or "Customer accepts several", needs packagingNotes: the description, or the ways the customer will take it); subMarket codes belong to the market in their meta.market. colorType is set only with colorAdded true (custom colour: colorDescription), and a colour code with meta.likeItem needs likeItemRef. With customerIsDistributor true (or an account on intake_distributor_account_ids) endUserName is required. A resin code with meta.blend (Blend of resins) needs resinBlend: rows {resin, pct}, two or more and at most intake_resin_blend_max_rows, each resin a resin code without meta.blend, meta.freeText or meta.blendPart false, each once, whole percents from 1 to 99 totalling 100; any other resin takes no rows. PCR stays pcrLevel. Fields with where "item" go on an item in items.',
    draftFields: draftJsonSchema(),
    lists,
    settings,
    attachmentKinds,
    sources: {
      howToUse: SOURCES_HOW_TO_USE,
      kinds: (config.valueLists.intake_source_kind ?? []).map(codeOf),
      answers: Object.fromEntries(
        Object.entries(INTAKE_SOURCE_FIELDS).map(([answer, f]) => [
          answer,
          { where: f.level, fields: f.fields },
        ]),
      ),
    },
    leftOut: LEFT_OUT_OF_SCHEMA,
  };
}

/** MCP-04: how `update_intake_draft`'s `sources` work, for `get_intake_schema`. */
const SOURCES_HOW_TO_USE =
  'When update_intake_draft sets a value you took from the customer\'s material (an email, a drawing, a bid file), give a source for that answer: its name from answers (e.g. "resin" covers resin and resinCustomerSpecified), a kind from kinds, and a short note a person can check ("RFQ email from the customer, 3 Nov"). Give none for a value the user typed in the chat. An item answer names its item: item (its position in the items you send in the same call, 1 = first) or itemKey. The same call must set the answer\'s fields. QuoteFlow shows the KAM which answers you filled, and drops the mark when a person changes the answer.';

/** MCP-04: one source as `update_intake_draft` takes it (the API's shape, plus `item`). */
export const SourceArg = z.object({
  fieldKey: z
    .string()
    .min(1)
    .max(64)
    .describe(
      'The answer, by its name in get_intake_schema sources.answers (e.g. "resin", "market")',
    ),
  item: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("An item answer's item: its position in the items you send in this call (1 = first)"),
  itemKey: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe("An item answer's item, by its key (instead of item)"),
  kind: z
    .string()
    .min(1)
    .max(60)
    .describe('Where it came from: a code in get_intake_schema sources.kinds'),
  note: z
    .string()
    .min(1)
    .max(INTAKE_SOURCE_NOTE_MAX)
    .describe(
      'Where exactly, in a few words a person can check, e.g. "RFQ email from the customer, 3 Nov"',
    ),
});
export type SourceArg = z.infer<typeof SourceArg>;

/**
 * MCP-04: the sources as the API takes them. `item` (a position in this call's items) becomes that item's
 * key, which the assistant does not know for an item it has just added. Which answers and kinds are
 * accepted, and that the save sets the answer, is the API's check (one place).
 */
export function resolveSources(
  sources: readonly SourceArg[],
  data: IntakeDraftData,
): IntakeFieldSourceInput[] {
  const problems: string[] = [];
  if (sources.length > INTAKE_SOURCES_PER_SAVE_MAX) {
    problems.push(`sources: at most ${INTAKE_SOURCES_PER_SAVE_MAX} in one call`);
  }
  const out = sources.map((s, i): IntakeFieldSourceInput => {
    const { item, itemKey, ...rest } = s;
    if (item !== undefined && itemKey !== undefined) {
      problems.push(`sources[${i}]: give item or itemKey, not both`);
      return rest;
    }
    if (item !== undefined) {
      const key = data.items?.[item - 1]?.key;
      if (!key) {
        problems.push(
          `sources[${i}].item: there is no item ${item} in the items you sent in this call`,
        );
        return rest;
      }
      return { ...rest, itemKey: key };
    }
    return itemKey !== undefined ? { ...rest, itemKey } : rest;
  });
  if (problems.length > 0) throw new FieldsRefusedError(problems);
  return out;
}

/** Why the assistant's fields were refused before anything was sent. */
export class FieldsRefusedError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('; '));
    this.name = 'FieldsRefusedError';
  }
}

const StrictItem = IntakeItemData.strict();

/**
 * Checks the assistant's fields with the same contract the web app sends (`IntakeDraftData`), strictly:
 * an unknown field name is refused (not silently dropped), and so is a confirmation only a person gives.
 * An item without a key gets a new one, as the wizard does. The API checks everything again.
 */
export function parseAssistantFields(fields: Record<string, unknown>): IntakeDraftData {
  const problems: string[] = [];
  const human = (obj: Record<string, unknown>, where: string) => {
    for (const k of HUMAN_ONLY_FIELDS) {
      if (k in obj) problems.push(`${where}${k}: a person confirms this in QuoteFlow`);
    }
  };
  human(fields, '');
  let items: unknown = fields.items;
  if (Array.isArray(items)) {
    items = items.map((item: unknown, i) => {
      if (!item || typeof item !== 'object') return item;
      const it = item as Record<string, unknown>;
      human(it, `items[${i}].`);
      const parsed = StrictItem.safeParse(it.key ? it : { ...it, key: randomUUID() });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          problems.push(`items[${i}].${issue.path.join('.')}: ${issue.message}`);
        }
        return it;
      }
      return parsed.data;
    });
  }
  const parsed = IntakeDraftData.strict().safeParse({
    ...fields,
    ...(items !== undefined ? { items } : {}),
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      // Item issues were already listed with their item number.
      if (issue.path[0] === 'items' && issue.path.length > 1) continue;
      const path = issue.path.join('.');
      problems.push(`${path ? `${path}: ` : ''}${issue.message}`);
    }
  }
  if (problems.length > 0) throw new FieldsRefusedError(problems);
  return parsed.data!;
}
