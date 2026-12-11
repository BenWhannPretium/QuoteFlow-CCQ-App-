import type {
  CapacityLoadFilters,
  CapacityLoadGroup,
  CapacityLoadResponse,
  CapacityLoadRow,
} from '@ccq/contracts';
import type { Tx } from '@ccq/db';
import {
  listCapacityLoadRows,
  listValueList,
  loadWorkflowConfigInput,
  type CapacityLoadDbRow,
} from '@ccq/db/repos';
import {
  CAPACITY_LOAD_CAVEAT,
  groupCapacityLoad,
  parseWorkflowConfig,
  type Actor,
} from '@ccq/domain';

import { csvCell } from './auditAdmin';
import { recordAudit, type AuditMeta } from '../plugins/audit';

/**
 * FB-61 (N1210-09, N1210-24): "Capacity by line". Read-only: the capacity rows on open quotes, grouped
 * by site and the line typed on the row (`groupCapacityLoad`), with each group's quote count and total
 * allocated annual volume. The route's floor is the Engineering queue's (`engQueue.read`); RLS scopes the
 * rows (an owner-scoped reader sees only their quotes). The figures are stored values: the utilization
 * after is the server's calculation when the row was saved, never recomputed here. Finance holds no
 * `engQueue.read` and gets nothing.
 */
export type CapacityLoadWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

interface Loaded {
  groups: CapacityLoadGroup[];
  sites: { code: string; label: string }[];
}

const signoffOf = (s: string | null): CapacityLoadRow['signoff'] =>
  s === 'approved' || s === 'blocked' ? s : 'pending';

async function load(tx: Tx, actor: Actor, filters: CapacityLoadFilters): Promise<Loaded> {
  const [rows, plants, machines, workflow] = await Promise.all([
    listCapacityLoadRows(tx, {
      site: filters.site,
      line: filters.line,
      schedulerId: filters.mine === 'true' ? actor.userId : undefined,
    }),
    listValueList(tx, 'plant', { activeOnly: false }),
    listValueList(tx, 'machine_type', { activeOnly: false }),
    loadWorkflowConfigInput(tx).then(parseWorkflowConfig),
  ]);
  const plantLabel = new Map(plants.map((p) => [p.code, p.label]));
  const machineLabel = new Map(machines.map((m) => [m.code, m.label]));
  const stageLabel = new Map(workflow.stages.map((s) => [s.key, s.label]));
  const toRow = (r: CapacityLoadDbRow): CapacityLoadRow => ({
    quoteNumber: r.quoteNumber,
    customerName: r.customerName,
    itemNo: r.itemNo,
    itemLabel: r.itemLabel,
    stageKey: r.stageKey,
    stageLabel: stageLabel.get(r.stageKey) ?? r.stageKey,
    onHold: r.quoteStatus === 'on_hold',
    kamName: r.kamName,
    lineAsset: r.lineAsset,
    machineType: r.machineType ? (machineLabel.get(r.machineType) ?? r.machineType) : null,
    utilizationBeforePct: r.utilizationBeforePct,
    utilizationAfterPct: r.utilizationAfterPct,
    allocatedAnnualVolume: r.allocatedAnnualVolume,
    signoff: signoffOf(r.capacitySignoffStatus),
  });
  const groups = groupCapacityLoad(
    rows.map((r) => ({
      site: r.site,
      lineAsset: r.lineAsset,
      allocatedAnnualVolume: r.allocatedAnnualVolume,
      row: toRow(r),
    })),
    (row) => row.quoteNumber,
  ).map((g) => ({ ...g, siteLabel: plantLabel.get(g.site) ?? g.site }));
  const siteCodes = [...new Set(rows.map((r) => r.site))].sort();
  return {
    groups,
    sites: siteCodes.map((code) => ({ code, label: plantLabel.get(code) ?? code })),
  };
}

export async function capacityLoad(
  withTx: CapacityLoadWithTx,
  actor: Actor,
  filters: CapacityLoadFilters,
): Promise<CapacityLoadResponse> {
  const { groups, sites } = await withTx((tx) => load(tx, actor, filters));
  const start = (filters.page - 1) * filters.pageSize;
  return {
    caveat: CAPACITY_LOAD_CAVEAT,
    groups: groups.slice(start, start + filters.pageSize),
    totalGroups: groups.length,
    page: filters.page,
    pageSize: filters.pageSize,
    sites,
  };
}

const CSV_HEADER = [
  'site',
  'line',
  'line_as_typed',
  'quote_number',
  'customer',
  'item',
  'stage',
  'on_hold',
  'kam',
  'machine_type',
  'utilization_before_pct',
  'utilization_after_pct',
  'allocated_annual_volume',
  'capacity_signoff',
  'group_quotes',
  'group_total_allocated_volume',
];

/** Every group (no paging), one line per capacity row. Audited as an `export` (rule 3). */
export async function capacityLoadCsv(
  withTx: CapacityLoadWithTx,
  actor: Actor,
  filters: CapacityLoadFilters,
  meta: AuditMeta,
  now: Date,
): Promise<{ fileName: string; lines: string[]; rows: number }> {
  return withTx(async (tx) => {
    const { groups } = await load(tx, actor, filters);
    const lines = [CSV_HEADER.map(csvCell).join(',')];
    for (const g of groups) {
      for (const r of g.rows) {
        lines.push(
          [
            g.siteLabel,
            g.lineLabel,
            r.lineAsset,
            r.quoteNumber,
            r.customerName,
            r.itemLabel ? `Item ${r.itemNo}: ${r.itemLabel}` : `Item ${r.itemNo}`,
            r.stageLabel,
            r.onHold ? 'yes' : 'no',
            r.kamName,
            r.machineType,
            r.utilizationBeforePct,
            r.utilizationAfterPct,
            r.allocatedAnnualVolume,
            r.signoff,
            g.quoteCount,
            g.totalAllocatedVolume,
          ]
            .map(csvCell)
            .join(','),
        );
      }
    }
    const rows = lines.length - 1;
    await recordAudit(tx, actor, meta, {
      at: now,
      action: 'export',
      entity: 'capacity_evidence',
      entityId: null,
      after: {
        format: 'csv',
        view: 'capacity_load',
        rows,
        groups: groups.length,
        filters: {
          site: filters.site ?? null,
          line: filters.line ?? null,
          mine: filters.mine === 'true',
        },
      },
    });
    const day = now.toISOString().slice(0, 10);
    return { fileName: `capacity-by-line-${day}.csv`, lines, rows };
  });
}
