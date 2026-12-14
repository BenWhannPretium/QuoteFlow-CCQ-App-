import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { excludedSet } from './_util';
import { pricingHistoryRecord } from '../schema/index';

/**
 * B-15 (revised): the imported legacy pricing-app history. Reads run under the caller's RLS context
 * (commercial roles only); writes are the Admin import. Rows are never deleted.
 */

export type PricingHistoryRecordRow = typeof pricingHistoryRecord.$inferSelect;
export type NewPricingHistoryRecord = typeof pricingHistoryRecord.$inferInsert;
export type PricingHistoryKindKey = 'erf' | 'bpr' | 'spr';

const t = pricingHistoryRecord;

const WRITTEN = [
  'requestNumber',
  'requestNumberKey',
  'fiscalYear',
  'status',
  'displayStatus',
  'isOpen',
  'customer',
  'customerKey',
  'productDescription',
  'itemNumber',
  'salesPerson',
  'market',
  'process',
  'resin',
  'plantCode',
  'plantName',
  'submittedOn',
  'estRevenueUsd',
  'estVolume',
  'comments',
  'fields',
  'importRunId',
] as const;

/** `xmax = 0` is true for a row the statement inserted, false for one it updated. */
const wasInserted = sql<boolean>`(xmax = 0)`;

/**
 * Insert or refresh rows by (kind, request id). A row whose export values and derived columns are
 * unchanged is left alone, so re-importing the same file writes nothing.
 */
export async function upsertPricingHistory(
  db: DbOrTx,
  rows: NewPricingHistoryRecord[],
): Promise<{ inserted: number; updated: number; unchanged: number }> {
  if (rows.length === 0) return { inserted: 0, updated: 0, unchanged: 0 };
  const written = await db
    .insert(t)
    .values(rows)
    .onConflictDoUpdate({
      target: [t.kind, t.requestId],
      set: { ...excludedSet(t, WRITTEN), updatedAt: new Date() },
      setWhere: sql`${t.fields} is distinct from excluded.fields
        or ${t.status} is distinct from excluded.status
        or ${t.customerKey} is distinct from excluded.customer_key
        or ${t.submittedOn} is distinct from excluded.submitted_on
        or ${t.estRevenueUsd} is distinct from excluded.est_revenue_usd
        or ${t.estVolume} is distinct from excluded.est_volume`,
    })
    .returning({ inserted: wasInserted });
  const inserted = written.filter((r) => r.inserted).length;
  return { inserted, updated: written.length - inserted, unchanged: rows.length - written.length };
}

/** Which of these request ids are already stored for `kind` (the import check's new / existing). */
export async function existingPricingHistoryIds(
  db: DbOrTx,
  kind: PricingHistoryKindKey,
  requestIds: number[],
): Promise<Set<number>> {
  if (requestIds.length === 0) return new Set();
  const rows = await db
    .select({ id: t.requestId })
    .from(t)
    .where(and(eq(t.kind, kind), inArray(t.requestId, requestIds)));
  return new Set(rows.map((r) => r.id));
}

/** Rows with this request number key, newest first (numbers repeat in the export). */
export const getPricingHistoryByNumber = (
  db: DbOrTx,
  kind: PricingHistoryKindKey,
  requestNumberKey: string,
) =>
  db
    .select()
    .from(t)
    .where(and(eq(t.kind, kind), eq(t.requestNumberKey, requestNumberKey)))
    .orderBy(desc(t.submittedOn), desc(t.requestId));

/** Rows for any of these number keys (the quote context resolves several at once). */
export const listPricingHistoryByNumbers = (
  db: DbOrTx,
  kind: PricingHistoryKindKey,
  requestNumberKeys: string[],
) =>
  requestNumberKeys.length === 0
    ? Promise.resolve([] as PricingHistoryRecordRow[])
    : db
        .select()
        .from(t)
        .where(and(eq(t.kind, kind), inArray(t.requestNumberKey, requestNumberKeys)))
        .orderBy(desc(t.submittedOn), desc(t.requestId));

/** A customer's records of `kind`, newest first, without the given number keys. */
export const listPricingHistoryForCustomer = (
  db: DbOrTx,
  kind: PricingHistoryKindKey,
  customerKey: string,
  limit: number,
  excludeNumberKeys: string[] = [],
) =>
  db
    .select()
    .from(t)
    .where(
      and(
        eq(t.kind, kind),
        eq(t.customerKey, customerKey),
        excludeNumberKeys.length ? notInArray(t.requestNumberKey, excludeNumberKeys) : undefined,
      ),
    )
    .orderBy(sql`${t.submittedOn} desc nulls last`, desc(t.requestId))
    .limit(limit);

const like = (text: string) => `%${text.trim().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

export interface PricingHistorySearch {
  kind: PricingHistoryKindKey;
  /** Customer contains this. */
  customer?: string | undefined;
  /** Request number, product description, item number or customer contains this. */
  q?: string | undefined;
  fiscalYearFrom?: number | undefined;
  fiscalYearTo?: number | undefined;
  limit: number;
}

/** The Pricing history search: every filter given must match; newest first. */
export function searchPricingHistory(db: DbOrTx, p: PricingHistorySearch) {
  const where: (SQL | undefined)[] = [eq(t.kind, p.kind)];
  if (p.customer?.trim()) where.push(ilike(t.customer, like(p.customer)));
  if (p.q?.trim()) {
    const q = like(p.q);
    where.push(
      or(
        ilike(t.requestNumber, q),
        ilike(t.productDescription, q),
        ilike(t.itemNumber, q),
        ilike(t.customer, q),
      ),
    );
  }
  if (p.fiscalYearFrom !== undefined) where.push(gte(t.fiscalYear, p.fiscalYearFrom));
  if (p.fiscalYearTo !== undefined) where.push(lte(t.fiscalYear, p.fiscalYearTo));
  return db
    .select()
    .from(t)
    .where(and(...where))
    .orderBy(sql`${t.submittedOn} desc nulls last`, desc(t.requestId))
    .limit(p.limit);
}

/** How many records of each kind are stored (what the caller may see under RLS). */
export async function countPricingHistory(
  db: DbOrTx,
): Promise<Record<PricingHistoryKindKey, number>> {
  const rows = await db
    .select({ kind: t.kind, n: sql<number>`count(*)::int` })
    .from(t)
    .groupBy(t.kind);
  const out = { erf: 0, bpr: 0, spr: 0 };
  for (const r of rows) out[r.kind as PricingHistoryKindKey] = r.n;
  return out;
}

// ── FB-60 (N1210-23): the like-item finder ───────────────────────────────────────────────────────────

const escapeLike = (text: string) => text.trim().replace(/[\\%_]/g, (ch) => `\\${ch}`);

/**
 * What the like-item finder reads of a history row: the item, never the customer or a figure. `fields`
 * (the export row) only when the caller maps export columns to sizes (`like_item_pricing_history_keys`).
 */
export interface PricingHistoryItemRow {
  id: string;
  kind: string;
  requestNumber: string;
  itemNumber: string | null;
  productDescription: string | null;
  resin: string | null;
  plantCode: string | null;
  plantName: string | null;
  submittedOn: string | null;
  fields: unknown;
}

/** The export columns a finder read returns (only the mapped keys: never the whole row, so no customer). */
const mappedFields = (keys: readonly string[]): SQL =>
  keys.length === 0
    ? sql`null::jsonb`
    : sql`jsonb_build_object(${sql.join(
        keys.map((k) => sql`${k}::text, ${t.fields} -> ${k}::text`),
        sql`, `,
      )})`;

/** One row per item: the item number, else the description, else the row (an ERF has no item number). */
const itemKey = sql`coalesce('i:' || upper(nullif(btrim(${t.itemNumber}), '')), 'd:' || upper(nullif(btrim(${t.productDescription}), '')), ${t.id}::text)`;

type ItemRowSql = {
  id: string;
  kind: string;
  request_number: string;
  item_number: string | null;
  product_description: string | null;
  resin: string | null;
  plant_code: string | null;
  plant_name: string | null;
  submitted_on: string | null;
  fields: unknown;
};

const itemColumnsSql = (keys: readonly string[]) => sql`
  ${t.id}::text as id, ${t.kind} as kind, ${t.requestNumber} as request_number,
  ${t.itemNumber} as item_number, ${t.productDescription} as product_description, ${t.resin} as resin,
  ${t.plantCode} as plant_code, ${t.plantName} as plant_name, ${t.submittedOn}::text as submitted_on,
  ${mappedFields(keys)} as fields`;

const toItemRow = (r: ItemRowSql): PricingHistoryItemRow => ({
  id: r.id,
  kind: r.kind,
  requestNumber: r.request_number,
  itemNumber: r.item_number,
  productDescription: r.product_description,
  resin: r.resin,
  plantCode: r.plant_code,
  plantName: r.plant_name,
  submittedOn: r.submitted_on,
  fields: r.fields,
});

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The finder's name search (FB-60): rows where every typed word is in the item number, the product
 * description or a mapped mold-number column (`ILIKE`, no extension). One row per item (the newest), so
 * repeats of one item never crowd others out, ranked in SQL as `rankLikeItemSearch` ranks them: a field
 * starting with the whole typed text, then every word starting a word, then the rest; an exact item number
 * first; then the newest. `fieldKeys`: the export columns the caller reads sizes from (returned, nothing
 * else of `fields`).
 */
export async function searchPricingHistoryItems(
  db: DbOrTx,
  p: {
    terms: string[];
    whole: string;
    limit: number;
    moldKeys: readonly string[];
    fieldKeys: readonly string[];
  },
): Promise<PricingHistoryItemRow[]> {
  if (p.terms.length === 0) return [];
  const texts = [
    sql`${t.itemNumber}`,
    sql`${t.productDescription}`,
    ...p.moldKeys.map((k) => sql`(${t.fields} ->> ${k}::text)`),
  ];
  const anyField = (test: (f: SQL) => SQL) => sql`(${sql.join(texts.map(test), sql` or `)})`;
  const every = (parts: SQL[]) => sql`(${sql.join(parts, sql` and `)})`;
  const matchesAll = every(p.terms.map((term) => anyField((f) => sql`${f} ilike ${like(term)}`)));
  const prefix = `${escapeLike(p.whole)}%`;
  const startsWords = every(
    p.terms.map((term) => {
      const re = `(^|[^[:alnum:]])${escapeRegex(term.trim())}`;
      return anyField((f) => sql`${f} ~* ${re}`);
    }),
  );
  const tier = sql`case when ${anyField((f) => sql`${f} ilike ${prefix}`)} then 0 when ${startsWords} then 1 else 2 end`;
  const exact = sql`(upper(btrim(coalesce(${t.itemNumber}, ''))) = upper(btrim(${p.whole})))`;
  const rows = await db.execute<ItemRowSql & { k: string; tier: number; exact: boolean }>(sql`
    select * from (
      select distinct on (${itemKey}) ${itemKey} as k, ${tier} as tier, ${exact} as exact,
        ${itemColumnsSql(p.fieldKeys)}, ${t.requestId} as request_id
      from ${t}
      where ${matchesAll}
      order by ${itemKey}, ${t.submittedOn} desc nulls last, ${t.requestId} desc
    ) d
    order by d.tier, d.exact desc, d.submitted_on desc nulls last, d.request_id desc, d.k
    limit ${p.limit}`);
  return [...rows].map(toItemRow);
}

/**
 * The finder's suggestion candidates (FB-60): rows whose resin contains this text (`ILIKE`), one per item
 * (the newest), newest first. The caller checks the resin as a whole word and compares the sizes
 * (`suggestLikeItems`). Sizes live in free export columns, so they cannot be compared in SQL: the read is
 * bounded by `limit` distinct items (the caller's, large) and returns only the mapped `fieldKeys`.
 */
export async function listPricingHistoryForResin(
  db: DbOrTx,
  p: { resin: string; limit: number; fieldKeys: readonly string[] },
): Promise<PricingHistoryItemRow[]> {
  if (!p.resin.trim()) return [];
  const rows = await db.execute<ItemRowSql>(sql`
    select * from (
      select distinct on (${itemKey}) ${itemColumnsSql(p.fieldKeys)}, ${t.requestId} as request_id
      from ${t}
      where ${t.resin} ilike ${like(p.resin)}
      order by ${itemKey}, ${t.submittedOn} desc nulls last, ${t.requestId} desc
    ) d
    order by d.submitted_on desc nulls last, d.request_id desc
    limit ${p.limit}`);
  return [...rows].map(toItemRow);
}
