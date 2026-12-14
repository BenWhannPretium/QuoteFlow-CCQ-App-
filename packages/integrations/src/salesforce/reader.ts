import type { SfAccount, SfOpportunity, SfProductSpec } from '@ccq/contracts';

/**
 * Read-only access to Salesforce (DEC-12). There are deliberately no write methods: the reader never
 * writes (CLAUDE.md rule 5). The one governed write is a separate interface, `SalesforceWriter`
 * (writer.ts, FB-29), off by default. `readonly.test.ts` and an ESLint rule fail the build if any SF write
 * call (`create`, `update`, `upsert`, `destroy`, …) appears in this folder outside the writer files, and
 * `writeGuard.test.ts` checks the writer files are the only ones with one.
 */
export interface SalesforceReader {
  readonly mode: 'fake' | 'live';

  /** Fuzzy search on opportunity and account name. Every search term must match one of them. */
  searchOpportunities(params: SearchOpportunitiesParams): Promise<SfOpportunity[]>;

  /** One opportunity with its account (from the Account relationship). Null when SF doesn't return it. */
  getOpportunity(id: string): Promise<SfOpportunityRecord | null>;

  getAccount(id: string): Promise<SfAccount | null>;

  /**
   * Opportunities with `SystemModstamp > since` (all of them when `since` is null), oldest first,
   * one page at a time so a full load never sits in memory. FB-39 (N1203-14): `recordType` also reads
   * each opportunity's record type (`SfOpportunity.recordType`), while the record-types setting holds names.
   */
  listChangedOpportunities(
    since: Date | null,
    opts?: { recordType?: boolean | undefined },
  ): AsyncIterable<SfOpportunityRecord[]>;

  /** Ids of opportunities deleted in `[start, end]`. SF keeps ~30 days; older starts are clamped. */
  listDeletedOpportunityIds(start: Date, end: Date): Promise<string[]>;

  /** Rows of the custom Opportunity Product Specification object for one opportunity. */
  getProductSpecs(opportunityId: string): Promise<SfProductSpec[]>;

  /**
   * FB-60 (N1210-23): products for the like-item finder. Read-only. Only the fake implements it: the live
   * reader throws `SalesforceProductSearchNotEnabledError` until the Salesforce owner and IT approve a read
   * of the product object and its field mapping (proposed in the FB-60 PR, not in fieldMap.ts), and the
   * finder calls it only while `like_item_salesforce_search_enabled` (seeded off) is on.
   */
  searchProducts(params: SearchProductsParams): Promise<SfProduct[]>;
}

/** A numeric range, both ends inclusive; either end may be open. */
export interface SfRange {
  min?: number | undefined;
  max?: number | undefined;
}

/** FB-60: what a product search may filter on. Every criterion given must match. */
export interface SearchProductsParams {
  /** Every word must be in the item number, name or mold number (case-insensitive). */
  q?: string | undefined;
  /** The resin, compared as a word of the product's resin. */
  resin?: string | undefined;
  /**
   * "28-400", compared normalised ("28 mm / 400" is "28-400"). A product with no neck finish recorded is
   * kept: an unknown neck is not a different one. The like-item suggestions pass no neck (FB-60).
   */
  neckFinish?: string | undefined;
  heightMm?: SfRange | undefined;
  /** The product's width, else its diameter. */
  widthOrDiameterMm?: SfRange | undefined;
  gramWeightG?: SfRange | undefined;
  limit: number;
}

/**
 * FB-60: a Pretium product as the like-item finder reads it (the Salesforce product search's fields:
 * item number, mold number, capacity, neck finish, resin, net weight, sizes, pieces per box, plant).
 * Sizes in mm, weight in g; any of them may be missing.
 */
export interface SfProduct {
  id: string;
  itemNumber: string;
  name: string | null;
  moldNumber: string | null;
  /** As written ("16 oz"). */
  capacity: string | null;
  neckFinish: string | null;
  resin: string | null;
  netWeightG: number | null;
  diameterMm: number | null;
  heightMm: number | null;
  widthMm: number | null;
  depthMm: number | null;
  piecesPerBox: number | null;
  plant: string | null;
}

/** FB-60: the live product search is not written until the read is approved (and nothing may query the real org). */
export class SalesforceProductSearchNotEnabledError extends Error {
  override name = 'SalesforceProductSearchNotEnabledError';
  readonly code = 'SF_PRODUCT_SEARCH_NOT_ENABLED';
  constructor() {
    super(
      'The Salesforce product search is not enabled: the product object and its field mapping await approval',
    );
  }
}

export interface SearchOpportunitiesParams {
  q: string;
  /** Only opportunities whose SF owner has this email. */
  ownerEmail?: string | undefined;
  openOnly: boolean;
  limit: number;
  /**
   * FB-39 (N1203-14): `salesforce_opportunity_record_types`. Empty or absent: every type, and the record
   * type is not read (as before). Otherwise only these types, each result carrying its `recordType`.
   */
  recordTypes?: readonly string[] | undefined;
}

/** An opportunity as read, with its account and the raw SF payload (kept in the snapshot `raw`). */
export interface SfOpportunityRecord {
  opportunity: SfOpportunity;
  account: SfAccount | null;
  raw: Record<string, unknown>;
}

/** Minimal logger: ids, counts and field names only. Never pass record contents. */
export interface SfLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export const silentLogger: SfLogger = { info: () => {}, warn: () => {}, error: () => {} };

/**
 * Search terms from free text: lower-cased words, at least 2 characters, at most 6 terms.
 * Opportunity names look like "Berlin CHI / Puckered Pickle / 1 gallon HDPE Natural 110-400", so
 * slashes, commas and brackets separate words; hyphens and dots stay inside them (110-400, 1.5).
 */
export function searchTerms(q: string): string[] {
  const words = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}.-]+/u)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((w) => w.length >= 2);
  return [...new Set(words)].slice(0, 6);
}
