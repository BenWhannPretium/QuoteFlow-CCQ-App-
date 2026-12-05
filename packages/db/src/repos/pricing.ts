import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { DbOrTx } from '../client';
import { itemSummaryColumns, primaryEngReviewOn } from './items';
import {
  appUser,
  customer,
  engReview,
  gateDecision,
  pricingRecord,
  quote,
  sfOpportunitySnapshot,
  stageHistory,
  userRole,
} from '../schema/index';

// B-11 pricing queue and Quoting tab: reads only. Who may do what is the domain's.

const engineer = alias(appUser, 'engineer');

/**
 * Open quotes in the Quoting stage (on hold included), with what the pricing queue shows: the summary
 * columns `summaryDto` needs, when the quote entered the stage, the assigned engineer, the latest G2
 * outcome and the current version's pricing record. RLS applies.
 */
export function listPricingQueueRows(db: DbOrTx, stageKey: string) {
  return (
    db
      .select({
        quote,
        opportunityName: sfOpportunitySnapshot.name,
        customerName: customer.name,
        customerStatus: customer.status,
        accountId: customer.sfAccountId,
        kamName: appUser.displayName,
        processType: engReview.processType,
        // FB-19: the item count and item 1's label.
        ...itemSummaryColumns(),
        /** Commercial: the approver-tier hook (B-12) reads it; never put it in a DTO unredacted. */
        // FB-19: the quote's preliminary capital is the sum of its items' (null when none has a figure).
        prelimCapitalUsd: sql<number | null>`(
        select sum(er.prelim_capital_usd) from ${engReview} er where er.quote_id = ${quote.id}
      )`.mapWith((v: string | number | null) => (v === null ? null : Number(v))),
        /** FB-19: the largest item figure (capital is needed when any item's is above the threshold). */
        prelimCapitalMaxUsd: sql<number | null>`(
        select max(er.prelim_capital_usd) from ${engReview} er where er.quote_id = ${quote.id}
      )`.mapWith((v: string | number | null) => (v === null ? null : Number(v))),
        assignedEngineerName: engineer.displayName,
        pricing: pricingRecord,
        enteredStageAt: sql<Date | null>`(
        select max(sh.entered_at) from ${stageHistory} sh
        where sh.quote_id = ${quote.id} and sh.stage_key = ${stageKey} and sh.exited_at is null
      )`.mapWith((v: string | Date | null) => (v ? new Date(v) : null)),
        g2Outcome: sql<string | null>`(
        select gd.outcome_key from ${gateDecision} gd
        where gd.quote_id = ${quote.id} and gd.gate_key = 'G2'
        order by gd.decided_at desc, gd.id desc limit 1
      )`,
      })
      .from(quote)
      .leftJoin(
        sfOpportunitySnapshot,
        eq(sfOpportunitySnapshot.sfOpportunityId, quote.sfOpportunityId),
      )
      .leftJoin(customer, eq(customer.id, quote.customerId))
      .leftJoin(appUser, eq(appUser.id, quote.kamUserId))
      // FB-19: the primary item's review row (one row per quote).
      .leftJoin(engReview, primaryEngReviewOn(quote.id))
      .leftJoin(engineer, eq(engineer.id, quote.assignedEngineerId))
      .leftJoin(
        pricingRecord,
        and(eq(pricingRecord.quoteId, quote.id), eq(pricingRecord.quoteVersion, quote.version)),
      )
      .where(and(eq(quote.stageKey, stageKey), ne(quote.status, 'closed')))
      .limit(500)
  );
}

export type PricingQueueRow = Awaited<ReturnType<typeof listPricingQueueRows>>[number];

/** Active users holding any of `roles` (the price-approver picker). Identity tables have no RLS. */
export async function listActiveUsersWithRoles(db: DbOrTx, roles: readonly string[]) {
  if (roles.length === 0) return [];
  return db
    .selectDistinct({ id: appUser.id, displayName: appUser.displayName })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), inArray(userRole.role, [...roles])))
    .orderBy(asc(appUser.displayName));
}

/**
 * FB-42 (N1204-15): active users holding any of `roles`, with their sign-in addresses (email and UPN),
 * for the hand-off pickers that match people by email (`csr_teams`). Never sent to the browser as is.
 */
export async function listActiveUsersWithRolesAndEmail(db: DbOrTx, roles: readonly string[]) {
  if (roles.length === 0) return [];
  return db
    .selectDistinct({
      id: appUser.id,
      displayName: appUser.displayName,
      email: appUser.email,
      upn: appUser.upn,
    })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), inArray(userRole.role, [...roles])))
    .orderBy(asc(appUser.displayName));
}

/**
 * Who decided `gateKey` on each quote, with the quote version they decided it on (the Final Review
 * queue's segregation check: whoever decided G3 on the current version cannot decide G4).
 */
export function listGateDecidersForQuotes(db: DbOrTx, quoteIds: string[], gateKey: string) {
  if (quoteIds.length === 0) return Promise.resolve([]);
  return db
    .select({
      quoteId: gateDecision.quoteId,
      decidedBy: gateDecision.decidedBy,
      quoteVersion: gateDecision.quoteVersion,
    })
    .from(gateDecision)
    .where(and(inArray(gateDecision.quoteId, quoteIds), eq(gateDecision.gateKey, gateKey)));
}
