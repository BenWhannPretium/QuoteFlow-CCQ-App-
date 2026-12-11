import type {
  CapacityEvidenceRow,
  EngReviewFields,
  PublicConfigResponse,
  QuoteDetail,
} from '@ccq/contracts';
import { COLOR_LETDOWN_LABEL, LIKE_ITEM_LABEL } from '@ccq/contracts';
import { roundPct } from '@ccq/domain';
import type { ReactNode } from 'react';

import { FieldHelpButton } from '@/components/FieldHelp';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { valueListLabel } from '@/lib/value-label';

/**
 * FB-50 (Dec 9 pricing walkthrough, N1209-07 to N1209-09): Pricing's "Engineering summary", one column
 * per item, read-only, the way the ERF workbook's summary tab laid it out (not called that). Every value
 * is one the Quoting tab already reads: the item list (`quote.items`) and each item's engineering review
 * and capacity rows (`quote.engineering.items`). A row shows when at least one item has a value; a
 * missing value is an en dash, never 0. Below 768 px the columns become one block per item.
 *
 * - N1209-08: "Preform" always shows: Not entered yet (Engineering has not saved the item's review), Not
 *   used (one step), or Used with the preform plant, blow plant and preform number.
 * - N1209-09: the engineering input is "Assumed effectiveness (OEE) %"; the calculated load is
 *   "Utilization after (%)", with a hint that it is not the OEE.
 */

type Config = Pick<PublicConfigResponse, 'valueLists' | 'retiredValues'> | undefined;

export const DASH = '–';
export const UTILIZATION_HINT =
  'Utilization after is how full the line is once this item runs. It is not the OEE.';
export const OEE_LABEL = 'Assumed effectiveness (OEE) %';
export const UTILIZATION_AFTER_LABEL = 'Utilization after (%)';

/** One item's engineering, as the card reads it (the review and capacity rows may be absent). */
interface ItemEngineering {
  review: EngReviewFields | null;
  capacityEvidence: CapacityEvidenceRow[];
}

/** Each item's engineering, matched by item id; a quote with no per-item view uses the top level. */
function engineeringFor(quote: QuoteDetail): ItemEngineering[] {
  const eng = quote.engineering;
  return quote.items.map((item, index) => {
    const own = eng.items.find((e) => e.id === item.id);
    if (own) return { review: own.review, capacityEvidence: own.capacityEvidence };
    if (eng.items.length === 0 && index === 0) {
      return { review: eng.review, capacityEvidence: eng.capacityEvidence };
    }
    return { review: null, capacityEvidence: [] };
  });
}

/** N1209-08: whether a preform is used, in words; plants by name, as the tab shows plants. */
export function preformText(review: EngReviewFields | null, config: Config): string {
  if (!review?.updatedAt) return 'Not entered yet';
  if (!review.twoStep) return 'Not used';
  const parts = [
    review.preformPlantCode
      ? `preform plant ${valueListLabel(config, 'plant', review.preformPlantCode)}`
      : null,
    review.blowPlantCode
      ? `blow plant ${valueListLabel(config, 'plant', review.blowPlantCode)}`
      : null,
    review.preformNumber?.trim() ? `preform ${review.preformNumber.trim()}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `Used: ${parts.join(', ')}` : 'Used';
}

/** A cell: one value, or several stacked (one per capacity row); null or empty = no value. */
type Cell = string | string[] | null;

export interface SummaryRow {
  /** FB-63: a glossary key; the label then carries an "i" that links to it. */
  term?: string;
  key: string;
  label: string;
  cells: Cell[];
}

const present = (cell: Cell) =>
  Array.isArray(cell) ? cell.length > 0 : cell !== null && cell.trim() !== '';

/** The card's rows, in order, each kept only when at least one item has a value. */
export function engineeringSummaryRows(quote: QuoteDetail, config: Config): SummaryRow[] {
  const engs = engineeringFor(quote);
  const site = (r: CapacityEvidenceRow) =>
    `${valueListLabel(config, 'plant', r.site) ?? r.site}${r.lineAsset ? ` · ${r.lineAsset}` : ''}`;
  const num = (n: number | null | undefined) => (n == null ? null : n.toString());
  const rows: SummaryRow[] = [
    {
      key: 'plant',
      label: 'Plant',
      cells: quote.items.map(
        (item, i) =>
          item.plantLabel ??
          valueListLabel(config, 'plant', engs[i]!.review?.plantCode ?? null) ??
          null,
      ),
    },
    {
      key: 'machine',
      label: 'Machine',
      cells: quote.items.map(
        (item, i) =>
          item.machineTypeLabel ??
          valueListLabel(config, 'machine_type', engs[i]!.review?.machineType ?? null) ??
          null,
      ),
    },
    {
      key: 'cavitation',
      label: 'Cavitation',
      cells: quote.items.map((item, i) => num(item.cavitation ?? engs[i]!.review?.cavitation)),
    },
    {
      key: 'cycle-time',
      label: 'Cycle time (s)',
      cells: engs.map((e) => num(e.review?.cycleTimeS)),
    },
    {
      key: 'oee',
      label: OEE_LABEL,
      term: 'oee',
      cells: engs.map((e) =>
        e.capacityEvidence
          .filter((r) => r.assumedEffectivenessPct != null)
          .map((r) => `${site(r)}: ${r.assumedEffectivenessPct}%`),
      ),
    },
    {
      key: 'utilization-after',
      label: UTILIZATION_AFTER_LABEL,
      term: 'utilization',
      cells: engs.map((e) =>
        e.capacityEvidence
          .filter((r) => r.utilizationAfterPct != null)
          .map(
            (r) =>
              `${site(r)}: ${roundPct(r.utilizationAfterPct!)}%${r.utilizationLevel === 'over' ? ' (exceeds line capacity)' : ''}`,
          ),
      ),
    },
    {
      key: 'resin',
      label: 'Resin',
      cells: quote.items.map((item) => item.resinLabel ?? item.resin),
    },
    { key: 'pcr', label: 'PCR', cells: quote.items.map((item) => item.pcrLabel ?? null) },
    { key: 'colour', label: 'Colour', cells: quote.items.map((item) => item.colorLabel ?? null) },
    {
      key: 'colour-added',
      label: 'Colour added',
      // FB-48: "No" only when no colour is held. An item from before FB-48 that keeps its colour was never
      // asked (color_added is not inferred), so its colour shows and this cell is left empty.
      cells: quote.items.map((item) =>
        item.colorAdded === undefined
          ? null
          : item.colorAdded
            ? 'Yes'
            : item.colorLabel
              ? null
              : 'No',
      ),
    },
    // FB-46 (N1208-02): the engineer's letdown, per item; left out when blank (never 0).
    {
      key: 'colour-letdown',
      label: COLOR_LETDOWN_LABEL,
      cells: engs.map((e) =>
        e.review?.colorLetdownPct == null ? null : `${e.review.colorLetdownPct} %`,
      ),
    },
    {
      key: 'like-item',
      label: 'Like item (from the KAM)',
      cells: quote.items.map((item) => item.likeItemRef ?? null),
    },
    // FB-46 (N1208-06): the engineer's like-item note, per item.
    {
      key: 'like-item-reviewed',
      label: LIKE_ITEM_LABEL,
      cells: engs.map((e) => e.review?.likeItemNote ?? null),
    },
    {
      key: 'preform',
      label: 'Preform',
      cells: engs.map((e) => preformText(e.review, config)),
    },
  ];
  return rows.filter((row) => row.cells.some(present));
}

function CellValue({ cell }: { cell: Cell }): ReactNode {
  if (!present(cell)) {
    return (
      <>
        <span aria-hidden="true">{DASH}</span>
        <span className="sr-only">Not given</span>
      </>
    );
  }
  if (Array.isArray(cell)) {
    return (
      <ul className="grid gap-0.5">
        {cell.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    );
  }
  return cell;
}

/** The card itself (pure: the caller passes the public config). */
export function ItemEngineeringSummary({ quote, config }: { quote: QuoteDetail; config: Config }) {
  const rows = engineeringSummaryRows(quote, config);
  if (quote.items.length === 0 || rows.length === 0) return null;
  return (
    <Card collapsible data-testid="quoting-engineering-summary">
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold">Engineering summary</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {/* 768 px and wider: a real table, one column per item. */}
        <div className="hidden md:block">
          <table
            className="w-full table-fixed border-collapse text-sm"
            data-testid="engineering-summary-table"
          >
            <caption className="sr-only">Engineering summary, one column per item</caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="text-muted-foreground w-48 py-1 pr-3 text-left font-medium"
                >
                  <span className="sr-only">Fact</span>
                </th>
                {quote.items.map((item) => (
                  <th
                    key={item.id ?? item.itemNo}
                    scope="col"
                    className="py-1 pr-3 text-left font-semibold"
                  >
                    {item.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.key}
                  className="border-t align-top"
                  data-testid={`summary-row-${row.key}`}
                >
                  <th
                    scope="row"
                    className="text-muted-foreground py-1.5 pr-3 text-left font-normal"
                  >
                    {row.label}
                    {row.term && <FieldHelpButton label={row.label} term={row.term} />}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td key={quote.items[i]!.id ?? i} className="py-1.5 pr-3 break-words">
                      <CellValue cell={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Below 768 px: one block per item, stacked. */}
        <div className="grid gap-4 md:hidden" data-testid="engineering-summary-stacked">
          {quote.items.map((item, i) => (
            <section key={item.id ?? item.itemNo} aria-label={item.name} className="grid gap-1">
              <h3 className="text-sm font-semibold">{item.name}</h3>
              <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                {rows.map((row) => (
                  <div key={row.key} className="contents">
                    <dt className="text-muted-foreground">
                      {row.label}
                      {row.term && <FieldHelpButton label={row.label} term={row.term} />}
                    </dt>
                    <dd className="break-words">
                      <CellValue cell={row.cells[i]!} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p className="text-muted-foreground text-xs" data-testid="utilization-hint">
          {UTILIZATION_HINT}
        </p>
      </CardContent>
    </Card>
  );
}
