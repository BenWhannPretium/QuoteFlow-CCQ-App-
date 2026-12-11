import {
  REQUOTE_COPY_CAPACITY_EVIDENCE,
  REQUOTE_COPY_ENG_COST_LINE,
  REQUOTE_COPY_ENG_REVIEW,
  mapItemsByNumber,
  pickCopied,
  type RequoteCopySnapshot,
} from '@ccq/domain';
import { asc, eq } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { capacityEvidence, engCostLine, engReview, quoteItem } from '../schema/index';

/**
 * FB-62 (N1210-25): an "unchanged" linked re-quote copies the expired quote's engineering inputs (the
 * review fields, the cost lines) and its capacity rows onto the new quote, item by item number, by the
 * explicit column lists in `@ccq/domain` (`requote-unchanged.ts`): never the capacity sign-off, the
 * acceptance, pricing, terms, decisions or the offer letter. Each copied row carries
 * `copied_from_quote_id`. Runs under the caller's RLS (the old quote's KAM or a sales leader).
 */
export async function copyRequoteEngineering(
  db: DbOrTx,
  input: { fromQuoteId: string; toQuoteId: string; actorId: string },
): Promise<{ reviews: number; costLines: number; capacityRows: number }> {
  const items = (quoteId: string) =>
    db
      .select({ id: quoteItem.id, itemNo: quoteItem.itemNo })
      .from(quoteItem)
      .where(eq(quoteItem.quoteId, quoteId));
  const byOld = mapItemsByNumber(await items(input.fromQuoteId), await items(input.toQuoteId));
  const common = (oldItemId: string) => ({
    quoteId: input.toQuoteId,
    quoteItemId: byOld.get(oldItemId)!,
    copiedFromQuoteId: input.fromQuoteId,
    createdBy: input.actorId,
  });

  const reviews = (
    await db.select().from(engReview).where(eq(engReview.quoteId, input.fromQuoteId))
  ).filter((r) => byOld.has(r.quoteItemId));
  if (reviews.length > 0) {
    await db.insert(engReview).values(
      reviews.map(
        (r) =>
          ({
            ...pickCopied(r, REQUOTE_COPY_ENG_REVIEW),
            ...common(r.quoteItemId),
          }) as typeof engReview.$inferInsert,
      ),
    );
  }

  const lines = (
    await db.select().from(engCostLine).where(eq(engCostLine.quoteId, input.fromQuoteId))
  ).filter((r) => byOld.has(r.quoteItemId));
  if (lines.length > 0) {
    await db.insert(engCostLine).values(
      lines.map(
        (r) =>
          ({
            ...pickCopied(r, REQUOTE_COPY_ENG_COST_LINE),
            ...common(r.quoteItemId),
            updatedBy: input.actorId,
          }) as typeof engCostLine.$inferInsert,
      ),
    );
  }

  const capacity = (
    await db
      .select()
      .from(capacityEvidence)
      .where(eq(capacityEvidence.quoteId, input.fromQuoteId))
      .orderBy(asc(capacityEvidence.createdAt), asc(capacityEvidence.id))
  ).filter((r) => byOld.has(r.quoteItemId));
  if (capacity.length > 0) {
    await db.insert(capacityEvidence).values(
      capacity.map(
        (r) =>
          ({
            ...pickCopied(r, REQUOTE_COPY_CAPACITY_EVIDENCE),
            ...common(r.quoteItemId),
          }) as typeof capacityEvidence.$inferInsert,
      ),
    );
  }
  return { reviews: reviews.length, costLines: lines.length, capacityRows: capacity.length };
}

/** The copied columns of each table, item by item number, to tell whether Engineering changed them. */
export async function requoteCopySnapshot(
  db: DbOrTx,
  quoteId: string,
): Promise<RequoteCopySnapshot> {
  const [items, reviews, lines, capacity] = await Promise.all([
    db
      .select({ id: quoteItem.id, itemNo: quoteItem.itemNo })
      .from(quoteItem)
      .where(eq(quoteItem.quoteId, quoteId)),
    db.select().from(engReview).where(eq(engReview.quoteId, quoteId)),
    db.select().from(engCostLine).where(eq(engCostLine.quoteId, quoteId)),
    db.select().from(capacityEvidence).where(eq(capacityEvidence.quoteId, quoteId)),
  ]);
  const no = new Map(items.map((i) => [i.id, i.itemNo]));
  const at = (id: string | null) => (id ? (no.get(id) ?? 0) : 0);
  return {
    reviews: reviews.map((r) => ({
      itemNo: at(r.quoteItemId),
      ...pickCopied(r, REQUOTE_COPY_ENG_REVIEW),
    })),
    costLines: lines.map((r) => ({
      itemNo: at(r.quoteItemId),
      ...pickCopied(r, REQUOTE_COPY_ENG_COST_LINE),
    })),
    capacityRows: capacity.map((r) => ({
      itemNo: at(r.quoteItemId),
      ...pickCopied(r, REQUOTE_COPY_CAPACITY_EVIDENCE),
    })),
  };
}
