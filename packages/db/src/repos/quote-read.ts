import { and, asc, desc, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { itemSummaryColumns, primaryEngReviewOn } from './items';
import {
  appUser,
  customer,
  engReview,
  gateDecision,
  handoffRecord,
  quote,
  quoteDraft,
  sfOpportunitySnapshot,
} from '../schema/index';

/**
 * Quote rows joined with what list and detail screens show next to them: opportunity name, customer
 * name and status, KAM name and the engineering process (for the min-volume screen). RLS applies.
 */
const summaryColumns = {
  quote,
  opportunityName: sfOpportunitySnapshot.name,
  customerName: customer.name,
  customerStatus: customer.status,
  kamName: appUser.displayName,
  processType: engReview.processType,
  /** B-13: the SF stage, shown side by side with the CCQ stage. */
  sfStage: sfOpportunitySnapshot.sfStage,
  /** FB-02 (F-008, T-009): the SF close date from the latest sync (not stored on the quote). */
  sfCloseDate: sfOpportunitySnapshot.closeDate,
  /** FB-19: how many items, and item 1's label. */
  ...itemSummaryColumns(),
};

function summaryQuery(db: DbOrTx) {
  return (
    db
      .select(summaryColumns)
      .from(quote)
      .leftJoin(
        sfOpportunitySnapshot,
        eq(sfOpportunitySnapshot.sfOpportunityId, quote.sfOpportunityId),
      )
      .leftJoin(customer, eq(customer.id, quote.customerId))
      .leftJoin(appUser, eq(appUser.id, quote.kamUserId))
      // FB-19: the primary item's review row (one row per quote).
      .leftJoin(engReview, primaryEngReviewOn(quote.id))
  );
}

/**
 * A summary row. `sfStage` and `sfCloseDate` are optional so queue rows built by other repos still fit
 * (B-13 reads the stage; FB-02 the close date, falling back to the deprecated stored one).
 */
export type QuoteSummaryRow = Omit<
  Awaited<ReturnType<typeof getQuoteSummaryByNumber>> & object,
  'sfStage' | 'sfCloseDate' | 'itemCount' | 'firstItemLabel'
> & {
  sfStage?: string | null;
  sfCloseDate?: string | null;
  /** FB-19: optional, so rows built by repos that do not select them still fit (then: one item). */
  itemCount?: number | null;
  firstItemLabel?: string | null;
};

export async function getQuoteSummaryByNumber(db: DbOrTx, quoteNumber: string) {
  const [row] = await summaryQuery(db).where(eq(quote.quoteNumber, quoteNumber)).limit(1);
  return row;
}

export interface GateQueueFilter {
  stageKey: string;
  /** Only quotes the KAM has submitted (a quote back for rework is not waiting for the gate). */
  submittedOnly?: boolean;
  limit?: number;
}

/** Open quotes in a gate's stage, highest priority first (on-hold ones included, flagged by status). */
export function listGateQueue(db: DbOrTx, filter: GateQueueFilter) {
  const where: SQL[] = [eq(quote.stageKey, filter.stageKey), ne(quote.status, 'closed')];
  if (filter.submittedOnly) where.push(isNotNull(quote.submittedAt));
  return summaryQuery(db)
    .where(and(...where))
    .orderBy(
      sql`${quote.priorityScore} desc nulls last`,
      asc(quote.submittedAt),
      asc(quote.quoteNumber),
    )
    .limit(filter.limit ?? 200);
}

/** B-13 "My open proposals": a KAM's open quotes waiting for the customer (on hold included). */
export function listOpenProposals(db: DbOrTx, kamUserId: string, stageKey: string) {
  return summaryQuery(db)
    .where(
      and(eq(quote.kamUserId, kamUserId), eq(quote.stageKey, stageKey), ne(quote.status, 'closed')),
    )
    .orderBy(sql`${quote.validityUntil} asc nulls last`, asc(quote.quoteNumber))
    .limit(500);
}

/**
 * FB-44 (N1204-26): open quotes in Commit & Hand Off (`stageKey`, from the workflow config), with the
 * hand-off record's assignments, the promise date and when the award moved the quote into the stage,
 * the latest award first. Every quote the caller may read (RLS), or only one KAM's (`kamUserId`, when the
 * caller's `handoff.edit` is own-scoped, so the cap never drops their own quotes); the service keeps the
 * ones the caller works.
 */
export function listOpenInHandoffStage(db: DbOrTx, stageKey: string, kamUserId?: string) {
  const awardedAt = sql<Date | null>`(
    select max(${gateDecision.decidedAt}) from ${gateDecision}
    where ${gateDecision.quoteId} = ${quote.id} and ${gateDecision.targetStageKey} = ${stageKey}
  )`;
  return db
    .select({
      ...summaryColumns,
      awardedAt,
      npiEngineerId: handoffRecord.npiEngineerId,
      csrUserId: handoffRecord.csrUserId,
      promiseDate: handoffRecord.promiseDate,
      handoffCompletedAt: handoffRecord.completedAt,
      hasHandoffRecord: sql<boolean>`${handoffRecord.id} is not null`,
    })
    .from(quote)
    .leftJoin(
      sfOpportunitySnapshot,
      eq(sfOpportunitySnapshot.sfOpportunityId, quote.sfOpportunityId),
    )
    .leftJoin(customer, eq(customer.id, quote.customerId))
    .leftJoin(appUser, eq(appUser.id, quote.kamUserId))
    .leftJoin(engReview, primaryEngReviewOn(quote.id))
    .leftJoin(handoffRecord, eq(handoffRecord.quoteId, quote.id))
    .where(
      and(
        eq(quote.stageKey, stageKey),
        ne(quote.status, 'closed'),
        kamUserId ? eq(quote.kamUserId, kamUserId) : undefined,
      ),
    )
    .orderBy(sql`${awardedAt} desc nulls last`, asc(quote.quoteNumber))
    .limit(500);
}

/** A KAM's quotes that are back with them for rework (INTAKE, not resubmitted). */
export function listReturnedQuotes(db: DbOrTx, kamUserId: string) {
  return summaryQuery(db)
    .where(
      and(
        eq(quote.kamUserId, kamUserId),
        eq(quote.stageKey, 'INTAKE'),
        isNull(quote.submittedAt),
        ne(quote.status, 'closed'),
      ),
    )
    .orderBy(desc(quote.updatedAt))
    .limit(100);
}

/** Gate decisions on a quote, newest first, with the decider's name. */
export function listGateDecisionsWithNames(db: DbOrTx, quoteId: string) {
  return db
    .select({ decision: gateDecision, decidedByName: appUser.displayName })
    .from(gateDecision)
    .leftJoin(appUser, eq(appUser.id, gateDecision.decidedBy))
    .where(eq(gateDecision.quoteId, quoteId))
    .orderBy(desc(gateDecision.decidedAt), desc(gateDecision.id));
}

/** The open rework draft for a quote, if the KAM has started one (RLS: only they and Admin see it). */
export async function getOpenReworkDraft(db: DbOrTx, quoteId: string) {
  const [row] = await db
    .select()
    .from(quoteDraft)
    .where(and(eq(quoteDraft.reworkOfQuoteId, quoteId), isNull(quoteDraft.submittedQuoteId)))
    .limit(1);
  return row;
}

/** The draft most recently submitted into this quote (the original intake or a rework). */
export async function getLatestSubmittedDraft(db: DbOrTx, quoteId: string) {
  const [row] = await db
    .select()
    .from(quoteDraft)
    .where(eq(quoteDraft.submittedQuoteId, quoteId))
    .orderBy(desc(quoteDraft.submittedAt))
    .limit(1);
  return row;
}
