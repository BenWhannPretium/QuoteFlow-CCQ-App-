import { DomainError } from '../errors';
import { can } from '../policy/can';
import type { Actor } from '../types/actor';
import type { QuoteState } from '../types/quote';
import type { WorkflowConfig } from '../types/workflow-config';
import { availableActions } from '../workflow/available-actions';
import type { EvaluateOptions } from '../workflow/evaluate';
import { INTAKE_STAGE_KEY } from '../workflow/rework';

/**
 * FB-38 (N1203-10; Ben Whann, Bailey Schmitt, Dec 2 wrap-up; provisional, switched off): flag a field.
 *
 * Before sending a quote back to the KAM, the person who may send it back flags the intake answers to
 * fix, each with a short note. The send-back attaches the open flags to its decision; the KAM's rework
 * lists them and outlines each field; the KAM's resubmit clears them. A prototype for Bailey Schmitt to
 * try on the test site, so it ships behind `field_flags_enabled` (seeded false): while it is off nothing
 * is shown and no flag is accepted.
 *
 * Pure: the API loads the quote, the settings and the workflow config, and writes what these say.
 */

/** The app settings (provisional). */
export const FIELD_FLAGS_SETTING = 'field_flags_enabled';
export const FIELD_FLAG_NOTE_MAX_SETTING = 'field_flag_note_max_length';
export const FIELD_FLAGS_ENABLED_SEED = false;
/** Bailey Schmitt: "about 120 to 200 characters". */
export const FIELD_FLAG_NOTE_MAX_SEED = 200;
/** The bounds an Admin may set the note limit to; the column's own check is the upper one. */
export const FIELD_FLAG_NOTE_MAX_MIN = 20;
export const FIELD_FLAG_NOTE_MAX_HARD = 500;

/** Where a field lives in the intake: once per request, or once per item (its key is the item's key). */
export type FieldFlagLevel = 'request' | 'item';

/**
 * The intake answers a reviewer may flag: the KAM's answers as reviewers read them in the intake summary,
 * keyed by the wizard's field key (snake_case, as the intake's issues name them). A derived value or one
 * Salesforce fills (customer, opportunity, close date) has no wizard field to fix, so it is not here.
 * `neck` and `dimensions` are the wizard's groups of the same name.
 */
export const FLAGGABLE_INTAKE_FIELDS: Readonly<Record<string, FieldFlagLevel>> = {
  // Request level (step 2 and step 3's request fields, step 4's link and comments).
  request_class: 'request',
  concept_assumptions: 'request',
  market: 'request',
  end_user_name: 'request',
  distributor_or_filler_name: 'request',
  customer_is_distributor: 'request',
  ship_to: 'request',
  requested_payment_terms: 'request',
  tooling_funding_model: 'request',
  customer_share_pct: 'request',
  returnable_dunnage: 'request',
  tooling_commitment: 'request',
  stock_hold_requested: 'request',
  price_basis: 'request',
  freight_type: 'request',
  bid_reference: 'request',
  est_annual_revenue: 'request',
  quote_needed_by: 'request',
  quote_variants_note: 'request',
  rfp_link: 'request',
  description: 'request',
  comments_for_engineering: 'request',
  // Item level (an item's product fields; the drawing status is the item's too).
  product_family: 'item',
  product_family_other: 'item',
  components: 'item',
  component_other: 'item',
  resin: 'item',
  resin_grade: 'item',
  pcr_level: 'item',
  // FB-48 (N1209-01, N1209-03).
  color_added: 'item',
  color_type: 'item',
  like_item_ref: 'item',
  additive: 'item',
  liner_spec: 'item',
  labels_purchased_by: 'item',
  decoration_types: 'item',
  neck: 'item',
  dimensions: 'item',
  modify_existing_mold: 'item',
  est_annual_volume: 'item',
  product_needed_by: 'item',
  packaging_type: 'item',
  drawing_status: 'item',
  no_channel_conflict_confirmed: 'item',
};

/** The note limit from `field_flag_note_max_length`; the seed when the setting is missing or malformed. */
export function fieldFlagNoteMax(setting: unknown): number {
  return typeof setting === 'number' &&
    Number.isInteger(setting) &&
    setting >= FIELD_FLAG_NOTE_MAX_MIN &&
    setting <= FIELD_FLAG_NOTE_MAX_HARD
    ? setting
    : FIELD_FLAG_NOTE_MAX_SEED;
}

/** Whether `field_flags_enabled` is on (only a literal `true` is on). */
export const fieldFlagsEnabled = (setting: unknown): boolean => setting === true;

export interface FieldFlagInput {
  fieldKey: string;
  /** The item's key (its `quote_item` id) for an item field; omitted or null for a request field. */
  itemKey?: string | null | undefined;
  note: string;
}

/** Why a flag cannot be saved as given: an unknown field, a missing or stray item, a blank or long note. */
export function fieldFlagErrors(input: FieldFlagInput, noteMax: number): DomainError[] {
  const errors: DomainError[] = [];
  const level = Object.prototype.hasOwnProperty.call(FLAGGABLE_INTAKE_FIELDS, input.fieldKey)
    ? FLAGGABLE_INTAKE_FIELDS[input.fieldKey]
    : undefined;
  if (!level) {
    errors.push(new DomainError('INVALID_VALUE', 'This answer cannot be flagged', 'fieldKey'));
  } else if (level === 'item' && !input.itemKey) {
    errors.push(new DomainError('INVALID_VALUE', 'Say which item the flag is for', 'itemKey'));
  } else if (level === 'request' && input.itemKey) {
    errors.push(new DomainError('INVALID_VALUE', 'This answer is not an item’s', 'itemKey'));
  }
  errors.push(...fieldFlagNoteErrors(input.note, noteMax));
  return errors;
}

/** The note: required, at most `noteMax` characters once trimmed. */
export function fieldFlagNoteErrors(note: string, noteMax: number): DomainError[] {
  const text = note.trim();
  if (text === '') return [new DomainError('NOTE_REQUIRED', 'Say what to fix', 'note')];
  if ([...text].length > noteMax) {
    return [new DomainError('INVALID_VALUE', `Keep the note to ${noteMax} characters`, 'note')];
  }
  return [];
}

export interface FlagContext {
  /** `field_flags_enabled`. */
  enabled: boolean;
  /** The quote was submitted (a quote back with its KAM, or a draft, is not reviewed yet). */
  submitted: boolean;
  options?: EvaluateOptions;
}

/**
 * Who may flag: whoever may send this quote back to the KAM right now. The same facts as the send-back
 * itself (`availableActions`): the enabled gate of the quote's stage, its configured decider permission,
 * its segregation and approver-tier rules, and an active outcome whose transition enters Intake. On top,
 * `quote.flagField` (the outer bound) and the switch. Nothing here names a role.
 */
export function canFlagField(
  config: WorkflowConfig,
  quote: QuoteState,
  actor: Actor,
  ctx: FlagContext,
): boolean {
  if (!ctx.enabled || !ctx.submitted || quote.status === 'closed') return false;
  if (!can(actor, 'quote.flagField', quote)) return false;
  return availableActions(config, quote, actor, ctx.options).some((a) =>
    a.targetStageKeys.includes(INTAKE_STAGE_KEY),
  );
}

/** What a stored flag needs for the edit and clear rules. */
export interface StoredFieldFlag {
  flaggedBy: string;
  gateDecisionId: string | null;
  clearedAt: Date | null;
}

/**
 * A person edits or clears only their own flag, and only while it is open and not yet sent with a
 * send-back (an attached flag is the decision's record; the KAM's resubmit clears it).
 */
export function fieldFlagChangeErrors(actor: Actor, flag: StoredFieldFlag): DomainError[] {
  if (flag.clearedAt) return [new DomainError('INVALID_STATE', 'This flag was already cleared')];
  if (flag.gateDecisionId) {
    return [new DomainError('INVALID_STATE', 'This flag was sent to the KAM with a send-back')];
  }
  if (flag.flaggedBy !== actor.userId) {
    return [new DomainError('NOT_PERMITTED', 'Only the person who flagged it can change it')];
  }
  return [];
}
