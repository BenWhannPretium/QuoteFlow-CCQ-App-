import { and, asc, eq, inArray, isNull, ne, or } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import type { IntakeSourceClearedReason } from '../schema/enums';
import { intakeFieldSource } from '../schema/index';

// MCP-04 (P0-4): where each assistant-filled intake answer came from. Reads and writes only: which rows
// to insert or clear is the intake service's (apps/api/src/services/field-sources.ts). A row is
// inserted and cleared, never deleted.

const BY_TIME_THEN_FIELD = [
  asc(intakeFieldSource.filledAt),
  asc(intakeFieldSource.fieldKey),
  asc(intakeFieldSource.itemKey),
  asc(intakeFieldSource.id),
];

export type IntakeFieldSourceRow = typeof intakeFieldSource.$inferSelect;
export type NewIntakeFieldSource = typeof intakeFieldSource.$inferInsert;

/** The draft's open sources (not cleared), oldest first (then by field, for a stable order). */
export async function listOpenDraftFieldSources(
  db: DbOrTx,
  draftId: string,
): Promise<IntakeFieldSourceRow[]> {
  return db
    .select()
    .from(intakeFieldSource)
    .where(and(eq(intakeFieldSource.draftId, draftId), isNull(intakeFieldSource.clearedAt)))
    .orderBy(...BY_TIME_THEN_FIELD);
}

/**
 * The quote's open sources that came from an earlier draft than `exceptDraftId` (a rework's resubmit
 * compares these with what the rework changed). A row whose draft was later discarded has no quote, so it
 * is never here.
 */
export async function listOpenQuoteFieldSources(
  db: DbOrTx,
  quoteId: string,
  exceptDraftId: string,
): Promise<IntakeFieldSourceRow[]> {
  return db
    .select()
    .from(intakeFieldSource)
    .where(
      and(
        eq(intakeFieldSource.quoteId, quoteId),
        isNull(intakeFieldSource.clearedAt),
        or(isNull(intakeFieldSource.draftId), ne(intakeFieldSource.draftId, exceptDraftId)),
      ),
    )
    .orderBy(...BY_TIME_THEN_FIELD);
}

export async function insertIntakeFieldSources(
  db: DbOrTx,
  rows: NewIntakeFieldSource[],
): Promise<IntakeFieldSourceRow[]> {
  if (rows.length === 0) return [];
  return db.insert(intakeFieldSource).values(rows).returning();
}

/** Clears the given open rows (a row already cleared is left as it is). Returns the rows it cleared. */
export async function clearIntakeFieldSources(
  db: DbOrTx,
  ids: readonly string[],
  clear: { reason: IntakeSourceClearedReason; by: string; at: Date },
): Promise<IntakeFieldSourceRow[]> {
  if (ids.length === 0) return [];
  return db
    .update(intakeFieldSource)
    .set({
      clearedAt: clear.at,
      clearedBy: clear.by,
      clearedReason: clear.reason,
      updatedAt: clear.at,
    })
    .where(and(inArray(intakeFieldSource.id, [...ids]), isNull(intakeFieldSource.clearedAt)))
    .returning();
}

/**
 * Submit: one open row moves to the quote (`quote_id` set, `draft_id` kept) with its item key replaced by
 * the quote item's id (null for a request field).
 */
export async function moveIntakeFieldSourceToQuote(
  db: DbOrTx,
  id: string,
  quoteId: string,
  itemKey: string | null,
  at: Date,
): Promise<void> {
  await db
    .update(intakeFieldSource)
    .set({ quoteId, itemKey, updatedAt: at })
    .where(and(eq(intakeFieldSource.id, id), isNull(intakeFieldSource.clearedAt)));
}
