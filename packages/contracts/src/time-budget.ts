import { z } from 'zod';

/**
 * FB-57 (N1210-19; provisional, `time_budget_enabled` seeded off): the time budget from the KAM's
 * needed-by date, shown as one read-only line on the quote, and "I need more time, because …".
 */

/** One "I need more time" note. */
export const QuoteTimeNoteView = z.object({
  id: z.uuid(),
  stageKey: z.string(),
  stageLabel: z.string(),
  reasonCode: z.string(),
  reasonLabel: z.string(),
  note: z.string().nullable(),
  /** `YYYY-MM-DD`: when they now expect to finish; never the KAM's needed-by date. */
  newDate: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  /** "Engineering review asked for more time: Waiting on another team." */
  text: z.string(),
});
export type QuoteTimeNoteView = z.infer<typeof QuoteTimeNoteView>;

export const TimeExtensionReason = z.object({
  code: z.string(),
  label: z.string(),
  /** Other: words are required. */
  needsNote: z.boolean(),
});
export type TimeExtensionReason = z.infer<typeof TimeExtensionReason>;

export const TimeBudgetResponse = z.object({
  /** `time_budget_enabled`. Off: nothing else is filled in and nothing is shown. */
  enabled: z.boolean(),
  /** none: no needed-by date, closed, or a stage after Final Review; short: not enough time left. */
  kind: z.enum(['none', 'budget', 'short']),
  /** "Needed by Dec 18, 2026 · Engineering review: 3 of 5 days used · Quoting has 3 days after this". */
  line: z.string().nullable(),
  /** The current stage has used more than its share (said in words on the line as well). */
  over: z.boolean(),
  stageKey: z.string().nullable(),
  stageLabel: z.string().nullable(),
  /** The caller has the move (or leads the stage) and may say "I need more time". */
  canAskForMoreTime: z.boolean(),
  /** The reasons to choose from (value list `time_extension_reason`), when the caller may ask. */
  reasons: z.array(TimeExtensionReason),
  noteMaxLength: z.number().int(),
  /** Every note on the quote, newest first. */
  notes: z.array(QuoteTimeNoteView),
});
export type TimeBudgetResponse = z.infer<typeof TimeBudgetResponse>;

export const RequestMoreTimeBody = z.object({
  /** A `time_extension_reason` code. */
  reasonCode: z.string().min(1).max(64),
  /** Required for a reason that asks for words (Other); at most 300 characters. */
  note: z.string().max(2000).nullable().optional(),
  /** Optional `YYYY-MM-DD`, today or later: when they now expect to finish. */
  newDate: z.string().max(10).nullable().optional(),
});
export type RequestMoreTimeBody = z.infer<typeof RequestMoreTimeBody>;
