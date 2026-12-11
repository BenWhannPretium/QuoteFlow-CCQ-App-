import { DomainError } from '../errors';

/**
 * FB-62 (N1210-25; Dec 10 Final Review walkthrough, provisional): a **quick** linked re-quote
 * of an expired quote when nothing has changed for the customer. The start asks "Has anything changed?";
 * `full` is FB-26's re-quote as it was (a new intake, every stage again); `unchanged` also copies the
 * earlier quote's engineering inputs and capacity rows for Engineering to confirm. **No gate is skipped**
 * unless an Admin switches on `requote_unchanged_skip_g1` (seeded off, waits on Ben Whann and Bailey
 * Schmitt): off, the re-quote is qualified at G1 like any re-quote; on, the KAM's submit gate sends it
 * straight to Engineering review (as volume-band routing does). Either way G2 (with a new capacity
 * sign-off and the utilization re-calculated: the line's load may have changed), Pricing (a new costing
 * workbook and price approval), Final Review and the customer decision all run as for any quote.
 *
 * Pure: the column lists below are the copy, and a guard test fails when a new column of these tables is
 * in neither list.
 */

export const REQUOTE_MODES = ['full', 'unchanged'] as const;
export type RequoteMode = (typeof REQUOTE_MODES)[number];

export const REQUOTE_UNCHANGED_ENABLED_SETTING = 'requote_unchanged_enabled';
/** Seeded on (provisional, waits on Bailey Schmitt): an Admin hides the choice by switching it off. */
export const REQUOTE_UNCHANGED_ENABLED_SEED = true;

export function parseRequoteUnchangedEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new DomainError(
      'INVALID_CONFIG',
      `${REQUOTE_UNCHANGED_ENABLED_SETTING} must be true or false`,
    );
  }
  return value;
}

/** Anything but `false` keeps the seed (on); a missing row is on. */
export const requoteUnchangedEnabled = (value: unknown): boolean => value !== false;

/**
 * Whether an "unchanged" re-quote may go past G1 Qualify straight to Engineering review. Seeded **off**
 * (provisional, waits on Ben Whann and Bailey Schmitt): the sales leader qualifies it as any re-quote.
 */
export const REQUOTE_UNCHANGED_SKIP_G1_SETTING = 'requote_unchanged_skip_g1';
export const REQUOTE_UNCHANGED_SKIP_G1_SEED = false;

export function parseRequoteUnchangedSkipG1(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new DomainError(
      'INVALID_CONFIG',
      `${REQUOTE_UNCHANGED_SKIP_G1_SETTING} must be true or false`,
    );
  }
  return value;
}

/** Only `true` skips G1; a missing row, or anything else, keeps the seed (off). */
export const requoteUnchangedSkipG1 = (value: unknown): boolean => value === true;

/** The rework reason Final Review may pick when it sends back an expired re-quote (provisional). */
export const REWORK_EXPIRED_REASON_CODE = 'expired';

// ── What "unchanged" copies (by column), and what it never copies ─────────────────────────────────

/**
 * `eng_review`, per item: the solution, the pack-out and the notes Engineering wrote. The budgetary
 * capital (`prelimCapitalUsd`) comes with the cost lines it is calculated from.
 */
export const REQUOTE_COPY_ENG_REVIEW = [
  'processType',
  'machineType',
  'plantCode',
  'cavitation',
  'cycleTimeS',
  'toolingNotes',
  'machinePlatform',
  'prelimCapitalUsd',
  'downstreamEquipmentNotes',
  'technicalConceptNotes',
  'equipmentBomNotes',
  'supplyChainNotes',
  'twoStep',
  'preformPlantCode',
  'blowPlantCode',
  'preformNumber',
  'twoStepFreightNote',
  'unitsPerBag',
  'unitsPerTray',
  'unitsPerCase',
  'unitsPerPallet',
  'moldLeadTime',
  'packersPerLine',
  'operatorsPerLine',
  'packMethod',
  'packContainerItemNo',
  'packContainerDescription',
  'containersPerLayer',
  'layersPerPallet',
  'palletBuildHeight',
  'palletType',
  'palletsPerTrailer',
  'specialPackagingNote',
  'returnableDunnageDescription',
  'returnableDunnageCostUsd',
  'toolingMarkupPct',
  'colorLetdownPct',
  'likeItemNote',
] as const;

/**
 * Never copied: row identity, the acceptance, the send-back reason and **the capacity sign-off** (the
 * scheduler signs off again). `copiedFromQuoteId` is set by the copy itself.
 */
export const REQUOTE_NEVER_COPY_ENG_REVIEW = [
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'quoteId',
  'quoteItemId',
  'copiedFromQuoteId',
  'acceptedAt',
  'acceptedBy',
  'returnedReason',
  'capacitySignoffStatus',
  'capacitySignoffBy',
  'capacitySignoffAt',
  'capacitySignoffNote',
  'capacityReadyAt',
] as const;

/** `eng_cost_line`, per item: Engineering's cost estimate lines. */
export const REQUOTE_COPY_ENG_COST_LINE = [
  'lineKey',
  'amountUsd',
  'description',
  'quantity',
] as const;
export const REQUOTE_NEVER_COPY_ENG_COST_LINE = [
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'quoteId',
  'quoteItemId',
  'copiedFromQuoteId',
] as const;

/**
 * `capacity_evidence`, per item: the capacity inputs as entered. The calculated utilization after is
 * **not** copied (it stays empty, so G2 refuses until the capacity owner saves the rows again, which
 * re-calculates it). `analysisDate` and `analystId` are required columns: they are copied as the
 * earlier analysis's, the row is marked `copiedFromQuoteId`, and the capacity owner's re-save sets them.
 */
export const REQUOTE_COPY_CAPACITY_EVIDENCE = [
  'site',
  'lineAsset',
  'assumedEffectivenessPct',
  'cycleTimeS',
  'utilizationBeforePct',
  'allocatedAnnualVolume',
  'scheduledRunDaysPerYear',
  'analysisDate',
  'analystId',
  'notes',
] as const;
/**
 * The two deprecated FB-03 columns are history only and are not carried to a new quote; the utilization
 * after is calculated again on the new quote.
 */
export const REQUOTE_NEVER_COPY_CAPACITY_EVIDENCE = [
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'quoteId',
  'quoteItemId',
  'copiedFromQuoteId',
  'utilizationPct',
  'bufferPct',
  'utilizationAfterPct',
] as const;

/** The listed keys of a row, and nothing else. */
export function pickCopied<K extends string>(
  row: Readonly<Record<string, unknown>>,
  keys: readonly K[],
): Partial<Record<K, unknown>> {
  const out: Partial<Record<K, unknown>> = {};
  for (const k of keys) if (row[k] !== undefined) out[k] = row[k];
  return out;
}

/**
 * Maps each old item to the new item with the same item number (the re-quote's items are copied in
 * order). An old item with no new counterpart is not copied.
 */
export function mapItemsByNumber(
  oldItems: readonly { id: string; itemNo: number }[],
  newItems: readonly { id: string; itemNo: number }[],
): Map<string, string> {
  const byNo = new Map(newItems.map((i) => [i.itemNo, i.id]));
  const out = new Map<string, string>();
  for (const o of oldItems) {
    const n = byNo.get(o.itemNo);
    if (n) out.set(o.id, n);
  }
  return out;
}

/** The Engineering tab's banner on an "unchanged" re-quote. */
export function requoteUnchangedBanner(input: {
  oldQuoteNumber: string;
  expiredOn: string | null;
  changed: boolean;
}): string {
  const head = `Re-quote of ${input.oldQuoteNumber}${input.expiredOn ? `, expired on ${input.expiredOn}` : ''}.`;
  return input.changed
    ? `${head} Copied from it, and changed since the earlier quote.`
    : `${head} Everything below is copied from it. Confirm it is still right, then send it to Quoting.`;
}

/** The routing reason on an "unchanged" re-quote's submit (audit and timeline). */
export const requoteUnchangedRouteReason = (oldQuoteNumber: string) =>
  `Re-quote of ${oldQuoteNumber} with nothing changed for the customer: straight to Engineering review to re-confirm`;

/** The copied columns of one quote's rows, item by item number (`requoteCopySnapshot` in `@ccq/db`). */
export interface RequoteCopySnapshot {
  reviews: readonly Record<string, unknown>[];
  costLines: readonly Record<string, unknown>[];
  capacityRows: readonly Record<string, unknown>[];
}

const key = (row: Record<string, unknown>) =>
  JSON.stringify(
    Object.keys(row)
      .sort()
      .map((k) => [k, row[k] ?? null]),
  );
const sameRows = (a: readonly Record<string, unknown>[], b: readonly Record<string, unknown>[]) => {
  if (a.length !== b.length) return false;
  const left = a.map(key).sort();
  const right = b.map(key).sort();
  return left.every((k, i) => k === right[i]);
};

/** Whether the re-quote's copied engineering and capacity differ now from the expired quote's. */
export function requoteCopyChanged(
  source: RequoteCopySnapshot,
  current: RequoteCopySnapshot,
): boolean {
  return !(
    sameRows(source.reviews, current.reviews) &&
    sameRows(source.costLines, current.costLines) &&
    sameRows(source.capacityRows, current.capacityRows)
  );
}
