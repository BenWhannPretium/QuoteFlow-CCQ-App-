import { businessDaysBetween } from '../engineering/queue';
import { DomainError } from '../errors';
import { proposalCalendarDate } from '../final-review/release';
import type { HoldInterval, QuoteStatus, StageHistoryEntry } from '../types/quote';
import type { Role } from '../types/roles';
import { computeTimeInStage } from '../workflow/time-in-stage';

/**
 * FB-57 (N1210-19; Dec 10 Notifications call, Bailey Schmitt and Ben Whann; also N1209-16, N1208-07):
 * time budgets from the KAM's "quote needed by" date. Provisional and switched off
 * (`time_budget_enabled`); Bailey: "doesn't have to be part of the initial rollout".
 *
 * The days left to the needed-by date are shared across the stages from Intake to Final Review (the
 * stages `time_budget_baseline_days` lists, in workflow order) in proportion to how long each usually
 * takes: its own average once it has `time_budget_min_history` closed stays, else the baseline. As a
 * stage uses its share the shares move. When the current stage runs past its share it squeezes the
 * stages after it, so the person whose move it is is told, with the knock-on, and may answer "I need
 * more time, because …" (the reason notes are also the record of why quotes take long).
 *
 * Pure: the API loads the quote, its stays, the history and the settings; this does "a little bit of
 * math in the background" and the words. Nothing here changes a quote, a gate, a stage, the priority
 * score or a permission, and nothing reads Salesforce dates.
 *
 * Days are business days: weekdays in US Central, the Engineering queue's count (`businessDaysBetween`).
 * **No holiday calendar** is configured, so a public holiday counts as a working day. Time on hold is
 * left out of the days a stage used, as the time-in-stage bar leaves it out.
 */

export const TIME_BUDGET_OVER_TYPE = 'quote.time_budget_over';

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

export const TIME_BUDGET_ENABLED_SETTING = 'time_budget_enabled';
export const TIME_BUDGET_BASELINE_DAYS_SETTING = 'time_budget_baseline_days';
export const TIME_BUDGET_MIN_HISTORY_SETTING = 'time_budget_min_history';
export const TIME_BUDGET_NOTIFY_AT_PCT_SETTING = 'time_budget_notify_at_pct';
export const TIME_BUDGET_REPEAT_DAYS_SETTING = 'time_budget_repeat_days';
export const TIME_BUDGET_MAX_SETTING = 'time_budget_max';

/**
 * The usual business days per stage until a stage has enough history of its own. **Placeholders.** The
 * inputs: Lawrence Monroe's account of the old ERF (N1209-16: the sales leader within about a day,
 * engineering review in under seven days, about five business days, the whole ERF about a week) and
 * Bailey Schmitt's goal of one to two weeks for the whole quote. 1 + 5 + 3 + 1 = 10 business days, two
 * weeks. Lower than FB-47's `stalled_reminder_after_days` (2, 7, 5, 3), which are set on the slow side
 * because they are reminder thresholds, not the usual pace. Bailey Schmitt sets the real numbers.
 * Only the stages listed are budgeted; Customer Decision and Commit & Hand Off never are.
 */
export const TIME_BUDGET_BASELINE_DAYS_SEED: Readonly<Record<string, number>> = {
  INTAKE: 1,
  ENG_REVIEW: 5,
  QUOTING: 3,
  FINAL_REVIEW: 1,
};
export const TIME_BUDGET_MIN_HISTORY_SEED = 20;
export const TIME_BUDGET_NOTIFY_AT_PCT_SEED = 100;
export const TIME_BUDGET_REPEAT_DAYS_SEED = 2;
export const TIME_BUDGET_MAX_SEED = 2;

/** Sanity bounds for the Admin console: larger values are typos, not rules. */
export const TIME_BUDGET_DAYS_MAX = 120;
export const TIME_BUDGET_MIN_HISTORY_MAX = 10_000;
export const TIME_BUDGET_NOTIFY_AT_PCT_MIN = 50;
export const TIME_BUDGET_NOTIFY_AT_PCT_MAX = 300;
export const TIME_BUDGET_MAX_MAX = 20;
/** `quote_time_note.note`: the reason in the person's words. */
export const TIME_NOTE_MAX = 300;
/** The value list of reasons for "I need more time" (`value_list.list_key`). */
export const TIME_EXTENSION_REASON_LIST = 'time_extension_reason';
/**
 * The closed stays per stage an average is taken over (the most recent ones): enough for a steady figure,
 * bounded so a long history never slows the quote page.
 */
export const TIME_BUDGET_HISTORY_WINDOW = 200;
/** A stage's average never weighs less than half a day, so a stage usually done the same day still gets a share. */
export const TIME_BUDGET_MIN_AVERAGE_DAYS = 0.5;

const wholeNumber = (key: string, value: unknown, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DomainError('INVALID_CONFIG', `${key} must be a whole number from ${min} to ${max}`);
  }
  return value;
};

/** `time_budget_enabled`: only `true` switches budgets on. */
export function parseTimeBudgetEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new DomainError('INVALID_CONFIG', `${TIME_BUDGET_ENABLED_SETTING} must be true or false`);
  }
  return value;
}

/** `time_budget_baseline_days`: stage key → business days (1 to 120). */
export function parseTimeBudgetBaselineDays(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${TIME_BUDGET_BASELINE_DAYS_SETTING} must map stage keys to business days`,
    );
  }
  const out: Record<string, number> = {};
  for (const [stageKey, days] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(stageKey)) {
      throw new DomainError(
        'INVALID_CONFIG',
        `${TIME_BUDGET_BASELINE_DAYS_SETTING}: "${stageKey}" is not a stage key`,
      );
    }
    out[stageKey] = wholeNumber(
      `${TIME_BUDGET_BASELINE_DAYS_SETTING}.${stageKey}`,
      days,
      1,
      TIME_BUDGET_DAYS_MAX,
    );
  }
  return out;
}

/** `time_budget_min_history`: closed stays a stage needs before its own average replaces the baseline. */
export const parseTimeBudgetMinHistory = (value: unknown): number =>
  wholeNumber(TIME_BUDGET_MIN_HISTORY_SETTING, value, 1, TIME_BUDGET_MIN_HISTORY_MAX);

/** `time_budget_notify_at_pct`: the share of its budget a stage has used when its owner is told (50 to 300). */
export const parseTimeBudgetNotifyAtPct = (value: unknown): number =>
  wholeNumber(
    TIME_BUDGET_NOTIFY_AT_PCT_SETTING,
    value,
    TIME_BUDGET_NOTIFY_AT_PCT_MIN,
    TIME_BUDGET_NOTIFY_AT_PCT_MAX,
  );

/** `time_budget_repeat_days`: business days between notices, and how long "I need more time" holds them. */
export const parseTimeBudgetRepeatDays = (value: unknown): number =>
  wholeNumber(TIME_BUDGET_REPEAT_DAYS_SETTING, value, 1, TIME_BUDGET_DAYS_MAX);

/** `time_budget_max`: notices per quote and stay in a stage (1 to 20). */
export const parseTimeBudgetMax = (value: unknown): number =>
  wholeNumber(TIME_BUDGET_MAX_SETTING, value, 1, TIME_BUDGET_MAX_MAX);

export interface TimeBudgetSettings {
  enabled: boolean;
  baselineDays: Readonly<Record<string, number>>;
  minHistory: number;
  notifyAtPct: number;
  repeatDays: number;
  max: number;
}

export interface TimeBudgetSettingsInput {
  enabled?: unknown;
  baselineDays?: unknown;
  minHistory?: unknown;
  notifyAtPct?: unknown;
  repeatDays?: unknown;
  max?: unknown;
}

const orSeed = <T>(parse: (v: unknown) => T, value: unknown, seed: T): T => {
  if (value === undefined || value === null) return seed;
  try {
    return parse(value);
  } catch {
    return seed;
  }
};

/**
 * The settings as the app runs on them. Anything but `true` leaves budgets off (a missing or malformed
 * switch never starts anything); a missing or malformed value falls back to its seed.
 */
export function timeBudgetSettings(raw: TimeBudgetSettingsInput): TimeBudgetSettings {
  return {
    enabled: raw.enabled === true,
    baselineDays: orSeed(parseTimeBudgetBaselineDays, raw.baselineDays, {
      ...TIME_BUDGET_BASELINE_DAYS_SEED,
    }),
    minHistory: orSeed(parseTimeBudgetMinHistory, raw.minHistory, TIME_BUDGET_MIN_HISTORY_SEED),
    notifyAtPct: orSeed(
      parseTimeBudgetNotifyAtPct,
      raw.notifyAtPct,
      TIME_BUDGET_NOTIFY_AT_PCT_SEED,
    ),
    repeatDays: orSeed(parseTimeBudgetRepeatDays, raw.repeatDays, TIME_BUDGET_REPEAT_DAYS_SEED),
    max: orSeed(parseTimeBudgetMax, raw.max, TIME_BUDGET_MAX_SEED),
  };
}

// ── Days used ────────────────────────────────────────────────────────────────────────────────────

/**
 * Business days of one stay with its time on hold left out: the stay's business days scaled by the share
 * of it that was not on hold (`computeTimeInStage`'s active time). Not rounded.
 */
function activeBusinessDays(
  enteredAt: Date,
  exitedAt: Date | null,
  elapsedMs: number,
  activeMs: number,
  now: Date,
): number {
  const days = businessDaysBetween(enteredAt, exitedAt ?? now);
  if (elapsedMs <= 0) return days;
  return days * Math.max(0, Math.min(1, activeMs / elapsedMs));
}

/**
 * Business days the quote has used in each stage, holds left out, summed over every stay (a stage sent
 * back to and entered again keeps its earlier days), rounded to whole days.
 */
export function stageUsedDays(
  history: readonly StageHistoryEntry[],
  holds: readonly HoldInterval[],
  now: Date,
): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const t of computeTimeInStage(history, holds, now)) {
    sums[t.stageKey] =
      (sums[t.stageKey] ?? 0) +
      activeBusinessDays(t.enteredAt, t.exitedAt, t.elapsedMs, t.activeMs, now);
  }
  const out: Record<string, number> = {};
  for (const [key, days] of Object.entries(sums)) out[key] = Math.round(days);
  return out;
}

/** One closed stay of any quote, as the history average reads it (`stage_history`). */
export interface ClosedStay {
  stageKey: string;
  enteredAt: Date;
  exitedAt: Date;
  /** `stage_history.on_hold_ms`. */
  onHoldMs: number;
}

export interface StageHistoryAverage {
  /** Closed stays counted. */
  count: number;
  /** Their mean business days (holds left out), to one decimal; null with no stays. */
  averageDays: number | null;
}

/** Each stage's average from closed stays (the job and the quote page pass the most recent ones). */
export function stageHistoryAverages(
  stays: readonly ClosedStay[],
): Record<string, StageHistoryAverage> {
  const acc: Record<string, { count: number; total: number }> = {};
  for (const s of stays) {
    const elapsedMs = Math.max(0, s.exitedAt.getTime() - s.enteredAt.getTime());
    const activeMs = Math.max(0, elapsedMs - s.onHoldMs);
    const days = activeBusinessDays(s.enteredAt, s.exitedAt, elapsedMs, activeMs, s.exitedAt);
    const a = (acc[s.stageKey] ??= { count: 0, total: 0 });
    a.count += 1;
    a.total += days;
  }
  const out: Record<string, StageHistoryAverage> = {};
  for (const [key, a] of Object.entries(acc)) {
    out[key] = {
      count: a.count,
      averageDays: a.count ? Math.round((a.total / a.count) * 10) / 10 : null,
    };
  }
  return out;
}

// ── The budget ───────────────────────────────────────────────────────────────────────────────────

/** A budgeted stage, in workflow order. */
export interface BudgetStage {
  key: string;
  label: string;
}

export interface TimeBudgetInput {
  settings: Pick<TimeBudgetSettings, 'baselineDays' | 'minHistory'>;
  /** The stages listed in `time_budget_baseline_days`, in workflow order (`budgetStages`). */
  stages: readonly BudgetStage[];
  /** The KAM's "quote needed by" date (`YYYY-MM-DD`); null = no budget. */
  neededBy: string | null;
  now: Date;
  stageKey: string;
  status: QuoteStatus;
  /** The quote waits on the customer (the next-step line's `waitingOn === 'customer'`). */
  waitingOnCustomer: boolean;
  /** `stageUsedDays` of the quote. */
  used: Readonly<Record<string, number>>;
  /** `stageHistoryAverages` over every quote. */
  history: Readonly<Record<string, StageHistoryAverage>>;
}

export interface StageBudget {
  key: string;
  label: string;
  /** The usual business days this budget is shared by. */
  averageDays: number;
  /** Where the average comes from: the stage's own closed stays, or the baseline setting. */
  averageFrom: 'history' | 'baseline';
  /** Closed stays behind the history average (0 when there are none). */
  historyCount: number;
  usedDays: number;
  /** The quote has moved past this stage. */
  finished: boolean;
  current: boolean;
  /** Whole business days; null when there is not enough time left (no budget is invented). */
  budgetDays: number | null;
  /** `budgetDays - usedDays`; null with no budget. */
  slackDays: number | null;
}

export type NoTimeBudgetReason =
  /** No "quote needed by" date. */
  | 'no_needed_by'
  /** The quote is closed. */
  | 'closed'
  /** The quote is in a stage the budget does not cover (before Intake is impossible; after Final Review). */
  | 'not_budgeted';

export type TimeBudget =
  | { kind: 'none'; reason: NoTimeBudgetReason }
  | {
      kind: 'budget' | 'short';
      neededBy: string;
      /** Business days after today up to and including the needed-by date (0 once it is today or past). */
      daysLeft: number;
      stages: StageBudget[];
      current: StageBudget;
      /** The next budgeted stage after the current one; null in the last one. */
      next: StageBudget | null;
      /** `short` only: the days the stages still to finish need beyond the days left, at the usual pace. */
      shortByDays: number;
      /**
       * The current stage has used more than its budget (or, when short, more than its average). Never
       * on hold, never while the quote waits on the customer.
       */
      over: boolean;
      /** Days used against what the current stage is measured by (its budget, or its average when short). */
      limitDays: number;
      onHold: boolean;
    };

/** The budgeted stages: those `baselineDays` lists, in the workflow's stage order. */
export function budgetStages(
  workflowStages: readonly { key: string; label: string }[],
  baselineDays: Readonly<Record<string, number>>,
): BudgetStage[] {
  return workflowStages
    .filter((s) => baselineDays[s.key] !== undefined)
    .map((s) => ({ key: s.key, label: s.label }));
}

/** Business days after today (US Central) up to and including `date` (`YYYY-MM-DD`); 0 once past. */
export function businessDaysUntil(now: Date, date: string): number {
  // Midday Central of the date, so its calendar day is the date itself whatever the offset.
  return businessDaysBetween(now, new Date(`${date}T18:00:00Z`));
}

/**
 * Shares `pool` whole days across `weights` in proportion (largest remainder), so the shares add up to
 * the pool exactly. Ties go to the earlier stage.
 */
export function apportion(pool: number, weights: readonly number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (pool <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (pool * w) / total);
  const shares = exact.map(Math.floor);
  let left = pool - shares.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, rem: e - Math.floor(e) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
}

const averageOf = (
  key: string,
  settings: TimeBudgetInput['settings'],
  history: TimeBudgetInput['history'],
): Pick<StageBudget, 'averageDays' | 'averageFrom' | 'historyCount'> => {
  const h = history[key];
  const count = h?.count ?? 0;
  if (h && h.averageDays !== null && count >= settings.minHistory) {
    return {
      averageDays: Math.max(TIME_BUDGET_MIN_AVERAGE_DAYS, h.averageDays),
      averageFrom: 'history',
      historyCount: count,
    };
  }
  return {
    averageDays: Math.max(TIME_BUDGET_MIN_AVERAGE_DAYS, settings.baselineDays[key] ?? 0),
    averageFrom: 'baseline',
    historyCount: count,
  };
};

/**
 * The quote's time budget. The stages not yet finished (the current one and every budgeted stage after
 * it) share the days left plus the days they have already used, in proportion to their averages: each
 * gets at least its average while there is time, and a stage that used more than its share leaves less
 * for the ones after it. When the days left are fewer than those stages still need at the usual pace
 * (each its average less what it has used), the answer is `short` with the shortfall, and no budget is
 * invented. A stage before the current one is finished and keeps only its days used.
 */
export function timeBudget(input: TimeBudgetInput): TimeBudget {
  const { stages, neededBy, now, settings } = input;
  if (input.status === 'closed') return { kind: 'none', reason: 'closed' };
  if (!neededBy) return { kind: 'none', reason: 'no_needed_by' };
  const currentIndex = stages.findIndex((s) => s.key === input.stageKey);
  if (currentIndex < 0) return { kind: 'none', reason: 'not_budgeted' };

  const daysLeft = businessDaysUntil(now, neededBy);
  const rows: StageBudget[] = stages.map((s, i) => ({
    key: s.key,
    label: s.label,
    ...averageOf(s.key, settings, input.history),
    usedDays: input.used[s.key] ?? 0,
    finished: i < currentIndex,
    current: i === currentIndex,
    budgetDays: null,
    slackDays: null,
  }));
  const open = rows.filter((r) => !r.finished);
  const need = open.reduce((sum, r) => sum + Math.max(0, r.averageDays - r.usedDays), 0);
  const short = daysLeft < need;
  if (!short) {
    const pool = daysLeft + open.reduce((sum, r) => sum + r.usedDays, 0);
    const shares = apportion(
      pool,
      open.map((r) => r.averageDays),
    );
    open.forEach((r, i) => {
      r.budgetDays = shares[i]!;
      r.slackDays = r.budgetDays - r.usedDays;
    });
  }
  const current = rows[currentIndex]!;
  const limitDays = current.budgetDays ?? current.averageDays;
  const onHold = input.status === 'on_hold';
  return {
    kind: short ? 'short' : 'budget',
    neededBy,
    daysLeft,
    stages: rows,
    current,
    next: rows[currentIndex + 1] ?? null,
    shortByDays: short ? Math.ceil(need - daysLeft) : 0,
    over: !onHold && !input.waitingOnCustomer && current.usedDays > limitDays,
    limitDays,
    onHold,
  };
}

/**
 * The knock-on for the next stage, were the current one to finish now: the days left shared across the
 * stages after the current one, in proportion to their averages (the next stage's budget the moment the
 * current one ends). Null in the last stage or when short.
 */
export function nextStageKnockOnDays(budget: TimeBudget): number | null {
  if (budget.kind !== 'budget' || !budget.next) return null;
  const after = budget.stages.filter((s) => !s.finished && !s.current);
  const shares = apportion(
    budget.daysLeft,
    after.map((s) => s.averageDays),
  );
  return shares[0] ?? null;
}

// ── The notice ───────────────────────────────────────────────────────────────────────────────────

/** The notices already sent for a stay (read back from the notifications the job wrote, as FB-47's). */
export interface PriorTimeBudgetNotices {
  stayId: string;
  count: number;
  lastAt: Date | null;
}

export type TimeBudgetSkipReason =
  /** The switch is off. */
  | 'off'
  /** On hold, closed, waiting on the customer, or nobody can act. */
  | 'not_waiting'
  /** No needed-by date, or a stage the budget does not cover. */
  | 'no_budget'
  /** The stage has used less than `time_budget_notify_at_pct` of its budget. */
  | 'within_budget'
  /** "I need more time" was recorded for the stage less than `time_budget_repeat_days` ago. */
  | 'paused'
  /** `time_budget_max` notices were sent for this stay. */
  | 'max_reached'
  /** The last notice was less than `time_budget_repeat_days` ago. */
  | 'repeat_wait';

export type TimeBudgetDecision =
  { due: true; round: number } | { due: false; reason: TimeBudgetSkipReason };

/**
 * Whether the current stage is far enough into its budget to tell its owner: it has used at least one
 * day and at least `notifyAtPct` per cent of its budget (of its average, when there is not enough time
 * left: a stage that is within its usual pace is not the one squeezing the others).
 */
export function timeBudgetReached(budget: TimeBudget, notifyAtPct: number): boolean {
  if (budget.kind === 'none' || budget.onHold) return false;
  const used = budget.current.usedDays;
  return used >= 1 && used * 100 >= notifyAtPct * budget.limitDays;
}

/**
 * The rule. Due when the switch is on, someone who can act has the move (not on hold, closed or with the
 * customer), the quote has a budget and its stage has reached the notify share, no "I need more time" was
 * recorded for the stage within the repeat interval, fewer than the maximum notices went out for this
 * stay and the last one was at least the repeat interval ago. Notices from an earlier stay do not count.
 */
export function timeBudgetNoticeDue(input: {
  settings: Pick<TimeBudgetSettings, 'enabled' | 'notifyAtPct' | 'repeatDays' | 'max'>;
  budget: TimeBudget;
  /** FB-47's `canActParty(step)`: a person or a role has the move (not the customer, not nobody). */
  canAct: boolean;
  stayId: string;
  prior: PriorTimeBudgetNotices | null;
  /** The newest "I need more time" for the quote's current stage, if any. */
  lastNoteAt: Date | null;
  now: Date;
}): TimeBudgetDecision {
  const { settings, budget, now } = input;
  const skip = (reason: TimeBudgetSkipReason): TimeBudgetDecision => ({ due: false, reason });
  if (!settings.enabled) return skip('off');
  if (budget.kind === 'none') return skip('no_budget');
  if (budget.onHold || !input.canAct) return skip('not_waiting');
  if (!timeBudgetReached(budget, settings.notifyAtPct)) return skip('within_budget');
  if (input.lastNoteAt && businessDaysBetween(input.lastNoteAt, now) < settings.repeatDays) {
    return skip('paused');
  }
  const prior = input.prior?.stayId === input.stayId ? input.prior : null;
  const count = prior?.count ?? 0;
  if (count >= settings.max) return skip('max_reached');
  if (count > 0 && prior?.lastAt && businessDaysBetween(prior.lastAt, now) < settings.repeatDays) {
    return skip('repeat_wait');
  }
  return { due: true, round: count + 1 };
}

/** Once per person per notice round of a stay: a re-run, a restart or a second instance writes nothing twice. */
export const timeBudgetDedupeKey = (quoteId: string, stayId: string, round: number) =>
  `${TIME_BUDGET_OVER_TYPE}:${quoteId}:${stayId}:${round}`;

// ── The words ────────────────────────────────────────────────────────────────────────────────────

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** `YYYY-MM-DD` → "Dec 18, 2026" (the date itself, whatever the time zone). */
export const neededByLabel = (date: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );

const shortText = (b: { shortByDays: number; neededBy: string }) =>
  `Not enough time left at the usual pace: short by ${days(b.shortByDays)} before ${neededByLabel(b.neededBy)}.`;

/** What happens after this stage, in plain words, from the calculation. */
export function knockOnText(budget: TimeBudget): string {
  if (budget.kind === 'none') return '';
  if (budget.kind === 'short') return shortText(budget);
  const date = neededByLabel(budget.neededBy);
  if (!budget.next) {
    return `${budget.current.label} is the last stage before ${date}: ${days(budget.daysLeft)} left.`;
  }
  const m = nextStageKnockOnDays(budget) ?? 0;
  return `At the usual pace, ${budget.next.label} then has ${days(m)} before ${date} (it usually takes ${days(Math.round(budget.next.averageDays))}).`;
}

/**
 * The notice: "CCQ-2026-00012 has used its 5 days in Engineering review." and the knock-on: "At the
 * usual pace, Quoting then has 2 days before Dec 18, 2026 (it usually takes 3 days)."
 */
export function timeBudgetOverText(input: { quoteNumber: string; budget: TimeBudget }): {
  title: string;
  body: string;
} {
  const b = input.budget;
  if (b.kind === 'none') return { title: input.quoteNumber, body: '' };
  const used = b.current.usedDays;
  const limit = b.kind === 'budget' ? b.limitDays : Math.round(b.limitDays);
  const what = b.kind === 'budget' ? 'its' : 'the usual';
  const title =
    used >= limit
      ? `${input.quoteNumber} has used ${what} ${days(limit)} in ${b.current.label}${used > limit ? ` (${used} so far)` : ''}.`
      : `${input.quoteNumber} has used ${used} of ${what} ${days(limit)} in ${b.current.label}.`;
  return {
    title,
    body: `${knockOnText(b)} If you need more time, say why on the quote.`,
  };
}

/**
 * The read-only line on the quote: "Needed by Dec 18, 2026 · Engineering review: 3 of 5 days used ·
 * Quoting has 3 days after this". Over its budget the line says "over" in words (never colour alone).
 */
export function timeBudgetLineText(budget: TimeBudget): string | null {
  if (budget.kind === 'none') return null;
  const parts = [`Needed by ${neededByLabel(budget.neededBy)}`];
  const c = budget.current;
  if (budget.kind === 'budget') {
    parts.push(
      `${c.label}: ${c.usedDays} of ${days(c.budgetDays ?? 0)} used${budget.over ? ' (over)' : ''}`,
    );
    if (budget.next)
      parts.push(`${budget.next.label} has ${days(budget.next.budgetDays ?? 0)} after this`);
    else parts.push(`${days(budget.daysLeft)} left`);
  } else {
    parts.push(
      `${c.label}: ${days(c.usedDays)} used${budget.over ? ' (over the usual pace)' : ''}`,
    );
    parts.push(`not enough time left at the usual pace: short by ${days(budget.shortByDays)}`);
  }
  if (budget.onHold) parts.push('on hold: the days on hold do not count');
  return parts.join(' · ');
}

/** "Engineering review asked for more time: Waiting on the customer." (the KAM's line and notice). */
export function moreTimeText(input: {
  quoteNumber: string;
  stageLabel: string;
  reasonLabel: string;
  note: string | null;
  newDate: string | null;
}): { title: string; body: string } {
  const by = input.newDate ? ` They expect to finish by ${neededByLabel(input.newDate)}.` : '';
  return {
    title: `${input.quoteNumber}: ${input.stageLabel} asked for more time: ${input.reasonLabel}.`,
    body: `${input.note ? `"${input.note}" ` : ''}Your needed-by date is unchanged.${by}`.trim(),
  };
}

/** Checks the optional "expect to finish by" date: `YYYY-MM-DD`, today (US Central) or later. */
export function timeNoteDateError(newDate: string, now: Date): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate) || Number.isNaN(Date.parse(`${newDate}T12:00:00Z`))) {
    return 'Give the date as YYYY-MM-DD.';
  }
  if (newDate < proposalCalendarDate(now)) return 'The date cannot be in the past.';
  return null;
}

// ── Who may ask for more time ────────────────────────────────────────────────────────────────────

/**
 * "I need more time" belongs to the person whose move it is: whoever FB-47's stalled-item reminder would
 * reach (`stalledReminderRecipients`: the assigned engineer, production scheduler or pricer, the KAM, or
 * where nobody is assigned the people who hold the role that has the move), or a lead of the stage who
 * may act on it (`stageLeadRoles`, never Admin as such). Nobody while the quote waits on the customer.
 */
export function mayAskForMoreTime(input: {
  recipients: readonly {
    recipient: { kind: 'user'; userId: string } | { kind: 'role'; role: Role };
  }[];
  leadRoles: readonly Role[];
  actor: { userId: string; roles: readonly Role[] };
}): boolean {
  const { actor } = input;
  const reached = input.recipients.some(({ recipient }) =>
    recipient.kind === 'user'
      ? recipient.userId === actor.userId
      : actor.roles.includes(recipient.role),
  );
  return reached || input.leadRoles.some((r) => r !== 'Admin' && actor.roles.includes(r));
}
