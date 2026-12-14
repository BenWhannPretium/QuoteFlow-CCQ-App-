import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import type { DbOrTx } from '../client';
import { appUser, quoteTimeNote, stageHistory } from '../schema/index';

// FB-57 (N1210-19): what the time-budget line, the daily notice and "I need more time" read and write.
// Reads and one insert; the budget, who is told and the words are the domain's
// (`packages/domain/src/time-budget`). A note is never updated or deleted.

const asDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

export type QuoteTimeNoteRow = typeof quoteTimeNote.$inferSelect;
export type QuoteTimeNoteWithName = QuoteTimeNoteRow & { createdByName: string | null };

/** An active quote with a needed-by date and its open stay in its current stage. */
export interface TimeBudgetCandidate {
  quoteId: string;
  quoteNumber: string;
  stageKey: string;
  stayId: string;
  enteredAt: Date;
  /** `YYYY-MM-DD`. */
  neededBy: string;
}

/**
 * Every active quote (not on hold, not closed) with a needed-by date and an open stay in one of
 * `stageKeys`. System context only (the job reads every quote).
 */
export async function listTimeBudgetCandidates(
  db: DbOrTx,
  stageKeys: readonly string[],
): Promise<TimeBudgetCandidate[]> {
  if (stageKeys.length === 0) return [];
  const rows = await db.execute<{
    quote_id: string;
    quote_number: string;
    stage_key: string;
    stay_id: string;
    entered_at: Date | string;
    needed_by: string;
  }>(sql`
    select q.id as quote_id, q.quote_number, q.stage_key, st.id as stay_id, st.entered_at,
      to_char(q.quote_needed_by, 'YYYY-MM-DD') as needed_by
    from quote q
    join lateral (
      select sh.id, sh.entered_at from stage_history sh
      where sh.quote_id = q.id and sh.exited_at is null and sh.stage_key = q.stage_key
      order by sh.entered_at desc, sh.id desc limit 1
    ) st on true
    where q.status = 'active' and q.quote_needed_by is not null
      and q.stage_key in (${sql.join(
        stageKeys.map((k) => sql`${k}`),
        sql`, `,
      )})
    order by q.quote_number`);
  return [...rows].map((r) => ({
    quoteId: r.quote_id,
    quoteNumber: r.quote_number,
    stageKey: r.stage_key,
    stayId: r.stay_id,
    enteredAt: asDate(r.entered_at),
    neededBy: r.needed_by,
  }));
}

/** Every stay of these quotes, oldest first, by quote. */
export async function listStaysForQuotes(
  db: DbOrTx,
  quoteIds: readonly string[],
): Promise<
  Map<string, { id: string; stageKey: string; enteredAt: Date; exitedAt: Date | null }[]>
> {
  const out = new Map<
    string,
    { id: string; stageKey: string; enteredAt: Date; exitedAt: Date | null }[]
  >();
  if (quoteIds.length === 0) return out;
  const rows = await db
    .select({
      id: stageHistory.id,
      quoteId: stageHistory.quoteId,
      stageKey: stageHistory.stageKey,
      enteredAt: stageHistory.enteredAt,
      exitedAt: stageHistory.exitedAt,
    })
    .from(stageHistory)
    .where(inArray(stageHistory.quoteId, [...quoteIds]))
    .orderBy(asc(stageHistory.enteredAt), asc(stageHistory.id));
  for (const r of rows) {
    const list = out.get(r.quoteId) ?? [];
    list.push({ id: r.id, stageKey: r.stageKey, enteredAt: r.enteredAt, exitedAt: r.exitedAt });
    out.set(r.quoteId, list);
  }
  return out;
}

/**
 * The most recent `window` closed stays of each of `stageKeys`, over every quote the caller can read. Both
 * callers read them in system context (the daily job, and the quote page's service through its
 * `database`), so the averages are over every quote and the line on a quote and the notice agree; only
 * counts and days per stage leave this read. Both fall back to the baseline until there are enough.
 */
export async function listRecentClosedStays(
  db: DbOrTx,
  stageKeys: readonly string[],
  window: number,
): Promise<{ stageKey: string; enteredAt: Date; exitedAt: Date; onHoldMs: number }[]> {
  if (stageKeys.length === 0) return [];
  const rows = await db.execute<{
    stage_key: string;
    entered_at: Date | string;
    exited_at: Date | string;
    on_hold_ms: number | string;
  }>(sql`
    select stage_key, entered_at, exited_at, on_hold_ms from (
      select sh.stage_key, sh.entered_at, sh.exited_at, sh.on_hold_ms,
        row_number() over (partition by sh.stage_key order by sh.exited_at desc, sh.id desc) as n
      from stage_history sh
      where sh.exited_at is not null and sh.stage_key in (${sql.join(
        stageKeys.map((k) => sql`${k}`),
        sql`, `,
      )})
    ) ranked
    where n <= ${window}`);
  return [...rows].map((r) => ({
    stageKey: r.stage_key,
    enteredAt: asDate(r.entered_at),
    exitedAt: asDate(r.exited_at),
    onHoldMs: Number(r.on_hold_ms),
  }));
}

/** The newest "I need more time" per quote and stage. */
export async function listLatestTimeNotes(
  db: DbOrTx,
  quoteIds: readonly string[],
): Promise<{ quoteId: string; stageKey: string; lastAt: Date }[]> {
  if (quoteIds.length === 0) return [];
  const rows = await db
    .select({
      quoteId: quoteTimeNote.quoteId,
      stageKey: quoteTimeNote.stageKey,
      lastAt: sql<Date | string>`max(${quoteTimeNote.createdAt})`,
    })
    .from(quoteTimeNote)
    .where(inArray(quoteTimeNote.quoteId, [...quoteIds]))
    .groupBy(quoteTimeNote.quoteId, quoteTimeNote.stageKey);
  return rows.map((r) => ({ quoteId: r.quoteId, stageKey: r.stageKey, lastAt: asDate(r.lastAt) }));
}

/** A quote's notes, newest first, with who asked. */
export async function listQuoteTimeNotes(
  db: DbOrTx,
  quoteId: string,
): Promise<QuoteTimeNoteWithName[]> {
  const rows = await db
    .select({ note: quoteTimeNote, createdByName: appUser.displayName })
    .from(quoteTimeNote)
    .leftJoin(appUser, eq(appUser.id, quoteTimeNote.createdBy))
    .where(eq(quoteTimeNote.quoteId, quoteId))
    .orderBy(desc(quoteTimeNote.createdAt), desc(quoteTimeNote.id));
  return rows.map((r) => ({ ...r.note, createdByName: r.createdByName }));
}

/** Records one note (insert only). */
export async function insertQuoteTimeNote(
  db: DbOrTx,
  row: {
    quoteId: string;
    stageKey: string;
    reasonCode: string;
    note: string | null;
    newDate: string | null;
    createdBy: string;
    at: Date;
  },
): Promise<QuoteTimeNoteRow> {
  const [created] = await db
    .insert(quoteTimeNote)
    .values({
      quoteId: row.quoteId,
      stageKey: row.stageKey,
      reasonCode: row.reasonCode,
      note: row.note,
      newDate: row.newDate,
      createdBy: row.createdBy,
      createdAt: row.at,
      updatedAt: row.at,
    })
    .returning();
  return created!;
}

/** The newest note for one quote and stage (null when there is none). */
export async function latestTimeNoteFor(
  db: DbOrTx,
  quoteId: string,
  stageKey: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ at: quoteTimeNote.createdAt })
    .from(quoteTimeNote)
    .where(and(eq(quoteTimeNote.quoteId, quoteId), eq(quoteTimeNote.stageKey, stageKey)))
    .orderBy(desc(quoteTimeNote.createdAt))
    .limit(1);
  return row?.at ?? null;
}
