import { z } from 'zod';

/**
 * FB-61 (N1210-09, N1210-24): `GET /api/v1/capacity/load`, the capacity rows on open quotes grouped by
 * site and then by the line typed on the row ("Capacity by line" on the Engineering queue page).
 * Read-only; `engQueue.read`. Groups are paged; a group's rows come whole.
 */
export const CapacityLoadQuery = z.object({
  /** A plant / site code. */
  site: z.string().trim().min(1).max(40).optional(),
  /** Text in the line name (ignoring capitals and extra spaces). */
  line: z.string().trim().min(1).max(120).optional(),
  /** `true` = only the quotes whose capacity the caller signs off (assigned production scheduler). */
  mine: z.enum(['true']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type CapacityLoadQuery = z.input<typeof CapacityLoadQuery>;
export type CapacityLoadFilters = z.output<typeof CapacityLoadQuery>;

export const CapacityLoadRow = z.object({
  quoteNumber: z.string(),
  customerName: z.string().nullable(),
  itemNo: z.number().int(),
  itemLabel: z.string().nullable(),
  stageKey: z.string(),
  stageLabel: z.string(),
  onHold: z.boolean(),
  kamName: z.string().nullable(),
  /** The line exactly as typed on this row. */
  lineAsset: z.string().nullable(),
  machineType: z.string().nullable(),
  utilizationBeforePct: z.number().nullable(),
  /** Server-calculated when the row was saved; shown as stored. */
  utilizationAfterPct: z.number().nullable(),
  allocatedAnnualVolume: z.number().int().nullable(),
  /** The quote's capacity sign-off: approved | blocked | pending. */
  signoff: z.enum(['approved', 'blocked', 'pending']),
});
export type CapacityLoadRow = z.infer<typeof CapacityLoadRow>;

export const CapacityLoadGroup = z.object({
  site: z.string(),
  siteLabel: z.string(),
  /** Normalised line key; null = "No line entered". */
  lineKey: z.string().nullable(),
  lineLabel: z.string(),
  quoteCount: z.number().int(),
  totalAllocatedVolume: z.number().int(),
  rows: z.array(CapacityLoadRow),
});
export type CapacityLoadGroup = z.infer<typeof CapacityLoadGroup>;

export const CapacityLoadResponse = z.object({
  /** "Lines are matched by the name typed …": shown above the table. */
  caveat: z.string(),
  groups: z.array(CapacityLoadGroup),
  /** Groups in all pages. */
  totalGroups: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** The sites with rows, for the filter. */
  sites: z.array(z.object({ code: z.string(), label: z.string() })),
});
export type CapacityLoadResponse = z.infer<typeof CapacityLoadResponse>;
