import { randomUUID } from 'node:crypto';

import {
  INTAKE_ITEM_FIELDS,
  INTAKE_ITEMS_HARD_MAX,
  IntakeDraftData,
  IntakeItemData,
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
 * Confirmations a person gives in the wizard (rule 9: AI never decides). The API would accept them from
 * an assistant, so the tools refuse them: "starting a separate quote beside an open one", "this round
 * volume is real", "no channel conflict".
 */
export const HUMAN_ONLY_FIELDS: readonly string[] = [
  'separateQuoteConfirmed',
  'estAnnualVolumeConfirmed',
  'noChannelConflictConfirmed',
];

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
      'draftFields is the JSON Schema of the fields you may set. A field listed in lists takes only one of its codes (an array of codes when many is true); a code with meta.freeText needs the matching "…Custom" or "…Other" description; subMarket codes belong to the market in their meta.market. Fields with where "item" go on an item in items.',
    draftFields: draftJsonSchema(),
    lists,
    settings,
    attachmentKinds,
    leftOut: LEFT_OUT_OF_SCHEMA,
  };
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
