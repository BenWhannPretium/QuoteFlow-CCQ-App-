import type {
  CostingColumnItemView,
  CostingColumnsView,
  ModelSummaryFieldView,
  ModelSummaryView,
  PriceCheckView,
  PriceFigureView,
} from '@ccq/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangleIcon, RefreshCwIcon } from 'lucide-react';
import { useId } from 'react';

import { FieldHelpButton } from '@/components/FieldHelp';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { api } from '@/lib/api';
import { absoluteTime } from '@/lib/time';
import { toast } from '@/lib/toast';

import { problemErrors } from '../forms';

/**
 * FB-14 (F-031 summary half, D-013): the one-page summary read from an uploaded costing or payback
 * workbook, shown read-only in its Quoting step and at Final Review. The figures are the workbook's own
 * (cached values read at upload): QuoteFlow never recomputes or edits them. Errors, blanks and
 * negatives are shown as they are, with advisory warnings that never block anything.
 */

/** Under the quote's key, so anything that refreshes the quote (an upload, a removal) refreshes this. */
export const modelSummariesQueryKey = (quoteNumber: string) =>
  ['quote', quoteNumber, 'model-summaries'] as const;

export function useModelSummaries(quoteNumber: string, enabled = true) {
  return useQuery({
    queryKey: modelSummariesQueryKey(quoteNumber),
    queryFn: () => api.modelSummaries(quoteNumber),
    enabled,
  });
}

const usd = (v: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2,
  }).format(v);

/** A value as the workbook holds it, in the field's unit. Exported for tests. */
export function formatSummaryValue(f: ModelSummaryFieldView): string {
  switch (f.state) {
    case 'blank':
      return 'Blank in the workbook';
    case 'error':
      return f.text && f.text !== 'error' ? `Excel error (${f.text})` : 'Excel error';
    case 'not_calculated':
      return 'Not calculated';
    case 'not_found':
      return 'Not found in the workbook';
    case 'wrong_type':
      return `“${f.text ?? ''}” (text, not a ${f.type})`;
    case 'out_of_range':
      return `Out of range (${f.text ?? ''})`;
    case 'ok':
      break;
  }
  if (f.type === 'date') return f.date ?? '';
  if (f.type === 'text' || f.number === null) return f.text ?? '';
  const v = f.number;
  switch (f.unit) {
    case 'usd':
      return usd(v);
    case 'percent':
      return `${(v * 100).toFixed(1)}%`;
    case 'years':
      return `${v.toFixed(1)} years`;
    // FB-20: the offer letter's price fields, per piece or per 1,000 pieces.
    case 'usd_per_unit':
      return `${new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 5,
      }).format(v)} per piece`;
    case 'usd_per_1000':
      return `${new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(v)} per 1,000`;
    case 'units':
    case 'count':
      return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v);
    default:
      return String(v);
  }
}

const QUIET = new Set(['not_configured']);

export function ModelSummaryPanel({
  quoteNumber,
  kind,
  label,
}: {
  quoteNumber: string;
  kind: ModelSummaryView['kind'];
  /** "Costing model", "Payback model". */
  label: string;
}) {
  const q = useModelSummaries(quoteNumber);
  if (!q.data) return null;
  if (!q.data.visible) {
    return (
      <p className="text-muted-foreground text-xs" data-testid={`summary-hidden-${kind}`}>
        {q.data.hiddenText}
      </p>
    );
  }
  const s = q.data.summaries.find((x) => x.kind === kind);
  if (!s) return null;
  if (QUIET.has(s.status) || s.status === 'none') {
    return (
      <div className="grid gap-1.5" data-testid={`summary-${kind}`} data-status={s.status}>
        <p className="text-muted-foreground text-xs">{s.reasonText}</p>
        <ReadAgainButton quoteNumber={quoteNumber} summary={s} />
      </div>
    );
  }
  const columns = kind === 'cost_model' ? q.data.costingColumns : null;
  const by = s.uploadedByName ?? 'someone';
  return (
    <div
      className="bg-secondary/40 grid gap-2 rounded-md border p-2"
      data-testid={`summary-${kind}`}
      data-status={s.status}
    >
      <p className="text-sm font-medium">{label} summary</p>
      {s.status === 'unavailable' ? (
        <p
          className="bg-warning text-warning-foreground rounded-md px-2 py-1 text-xs"
          role="status"
        >
          Summary unavailable. {s.reasonText}
        </p>
      ) : s.fields.length === 0 ? null : (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 text-xs">
          {s.fields.map((f) => (
            <div
              key={`${f.key}#${f.itemNo ?? ''}`}
              className="contents"
              data-testid={`summary-field-${f.key}${f.itemNo ? `-${f.itemNo}` : ''}`}
              data-state={f.state}
            >
              <dt
                className={f.headline ? 'font-medium' : 'text-muted-foreground'}
                title={`${f.sheet}!${f.ref}`}
              >
                {f.label}
                {f.itemNo !== null && f.itemNo !== undefined ? ` (item ${f.itemNo})` : ''}
                {/* FB-63 (N1210-26): the contribution margin links to the glossary. */}
                {f.key === 'contribution_margin_pct' && (
                  <FieldHelpButton label={f.label} term="contribution_margin" />
                )}
              </dt>
              <dd
                className={
                  f.state === 'ok' ? 'text-right tabular-nums' : 'text-right font-semibold'
                }
              >
                {formatSummaryValue(f)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {columns && <CostingColumnsPanel quoteNumber={quoteNumber} columns={columns} />}
      {s.warnings.length > 0 && (
        <ul className="grid gap-1 text-xs" data-testid={`summary-warnings-${kind}`}>
          {s.warnings.map((w, i) => (
            <li key={`${w.code}-${w.fieldKey ?? i}`} className="flex items-start gap-1.5">
              <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>{w.message}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground text-xs" data-testid={`summary-provenance-${kind}`}>
        Read from v{s.version}, uploaded by {by} on {absoluteTime(s.uploadedAt)}
        {s.readNo && s.readNo > 1 && s.extractedAt
          ? ` (read again on ${absoluteTime(s.extractedAt)})`
          : ''}
        . Figures come from the workbook and cannot be edited here.
        {s.mapProvisional
          ? ' The cells read are provisional until the template owner confirms them.'
          : ''}
      </p>
      <ReadAgainButton quoteNumber={quoteNumber} summary={s} />
    </div>
  );
}

/**
 * FB-40 (N1204-01): "Read the workbook again" while a summary is not complete (a template switched on
 * after the upload, a map corrected), or when a map has gained figures since the read (the offer letter's
 * Molds cell). It reads the uploaded file again; nothing is uploaded. The server
 * decides who may (`canReadAgain`) and checks again.
 */
function ReadAgainButton({
  quoteNumber,
  summary,
}: {
  quoteNumber: string;
  summary: ModelSummaryView;
}) {
  const qc = useQueryClient();
  const reading = useMutation({
    mutationFn: () => api.readModelSummaryAgain(quoteNumber, summary.attachmentId),
    onSuccess: async (r) => {
      // The quote's key: the summaries, the offer letter and the next-step lines all refresh.
      await qc.invalidateQueries({ queryKey: ['quote', quoteNumber] });
      if (r.status === 'complete' || r.status === 'partial') {
        toast.success({
          title: 'The workbook was read again',
          description: 'The summary is updated.',
        });
      } else {
        toast.error({
          title: 'Read again, still no summary',
          description: r.reasonText ?? 'The workbook still does not match a template.',
        });
      }
    },
    onError: (err) =>
      toast.error({
        title: 'Not read again',
        description: problemErrors(err)[0]?.message ?? 'Please try again.',
      }),
  });
  // A complete summary is offered a new read only when a map has gained figures since (the server says).
  if (!summary.canReadAgain) return null;
  return (
    <div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => reading.mutate()}
        disabled={reading.isPending}
        data-testid={`summary-read-again-${summary.kind}`}
      >
        <RefreshCwIcon aria-hidden="true" />
        {reading.isPending ? 'Reading…' : 'Read the workbook again'}
      </Button>
    </div>
  );
}

/** The figure a variant shows for a key (the piece price, the cost, ...), formatted; '' when not read. */
const variantValue = (fields: readonly ModelSummaryFieldView[], key: string) => {
  const f = fields.find((x) => x.key === key);
  return f ? formatSummaryValue(f) : '';
};

const VARIANT_KEYS = ['offer_piece_price', 'unit_cost', 'contribution_margin_pct', 'annual_volume'];

/**
 * FB-40 (N1204-01): the costing workbook prices several variants side by side, one column each. The
 * table shows them; each item's select says which column prices it on the offer letter. One variant, or
 * a one-item quote, takes the first column with nothing to choose.
 */
export function CostingColumnsPanel({
  quoteNumber,
  columns,
}: {
  quoteNumber: string;
  columns: CostingColumnsView;
}) {
  const all = columns.variants.flatMap((v) => v.fields);
  const keys = VARIANT_KEYS.filter((k) => all.some((f) => f.key === k));
  const header = (k: string) => all.find((f) => f.key === k)?.label ?? k;
  return (
    <div className="grid gap-2" data-testid="costing-columns">
      {/* Scrolls sideways on a phone: focusable, so a keyboard can scroll it too. */}
      <div
        className="focus-visible:ring-ring overflow-x-auto rounded-sm focus-visible:ring-2 focus-visible:outline-none"
        tabIndex={0}
        role="region"
        aria-label="Costing columns"
      >
        <table className="w-full text-xs" data-testid="costing-variants">
          <caption className="text-muted-foreground pb-1 text-left">
            Costing columns in v{columns.version} of the workbook
          </caption>
          <thead>
            <tr className="text-muted-foreground text-left">
              <th scope="col" className="pr-2 font-medium">
                Column
              </th>
              <th scope="col" className="pr-2 font-medium">
                Variant
              </th>
              {keys.map((k) => (
                <th key={k} scope="col" className="pr-2 text-right font-medium">
                  {header(k)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.variants.map((v) => (
              <tr key={v.col} data-testid={`costing-variant-${v.col}`}>
                <td className="pr-2 font-medium">{v.col}</td>
                <td className="pr-2">{v.label}</td>
                {keys.map((k) => (
                  <td key={k} className="pr-2 text-right tabular-nums">
                    {variantValue(v.fields, k)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-2">
        {columns.items.map((item) => (
          <CostingColumnChoice
            key={item.itemNo}
            quoteNumber={quoteNumber}
            columns={columns}
            item={item}
            count={columns.items.length}
          />
        ))}
      </ul>
      {columns.warning && (
        <p
          className="bg-warning text-warning-foreground flex items-start gap-1.5 rounded-md px-2 py-1 text-xs"
          role="status"
          data-testid="costing-columns-warning"
        >
          <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {columns.warning}
        </p>
      )}
    </div>
  );
}

function CostingColumnChoice({
  quoteNumber,
  columns,
  item,
  count,
}: {
  quoteNumber: string;
  columns: CostingColumnsView;
  item: CostingColumnItemView;
  count: number;
}) {
  const id = useId();
  const qc = useQueryClient();
  const name = count > 1 ? `Item ${item.itemNo}` : 'the item';
  const choosing = useMutation({
    mutationFn: (col: string) =>
      api.chooseCostingColumn(quoteNumber, item.itemId!, {
        attachmentId: columns.attachmentId,
        variantCol: col,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['quote', quoteNumber] });
      toast.success({ title: `Costing column saved for ${name}` });
    },
    onError: (err) =>
      toast.error({
        title: 'Costing column not saved',
        description: problemErrors(err)[0]?.message ?? 'Please try again.',
      }),
  });
  const label = `Costing column for ${name}`;
  const variant = columns.variants.find((v) => v.col === item.col);
  return (
    <li
      className="grid gap-1 text-xs"
      data-testid={`costing-column-item-${item.itemNo}`}
      data-status={item.status}
    >
      {item.canChoose ? (
        <>
          <label htmlFor={id} className="font-medium">
            {label}
            {item.label ? ` (${item.label})` : ''}
          </label>
          <NativeSelect
            id={id}
            value={item.status === 'missing' ? '' : (item.col ?? '')}
            disabled={choosing.isPending}
            onChange={(e) => {
              if (e.target.value) choosing.mutate(e.target.value);
            }}
            data-testid={`costing-column-select-${item.itemNo}`}
            className="max-w-md"
          >
            {item.status === 'missing' && <option value="">Choose a column</option>}
            {columns.variants.map((v) => {
              const price = variantValue(v.fields, 'offer_piece_price');
              return (
                <option key={v.col} value={v.col}>
                  {v.col}: {v.label}
                  {price ? ` (${price})` : ''}
                </option>
              );
            })}
          </NativeSelect>
        </>
      ) : (
        <p>
          <span className="font-medium">{label}:</span>{' '}
          {variant ? (
            `${variant.col}: ${variant.label}`
          ) : (
            <span className="font-semibold">not chosen</span>
          )}
          {item.status === 'default' && columns.variants.length > 1
            ? ' (the first column, as the quote has one item)'
            : ''}
        </p>
      )}
      {item.staleCol && item.status === 'missing' && (
        <p className="text-muted-foreground">
          Column {item.staleCol} was chosen for {name}, but the new costing workbook has no column{' '}
          {item.staleCol}. Choose again.
        </p>
      )}
      {item.status === 'chosen' && item.chosenByName && item.chosenAt && (
        <p className="text-muted-foreground">
          Chosen by {item.chosenByName} on {absoluteTime(item.chosenAt)}
          {item.afterG3 ? ', after Pricing approval' : ''}.
        </p>
      )}
      {!item.canChoose && item.cannotChooseReason && item.status === 'missing' && (
        <p className="text-muted-foreground">{item.cannotChooseReason}</p>
      )}
    </li>
  );
}

/** FB-40: "The offer letter will need a costing column for Item 2." (advisory), or null. */
export function useCostingColumnWarning(quoteNumber: string, enabled = true): string | null {
  const q = useModelSummaries(quoteNumber, enabled);
  return enabled ? (q.data?.costingColumns?.warning ?? null) : null;
}

/** FB-40: the advisory line (never a blocker: the gate rules are unchanged). */
export function CostingColumnWarningNote({
  text,
  testId,
}: {
  text: string | null;
  testId: string;
}) {
  if (!text) return null;
  return (
    <p
      className="bg-warning text-warning-foreground flex items-start gap-1.5 rounded-md px-2 py-1 text-xs"
      role="status"
      data-testid={testId}
    >
      <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {text}
    </p>
  );
}

// ── FB-54 Part A (N1210-05): Pricing's floor and target beside the offer letter's price ──────────────────

/** `"82.5000"` per 1,000 → `$82.50 per 1,000` (two to four decimals, as the workbook gave them). */
export function formatPer1000(per1000: string): string {
  return `${new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(Number(per1000))} per 1,000`;
}

function figureText(f: PriceFigureView): string {
  if (f.state === 'ok' && f.per1000 !== null) return formatPer1000(f.per1000);
  if (f.state === 'invalid') return `Not usable (${f.why ?? 'not a price'})`;
  return 'Not in the workbook';
}

/**
 * FB-54 Part A: per item, Pricing's floor and recommended target (read from the costing workbook) and the
 * price the offer letter will print, read-only, with the advisory below-floor line. Shown only while
 * `final_review_price_check_enabled` is on and the workbook gave a floor (the server sends null otherwise),
 * and only to readers of the figures (render it only where the commercial fields are shown: Finance's
 * request is refused).
 */
export function PriceCheckBlock({ quoteNumber, testId }: { quoteNumber: string; testId: string }) {
  const q = useModelSummaries(quoteNumber);
  const headingId = useId();
  const c: PriceCheckView | null = q.data?.priceCheck ?? null;
  if (!c) return null;
  const several = c.items.length > 1;
  return (
    <section
      className="bg-card rounded-card grid gap-3 border p-4"
      aria-labelledby={headingId}
      data-testid={testId}
    >
      <div className="grid gap-1">
        <h3 id={headingId} className="text-sm font-medium">
          Floor and target price
        </h3>
        <p className="text-muted-foreground text-xs">
          Read from the costing workbook {c.fileName} (version {c.version}, uploaded{' '}
          {absoluteTime(c.uploadedAt)}). Prices per 1,000 pieces. To change them, Pricing updates
          the workbook.
        </p>
      </div>
      {c.warning && (
        <p
          className="bg-warning text-warning-foreground flex items-start gap-1.5 rounded-md px-2 py-1 text-xs"
          role="status"
          data-testid={`${testId}-warning`}
        >
          <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {c.warning}
        </p>
      )}
      <ul className="grid gap-2">
        {c.items.map((i) => (
          <li
            key={i.itemNo}
            className="bg-secondary/40 grid gap-1.5 rounded-md border p-2"
            data-testid={`${testId}-item-${i.itemNo}`}
            data-below-floor={i.belowFloor ? 'true' : 'false'}
          >
            {(several || i.col) && (
              <p className="text-xs font-medium">
                {several ? `Item ${i.itemNo}${i.label ? `: ${i.label}` : ''}` : 'The item'}
                {i.col
                  ? ` (costing column ${i.col}${i.colLabel && i.colLabel !== i.col ? `, ${i.colLabel}` : ''})`
                  : ''}
              </p>
            )}
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
              <div className="grid gap-0.5">
                <dt className="text-muted-foreground text-xs">Floor</dt>
                <dd data-testid={`${testId}-floor-${i.itemNo}`}>{figureText(i.floorPrice)}</dd>
              </div>
              <div className="grid gap-0.5">
                <dt className="text-muted-foreground text-xs">Target</dt>
                <dd data-testid={`${testId}-target-${i.itemNo}`}>
                  {figureText(i.recommendedTargetPrice)}
                </dd>
              </div>
              <div className="grid gap-0.5">
                <dt className="text-muted-foreground text-xs">Price the offer letter will use</dt>
                <dd data-testid={`${testId}-offer-${i.itemNo}`}>
                  {i.offerPricePer1000 !== null
                    ? formatPer1000(i.offerPricePer1000)
                    : i.columnMissing
                      ? 'No costing column chosen yet'
                      : 'Not in the workbook'}
                  {i.belowFloor && (
                    <span className="mt-0.5 flex items-center gap-1 text-xs font-medium">
                      <AlertTriangleIcon aria-hidden className="size-3.5 shrink-0" />
                      Below the floor
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
