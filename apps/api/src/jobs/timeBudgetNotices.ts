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
  listLatestTimeNotes,
  listStaysForQuotes,
  listStalledReminderHistory,
  listTimeBudgetCandidates,
  loadQuoteStates,
  loadWorkflowConfigInput,
} from '@ccq/db/repos';
import {
  TIME_BUDGET_ENABLED_SETTING,
  TIME_BUDGET_OVER_TYPE,
  budgetStages,
  parseWorkflowConfig,
  stalledReminderRecipients,
  timeBudgetDedupeKey,
  timeBudgetNoticeDue,
  timeBudgetOverText,
  type Role,
} from '@ccq/domain';
import type { Sql } from 'postgres';

import { createNotifications } from '../services/notificationService';
import {
  loadMoveContext,
  loadStageAverages,
  loadTimeBudgetSettings,
  quoteBudget,
  type BudgetFacts,
} from '../services/time-budget';

/**
 * FB-57 (N1210-19; provisional, `time_budget_enabled` seeded off): "your stage has used its share of the
 * time to the needed-by date". Run once a day by FB-47's reminder schedule (the same hour, the same
 * scheduler: no second job runner), on one instance only (`pg_try_advisory_lock`): every active quote with
 * a needed-by date whose current stage has used `time_budget_notify_at_pct` of its budget gets one in-app
 * notice (`quote.time_budget_over`) to whoever has the move (FB-47's `stalledReminderRecipients`), with
 * the knock-on for the stages after it. Again every `time_budget_repeat_days`, at most `time_budget_max`
 * times per stay in a stage. "I need more time" holds it back for the repeat interval. FB-47's own
 * stalled-item rule is separate and unchanged.
 *
 * - **Off changes nothing**: the run reads the switch and stops (no lock, no row, no log line).
 * - **Idempotent**: the dedupe key carries the stay and the round, so a re-run writes nothing twice; the
 *   rounds already sent are read back from the notices (FB-47's history reader, keyed by the stay).
 * - Never changes a quote; emails only if `email_default_modes` names the type. An audit row per notice
 *   naming the quote, the stage, the person and the counts.
 * - One bad quote stops only itself (a savepoint per quote). Never throws into the scheduler.
 */

export interface TimeBudgetNoticesLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface TimeBudgetNoticesDeps {
  database: Database;
  sql: Sql;
  logger: TimeBudgetNoticesLogger;
  now?: () => Date;
}

export interface TimeBudgetNoticesResult {
  outcome: 'succeeded' | 'failed' | 'skipped' | 'off';
  /** In-app notices written (one per person per quote). */
  notified: number;
  quoteNumbers: string[];
  failed: number;
}

const EMPTY = { notified: 0, quoteNumbers: [] as string[], failed: 0 };

async function noticeLocked(
  deps: TimeBudgetNoticesDeps,
  at: Date,
): Promise<TimeBudgetNoticesResult> {
  return withSystemContext(deps.database, async (tx) => {
    const settings = await loadTimeBudgetSettings(tx);
    if (!settings.enabled) return { outcome: 'off' as const, ...EMPTY };
    const workflow = parseWorkflowConfig(await loadWorkflowConfigInput(tx));
    const stages = budgetStages(workflow.stages, settings.baselineDays);
    const candidates = await listTimeBudgetCandidates(
      tx,
      stages.map((s) => s.key),
    );
    if (candidates.length === 0) return { outcome: 'succeeded' as const, ...EMPTY };

    const ids = candidates.map((c) => c.quoteId);
    const [states, stays, history, notes, averages, ctx] = await Promise.all([
      loadQuoteStates(tx, ids),
      listStaysForQuotes(tx, ids),
      listStalledReminderHistory(tx, TIME_BUDGET_OVER_TYPE, ids),
      listLatestTimeNotes(tx, ids),
      loadStageAverages(tx, stages),
      loadMoveContext(tx),
    ]);
    const facts: BudgetFacts = { workflow, settings, stages, history: averages, ctx };
    const members = new Map<Role, string[]>();
    const membersOf = async (db: DbOrTx, role: Role) => {
      if (!members.has(role)) members.set(role, await listActiveUserIdsWithRoles(db, [role]));
      return members.get(role)!;
    };

    const noticeQuote = async (sp: DbOrTx, c: (typeof candidates)[number]): Promise<number> => {
      const state = states.get(c.quoteId);
      if (!state) return 0;
      const qb = quoteBudget(facts, state, stays.get(c.quoteId) ?? [], c.neededBy, at);
      const prior = history.find((h) => h.quoteId === c.quoteId && h.stayId === c.stayId) ?? null;
      const lastNoteAt =
        notes.find((n) => n.quoteId === c.quoteId && n.stageKey === c.stageKey)?.lastAt ?? null;
      const decision = timeBudgetNoticeDue({
        settings,
        budget: qb.budget,
        canAct: qb.canAct,
        stayId: c.stayId,
        prior,
        lastNoteAt,
        now: at,
      });
      if (!decision.due || qb.budget.kind === 'none') return 0;

      const people = new Set<string>();
      for (const entry of stalledReminderRecipients(workflow, state, qb.move, ctx)) {
        const userIds =
          entry.recipient.kind === 'user'
            ? [entry.recipient.userId]
            : await membersOf(sp, entry.recipient.role);
        for (const userId of userIds) people.add(userId);
      }
      const text = timeBudgetOverText({ quoteNumber: c.quoteNumber, budget: qb.budget });
      const b = qb.budget;
      let sent = 0;
      for (const userId of people) {
        const created = await createNotifications(
          sp,
          [
            {
              userId,
              type: TIME_BUDGET_OVER_TYPE,
              quoteId: c.quoteId,
              title: text.title,
              body: text.body,
              payload: {
                stageKey: c.stageKey,
                stayId: c.stayId,
                round: String(decision.round),
                usedDays: String(b.current.usedDays),
                limitDays: String(b.limitDays),
              },
              dedupeKey: timeBudgetDedupeKey(c.quoteId, c.stayId, decision.round),
              at,
            },
          ],
          undefined,
          { counted: true },
        );
        if (created === 0) continue;
        sent += created;
        await insertAuditEvent(sp, {
          at,
          actorId: null,
          actorRoles: [],
          action: 'create',
          entity: 'time_budget_notice',
          entityId: c.stayId,
          quoteId: c.quoteId,
          before: null,
          after: {
            quoteNumber: c.quoteNumber,
            stageKey: c.stageKey,
            userId,
            round: decision.round,
            max: settings.max,
            kind: b.kind,
            usedDays: b.current.usedDays,
            budgetDays: b.current.budgetDays,
            averageDays: b.current.averageDays,
            daysLeft: b.daysLeft,
            shortByDays: b.shortByDays,
            neededBy: c.neededBy,
          },
          createdBy: null,
        });
      }
      return sent;
    };

    let notified = 0;
    let failed = 0;
    const quoteNumbers: string[] = [];
    for (const c of candidates) {
      try {
        // A savepoint per quote: a throw rolls back this quote's rows only, and the run goes on.
        const sent = await tx.transaction((sp) => noticeQuote(sp, c));
        if (sent > 0) {
          notified += sent;
          quoteNumbers.push(c.quoteNumber);
        }
      } catch (err) {
        failed += 1;
        deps.logger.error(
          { quoteNumber: c.quoteNumber, code: (err as { code?: string }).code ?? 'unknown' },
          'time-budget notice skipped for one quote',
        );
      }
    }
    return { outcome: 'succeeded' as const, notified, quoteNumbers, failed };
  });
}

/** One run, if the switch is on and no other instance is running one. Never throws. */
export async function runTimeBudgetNotices(
  deps: TimeBudgetNoticesDeps,
): Promise<TimeBudgetNoticesResult> {
  const at = (deps.now ?? (() => new Date()))();
  try {
    // Off: read the switch and stop. No lock, no row, no log line.
    const enabled = await withSystemContext(
      deps.database,
      async (tx) => (await getSetting(tx, TIME_BUDGET_ENABLED_SETTING)) === true,
    );
    if (!enabled) return { outcome: 'off', ...EMPTY };
    const lock = await withAdvisoryLock(deps.sql, ADVISORY_LOCKS.timeBudgetNotices, () =>
      noticeLocked(deps, at),
    );
    if (!lock.acquired) {
      deps.logger.info({}, 'time-budget notices skipped: another instance holds the lock');
      return { outcome: 'skipped', ...EMPTY };
    }
    if (lock.result.outcome !== 'off') {
      deps.logger.info(
        {
          notified: lock.result.notified,
          quotes: lock.result.quoteNumbers.length,
          failed: lock.result.failed,
        },
        'time-budget notices finished',
      );
    }
    return lock.result;
  } catch (err) {
    deps.logger.error(
      { code: (err as { code?: string }).code ?? 'unknown' },
      'time-budget notices failed',
    );
    return { outcome: 'failed', ...EMPTY };
  }
}
