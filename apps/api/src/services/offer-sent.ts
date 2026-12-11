import {
  OFFER_SENT_PROBLEM_CODES,
  type OfferLetterResponse,
  type OfferSentResponse,
  type RecordOfferSentBody,
} from '@ccq/contracts';
import type { Tx } from '@ccq/db';
import {
  findUserById,
  firstOfferLetterAt,
  getQuoteByNumber,
  getSetting,
  loadQuoteState,
  updateQuote,
} from '@ccq/db/repos';
import {
  OFFER_SENT_PROMPT_AFTER_DAYS_SETTING,
  OFFER_SENT_PROMPT_ENABLED_SETTING,
  OFFER_SENT_PROMPT_MAX_SETTING,
  can,
  canUndoOfferSent,
  offerSentDateError,
  offerSentSettings,
  offerSnoozeUntil,
  proposalCalendarDate,
  type Actor,
  type OfferSentSettings,
} from '@ccq/domain';

import { ServiceProblem } from './problem';
import { recordAudit, type AuditMeta } from '../plugins/audit';

/**
 * FB-56 (N1210-18; provisional, `offer_sent_prompt_enabled` seeded off): "Have you sent the offer?". The
 * quote's KAM, or any role that may edit its commercial terms (`terms.edit`: no new permission), records
 * **Sent on <date>** (today or earlier, never in the future) or **Not yet** (stores nothing on the record;
 * holds the prompt back `offer_sent_prompt_after_days` business days). The recorder may undo "Sent" the
 * same day. Every change is audited. Nothing is sent outside QuoteFlow; the customer's reply is G5's.
 *
 * The commercial-terms lock (after Final Review) does not apply: recording the send is after the offer.
 * Off: the route answers 409 and the card and the landing block are as before.
 */

export class OfferSentError extends ServiceProblem {
  override name = 'OfferSentError';
}

export const loadOfferSentSettings = async (tx: Tx): Promise<OfferSentSettings> =>
  offerSentSettings({
    enabled: await getSetting(tx, OFFER_SENT_PROMPT_ENABLED_SETTING),
    afterDays: await getSetting(tx, OFFER_SENT_PROMPT_AFTER_DAYS_SETTING),
    max: await getSetting(tx, OFFER_SENT_PROMPT_MAX_SETTING),
  });

/** "Sent on <date>" is stored as noon US Central of that day (the date is what matters). */
const storedSentAt = (ymd: string) => new Date(`${ymd}T18:00:00Z`);

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function load(tx: Tx, actor: Actor, quoteNumber: string) {
  const q = await getQuoteByNumber(tx, quoteNumber);
  if (!q) {
    throw new OfferSentError(404, OFFER_SENT_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
  }
  const state = (await loadQuoteState(tx, q.id))!;
  if (!can(actor, 'terms.edit', state)) {
    throw new OfferSentError(403, 'forbidden', 'Requires terms.edit on this quote');
  }
  if (!(await loadOfferSentSettings(tx)).enabled) {
    throw new OfferSentError(
      409,
      OFFER_SENT_PROBLEM_CODES.off,
      'Recording whether the offer was sent is switched off',
    );
  }
  return { q, state };
}

const response = (
  quoteNumber: string,
  q: {
    offerSentAt: Date | null;
    offerSentNote: string | null;
    offerPromptSnoozedUntil: Date | null;
  },
): OfferSentResponse => ({
  quoteNumber,
  sentOn: q.offerSentAt ? proposalCalendarDate(q.offerSentAt) : null,
  note: q.offerSentNote,
  snoozedUntil: iso(q.offerPromptSnoozedUntil),
});

/** POST /quotes/:qn/offer-sent: "Sent on <date>" or "Not yet". */
export async function recordOfferSent(
  tx: Tx,
  actor: Actor,
  quoteNumber: string,
  body: RecordOfferSentBody,
  meta: AuditMeta,
  now: Date,
): Promise<OfferSentResponse> {
  const { q } = await load(tx, actor, quoteNumber);
  const firstLetter = await firstOfferLetterAt(tx, q.id);
  if (!firstLetter) {
    throw new OfferSentError(
      409,
      OFFER_SENT_PROBLEM_CODES.noLetter,
      'No offer letter has been generated for this quote yet',
    );
  }
  const before = response(quoteNumber, q);
  if (body.action === 'not_yet') {
    const settings = await loadOfferSentSettings(tx);
    const until = offerSnoozeUntil(now, settings.afterDays);
    const updated = (await updateQuote(tx, q.id, {
      offerPromptSnoozedUntil: until,
      updatedAt: now,
    }))!;
    await recordAudit(tx, actor, meta, {
      at: now,
      action: 'update',
      entity: 'offer_sent',
      entityId: q.id,
      quoteId: q.id,
      before,
      after: { answer: 'not_yet', snoozedUntil: until.toISOString() },
    });
    return response(quoteNumber, updated);
  }
  const error = offerSentDateError(body.sentOn, now, firstLetter);
  if (error) throw new OfferSentError(422, OFFER_SENT_PROBLEM_CODES.badDate, error);
  const note = body.note?.trim() || null;
  const updated = (await updateQuote(tx, q.id, {
    offerSentAt: storedSentAt(body.sentOn),
    offerSentNote: note,
    offerSentBy: actor.userId,
    offerSentRecordedAt: now,
    offerPromptSnoozedUntil: null,
    updatedAt: now,
  }))!;
  await recordAudit(tx, actor, meta, {
    at: now,
    action: 'update',
    entity: 'offer_sent',
    entityId: q.id,
    quoteId: q.id,
    before,
    after: { answer: 'sent', sentOn: body.sentOn, note },
  });
  return response(quoteNumber, updated);
}

/** DELETE /quotes/:qn/offer-sent: the recorder undoes "Sent" on the same day. */
export async function undoOfferSent(
  tx: Tx,
  actor: Actor,
  quoteNumber: string,
  meta: AuditMeta,
  now: Date,
): Promise<OfferSentResponse> {
  const { q } = await load(tx, actor, quoteNumber);
  if (!q.offerSentAt) {
    throw new OfferSentError(
      409,
      OFFER_SENT_PROBLEM_CODES.notRecorded,
      'The offer is not recorded as sent',
    );
  }
  if (
    !canUndoOfferSent({
      recordedBy: q.offerSentBy,
      recordedAt: q.offerSentRecordedAt,
      actorId: actor.userId,
      now,
    })
  ) {
    throw new OfferSentError(
      409,
      OFFER_SENT_PROBLEM_CODES.undoNotAllowed,
      'Only the person who recorded it may undo it, on the same day',
    );
  }
  const before = response(quoteNumber, q);
  const updated = (await updateQuote(tx, q.id, {
    offerSentAt: null,
    offerSentNote: null,
    offerSentBy: null,
    offerSentRecordedAt: null,
    updatedAt: now,
  }))!;
  await recordAudit(tx, actor, meta, {
    at: now,
    action: 'update',
    entity: 'offer_sent',
    entityId: q.id,
    quoteId: q.id,
    before,
    after: { answer: 'undone' },
  });
  return response(quoteNumber, updated);
}

/** The offer letter card's "Sent on" line, or undefined while the prompt is switched off. */
export async function offerSentView(
  tx: Tx,
  actor: Actor,
  quote: {
    id: string;
    offerSentAt: Date | null;
    offerSentNote: string | null;
    offerSentBy: string | null;
    offerSentRecordedAt: Date | null;
  },
  state: Parameters<typeof can>[2],
  hasLetter: boolean,
  now: Date,
): Promise<OfferLetterResponse['offerSent']> {
  if (!(await loadOfferSentSettings(tx)).enabled) return undefined;
  return {
    sentOn: quote.offerSentAt ? proposalCalendarDate(quote.offerSentAt) : null,
    note: quote.offerSentNote,
    recordedByName: quote.offerSentBy
      ? ((await findUserById(tx, quote.offerSentBy))?.displayName ?? null)
      : null,
    canUndo:
      quote.offerSentAt !== null &&
      canUndoOfferSent({
        recordedBy: quote.offerSentBy,
        recordedAt: quote.offerSentRecordedAt,
        actorId: actor.userId,
        now,
      }),
    mayRecord: hasLetter && can(actor, 'terms.edit', state),
  };
}
