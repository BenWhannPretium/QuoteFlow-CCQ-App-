import { DomainError } from '../errors';
import { lockedFor } from '../lead-review';
import type { ModelSummaryKind, ModelSummaryTemplate } from './config';
import { can } from '../policy/can';
import { PRICING_QUEUE_STAGE_KEY } from '../pricing/queue';
import { MODEL_UPLOAD_PERMISSION } from '../quoting-steps';
import { activeTemplates, type ModelSummaryReason, type ModelSummaryStatus } from './extract';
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
 * table), plus Admin (`config.manage`). Never looser than the upload:
 * - a closed quote is never read again;
 * - in Quoting, the lead-review lock applies as it does to the upload (once the pricer has submitted,
 *   only the pricing lead reads the costing workbook again); the service adds the section lock;
 * - outside Quoting (after Pricing approval, or sent back to an earlier stage) only a version the maps
 *   could not read is read again
 *   (no summary, not configured, or not recognised): it holds no figure the approvers saw. A file
 *   problem needs a send-back to Quoting, as a new upload would;
 * - outside Quoting, a costing workbook the maps did read (complete or partial) is read again only when
 *   the maps have changed since it was read (`mapsChanged`), and only to **add** figures: the plan says
 *   `addsOnly`, and the service refuses the new read unless every figure the earlier read held is still
 *   there with the same value (`readOnlyAdds`). So a cell the map gained (the offer letter's Molds) reaches
 *   a quote in Customer Decision, and no figure the approvers saw can change without a send-back.
 */

export type ReadAgainQuote = Pick<
  QuoteState,
  | 'stageKey'
  | 'status'
  | 'kamUserId'
  | 'assignedEngineerId'
  | 'assignedPricerId'
  | 'pricingSubmittedAt'
  | 'region'
  | 'accountId'
>;

/** `addsOnly`: the new read is kept only if it changes no figure the earlier read held (`readOnlyAdds`). */
export type ReadAgainPlan = { ok: true; addsOnly?: boolean } | { ok: false; error: DomainError };

/** The summary statuses the Admin's bulk read picks up: never readable because of the map, not the file. */
export function isBulkReadAgainCandidate(
  status: ModelSummaryStatus,
  reason: ModelSummaryReason | null,
): boolean {
  return status === 'not_configured' || (status === 'unavailable' && reason === 'not_recognised');
}

/**
 * The active maps for `kind`, as one stable string (null when none is active): a read stores its
 * fingerprint (`model_summary.maps_key`), and the Admin's bulk read takes a version again only when
 * today's maps differ from those it was read with. So a version the maps still cannot read is not read
 * again on every call, and a kind with no active map (the price table today) is never a candidate.
 */
export function activeMapsSource(
  templates: readonly ModelSummaryTemplate[],
  kind: ModelSummaryKind,
): string | null {
  const active = activeTemplates(templates, kind);
  return active.length ? JSON.stringify(active) : null;
}

export function planReadAgain(
  actor: Actor,
  kind: ModelSummaryKind,
  quote: ReadAgainQuote,
  current: {
    status: ModelSummaryStatus | 'none';
    reason?: ModelSummaryReason | null;
    /** The active maps differ from those the current read was made with (`maps_key`). */
    mapsChanged?: boolean;
  },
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
  if (quote.status === 'closed') {
    return { ok: false, error: new DomainError('QUOTE_CLOSED', 'The quote is closed') };
  }
  if (quote.stageKey === PRICING_QUEUE_STAGE_KEY) {
    if (kind === 'cost_model' && lockedFor('pricing', actor, quote)) {
      return {
        ok: false,
        error: new DomainError(
          'LOCKED_FOR_REVIEW',
          'Submitted to the pricing lead: only the lead reads the costing workbook again until it is sent back',
        ),
      };
    }
    return { ok: true };
  }
  const unreadable =
    current.status === 'none' || isBulkReadAgainCandidate(current.status, current.reason ?? null);
  if (unreadable) return { ok: true };
  if (
    kind === 'cost_model' &&
    current.mapsChanged === true &&
    (current.status === 'complete' || current.status === 'partial')
  ) {
    return { ok: true, addsOnly: true };
  }
  return {
    ok: false,
    error: new DomainError(
      'SECTION_LOCKED',
      'Outside Quoting a workbook is read again only when the maps could not read it, or a map has gained figures since. To change the costing, the quote must be in Quoting (after Pricing approval, send it back to Quoting).',
    ),
  };
}

/** A figure as a read holds it: where it belongs and what it held. */
export interface ReadFigure {
  key: string;
  itemNo: number | null;
  variantCol: string | null;
  state: string;
  number: number | null;
  text: string | null;
  /** The unit the map gave it (`usd_per_1000`, ...): the same number in another unit is another figure. */
  unit: string;
  date: Date | null;
}

const figureSlot = (f: ReadFigure) => `${f.key}#${f.itemNo ?? ''}#${f.variantCol ?? ''}`;

/** Equal as stored: `model_summary_field.value_number` keeps 10 decimals (numeric(24,10)). */
const sameNumber = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.abs(a - b) <= 5e-10 + Math.abs(a) * 1e-15;

/**
 * Whether `next` only adds to `previous`: every figure the earlier read held is in the new read, in the
 * same slot (key, item, variant column), with the same state, unit and value. A slot the earlier read did
 * not find (`not_found`) held no figure, so the new read may fill it. A read that drops, moves or changes
 * any figure is not "only adds" (an `addsOnly` read is then refused).
 */
export function readOnlyAdds(
  previous: readonly ReadFigure[],
  next: readonly ReadFigure[],
): boolean {
  const bySlot = new Map(next.map((f) => [figureSlot(f), f]));
  return previous.every((p) => {
    if (p.state === 'not_found') return true;
    const n = bySlot.get(figureSlot(p));
    return (
      !!n &&
      n.state === p.state &&
      n.unit === p.unit &&
      (n.date?.getTime() ?? null) === (p.date?.getTime() ?? null) &&
      sameNumber(n.number ?? null, p.number ?? null) &&
      (n.text ?? null) === (p.text ?? null)
    );
  });
}
