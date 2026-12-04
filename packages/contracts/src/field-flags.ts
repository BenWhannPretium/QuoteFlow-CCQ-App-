import { z } from 'zod';

/**
 * FB-38 (N1203-10; provisional, switched off by `field_flags_enabled`): flag a field. Whoever may send a
 * quote back to the KAM flags intake answers, each with a short note; the send-back sends the open flags
 * to the KAM; the KAM's resubmit clears them.
 */

/** A flag as the quote shows it. `fieldKey` is the wizard's field key; `itemKey` the item's id. */
export const FieldFlagView = z.object({
  id: z.uuid(),
  fieldKey: z.string(),
  itemKey: z.string().nullable(),
  note: z.string(),
  flaggedByName: z.string().nullable(),
  flaggedAt: z.string(),
  /** The caller flagged it, and it is still open and not sent: they may edit or clear it. */
  mine: z.boolean(),
});
export type FieldFlagView = z.infer<typeof FieldFlagView>;

/** GET /quotes/:quoteNumber/field-flags. With the switch off: `enabled: false` and nothing else. */
export const FieldFlagsResponse = z.object({
  enabled: z.boolean(),
  /** The caller may flag this quote now (they may send it back to the KAM). */
  canFlag: z.boolean(),
  noteMaxLength: z.number().int(),
  /** The open flags not yet sent with a send-back. */
  flags: z.array(FieldFlagView),
});
export type FieldFlagsResponse = z.infer<typeof FieldFlagsResponse>;

export const CreateFieldFlagRequest = z.object({
  fieldKey: z.string().min(1).max(64),
  itemKey: z.string().max(64).nullable().optional(),
  /** Checked against `field_flag_note_max_length` on the server. */
  note: z.string().max(2000),
});
export type CreateFieldFlagRequest = z.infer<typeof CreateFieldFlagRequest>;

export const UpdateFieldFlagRequest = z.object({ note: z.string().max(2000) });
export type UpdateFieldFlagRequest = z.infer<typeof UpdateFieldFlagRequest>;

/** A flag the send-back sent to the KAM, on the rework notice. */
export const ReworkFieldFlag = z.object({
  fieldKey: z.string(),
  itemKey: z.string().nullable(),
  note: z.string(),
  flaggedByName: z.string().nullable(),
});
export type ReworkFieldFlag = z.infer<typeof ReworkFieldFlag>;
