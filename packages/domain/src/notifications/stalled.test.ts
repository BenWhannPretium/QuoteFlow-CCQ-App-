import { describe, expect, it } from 'vitest';

import { emailDeliveryFor, notificationEvent } from './events';
import {
  STALLED_REMINDER_AFTER_DAYS_SEED,
  STALLED_REMINDER_TYPE,
  canActParty,
  parseStalledReminderAfterDays,
  parseStalledReminderHour,
  parseStalledReminderMax,
  parseStalledReminderRepeatDays,
  parseStalledRemindersEnabled,
  stalledNextStep,
  stalledReminderDedupeKey,
  stalledReminderDue,
  stalledReminderRecipients,
  stalledReminderSettings,
  stalledReminderText,
  stalledRunDay,
  stalledThresholdReached,
  type PriorReminders,
  type StalledContext,
  type StalledReminderSettings,
  type StalledStay,
} from './stalled';
import { notificationTaskTarget } from './task-links';
import { parseSettingValue, settingSpec } from '../config-admin/settings';
import type { QuoteId, UserId } from '../types/ids';
import type { QuoteState } from '../types/quote';
import { hybridConfig } from '../workflow/seeds/hybrid';

/**
 * FB-47 (N1208-07): reminders for stalled items. Times are US Central business days: 2026-12-07 is a
 * Monday, so 15:00Z is 09:00 Central.
 */
const MON = new Date('2026-12-07T15:00:00Z');
const day = (n: number) => new Date(MON.getTime() + n * 86_400_000);
const FRI = day(4);
const NEXT_MON = day(7);

const ON: StalledReminderSettings = {
  ...stalledReminderSettings({}),
  enabled: true,
};
const ctx: StalledContext = {
  npiAssignmentEnabled: false,
  leadIds: { engineering: new Set(['user-englead']), pricing: new Set(['user-pricinglead']) },
  backupAssigners: [],
};

const quote = (
  over: Partial<QuoteState> = {},
  fields: Record<string, unknown> = {},
): QuoteState => ({
  id: 'q-1' as QuoteId,
  stageKey: 'ENG_REVIEW',
  status: 'active',
  version: 1,
  kamUserId: 'user-kam' as UserId,
  assignedEngineerId: null,
  assignedSchedulerId: null,
  assignedPricerId: null,
  engSubmittedAt: null,
  capacitySubmittedAt: null,
  pricingSubmittedAt: null,
  fields: { submitted_at: MON, ...fields },
  holds: [],
  decisions: [],
  ...over,
});
const stay = (stageKey = 'ENG_REVIEW', enteredAt = MON, id = 'stay-1'): StalledStay => ({
  id,
  stageKey,
  enteredAt,
});
const stepOf = (q: QuoteState) => stalledNextStep(hybridConfig, q, ctx);
const due = (
  q: QuoteState,
  now: Date,
  opts: { settings?: StalledReminderSettings; prior?: PriorReminders | null; s?: StalledStay } = {},
) =>
  stalledReminderDue({
    settings: opts.settings ?? ON,
    step: stepOf(q).step,
    stay: opts.s ?? stay(q.stageKey),
    prior: opts.prior ?? null,
    now,
  });
const recipients = (q: QuoteState) => stalledReminderRecipients(hybridConfig, q, stepOf(q), ctx);

describe('the settings', () => {
  it('are seeded off with placeholder days for every working stage', () => {
    const seed = stalledReminderSettings({});
    expect(seed).toEqual({
      enabled: false,
      afterDays: STALLED_REMINDER_AFTER_DAYS_SEED,
      repeatDays: 3,
      max: 3,
      hourCentral: 6,
    });
    const working = hybridConfig.stages.filter((s) => !s.terminal).map((s) => s.key);
    expect(Object.keys(STALLED_REMINDER_AFTER_DAYS_SEED).sort()).toEqual(working.sort());
  });

  it('only true switches reminders on; a malformed number falls back to its seed', () => {
    expect(stalledReminderSettings({ enabled: 'true' }).enabled).toBe(false);
    expect(stalledReminderSettings({ enabled: 1 }).enabled).toBe(false);
    expect(stalledReminderSettings({ enabled: true }).enabled).toBe(true);
    expect(
      stalledReminderSettings({ repeatDays: 0, max: 'x', hourCentral: 24, afterDays: [] }),
    ).toMatchObject({
      repeatDays: 3,
      max: 3,
      hourCentral: 6,
      afterDays: STALLED_REMINDER_AFTER_DAYS_SEED,
    });
    expect(stalledReminderSettings({ afterDays: { QUOTING: 2 }, max: 5 })).toMatchObject({
      afterDays: { QUOTING: 2 },
      max: 5,
    });
  });

  it('the parsers refuse what the job could not run on', () => {
    expect(() => parseStalledRemindersEnabled('yes')).toThrow(/true or false/);
    expect(() => parseStalledReminderAfterDays({ QUOTING: 0 })).toThrow(/1 to 120/);
    expect(() => parseStalledReminderAfterDays({ quoting: 2 })).toThrow(/stage key/);
    expect(() => parseStalledReminderAfterDays([2])).toThrow(/stage keys/);
    expect(parseStalledReminderAfterDays({})).toEqual({});
    expect(() => parseStalledReminderRepeatDays(0)).toThrow();
    expect(() => parseStalledReminderMax(21)).toThrow();
    expect(() => parseStalledReminderHour(-1)).toThrow();
    expect(parseStalledReminderHour(0)).toBe(0);
  });

  it('the Admin console edits each one with its own editor, in Notifications', () => {
    expect(settingSpec('stalled_reminders_enabled')).toMatchObject({
      group: 'notifications',
      editor: 'boolean',
    });
    expect(settingSpec('stalled_reminder_after_days')).toMatchObject({ editor: 'numberMap' });
    for (const key of [
      'stalled_reminder_repeat_days',
      'stalled_reminder_max',
      'stalled_reminder_hour_central',
    ]) {
      expect(settingSpec(key), key).toMatchObject({ group: 'notifications', editor: 'integer' });
    }
    expect(() => parseSettingValue('stalled_reminders_enabled', null)).toThrow();
    expect(parseSettingValue('stalled_reminder_after_days', { INTAKE: 1 })).toEqual({ INTAKE: 1 });
  });

  it('runs once a day from the configured hour (US Central)', () => {
    // 11:00Z is 05:00 Central, 12:00Z is 06:00.
    expect(stalledRunDay(new Date('2026-12-07T11:00:00Z'), 6)).toBeNull();
    expect(stalledRunDay(new Date('2026-12-07T12:00:00Z'), 6)).toBe('2026-12-07');
    expect(stalledRunDay(new Date('2026-12-08T05:30:00Z'), 6)).toBe('2026-12-07');
    expect(stalledRunDay(new Date('2026-12-08T06:00:00Z'), 0)).toBe('2026-12-08');
  });
});

describe('the catalogue', () => {
  it('is one in-app type that opens the quote and is never emailed', () => {
    expect(notificationEvent(STALLED_REMINDER_TYPE)).toMatchObject({ email: 'none' });
    expect(emailDeliveryFor(STALLED_REMINDER_TYPE)).toBe('none');
    expect(notificationTaskTarget(STALLED_REMINDER_TYPE)).toMatchObject({
      kind: 'quote',
      tab: null,
      anchor: null,
    });
  });
});

describe('when a quote is due', () => {
  const assigned = quote({ assignedEngineerId: 'user-eng' as UserId });

  it('due at the threshold, not the business day before', () => {
    // Engineering's placeholder is 7 business days: Monday → the Wednesday after next.
    expect(due(assigned, day(8))).toMatchObject({
      due: false,
      reason: 'too_soon',
      businessDays: 6,
    });
    expect(due(assigned, day(9))).toEqual({ due: true, round: 1, businessDays: 7 });
  });

  it('counts business days across a weekend', () => {
    const q = quote({ stageKey: 'QUOTING', assignedPricerId: 'user-pricer' as UserId });
    const settings = { ...ON, afterDays: { QUOTING: 1 } };
    // Friday → Monday is one business day; Saturday and Sunday do not count.
    expect(due(q, day(5), { settings, s: stay('QUOTING', FRI) }).due).toBe(false);
    expect(due(q, day(6), { settings, s: stay('QUOTING', FRI) }).due).toBe(false);
    expect(due(q, NEXT_MON, { settings, s: stay('QUOTING', FRI) })).toEqual({
      due: true,
      round: 1,
      businessDays: 1,
    });
    expect(stalledThresholdReached(settings, stay('QUOTING', FRI), day(6))).toBe(false);
    expect(stalledThresholdReached(settings, stay('QUOTING', FRI), NEXT_MON)).toBe(true);
  });

  it('on hold, closed and waiting-on-customer quotes are never due', () => {
    const late = day(60);
    expect(due(quote({ status: 'on_hold' }), late)).toMatchObject({ reason: 'not_waiting' });
    expect(due(quote({ status: 'closed', stageKey: 'CLOSED_LOST' }), late)).toMatchObject({
      reason: 'not_waiting',
    });
    const customer = quote({ stageKey: 'CUSTOMER_DECISION' });
    expect(stepOf(customer).step.waitingOn).toBe('customer');
    expect(due(customer, late, { s: stay('CUSTOMER_DECISION') })).toMatchObject({
      reason: 'not_waiting',
    });
    expect(canActParty({ state: 'at_gate', waitingOn: 'customer' })).toBe(false);
    expect(canActParty({ state: 'at_gate', waitingOn: 'approver' })).toBe(true);
  });

  it('a stage with no threshold is never due', () => {
    const settings = { ...ON, afterDays: { QUOTING: 1 } };
    expect(due(assigned, day(60), { settings })).toMatchObject({ reason: 'no_threshold' });
  });

  it('repeats only after the interval, and stops at the maximum', () => {
    const now = day(9);
    const prior = (count: number, lastAt: Date): PriorReminders => ({
      stayId: 'stay-1',
      count,
      lastAt,
    });
    // Sent today: not again today (a second run the same day sends nothing).
    expect(due(assigned, now, { prior: prior(1, now) })).toMatchObject({ reason: 'repeat_wait' });
    // Three business days later: the second reminder.
    expect(due(assigned, day(14), { prior: prior(1, now) })).toEqual({
      due: true,
      round: 2,
      businessDays: 10,
    });
    expect(due(assigned, day(13), { prior: prior(1, now) })).toMatchObject({
      reason: 'repeat_wait',
    });
    // The maximum (3) reached: nothing more, however long it waits.
    expect(due(assigned, day(60), { prior: prior(3, now) })).toMatchObject({
      reason: 'max_reached',
    });
  });

  it('a new stage (a new stay) starts the count again', () => {
    const inQuoting = quote({ stageKey: 'QUOTING', assignedPricerId: 'user-pricer' as UserId });
    const earlier: PriorReminders = { stayId: 'stay-eng', count: 3, lastAt: day(1) };
    expect(
      due(inQuoting, day(22), { prior: earlier, s: stay('QUOTING', day(14), 'stay-quoting') }),
    ).toEqual({ due: true, round: 1, businessDays: 6 });
  });

  it('the setting off: never due', () => {
    expect(due(assigned, day(60), { settings: stalledReminderSettings({}) })).toMatchObject({
      due: false,
      reason: 'off',
    });
  });
});

describe('who is reminded', () => {
  const users = (q: QuoteState) =>
    recipients(q).map((r) => (r.recipient.kind === 'user' ? r.recipient.userId : null));
  const roles = (q: QuoteState) =>
    recipients(q).map((r) => (r.recipient.kind === 'role' ? r.recipient.role : null));

  it('the assigned engineer and production scheduler, each while their part is not in', () => {
    const both = quote({
      assignedEngineerId: 'user-eng' as UserId,
      assignedSchedulerId: 'user-sched' as UserId,
    });
    expect(recipients(both)).toEqual([
      { recipient: { kind: 'user', userId: 'user-eng' } },
      { recipient: { kind: 'user', userId: 'user-sched' }, part: 'capacity' },
    ]);
    // The engineer submitted: only the scheduler's part is still out.
    expect(users({ ...both, engSubmittedAt: day(2) })).toEqual(['user-sched']);
    // Every part in: it waits on the engineering lead (by role).
    const ready = { ...both, engSubmittedAt: day(2), capacitySubmittedAt: day(3) };
    expect(stepOf(ready).step.state).toBe('with_lead');
    expect(roles(ready)).toEqual(['EngLead']);
  });

  it('an engineer who is a lead decides rather than submits', () => {
    expect(recipients(quote({ assignedEngineerId: 'user-englead' as UserId }))).toEqual([
      { recipient: { kind: 'user', userId: 'user-englead' }, part: 'decide' },
    ]);
  });

  it('nobody assigned: the role that assigns (and the backup assigners in Engineering)', () => {
    const q = quote();
    expect(stepOf(q).step.state).toBe('unassigned');
    expect(roles(q)).toEqual(['EngLead']);
    const withBackup = stalledReminderRecipients(hybridConfig, q, stepOf(q), {
      ...ctx,
      backupAssigners: ['user-backup'],
    });
    expect(withBackup.map((r) => r.recipient)).toEqual([
      { kind: 'role', role: 'EngLead' },
      { kind: 'user', userId: 'user-backup' },
    ]);
    expect(roles(quote({ stageKey: 'QUOTING' }))).toEqual(['PricingLead']);
  });

  it('the assigned pricer; Finance while a payback model is asked for', () => {
    const q = quote({ stageKey: 'QUOTING', assignedPricerId: 'user-pricer' as UserId });
    expect(users(q)).toEqual(['user-pricer']);
    const asked = quote(
      { stageKey: 'QUOTING', assignedPricerId: 'user-pricer' as UserId },
      { pricing_record: { payback_requested_at: day(1).toISOString() } },
    );
    expect(stepOf(asked).step.waitingOn).toBe('finance');
    expect(roles(asked)).toEqual(['Finance']);
  });

  it('the KAM on a send-back; the sales leader at G1; the approver at Final Review', () => {
    const sentBack = quote(
      {
        stageKey: 'INTAKE',
        decisions: [
          {
            gateKey: 'G1',
            outcomeKey: 'rework',
            decidedBy: 'user-sl',
            decidedAt: day(1),
            targetStageKey: 'INTAKE',
            recordedAt: day(1),
          },
        ],
      },
      { submitted_at: null },
    );
    expect(stepOf(sentBack).step.state).toBe('rework');
    expect(users(sentBack)).toEqual(['user-kam']);
    expect(roles(quote({ stageKey: 'INTAKE' }))).toEqual(['SalesLeader']);
    expect(roles(quote({ stageKey: 'FINAL_REVIEW' }))).toEqual(['Approver']);
    // Commit & Hand Off: the KAM decides G6 on their own quote.
    expect(users(quote({ stageKey: 'COMMIT_HANDOFF' }))).toEqual(['user-kam']);
  });

  it('the NPI hand-off lead while the hand-off waits on them', () => {
    const q = quote({ stageKey: 'COMMIT_HANDOFF' }, { handoff_record: { completed_at: null } });
    const waiting = stalledReminderRecipients(
      hybridConfig,
      q,
      stalledNextStep(hybridConfig, q, { ...ctx, npiAssignmentEnabled: true }),
      ctx,
    );
    expect(waiting.map((r) => r.recipient)).toEqual([{ kind: 'role', role: 'NpiLead' }]);
  });

  it('nobody for a quote on hold, closed or with the customer', () => {
    expect(recipients(quote({ status: 'on_hold' }))).toEqual([]);
    expect(recipients(quote({ status: 'closed', stageKey: 'DECLINED' }))).toEqual([]);
    expect(recipients(quote({ stageKey: 'CUSTOMER_DECISION' }))).toEqual([]);
  });
});

describe('the words', () => {
  const text = (q: QuoteState, part?: 'capacity' | 'decide') =>
    stalledReminderText({
      quoteNumber: 'CCQ-2026-00012',
      businessDays: 6,
      step: stepOf(q).step,
      part,
      gateLabel: 'Feasible solution?',
      stageLabel: 'Engineering & Capacity',
      enteredAt: MON,
      round: 1,
      max: 3,
    });

  it('say how long and what the next step is, in the next-step line’s own words', () => {
    expect(text(quote())).toEqual({
      title: 'CCQ-2026-00012 has been with you for 6 business days: assign an engineer.',
      body: 'In Engineering & Capacity since Dec 7, 2026. Reminder 1 of 3.',
    });
    const working = quote({
      assignedEngineerId: 'user-eng' as UserId,
      assignedSchedulerId: 'user-sched' as UserId,
    });
    expect(text(working).title).toBe(
      'CCQ-2026-00012 has been with you for 6 business days: complete the solution and capacity, then submit to the engineering lead.',
    );
    expect(text(working, 'capacity').title).toContain(
      'add the capacity evidence, then approve capacity or block it with a note',
    );
    expect(
      stalledReminderText({
        quoteNumber: 'CCQ-1',
        businessDays: 1,
        step: stepOf(quote({ stageKey: 'INTAKE' })).step,
        stageLabel: 'Intake',
        enteredAt: MON,
        round: 2,
        max: 3,
      }).title,
    ).toBe('CCQ-1 has been with you for 1 business day: qualify quote.');
  });

  it('the dedupe key is per stay and round', () => {
    expect(stalledReminderDedupeKey('q', 's', 2)).toBe('quote.stalled_reminder:q:s:2');
  });
});
