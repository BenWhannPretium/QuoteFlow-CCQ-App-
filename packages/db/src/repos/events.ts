import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { activityEvent, auditEvent, notification } from '../schema/index';

export type NewAuditEvent = typeof auditEvent.$inferInsert;

/** Append-only: there is deliberately no update or delete function for audit or activity rows. */
export async function insertAuditEvent(db: DbOrTx, values: NewAuditEvent) {
  const [row] = await db.insert(auditEvent).values(values).returning();
  return row!;
}

/** MCP-02: `client_app IS NOT DISTINCT FROM $1`, so a null client matches only null. */
export const sameClient = (clientApp: string | null): SQL =>
  sql`${auditEvent.clientApp} is not distinct from ${clientApp}`;

/**
 * Whether `actorId` has an `action` audit row from the same client at or after `since` (e.g. the sign-in
 * window). MCP-02: the client is part of the key, so a person's sign-in never hides an assistant's, or the
 * reverse. Null matches null.
 */
export async function hasAuditSince(
  db: DbOrTx,
  actorId: string,
  action: NewAuditEvent['action'],
  since: Date,
  clientApp: string | null,
): Promise<boolean> {
  const rows = await db
    .select({ id: auditEvent.id })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.actorId, actorId),
        eq(auditEvent.action, action),
        gte(auditEvent.at, since),
        sameClient(clientApp),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export const listAuditForQuote = (db: DbOrTx, quoteId: string, limit = 200) =>
  db
    .select()
    .from(auditEvent)
    .where(eq(auditEvent.quoteId, quoteId))
    .orderBy(desc(auditEvent.at))
    .limit(limit);

export async function insertActivityEvent(db: DbOrTx, values: typeof activityEvent.$inferInsert) {
  const [row] = await db.insert(activityEvent).values(values).returning();
  return row!;
}

export const listActivity = (db: DbOrTx, quoteId: string) =>
  db
    .select()
    .from(activityEvent)
    .where(eq(activityEvent.quoteId, quoteId))
    .orderBy(asc(activityEvent.at));

export async function insertNotification(db: DbOrTx, values: typeof notification.$inferInsert) {
  const [row] = await db.insert(notification).values(values).returning();
  return row!;
}
