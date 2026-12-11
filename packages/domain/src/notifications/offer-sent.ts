import { businessDaysBetween } from '../engineering/queue';
import { DomainError } from '../errors';
import { proposalCalendarDate } from '../final-review/release';

/**
 * FB-56 (N1210-18; Dec 10 Final Review walkthrough and the Notifications call, provisional and switched
 * off): "we saw an offer was generated on <date>. Have you emailed it?" Once an offer letter is generated,
 * the KAM records **Sent on <date>** or **Not yet** (which snoozes the prompt). A daily job reminds the KAM
 * in-app `offer_sent_prompt_after_days` business days after the letter, at most `offer_sent_prompt_max`
 * times. Nothing here is sent outside QuoteFlow, and the customer's reply is not tracked (G5 records it).
 *
 * Pure: the API loads the quote, the letter and the settings, and writes the rows.
 */

export const OFFER_NOT_SENT_TYPE = 'quote.offer_not_sent';

export const OFFER_SENT_PROMPT_ENABLED_SETTING = 'offer_sent_prompt_enabled';
export const OFFER_SENT_PROMPT_AFTER_DAYS_SETTING = 'offer_sent_prompt_after_days';
export const OFFER_SENT_PROMPT_MAX_SETTING = 'offer_sent_prompt_max';

/** Placeholders (Bailey Schmitt sets them): two business days after the letter, twice at most. */
export const OFFER_SENT_PROMPT_AFTER_DAYS_SEED = 2;
export const OFFER_SENT_PROMPT_MAX_SEED = 2;
export const OFFER_SENT_DAYS_MAX = 60;
export const OFFER_SENT_PROMPT_MAX_MAX = 10;
/** `quote.offer_sent_note`: what the KAM did, in a line. */
export const OFFER_SENT_NOTE_MAX = 300;

const wholeNumber = (key: string, value: unknown, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DomainError('INVALID_CONFIG', `${key} must be a whole number from ${min} to ${max}`);
  }
  return value;
};

export function parseOfferSentPromptEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new DomainError(
      'INVALID_CONFIG',
      `${OFFER_SENT_PROMPT_ENABLED_SETTING} must be true or false`,
    );
  }
  return value;
}

export const parseOfferSentPromptAfterDays = (value: unknown): number =>
  wholeNumber(OFFER_SENT_PROMPT_AFTER_DAYS_SETTING, value, 1, OFFER_SENT_DAYS_MAX);

export const parseOfferSentPromptMax = (value: unknown): number =>
  wholeNumber(OFFER_SENT_PROMPT_MAX_SETTING, value, 1, OFFER_SENT_PROMPT_MAX_MAX);

export interface OfferSentSettings {
  enabled: boolean;
  afterDays: number;
  max: number;
}

const orSeed = <T>(parse: (v: unknown) => T, value: unknown, seed: T): T => {
  if (value === undefined || value === null) return seed;
  try {
    return parse(value);
  } catch {
    return seed;
  }
};

/** Anything but `true` leaves the prompt off; a missing or malformed number falls back to its seed. */
export function offerSentSettings(raw: {
  enabled?: unknown;
  afterDays?: unknown;
  max?: unknown;
}): OfferSentSettings {
  return {
    enabled: raw.enabled === true,
    afterDays: orSeed(
      parseOfferSentPromptAfterDays,
      raw.afterDays,
      OFFER_SENT_PROMPT_AFTER_DAYS_SEED,
    ),
    max: orSeed(parseOfferSentPromptMax, raw.max, OFFER_SENT_PROMPT_MAX_SEED),
  };
}

// ── Recording it ─────────────────────────────────────────────────────────────────────────────────

/**
 * Checks "Sent on <date>": a `YYYY-MM-DD` that is today (US Central) or earlier, never in the future,
 * and not before the letter was generated (a send cannot precede the letter).
 */
export function offerSentDateError(
  sentOn: string,
  now: Date,
  firstLetterAt: Date | null,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sentOn) || Number.isNaN(Date.parse(`${sentOn}T12:00:00Z`))) {
    return 'Give the date the offer was sent (YYYY-MM-DD).';
  }
  if (sentOn > proposalCalendarDate(now))
    return 'The date the offer was sent cannot be in the future.';
  if (firstLetterAt && sentOn < proposalCalendarDate(firstLetterAt)) {
    return 'The offer cannot have been sent before its letter was generated.';
  }
  return null;
}

/** A recorded "Sent" may be undone by the person who recorded it, on the same US Central day only. */
export function canUndoOfferSent(input: {
  recordedBy: string | null;
  recordedAt: Date | null;
  actorId: string;
  now: Date;
}): boolean {
  return (
    input.recordedBy !== null &&
    input.recordedBy === input.actorId &&
    input.recordedAt !== null &&
    proposalCalendarDate(input.recordedAt) === proposalCalendarDate(input.now)
  );
}

/** "Not yet" snoozes the prompt for `afterDays` business days from now (as a calendar instant). */
export function offerSnoozeUntil(now: Date, afterDays: number): Date {
  let at = new Date(now.getTime());
  let added = 0;
  while (added < afterDays) {
    at = new Date(at.getTime() + 86_400_000);
    const day = new Date(`${proposalCalendarDate(at)}T12:00:00Z`).getUTCDay();
    if (day !== 0 && day !== 6) added += 1;
  }
  return at;
}

// ── The prompt ───────────────────────────────────────────────────────────────────────────────────

/** A quote with a generated letter, as the job and the landing block read it. */
export interface OfferSentFacts {
  /** 'active', 'on_hold' or 'closed'. */
  status: string;
  /** The quote's stage (the offer is waiting for the customer at Customer Decision). */
  stageKey: string;
  /** The latest letter's generation time for the quote's current version; null = no letter. */
  letterAt: Date | null;
  offerSentAt: Date | null;
  snoozedUntil: Date | null;
  /** The offer's validity date (YYYY-MM-DD, US Central); null = none set. Past it, the offer lapsed. */
  validityUntil: string | null;
}

export const OFFER_TO_SEND_STAGE_KEY = 'CUSTOMER_DECISION';

/**
 * The quote still needs its offer recorded as sent: a letter exists, nothing is recorded, the quote is
 * open and waiting for the customer, and the offer has not lapsed (closed, expired and later stages
 * drop out). `today` is the US Central calendar date; an offer valid until today is still open, as the
 * capacity-by-line table counts it.
 */
export function offerNeedsSending(f: OfferSentFacts, today: string): boolean {
  return (
    f.letterAt !== null &&
    f.offerSentAt === null &&
    f.status !== 'closed' &&
    f.stageKey === OFFER_TO_SEND_STAGE_KEY &&
    (f.validityUntil === null || f.validityUntil >= today)
  );
}

export type OfferPromptSkip =
  'off' | 'not_needed' | 'snoozed' | 'too_soon' | 'repeat_wait' | 'max_reached';

export type OfferPromptDecision =
  | { due: true; round: number; businessDays: number }
  | { due: false; reason: OfferPromptSkip; businessDays: number };

/**
 * Due when the switch is on, the offer still needs sending, it is not snoozed, the letter is at least
 * `afterDays` business days old, fewer than `max` prompts went out for this letter, and the last one was
 * at least `afterDays` business days ago.
 */
export function offerPromptDue(input: {
  settings: OfferSentSettings;
  facts: OfferSentFacts;
  prior: { count: number; lastAt: Date | null } | null;
  now: Date;
}): OfferPromptDecision {
  const { settings, facts, now } = input;
  const businessDays = facts.letterAt ? businessDaysBetween(facts.letterAt, now) : 0;
  const skip = (reason: OfferPromptSkip): OfferPromptDecision => ({
    due: false,
    reason,
    businessDays,
  });
  if (!settings.enabled) return skip('off');
  if (!offerNeedsSending(facts, proposalCalendarDate(now))) return skip('not_needed');
  if (facts.snoozedUntil && facts.snoozedUntil.getTime() > now.getTime()) return skip('snoozed');
  if (businessDays < settings.afterDays) return skip('too_soon');
  const count = input.prior?.count ?? 0;
  if (count >= settings.max) return skip('max_reached');
  if (
    count > 0 &&
    input.prior?.lastAt &&
    businessDaysBetween(input.prior.lastAt, now) < settings.afterDays
  ) {
    return skip('repeat_wait');
  }
  return { due: true, round: count + 1, businessDays };
}

const dateLabel = (at: Date) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Chicago' }).format(at);

/** "We saw an offer was generated on Dec 1, 2026. Have you emailed it?" (Bailey's words). */
export function offerPromptText(input: {
  quoteNumber: string;
  letterAt: Date;
  round: number;
  max: number;
}): { title: string; body: string } {
  return {
    title: `${input.quoteNumber}: have you sent the offer?`,
    body: `We saw an offer was generated on ${dateLabel(input.letterAt)}. Have you emailed it? Record "Sent" or "Not yet" from My quotes. Reminder ${input.round} of ${input.max}.`,
  };
}

/** One prompt per round of a letter: a re-run the same day writes nothing twice. */
export const offerPromptDedupeKey = (quoteId: string, letterId: string, round: number) =>
  `${OFFER_NOT_SENT_TYPE}:${quoteId}:${letterId}:${round}`;
