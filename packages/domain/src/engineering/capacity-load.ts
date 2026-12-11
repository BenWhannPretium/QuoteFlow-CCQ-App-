/**
 * FB-61 (N1210-09, N1210-24; Dec 10 Final Review walkthrough): "does the capacity check take the other
 * open projects on the same machine into account?" A read-only view of the capacity rows across open
 * quotes, grouped by site and then by the line typed on the row.
 *
 * The line (`capacity_evidence.line_asset`) is free text, so the group key is a best match: trimmed,
 * spaces collapsed, case ignored. Two spellings are two lines; no synonym is guessed. A row with no line
 * text falls in the site's "No line entered" group. Pure: the API loads the rows and pages the groups.
 */

/** Trim, collapse inner whitespace, lower-case. Empty (or only spaces) = null: no line entered. */
export function normaliseLineKey(line: string | null | undefined): string | null {
  if (line === null || line === undefined) return null;
  const key = line.trim().replace(/\s+/g, ' ').toLowerCase();
  return key === '' ? null : key;
}

export const CAPACITY_LOAD_CAVEAT =
  'Lines are matched by the name typed on the capacity row (ignoring capitals and extra spaces): two spellings are two lines.';
export const NO_LINE_LABEL = 'No line entered';

export interface CapacityLoadInputRow<R> {
  site: string;
  lineAsset: string | null;
  allocatedAnnualVolume: number | null;
  /** Kept as is in the group's rows. */
  row: R;
}

export interface CapacityLoadGroup<R> {
  site: string;
  /** The normalised key; null = no line entered. */
  lineKey: string | null;
  /** The first spelling met (rows sorted by the caller), or "No line entered". */
  lineLabel: string;
  rows: R[];
  /** Distinct quotes in the group (a quote with two rows on one line counts once). */
  quoteCount: number;
  /** Sum of the rows' allocated annual volume; rows without one add nothing. */
  totalAllocatedVolume: number;
}

/**
 * Groups rows by site, then by normalised line. Order: site, then named lines alphabetically, then the
 * "No line entered" group last; rows keep the order they came in. `quoteOf` names the quote of a row.
 */
export function groupCapacityLoad<R>(
  rows: readonly CapacityLoadInputRow<R>[],
  quoteOf: (row: R) => string,
): CapacityLoadGroup<R>[] {
  const groups = new Map<string, CapacityLoadGroup<R> & { quotes: Set<string> }>();
  for (const r of rows) {
    const lineKey = normaliseLineKey(r.lineAsset);
    const id = `${r.site}\u0000${lineKey ?? ''}`;
    let g = groups.get(id);
    if (!g) {
      g = {
        site: r.site,
        lineKey,
        lineLabel: lineKey === null ? NO_LINE_LABEL : r.lineAsset!.trim().replace(/\s+/g, ' '),
        rows: [],
        quoteCount: 0,
        totalAllocatedVolume: 0,
        quotes: new Set(),
      };
      groups.set(id, g);
    }
    g.rows.push(r.row);
    g.quotes.add(quoteOf(r.row));
    g.quoteCount = g.quotes.size;
    g.totalAllocatedVolume += r.allocatedAnnualVolume ?? 0;
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        a.site.localeCompare(b.site) ||
        (a.lineKey === null ? 1 : 0) - (b.lineKey === null ? 1 : 0) ||
        (a.lineKey ?? '').localeCompare(b.lineKey ?? ''),
    )
    .map(({ quotes: _quotes, ...g }) => g);
}

/** Final Review's line: "Runs on <site> · <line> · utilization a% to b%", or "No line entered". */
export function capacityRunsOnText(input: {
  siteLabel: string;
  lineAsset: string | null;
  machineType: string | null;
  utilizationBeforePct: number | null;
  utilizationAfterPct: number | null;
}): string {
  const line = input.lineAsset?.trim().replace(/\s+/g, ' ') || null;
  const parts = [`Runs on ${input.siteLabel}`, line ?? NO_LINE_LABEL];
  if (input.machineType) parts.push(input.machineType);
  const pct = (n: number) => `${Math.round(n * 10) / 10}%`;
  if (input.utilizationBeforePct !== null) {
    parts.push(
      input.utilizationAfterPct !== null
        ? `utilization ${pct(input.utilizationBeforePct)} to ${pct(input.utilizationAfterPct)}`
        : `utilization ${pct(input.utilizationBeforePct)} before (after not calculated)`,
    );
  }
  return parts.join(' · ');
}
