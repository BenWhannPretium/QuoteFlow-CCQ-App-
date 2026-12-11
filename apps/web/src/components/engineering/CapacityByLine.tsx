import type { CapacityLoadGroup, CapacityLoadRow } from '@ccq/contracts';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DownloadIcon, FactoryIcon, InfoIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { EmptyState, ErrorState, SkeletonRows } from '@/components';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { api, downloadBlob, isApiError, type CapacityLoadParams } from '@/lib/api';
import { toast } from '@/lib/toast';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '@/lib/use-debounced-value';

/**
 * FB-61 (N1210-09, N1210-24): "Capacity by line". Every capacity row on an open quote, grouped by site
 * and the line typed on the row, with each group's quotes and total allocated volume. Read-only; each
 * row opens the quote's Capacity tab; the export is audited. The grouping is by the name typed, which
 * the caveat says. On narrow screens each row stacks (no sideways scroll).
 */
const PAGE_SIZE = 10;
const fmtInt = (n: number | null) => (n === null ? '—' : n.toLocaleString('en-US'));
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 10) / 10}%`);
const SIGNOFF_WORDS: Record<CapacityLoadRow['signoff'], string> = {
  approved: 'Signed off',
  blocked: 'Blocked',
  pending: 'Not signed off yet',
};

/**
 * FB-61: closed by default, so the queue page loads and reads as before (its quote links stay the only
 * ones on the page) and the table is fetched only when someone opens it.
 */
export function CapacityByLine({ scheduler }: { scheduler: boolean }) {
  const [open, setOpen] = useState(false);
  if (open) return <CapacityByLineOpen scheduler={scheduler} onHide={() => setOpen(false)} />;
  return (
    <section
      className="flex flex-wrap items-center justify-between gap-3"
      aria-labelledby="capacity-by-line-heading"
      data-testid="capacity-by-line-closed"
    >
      <div className="grid gap-1">
        <h2 id="capacity-by-line-heading" className="text-base font-semibold">
          Capacity by line
        </h2>
        <p className="text-muted-foreground text-xs">
          Open quotes grouped by plant and line, with the volume on each line.
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={false}
        onClick={() => setOpen(true)}
        data-testid="capacity-by-line-show"
      >
        Show capacity by line
      </Button>
    </section>
  );
}

function CapacityByLineOpen({ scheduler, onHide }: { scheduler: boolean; onHide: () => void }) {
  const ids = { site: useId(), line: useId(), mine: useId() };
  const [site, setSite] = useState('');
  const [lineText, setLineText] = useState('');
  const line = useDebouncedValue(lineText.trim(), SEARCH_DEBOUNCE_MS);
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(1);
  const params: CapacityLoadParams = {
    ...(site ? { site } : {}),
    ...(line ? { line } : {}),
    ...(mine ? { mine: 'true' as const } : {}),
  };
  const load = useQuery({
    queryKey: ['capacity-load', params, page],
    queryFn: () => api.capacityLoad({ ...params, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const exportCsv = useMutation({
    mutationFn: () => api.capacityLoadCsv(params),
    onSuccess: (blob) => {
      downloadBlob(blob, `capacity-by-line-${new Date().toISOString().slice(0, 10)}.csv`);
      toast.success({
        title: 'Export ready',
        description: 'The download is recorded in the audit log.',
      });
    },
    onError: (e) =>
      toast.error({
        title: 'Export failed',
        description: isApiError(e) ? (e.problem.detail ?? e.problem.title) : 'Try again.',
      }),
  });
  const data = load.data;
  const pages = data ? Math.max(1, Math.ceil(data.totalGroups / data.pageSize)) : 1;

  return (
    <section
      className="grid gap-3"
      aria-labelledby="capacity-by-line-heading"
      data-testid="capacity-by-line"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="capacity-by-line-heading" className="text-base font-semibold">
          Capacity by line{' '}
          {data && <span className="text-muted-foreground font-normal">({data.totalGroups})</span>}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => exportCsv.mutate()}
            disabled={exportCsv.isPending || !data || data.totalGroups === 0}
            data-testid="capacity-by-line-export"
          >
            <DownloadIcon aria-hidden="true" />
            Export CSV
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded
            onClick={onHide}
            data-testid="capacity-by-line-hide"
          >
            Hide
          </Button>
        </div>
      </div>
      <p
        className="text-muted-foreground flex items-start gap-1.5 text-xs"
        data-testid="capacity-by-line-caveat"
      >
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          {data?.caveat ??
            'Lines are matched by the name typed on the capacity row: two spellings are two lines.'}{' '}
          Open quotes only. The figures are as saved on each quote.
        </span>
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor={ids.site} className="grid gap-1 text-xs">
          Site
          <NativeSelect
            id={ids.site}
            value={site}
            onChange={(e) => {
              setSite(e.target.value);
              setPage(1);
            }}
            data-testid="capacity-by-line-site"
          >
            <option value="">All sites</option>
            {data?.sites.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label htmlFor={ids.line} className="grid gap-1 text-xs">
          Line contains
          <Input
            id={ids.line}
            value={lineText}
            onChange={(e) => {
              setLineText(e.target.value);
              setPage(1);
            }}
            placeholder="e.g. Line 4"
            className="w-44"
            data-testid="capacity-by-line-search"
          />
        </label>
        {scheduler && (
          <label htmlFor={ids.mine} className="flex items-center gap-2 pb-2 text-xs">
            <input
              id={ids.mine}
              type="checkbox"
              checked={mine}
              onChange={(e) => {
                setMine(e.target.checked);
                setPage(1);
              }}
              data-testid="capacity-by-line-mine"
            />
            My sign-offs only
          </label>
        )}
      </div>
      {load.isPending && <SkeletonRows rows={3} />}
      {load.error && <ErrorState error={load.error} onRetry={() => void load.refetch()} />}
      {data && data.groups.length === 0 && (
        <EmptyState
          icon={FactoryIcon}
          title="No capacity rows"
          description="No open quote has a capacity row that matches."
        />
      )}
      {data && data.groups.length > 0 && (
        <ul className="grid gap-3">
          {data.groups.map((g) => (
            <GroupCard key={`${g.site}:${g.lineKey ?? ''}`} group={g} />
          ))}
        </ul>
      )}
      {data && pages > 1 && (
        <nav className="flex items-center gap-2 text-xs" aria-label="Capacity by line pages">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span>
            Page {data.page} of {pages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

function GroupCard({ group: g }: { group: CapacityLoadGroup }) {
  const headingId = useId();
  return (
    <li
      className="rounded-md border"
      aria-labelledby={headingId}
      data-testid="capacity-line-group"
      data-site={g.site}
      data-line={g.lineKey ?? ''}
    >
      <div className="bg-muted/50 flex flex-wrap items-baseline justify-between gap-2 border-b px-3 py-2">
        <h3 id={headingId} className="text-sm font-semibold">
          {g.siteLabel} · {g.lineLabel}
        </h3>
        <span className="text-muted-foreground text-xs" data-testid="capacity-line-totals">
          {g.quoteCount} {g.quoteCount === 1 ? 'quote' : 'quotes'} · total allocated{' '}
          {fmtInt(g.totalAllocatedVolume)} units / yr
        </span>
      </div>
      <ul className="divide-y">
        {g.rows.map((r, i) => (
          <li
            key={`${r.quoteNumber}:${r.itemNo}:${i}`}
            className="grid gap-1 px-3 py-2 text-sm md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-baseline md:gap-3"
            data-testid={`capacity-line-row-${r.quoteNumber}`}
          >
            <span className="min-w-0">
              <Link
                to="/quotes/$quoteNumber"
                params={{ quoteNumber: r.quoteNumber }}
                search={{ tab: 'capacity' }}
                hash="capacity-evidence"
                className="text-emphasis font-semibold underline-offset-4 hover:underline"
              >
                {r.quoteNumber}
              </Link>{' '}
              <span className="text-muted-foreground text-xs">
                {r.customerName ?? ''}
                {r.itemLabel ? ` · Item ${r.itemNo}: ${r.itemLabel}` : ` · Item ${r.itemNo}`}
              </span>
              <span className="text-muted-foreground block text-xs">
                {r.stageLabel}
                {r.onHold ? ' (on hold)' : ''}
                {r.kamName ? ` · KAM ${r.kamName}` : ''}
                {r.machineType ? ` · ${r.machineType}` : ''}
                {r.lineAsset && r.lineAsset.trim() !== g.lineLabel
                  ? ` · typed "${r.lineAsset}"`
                  : ''}
              </span>
            </span>
            <span className="text-xs">
              <span className="text-muted-foreground md:hidden">Utilization: </span>
              {pct(r.utilizationBeforePct)} to {pct(r.utilizationAfterPct)}
            </span>
            <span className="text-xs">
              <span className="text-muted-foreground md:hidden">Allocated: </span>
              {fmtInt(r.allocatedAnnualVolume)} / yr
            </span>
            <span className="text-xs">{SIGNOFF_WORDS[r.signoff]}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}
