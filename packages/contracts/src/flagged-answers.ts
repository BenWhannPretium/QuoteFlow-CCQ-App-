import { z } from 'zod';

/**
 * FB-58 (N1210-21, provisional, switched off): one answer on the quote that raises a flag, as the screens
 * show it. Empty while `flagged_answers_enabled` is off. A reader without commercial fields (Finance) gets no
 * flag on a commercial field (the sensitivity registry decides; `price_basis` is one).
 */
export const FlaggedAnswerView = z.object({
  id: z.string(),
  /** The allowlisted field (snake_case), e.g. `price_basis`. */
  field: z.string(),
  /** What the screens call the field, e.g. "Delivered or FOB". */
  fieldLabel: z.string(),
  /** The stored answer: a list code, or "true" / "false" for a yes/no. */
  answer: z.string(),
  /** The answer as the screens show it ("Delivered", "Yes"). */
  answerLabel: z.string(),
  /** The item the answer belongs to; null for a quote-level answer. */
  itemNo: z.number().int().nullable(),
  label: z.string(),
  help: z.string(),
  severity: z.enum(['notice', 'warning']),
  showOn: z.array(
    z.enum(['quote_header', 'engineering', 'quoting', 'final_review', 'offer_letter']),
  ),
});
export type FlaggedAnswerView = z.infer<typeof FlaggedAnswerView>;
export type FlaggedAnswerPlace = FlaggedAnswerView['showOn'][number];
