import { DomainError, type DomainErrorCode } from '../errors';
import { columnIndex } from './config';
import type { ModelSummaryFieldState } from './extract';
import { CUSTOMER_DECISION_STAGE_KEY, FINAL_REVIEW_STAGE_KEY } from '../final-review/release';
import { lockedFor } from '../lead-review';
import { can } from '../policy/can';
import { PRICING_QUEUE_STAGE_KEY } from '../pricing/queue';
import type { Actor } from '../types/actor';
import type { QuoteState } from '../types/quote';

/**
 * FB-40 (N1204-01; Ben Whann and Bailey Schmitt, Dec 4 QuoteFlow Sync): which costing column prices each
 * quote item. The costing workbook prices several variants side by side (one column each, labelled in
 * the label row); a quote with two or more items needs to know which column is which item's price.
 *
 *   - A workbook with one variant, or a one-item quote, takes the first column (B), as the offer letter
 *     did before FB-40.
 *   - A quote with two or more items on a workbook with two or more variants needs a choice for every
 *     item. The offer letter is blocked until each is chosen; the pricer and the G3 decision are warned
 *     (never blocked: the gate rules are unchanged).
 *   - A new costing version keeps a choice whose column is still in the workbook, and asks again (shown,
 *     never silent) when it is not.
 *
 * Pure: the API reads the summary's variant fields and the stored choices and asks.
 */

/** One variant field as the summary stored it (the fields the choice needs). */
export interface CostingVariantFieldInput {
  key: string;
  unit: string;
  state: ModelSummaryFieldState;
  number: number | null;
  variantCol: string | null;
  variantLabel: string | null;
}

export interface CostingVariant {
  /** The column letter (`B`). */
  col: string;
  /** The label row's text. */
  label: string;
  /** The variant's piece price as read (null when the map reads none). */
  piecePrice: { state: ModelSummaryFieldState; number: number | null; unit: string } | null;
}

/** The variants of a summary, left to right (none when the map reads no variant columns). */
export function costingVariants(fields: readonly CostingVariantFieldInput[]): CostingVariant[] {
  const byCol = new Map<string, CostingVariant>();
  for (const f of fields) {
    if (!f.variantCol) continue;
    const v = byCol.get(f.variantCol) ?? {
      col: f.variantCol,
      label: f.variantLabel ?? f.variantCol,
      piecePrice: null,
    };
    if (f.key === 'offer_piece_price') {
      v.piecePrice = { state: f.state, number: f.number, unit: f.unit };
    }
    byCol.set(f.variantCol, v);
  }
  return [...byCol.values()].sort((a, b) => columnIndex(a.col) - columnIndex(b.col));
}

/** A stored choice: the newest one for an item counts. */
export interface CostingChoiceInput {
  itemNo: number;
  col: string;
  /** Made after Pricing approval (G3) by the pricing lead: named in the offer letter's audit row. */
  afterG3?: boolean;
}

export type ItemColumnStatus =
  /** Chosen for this item, and the column is in the current workbook. */
  | 'chosen'
  /** No choice needed: one variant, or one item, so the first column. */
  | 'default'
  /** A choice is needed and there is none (or the chosen column left the workbook: `staleCol`). */
  | 'missing';

export interface ItemColumn {
  itemNo: number;
  /** The column that prices the item; null while `missing`. */
  col: string | null;
  status: ItemColumnStatus;
  /** A choice whose column is not in the current workbook (a new costing version): asked again. */
  staleCol: string | null;
}

/**
 * Each item's costing column. Null when the summary has no variant columns (a map without `variants`:
 * the offer letter reads the map's per-item `fields`, as before FB-40).
 */
export function resolveCostingColumns(
  items: readonly { itemNo: number }[],
  variants: readonly CostingVariant[],
  choices: readonly CostingChoiceInput[],
): ItemColumn[] | null {
  if (variants.length === 0) return null;
  const cols = new Set(variants.map((v) => v.col));
  const first = variants[0]!.col;
  const defaultApplies = variants.length === 1 || items.length === 1;
  return items.map((item) => {
    const choice = choices.find((c) => c.itemNo === item.itemNo) ?? null;
    if (choice && cols.has(choice.col)) {
      return { itemNo: item.itemNo, col: choice.col, status: 'chosen', staleCol: null };
    }
    const staleCol = choice ? choice.col : null;
    // One variant: there is nothing to choose, a stale choice included. One item with a stale choice:
    // asked again (the pricer chose another column on purpose once).
    if (variants.length === 1 || (defaultApplies && !staleCol)) {
      return { itemNo: item.itemNo, col: first, status: 'default', staleCol };
    }
    return { itemNo: item.itemNo, col: null, status: 'missing', staleCol };
  });
}

/** The items still waiting on a choice. */
export const missingColumns = (columns: readonly ItemColumn[] | null): ItemColumn[] =>
  (columns ?? []).filter((c) => c.status === 'missing');

/** "Item 2" on a multi-item quote, "the item" on a one-item quote. */
const itemName = (itemNo: number, count: number) => (count > 1 ? `Item ${itemNo}` : 'the item');

/**
 * The warning the pricer's submit line and the G3 decision show while an item has no column (advisory:
 * gate rules are unchanged). Null when nothing is missing.
 */
export function costingColumnWarning(
  columns: readonly ItemColumn[] | null,
  itemCount: number,
): string | null {
  const missing = missingColumns(columns);
  if (missing.length === 0) return null;
  const names = missing.map((m) => itemName(m.itemNo, itemCount));
  const list =
    names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;
  return `The offer letter will need a costing column for ${list}.`;
}

// ── The late window after G3 (config) ────────────────────────────────────────────────────────────────

/**
 * `app_setting.costing_column_first_choice_after_g3` (FB-40, provisional; waits on Bailey Schmitt): after
 * Pricing approval (G3), may the pricing lead fill a **first** choice for an item that has none, until the
 * offer letter is generated? Seeded on, so a missed choice never forces a send-back. Off: no choice is
 * accepted after G3.
 */
export const COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_SEED = true;

export function parseCostingColumnFirstChoiceAfterG3(input: unknown): boolean {
  if (input === undefined || input === null) return COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_SEED;
  if (typeof input !== 'boolean') {
    throw new DomainError(
      'INVALID_CONFIG',
      'costing_column_first_choice_after_g3 must be true or false',
    );
  }
  return input;
}

// ── Who chooses, and when ─────────────────────────────────────────────────────────────────────────────

export type CostingChoiceQuote = Pick<
  QuoteState,
  | 'stageKey'
  | 'status'
  | 'kamUserId'
  | 'assignedEngineerId'
  | 'assignedPricerId'
  | 'pricingSubmittedAt'
  | 'engSubmittedAt'
  | 'region'
  | 'accountId'
>;

export interface CostingChoiceContext {
  /** `costing_column_first_choice_after_g3`. */
  firstChoiceAfterG3: boolean;
  /** The item already has a column (chosen, or the default), which G3 approved with the price. */
  itemHasColumn: boolean;
  /** An offer letter has been generated for the quote's current version. */
  offerLetterGenerated: boolean;
}

export type CostingChoicePlan = { ok: true; afterG3: boolean } | { ok: false; error: DomainError };

/** The stages after Pricing approval where a missing choice may still be filled. */
export const COSTING_CHOICE_LATE_STAGE_KEYS: readonly string[] = [
  FINAL_REVIEW_STAGE_KEY,
  CUSTOMER_DECISION_STAGE_KEY,
];

const refuse = (code: DomainErrorCode, message: string): CostingChoicePlan => ({
  ok: false,
  error: new DomainError(code, message),
});

/**
 * May the actor choose (or change) an item's costing column now? The API maps NOT_PERMITTED → 403 and
 * every other code → 409.
 *
 *   - In Quoting: the pricer (`quoting.edit`, and not while their part is submitted to the lead), the
 *     pricing lead and Admin (`quoting.chooseCostingColumn`).
 *   - After G3 (Final Review, Customer Decision): only the pricing lead (the G3 decider), only a **first**
 *     choice for an item with no column, only while `costing_column_first_choice_after_g3` is on and
 *     until the offer letter is generated. Changing a column G3 approved would change the price the
 *     approvers signed off: that needs a send-back to Quoting.
 */
export function planCostingColumnChoice(
  actor: Actor,
  quote: CostingChoiceQuote,
  ctx: CostingChoiceContext,
): CostingChoicePlan {
  if (!can(actor, 'quoting.chooseCostingColumn', quote)) {
    return refuse('NOT_PERMITTED', 'Only Pricing chooses the costing column for an item');
  }
  if (quote.status === 'closed') return refuse('QUOTE_CLOSED', 'The quote is closed');
  if (quote.stageKey === PRICING_QUEUE_STAGE_KEY) {
    if (lockedFor('pricing', actor, quote)) {
      return refuse(
        'LOCKED_FOR_REVIEW',
        'Submitted to the pricing lead: only the lead changes the costing until it is sent back',
      );
    }
    return { ok: true, afterG3: false };
  }
  if (!COSTING_CHOICE_LATE_STAGE_KEYS.includes(quote.stageKey)) {
    return refuse('WRONG_STAGE', 'The costing column is chosen while the quote is in Quoting');
  }
  const sendBack =
    'To change the costing after Pricing approval, the quote must be sent back to Quoting.';
  if (!can(actor, 'gate.G3.submit', quote)) {
    return refuse(
      'AFTER_PRICE_APPROVAL',
      `After Pricing approval only the pricing lead may fill a missing costing column. ${sendBack}`,
    );
  }
  if (!ctx.firstChoiceAfterG3) {
    return refuse('AFTER_PRICE_APPROVAL', `The costing column is chosen in Quoting. ${sendBack}`);
  }
  if (ctx.itemHasColumn) {
    return refuse(
      'APPROVED_CHOICE',
      `Pricing approved this item's costing column with the price. ${sendBack}`,
    );
  }
  if (ctx.offerLetterGenerated) {
    return refuse(
      'OFFER_RELEASED',
      `An offer letter has been generated, so the costing column cannot change. ${sendBack}`,
    );
  }
  return { ok: true, afterG3: true };
}
