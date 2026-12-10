import { DomainError } from '../errors';

/**
 * FB-46 (N1208-02, N1208-06; Dec 8 walkthroughs): two optional fields on an item's engineering solution.
 * Neither is required by any gate rule. Pure: no I/O.
 *
 * - **Color letdown ratio (%)**: `eng_review.color_letdown_pct`, 0 to 100 with at most two decimals. Often a
 *   best estimate until a color sample is run; G2 "advance with risk" covers the rest.
 * - **Like item reviewed**: `eng_review.like_item_note`, the existing item number or description Engineering
 *   compared this one to. Its length limit is `app_setting.eng_like_item_max_length` (seed 300,
 *   provisional: who owns the check, and whether it becomes a lookup of Salesforce products, waits on
 *   Bailey Schmitt and a session with the sales-operations lead). The column allows up to 2000.
 */
export const COLOR_LETDOWN_MIN_PCT = 0;
export const COLOR_LETDOWN_MAX_PCT = 100;

export const ENG_LIKE_ITEM_MAX_LENGTH_SETTING = 'eng_like_item_max_length';
export const ENG_LIKE_ITEM_MAX_LENGTH_SEED = 300;
/** The setting's own range: an Admin may not set a limit below this or above the column's cap. */
export const ENG_LIKE_ITEM_MAX_LENGTH_MIN = 20;
export const ENG_LIKE_ITEM_MAX_LENGTH_HARD = 2000;

/** `eng_like_item_max_length`: null / undefined → the seed. Throws INVALID_CONFIG outside 20 to 2000. */
export function parseLikeItemMaxLength(input: unknown): number {
  if (input === undefined || input === null) return ENG_LIKE_ITEM_MAX_LENGTH_SEED;
  if (
    typeof input !== 'number' ||
    !Number.isInteger(input) ||
    input < ENG_LIKE_ITEM_MAX_LENGTH_MIN ||
    input > ENG_LIKE_ITEM_MAX_LENGTH_HARD
  ) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${ENG_LIKE_ITEM_MAX_LENGTH_SETTING}: a whole number from ${ENG_LIKE_ITEM_MAX_LENGTH_MIN} to ${ENG_LIKE_ITEM_MAX_LENGTH_HARD}`,
    );
  }
  return input;
}

/** The message for a like-item note over the limit, or null when it fits (blank always fits). */
export function likeItemNoteIssue(
  note: string | null | undefined,
  maxLength: number,
): string | null {
  if (note == null) return null;
  return note.length > maxLength ? `Keep it to ${maxLength} characters` : null;
}

/** True when the letdown is a valid percentage (blank is valid: the field is optional). */
export function colorLetdownValid(pct: number | null | undefined): boolean {
  if (pct == null) return true;
  return (
    Number.isFinite(pct) &&
    pct >= COLOR_LETDOWN_MIN_PCT &&
    pct <= COLOR_LETDOWN_MAX_PCT &&
    Math.round(pct * 100) === pct * 100
  );
}
