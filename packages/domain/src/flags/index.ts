import { z } from 'zod';

import { isCommercialKey } from '../policy/sensitivity';

/**
 * FB-58 (N1210-21, also N1209-13; Lawrence Monroe, Bailey Schmitt; provisional, switched off): answers that
 * raise a visible flag.
 *
 * A config list of (field, answers, label, help, severity, where to show it). When a quote holds one of the
 * listed answers, every screen named in `showOn` shows the same banner. A flag never blocks anything: intake
 * stays soft until Final Review, and no gate reads it. Bailey Schmitt agrees the list with the stakeholders;
 * until then the switch `flagged_answers_enabled` is seeded false and nothing is shown.
 *
 * `field` names a stored quote or item field from FLAGGED_ANSWER_FIELDS (an allowlist with a getter each), so
 * an Admin cannot point a flag at a field the rule cannot read. Pure: the caller passes the answers in.
 */

export const FLAGGED_ANSWERS_ENABLED_SETTING = 'flagged_answers_enabled';
export const FLAGGED_ANSWERS_SETTING = 'flagged_answers';
export const FLAGGED_ANSWERS_ENABLED_SEED = false;

/** Where a flag can be shown. */
export const FLAGGED_ANSWER_PLACES = [
  'quote_header',
  'engineering',
  'quoting',
  'final_review',
  'offer_letter',
] as const;
export type FlaggedAnswerPlace = (typeof FLAGGED_ANSWER_PLACES)[number];

export const FLAGGED_ANSWER_SEVERITIES = ['notice', 'warning'] as const;
export type FlaggedAnswerSeverity = (typeof FLAGGED_ANSWER_SEVERITIES)[number];

/** The answers the rule can read: once per quote, and once per item (each item checked on its own). */
export interface FlaggedAnswerSubject {
  priceBasis?: string | null;
  freightType?: string | null;
  requestedPaymentTerms?: string | null;
  toolingFundingModel?: string | null;
  returnableDunnage?: boolean | null;
  stockHoldRequested?: boolean | null;
  items?: readonly FlaggedAnswerItem[];
}
export interface FlaggedAnswerItem {
  itemNo: number;
  packagingType?: string | null;
  colorType?: string | null;
}

type Answer = string | boolean | null | undefined;
type FieldSpec =
  | {
      level: 'request';
      label: string;
      listKey: string | null;
      get(s: FlaggedAnswerSubject): Answer;
    }
  | { level: 'item'; label: string; listKey: string | null; get(i: FlaggedAnswerItem): Answer };

/**
 * The allowlist: the stored fields a flag may name (snake_case, as the intake names them), with the value
 * list their codes come from (null = a yes/no, answered "true" or "false"). Adding a field here is a code
 * change on purpose: the getter is what makes the field readable.
 */
export const FLAGGED_ANSWER_FIELDS = {
  price_basis: {
    level: 'request',
    label: 'Delivered or FOB',
    listKey: 'price_basis',
    get: (s) => s.priceBasis,
  },
  freight_type: {
    level: 'request',
    label: 'Freight',
    listKey: 'freight_type',
    get: (s) => s.freightType,
  },
  requested_payment_terms: {
    level: 'request',
    label: 'Payment terms the customer asked for',
    listKey: 'requested_payment_terms',
    get: (s) => s.requestedPaymentTerms,
  },
  tooling_funding_model: {
    level: 'request',
    label: 'Tooling funding',
    listKey: 'tooling_funding_model',
    get: (s) => s.toolingFundingModel,
  },
  returnable_dunnage: {
    level: 'request',
    label: 'Returnable dunnage',
    listKey: null,
    get: (s) => s.returnableDunnage,
  },
  stock_hold_requested: {
    level: 'request',
    label: 'Safety stock (stocking agreement)',
    listKey: null,
    get: (s) => s.stockHoldRequested,
  },
  packaging_type: {
    level: 'item',
    label: 'Pack-out',
    listKey: 'packaging_type',
    get: (i) => i.packagingType,
  },
  color_type: {
    level: 'item',
    label: 'Colour',
    listKey: 'color_type',
    get: (i) => i.colorType,
  },
} as const satisfies Record<string, FieldSpec>;
export type FlaggedAnswerField = keyof typeof FLAGGED_ANSWER_FIELDS;
export const FLAGGED_ANSWER_FIELD_KEYS = Object.keys(FLAGGED_ANSWER_FIELDS) as FlaggedAnswerField[];

const isField = (key: string): key is FlaggedAnswerField =>
  Object.prototype.hasOwnProperty.call(FLAGGED_ANSWER_FIELDS, key);

/** One entry of `flagged_answers`. */
export const flaggedAnswerRuleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]{1,40}$/, 'use lower-case letters, digits and _ (up to 40)'),
    field: z.string().min(1).max(60),
    answers: z.array(z.string().min(1).max(60)).min(1).max(20),
    label: z.string().trim().min(1).max(160),
    help: z.string().trim().max(400).default(''),
    severity: z.enum(FLAGGED_ANSWER_SEVERITIES),
    showOn: z.array(z.enum(FLAGGED_ANSWER_PLACES)).min(1),
  })
  .superRefine((rule, ctx) => {
    if (!isField(rule.field)) {
      ctx.addIssue({
        code: 'custom',
        path: ['field'],
        message: `"${rule.field}" is not a field a flag can read. Use one of: ${FLAGGED_ANSWER_FIELD_KEYS.join(', ')}`,
      });
      return;
    }
    if (FLAGGED_ANSWER_FIELDS[rule.field].listKey === null) {
      const bad = rule.answers.filter((a) => a !== 'true' && a !== 'false');
      if (bad.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['answers'],
          message: `"${rule.field}" is a yes/no: its answers are "true" or "false"`,
        });
      }
    }
  });
export type FlaggedAnswerRule = z.infer<typeof flaggedAnswerRuleSchema>;

export const flaggedAnswersSchema = z
  .array(flaggedAnswerRuleSchema)
  .max(50)
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    rules.forEach((r, i) => {
      if (seen.has(r.id)) {
        ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `"${r.id}" is listed twice` });
      }
      seen.add(r.id);
    });
  });

/**
 * The seeded list: one entry, delivered pricing (Lawrence Monroe, Dec 9: "we miss that a lot"). Provisional:
 * Bailey Schmitt agrees the list with the stakeholders (returnable dunnage, safety stock, terms are
 * candidates she named; none is seeded).
 */
export const FLAGGED_ANSWERS_SEED: readonly FlaggedAnswerRule[] = [
  {
    id: 'delivered_pricing',
    field: 'price_basis',
    answers: ['DELIVERED'],
    label: 'Delivered pricing requested: check the freight before quoting',
    help: 'The customer wants a delivered price, so the freight must be in the price.',
    severity: 'warning',
    showOn: ['quoting', 'final_review', 'offer_letter'],
  },
];

/** The switch; anything but `true` is off. */
export function flaggedAnswersEnabled(value: unknown): boolean {
  return value === true;
}

/** The stored list, or [] when it is missing or malformed (a bad row shows no flag rather than failing a read). */
export function parseFlaggedAnswers(value: unknown): FlaggedAnswerRule[] {
  const parsed = flaggedAnswersSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** One flag that applies to a quote. `itemNo` is null for a quote-level answer. */
export interface FlaggedAnswer {
  id: string;
  field: FlaggedAnswerField;
  fieldLabel: string;
  /** The stored answer (a list code, or "true" / "false"); the screen shows its label. */
  answer: string;
  /** The value list the answer comes from (null = a yes/no). */
  listKey: string | null;
  itemNo: number | null;
  label: string;
  help: string;
  severity: FlaggedAnswerSeverity;
  showOn: FlaggedAnswerPlace[];
}

export interface FlaggedAnswerOptions {
  enabled: boolean;
  rules: readonly FlaggedAnswerRule[];
  /**
   * Whether the reader sees commercial fields (`quote.read.commercialFields`). Without it (Finance) a flag
   * on a field the sensitivity registry calls commercial (e.g. `price_basis`) is not returned.
   */
  readsCommercialFields: boolean;
}

const asAnswer = (v: Answer): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'boolean' ? String(v) : v;

/**
 * The flags that apply to a quote, in the list's order (an item flag once per matching item, by item
 * number). Off, or no answer, raises nothing.
 */
export function flaggedAnswersFor(
  subject: FlaggedAnswerSubject,
  opts: FlaggedAnswerOptions,
): FlaggedAnswer[] {
  if (!opts.enabled) return [];
  const out: FlaggedAnswer[] = [];
  for (const rule of opts.rules) {
    if (!isField(rule.field)) continue;
    const field = rule.field;
    if (!opts.readsCommercialFields && isCommercialKey(field, [])) continue;
    const spec: FieldSpec = FLAGGED_ANSWER_FIELDS[field];
    const base = {
      id: rule.id,
      field,
      fieldLabel: spec.label,
      listKey: spec.listKey,
      label: rule.label,
      help: rule.help,
      severity: rule.severity,
      showOn: [...rule.showOn],
    };
    if (spec.level === 'request') {
      const answer = asAnswer(spec.get(subject));
      if (answer !== null && rule.answers.includes(answer)) {
        out.push({ ...base, answer, itemNo: null });
      }
    } else {
      const items = [...(subject.items ?? [])].sort((a, b) => a.itemNo - b.itemNo);
      for (const item of items) {
        const answer = asAnswer(spec.get(item));
        if (answer !== null && rule.answers.includes(answer)) {
          out.push({ ...base, answer, itemNo: item.itemNo });
        }
      }
    }
  }
  return out;
}

/**
 * FB-58 (N1210-21, Lawrence Monroe): the price basis a new intake starts on when the KAM has not chosen one
 * (a `price_basis` code, e.g. FOB_PLANT), or null for none, which is today's behaviour (the field starts
 * blank and a blank is a warning at submit). Seeded null: whether the intake may default to FOB waits on
 * Ben Whann (FB-58 question 2), because a default also silences the "Delivered or FOB is blank" warning.
 */
export const INTAKE_PRICE_BASIS_DEFAULT_SETTING = 'intake_price_basis_default';
export const INTAKE_PRICE_BASIS_DEFAULT_SEED: string | null = null;
export const intakePriceBasisDefaultSchema = z
  .string()
  .regex(/^[A-Z0-9_]{1,60}$/, 'a price_basis code, e.g. FOB_PLANT')
  .nullable();

/** The stored default, or null when it is unset or malformed. */
export function parseIntakePriceBasisDefault(value: unknown): string | null {
  const parsed = intakePriceBasisDefaultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The price basis a new draft starts on: the KAM's own choice when given; else the default, but only when
 * it is an active code of the `price_basis` list (an Admin who retires the entry retires the default).
 */
export function defaultPriceBasis(
  chosen: string | null | undefined,
  defaultCode: string | null,
  activeCodes: readonly string[],
): string | null {
  if (typeof chosen === 'string' && chosen !== '') return chosen;
  return defaultCode !== null && activeCodes.includes(defaultCode) ? defaultCode : null;
}

/** The flags one screen shows. */
export function flaggedAnswersOn(
  flags: readonly FlaggedAnswer[],
  place: FlaggedAnswerPlace,
): FlaggedAnswer[] {
  return flags.filter((f) => f.showOn.includes(place));
}
