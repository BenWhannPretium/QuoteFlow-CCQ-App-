import type {
  QuoteTimeNoteView,
  RequestMoreTimeBody,
  TimeBudgetResponse,
  TimeExtensionReason,
} from '@ccq/contracts';
import { withSystemContext, type Database, type DbOrTx, type Tx } from '@ccq/db';
import {
  getQuoteSummaryByNumber,
  getSetting,
  insertQuoteTimeNote,
  listActiveUserIdsWithRoles,
  listQuoteTimeNotes,
  listRecentClosedStays,
  listStageHistory,
  listValueList,
  loadQuoteState,
  loadWorkflowConfigInput,
  lockQuoteByNumber,
} from '@ccq/db/repos';
import {
  LEAD_REVIEW_KINDS,
  TIME_BUDGET_BASELINE_DAYS_SETTING,
  TIME_BUDGET_ENABLED_SETTING,
  TIME_BUDGET_HISTORY_WINDOW,
  TIME_BUDGET_MAX_SETTING,
  TIME_BUDGET_MIN_HISTORY_SETTING,
  TIME_BUDGET_NOTIFY_AT_PCT_SETTING,
  TIME_BUDGET_REPEAT_DAYS_SETTING,
  TIME_EXTENSION_REASON_LIST,
  TIME_NOTE_MAX,
  budgetStages,
  can,
  canActParty,
  mayAskForMoreTime,
  moreTimeText,
  parseWorkflowConfig,
  stageHistoryAverages,
  stageLeadRoles,
  stageUsedDays,
  stalledLeadRoles,
  stalledNextStep,
  stalledReminderRecipients,
  timeBudget,
  timeBudgetLineText,
  timeBudgetSettings,
  timeNoteDateError,
  type Actor,
  type BudgetStage,
  type LeadReviewKind,
  type QuoteState,
  type StageHistoryAverage,
  type StalledContext,
  type StalledStep,
  type TimeBudget,
  type TimeBudgetSettings,
  type WorkflowConfig,
} from '@ccq/domain';

import { loadEngQueueSettings } from './engineering-view';
import { createNotifications } from './notificationService';
import { ServiceProblem } from './problem';
import { recordAudit, type AuditMeta } from '../plugins/audit';

/**
 * FB-57 (N1210-19; provisional, `time_budget_enabled` seeded off): the time budget from the KAM's
 * needed-by date, its read-only line on the quote, and "I need more time, because …".
 *
 * Reading needs `quote.read` (and the quote, as every quote read). "I need more time" needs `quote.read`
 * on the route and, on the quote, the move: the person FB-47's stalled-item reminder would reach, or a
 * lead of the stage (`mayAskForMoreTime`). It records a `quote_time_note`, audits it, tells the KAM in-app
 * (`quote.progress`, as the quote's other news) and pauses the time-budget notice for the stage. It never
 * changes the needed-by date and never moves the quote. With the switch off the read is `enabled: false`
 * and the write is refused (409).
 */

export type TimeBudgetWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export async function loadTimeBudgetSettings(db: DbOrTx): Promise<TimeBudgetSettings> {
  const [enabled, baselineDays, minHistory, notifyAtPct, repeatDays, max] = await Promise.all([
    getSetting(db, TIME_BUDGET_ENABLED_SETTING),
    getSetting(db, TIME_BUDGET_BASELINE_DAYS_SETTING),
    getSetting(db, TIME_BUDGET_MIN_HISTORY_SETTING),
    getSetting(db, TIME_BUDGET_NOTIFY_AT_PCT_SETTING),
    getSetting(db, TIME_BUDGET_REPEAT_DAYS_SETTING),
    getSetting(db, TIME_BUDGET_MAX_SETTING),
  ]);
  return timeBudgetSettings({ enabled, baselineDays, minHistory, notifyAtPct, repeatDays, max });
}

/** What "whose move is it" needs beyond the quote (as FB-47's job loads it). */
export async function loadMoveContext(db: DbOrTx): Promise<StalledContext> {
  const [npiEnabled, engQueue] = await Promise.all([
    getSetting(db, 'handoff_npi_assignment_enabled'),
    loadEngQueueSettings(db),
  ]);
  const leadIds = {} as Record<LeadReviewKind, ReadonlySet<string>>;
  for (const kind of LEAD_REVIEW_KINDS) {
    leadIds[kind] = new Set(await listActiveUserIdsWithRoles(db, stalledLeadRoles(kind)));
  }
  return {
    npiAssignmentEnabled: npiEnabled === true,
    leadIds,
    backupAssigners: engQueue.backupAssignerUserIds,
  };
}

/** The stages' averages from the most recent closed stays. */
export async function loadStageAverages(
  db: DbOrTx,
  stages: readonly BudgetStage[],
): Promise<Record<string, StageHistoryAverage>> {
  return stageHistoryAverages(
    await listRecentClosedStays(
      db,
      stages.map((s) => s.key),
      TIME_BUDGET_HISTORY_WINDOW,
    ),
  );
}

/** Everything a quote's budget is worked out from, beyond the quote itself. */
export interface BudgetFacts {
  workflow: WorkflowConfig;
  settings: TimeBudgetSettings;
  stages: BudgetStage[];
  history: Record<string, StageHistoryAverage>;
  ctx: StalledContext;
}

export interface QuoteBudget {
  budget: TimeBudget;
  move: StalledStep;
  /** Someone who can act has the move (not the customer, not nobody, not on hold or closed). */
  canAct: boolean;
}

/** The quote's budget and whose move it is, from its state and its stays. */
export function quoteBudget(
  facts: BudgetFacts,
  state: QuoteState,
  stays: readonly { stageKey: string; enteredAt: Date; exitedAt: Date | null }[],
  neededBy: string | null,
  now: Date,
): QuoteBudget {
  const move = stalledNextStep(facts.workflow, state, facts.ctx);
  const budget = timeBudget({
    settings: facts.settings,
    stages: facts.stages,
    neededBy,
    now,
    stageKey: state.stageKey,
    status: state.status,
    waitingOnCustomer: move.step.waitingOn === 'customer',
    used: stageUsedDays(stays, state.holds, now),
    history: facts.history,
  });
  return { budget, move, canAct: canActParty(move.step) };
}

const ENTITY = 'quote_time_note';

export class TimeBudgetService {
  private readonly now: () => Date;

  /**
   * `database`: the stage averages are read in system context, over every quote (counts and mean days
   * per stage, nothing about any one quote), so the line on the quote and the daily notice agree. Without
   * it (unit wiring) they are read in the caller's transaction.
   */
  constructor(private readonly opts: { database?: Database; now?: () => Date } = {}) {
    this.now = opts.now ?? (() => new Date());
  }

  private async averages(tx: Tx, stages: readonly BudgetStage[]) {
    return this.opts.database
      ? withSystemContext(this.opts.database, (sys) => loadStageAverages(sys, stages))
      : loadStageAverages(tx, stages);
  }

  private async load(tx: Tx, actor: Actor, quoteNumber: string, lock: boolean) {
    if (lock) await lockQuoteByNumber(tx, quoteNumber);
    const row = await getQuoteSummaryByNumber(tx, quoteNumber);
    const state = row ? await loadQuoteState(tx, row.quote.id) : undefined;
    if (!row || !state || !can(actor, 'quote.read', state)) {
      throw new ServiceProblem(404, 'not-found', `No quote ${quoteNumber}`);
    }
    const settings = await loadTimeBudgetSettings(tx);
    if (!settings.enabled) return { quote: row.quote, state, settings, budget: null };
    const workflow = parseWorkflowConfig(await loadWorkflowConfigInput(tx));
    const stages = budgetStages(workflow.stages, settings.baselineDays);
    const [history, ctx, stays] = await Promise.all([
      this.averages(tx, stages),
      loadMoveContext(tx),
      listStageHistory(tx, row.quote.id),
    ]);
    const facts: BudgetFacts = { workflow, settings, stages, history, ctx };
    const qb = quoteBudget(facts, state, stays, row.quote.quoteNeededBy ?? null, this.now());
    const canAsk =
      state.status === 'active' &&
      qb.budget.kind !== 'none' &&
      qb.canAct &&
      mayAskForMoreTime({
        recipients: stalledReminderRecipients(workflow, state, qb.move, ctx),
        leadRoles: stageLeadRoles(state.stageKey),
        actor,
      });
    return { quote: row.quote, state, settings, budget: { ...qb, facts, canAsk } };
  }

  private async reasons(tx: Tx): Promise<(TimeExtensionReason & { active: boolean })[]> {
    const rows = await listValueList(tx, TIME_EXTENSION_REASON_LIST, { activeOnly: false });
    return rows.map((r) => ({
      code: r.code,
      label: r.label,
      needsNote: (r.meta as { freeText?: unknown } | null)?.freeText === true,
      active: r.active,
    }));
  }

  private async response(
    tx: Tx,
    ctx: Awaited<ReturnType<TimeBudgetService['load']>>,
  ): Promise<TimeBudgetResponse> {
    const off: TimeBudgetResponse = {
      enabled: false,
      kind: 'none',
      line: null,
      over: false,
      stageKey: null,
      stageLabel: null,
      canAskForMoreTime: false,
      reasons: [],
      noteMaxLength: TIME_NOTE_MAX,
      notes: [],
    };
    if (!ctx.budget) return off;
    const { budget, facts, canAsk } = ctx.budget;
    const [reasons, notes] = await Promise.all([
      this.reasons(tx),
      listQuoteTimeNotes(tx, ctx.quote.id),
    ]);
    const stageLabel = (key: string) =>
      facts.workflow.stages.find((s) => s.key === key)?.label ?? key;
    const reasonLabel = (code: string) => reasons.find((r) => r.code === code)?.label ?? code;
    return {
      enabled: true,
      kind: budget.kind,
      line: timeBudgetLineText(budget),
      over: budget.kind !== 'none' && budget.over,
      stageKey: budget.kind === 'none' ? null : budget.current.key,
      stageLabel: budget.kind === 'none' ? null : budget.current.label,
      canAskForMoreTime: canAsk,
      reasons: canAsk
        ? reasons
            .filter((r) => r.active)
            .map(({ code, label, needsNote }) => ({ code, label, needsNote }))
        : [],
      noteMaxLength: TIME_NOTE_MAX,
      notes: notes.map((n): QuoteTimeNoteView => ({
        id: n.id,
        stageKey: n.stageKey,
        stageLabel: stageLabel(n.stageKey),
        reasonCode: n.reasonCode,
        reasonLabel: reasonLabel(n.reasonCode),
        note: n.note,
        newDate: n.newDate,
        createdByName: n.createdByName,
        createdAt: n.createdAt.toISOString(),
        text: `${stageLabel(n.stageKey)} asked for more time: ${reasonLabel(n.reasonCode)}.`,
      })),
    };
  }

  async view(withTx: TimeBudgetWithTx, actor: Actor, quoteNumber: string) {
    return withTx(async (tx) => this.response(tx, await this.load(tx, actor, quoteNumber, false)));
  }

  /** "I need more time, because …". */
  async askForMoreTime(
    withTx: TimeBudgetWithTx,
    actor: Actor,
    quoteNumber: string,
    body: RequestMoreTimeBody,
    meta: AuditMeta,
  ): Promise<TimeBudgetResponse> {
    return withTx(async (tx) => {
      const ctx = await this.load(tx, actor, quoteNumber, true);
      if (!ctx.budget) {
        throw new ServiceProblem(409, 'time-budget-off', 'Time budgets are switched off');
      }
      if (ctx.budget.budget.kind === 'none') {
        throw new ServiceProblem(
          409,
          'invalid-state',
          'This quote has no time budget (no needed-by date, or a stage after Final Review)',
        );
      }
      if (!ctx.budget.canAsk) {
        throw new ServiceProblem(
          403,
          'forbidden',
          'Only the person whose move it is on this quote, or a lead of its stage, can ask for more time',
        );
      }
      const reasons = await this.reasons(tx);
      const reason = reasons.find((r) => r.code === body.reasonCode && r.active);
      const note = body.note?.trim() ? body.note.trim() : null;
      const newDate = body.newDate?.trim() ? body.newDate.trim() : null;
      const now = this.now();
      const invalid = (path: string, message: string) =>
        new ServiceProblem(422, 'validation', message, {
          errors: [{ path, message, code: 'INVALID_VALUE' }],
        });
      if (!reason) throw invalid('/reasonCode', 'Choose a reason from the list');
      if (reason.needsNote && !note) throw invalid('/note', 'Say why in a few words');
      if (note && note.length > TIME_NOTE_MAX) {
        throw invalid('/note', `Keep the reason to ${TIME_NOTE_MAX} characters`);
      }
      const dateError = newDate ? timeNoteDateError(newDate, now) : null;
      if (dateError) throw invalid('/newDate', dateError);

      const stageKey = ctx.state.stageKey;
      const stageLabel = ctx.budget.budget.current.label;
      const row = await insertQuoteTimeNote(tx, {
        quoteId: ctx.quote.id,
        stageKey,
        reasonCode: reason.code,
        note,
        newDate,
        createdBy: actor.userId,
        at: now,
      });
      await recordAudit(tx, actor, meta, {
        action: 'create',
        entity: ENTITY,
        entityId: row.id,
        quoteId: ctx.quote.id,
        after: {
          quoteNumber: ctx.quote.quoteNumber,
          stageKey,
          reasonCode: reason.code,
          note,
          newDate,
          neededBy: ctx.quote.quoteNeededBy ?? null,
        },
        at: now,
      });
      // The KAM is told, in their quote's news (quote.progress), unless they asked themselves.
      if (ctx.state.kamUserId !== actor.userId) {
        const text = moreTimeText({
          quoteNumber: ctx.quote.quoteNumber,
          stageLabel,
          reasonLabel: reason.label,
          note,
          newDate,
        });
        await createNotifications(tx, [
          {
            userId: ctx.state.kamUserId,
            type: 'quote.progress',
            quoteId: ctx.quote.id,
            title: text.title,
            body: text.body,
            payload: { stageKey, timeNoteId: row.id },
            dedupeKey: `quote.progress:time-note:${row.id}`,
            at: now,
          },
        ]);
      }
      return this.response(tx, ctx);
    });
  }
}
