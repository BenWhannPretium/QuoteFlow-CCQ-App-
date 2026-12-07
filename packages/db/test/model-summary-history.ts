import { MODEL_SUMMARY_TEMPLATES_SEED } from '@ccq/domain';

/**
 * `app_setting.model_summary_templates` as earlier migrations wrote it, so a migration test can start from
 * the state an environment had, whatever the seed says today (as `offer-letter-history.ts`).
 *
 * FB-40 (0067) switched the pre-makeover costing map on, gave it its variant columns and moved the offer
 * piece price from one cell (`Summary!B16`, item 1, per piece) to every variant column (row 16, per 1,000).
 * It also gave `target_price` (the same cell, `Summary!B16`) the same unit, per 1,000; it was `usd`.
 * Before FB-40 the map's other fields and the payback map were as the seed has them now.
 *
 * 0070 added the offer letter Molds cells (`offer_mold_charge`, Customer Funded, `Summary!V23:X23`) and a
 * sentence to the note; every state before it has neither.
 */

const ERF = 'erf_costing_pre_makeover';

/** The costing map's note and label before FB-40. */
const NOTE_0048 =
  'FB-14: for the ERF costing layout in use before the costing-template makeover. Inactive: not the costing template going forward. Reads the first variant column of the Summary sheet only. FB-20: offer_piece_price (item 1) is the target price, unit per piece proposed (Gemma Cebolla to confirm).';
const LABEL_0042 = 'ERF costing workbook, pre-makeover layout (inactive)';

/** FB-20's per-item piece price field (0048). */
const OFFER_PIECE_PRICE_FIELD_0048 = {
  key: 'offer_piece_price',
  label: 'Offer: piece price (item 1, first variant)',
  unit: 'usd_per_unit',
  type: 'number',
  sheet: 'Summary',
  ref: 'B16',
  itemNo: 1,
  headline: false,
  proposed: true,
};

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The costing map's note as FB-40 (0067) wrote it. */
const NOTE_0067 =
  'FB-14: for the ERF costing layout in use before the costing-template makeover. FB-40 (N1204-01): switched on; fields read the first variant column of the Summary sheet and the capital block; variants read row 4 (the label) and rows 16 (offer_piece_price, per 1,000 pieces proposed), 13, 18 and 22 of each column from B to P, stopping at the first empty label. Gemma Cebolla to confirm the unit and the layout.';

/** 0070 added the offer letter Molds cells (Customer Funded, Summary!V23:X23); before it the map had none. */
const withoutMolds = <F extends { key: string }>(fields: readonly F[]) =>
  fields.filter((f) => f.key !== 'offer_mold_charge');

function erfAt(fb20: boolean) {
  return json(
    MODEL_SUMMARY_TEMPLATES_SEED.map((t) => {
      if (t.templateId !== ERF) return t;
      const { variants: _variants, ...rest } = t;
      const fields = withoutMolds(t.fields).map((f) =>
        f.key === 'target_price' ? { ...f, unit: 'usd' } : f,
      );
      return {
        ...rest,
        label: LABEL_0042,
        active: false,
        note: fb20 ? NOTE_0048 : NOTE_0048.replace(/ FB-20: .*$/, ''),
        fields: fb20 ? [...fields, OFFER_PIECE_PRICE_FIELD_0048] : fields,
      };
    }),
  ) as unknown;
}

/** What FB-14's migration (0042) wrote. */
export const MODEL_SUMMARY_TEMPLATES_0042 = erfAt(false);
/** What FB-20's migration (0048) wrote: the costing map inactive, with the item 1 piece price. */
export const MODEL_SUMMARY_TEMPLATES_0048 = erfAt(true);
/** What FB-40's migration (0067) wrote: the costing map switched on, with its variants, no Molds cells. */
export const MODEL_SUMMARY_TEMPLATES_0067 = json(
  MODEL_SUMMARY_TEMPLATES_SEED.map((t) =>
    t.templateId === ERF ? { ...t, note: NOTE_0067, fields: withoutMolds(t.fields) } : t,
  ),
) as unknown;

/** The model_summary_templates description before FB-40 (0067 rewrites its last sentence). */
export const PRE_FB40_DESCRIPTION_PHRASE = 'and the pre-makeover ERF costing layout (inactive).';
export const FB40_DESCRIPTION_PHRASE =
  'and the pre-makeover ERF costing layout (FB-40: switched on, with its variant columns B to P for the per-item offer letter price).';
