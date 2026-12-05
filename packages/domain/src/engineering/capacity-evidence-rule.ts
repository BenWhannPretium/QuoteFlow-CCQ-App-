import { DomainError } from '../errors';

/**
 * FB-44 (N1204-27; Ben Whann, Bailey Schmitt, Dec 4 QuoteFlow Sync): capacity is never approved with no
 * capacity evidence. Bailey signed capacity off with none, undid it, added evidence and signed again.
 *
 * Approving the capacity sign-off needs at least `capacity_signoff_min_evidence_per_item` evidence rows
 * on **every** item of the quote. A block (with its note) never needs evidence. The setting is seeded 1,
 * provisional (who signs off: FB-39; how much evidence: Ben and Bailey, 2026-12-04). 0 switches the rule
 * off: approving then works as before FB-44.
 */
export const CAPACITY_SIGNOFF_MIN_EVIDENCE_SETTING = 'capacity_signoff_min_evidence_per_item';
export const CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED = 1;
/** A sanity bound for the Admin console: more rows than this per item is a typo, not a rule. */
export const CAPACITY_SIGNOFF_MIN_EVIDENCE_MAX = 20;

/** The setting's value, or the seed when it is unset. Throws `INVALID_CONFIG` on a malformed value. */
export function parseCapacitySignoffMinEvidence(input: unknown): number {
  if (input === undefined || input === null) return CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED;
  if (
    typeof input !== 'number' ||
    !Number.isInteger(input) ||
    input < 0 ||
    input > CAPACITY_SIGNOFF_MIN_EVIDENCE_MAX
  ) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${CAPACITY_SIGNOFF_MIN_EVIDENCE_SETTING} must be a whole number from 0 to ${CAPACITY_SIGNOFF_MIN_EVIDENCE_MAX}`,
    );
  }
  return input;
}

/** One item of the quote and how many capacity evidence rows it has. */
export interface ItemEvidenceCount {
  itemNo: number;
  rows: number;
}

/** The items (by number, in order) with fewer than `minPerItem` evidence rows. */
export function itemsShortOfEvidence(
  items: readonly ItemEvidenceCount[],
  minPerItem: number,
): number[] {
  if (minPerItem <= 0) return [];
  return items
    .filter((i) => i.rows < minPerItem)
    .map((i) => i.itemNo)
    .sort((a, b) => a - b);
}

const listWords = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

/**
 * Why approving is refused, in plain words, or null when it is not: "Add capacity evidence for Item 2
 * before signing off." A one-item quote names no item; a minimum above 1 says how many rows.
 */
export function capacityEvidenceShortText(
  items: readonly ItemEvidenceCount[],
  minPerItem: number,
): string | null {
  const short = itemsShortOfEvidence(items, minPerItem);
  if (short.length === 0) return null;
  const what =
    minPerItem === 1
      ? 'capacity evidence'
      : `at least ${minPerItem} rows of capacity evidence`;
  const where =
    items.length > 1 ? ` for ${listWords(short.map((n) => `Item ${n}`))}` : '';
  return `Add ${what}${where} before signing off.`;
}

/**
 * The check on an approval (`status: 'approved'`): one error when an item is short of evidence, none
 * otherwise (or for a block, a clear, or a minimum of 0).
 */
export function capacityEvidenceErrors(
  status: string | null,
  items: readonly ItemEvidenceCount[],
  minPerItem: number,
): DomainError[] {
  if (status !== 'approved') return [];
  const text = capacityEvidenceShortText(items, minPerItem);
  return text ? [new DomainError('CAPACITY_EVIDENCE_REQUIRED', text, 'status')] : [];
}
