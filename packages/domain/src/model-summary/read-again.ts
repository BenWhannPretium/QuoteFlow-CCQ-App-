import { DomainError } from '../errors';
import { can } from '../policy/can';
import { PRICING_QUEUE_STAGE_KEY } from '../pricing/queue';
import { MODEL_UPLOAD_PERMISSION } from '../quoting-steps';
import type { ModelSummaryKind } from './config';
import type { ModelSummaryReason, ModelSummaryStatus } from './extract';
import type { Actor } from '../types/actor';
import type { QuoteState } from '../types/quote';

/**
 * FB-40 (N1204-01): "Read the workbook again". A summary is read once, at upload; when the map changes
 * (a template switched on, a cell corrected) an uploaded file can be read again against today's maps.
 * It reads the version's own bytes (nothing is uploaded) and inserts a new read (`read_no`), so the
 * earlier read stays.
 *
 * Who: whoever may upload that kind of model (the same permission the upload checks: the pricer and the
 * pricing lead for the costing workbook, Finance for the payback model, the pricing lead for the price
 * table), plus Admin (`config.manage`). The stage does not matter, because the file does not change: a
 * costing workbook stuck at Customer Decision can be read again there. But a summary that is already
 * complete is not read again once Pricing has approved the price (the quote has left Quoting): its figures
 * are the ones the approvers saw.
 */

export type ReadAgainQuote = Pick<
  QuoteState,
  | 'stageKey'
  | 'status'
  | 'kamUserId'
  | 'assignedEngineerId'
  | 'assignedPricerId'
  | 'region'
  | 'accountId'
>;

export type ReadAgainPlan = { ok: true } | { ok: false; error: DomainError };

/** The summary statuses the Admin's bulk read picks up: never readable because of the map, not the file. */
export function isBulkReadAgainCandidate(
  status: ModelSummaryStatus,
  reason: ModelSummaryReason | null,
): boolean {
  return status === 'not_configured' || (status === 'unavailable' && reason === 'not_recognised');
}

export function planReadAgain(
  actor: Actor,
  kind: ModelSummaryKind,
  quote: ReadAgainQuote,
  current: { status: ModelSummaryStatus | 'none' },
): ReadAgainPlan {
  if (!can(actor, MODEL_UPLOAD_PERMISSION[kind], quote) && !can(actor, 'config.manage')) {
    return {
      ok: false,
      error: new DomainError(
        'NOT_PERMITTED',
        'Only whoever uploads this kind of model, or an Admin, reads it again',
      ),
    };
  }
  if (current.status === 'complete' && quote.stageKey !== PRICING_QUEUE_STAGE_KEY) {
    return {
      ok: false,
      error: new DomainError(
        'SECTION_LOCKED',
        'The summary is complete and Pricing has approved the price, so it is not read again. To change the costing, send the quote back to Quoting.',
      ),
    };
  }
  return { ok: true };
}
