import type { ModelSummaryTemplate } from './config';

/**
 * FB-14 seeds for `app_setting.model_summary_templates`. Every map and field is **provisional** and
 * every field is **proposed**: the cell addresses come from profiling the drafts received 2026-11-11
 * (structure only: sheet names, labels and addresses; `feedback/inputs/payback-calculator-structure.md`
 * and `costing-template-structure.md`). Nothing from those files is in this repo.
 *
 * Each payback field prefers a defined name (`QF_…`) that Finance is asked to add to the headline
 * cells, and falls back to today's address until it exists: when the names are added, the map keeps
 * working however the layout moves.
 */

const PAYBACK_SUMMARY = '0. Financial Summary';
// "Asssumptions" (three s) is the sheet's name in the draft as received: kept as it is.
const PAYBACK_ASSUMPTIONS = '1. Overarching Asssumptions';
const PAYBACK_INVESTMENT = '4. Investment';
const PAYBACK_BUSINESS_CASE = '5. Business Case';

/** Finance's savings and payback calculator (draft #3), the "Payback" model (Stacy Slocum). */
export const PAYBACK_TEMPLATE_SEED: ModelSummaryTemplate = {
  templateId: 'payback_calculator',
  label: 'Pretium savings and payback calculator (capital and CI projects), draft #3',
  kind: 'roi_model',
  active: true,
  provisional: true,
  note: 'FB-14: cells proposed from the draft received 2026-11-11; Finance to confirm the headline cells and add the QF_ defined names. The layout is still moving (draft).',
  recognise: {
    sheet: PAYBACK_SUMMARY,
    labels: [
      { ref: 'A3', contains: 'FINANCIAL SUMMARY' },
      { ref: 'A9', contains: 'INCREMENTAL ANNUAL UNITS' },
      { ref: 'K15', contains: 'PAYBACK' },
    ],
  },
  fields: [
    {
      key: 'incremental_annual_units',
      label: 'Incremental annual units',
      unit: 'units',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_IncrementalUnits',
      fallbackRef: 'A10',
      headline: true,
      proposed: true,
    },
    {
      key: 'incremental_net_sales',
      label: 'Incremental net sales',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_IncrementalNetSales',
      fallbackRef: 'F10',
      headline: true,
      proposed: true,
    },
    {
      key: 'incremental_material_margin',
      label: 'Incremental material margin',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_IncrementalMaterialMargin',
      fallbackRef: 'K10',
      headline: true,
      proposed: true,
    },
    {
      key: 'annual_pl_savings',
      label: 'Annual P&L savings',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_AnnualPLSavings',
      fallbackRef: 'A16',
      headline: true,
      proposed: true,
    },
    {
      key: 'capital_request',
      label: 'Capital request',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_CapitalRequest',
      fallbackRef: 'F16',
      headline: true,
      proposed: true,
    },
    {
      key: 'payback_years',
      label: 'Payback (taxes, WACC, terminal value)',
      unit: 'years',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_Payback',
      fallbackRef: 'K16',
      headline: true,
      proposed: true,
    },
    {
      key: 'simple_payback_years',
      label: 'Simple payback',
      unit: 'years',
      type: 'number',
      sheet: PAYBACK_SUMMARY,
      ref: 'QF_SimplePayback',
      fallbackRef: 'K49',
      headline: true,
      proposed: true,
    },
    {
      key: 'project_life_years',
      label: 'Evaluation period (project life)',
      unit: 'years',
      type: 'number',
      sheet: PAYBACK_ASSUMPTIONS,
      ref: 'QF_ProjectLife',
      fallbackRef: 'D11',
      headline: false,
      proposed: true,
    },
    {
      key: 'discount_rate',
      label: 'Discount rate (WACC)',
      unit: 'percent',
      type: 'number',
      sheet: PAYBACK_ASSUMPTIONS,
      ref: 'QF_DiscountRate',
      fallbackRef: 'D12',
      headline: false,
      proposed: true,
    },
    {
      key: 'hurdle_payback_years',
      label: 'Hurdle: maximum simple payback',
      unit: 'years',
      type: 'number',
      sheet: PAYBACK_ASSUMPTIONS,
      ref: 'QF_HurdlePayback',
      fallbackRef: 'D17',
      headline: false,
      proposed: true,
    },
    {
      key: 'one_time_expense',
      label: 'One-time expense',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_INVESTMENT,
      ref: 'QF_OneTimeExpense',
      fallbackRef: 'D12',
      headline: false,
      proposed: true,
    },
    {
      key: 'working_capital',
      label: 'Working capital',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_INVESTMENT,
      ref: 'QF_WorkingCapital',
      fallbackRef: 'D13',
      headline: false,
      proposed: true,
    },
    {
      key: 'npv',
      label: 'NPV',
      unit: 'usd',
      type: 'number',
      sheet: PAYBACK_BUSINESS_CASE,
      ref: 'QF_NPV',
      fallbackRef: 'E41',
      headline: false,
      proposed: true,
    },
    {
      key: 'irr',
      label: 'IRR',
      unit: 'percent',
      type: 'number',
      sheet: PAYBACK_BUSINESS_CASE,
      ref: 'QF_IRR',
      fallbackRef: 'E43',
      headline: false,
      proposed: true,
    },
  ],
  warnings: {
    nonPositive: ['payback_years', 'simple_payback_years'],
    hurdle: { field: 'simple_payback_years', limitField: 'hurdle_payback_years' },
  },
};

const ERF_SUMMARY = 'Summary';

/**
 * The offer letter's Molds row, per item, from the costing `Summary` sheet's capital block: row 23,
 * "Customer Funded", one column per size (V = the first size, W the second, X the third;
 * `costing-template-structure.md`). Item n is the n-th size (FB-19: one item per size). The old PTF offer
 * form built its mold cost from this figure; under D5 (no markup unless noted) it is the customer's tooling
 * price, as Engineering's fallback is. **Proposed**, waiting on Gemma Cebolla. A blank or zero cell is no
 * charge: the letter then uses Engineering's customer tooling price (`offer_mold_charge_source`).
 */
export const ERF_CUSTOMER_FUNDED_COLS = ['V23', 'W23', 'X23'] as const;

const ERF_COSTING_NOTE =
  'FB-14: for the ERF costing layout in use before the costing-template makeover. FB-40 (N1204-01): switched on; fields read the first variant column of the Summary sheet and the capital block; variants read row 4 (the label) and rows 16 (offer_piece_price, per 1,000 pieces proposed), 13, 18 and 22 of each column from B to P, stopping at the first empty label. Offer letter Molds: Customer Funded (row 23) of the capital block, V23 for item 1, W23 for item 2, X23 for item 3 (proposed). Gemma Cebolla to confirm the unit and the layout.';

/**
 * FB-20 (F-070), FB-40 (N1204-01): the offer letter's piece price, read for **every variant column** of the
 * costing `Summary` sheet (row 16, "Target Price"; `costing-template-structure.md`). FB-20 seeded it as
 * `Summary!B16` for item 1, per piece. FB-40 reads it per variant and changes the unit to **per 1,000
 * pieces**: the record of the workbook read on 2026-12-04 says its Revenue formula treats row 16 as a price
 * per 1,000 (Revenue = price × volume / 1,000), and the cell is formatted `$#,##0.00`. **Proposed**: the unit
 * waits on Gemma Cebolla (question 1 in the FB-40 close-out). No cell for change parts is known, so it is
 * not mapped; molds: see `ERF_CUSTOMER_FUNDED_COLS`.
 */
export const ERF_OFFER_PIECE_PRICE_VARIANT_FIELD: NonNullable<
  ModelSummaryTemplate['variants']
>['fields'][number] = {
  key: 'offer_piece_price',
  label: 'Piece price',
  unit: 'usd_per_1000',
  type: 'number',
  row: 16,
  headline: true,
  proposed: true,
};

/**
 * FB-40 (N1204-01): the costing `Summary` sheet prices one variant per column (3 sizes × 5 resin mixes
 * in the workbook seen on 2026-12-04, columns B to P), each labelled in row 4. QuoteFlow reads row 4 and
 * the rows named here for each column from B, and stops at the first empty label. Rows 1 to 3 and 5 are
 * never read (row 5 holds the customer's name). Provisional: Gemma Cebolla to confirm (question 2).
 */
export const ERF_COSTING_VARIANTS_SEED: NonNullable<ModelSummaryTemplate['variants']> = {
  sheet: ERF_SUMMARY,
  firstCol: 'B',
  lastCol: 'P',
  labelRow: 4,
  fields: [
    ERF_OFFER_PIECE_PRICE_VARIANT_FIELD,
    {
      key: 'unit_cost',
      label: 'Total cost',
      unit: 'usd',
      type: 'number',
      row: 13,
      headline: false,
      proposed: true,
    },
    {
      key: 'contribution_margin_pct',
      label: 'Contribution margin %',
      unit: 'percent',
      type: 'number',
      row: 18,
      headline: false,
      proposed: true,
    },
    {
      key: 'annual_volume',
      label: 'Annual volume',
      unit: 'units',
      type: 'number',
      row: 22,
      headline: false,
      proposed: true,
    },
  ],
};

/**
 * Pricing's ERF costing workbook **as it is before the makeover** (Gemma Cebolla, 2026-11-11: the
 * costing templates are being remade). FB-14 seeded it inactive. **FB-40 (N1204-01) switches it on**: it
 * is the costing workbook Pricing sends today, and the offer letter reads its prices from it. Still
 * provisional. `fields` read the first variant's column (and the capital block); `variants` read each
 * variant column for the offer letter's price and the "Costing column for Item N" choice.
 */
export const ERF_COSTING_TEMPLATE_SEED: ModelSummaryTemplate = {
  templateId: 'erf_costing_pre_makeover',
  label: 'ERF costing workbook, pre-makeover layout',
  kind: 'cost_model',
  active: true,
  provisional: true,
  note: ERF_COSTING_NOTE,
  recognise: {
    sheet: ERF_SUMMARY,
    labels: [
      { ref: 'A13', contains: 'Total' },
      { ref: 'A15', contains: 'Revenue' },
      { ref: 'A18', contains: 'CM%' },
      { sheet: 'ECE SUMMARY', ref: 'C2', contains: 'ECE SUMMARY' },
    ],
  },
  fields: [
    {
      key: 'unit_cost',
      label: 'Total cost (first variant)',
      unit: 'usd',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'B13',
      headline: true,
      proposed: true,
    },
    {
      key: 'target_price',
      label: 'Target price (first variant)',
      // FB-40: the same cell as the offer piece price (row 16), so the same unit: per 1,000, provisional.
      unit: 'usd_per_1000',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'B16',
      headline: true,
      proposed: true,
    },
    {
      key: 'revenue',
      label: 'Revenue (first variant)',
      unit: 'usd',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'B15',
      headline: false,
      proposed: true,
    },
    {
      key: 'contribution_margin_pct',
      label: 'Contribution margin % (first variant)',
      unit: 'percent',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'B18',
      headline: true,
      proposed: true,
    },
    {
      key: 'contribution_margin_usd',
      label: 'Contribution margin $ on volume (first variant)',
      unit: 'usd',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'B27',
      headline: false,
      proposed: true,
    },
    {
      key: 'annual_volume',
      label: 'Annual volume (first variant)',
      unit: 'units',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'B22',
      headline: true,
      proposed: true,
    },
    {
      key: 'capital_project_total',
      label: 'Capital project total (first size)',
      unit: 'usd',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'V22',
      headline: false,
      proposed: true,
    },
    {
      key: 'capital_net_cost',
      label: 'Net capital cost to Pretium (first size)',
      unit: 'usd',
      type: 'number',
      sheet: ERF_SUMMARY,
      ref: 'V24',
      headline: false,
      proposed: true,
    },
    ...ERF_CUSTOMER_FUNDED_COLS.map((ref, i) => ({
      key: 'offer_mold_charge',
      label: `Customer funded tooling, size ${i + 1} (offer letter Molds)`,
      unit: 'usd' as const,
      type: 'number' as const,
      sheet: ERF_SUMMARY,
      ref,
      itemNo: i + 1,
      headline: false,
      proposed: true,
    })),
  ],
  variants: ERF_COSTING_VARIANTS_SEED,
  warnings: { nonPositive: [], hurdle: null },
};

export const MODEL_SUMMARY_TEMPLATES_SEED: readonly ModelSummaryTemplate[] = [
  PAYBACK_TEMPLATE_SEED,
  ERF_COSTING_TEMPLATE_SEED,
];

export const MODEL_SUMMARY_VISIBLE_SEED = true;
