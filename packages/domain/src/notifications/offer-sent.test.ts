import { describe, expect, it } from 'vitest';

import {
  EMAIL_EVERYTHING_CANDIDATES,
  EMAIL_LOCKED_TYPES,
  NOTIFICATION_EVENTS,
  emailDefaultModes,
  emailDeliveryFor,
  emailPreferenceEvents,
  isEmailPreferenceType,
  notificationEvent,
  parseEmailDefaultModes,
} from './events';
import {
  OFFER_NOT_SENT_TYPE,
  OFFER_SENT_PROMPT_AFTER_DAYS_SEED,
  OFFER_SENT_PROMPT_MAX_SEED,
  canUndoOfferSent,
  offerNeedsSending,
  offerPromptDedupeKey,
  offerPromptDue,
  offerPromptText,
  offerSentDateError,
  offerSentSettings,
  offerSnoozeUntil,
  parseOfferSentPromptAfterDays,
  parseOfferSentPromptEnabled,
  parseOfferSentPromptMax,
  type OfferSentFacts,
} from './offer-sent';
import { notificationTaskTarget } from './task-links';
import { parseSettingValue, settingSpec } from '../config-admin/settings';

describe('FB-56 email_default_modes (which notices email)', () => {
  it('empty changes nothing: every type keeps its built-in email mode', () => {
    for (const e of NOTIFICATION_EVENTS) {
      expect(emailDeliveryFor(e.type, {})).toBe(e.email);
      expect(emailDeliveryFor(e.type)).toBe(e.email);
    }
    expect(emailPreferenceEvents({}).map((e) => e.type)).toEqual(
      NOTIFICATION_EVENTS.filter((e) => e.email !== 'none').map((e) => e.type),
    );
  });

  it('one entry changes only that type', () => {
    const before = NOTIFICATION_EVENTS.map((e) => [e.type, emailDeliveryFor(e.type)]);
    const overrides = parseEmailDefaultModes({ 'quote.part_submitted': 'immediate' });
    const after = NOTIFICATION_EVENTS.map((e) => [e.type, emailDeliveryFor(e.type, overrides)]);
    const changed = after.filter(([, m], i) => before[i]![1] !== m).map(([t]) => t);
    expect(changed).toEqual(['quote.part_submitted']);
    expect(isEmailPreferenceType('quote.part_submitted', overrides)).toBe(true);
    expect(isEmailPreferenceType('quote.part_submitted', {})).toBe(false);
  });

  it('turns an emailed type to in-app only', () => {
    const overrides = parseEmailDefaultModes({ 'comment.mention': 'none' });
    expect(notificationEvent('comment.mention')?.email).toBe('immediate');
    expect(emailDeliveryFor('comment.mention', overrides)).toBe('none');
    expect(isEmailPreferenceType('comment.mention', overrides)).toBe(false);
  });

  it('a locked (system) type cannot be forced either way, and the parse refuses it', () => {
    for (const type of EMAIL_LOCKED_TYPES) {
      const built = notificationEvent(type)?.email;
      expect(emailDeliveryFor(type, { [type]: 'none' })).toBe(built);
      expect(() => parseEmailDefaultModes({ [type]: 'none' })).toThrow(/system notice/i);
    }
  });

  it('a digest type keeps its digest', () => {
    const digest = NOTIFICATION_EVENTS.find((e) => e.email === 'daily_digest');
    expect(digest).toBeDefined();
    expect(emailDeliveryFor(digest!.type, { [digest!.type]: 'immediate' })).toBe('daily_digest');
    expect(() => parseEmailDefaultModes({ [digest!.type]: 'immediate' })).toThrow();
  });

  it('refuses unknown types, bad modes and non-objects; a malformed stored value means empty', () => {
    expect(() => parseEmailDefaultModes({ 'no.such.type': 'immediate' })).toThrow();
    expect(() => parseEmailDefaultModes({ 'comment.mention': 'daily_digest' })).toThrow();
    expect(() => parseEmailDefaultModes([])).toThrow();
    expect(() => parseEmailDefaultModes('x')).toThrow();
    expect(emailDefaultModes({ 'no.such.type': 'immediate' })).toEqual({});
    expect(emailDefaultModes(null)).toEqual({});
    expect(parseEmailDefaultModes({})).toEqual({});
  });

  it('is an Admin setting of kind json, and lists what "everything" would newly turn on', () => {
    expect(settingSpec('email_default_modes')).toMatchObject({ editor: 'json' });
    expect(parseSettingValue('email_default_modes', {})).toEqual({});
    expect(EMAIL_EVERYTHING_CANDIDATES).toContain('quote.part_submitted');
    expect(EMAIL_EVERYTHING_CANDIDATES).toContain(OFFER_NOT_SENT_TYPE);
    for (const t of EMAIL_EVERYTHING_CANDIDATES) {
      expect(EMAIL_LOCKED_TYPES.has(t)).toBe(false);
      expect(notificationEvent(t)?.email).toBe('none');
    }
  });
});

describe('FB-56 offer-sent settings', () => {
  it('seeds: off, 2 days, 2 reminders; anything but true is off', () => {
    expect(offerSentSettings({})).toEqual({
      enabled: false,
      afterDays: OFFER_SENT_PROMPT_AFTER_DAYS_SEED,
      max: OFFER_SENT_PROMPT_MAX_SEED,
    });
    expect(offerSentSettings({ enabled: 'true', afterDays: 0, max: 'x' })).toEqual({
      enabled: false,
      afterDays: 2,
      max: 2,
    });
    expect(offerSentSettings({ enabled: true, afterDays: 5, max: 3 })).toEqual({
      enabled: true,
      afterDays: 5,
      max: 3,
    });
  });

  it('parses only valid values', () => {
    expect(parseOfferSentPromptEnabled(false)).toBe(false);
    expect(() => parseOfferSentPromptEnabled('yes')).toThrow();
    expect(parseOfferSentPromptAfterDays(60)).toBe(60);
    expect(() => parseOfferSentPromptAfterDays(0)).toThrow();
    expect(() => parseOfferSentPromptAfterDays(61)).toThrow();
    expect(() => parseOfferSentPromptMax(1.5)).toThrow();
    expect(() => parseOfferSentPromptMax(11)).toThrow();
    for (const key of [
      'offer_sent_prompt_enabled',
      'offer_sent_prompt_after_days',
      'offer_sent_prompt_max',
    ]) {
      expect(settingSpec(key)).toBeDefined();
    }
  });
});

describe('FB-56 recording "Sent on <date>"', () => {
  // Thursday 2026-12-10, 15:00 Central.
  const now = new Date('2026-12-10T21:00:00Z');
  const letter = new Date('2026-12-07T16:00:00Z');

  it('accepts today and earlier dates back to the letter', () => {
    expect(offerSentDateError('2026-12-10', now, letter)).toBeNull();
    expect(offerSentDateError('2026-12-07', now, letter)).toBeNull();
  });

  it('refuses a future date, a date before the letter, and a malformed date', () => {
    expect(offerSentDateError('2026-12-11', now, letter)).toMatch(/future/);
    expect(offerSentDateError('2026-12-06', now, letter)).toMatch(/before its letter/);
    expect(offerSentDateError('12/10/2026', now, letter)).toMatch(/YYYY-MM-DD/);
    expect(offerSentDateError('2026-13-40', now, letter)).toMatch(/YYYY-MM-DD/);
  });

  it('"today" is the US Central day (late evening Central is still today)', () => {
    const lateCentral = new Date('2026-12-11T04:30:00Z'); // 22:30 Dec 10 Central
    expect(offerSentDateError('2026-12-11', lateCentral, null)).toMatch(/future/);
    expect(offerSentDateError('2026-12-10', lateCentral, null)).toBeNull();
  });

  it('undo: only the recorder, only the same Central day', () => {
    const base = { recordedBy: 'u1', recordedAt: new Date('2026-12-10T15:00:00Z'), actorId: 'u1' };
    expect(canUndoOfferSent({ ...base, now })).toBe(true);
    expect(canUndoOfferSent({ ...base, actorId: 'u2', now })).toBe(false);
    expect(canUndoOfferSent({ ...base, now: new Date('2026-12-11T15:00:00Z') })).toBe(false);
    expect(canUndoOfferSent({ ...base, recordedBy: null, now })).toBe(false);
  });

  it('"Not yet" snoozes by business days, skipping the weekend', () => {
    const thursday = new Date('2026-12-10T21:00:00Z');
    expect(offerSnoozeUntil(thursday, 2).toISOString()).toBe('2026-12-14T21:00:00.000Z'); // Monday
    expect(offerSnoozeUntil(thursday, 1).toISOString()).toBe('2026-12-11T21:00:00.000Z');
  });
});

describe('FB-56 the "have you sent the offer?" prompt', () => {
  const on = { enabled: true, afterDays: 2, max: 2 };
  const facts = (over: Partial<OfferSentFacts> = {}): OfferSentFacts => ({
    status: 'active',
    stageKey: 'CUSTOMER_DECISION',
    letterAt: new Date('2026-12-07T16:00:00Z'), // Monday
    offerSentAt: null,
    snoozedUntil: null,
    validityUntil: '2027-01-06',
    ...over,
  });
  const thursday = new Date('2026-12-10T16:00:00Z');

  it('off sends nothing, whatever the facts', () => {
    expect(
      offerPromptDue({
        settings: { ...on, enabled: false },
        facts: facts(),
        prior: null,
        now: thursday,
      }),
    ).toMatchObject({ due: false, reason: 'off' });
  });

  it('due once the letter is afterDays business days old', () => {
    expect(offerPromptDue({ settings: on, facts: facts(), prior: null, now: thursday })).toEqual({
      due: true,
      round: 1,
      businessDays: 3,
    });
    expect(
      offerPromptDue({
        settings: on,
        facts: facts(),
        prior: null,
        now: new Date('2026-12-08T16:00:00Z'),
      }),
    ).toMatchObject({ due: false, reason: 'too_soon' });
  });

  it('not needed once sent, closed, lapsed, without a letter or past Customer Decision', () => {
    for (const f of [
      facts({ offerSentAt: new Date('2026-12-08T18:00:00Z') }),
      facts({ status: 'closed' }),
      facts({ letterAt: null }),
      facts({ stageKey: 'COMMIT_HANDOFF' }),
      // The offer's validity ended yesterday (US Central): it lapsed and drops out.
      facts({ validityUntil: '2026-12-09' }),
    ]) {
      expect(offerNeedsSending(f, '2026-12-10')).toBe(false);
      expect(offerPromptDue({ settings: on, facts: f, prior: null, now: thursday })).toMatchObject({
        due: false,
        reason: 'not_needed',
      });
    }
  });

  it('a snooze holds it back until it passes', () => {
    const f = facts({ snoozedUntil: new Date('2026-12-11T16:00:00Z') });
    expect(offerPromptDue({ settings: on, facts: f, prior: null, now: thursday })).toMatchObject({
      reason: 'snoozed',
    });
    expect(
      offerPromptDue({
        settings: on,
        facts: f,
        prior: null,
        now: new Date('2026-12-11T17:00:00Z'),
      }),
    ).toMatchObject({ due: true });
  });

  it('repeats after afterDays business days, up to max', () => {
    const lastAt = new Date('2026-12-09T16:00:00Z');
    expect(
      offerPromptDue({ settings: on, facts: facts(), prior: { count: 1, lastAt }, now: thursday }),
    ).toMatchObject({ due: false, reason: 'repeat_wait' });
    expect(
      offerPromptDue({
        settings: on,
        facts: facts(),
        prior: { count: 1, lastAt },
        now: new Date('2026-12-11T16:00:00Z'),
      }),
    ).toMatchObject({ due: true, round: 2 });
    expect(
      offerPromptDue({
        settings: on,
        facts: facts(),
        prior: { count: 2, lastAt },
        now: new Date('2026-12-21T16:00:00Z'),
      }),
    ).toMatchObject({ due: false, reason: 'max_reached' });
  });

  it('words, dedupe key, catalogue entry and deep link', () => {
    const text = offerPromptText({
      quoteNumber: 'CCQ-2099-00001',
      letterAt: new Date('2026-12-07T16:00:00Z'),
      round: 1,
      max: 2,
    });
    expect(text.title).toBe('CCQ-2099-00001: have you sent the offer?');
    expect(text.body).toContain(
      'We saw an offer was generated on Dec 7, 2026. Have you emailed it?',
    );
    expect(text.body).toContain('Reminder 1 of 2.');
    expect(offerPromptDedupeKey('q', 'l', 2)).toBe('quote.offer_not_sent:q:l:2');
    expect(notificationEvent(OFFER_NOT_SENT_TYPE)).toMatchObject({ email: 'none' });
    expect(notificationTaskTarget(OFFER_NOT_SENT_TYPE)).toBeDefined();
  });
});
