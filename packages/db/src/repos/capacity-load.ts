import { and, asc, eq, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { DbOrTx } from '../client';
import { primaryEngReviewOn } from './items';
import { appUser, capacityEvidence, customer, engReview, quote, quoteItem } from '../schema/index';

/**
 * FB-61 (N1210-24): every capacity row on an open quote, for the "Capacity by line" table. Open = not
 * closed and, for a released offer, not past its validity (an expired offer is not load on a line). The
 * item's machine type and the quote's capacity sign-off come with each row. RLS applies (an owner-scoped
 * reader sees only their quotes). Grouping is the domain's (`groupCapacityLoad`).
 */
export function listCapacityLoadRows(
  db: DbOrTx,
  filters: {
    site?: string | undefined;
    line?: string | undefined;
    schedulerId?: string | undefined;
  } = {},
) {
  const itemReview = alias(engReview, 'item_review');
  const kam = alias(appUser, 'kam');
  const conditions: SQL[] = [
    ne(quote.status, 'closed'),
    sql`(${quote.validityUntil} is null or ${quote.validityUntil} >= (now() at time zone 'America/Chicago')::date)`,
  ];
  if (filters.site) conditions.push(eq(capacityEvidence.site, filters.site));
  if (filters.line) {
    conditions.push(
      sql`regexp_replace(lower(coalesce(${capacityEvidence.lineAsset}, '')), '\\s+', ' ', 'g') like ${`%${filters.line
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`,
    );
  }
  if (filters.schedulerId) conditions.push(eq(quote.assignedSchedulerId, filters.schedulerId));
  return db
    .select({
      id: capacityEvidence.id,
      quoteNumber: quote.quoteNumber,
      quoteStatus: quote.status,
      stageKey: quote.stageKey,
      customerName: customer.name,
      kamName: kam.displayName,
      itemNo: quoteItem.itemNo,
      itemLabel: quoteItem.label,
      site: capacityEvidence.site,
      lineAsset: capacityEvidence.lineAsset,
      machineType: itemReview.machineType,
      utilizationBeforePct: capacityEvidence.utilizationBeforePct,
      utilizationAfterPct: capacityEvidence.utilizationAfterPct,
      allocatedAnnualVolume: capacityEvidence.allocatedAnnualVolume,
      capacitySignoffStatus: engReview.capacitySignoffStatus,
      assignedSchedulerId: quote.assignedSchedulerId,
    })
    .from(capacityEvidence)
    .innerJoin(quote, eq(quote.id, capacityEvidence.quoteId))
    .innerJoin(quoteItem, eq(quoteItem.id, capacityEvidence.quoteItemId))
    .leftJoin(customer, eq(customer.id, quote.customerId))
    .leftJoin(kam, eq(kam.id, quote.kamUserId))
    .leftJoin(itemReview, eq(itemReview.quoteItemId, capacityEvidence.quoteItemId))
    .leftJoin(engReview, primaryEngReviewOn(quote.id))
    .where(and(...conditions))
    .orderBy(
      asc(capacityEvidence.site),
      asc(quote.quoteNumber),
      asc(quoteItem.itemNo),
      asc(capacityEvidence.createdAt),
    )
    .limit(5000);
}

export type CapacityLoadDbRow = Awaited<ReturnType<typeof listCapacityLoadRows>>[number];
