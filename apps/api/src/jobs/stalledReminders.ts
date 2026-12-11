import {
  ADVISORY_LOCKS,
  withAdvisoryLock,
  withSystemContext,
  type Database,
  type DbOrTx,
} from '@ccq/db';
import {
  getSetting,
  insertAuditEvent,
  listActiveUserIdsWithRoles,
  listStalledReminderCandidates,
  listStalledReminderHistory,
  loadQuoteStates,
  loadWorkflowConfigInput,
} from '@ccq/db/repos';
import {
  LEAD_REVIEW_KINDS,
  STALLED_REMINDER_AFTER_DAYS_SETTING,
  STALLED_REMINDER_HOUR_SETTING,
  STALLED_REMINDER_MAX_SETTING,
  STALLED_REMINDER_REPEAT_DAYS_SETTING,
  STALLED_REMINDER_TYPE,
  STALLED_REMINDERS_ENABLED_SETTING,
  parseWorkflowConfig,
  stalledLeadRoles,
  stalledNextStep,
  stalledReminderDedupeKey,
  stalledReminderDue,
  stalledReminderRecipients,
  stalledReminderSettings,
  stalledReminderText,
  stalledRunDay,
  stalledThresholdReached,
  type LeadReviewKind,
  type NextStepPart,
  type Role,
  type StalledContext,
  type StalledReminderSettings,
} from '@ccq/domain';
import type { Sql } from 'postgres';

import { loadEngQueueSettings } from '../services/engineering-view';
import { createNotifications } from '../services/notificationService';

/**
 * FB-47 (N1208-07; provisional, seeded off): reminders for stalled items. Once a day, from
 * `stalled_reminder_hour_central`, in-process, on one instance only (`pg_try_advisory_lock`): every
 * active quote that has sat in its stage at least its stage's `stalled_reminder_after_days` (business
 * days) and waits on someone who can act gets an in-app reminder to whoever has the move (the domain's
 * `stalled.ts` decides who and the words). Again every `stalled_reminder_repeat_days`, at most
 * `stalled_reminder_max` times per stay in a stage.
 *
 * - **Off changes nothing.** With `stalled_reminders_enabled` off (the seed) a run reads the switch and
 *   stops: no lock, no row, no log line.
 * - **Idempotent.** A reminder round is per stay and the notification's dedupe key carries the stay and
 *   the round, so a re-run the same day, a restart or a second instance writes nothing twice.
 * - **Never changes a quote**, a gate or a stage; never emails (the type's email delivery is `none`).
 * - Every reminder written gets an append-only audit row (actor null: the system) naming the quote, the
 *   stage, the person and the count. Logs carry counts (and a failed quote's number). Never throws into
 *   the scheduler.
 * - **One bad quote stops only itself.** Each quote is worked in its own savepoint: if its state, its
 *   recipients or a write throws, that quote's part is rolled back and skipped (no notice, no audit row,
 *   an error log line with its number) and the others still get theirs. The run still succeeds, so the
 *   schedule does not retry it every check; the skipped quote is tried again at the next day's run.
 */

export interface StalledRemindersLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface StalledRemindersDeps {
  database: Database;
  /** The postgres.js client (the advisory lock needs its own reserved session). */
  sql: Sql;
  logger: StalledRemindersLogger;
  now?: () => Date;
}

export interface StalledRemindersResult {
  /** `off`: the switch is off and nothing was read beyond it. */
  outcome: 'succeeded' | 'failed' | 'skipped' | 'off';
  /** In-app reminders written (one per person per quote). */
  reminded: number;
  /** The quotes at least one reminder was written for. */
  quoteNumbers: string[];
  /** Quotes skipped because working them threw (each rolled back to its own savepoint). */
  failed: number;
}

const EMPTY = { reminded: 0, quoteNumbers: [] as string[], failed: 0 };

async function loadSettings(db: DbOrTx): Promise<StalledReminderSettings> {
  const [enabled, afterDays, repeatDays, max, hourCentral] = await Promise.all([
    getSetting(db, STALLED_REMINDERS_ENABLED_SETTING),
    getSetting(db, STALLED_REMINDER_AFTER_DAYS_SETTING),
    getSetting(db, STALLED_REMINDER_REPEAT_DAYS_SETTING),
    getSetting(db, STALLED_REMINDER_MAX_SETTING),
    getSetting(db, STALLED_REMINDER_HOUR_SETTING),
  ]);
  return stalledReminderSettings({ enabled, afterDays, repeatDays, max, hourCentral });
}

async function remindLocked(deps: StalledRemindersDeps, at: Date): Promise<StalledRemindersResult> {
  return withSystemContext(deps.database, async (tx) => {
    const settings = await loadSettings(tx);
    if (!settings.enabled) return { outcome: 'off' as const, ...EMPTY };

    // The cheap first pass: in the stage long enough for its threshold.
    const candidates = (await listStalledReminderCandidates(tx)).filter((c) =>
      stalledThresholdReached(settings, c, at),
    );
    if (candidates.length === 0) return { outcome: 'succeeded' as const, ...EMPTY };

    const ids = candidates.map((c) => c.quoteId);
    const [workflowInput, states, history, npiEnabled, engQueue] = await Promise.all([
      loadWorkflowConfigInput(tx),
      loadQuoteStates(tx, ids),
      listStalledReminderHistory(tx, STALLED_REMINDER_TYPE, ids),
      getSetting(tx, 'handoff_npi_assignment_enabled'),
      loadEngQueueSettings(tx),
    ]);
    const workflow = parseWorkflowConfig(workflowInput);
    const leadIds = {} as Record<LeadReviewKind, ReadonlySet<string>>;
    for (const kind of LEAD_REVIEW_KINDS) {
      leadIds[kind] = new Set(await listActiveUserIdsWithRoles(tx, stalledLeadRoles(kind)));
    }
    const ctx: StalledContext = {
      npiAssignmentEnabled: npiEnabled === true,
      leadIds,
      backupAssigners: engQueue.backupAssignerUserIds,
    };
    const members = new Map<Role, string[]>();
    const membersOf = async (role: Role) => {
      if (!members.has(role)) members.set(role, await listActiveUserIdsWithRoles(tx, [role]));
      return members.get(role)!;
    };

    /** One quote's reminders (0 when it is not due). Runs inside its own savepoint. */
    const remindQuote = async (tx: DbOrTx, c: (typeof candidates)[number]): Promise<number> => {
      const state = states.get(c.quoteId);
      if (!state) return 0;
      const stay = { id: c.stayId, stageKey: c.stageKey, enteredAt: c.enteredAt };
      const stalled = stalledNextStep(workflow, state, ctx);
      const prior = history.find((h) => h.quoteId === c.quoteId && h.stayId === c.stayId) ?? null;
      const decision = stalledReminderDue({ settings, step: stalled.step, stay, prior, now: at });
      if (!decision.due) return 0;

      // One reminder per person: the first entry that reaches them decides their part's wording.
      const people = new Map<string, NextStepPart | undefined>();
      for (const entry of stalledReminderRecipients(workflow, state, stalled, ctx)) {
        const userIds =
          entry.recipient.kind === 'user'
            ? [entry.recipient.userId]
            : await membersOf(entry.recipient.role);
        for (const userId of userIds) if (!people.has(userId)) people.set(userId, entry.part);
      }
      const gate = workflow.gates.find((g) => g.key === stalled.step.gateKey);
      const stageLabel = workflow.stages.find((s) => s.key === c.stageKey)?.label ?? c.stageKey;
      let sent = 0;
      for (const [userId, part] of people) {
        const text = stalledReminderText({
          quoteNumber: c.quoteNumber,
          businessDays: decision.businessDays,
          step: stalled.step,
          part,
          gateLabel: gate?.label ?? null,
          stageLabel,
          enteredAt: c.enteredAt,
          round: decision.round,
          max: settings.max,
        });
        const created = await createNotifications(
          tx,
          [
            {
              userId,
              type: STALLED_REMINDER_TYPE,
              quoteId: c.quoteId,
              title: text.title,
              body: text.body,
              payload: {
                stageKey: c.stageKey,
                stayId: c.stayId,
                round: String(decision.round),
                businessDays: String(decision.businessDays),
              },
              dedupeKey: stalledReminderDedupeKey(c.quoteId, c.stayId, decision.round),
              at,
            },
          ],
          undefined,
          { counted: true },
        );
        if (created === 0) continue;
        sent += created;
        await insertAuditEvent(tx, {
          at,
          actorId: null,
          actorRoles: [],
          action: 'create',
          entity: 'stalled_reminder',
          entityId: c.stayId,
          quoteId: c.quoteId,
          before: null,
          after: {
            quoteNumber: c.quoteNumber,
            stageKey: c.stageKey,
            userId,
            round: decision.round,
            max: settings.max,
            businessDays: decision.businessDays,
          },
          createdBy: null,
        });
      }
      return sent;
    };

    let reminded = 0;
    let failed = 0;
    const quoteNumbers: string[] = [];
    for (const c of candidates) {
      try {
        // A savepoint per quote: a throw rolls back this quote's rows only, and the run goes on.
        const sent = await tx.transaction((sp) => remindQuote(sp, c));
        if (sent > 0) {
          reminded += sent;
          quoteNumbers.push(c.quoteNumber);
        }
      } catch (err) {
        failed += 1;
        deps.logger.error(
          { quoteNumber: c.quoteNumber, code: (err as { code?: string }).code ?? 'unknown' },
          'stalled reminder skipped for one quote',
        );
      }
    }
    return { outcome: 'succeeded' as const, reminded, quoteNumbers, failed };
  });
}

/** One run, if the switch is on and no other instance is running one. Never throws. */
export async function runStalledReminders(
  deps: StalledRemindersDeps,
): Promise<StalledRemindersResult> {
  const at = (deps.now ?? (() => new Date()))();
  try {
    // Off: read the switch and stop. No lock, no row, no log line.
    const enabled = await withSystemContext(
      deps.database,
      async (tx) => (await getSetting(tx, STALLED_REMINDERS_ENABLED_SETTING)) === true,
    );
    if (!enabled) return { outcome: 'off', ...EMPTY };
    const lock = await withAdvisoryLock(deps.sql, ADVISORY_LOCKS.stalledReminders, () =>
      remindLocked(deps, at),
    );
    if (!lock.acquired) {
      deps.logger.info({}, 'stalled reminders skipped: another instance holds the lock');
      return { outcome: 'skipped', ...EMPTY };
    }
    if (lock.result.outcome !== 'off') {
      deps.logger.info(
        {
          reminded: lock.result.reminded,
          quotes: lock.result.quoteNumbers.length,
          failed: lock.result.failed,
        },
        'stalled reminders finished',
      );
    }
    return lock.result;
  } catch (err) {
    deps.logger.error(
      { code: (err as { code?: string }).code ?? 'unknown' },
      'stalled reminders failed',
    );
    return { outcome: 'failed', ...EMPTY };
  }
}

export interface StalledRemindersScheduler {
  /** Run now, whatever the hour (tests and a manual run). */
  runNow(): Promise<StalledRemindersResult>;
  /** The scheduled check: runs once per US Central day, from the configured hour. */
  tick(): Promise<StalledRemindersResult | null>;
  start(): void;
  stop(): Promise<void>;
}

export interface StalledRemindersScheduleOptions {
  /**
   * Development and end-to-end runs only (`STALLED_REMINDER_EVERY_CHECK`, refused in production): run at
   * every check from the configured hour instead of once a day, so a retried end-to-end test gets a run of
   * its own. The dedupe keys and the repeat interval still keep a quote to one reminder per round.
   */
  everyCheck?: boolean;
  /**
   * FB-56, FB-57: other daily nudges that ride this schedule (the same hour, the same check), each run once
   * per US Central day; each reads its own switch and does nothing while it is off. A failure of one never
   * stops the stalled-item run or another task.
   */
  daily?: readonly DailyNudgeTask[];
}

/** A daily nudge run by the stalled-item schedule (FB-56's offer-sent prompt, FB-57's time budgets). */
export interface DailyNudgeTask {
  name: string;
  run(): Promise<{ outcome: string }>;
}

/**
 * In-process schedule: every `checkSeconds` it asks whether today's run is due (from the configured hour,
 * US Central) and runs it once per day. `checkSeconds` 0 = no schedule.
 */
export function createStalledRemindersScheduler(
  deps: StalledRemindersDeps,
  checkSeconds: number,
  options: StalledRemindersScheduleOptions = {},
): StalledRemindersScheduler {
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<StalledRemindersResult> | null = null;
  /** The Central day this process last completed a run for (a restart may run it again: harmless). */
  let ranDay: string | null = null;
  /** The same, per daily nudge task. */
  const taskDays = new Map<string, string>();
  const runNow = () => {
    inFlight ??= runStalledReminders(deps).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
  const tick = async (): Promise<StalledRemindersResult | null> => {
    try {
      const at = (deps.now ?? (() => new Date()))();
      const hour = await withSystemContext(deps.database, (tx) =>
        getSetting(tx, STALLED_REMINDER_HOUR_SETTING),
      );
      const day = stalledRunDay(at, stalledReminderSettings({ hourCentral: hour }).hourCentral);
      if (!day) return null;
      for (const task of options.daily ?? []) {
        if (taskDays.get(task.name) === day && !options.everyCheck) continue;
        const r = await task.run().catch(() => ({ outcome: 'failed' }));
        // Off or failed: the day stays open for this task, as for the reminders below.
        if (r.outcome === 'succeeded') taskDays.set(task.name, day);
      }
      if (ranDay === day && !options.everyCheck) return null;
      const result = await runNow();
      // Off or failed: the day stays open, so switching it on later the same day still runs today.
      if (result.outcome === 'succeeded') ranDay = day;
      return result;
    } catch {
      return null;
    }
  };
  return {
    runNow,
    tick,
    start() {
      if (checkSeconds <= 0 || timer) return;
      timer = setInterval(() => void tick(), checkSeconds * 1000);
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await inFlight?.catch(() => undefined);
    },
  };
}
