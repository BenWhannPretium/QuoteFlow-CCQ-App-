/**
 * Field-level sensitivity registry. Keys are matched in snake_case, so both the DB shape (`prelim_capital_usd`)
 * and the DTO shape (`prelimCapitalUsd`) are caught. Everything listed is tagged `commercial` (architecture §3.3).
 */
export const COMMERCIAL_FIELDS = {
  /**
   * Exact keys, at any depth. B-15: the pricing app's estimated revenue / volume / net capital
   * (`PricingErf`), wherever they appear.
   */
  keys: [
    'prelim_capital_usd',
    'est_revenue_usd',
    'est_volume',
    'est_net_capital_usd',
    'current_price',
    'target_price',
    // FB-23 (D4, D5): the estimated dunnage cost and the noted tooling markup. Stripped for no role today
    // (CLAUDE.md rule 2).
    'returnable_dunnage_cost_usd',
    'tooling_markup_pct',
    // FB-54 (N1210-05): Pricing's floor and target and the offer letter's price, read from the costing
    // workbook for the Final Review price check (`price_check`, caught by the `price` prefix, holds them).
    // Stripped for Finance only (FB-42).
    'floor_price',
    'recommended_target_price',
    'offer_price_per1000',
  ],
  /** Any key starting with one of these (price_approved_by, priceRange, margin_pct, …). */
  keyPrefixes: ['price', 'margin'],
  /**
   * Keys whose whole value is dropped (price approval details, pricing-app figures). B-11: everything
   * on the Quoting tab is commercial, so the record's version history (`pricing_records`) and the
   * capital readiness status go too; other roles see only the approval status (who and when).
   *
   * B-15 (F-11): every pricing-app record (ERF, BPR, SPR history) is commercial as a whole, labels
   * included. The routes already need `quote.read.commercialFields`; this is the second layer.
   * TODO(M5): Gemma Cebolla confirms the sensitivity labels (architecture §3.3 role list, and whether
   * any ERF field, e.g. the decision or elapsed days, may go to KAMs/Engineers). Provisional until then:
   * the whole record stays commercial.
   */
  subtrees: [
    'pricing_record',
    'pricing_records',
    'capital_readiness',
    'erf_record',
    'erf_records',
    'bpr_record',
    'bpr_records',
    'spr_history',
    'pricing_context',
    'customer_erfs',
    'history_records',
    // FB-23: the engineering cost totals (project total, customer funded, net cost, customer tooling price).
    'cost_totals',
  ],
  /** Keys that are commercial only beneath an ancestor: the capacity-evidence numbers. */
  scopedKeys: {
    // FB-23: each engineering cost line's amount.
    cost_lines: ['amount_usd'],
    capacity_evidence: [
      'assumed_effectiveness_pct',
      'cycle_time_s',
      'utilization_pct',
      'buffer_pct',
      // FB-03 (F-059): utilization before is entered, after is calculated. Redaction still strips nothing
      // for any role (CLAUDE.md rule 2).
      'utilization_before_pct',
      'utilization_after_pct',
    ],
  } as Readonly<Record<string, readonly string[]>>,
} as const;

/** `prelimCapitalUsd` and `prelim_capital_usd` both become `prelim_capital_usd`. */
export function toSnakeCase(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** `ancestors` are the snake_cased keys of the objects/arrays the key sits inside. */
export function isCommercialKey(key: string, ancestors: readonly string[]): boolean {
  const name = toSnakeCase(key);
  if ((COMMERCIAL_FIELDS.keys as readonly string[]).includes(name)) return true;
  if (COMMERCIAL_FIELDS.keyPrefixes.some((prefix) => name.startsWith(prefix))) return true;
  if ((COMMERCIAL_FIELDS.subtrees as readonly string[]).includes(name)) return true;
  return ancestors.some(
    (ancestor) => COMMERCIAL_FIELDS.scopedKeys[ancestor]?.includes(name) ?? false,
  );
}

/**
 * FB-42 (N1204-11; Ben, 2026-12-04): which files are commercial, by attachment kind (the second half of
 * the registry above, for files). Reading (listing, downloading) one of these needs
 * `quote.read.commercialFields`: the price table, the generated offer letter (it prints the customer's
 * piece prices) and the costing workbook. The costing workbook has an exception while the app setting
 * `finance_reads_costing_workbook` is on (see `attachmentReadRule`). There is no price-approval file kind
 * and the pricing-history export is not a quote file (its routes need the permission already).
 */
export const COMMERCIAL_ATTACHMENT_KINDS: readonly string[] = [
  'cost_model',
  'price_table',
  'offer_letter',
];

/** FB-42: the payback model's files, read with `roi.read` (Finance, and every commercial reader). */
export const PAYBACK_ATTACHMENT_KINDS: readonly string[] = ['roi_model'];
