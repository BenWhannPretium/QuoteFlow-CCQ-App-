import { describe, expect, it } from 'vitest';

import {
  TIME_BUDGET_BASELINE_DAYS_SEED,
  apportion,
  budgetStages,
  businessDaysUntil,
  knockOnText,
  mayAskForMoreTime,
  moreTimeText,
  nextStageKnockOnDays,
  stageHistoryAverages,
  stageUsedDays,
  timeBudget,
  timeBudgetLineText,
  timeBudgetNoticeDue,
  timeBudgetOverText,
  timeBudgetSettings,
  timeNoteDateError,
  type ClosedStay,
  type TimeBudgetInput,
} from './index';
import { parseSettingValue, settingSpec } from '../config-admin/settings';

// Monday 2026-12-14, 9:00 US Central.
const MON = new Date('2026-12-14T15:00:00Z');
const WORKFLOW_STAGES = [
  { key: 'INTAKE', label: 'Intake' },
  { key: 'ENG_REVIEW', label: 'Engineering review' },
  { key: 'QUOTING', label: 'Quoting' },
  { key: 'FINAL_REVIEW', label: 'Final Review' },
  { key: 'CUSTOMER_DECISION', label: 'Customer decision' },
  { key: 'COMMIT_HANDOFF', label: 'Commit & Hand Off' },
];
const settings = timeBudgetSettings({ enabled: true });
const stages = budgetStages(WORKFLOW_STAGES, settings.baselineDays);

const input = (over: Partial<TimeBudgetInput> = {}): TimeBudgetInput => ({
  settings,
  stages,
  neededBy: '2026-12-28',
  now: MON,
  stageKey: 'INTAKE',
  status: 'active',
  waitingOnCustomer: false,
  used: {},
  history: {},
  ...over,
});

const at = (iso: string) => new Date(iso);

describe('FB-57 settings', () => {
  it('is off unless the switch is exactly true, and falls back to the seeds', () => {
    expect(timeBudgetSettings({}).enabled).toBe(false);
    expect(timeBudgetSettings({ enabled: 'true' }).enabled).toBe(false);
    expect(timeBudgetSettings({ enabled: true, minHistory: 'x', max: 99 })).toMatchObject({
      enabled: true,
      baselineDays: TIME_BUDGET_BASELINE_DAYS_SEED,
      minHistory: 20,
      notifyAtPct: 100,
      repeatDays: 2,
      max: 2,
    });
  });

  it('budgets Intake to Final Review only, in workflow order, with placeholders adding to two weeks', () => {
    expect(stages.map((s) => s.key)).toEqual(['INTAKE', 'ENG_REVIEW', 'QUOTING', 'FINAL_REVIEW']);
    expect(Object.values(TIME_BUDGET_BASELINE_DAYS_SEED).reduce((a, b) => a + b, 0)).toBe(10);
  });

  it('validates every setting for the Admin console', () => {
    expect(parseSettingValue('time_budget_enabled', false)).toBe(false);
    expect(() => parseSettingValue('time_budget_enabled', 'no')).toThrow();
    expect(parseSettingValue('time_budget_baseline_days', { ENG_REVIEW: 4 })).toEqual({
      ENG_REVIEW: 4,
    });
    expect(() => parseSettingValue('time_budget_baseline_days', { eng: 4 })).toThrow();
    expect(() => parseSettingValue('time_budget_baseline_days', { ENG_REVIEW: 0 })).toThrow();
    expect(() => parseSettingValue('time_budget_notify_at_pct', 20)).toThrow();
    expect(parseSettingValue('time_budget_notify_at_pct', 120)).toBe(120);
    expect(() => parseSettingValue('time_budget_max', 0)).toThrow();
    expect(settingSpec('time_budget_baseline_days')).toMatchObject({ group: 'notifications' });
  });
});

describe('FB-57 the calculation', () => {
  it('shares the days left across the stages not yet finished, in proportion to their averages', () => {
    // Dec 15 to Dec 28: ten business days, exactly the four averages (1 + 5 + 3 + 1).
    const b = timeBudget(input());
    expect(b.kind).toBe('budget');
    if (b.kind === 'none') throw new Error('no budget');
    expect(b.daysLeft).toBe(10);
    expect(b.stages.map((s) => s.budgetDays)).toEqual([1, 5, 3, 1]);
    // Twenty days: each share doubles.
    const longer = timeBudget(input({ neededBy: '2027-01-11' }));
    if (longer.kind === 'none') throw new Error('no budget');
    expect(longer.daysLeft).toBe(20);
    expect(longer.stages.map((s) => s.budgetDays)).toEqual([2, 10, 6, 2]);
    expect(longer.next?.key).toBe('ENG_REVIEW');
  });

  it('keeps a finished stage out of the shares and counts the current stage’s days used', () => {
    const b = timeBudget(
      input({ stageKey: 'ENG_REVIEW', used: { INTAKE: 3, ENG_REVIEW: 2 }, neededBy: '2026-12-28' }),
    );
    if (b.kind === 'none') throw new Error('no budget');
    const intake = b.stages[0]!;
    expect(intake).toMatchObject({ finished: true, usedDays: 3, budgetDays: null });
    // Ten days left plus two used: 12 shared 5 : 3 : 1.
    expect(b.stages.slice(1).map((s) => s.budgetDays)).toEqual([7, 4, 1]);
    expect(b.current).toMatchObject({ key: 'ENG_REVIEW', usedDays: 2, slackDays: 5 });
    expect(b.over).toBe(false);
  });

  it('uses a stage’s own average once it has enough history, the baseline before', () => {
    const history = { ENG_REVIEW: { count: 20, averageDays: 8 } };
    const own = timeBudget(input({ history, neededBy: '2027-01-11' }));
    if (own.kind === 'none') throw new Error('no budget');
    expect(own.stages[1]).toMatchObject({
      averageFrom: 'history',
      averageDays: 8,
      historyCount: 20,
    });
    const few = timeBudget(
      input({ history: { ENG_REVIEW: { count: 19, averageDays: 8 } }, neededBy: '2027-01-11' }),
    );
    if (few.kind === 'none') throw new Error('no budget');
    expect(few.stages[1]).toMatchObject({
      averageFrom: 'baseline',
      averageDays: 5,
      historyCount: 19,
    });
  });

  it('marks the current stage over when it has used more than its budget, with the knock-on', () => {
    // Monday Dec 21: five business days left. Engineering used 8: 13 shared 5 : 3 : 1 → 7, 4, 2.
    const b = timeBudget(
      input({ stageKey: 'ENG_REVIEW', used: { INTAKE: 1, ENG_REVIEW: 8 }, neededBy: '2026-12-21' }),
    );
    if (b.kind !== 'budget') throw new Error('expected a budget');
    expect(b.current.budgetDays).toBe(7);
    expect(b.over).toBe(true);
    // Were Engineering to finish now, five days shared 3 : 1 leave Quoting 4.
    expect(nextStageKnockOnDays(b)).toBe(4);
    expect(knockOnText(b)).toBe(
      'At the usual pace, Quoting then has 4 days before Dec 21, 2026 (it usually takes 3 days).',
    );
    expect(timeBudgetOverText({ quoteNumber: 'CCQ-2026-00012', budget: b })).toEqual({
      title: 'CCQ-2026-00012 has used its 7 days in Engineering review (8 so far).',
      body: 'At the usual pace, Quoting then has 4 days before Dec 21, 2026 (it usually takes 3 days). If you need more time, say why on the quote.',
    });
    expect(timeBudgetLineText(b)).toBe(
      'Needed by Dec 21, 2026 · Engineering review: 8 of 7 days used (over) · Quoting has 4 days after this',
    );
  });

  it('says plainly when there is not enough time left, and invents no budget', () => {
    // Wednesday Dec 16: two business days left; the four stages need ten.
    const b = timeBudget(input({ neededBy: '2026-12-16' }));
    expect(b).toMatchObject({ kind: 'short', daysLeft: 2, shortByDays: 8, over: false });
    if (b.kind === 'none') throw new Error('no budget');
    expect(b.stages.every((s) => s.budgetDays === null)).toBe(true);
    expect(knockOnText(b)).toBe(
      'Not enough time left at the usual pace: short by 8 days before Dec 16, 2026.',
    );
    expect(timeBudgetLineText(b)).toBe(
      'Needed by Dec 16, 2026 · Intake: 0 days used · not enough time left at the usual pace: short by 8 days',
    );
    // A past date: no days left at all.
    expect(timeBudget(input({ neededBy: '2026-12-01' }))).toMatchObject({
      kind: 'short',
      daysLeft: 0,
      shortByDays: 10,
    });
  });

  it('when short, a stage is over only once it is past its usual pace', () => {
    const within = timeBudget(
      input({ stageKey: 'ENG_REVIEW', used: { ENG_REVIEW: 4 }, neededBy: '2026-12-16' }),
    );
    expect(within).toMatchObject({ kind: 'short', over: false, limitDays: 5 });
    const past = timeBudget(
      input({ stageKey: 'ENG_REVIEW', used: { ENG_REVIEW: 6 }, neededBy: '2026-12-16' }),
    );
    expect(past).toMatchObject({ kind: 'short', over: true });
    expect(timeBudgetOverText({ quoteNumber: 'CCQ-2026-00012', budget: past }).title).toBe(
      'CCQ-2026-00012 has used the usual 5 days in Engineering review (6 so far).',
    );
  });

  it('skips weekends and counts no holiday calendar', () => {
    const fri = at('2026-12-18T15:00:00Z');
    expect(businessDaysUntil(fri, '2026-12-21')).toBe(1);
    expect(businessDaysUntil(fri, '2026-12-19')).toBe(0);
    // Christmas Day (a Friday) counts: no holiday calendar.
    expect(businessDaysUntil(MON, '2026-12-25')).toBe(9);
  });

  it('is never over on hold or while the quote waits on the customer', () => {
    const tight = {
      stageKey: 'ENG_REVIEW',
      used: { ENG_REVIEW: 8 },
      neededBy: '2026-12-21',
    } as const;
    expect(timeBudget(input({ ...tight, status: 'on_hold' }))).toMatchObject({
      over: false,
      onHold: true,
    });
    expect(timeBudget(input({ ...tight, waitingOnCustomer: true }))).toMatchObject({ over: false });
    const held = timeBudget(input({ ...tight, status: 'on_hold' }));
    expect(timeBudgetLineText(held)).toContain('on hold: the days on hold do not count');
  });

  it('has no budget without a needed-by date, when closed, or after Final Review', () => {
    expect(timeBudget(input({ neededBy: null }))).toEqual({ kind: 'none', reason: 'no_needed_by' });
    expect(timeBudget(input({ status: 'closed' }))).toEqual({ kind: 'none', reason: 'closed' });
    expect(timeBudget(input({ stageKey: 'CUSTOMER_DECISION' }))).toEqual({
      kind: 'none',
      reason: 'not_budgeted',
    });
    expect(timeBudgetLineText({ kind: 'none', reason: 'no_needed_by' })).toBeNull();
  });

  it('in the last stage the knock-on is the days left', () => {
    const b = timeBudget(input({ stageKey: 'FINAL_REVIEW', neededBy: '2026-12-17' }));
    expect(knockOnText(b)).toBe('Final Review is the last stage before Dec 17, 2026: 3 days left.');
    expect(timeBudgetLineText(b)).toBe(
      'Needed by Dec 17, 2026 · Final Review: 0 of 3 days used · 3 days left',
    );
  });

  it('shares whole days that add up to the pool', () => {
    expect(apportion(13, [5, 3, 1])).toEqual([7, 4, 2]);
    expect(apportion(7, [1, 1, 1])).toEqual([3, 2, 2]);
    expect(apportion(0, [5, 3])).toEqual([0, 0]);
  });
});

describe('FB-57 days used and history', () => {
  it('sums every stay of a stage, in business days, with holds left out', () => {
    const history = [
      {
        stageKey: 'INTAKE',
        enteredAt: at('2026-12-01T15:00:00Z'),
        exitedAt: at('2026-12-02T15:00:00Z'),
      },
      {
        stageKey: 'ENG_REVIEW',
        enteredAt: at('2026-12-02T15:00:00Z'),
        exitedAt: at('2026-12-04T15:00:00Z'),
      },
      {
        stageKey: 'INTAKE',
        enteredAt: at('2026-12-04T15:00:00Z'),
        exitedAt: at('2026-12-07T15:00:00Z'),
      },
      { stageKey: 'ENG_REVIEW', enteredAt: at('2026-12-07T15:00:00Z'), exitedAt: null },
    ];
    // Engineering: 2 days, then Dec 7 to Dec 14 = 5: 7. Intake: 1, then Fri to Mon = 1: 2.
    expect(stageUsedDays(history, [], MON)).toEqual({ INTAKE: 2, ENG_REVIEW: 7 });
    // On hold for the whole second Engineering stay: those days do not count.
    const holds = [{ startedAt: at('2026-12-07T15:00:00Z'), endedAt: null }];
    expect(stageUsedDays(history, holds, MON)).toEqual({ INTAKE: 2, ENG_REVIEW: 2 });
  });

  it('averages closed stays per stage, holds left out', () => {
    const stays: ClosedStay[] = [
      {
        stageKey: 'QUOTING',
        enteredAt: at('2026-12-07T15:00:00Z'),
        exitedAt: at('2026-12-10T15:00:00Z'),
        onHoldMs: 0,
      },
      {
        stageKey: 'QUOTING',
        enteredAt: at('2026-12-07T15:00:00Z'),
        exitedAt: at('2026-12-08T15:00:00Z'),
        onHoldMs: 0,
      },
      // Two days elapsed, one on hold: one day.
      {
        stageKey: 'FINAL_REVIEW',
        enteredAt: at('2026-12-07T15:00:00Z'),
        exitedAt: at('2026-12-09T15:00:00Z'),
        onHoldMs: 86_400_000,
      },
    ];
    expect(stageHistoryAverages(stays)).toEqual({
      QUOTING: { count: 2, averageDays: 2 },
      FINAL_REVIEW: { count: 1, averageDays: 1 },
    });
  });
});

describe('FB-57 the notice', () => {
  const over = timeBudget(
    input({ stageKey: 'ENG_REVIEW', used: { ENG_REVIEW: 8 }, neededBy: '2026-12-21' }),
  );
  const base = {
    settings,
    budget: over,
    canAct: true,
    stayId: 'stay-1',
    prior: null,
    lastNoteAt: null,
    now: MON,
  };

  it('is due once the stage reaches the notify share, then waits, then stops at the maximum', () => {
    expect(timeBudgetNoticeDue(base)).toEqual({ due: true, round: 1 });
    const yesterday = at('2026-12-11T15:00:00Z');
    expect(
      timeBudgetNoticeDue({ ...base, prior: { stayId: 'stay-1', count: 1, lastAt: MON } }),
    ).toEqual({ due: false, reason: 'repeat_wait' });
    expect(
      timeBudgetNoticeDue({
        ...base,
        prior: { stayId: 'stay-1', count: 1, lastAt: at('2026-12-10T15:00:00Z') },
      }),
    ).toEqual({ due: true, round: 2 });
    expect(
      timeBudgetNoticeDue({ ...base, prior: { stayId: 'stay-1', count: 2, lastAt: yesterday } }),
    ).toEqual({ due: false, reason: 'max_reached' });
    // An earlier stay's notices do not count.
    expect(
      timeBudgetNoticeDue({ ...base, prior: { stayId: 'stay-0', count: 2, lastAt: yesterday } }),
    ).toEqual({ due: true, round: 1 });
  });

  it('sends nothing when off, within budget, on hold, with the customer or without a budget', () => {
    expect(timeBudgetNoticeDue({ ...base, settings: { ...settings, enabled: false } })).toEqual({
      due: false,
      reason: 'off',
    });
    expect(timeBudgetNoticeDue({ ...base, canAct: false })).toEqual({
      due: false,
      reason: 'not_waiting',
    });
    const fine = timeBudget(input({ stageKey: 'ENG_REVIEW', used: { ENG_REVIEW: 2 } }));
    expect(timeBudgetNoticeDue({ ...base, budget: fine })).toEqual({
      due: false,
      reason: 'within_budget',
    });
    // 2 of its 7 days used is under half: still within at 50 %.
    expect(
      timeBudgetNoticeDue({ ...base, budget: fine, settings: { ...settings, notifyAtPct: 50 } }),
    ).toEqual({ due: false, reason: 'within_budget' });
    expect(
      timeBudgetNoticeDue({ ...base, budget: { kind: 'none', reason: 'no_needed_by' } }),
    ).toEqual({ due: false, reason: 'no_budget' });
    const held = timeBudget(
      input({
        stageKey: 'ENG_REVIEW',
        used: { ENG_REVIEW: 8 },
        neededBy: '2026-12-21',
        status: 'on_hold',
      }),
    );
    expect(timeBudgetNoticeDue({ ...base, budget: held })).toEqual({
      due: false,
      reason: 'not_waiting',
    });
  });

  it('"I need more time" pauses it for the repeat interval', () => {
    expect(timeBudgetNoticeDue({ ...base, lastNoteAt: at('2026-12-11T15:00:00Z') })).toEqual({
      due: false,
      reason: 'paused',
    });
    expect(timeBudgetNoticeDue({ ...base, lastNoteAt: at('2026-12-10T15:00:00Z') })).toEqual({
      due: true,
      round: 1,
    });
  });
});

describe('FB-57 I need more time', () => {
  it('belongs to the person whose move it is, or a lead of the stage (never Admin as such)', () => {
    const recipients = [{ recipient: { kind: 'user' as const, userId: 'eng-1' } }];
    const leadRoles = ['EngLead', 'Admin'] as const;
    const ask = (userId: string, roles: string[]) =>
      mayAskForMoreTime({
        recipients,
        leadRoles: [...leadRoles],
        actor: { userId, roles: roles as never },
      });
    expect(ask('eng-1', ['Engineer'])).toBe(true);
    expect(ask('eng-2', ['Engineer'])).toBe(false);
    expect(ask('lead', ['EngLead'])).toBe(true);
    expect(ask('admin', ['Admin'])).toBe(false);
    expect(
      mayAskForMoreTime({
        recipients: [{ recipient: { kind: 'role', role: 'PricingLead' } }],
        leadRoles: [],
        actor: { userId: 'p', roles: ['PricingLead'] },
      }),
    ).toBe(true);
  });

  it('tells the KAM in plain words that their date is unchanged', () => {
    expect(
      moreTimeText({
        quoteNumber: 'CCQ-2026-00012',
        stageLabel: 'Engineering review',
        reasonLabel: 'Waiting on another team',
        note: null,
        newDate: '2026-12-22',
      }),
    ).toEqual({
      title: 'CCQ-2026-00012: Engineering review asked for more time: Waiting on another team.',
      body: 'Your needed-by date is unchanged. They expect to finish by Dec 22, 2026.',
    });
  });

  it('accepts an optional date of today or later only', () => {
    expect(timeNoteDateError('2026-12-14', MON)).toBeNull();
    expect(timeNoteDateError('2026-12-13', MON)).toBe('The date cannot be in the past.');
    expect(timeNoteDateError('12/20/2026', MON)).toBe('Give the date as YYYY-MM-DD.');
    // The pattern alone takes an impossible day; the date column would refuse it.
    for (const bad of ['2027-02-31', '2027-02-29', '2026-12-32', '2026-13-01']) {
      expect(timeNoteDateError(bad, MON), bad).toBe(
        'That is not a real calendar date. Pick the date again.',
      );
    }
    expect(timeNoteDateError('2028-02-29', MON)).toBeNull();
  });
});
