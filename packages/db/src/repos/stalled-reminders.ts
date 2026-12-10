import { sql } from 'drizzle-orm';

import type { DbOrTx } from '../client';

// FB-47 (N1208-07): what the stalled-item reminder job reads. Reads only; which quotes are due, who is
// told and the words are the domain's (`packages/domain/src/notifications/stalled.ts`).

/** An open quote and its current stay in its stage (the open `stage_history` row). */
export interface StalledCandidate {
  quoteId: string;
  quoteNumber: string;
  stageKey: string;
  stayId: string;
  enteredAt: Date;
}

const asDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

/**
 * Every active quote (not on hold, not closed) with its open stay in its current stage. A quote with no
 * open stay for its stage is left out: its time in stage is not known, so it is never reminded about.
 * System context only (the job reads every quote).
 */
export async function listStalledReminderCandidates(db: DbOrTx): Promise<StalledCandidate[]> {
  const rows = await db.execute<{
    quote_id: string;
    quote_number: string;
    stage_key: string;
    stay_id: string;
    entered_at: Date | string;
  }>(sql`
    select q.id as quote_id, q.quote_number, q.stage_key, st.id as stay_id, st.entered_at
    from quote q
    join lateral (
      select sh.id, sh.entered_at from stage_history sh
      where sh.quote_id = q.id and sh.exited_at is null and sh.stage_key = q.stage_key
      order by sh.entered_at desc, sh.id desc limit 1
    ) st on true
    where q.status = 'active'
    order by q.quote_number`);
  return [...rows].map((r) => ({
    quoteId: r.quote_id,
    quoteNumber: r.quote_number,
    stageKey: r.stage_key,
    stayId: r.stay_id,
    enteredAt: asDate(r.entered_at),
  }));
}

/** The reminders already sent for one quote's stay: how many rounds, and when the last one went out. */
export interface StalledReminderHistory {
  quoteId: string;
  stayId: string;
  count: number;
  lastAt: Date | null;
}

/**
 * The reminder rounds already written for these quotes, per stay, read back from the in-app rows of
 * `type` (their payload carries `stayId` and `round`). System context only.
 */
export async function listStalledReminderHistory(
  db: DbOrTx,
  type: string,
  quoteIds: readonly string[],
): Promise<StalledReminderHistory[]> {
  if (quoteIds.length === 0) return [];
  const rows = await db.execute<{
    quote_id: string;
    stay_id: string;
    rounds: number | string;
    last_at: Date | string | null;
  }>(sql`
    select n.quote_id, n.payload->>'stayId' as stay_id,
      count(distinct n.payload->>'round') as rounds, max(n.created_at) as last_at
    from notification n
    where n.type = ${type} and n.channel = 'in_app'
      and n.quote_id in (${sql.join(
        quoteIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and n.payload ? 'stayId'
    group by n.quote_id, n.payload->>'stayId'`);
  return [...rows].map((r) => ({
    quoteId: r.quote_id,
    stayId: r.stay_id,
    count: Number(r.rounds),
    lastAt: r.last_at === null ? null : asDate(r.last_at),
  }));
}
