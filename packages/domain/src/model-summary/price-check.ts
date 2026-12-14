import { isPriceCheckFieldKey, OFFER_PRICE_UNITS, type OfferPriceUnit } from './config';
import type { CostingChoiceInput } from './costing-columns';
import type { ModelSummaryFieldState } from './extract';
import { DomainError } from '../errors';
import { isPositiveDecimal, toPer1000, toScaled } from '../offer-letter/money';
import {
  offerItemColumns,
  offerPiecePrices,
  type OfferCostingField,
} from '../offer-letter/readiness';

/**
 * FB-54 Part A (N1210-05, Dec 10 Final Review walkthrough): Pricing's **floor** and recommended **target**
 * price, read from the costing workbook, shown read-only beside the price the offer letter will print, with
 * a warning (never a block) when that price is below the floor.
 *
 * QuoteFlow still holds no price (CLAUDE.md rule 5): every figure here is a cell of the costing workbook,
 * read through the costing map (`floor_price`, `recommended_target_price`). Whether QuoteFlow may hold a
 * release price the approver types (Part B) is Ben's decision and is not built.
 *
 * Inert until two things happen: Pricing names the cells (the seeded map names neither) and an Admin turns
 * `final_review_price_check_enabled` on. While it is off, nothing on any screen, route or warning changes.
 */

/** The setting's key. */
export const FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING = 'final_review_price_check_enabled';

/** `app_setting.final_review_price_check_enabled`, seeded off (provisional; waits on Bailey Schmitt and the pricing lead). */
export const FINAL_REVIEW_PRICE_CHECK_ENABLED_SEED = false;

/** Unset = the seed (off); anything but true or false = INVALID_CONFIG. */
export function parseFinalReviewPriceCheckEnabled(input: unknown): boolean {
  if (input === undefined || input === null) return FINAL_REVIEW_PRICE_CHECK_ENABLED_SEED;
  if (typeof input !== 'boolean') {
    throw new DomainError(
      'INVALID_CONFIG',
      'final_review_price_check_enabled must be true or false',
    );
  }
  return input;
}

/** A floor or target as read: a price per 1,000 pieces (four decimals), not in the workbook, or unusable. */
export type PriceFigure =
  | { state: 'ok'; per1000: string }
  /** The map names no cell for it, or the cell is blank: "Not in the workbook". */
  | { state: 'absent' }
  /** In the workbook but not a usable price (an Excel error, text, zero or negative). */
  | { state: 'invalid'; why: string };

export interface PriceCheckItem {
  itemNo: number;
  /** The costing column the item is priced from; null when the map has no variant columns, or none is chosen. */
  col: string | null;
  /** The item needs a costing column and has none: no price can be compared yet. */
  columnMissing: boolean;
  floor: PriceFigure;
  target: PriceFigure;
  /** The piece price per 1,000 the offer letter will print (null: none it could print). */
  offerPricePer1000: string | null;
  /** The offer letter's price is below the floor (both read; at the floor is not below). */
  belowFloor: boolean;
}

export interface PriceCheck {
  items: PriceCheckItem[];
  /** The items whose offer letter price is below the floor, in item order. */
  belowFloorItemNos: number[];
}

const STATE_WORDS: Partial<Record<ModelSummaryFieldState, string>> = {
  error: 'an Excel error',
  not_calculated: 'not calculated',
  wrong_type: 'text, not a number',
  out_of_range: 'out of range',
};

const isPriceUnit = (u: string): u is OfferPriceUnit =>
  (OFFER_PRICE_UNITS as readonly string[]).includes(u);

function figure(f: OfferCostingField | null): PriceFigure {
  if (!f || f.state === 'not_found' || f.state === 'blank') return { state: 'absent' };
  if (f.state !== 'ok' || f.number === null) {
    return { state: 'invalid', why: STATE_WORDS[f.state] ?? f.state };
  }
  if (!isPriceUnit(f.unit)) return { state: 'invalid', why: `in an unknown unit (${f.unit})` };
  const per1000 = toPer1000(f.number, f.unit);
  return isPositiveDecimal(per1000)
    ? { state: 'ok', per1000 }
    : { state: 'invalid', why: 'not above zero' };
}

/**
 * The floor or target field for an item, found the way the offer letter finds its piece price: from the
 * item's costing column when the map reads variant columns, else the map's field for the item (or, on a
 * one-item quote, its field for the whole quote). A map that reads variant columns but maps this key
 * only per item (no field for it in the item's column) falls back to the per-item field, so that cell is
 * not ignored.
 */
function priceField(
  fields: readonly OfferCostingField[],
  key: string,
  itemNo: number,
  itemCount: number,
  col: string | null | undefined,
): OfferCostingField | null {
  if (col !== undefined && fields.some((f) => f.key === key && f.variantCol)) {
    if (col === null) return null;
    const inColumn = fields.find((f) => f.key === key && f.variantCol === col);
    if (inColumn) return inColumn;
  }
  const own = fields.filter((f) => !f.variantCol);
  return (
    own.find((f) => f.key === key && f.itemNo === itemNo) ??
    (itemCount === 1 ? (own.find((f) => f.key === key && f.itemNo === null) ?? null) : null)
  );
}

export interface PriceCheckInput {
  /** `final_review_price_check_enabled`. */
  enabled: boolean;
  items: readonly { itemNo: number }[];
  /** The current costing workbook's summary fields (null: no costing workbook, or no summary). */
  fields: readonly OfferCostingField[] | null;
  /** Each item's newest costing-column choice (FB-40). */
  choices: readonly CostingChoiceInput[];
}

/**
 * The price check, or null when there is nothing to show: the switch is off, there is no costing summary,
 * or the workbook gave no floor for any item (the map names no floor cell, or every floor cell is blank).
 */
export function priceCheck(input: PriceCheckInput): PriceCheck | null {
  if (!input.enabled || !input.fields) return null;
  const fields = input.fields;
  if (!fields.some((f) => isPriceCheckFieldKey(f.key))) return null;
  const facts = { items: input.items, costing: { fields, choices: input.choices } };
  const columns = offerItemColumns(facts);
  const prices = offerPiecePrices(facts);
  const n = input.items.length;
  const items = input.items.map((item): PriceCheckItem => {
    const column = columns ? (columns.find((c) => c.itemNo === item.itemNo) ?? null) : undefined;
    const col = column === undefined ? undefined : (column?.col ?? null);
    const floor = figure(priceField(fields, 'floor_price', item.itemNo, n, col));
    const target = figure(priceField(fields, 'recommended_target_price', item.itemNo, n, col));
    const offerPricePer1000 =
      prices.find((p) => p.itemNo === item.itemNo)?.piecePricePer1000 ?? null;
    return {
      itemNo: item.itemNo,
      col: col ?? null,
      columnMissing: column?.status === 'missing',
      floor,
      target,
      offerPricePer1000,
      belowFloor:
        floor.state === 'ok' &&
        offerPricePer1000 !== null &&
        toScaled(offerPricePer1000) < toScaled(floor.per1000),
    };
  });
  if (items.every((i) => i.floor.state === 'absent')) return null;
  return { items, belowFloorItemNos: items.filter((i) => i.belowFloor).map((i) => i.itemNo) };
}
