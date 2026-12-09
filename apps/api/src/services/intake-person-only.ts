import {
  draftItems,
  INTAKE_PROBLEM_CODES,
  personOnlyConfirmationsSet,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { isAgent, type Actor } from '@ccq/domain';

/**
 * MCP-06 (rule 9: AI never decides): the intake confirmations only a person gives
 * (`INTAKE_PERSON_ONLY_FIELDS`, `packages/contracts/src/intake.ts`), enforced in the API for an AI
 * assistant's request, whichever client sent it (before MCP-06 only the local MCP server's tools refused
 * them). A person's request (the web app) is unchanged.
 */

export const PERSON_ONLY_DETAIL = 'Only a person can confirm this in QuoteFlow';

/** The 422 an assistant's request gets when it ticks a person-only confirmation. */
export interface PersonOnlyProblem {
  code: typeof INTAKE_PROBLEM_CODES.personOnlyConfirmation;
  detail: typeof PERSON_ONLY_DETAIL;
  /** The problem's extras: the first field (and item key), and every one the request ticked. */
  extra: {
    field: string;
    itemKey?: string;
    errors: { path: string; field: string; itemKey?: string; message: string }[];
  };
}

/**
 * The problem when `actor` is an assistant and `data` (the request body's draft data, as sent) sets a
 * person-only confirmation to `true`, at the request level or on any item; otherwise null. `false`,
 * `null` and absent are accepted, so an assistant that echoes back an unticked box is not refused.
 */
export function personOnlyProblem(actor: Actor, data: unknown): PersonOnlyProblem | null {
  if (!isAgent(actor)) return null;
  const set = personOnlyConfirmationsSet(data);
  const first = set[0];
  if (!first) return null;
  return {
    code: INTAKE_PROBLEM_CODES.personOnlyConfirmation,
    detail: PERSON_ONLY_DETAIL,
    extra: {
      field: first.field,
      ...(first.itemKey !== undefined ? { itemKey: first.itemKey } : {}),
      errors: set.map((c) => ({
        path: c.path,
        field: c.field,
        ...(c.itemKey !== undefined ? { itemKey: c.itemKey } : {}),
        message: PERSON_ONLY_DETAIL,
      })),
    },
  };
}

const sameNumber = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

/**
 * What an assistant's save leaves of a person's earlier confirmations (decided in MCP-06). A ticked box
 * is never **set** by an assistant (`personOnlyProblem` refuses a `true`), and it may be **lost**, so the
 * person confirms again; it never survives a change to what it confirmed:
 * - `estAnnualVolumeConfirmed` stays only on an item that had it before (same key) and whose
 *   `estAnnualVolume` the save left unchanged;
 * - `noChannelConflictConfirmed` stays only on an item that had it before (same key);
 * - `separateQuoteConfirmed` stays only while the save leaves `sfOpportunityId` unchanged.
 * `PATCH` replaces `items` as a whole, so an assistant's `items` that leave a box out already drop it;
 * this also covers what the save keeps from the stored draft (an older client's top-level product
 * fields change item 1 and keep the rest of it). Returns `after` unchanged for a person's save.
 */
export function withoutStaleConfirmations(
  actor: Actor,
  before: IntakeDraftData,
  after: IntakeDraftData,
): IntakeDraftData {
  if (!isAgent(actor)) return after;
  const old = new Map(draftItems(before).map((i) => [i.key, i]));
  const items = after.items?.map((item) => {
    const prev = old.get(item.key);
    const out: IntakeItemData = { ...item };
    if (
      out.estAnnualVolumeConfirmed === true &&
      !(
        prev?.estAnnualVolumeConfirmed === true &&
        sameNumber(prev.estAnnualVolume, out.estAnnualVolume)
      )
    ) {
      delete out.estAnnualVolumeConfirmed;
    }
    if (out.noChannelConflictConfirmed === true && prev?.noChannelConflictConfirmed !== true) {
      delete out.noChannelConflictConfirmed;
    }
    return out;
  });
  const result: IntakeDraftData = { ...after, ...(items ? { items } : {}) };
  if (
    result.separateQuoteConfirmed === true &&
    !(
      before.separateQuoteConfirmed === true &&
      (before.sfOpportunityId ?? null) === (result.sfOpportunityId ?? null)
    )
  ) {
    delete result.separateQuoteConfirmed;
  }
  return result;
}
