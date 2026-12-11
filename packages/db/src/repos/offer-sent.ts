import { sql } from 'drizzle-orm';

import type { DbOrTx } from '../client';

// FB-56 (N1210-18): what the "Offers to send" block and the offer-sent prompt read. Reads only; whether
// a quote is due and the words are the domain's (`packages/domain/src/notifications/offer-sent.ts`).

/** An open quote with a generated offer letter for its current version and no "Sent" recorded. */
export interface OfferToSendRow {
  quoteId: string;
  quoteNumber: string;
  kamUserId: string;
  account: string;
  stageKey: string;
  status: string;
  /** The latest letter for the quote's current version. */
  letterId: string;
  letterAt: Date;
  /** The first letter's generation time (a send cannot be dated before it). */
  firstLetterAt: Date;
  snoozedUntil: Date | null;
  validityUntil: string | null;
}

const asDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const asDateOrNull = (v: unknown): Date | null =>
  v === null || v === undefined ? null : asDate(v);

/**
 * Quotes waiting for the customer (Customer Decision, not closed, the offer not past its validity) whose
 * current version has an offer letter and whose offer is not recorded as sent, oldest letter first.
 * `today` is the caller's US Central date (YYYY-MM-DD; the app's clock, not the database's).
 * `kamUserId` narrows to one KAM's quotes (the landing block, read with the KAM's own RLS); without it
 * every quote (the job: system context).
 */
export async function listOffersToSend(
  db: DbOrTx,
  opts: { today: string; kamUserId?: string },
): Promise<OfferToSendRow[]> {
  const { today, kamUserId } = opts;
  const rows = await db.execute<{
    quote_id: string;
    quote_number: string;
    kam_user_id: string;
    account: string;
    stage_key: string;
    status: string;
    letter_id: string;
    letter_at: Date | string;
    first_letter_at: Date | string;
    snoozed_until: Date | string | null;
    validity_until: string | null;
  }>(sql`
    select q.id as quote_id, q.quote_number, q.kam_user_id,
      coalesce(c.name, 'Unknown customer') as account, q.stage_key, q.status,
      ol.id as letter_id, ol.generated_at as letter_at, fl.first_at as first_letter_at,
      q.offer_prompt_snoozed_until as snoozed_until,
      to_char(q.validity_until, 'YYYY-MM-DD') as validity_until
    from quote q
    left join customer c on c.id = q.customer_id
    join lateral (
      select o.id, o.generated_at from offer_letter o
      where o.quote_id = q.id and o.quote_version = q.version
      order by o.generated_at desc, o.letter_no desc limit 1
    ) ol on true
    join lateral (
      select min(o.generated_at) as first_at from offer_letter o where o.quote_id = q.id
    ) fl on true
    where q.stage_key = 'CUSTOMER_DECISION' and q.status <> 'closed' and q.offer_sent_at is null
      -- A lapsed offer drops out (valid until today, US Central, is still open; as capacity-load.ts).
      and (q.validity_until is null or q.validity_until >= ${today}::date)
      ${kamUserId ? sql`and q.kam_user_id = ${kamUserId}` : sql``}
    order by ol.generated_at, q.quote_number`);
  return [...rows].map((r) => ({
    quoteId: r.quote_id,
    quoteNumber: r.quote_number,
    kamUserId: r.kam_user_id,
    account: r.account,
    stageKey: r.stage_key,
    status: r.status,
    letterId: r.letter_id,
    letterAt: asDate(r.letter_at),
    firstLetterAt: asDate(r.first_letter_at),
    snoozedUntil: asDateOrNull(r.snoozed_until),
    validityUntil: r.validity_until,
  }));
}

/** The first offer letter's generation time for a quote (any version), or null with none. */
export async function firstOfferLetterAt(db: DbOrTx, quoteId: string): Promise<Date | null> {
  const rows = await db.execute<{ first_at: Date | string | null }>(sql`
    select min(generated_at) as first_at from offer_letter where quote_id = ${quoteId}::uuid`);
  return asDateOrNull([...rows][0]?.first_at ?? null);
}
