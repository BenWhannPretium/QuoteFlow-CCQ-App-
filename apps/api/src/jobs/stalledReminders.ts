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
 *   stage, the person and the count. Logs carry counts only. Never throws into the scheduler.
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
}

const EMPTY = { reminded: 0, quoteNumbers: [] as string[] };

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

    let reminded = 0;
    const quoteNumbers: string[] = [];
    for (const c of candidates) {
      const state = states.get(c.quoteId);
      if (!state) continue;
      const stay = { id: c.stayId, stageKey: c.stageKey, enteredAt: c.enteredAt };
      const stalled = stalledNextStep(workflow, state, ctx);
      const prior = history.find((h) => h.quoteId === c.quoteId && h.stayId === c.stayId) ?? null;
      const decision = stalledReminderDue({ settings, step: stalled.step, stay, prior, now: at });
      if (!decision.due) continue;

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
      if (sent > 0) {
        reminded += sent;
        quoteNumbers.push(c.quoteNumber);
      }
    }
    return { outcome: 'succeeded' as const, reminded, quoteNumbers };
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
        { reminded: lock.result.reminded, quotes: lock.result.quoteNumbers.length },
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

/**
 * In-process schedule: every `checkMinutes` it asks whether today's run is due (from the configured hour,
 * US Central) and runs it once per day. `checkMinutes` 0 = no schedule.
 */
export function createStalledRemindersScheduler(
  deps: StalledRemindersDeps,
  checkMinutes: number,
): StalledRemindersScheduler {
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<StalledRemindersResult> | null = null;
  /** The Central day this process last completed a run for (a restart may run it again: harmless). */
  let ranDay: string | null = null;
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
      if (!day || ranDay === day) return null;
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
      if (checkMinutes <= 0 || timer) return;
      timer = setInterval(() => void tick(), checkMinutes * 60_000);
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await inFlight?.catch(() => undefined);
    },
  };
}
