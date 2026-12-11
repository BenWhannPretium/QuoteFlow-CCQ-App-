import { z } from 'zod';

/**
 * FB-63 (N1210-26; Bailey Schmitt, Amanda Cronkhite, Linda Vinegar, Matthew Graden; provisional): field
 * definitions a user can switch off, and a glossary.
 *
 * - **Show field definitions** is a per-user preference (`user_preference`, key below). A missing row
 *   means on: today's screens. Off, the help under a field collapses to an "i" that opens the same text.
 *   Validation messages are never help and never hide.
 * - **The glossary** is the setting `glossary_terms` (provisional, waits on Bailey Schmitt to approve the
 *   wording). Every definition below is written from the repo's own documents (the build guide's glossary,
 *   the outcomes report, the Dec 8 to 10 feedback record); where they do not support one, the plain
 *   definition is "Definition to come." and the term is listed as waiting in the PR.
 */

export const SHOW_FIELD_DEFINITIONS_PREFERENCE = 'ui.show_field_definitions';

/** A missing preference row (or anything but `false`) means the definitions show, as today. */
export function showFieldDefinitions(stored: unknown): boolean {
  return stored !== false;
}

export const GLOSSARY_TERMS_SETTING = 'glossary_terms';
export const GLOSSARY_DEFINITION_TO_COME = 'Definition to come.';

const termKey = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower-case letters, digits and underscores (e.g. let_down_ratio)',
  )
  .max(40);

export const glossaryTermSchema = z
  .object({
    key: termKey,
    term: z.string().trim().min(1).max(80),
    plain: z.string().trim().min(1).max(600),
    whenToUse: z.string().trim().max(600),
    example: z.string().trim().max(300).optional(),
    relatedKeys: z.array(termKey).max(10).default([]),
  })
  .strict();
export type GlossaryTerm = z.infer<typeof glossaryTermSchema>;

export const glossaryTermsSchema = z
  .array(glossaryTermSchema)
  .max(200)
  .superRefine((terms, ctx) => {
    const keys = new Set<string>();
    terms.forEach((t, i) => {
      if (keys.has(t.key)) {
        ctx.addIssue({ code: 'custom', path: [i, 'key'], message: `"${t.key}" is listed twice` });
      }
      keys.add(t.key);
    });
    terms.forEach((t, i) =>
      t.relatedKeys.forEach((r, j) => {
        if (!keys.has(r)) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'relatedKeys', j],
            message: `"${r}" is not a term in the glossary`,
          });
        }
      }),
    );
  });

/** The glossary as stored; a malformed value reads as an empty glossary (the page says so). */
export function parseGlossaryTerms(value: unknown): GlossaryTerm[] {
  const parsed = glossaryTermsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

const TO_COME = GLOSSARY_DEFINITION_TO_COME;

/**
 * The seed: the terms people asked about on Dec 8 to 10 (FB-63 point 3), first drafts. Sources:
 * `01-architecture.md` §11 (CER, OEE), `packages/domain/src/outcome/report.ts` (capture rate), the
 * seeded intake help and value lists (PCR, MDPE, blend, additive, neck finish), the Dec 8 and 9 records
 * (letdown, like item). Terms the repo does not define are "Definition to come.".
 */
export const GLOSSARY_TERMS_SEED: GlossaryTerm[] = [
  {
    key: 'additive',
    term: 'Additive',
    plain: 'Anything added to the resin, picked from the standard list of additives.',
    whenToUse:
      'Pick the additive the customer asked for. Pick Other for a specialty additive and name it in the additives note.',
    relatedKeys: ['let_down_ratio'],
  },
  {
    key: 'let_down_ratio',
    term: 'Letdown ratio (colour letdown %)',
    plain:
      'The share of colorant mixed into the resin, as a percentage. Pricing needs it to cost the colour.',
    whenToUse:
      'Engineering enters it per item when a colorant is added. For an in-house colour, Pricing reads it from the like item.',
    relatedKeys: ['additive'],
  },
  {
    key: 'pcr',
    term: 'PCR (post-consumer recycled content)',
    plain: 'Recycled plastic from used consumer packaging, mixed into the resin at a stated level.',
    whenToUse:
      'Pick the level the customer asked for from the standard levels; pick Other for a level that is not listed. PCR is chosen separately from a resin blend.',
    relatedKeys: ['resin_blend'],
  },
  {
    key: 'mdpe',
    term: 'MDPE',
    plain: 'A blend of HDPE and LDPE (for example 50/50), used for squeezable containers.',
    whenToUse:
      'Pick MDPE from the Resin list when that is the material. For any other mix of resins, use Blend of resins.',
    relatedKeys: ['resin_blend'],
  },
  {
    key: 'resin_blend',
    term: 'Blend of resins',
    plain:
      'A resin made of two or more resins, each with its share in whole percents totalling 100.',
    whenToUse:
      'Use it only when the resin is a mix of resins. Enter each resin and its share. PCR is chosen separately.',
    relatedKeys: ['mdpe', 'pcr'],
  },
  {
    key: 'oee',
    term: 'OEE (overall equipment effectiveness)',
    plain:
      'How much of a line’s theoretical output it really makes. QuoteFlow has no default: Engineering enters it on each capacity row as "Assumed effectiveness (OEE) %".',
    whenToUse: 'Enter the effectiveness you expect for that line when you size capacity.',
    relatedKeys: ['assumed_effectiveness', 'utilization'],
  },
  {
    key: 'assumed_effectiveness',
    term: 'Assumed effectiveness',
    plain: 'The OEE Engineering expects for a line, entered on each capacity row as a percentage.',
    whenToUse:
      'Fill it in on every capacity row. It is an input; "utilization after" is calculated from it.',
    relatedKeys: ['oee', 'utilization'],
  },
  {
    key: 'utilization',
    term: 'Utilization before and after',
    plain:
      'How loaded a line is: before is the load today, entered by the analyst; after is calculated with this quote’s volume added.',
    whenToUse:
      'Enter the before figure on each capacity row; QuoteFlow calculates the after figure.',
    relatedKeys: ['assumed_effectiveness'],
  },
  {
    key: 'neck_finish',
    term: 'Neck finish',
    plain:
      'The neck of the container: its diameter, its finish (the thread or closure style) and any special feature.',
    whenToUse:
      'Give all three when you know them: Engineering most often has to chase the neck. Pick Custom and describe it if it is not on the list.',
    relatedKeys: ['preform'],
  },
  {
    key: 'preform',
    term: 'Preform',
    plain: TO_COME,
    whenToUse:
      'Engineering fills in the two-step (preform) details when the item is made in two steps.',
    relatedKeys: ['neck_finish'],
  },
  {
    key: 'outcome_capture_rate',
    term: 'Outcome capture rate',
    plain:
      'The share of proposals that have the customer’s outcome recorded. It counts recorded outcomes against those recorded plus proposals past their validity date with nothing recorded. The target is close to 100%.',
    whenToUse:
      'A low rate means outcomes are missing, so the win rate may mislead. Record what happened to each proposal to bring it up.',
    relatedKeys: [],
  },
  {
    key: 'contribution_margin',
    term: 'Contribution margin',
    plain: TO_COME,
    whenToUse:
      'Read it from the costing workbook summary on the quote. Pricing figures are never edited in QuoteFlow.',
    relatedKeys: [],
  },
  {
    key: 'cer',
    term: 'CER (capital expenditure request)',
    plain:
      'The request for capital in Apex. QuoteFlow links a quote to its CER by ID; the CER itself stays in Apex.',
    whenToUse:
      'When a quote needs capital, the hand-off records when it is ready for CER development.',
    relatedKeys: [],
  },
  {
    key: 'moq',
    term: 'MOQ (minimum order quantity)',
    plain: TO_COME,
    whenToUse: 'Engineering sets it with the tooling funding model under the commercial terms.',
    relatedKeys: [],
  },
];

/** The glossary link for a term: `/help/glossary#<key>`. */
export function glossaryHref(key: string): string {
  return `/help/glossary#${key}`;
}
