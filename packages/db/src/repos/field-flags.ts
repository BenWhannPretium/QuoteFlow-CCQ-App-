import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { appUser, gateDecision, quoteFieldFlag } from '../schema/index';

// FB-38 (N1203-10; provisional, switched off): the intake answers flagged for the KAM before a send-back.
// Reads and writes only; who may flag, and the note's rules, are the domain's (`@ccq/domain` field-flags).
// A flag is cleared, never deleted.

export type FieldFlagRow = typeof quoteFieldFlag.$inferSelect;
export type FieldFlagWithName = FieldFlagRow & { flaggedByName: string | null };

const withName = {
  flag: quoteFieldFlag,
  flaggedByName: appUser.displayName,
};

/** The quote's open flags not yet sent with a send-back, oldest first, with the flagger's name. */
export async function listOpenFieldFlags(
  db: DbOrTx,
  quoteId: string,
): Promise<FieldFlagWithName[]> {
  const rows = await db
    .select(withName)
    .from(quoteFieldFlag)
    .leftJoin(appUser, eq(appUser.id, quoteFieldFlag.flaggedBy))
    .where(
      and(
        eq(quoteFieldFlag.quoteId, quoteId),
        isNull(quoteFieldFlag.clearedAt),
        isNull(quoteFieldFlag.gateDecisionId),
      ),
    )
    .orderBy(asc(quoteFieldFlag.flaggedAt), asc(quoteFieldFlag.id));
  return rows.map((r) => ({ ...r.flag, flaggedByName: r.flaggedByName }));
}

/** The flags a send-back decision sent to the KAM that are still open (not cleared by a resubmit). */
export async function listSentFieldFlags(
  db: DbOrTx,
  gateDecisionId: string,
): Promise<FieldFlagWithName[]> {
  const rows = await db
    .select(withName)
    .from(quoteFieldFlag)
    .leftJoin(appUser, eq(appUser.id, quoteFieldFlag.flaggedBy))
    .where(and(eq(quoteFieldFlag.gateDecisionId, gateDecisionId), isNull(quoteFieldFlag.clearedAt)))
    .orderBy(asc(quoteFieldFlag.flaggedAt), asc(quoteFieldFlag.id));
  return rows.map((r) => ({ ...r.flag, flaggedByName: r.flaggedByName }));
}

export async function getFieldFlag(
  db: DbOrTx,
  quoteId: string,
  id: string,
): Promise<FieldFlagRow | undefined> {
  const [row] = await db
    .select()
    .from(quoteFieldFlag)
    .where(and(eq(quoteFieldFlag.id, id), eq(quoteFieldFlag.quoteId, quoteId)));
  return row;
}

export async function insertFieldFlag(
  db: DbOrTx,
  values: typeof quoteFieldFlag.$inferInsert,
): Promise<FieldFlagRow> {
  const [row] = await db.insert(quoteFieldFlag).values(values).returning();
  return row!;
}

export async function updateFieldFlag(
  db: DbOrTx,
  id: string,
  patch: Partial<Pick<FieldFlagRow, 'note' | 'clearedAt' | 'clearedBy' | 'gateDecisionId'>>,
  at: Date,
): Promise<FieldFlagRow> {
  const [row] = await db
    .update(quoteFieldFlag)
    .set({ ...patch, updatedAt: at })
    .where(eq(quoteFieldFlag.id, id))
    .returning();
  return row!;
}

/** Attach the given open flags to a send-back decision. Returns the rows attached. */
export async function attachFieldFlags(
  db: DbOrTx,
  ids: readonly string[],
  gateDecisionId: string,
  at: Date,
): Promise<FieldFlagRow[]> {
  if (!ids.length) return [];
  return db
    .update(quoteFieldFlag)
    .set({ gateDecisionId, updatedAt: at })
    .where(
      and(
        inArray(quoteFieldFlag.id, [...ids]),
        isNull(quoteFieldFlag.gateDecisionId),
        isNull(quoteFieldFlag.clearedAt),
      ),
    )
    .returning();
}

/**
 * Clear the quote's open flags by the system (`cleared_by` null). `attachedOnly`: only those a send-back
 * sent (the KAM's resubmit); otherwise every open flag (a decision that moves the quote on).
 */
export async function clearFieldFlagsForQuote(
  db: DbOrTx,
  quoteId: string,
  at: Date,
  opts: { attachedOnly?: boolean } = {},
): Promise<FieldFlagRow[]> {
  return db
    .update(quoteFieldFlag)
    .set({ clearedAt: at, clearedBy: null, updatedAt: at })
    .where(
      and(
        eq(quoteFieldFlag.quoteId, quoteId),
        isNull(quoteFieldFlag.clearedAt),
        opts.attachedOnly ? isNotNull(quoteFieldFlag.gateDecisionId) : undefined,
      ),
    )
    .returning();
}

/**
 * The gate decision a transition has just persisted, inside its transaction (the quote row is locked):
 * the quote's decision made at `decidedAt` by `decidedBy`. Not "the latest decision", so a decision with
 * a later clock reading already on the quote can never be picked instead.
 */
export async function persistedGateDecisionId(
  db: DbOrTx,
  quoteId: string,
  decidedAt: Date,
  decidedBy: string,
): Promise<string | undefined> {
  const [row] = await db
    .select({ id: gateDecision.id })
    .from(gateDecision)
    .where(
      and(
        eq(gateDecision.quoteId, quoteId),
        eq(gateDecision.decidedAt, decidedAt),
        eq(gateDecision.decidedBy, decidedBy),
      ),
    )
    .orderBy(desc(gateDecision.id))
    .limit(1);
  return row?.id;
}
