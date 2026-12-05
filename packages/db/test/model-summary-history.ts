import { MODEL_SUMMARY_TEMPLATES_SEED } from '@ccq/domain';

/**
 * `app_setting.model_summary_templates` as earlier migrations wrote it, so a migration test can start from
 * the state an environment had, whatever the seed says today (as `offer-letter-history.ts`).
 *
 * FB-40 (0065) switched the pre-makeover costing map on, gave it its variant columns and moved the offer
 * piece price from one cell (`Summary!B16`, item 1, per piece) to every variant column (row 16, per 1,000).
 * It also gave `target_price` (the same cell, `Summary!B16`) the same unit, per 1,000; it was `usd`.
 * Before FB-40 the map's other fields and the payback map were as the seed has them now.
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

function erfAt(fb20: boolean) {
  return json(
    MODEL_SUMMARY_TEMPLATES_SEED.map((t) => {
      if (t.templateId !== ERF) return t;
      const { variants: _variants, ...rest } = t;
      const fields = t.fields.map((f) => (f.key === 'target_price' ? { ...f, unit: 'usd' } : f));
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

/** The model_summary_templates description before FB-40 (0065 rewrites its last sentence). */
export const PRE_FB40_DESCRIPTION_PHRASE = 'and the pre-makeover ERF costing layout (inactive).';
export const FB40_DESCRIPTION_PHRASE =
  'and the pre-makeover ERF costing layout (FB-40: switched on, with its variant columns B to P for the per-item offer letter price).';
