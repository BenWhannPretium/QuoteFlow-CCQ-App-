import { z } from 'zod';

import { SfStageComparison, ValidityStatus } from './outcome';
import { QuoteSummary } from './quotes';

// ── My open proposals ────────────────────────────────────────────────────────────────────────────

export const OpenProposal = QuoteSummary.extend({
  proposalIssuedAt: z.string().nullable(),
  validity: ValidityStatus,
  validityExpiredFlaggedAt: z.string().nullable(),
  sf: SfStageComparison,
});
export type OpenProposal = z.infer<typeof OpenProposal>;

/** GET /quotes/mine/proposals: the caller's quotes waiting for the customer, soonest validity end first. */
export const MyProposalsResponse = z.object({
  items: z.array(OpenProposal),
  counts: z.object({
    total: z.number().int(),
    expiring: z.number().int(),
    expired: z.number().int(),
    onHold: z.number().int(),
    sfMismatch: z.number().int(),
  }),
});
export type MyProposalsResponse = z.infer<typeof MyProposalsResponse>;

/**
 * FB-44 (N1204-26; Ben Whann, Dec 4): one quote on the KAM's "Commit & Hand Off" list: awarded, waiting
 * for the hand-off to be completed and committed (G6). The NPI project engineer and the CSR are null until
 * assigned ("not yet"); the promise date (FB-39) when it is set; the next step as one sentence.
 */
export const HandoffListItem = QuoteSummary.extend({
  /** When the award moved the quote into the stage (the latest decision that did). */
  awardedAt: z.string().nullable(),
  npiEngineerName: z.string().nullable(),
  csrName: z.string().nullable(),
  /** FB-39 (N1203-13): the promise date, `YYYY-MM-DD`. */
  promiseDate: z.string().nullable(),
  /** The hand-off was confirmed complete (the card's tick). */
  handoffCompletedAt: z.string().nullable(),
  /** "Waiting on: the NPI hand-off lead. Next: assign an NPI project engineer (post-award)." */
  nextStep: z.string(),
});
export type HandoffListItem = z.infer<typeof HandoffListItem>;

/**
 * GET /quotes/mine/handoffs: the caller's quotes in Commit & Hand Off, the latest award first. A KAM
 * sees their own; a sales leader and an Admin every one they may read and work (`handoff.edit`).
 * `stageLabel` is the stage's name from the workflow config (the menu entry and the page title).
 */
export const MyHandoffsResponse = z.object({
  stageLabel: z.string(),
  items: z.array(HandoffListItem),
});
export type MyHandoffsResponse = z.infer<typeof MyHandoffsResponse>;
