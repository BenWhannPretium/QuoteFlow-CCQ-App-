import { can, type PolicyResource } from './can';
import { COMMERCIAL_ATTACHMENT_KINDS, PAYBACK_ATTACHMENT_KINDS } from './sensitivity';
import type { Actor } from '../types/actor';

/**
 * FB-42 (N1204-11; Ben, 2026-12-04, from Bailey Schmitt's ask): who may read which file of a quote.
 * The caller has already checked that the actor reads the quote (`quote.read` on its scope); this says
 * whether they may also see this kind of file. Pure: the API loads the setting.
 */

/** App setting: Finance keeps the costing workbook it builds the payback model from. Provisional. */
export const FINANCE_READS_COSTING_WORKBOOK_SETTING = 'finance_reads_costing_workbook';
/** Seeded `true`: Finance keeps today's access to the costing file (waits on Bailey Schmitt). */
export const FINANCE_READS_COSTING_WORKBOOK_SEED = true;

export interface AttachmentReadSettings {
  /** `finance_reads_costing_workbook`: only `true` keeps the exception. */
  financeReadsCostingWorkbook: boolean;
}

/** Reads the stored setting; anything but a boolean falls back to the seed. */
export function parseFinanceReadsCostingWorkbook(value: unknown): boolean {
  return typeof value === 'boolean' ? value : FINANCE_READS_COSTING_WORKBOOK_SEED;
}

/**
 * Whether the actor may list and download a file of `kind` on the quote `resource`:
 * - the payback model: `roi.read`;
 * - the price table and the offer letter: `quote.read.commercialFields`;
 * - the costing workbook: `quote.read.commercialFields`, or, while `finance_reads_costing_workbook` is
 *   on, a role that builds the payback model from it (`roi.upload`: Finance);
 * - every other kind: no more than reading the quote.
 */
export function canReadAttachmentKind(
  actor: Actor,
  kind: string,
  resource: PolicyResource,
  settings: AttachmentReadSettings,
): boolean {
  if (PAYBACK_ATTACHMENT_KINDS.includes(kind)) return can(actor, 'roi.read', resource);
  if (!COMMERCIAL_ATTACHMENT_KINDS.includes(kind)) return true;
  if (can(actor, 'quote.read.commercialFields', resource)) return true;
  // The same for an AI assistant's request as for its user (MCP-06). MCP-01's assistant exclusion from
  // this exception was superseded 2026-12-09 (D-MCP: an assistant reads what its user reads).
  return (
    kind === 'cost_model' &&
    settings.financeReadsCostingWorkbook &&
    can(actor, 'roi.upload', resource)
  );
}

/**
 * Whether the actor may see the model summary (the workbook's figures, FB-14) of `kind`: the payback
 * summary with `roi.read`; every other summary (costing, price table) with
 * `quote.read.commercialFields`. Never the costing-workbook exception: Finance never sees the costing
 * figures on screen, whatever `finance_reads_costing_workbook` says.
 */
export function canReadModelSummaryKind(
  actor: Actor,
  kind: string,
  resource: PolicyResource,
): boolean {
  if (PAYBACK_ATTACHMENT_KINDS.includes(kind)) return can(actor, 'roi.read', resource);
  return can(actor, 'quote.read.commercialFields', resource);
}
