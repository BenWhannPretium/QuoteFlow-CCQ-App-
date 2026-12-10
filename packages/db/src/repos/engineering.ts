import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { DbOrTx } from '../client';
import { first } from './_util';
import { itemSummaryColumns, primaryEngReviewOn, primaryItemId } from './items';
import { clearLeadReview } from './lead-review';
import {
  appUser,
  capacityEvidence,
  customer,
  engReview,
  quote,
  quoteHold,
  sfOpportunitySnapshot,
  stageHistory,
  userRole,
} from '../schema/index';

// B-10 engineering queue and review: reads and writes only. Who may do what is the domain's.

const engineer = alias(appUser, 'engineer');
const scheduler = alias(appUser, 'scheduler');

/**
 * Open quotes in the engineering stage (on hold included), with what the queue shows next to them:
 * the summary columns `summaryDto` needs, when the quote entered the stage (the open stage_history
 * row), the assigned engineer's name, acceptance and the SF close date. RLS applies: an owner-scoped
 * Engineer sees only their assignments.
 */
export function listEngQueueRows(
  db: DbOrTx,
  stageKey: string,
  /** FB-22: the roles that lead the stage, so a row says whether its engineer is a lead (D2). */
  leadRoles: readonly string[] = [],
) {
  const leads = leadRoles.length > 0 ? [...leadRoles] : ['__none__'];
  return (
    db
      .select({
        quote,
        opportunityName: sfOpportunitySnapshot.name,
        sfCloseDate: sfOpportunitySnapshot.closeDate,
        customerName: customer.name,
        customerStatus: customer.status,
        kamName: appUser.displayName,
        processType: engReview.processType,
        acceptedAt: engReview.acceptedAt,
        // FB-16: the capacity sign-off of this stay and the production scheduler's name.
        capacitySignoffStatus: engReview.capacitySignoffStatus,
        assignedEngineerName: engineer.displayName,
        assignedSchedulerName: scheduler.displayName,
        // FB-19: the item count and item 1's label ("16 oz bottle + 2 more").
        ...itemSummaryColumns(),
        // FB-22 (N17-16): "New" for the scheduler until a capacity row is saved (RLS applies).
        capacityRowCount: sql<number>`(
        select count(*) from ${capacityEvidence} ce where ce.quote_id = ${quote.id}
      )`.mapWith(Number),
        // FB-22 (D2): the assigned engineer is a lead, so their own part needs no submit.
        assignedEngineerIsLead: sql<boolean>`exists (
        select 1 from ${userRole} ur
        where ur.user_id = ${quote.assignedEngineerId}
          and ur.role in (${sql.join(
            leads.map((r) => sql`${r}`),
            sql`, `,
          )})
      )`.mapWith(Boolean),
        enteredQueueAt: sql<Date | null>`(
        select max(sh.entered_at) from ${stageHistory} sh
        where sh.quote_id = ${quote.id} and sh.stage_key = ${stageKey} and sh.exited_at is null
      )`.mapWith((v: string | Date | null) => (v ? new Date(v) : null)),
      })
      .from(quote)
      .leftJoin(
        sfOpportunitySnapshot,
        eq(sfOpportunitySnapshot.sfOpportunityId, quote.sfOpportunityId),
      )
      .leftJoin(customer, eq(customer.id, quote.customerId))
      .leftJoin(appUser, eq(appUser.id, quote.kamUserId))
      // FB-19: the primary item's review row carries the quote-level acceptance and capacity sign-off.
      .leftJoin(engReview, primaryEngReviewOn(quote.id))
      .leftJoin(engineer, eq(engineer.id, quote.assignedEngineerId))
      .leftJoin(scheduler, eq(scheduler.id, quote.assignedSchedulerId))
      .where(and(eq(quote.stageKey, stageKey), ne(quote.status, 'closed')))
      .limit(500)
  );
}

export type EngQueueRow = Awaited<ReturnType<typeof listEngQueueRows>>[number];

/**
 * Active users holding any of `roles`, with their roles and how many open quotes in `stageKey` are
 * assigned to them (the picker's workload hint). The count runs under RLS, so it is what the caller sees.
 */
export async function listAssignableEngineers(
  db: DbOrTx,
  roles: readonly string[],
  stageKey: string,
) {
  const users = await db
    .select({ id: appUser.id, displayName: appUser.displayName, role: userRole.role })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), inArray(userRole.role, [...roles])))
    .orderBy(asc(appUser.displayName));
  const counts = await db
    .select({ id: quote.assignedEngineerId, open: count() })
    .from(quote)
    .where(and(eq(quote.stageKey, stageKey), ne(quote.status, 'closed')))
    .groupBy(quote.assignedEngineerId);
  const open = new Map(counts.map((c) => [c.id, c.open]));
  const byId = new Map<
    string,
    { id: string; displayName: string; roles: string[]; openCount: number }
  >();
  for (const u of users) {
    const entry = byId.get(u.id) ?? {
      id: u.id,
      displayName: u.displayName,
      roles: [],
      openCount: open.get(u.id) ?? 0,
    };
    entry.roles.push(u.role);
    byId.set(u.id, entry);
  }
  return [...byId.values()];
}

/**
 * FB-16 (W13-15): active users holding any of `roles` (the production schedulers), with how many open
 * quotes in `stageKey` they are assigned to as scheduler (their open capacity requests). The count runs
 * under RLS, like `listAssignableEngineers`.
 */
export async function listAssignableSchedulers(
  db: DbOrTx,
  roles: readonly string[],
  stageKey: string,
) {
  const users = await db
    .select({ id: appUser.id, displayName: appUser.displayName, role: userRole.role })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), inArray(userRole.role, [...roles])))
    .orderBy(asc(appUser.displayName));
  const counts = await db
    .select({ id: quote.assignedSchedulerId, open: count() })
    .from(quote)
    .where(and(eq(quote.stageKey, stageKey), ne(quote.status, 'closed')))
    .groupBy(quote.assignedSchedulerId);
  const open = new Map(counts.map((c) => [c.id, c.open]));
  const byId = new Map<
    string,
    { id: string; displayName: string; roles: string[]; openCount: number }
  >();
  for (const u of users) {
    const entry = byId.get(u.id) ?? {
      id: u.id,
      displayName: u.displayName,
      roles: [],
      openCount: open.get(u.id) ?? 0,
    };
    entry.roles.push(u.role);
    byId.set(u.id, entry);
  }
  return [...byId.values()];
}

/**
 * FB-16 (W13-15): the scheduler was told capacity can start (once per stay). No-op without a review row.
 * FB-19: a quote-level fact, kept on the primary item's row.
 */
export async function markCapacityReady(db: DbOrTx, quoteId: string, at: Date) {
  await db
    .update(engReview)
    .set({ capacityReadyAt: at, updatedAt: new Date() })
    .where(
      and(
        eq(engReview.quoteId, quoteId),
        sql`${engReview.quoteItemId} = ${primaryItemId(engReview.quoteId)}`,
      ),
    );
}

/** A user with their roles (the assignee check). Identity tables have no RLS. */
export async function getUserWithRoles(db: DbOrTx, id: string) {
  const user = first(await db.select().from(appUser).where(eq(appUser.id, id)));
  if (!user) return undefined;
  const roles = await db
    .select({ role: userRole.role })
    .from(userRole)
    .where(eq(userRole.userId, id));
  return { ...user, roles: roles.map((r) => r.role) };
}

export async function updateCapacityEvidence(
  db: DbOrTx,
  id: string,
  patch: Partial<Omit<typeof capacityEvidence.$inferInsert, 'id' | 'quoteId'>>,
) {
  return first(
    await db
      .update(capacityEvidence)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(capacityEvidence.id, id))
      .returning(),
  );
}

export async function deleteCapacityEvidence(db: DbOrTx, quoteId: string, ids: string[]) {
  if (ids.length === 0) return;
  await db
    .delete(capacityEvidence)
    .where(and(eq(capacityEvidence.quoteId, quoteId), inArray(capacityEvidence.id, ids)));
}

/**
 * The stable order of a quote's capacity rows: oldest analysis first, then the order they were saved.
 * Rows saved in one request share `analysis_date` and `created_at` (the transaction's time), so the id
 * (UUID v7) breaks the tie; without it Postgres may return them in a different order each time.
 */
export const capacityEvidenceOrder = () =>
  [
    asc(capacityEvidence.analysisDate),
    asc(capacityEvidence.createdAt),
    asc(capacityEvidence.id),
  ] as const;

/** Capacity rows with the analyst's name, in `capacityEvidenceOrder`. */
export function listCapacityEvidenceWithNames(db: DbOrTx, quoteId: string) {
  return db
    .select({ row: capacityEvidence, analystName: appUser.displayName })
    .from(capacityEvidence)
    .leftJoin(appUser, eq(appUser.id, capacityEvidence.analystId))
    .where(eq(capacityEvidence.quoteId, quoteId))
    .orderBy(...capacityEvidenceOrder());
}

/** Hold intervals for many quotes at once (the queue's time-in-stage). */
export function listHoldsForQuotes(db: DbOrTx, quoteIds: string[]) {
  if (quoteIds.length === 0) return Promise.resolve([]);
  return db
    .select({
      quoteId: quoteHold.quoteId,
      startedAt: quoteHold.startedAt,
      endedAt: quoteHold.endedAt,
    })
    .from(quoteHold)
    .where(inArray(quoteHold.quoteId, quoteIds));
}

/** A quote (re-)entering Engineering Review waits for acceptance again; the review fields are kept. */
/**
 * A quote re-entering the engineering queue waits for acceptance again. B-26: the capacity sign-off is
 * per stay too, so the capacity owner looks again (the scope, volume or site may have changed).
 */
export async function resetEngReviewAcceptance(
  db: DbOrTx,
  quoteId: string,
  /** A reassignment in the same stay: the acceptance is per engineer, the capacity sign-off is not. */
  { keepCapacitySignoff = false }: { keepCapacitySignoff?: boolean } = {},
) {
  // Lead review: a new stay (or a new engineer) starts a new round.
  await clearLeadReview(db, quoteId, 'engineering');
  await db
    .update(engReview)
    .set({
      acceptedAt: null,
      acceptedBy: null,
      ...(keepCapacitySignoff
        ? {}
        : {
            capacitySignoffStatus: null,
            capacitySignoffBy: null,
            capacitySignoffAt: null,
            capacitySignoffNote: null,
            // FB-16: a new stay tells the production scheduler again when capacity can start.
            capacityReadyAt: null,
          }),
      updatedAt: new Date(),
    })
    .where(eq(engReview.quoteId, quoteId));
}
