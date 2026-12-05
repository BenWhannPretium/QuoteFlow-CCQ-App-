import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { modelSummary, modelSummaryField, quoteItemCostingVariant } from '../schema/index';

/**
 * FB-14 (D-013): the summary read from a Quoting model version at upload. Insert-only (the app role
 * holds no UPDATE or DELETE on either table): what the workbook said when it was uploaded stays.
 * FB-40: "Read the workbook again" inserts the next `read_no` for the same version; every reader takes
 * the highest (`listModelSummaries`), and the earlier reads are kept.
 */

export type ModelSummaryRow = typeof modelSummary.$inferSelect;
export type ModelSummaryFieldRow = typeof modelSummaryField.$inferSelect;

export async function insertModelSummary(
  db: DbOrTx,
  summary: Omit<typeof modelSummary.$inferInsert, 'fieldCount'>,
  fields: Omit<typeof modelSummaryField.$inferInsert, 'summaryId' | 'quoteId' | 'sort'>[],
): Promise<ModelSummaryRow> {
  const [row] = await db
    .insert(modelSummary)
    .values({ ...summary, fieldCount: fields.length })
    .returning();
  if (fields.length) {
    await db.insert(modelSummaryField).values(
      fields.map((f, i) => ({
        ...f,
        summaryId: row!.id,
        quoteId: summary.quoteId,
        sort: (i + 1) * 10,
        createdBy: summary.createdBy ?? null,
      })),
    );
  }
  return row!;
}

/**
 * The summary of each of these attachment versions, with its fields in map order. FB-40: the newest read
 * of each version (the highest `read_no`): the one place every reader (the Quoting card, Final Review,
 * the offer letter) gets a version's summary from.
 */
export async function listModelSummaries(
  db: DbOrTx,
  attachmentIds: readonly string[],
): Promise<(ModelSummaryRow & { fields: ModelSummaryFieldRow[] })[]> {
  if (attachmentIds.length === 0) return [];
  const all = await db
    .select()
    .from(modelSummary)
    .where(inArray(modelSummary.attachmentId, [...attachmentIds]))
    .orderBy(asc(modelSummary.attachmentId), desc(modelSummary.readNo));
  const newest = new Map<string, ModelSummaryRow>();
  for (const r of all) if (!newest.has(r.attachmentId)) newest.set(r.attachmentId, r);
  const rows = [...newest.values()];
  if (rows.length === 0) return [];
  const fields = await db
    .select()
    .from(modelSummaryField)
    .where(
      inArray(
        modelSummaryField.summaryId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(modelSummaryField.summaryId), asc(modelSummaryField.sort));
  return rows.map((r) => ({ ...r, fields: fields.filter((f) => f.summaryId === r.id) }));
}

export const getModelSummaryByAttachment = async (db: DbOrTx, attachmentId: string) =>
  (await listModelSummaries(db, [attachmentId]))[0] ?? null;

/** FB-40: the `read_no` the next read of this version takes (1 when it has none). */
export async function nextModelSummaryReadNo(db: DbOrTx, attachmentId: string): Promise<number> {
  const [row] = await db
    .select({ n: max(modelSummary.readNo) })
    .from(modelSummary)
    .where(eq(modelSummary.attachmentId, attachmentId));
  return (row?.n ?? 0) + 1;
}

// ── FB-40: each item's costing column ──────────────────────────────────────────────────────────────

export type CostingChoiceRow = typeof quoteItemCostingVariant.$inferSelect;

/** Insert-only: a new choice is a new row (the app role holds no UPDATE or DELETE). */
export async function insertCostingChoice(
  db: DbOrTx,
  row: typeof quoteItemCostingVariant.$inferInsert,
): Promise<CostingChoiceRow> {
  const [inserted] = await db.insert(quoteItemCostingVariant).values(row).returning();
  return inserted!;
}

/** The newest choice for each of the quote's items (the one that counts). */
export async function listCostingChoices(db: DbOrTx, quoteId: string): Promise<CostingChoiceRow[]> {
  const rows = await db
    .select()
    .from(quoteItemCostingVariant)
    .where(eq(quoteItemCostingVariant.quoteId, quoteId))
    .orderBy(
      asc(quoteItemCostingVariant.quoteItemId),
      desc(quoteItemCostingVariant.chosenAt),
      desc(quoteItemCostingVariant.id),
    );
  const newest = new Map<string, CostingChoiceRow>();
  for (const r of rows) if (!newest.has(r.quoteItemId)) newest.set(r.quoteItemId, r);
  return [...newest.values()];
}

/** Every choice made for one item, oldest first (history and tests). */
export async function listCostingChoiceHistory(
  db: DbOrTx,
  quoteId: string,
  quoteItemId: string,
): Promise<CostingChoiceRow[]> {
  return db
    .select()
    .from(quoteItemCostingVariant)
    .where(
      and(
        eq(quoteItemCostingVariant.quoteId, quoteId),
        eq(quoteItemCostingVariant.quoteItemId, quoteItemId),
      ),
    )
    .orderBy(asc(quoteItemCostingVariant.chosenAt), asc(quoteItemCostingVariant.id));
}

/**
 * FB-40: the current Quoting model versions whose newest summary was never readable because of the map
 * (not_configured, or unavailable / not_recognised), oldest upload first: the Admin's bulk "read again".
 * Only the kinds in `maps` (those with an active map), and only versions whose newest read was made with
 * other maps than today's (`maps_key` differs, or is null for a read before FB-40): re-reading under the
 * same maps would give the same answer. A closed quote's versions are never candidates (the per-file
 * route refuses a closed quote); the service drops what else the per-file route would refuse.
 */
export async function listReadAgainCandidates(
  db: DbOrTx,
  maps: readonly { kind: string; mapsKey: string }[],
): Promise<
  { attachmentId: string; quoteId: string; kind: string; status: string; reason: string | null }[]
> {
  if (maps.length === 0) return [];
  const rows = await db.execute<{
    attachment_id: string;
    quote_id: string;
    kind: string;
    status: string;
    reason: string | null;
  }>(sql`
    select a.id as attachment_id, a.quote_id, a.kind, s.status, s.reason
    from attachment a
    join (values ${sql.join(
      maps.map((m) => sql`(${m.kind}, ${m.mapsKey})`),
      sql`, `,
    )}) as k(kind, maps_key) on k.kind = a.kind
    join lateral (
      select ms.status, ms.reason, ms.maps_key from model_summary ms
      where ms.attachment_id = a.id order by ms.read_no desc limit 1
    ) s on true
    join quote q on q.id = a.quote_id and q.status <> 'closed'
    where a.quote_id is not null and a.version is not null
      and a.superseded_at is null and a.removed_at is null
      and s.maps_key is distinct from k.maps_key
      and (s.status = 'not_configured' or (s.status = 'unavailable' and s.reason = 'not_recognised'))
    order by a.created_at, a.id`);
  return [...rows].map((r) => ({
    attachmentId: r.attachment_id,
    quoteId: r.quote_id,
    kind: r.kind,
    status: r.status,
    reason: r.reason,
  }));
}
