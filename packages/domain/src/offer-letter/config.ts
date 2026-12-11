import { z } from 'zod';

import { DomainError } from '../errors';

/**
 * FB-20 (F-070): the offer letter's wording and layout choices are **config, not code** (rule 4).
 * `app_setting.offer_letter_template` holds every business sentence on the letter, the row labels and
 * the rules for which price rows are required. It is seeded from the old Standard Quote Template
 * (`feedback/inputs/offer-letter-template-structure.md`), provisional and not approved by Legal; an
 * Admin edits it in the console without a deploy.
 *
 * Text is data, never markup: the renderer writes it through the Word library's text API. A sentence
 * may hold only the whitelisted `{{tokens}}` below; any other token makes the setting invalid.
 */

export const OFFER_LETTER_TOKENS = [
  'quoteNumber',
  'customerName',
  'validUntil',
  'paymentTerms',
  'priceBasis',
  'freight',
  'toolingFunding',
  'moldOwnership',
  // FB-24 (N17-03): a concept / innovation quote's assumptions (`quote.concept_assumptions`); blank for
  // any other request class, so its sentence drops itself.
  'conceptAssumptions',
  // FB-55 (N1210-11, N1210-12): the amortization period in months (`quote.terms_amortization_months`),
  // the tooling milestone note (`quote.terms_milestone_note`) and the up-front tooling figure ("$12,500.00").
  'amortizationMonths',
  'toolingMilestone',
  'upfrontAmount',
] as const;
export type OfferLetterToken = (typeof OFFER_LETTER_TOKENS)[number];

const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** The tokens a sentence uses, and any problem with it (an unknown token, a stray brace). */
export function sentenceTokens(text: string): { tokens: OfferLetterToken[]; error: string | null } {
  const tokens: OfferLetterToken[] = [];
  let error: string | null = null;
  for (const m of text.matchAll(TOKEN)) {
    const name = m[1] ?? '';
    if ((OFFER_LETTER_TOKENS as readonly string[]).includes(name)) {
      tokens.push(name as OfferLetterToken);
    } else {
      error = `unknown token {{${name}}} (allowed: ${OFFER_LETTER_TOKENS.map((t) => `{{${t}}}`).join(', ')})`;
    }
  }
  const rest = text.replace(TOKEN, '');
  if (!error && (rest.includes('{{') || rest.includes('}}'))) {
    error = 'a "{{" or "}}" that is not part of a token';
  }
  return { tokens, error };
}

const sentence = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .superRefine((s, ctx) => {
      const { error } = sentenceTokens(s);
      if (error) ctx.addIssue({ code: 'custom', message: error });
    });

/** Plain text with no token (labels, headings). */
const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes('{{') && !s.includes('}}'), 'labels take no tokens');

/** Optional free text (the legal entity, the address); blank = not printed. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes('{{') && !s.includes('}}'), 'takes no tokens')
    .default('');

/** When a price row must have a value for every item before a letter can be made. */
export const OFFER_ROW_REQUIRED = ['always', 'never', 'when_customer_funds_tooling'] as const;
export type OfferRowRequired = (typeof OFFER_ROW_REQUIRED)[number];

/** The item facts the Specifications table may show (the old template's "Other Assumptions"). */
export const OFFER_SPEC_FACTS = [
  'material',
  'color',
  'cavities',
  'gramWeight',
  'neckFinish',
  'decoration',
  'packaging',
  // FB-23 (N18-03): Engineering's estimated mold lead time (`eng_review.mold_lead_time`, free text).
  'toolLeadTime',
] as const;
export type OfferSpecFact = (typeof OFFER_SPEC_FACTS)[number];

const rowSchema = z.object({
  label: label(80),
  required: z.enum(OFFER_ROW_REQUIRED),
});

/**
 * FB-55 (N1210-11, N1210-14): what an assumption is for, when the letter treats it specially.
 * - `tooling_payment`: replaced by the sentences `toolingPaymentWording` builds from the terms Final Review
 *   recorded; printed as written (the old `< $25,000` split) only when no payment option is set.
 * - `terms`: the terms and conditions sentence; `offer_terms_url` is printed after it as a link when set.
 */
export const OFFER_ASSUMPTION_KINDS = ['tooling_payment', 'terms'] as const;
export type OfferAssumptionKind = (typeof OFFER_ASSUMPTION_KINDS)[number];

/** A `value_list` code (the tooling payment option, the funding model). */
const codeKey = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]{0,59}$/, 'a value-list code (UPPER_SNAKE_CASE)');

/**
 * FB-55 (N1210-11): the tooling payment sentence, from what Final Review recorded. One sentence per
 * `tooling_payment_terms` code; a funding model in `byFunding` prints its own sentence instead (Pretium
 * funds the tooling: there is no customer payment to describe). `amortized` is added when the capital
 * is amortized over a number of months, `milestone` when a milestone note was entered. A payment option
 * (or funding model) the map does not name prints **nothing** and warns (`tooling_terms_unmapped`).
 */
export const toolingPaymentWordingSchema = z.object({
  byPayment: z.record(codeKey, sentence(400)),
  byFunding: z.record(codeKey, sentence(400)).default({}),
  amortized: sentence(300).nullable().default(null),
  milestone: sentence(400).nullable().default(null),
});
export type ToolingPaymentWording = z.infer<typeof toolingPaymentWordingSchema>;

/**
 * FB-55 (N1210-12): the boxed paragraph near the top when the customer pays for tooling up front.
 * `shares` says how much of the letter's tooling charge (the Molds row, summed over the items) is due with
 * the order for each `tooling_payment_terms` code (UPFRONT 100, SPLIT_50_50 50); a code it does not name
 * has nothing due up front. Printed only on a customer-funded quote (`customerFundedToolingModels`), when
 * the amount is at least `minimumUsd`.
 */
export const upfrontNoticeSchema = z.object({
  text: sentence(400).refine(
    (t) => sentenceTokens(t).tokens.includes('upfrontAmount'),
    'the up-front sentence says the amount: use {{upfrontAmount}}',
  ),
  minimumUsd: z.number().min(0).max(1_000_000_000).default(0),
  shares: z.record(codeKey, z.number().min(0).max(100)),
});
export type UpfrontNotice = z.infer<typeof upfrontNoticeSchema>;

export const offerLetterTemplateSchema = z.object({
  /** Recorded on every letter made with it; bump it when the wording changes. */
  templateVersion: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,40}$/, 'letters, digits, ".", "_" or "-" (≤ 40)'),
  provisional: z.boolean().default(true),
  /** Informational: the DRAFT line follows `offer_letter_wording_approved`, Legal's sign-off. */
  legalApproved: z.boolean().default(false),
  /** The small spaced-caps line above the title. Blank = none. */
  eyebrow: optionalText(60),
  title: label(80),
  introduction: sentence(1200).nullable().default(null),
  itemsHeading: label(80),
  pricingHeading: label(80),
  rows: z.object({
    piecePrice: rowSchema.extend({ required: z.literal('always') }),
    molds: rowSchema,
    changeParts: rowSchema,
  }),
  /** `tooling_funding_model` codes in which the customer pays for tooling (for `when_customer_funds_tooling`). */
  customerFundedToolingModels: z.array(z.string().trim().min(1).max(60)).max(20),
  specificationsHeading: label(80),
  /** The Specifications rows, in order. A row no item has a value for is not printed. */
  specifications: z
    .array(z.object({ fact: z.enum(OFFER_SPEC_FACTS), label: label(60) }))
    .max(OFFER_SPEC_FACTS.length)
    .default([]),
  assumptionsHeading: label(80),
  /** The pricing assumptions, one sentence each, with at most one level of sub-points. */
  assumptions: z
    .array(
      z.object({
        text: sentence(600),
        points: z.array(sentence(400)).max(10).default([]),
        /** FB-55: what the assumption is for, when the letter treats it specially (absent = plain). */
        kind: z.enum(OFFER_ASSUMPTION_KINDS).optional(),
      }),
    )
    .max(40),
  /**
   * FB-55 (N1210-11): the tooling payment sentences. Absent (a template from before FB-55, or an Admin's
   * edit without it) = the `tooling_payment` assumption is printed as written, as before.
   */
  toolingPaymentWording: toolingPaymentWordingSchema.optional(),
  /** FB-55 (N1210-12): the up-front payment box; absent or null = none. */
  upfrontNotice: upfrontNoticeSchema.nullable().optional(),
  showValidity: z.boolean().default(true),
  closing: sentence(1200).nullable().default(null),
  signOff: label(60),
  /** Printed under the signer's name. */
  signerCompany: label(80),
  /** The footer note ("Confidential"). Blank = none. */
  footerNote: optionalText(120),
  /** The legal entity and address for the footer: blank until Legal gives them. */
  legalEntity: optionalText(160),
  address: optionalText(300),
});
export type OfferLetterTemplate = z.infer<typeof offerLetterTemplateSchema>;

function zodMessage(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || '(value)'}: ${i.message}`).join('; ');
}

/** Validates `app_setting.offer_letter_template`. Missing = the seed. */
export function parseOfferLetterTemplate(input: unknown): OfferLetterTemplate {
  if (input === null || input === undefined) return OFFER_LETTER_TEMPLATE_SEED;
  const parsed = offerLetterTemplateSchema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError('INVALID_CONFIG', `offer_letter_template: ${zodMessage(parsed.error)}`);
  }
  for (const kind of OFFER_ASSUMPTION_KINDS) {
    if (parsed.data.assumptions.filter((a) => a.kind === kind).length > 1) {
      throw new DomainError(
        'INVALID_CONFIG',
        `offer_letter_template: assumptions: only one is marked ${kind}`,
      );
    }
  }
  const specs = parsed.data.specifications.map((s) => s.fact);
  const dup = specs.find((f, i) => specs.indexOf(f) !== i);
  if (dup) {
    throw new DomainError(
      'INVALID_CONFIG',
      `offer_letter_template: specifications: ${dup} is listed twice`,
    );
  }
  return parsed.data;
}

const booleanSetting = (key: string, fallback: boolean) => (input: unknown) => {
  if (input === null || input === undefined) return fallback;
  if (typeof input !== 'boolean') {
    throw new DomainError('INVALID_CONFIG', `${key} must be true or false`);
  }
  return input;
};

/** `offer_letter_wording_approved`: Legal has approved the wording (false prints the DRAFT line). */
export const parseOfferLetterWordingApproved = booleanSetting(
  'offer_letter_wording_approved',
  false,
);
/** `offer_letter_block_if_costing_changed`: refuse a letter when the costing changed after G4. */
export const parseOfferLetterBlockIfCostingChanged = booleanSetting(
  'offer_letter_block_if_costing_changed',
  true,
);

export const OFFER_LETTER_WORDING_APPROVED_SEED = false;

/**
 * FB-23 (N18-14, D5; provisional): where the letter's Molds row comes from for an item.
 * - `workbook_then_engineering` (seed): the costing workbook's mold charge when the item has one, otherwise
 *   the item's customer tooling price from Engineering's cost lines (customer funded × (1 + noted markup)),
 *   otherwise nothing.
 * - `workbook_only`: FB-20's rule, the workbook alone.
 */
export const OFFER_MOLD_CHARGE_SOURCES = ['workbook_then_engineering', 'workbook_only'] as const;
export type OfferMoldChargeSource = (typeof OFFER_MOLD_CHARGE_SOURCES)[number];
export const OFFER_MOLD_CHARGE_SOURCE_SEED: OfferMoldChargeSource = 'workbook_then_engineering';

/** `offer_mold_charge_source`: null / undefined → the seed. */
export function parseOfferMoldChargeSource(input: unknown): OfferMoldChargeSource {
  if (input === null || input === undefined) return OFFER_MOLD_CHARGE_SOURCE_SEED;
  if (!(OFFER_MOLD_CHARGE_SOURCES as readonly unknown[]).includes(input)) {
    throw new DomainError(
      'INVALID_CONFIG',
      `offer_mold_charge_source must be one of ${OFFER_MOLD_CHARGE_SOURCES.join(', ')}`,
    );
  }
  return input as OfferMoldChargeSource;
}
export const OFFER_LETTER_BLOCK_IF_COSTING_CHANGED_SEED = true;

/**
 * FB-55 (N1210-14): `offer_terms_url`, the link to Pretium's online terms and conditions printed after the
 * letter's terms sentence. Seeded empty (provisional): a Legal contact is sending the links. Empty = no link.
 * An `https` address only.
 */
export const OFFER_TERMS_URL_SEED = '';
export const OFFER_TERMS_URL_MAX = 500;

/** Why a terms URL is not usable, or null. */
export function offerTermsUrlProblem(value: string): string | null {
  const v = value.trim();
  if (v === '') return null;
  if (v.length > OFFER_TERMS_URL_MAX) return `at most ${OFFER_TERMS_URL_MAX} characters`;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return 'a full web address (https://…)';
  }
  if (url.protocol !== 'https:') return 'an https:// address';
  if (url.username || url.password) return 'an address without a user name or password';
  return null;
}

/** `offer_terms_url`: null / undefined / '' → no link. */
export function parseOfferTermsUrl(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') {
    throw new DomainError('INVALID_CONFIG', 'offer_terms_url must be text');
  }
  const problem = offerTermsUrlProblem(input);
  if (problem) throw new DomainError('INVALID_CONFIG', `offer_terms_url must be ${problem}`);
  return input.trim() || null;
}

/**
 * The seed: the old Standard Quote Template's wording, adjusted only where it is plainly wrong for the
 * FB-08 / FB-11 terms recorded on the quote (each change is listed in the structure note). Provisional,
 * not approved by Legal.
 */
export const OFFER_LETTER_TEMPLATE_SEED: OfferLetterTemplate = {
  // FB-24: the concept sentence added (migration 0051 makes the same change where FB-20's seed is unedited).
  // FB-23: the "Equipment / tool lead time" Specifications row (migration 0055, same guard).
  // FB-55: the tooling payment sentences, the up-front box and the two marked assumptions (migration 0077,
  // same guard). Provisional: Legal and Sales approve the new sentences (`offer_letter_wording_approved`).
  templateVersion: 'fb55-2026-12-11',
  provisional: true,
  legalApproved: false,
  eyebrow: 'Customer offer',
  title: 'Offer Letter',
  introduction:
    'Thank you for the opportunity to quote. We are pleased to offer {{customerName}} the pricing below for quote {{quoteNumber}}.',
  itemsHeading: 'Items quoted',
  pricingHeading: 'Pricing (USD)',
  rows: {
    piecePrice: { label: 'Piece price per 1,000 pcs', required: 'always' },
    molds: { label: 'Molds', required: 'when_customer_funds_tooling' },
    changeParts: { label: 'Change parts', required: 'never' },
  },
  customerFundedToolingModels: ['CUSTOMER_FUNDED', 'ZERO_CER', 'SHARED'],
  specificationsHeading: 'Specifications',
  specifications: [
    { fact: 'material', label: 'Material (resin type)' },
    { fact: 'color', label: 'Color' },
    { fact: 'cavities', label: 'Number of cavities' },
    { fact: 'gramWeight', label: 'Gram weight' },
    { fact: 'neckFinish', label: 'Neck finish' },
    { fact: 'decoration', label: 'Decoration' },
    { fact: 'packaging', label: 'Packaging' },
    // FB-23 (N18-03): the old offer letter prints Equipment/Tool Lead Time. Omitted when no item has one.
    { fact: 'toolLeadTime', label: 'Equipment / tool lead time' },
  ],
  assumptionsHeading: 'Pricing assumptions',
  assumptions: [
    // FB-24 (N17-03, Jordan, Jim Zweifel): a concept quote states what it assumes. Provisional wording;
    // left out of any other quote (the token is blank).
    { text: 'This is a concept quote. It assumes: {{conceptAssumptions}}', points: [] },
    { text: 'Pricing does not include pallet costs.', points: [] },
    {
      text: 'Pricing of pallets is subject to change at the time of shipping due to market conditions.',
      points: [],
    },
    { text: 'This offer is valid until {{validUntil}}.', points: [] },
    { text: 'Price basis: {{priceBasis}}.', points: [] },
    { text: 'Freight: {{freight}}.', points: [] },
    { text: 'Payment terms: {{paymentTerms}} from date of invoice.', points: [] },
    { text: 'Lead time to be confirmed at time of Purchase Order.', points: [] },
    { text: 'Standard Pretium Quality specifications apply.', points: [] },
    { text: 'Pretium specified resin applies.', points: [] },
    { text: 'Tooling funding: {{toolingFunding}}.', points: [] },
    { text: 'Mold ownership: {{moldOwnership}}.', points: [] },
    // FB-55: printed as written only when no tooling payment option is recorded (quotes from before FB-08).
    {
      text: 'Tooling payment terms:',
      points: [
        'If < $25,000, 50% with order, 50% upon approval of samples.',
        'If > $25,000, 1/3 with order, 1/3 upon completion of molds, 1/3 upon approval of samples.',
      ],
      kind: 'tooling_payment',
    },
    {
      text: 'Final price is subject to change based on final specifications, mold qualification and any resulting change in process conditions.',
      points: [],
    },
    {
      text: "All prices will be subject to resin and other raw material escalation and reduction. Pricing is based on the previous month's CDI resin costs as of the offer date.",
      points: [],
    },
    { text: 'Pretium standard terms & conditions apply.', points: [], kind: 'terms' },
  ],
  // FB-55 (N1210-11): provisional wording, one sentence per payment option; waits on Legal and Sales.
  toolingPaymentWording: {
    byPayment: {
      UPFRONT: 'Tooling payment terms: 100% of the tooling charge is due with the order.',
      SPLIT_50_50:
        'Tooling payment terms: 50% of the tooling charge is due with the order and 50% at qualification.',
      AMORTIZED_PER_PIECE:
        'Tooling payment terms: the tooling charge is amortized into the piece price.',
    },
    byFunding: {
      COMPANY_FUNDED:
        'Tooling: Pretium funds the tooling; there is no tooling charge to the customer.',
    },
    amortized: 'The capital is amortized over {{amortizationMonths}} months.',
    milestone: 'Tooling payment milestones: {{toolingMilestone}}.',
  },
  // FB-55 (N1210-12): provisional wording and threshold (always, from $0); waits on Bailey Schmitt.
  upfrontNotice: {
    text: 'Up-front payment required: {{upfrontAmount}} for tooling, due with the order.',
    minimumUsd: 0,
    shares: { UPFRONT: 100, SPLIT_50_50: 50 },
  },
  showValidity: true,
  closing:
    'We appreciate the opportunity to support your packaging program and look forward to working with you.',
  signOff: 'Yours sincerely,',
  signerCompany: 'Pretium Packaging',
  footerNote: 'Confidential',
  legalEntity: '',
  address: '',
};
