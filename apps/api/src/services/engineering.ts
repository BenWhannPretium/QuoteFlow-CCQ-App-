import {
  ENGINEERING_PROBLEM_CODES,
  EngReviewBody as EngReviewBodySchema,
  type AssignmentBody,
  type AssignmentResponse,
  type BulkReassignBody,
  type BulkReassignResponse,
  type CapacityLoadFilters,
  type CapacitySignoffBody,
  type CapacityEvidenceBody,
  type EngineeringDetail,
  type EngQueueFilters,
  type EngQueueItem,
  type EngQueueResponse,
  type EngReviewBody,
  type StageTimesResponse,
} from '@ccq/contracts';
import type { Tx } from '@ccq/db';
import {
  deleteCapacityEvidence,
  deleteEngCostLine,
  listEngCostLines,
  upsertEngCostLine,
  ensurePrimaryItem,
  getEngReview,
  getEngReviewForItem,
  getQuoteByNumber,
  getUserWithRoles,
  insertActivityEvent,
  insertCapacityEvidence,
  listAssignableEngineers,
  listAssignableSchedulers,
  listCapacityEvidence,
  listEngReviews,
  listQuoteItems,
  listCapacityEvidenceWithNames,
  listAppliedOverridesForQuotes,
  listEngQueueRows,
  listHolds,
  listHoldsForQuotes,
  listStageHistory,
  listUsersByIds,
  listValueList,
  loadQuoteState,
  loadWorkflowConfigInput,
  markCapacityReady,
  resetEngReviewAcceptance,
  updateCapacityEvidence,
  updateQuote,
  upsertEngReview,
  type EngQueueRow,
  type Quote,
} from '@ccq/db/repos';
import {
  ASSIGNABLE_ROLES,
  ENG_QUEUE_STAGE_KEY,
  SCHEDULER_ROLES,
  agingBucket,
  agingBucketLabels,
  asUserId,
  businessDaysBetween,
  canSeeCommercialFields,
  isCommercialKey,
  can,
  canAssignEngQueue,
  annualCapacityUnits,
  canEditCapacity,
  canEditEngReview,
  lockedFor,
  capacityLockedFor,
  engineeringParts,
  engineeringReviewStatus,
  isNewToReader,
  rolesWithPermission,
  LEAD_REVIEW,
  computeTimeInStage,
  countByAgingBucket,
  engineeringCompleteness,
  filterEngQueue,
  holdsPermission,
  normalizeSolutionExtras,
  validateSolutionExtras,
  packOutRuleErrors,
  packOutOtherNoteErrors,
  freeTextCodes,
  DomainError,
  PACK_OUT_MAX,
  normalizeCostEstimate,
  normalizeCostLines,
  normalizePackOutCounts,
  packMethodCountField,
  packOutFigures,
  validateCostEstimate,
  validateCostLines,
  budgetaryCapitalUsd,
  likeItemNoteIssue,
  costTotals,
  parseWorkflowConfig,
  planAccept,
  planAssignment,
  planCapacityAssigned,
  planCapacityEvidence,
  planCapacityReady,
  planCapacitySignoff,
  planSchedulerAssignment,
  planSolutionPick,
  roundPct,
  sortEngQueue,
  storedUtilizationPct,
  computeUtilization,
  utilizationLevel,
  EXCEEDS_CAPACITY_MESSAGE,
  summarizeStageTimes,
  type Actor,
  type CapacitySignoffStatus,
  type EngQueueEntry,
  type EngQueueSettings,
  type IntakeConfig,
  type QuoteState,
  type ReturnTarget,
  type WorkflowConfig,
  type Role,
  itemName,
} from '@ccq/domain';
import type { FastifyBaseLogger } from 'fastify';

import { csvCell } from './auditAdmin';
import { capacityLoad, capacityLoadCsv } from './capacity-load';
import { returnForCapacityBlock, reviewColumns, writeCapacitySignoff } from './capacity-signoff';
import {
  itemEvidenceCounts,
  loadAssignmentRules,
  loadCapacityBasis,
  loadCapacitySignoffMinEvidence,
  loadEngQueueSettings,
  loadMachineTypeProcessMap,
  loadPackOutRule,
  loadEngineeringCostLines,
  loadBudgetaryCapitalBasis,
  loadLikeItemMaxLength,
  engineeringView,
  suggestedEngineerFor,
} from './engineering-view';
import { deliverPlanned } from './handoff-notifications';
import { loadIntakeConfig } from './intake';
import { quoteIntakeValues, shipCityState } from './intake-facts';
import {
  returnToAssignee,
  submitCapacityToLead,
  submitToLead,
  type LeadReviewDeps,
} from './lead-review';
import { assertSectionUnlocked, lockConfig } from './locks';
import { persistNotifications } from './notificationService';
import { ServiceProblem } from './problem';
import { summaryDto, type QuoteReadService, type QuoteViewContext } from './quotes';
import type { ScoringService } from './scoring';
import { engStageLabel } from './stage-label';
import { recordAudit, type AuditMeta } from '../plugins/audit';

export type EngWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** A failure the route turns into problem+json (via `handleProblems`). */
export class EngineeringError extends ServiceProblem {
  override name = 'EngineeringError';
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

const CONFLICT_CODES = new Set([
  'WRONG_STAGE',
  'QUOTE_CLOSED',
  'ALREADY_ACCEPTED',
  // Lead review
  'ALREADY_SUBMITTED',
  'NOT_SUBMITTED',
  'LOCKED_FOR_REVIEW',
]);

/** Domain errors → 403 (not permitted), 409 (wrong state) or 422 (bad input, every error listed). */
function fail(errors: readonly DomainError[]): never {
  const forbidden = errors.filter((e) => e.code === 'NOT_PERMITTED');
  if (forbidden.length > 0) {
    throw new EngineeringError(
      403,
      ENGINEERING_PROBLEM_CODES.notPermitted,
      forbidden.map((e) => e.message).join('; '),
    );
  }
  const conflict = errors.find((e) => CONFLICT_CODES.has(e.code));
  if (conflict) {
    throw new EngineeringError(409, ENGINEERING_PROBLEM_CODES.conflict, conflict.message);
  }
  throw new EngineeringError(
    422,
    ENGINEERING_PROBLEM_CODES.rejected,
    'The change was not accepted',
    {
      errors: errors.map((e) => ({
        path: e.field ? `/${e.field}` : '/',
        message: e.message,
        code: e.code,
      })),
    },
  );
}

const notFound = (quoteNumber: string) =>
  new EngineeringError(404, ENGINEERING_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);

export interface EngineeringServiceOptions {
  quotes: QuoteReadService;
  scoring: ScoringService;
  log?: FastifyBaseLogger;
  now?: () => Date;
}

interface QueueContext {
  ctx: QuoteViewContext;
  workflow: WorkflowConfig;
  settings: EngQueueSettings;
  intake: IntakeConfig;
  stageLabel: string;
  tierOrder: string[];
}

/**
 * B-10 engineering queue and Engineering Review (F-04, CR-14/15/19, DEC-26). Rules are the domain's
 * (`engineering/`): who may assign, accept and edit, the capacity-evidence merge, queue order and
 * aging. G2 itself goes through the generic gate route.
 */
export class EngineeringService {
  private readonly now: () => Date;

  constructor(private readonly opts: EngineeringServiceOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  /** FB-61: "Capacity by line" (`services/capacity-load.ts`). */
  capacityLoad(withTx: EngWithTx, actor: Actor, filters: CapacityLoadFilters) {
    return capacityLoad(withTx, actor, filters);
  }

  /** FB-61: the same groups as a CSV, audited as an export. */
  capacityLoadCsv(withTx: EngWithTx, actor: Actor, filters: CapacityLoadFilters, meta: AuditMeta) {
    return capacityLoadCsv(withTx, actor, filters, meta, this.now());
  }

  private async queueContext(tx: Tx, actor: Actor, now: Date): Promise<QueueContext> {
    const [ctx, intake, workflow] = await Promise.all([
      this.opts.quotes.context(tx, actor, now),
      loadIntakeConfig(tx),
      loadWorkflowConfigInput(tx).then(parseWorkflowConfig),
    ]);
    const tierOrder = [...(ctx.model?.tiers ?? [])].sort((a, b) => b.min - a.min).map((t) => t.key);
    return {
      ctx,
      workflow,
      settings: ctx.engQueue,
      intake,
      stageLabel:
        workflow.stages.find((s) => s.key === ENG_QUEUE_STAGE_KEY)?.label ?? ENG_QUEUE_STAGE_KEY,
      tierOrder,
    };
  }

  private item(
    row: EngQueueRow,
    qc: QueueContext,
    holds: { startedAt: Date; endedAt: Date | null }[],
    now: Date,
    suggestedEngineer: EngQueueItem['suggestedEngineer'] = null,
  ): EngQueueItem & { entry: EngQueueEntry } {
    const q = row.quote;
    const summary = summaryDto(row, qc.ctx);
    const entered = row.enteredQueueAt ?? q.submittedAt ?? q.createdAt;
    const days = businessDaysBetween(entered, now);
    const bucket = agingBucket(days, qc.settings.agingDays);
    const [stageTime] = computeTimeInStage(
      [{ stageKey: q.stageKey, enteredAt: entered, exitedAt: null }],
      holds,
      now,
    );
    const completeness = engineeringCompleteness(
      quoteIntakeValues(q, row.customerName),
      qc.intake,
      q.submittedAt ?? now,
    );
    const pinned = q.queuePositionOverridden && q.queuePosition !== null;
    const state = {
      stageKey: q.stageKey,
      status: q.status as QuoteState['status'],
      kamUserId: asUserId(q.kamUserId),
      assignedEngineerId: q.assignedEngineerId ? asUserId(q.assignedEngineerId) : null,
      assignedSchedulerId: q.assignedSchedulerId ? asUserId(q.assignedSchedulerId) : null,
      engSubmittedAt: q.engSubmittedAt,
      capacitySubmittedAt: q.capacitySubmittedAt,
      ...(q.region ? { region: q.region } : {}),
    };
    // FB-22 (N17-14): "Ready for lead review" once every part is in (D2: a lead's own part needs no submit).
    const review = {
      submittedAt: q.engSubmittedAt,
      submittedBy: q.engSubmittedBy,
      returnedAt: q.engReturnedAt,
      returnedBy: q.engReturnedBy,
      returnNote: q.engReturnNote,
      returnedTo: q.engReturnedTo,
      capacitySubmittedAt: q.capacitySubmittedAt,
      capacitySubmittedBy: q.capacitySubmittedBy,
    };
    const parts = engineeringParts(state, review, row.assignedEngineerIsLead);
    const leadReview = engineeringReviewStatus(state, review, parts);
    return {
      ...summary,
      enteredQueueAt: iso(entered),
      businessDaysInQueue: days,
      agingBucket: bucket,
      activeMsInStage: stageTime?.activeMs ?? 0,
      assignedEngineerId: q.assignedEngineerId,
      assignedEngineerName: row.assignedEngineerName ?? null,
      assignedAt: iso(q.assignedAt),
      // FB-16 (W13-15): the production scheduler and where capacity stands.
      assignedSchedulerId: q.assignedSchedulerId,
      assignedSchedulerName: row.assignedSchedulerName ?? null,
      capacitySignoffStatus: (row.capacitySignoffStatus as CapacitySignoffStatus | null) ?? null,
      acceptedAt: iso(row.acceptedAt),
      queueStatus: !q.assignedEngineerId ? 'unassigned' : row.acceptedAt ? 'accepted' : 'assigned',
      leadReview,
      // When the last part came in (the review is waiting on the lead since then).
      submittedAt:
        leadReview === 'submitted'
          ? iso(
              [q.engSubmittedAt, parts.scheduler ? q.capacitySubmittedAt : null]
                .filter((d): d is Date => !!d)
                .sort((a, b) => b.getTime() - a.getTime())[0],
            )
          : null,
      // FB-22 (N17-16): "New" to the reader until they start.
      newToMe: isNewToReader(qc.ctx.actor.userId, {
        assignedEngineerId: q.assignedEngineerId,
        assignedSchedulerId: q.assignedSchedulerId,
        acceptedAt: row.acceptedAt,
        capacityRowCount: row.capacityRowCount,
      }),
      pinned,
      queuePosition: pinned ? q.queuePosition : null,
      drawingStatus: q.drawingStatus,
      sfCloseDate: row.sfCloseDate ?? null,
      ...shipCityState(q.shipTo),
      moldModification: q.modifyExistingMold,
      completeness,
      priorityOverride: null,
      suggestedEngineer,
      canEdit: canEditEngReview(qc.ctx.actor, state, qc.workflow),
      entry: {
        quoteNumber: q.quoteNumber,
        tier: summary.priority.tier,
        score: summary.priority.score,
        enteredQueueAt: entered,
        businessDaysInQueue: days,
        agingBucket: bucket,
        pinnedPosition: pinned ? q.queuePosition : null,
        assignedEngineerId: q.assignedEngineerId,
        productFamily: q.productFamily,
        searchText: [
          q.quoteNumber,
          q.sfOpportunityId,
          row.customerName,
          row.opportunityName,
          row.kamName,
          row.assignedEngineerName,
          row.assignedSchedulerName,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      },
    };
  }

  /** GET /queue/engineering: the whole queue in scope (RLS), aged, ordered and filtered. */
  async queue(withTx: EngWithTx, actor: Actor, query: EngQueueFilters): Promise<EngQueueResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const qc = await this.queueContext(tx, actor, now);
      const rows = await listEngQueueRows(
        tx,
        ENG_QUEUE_STAGE_KEY,
        rolesWithPermission(LEAD_REVIEW.engineering.leadPermission),
      );
      const holds = await listHoldsForQuotes(
        tx,
        rows.map((r) => r.quote.id),
      );
      const byQuote = new Map<string, { startedAt: Date; endedAt: Date | null }[]>();
      for (const h of holds) byQuote.set(h.quoteId, [...(byQuote.get(h.quoteId) ?? []), h]);

      // FB-04 (F-065, T-024): the sales leader's justification travels with the overridden tier.
      const overridden = await listAppliedOverridesForQuotes(
        tx,
        rows.filter((r) => r.quote.priorityTierOverridden).map((r) => r.quote.id),
        'priority_tier',
      );
      // FB-06 (F-062): the routing suggestion, only for people who can assign (they see the engineers).
      const canAssign = canAssignEngQueue(actor, qc.settings);
      const engineers = canAssign
        ? await listAssignableEngineers(tx, ASSIGNABLE_ROLES, ENG_QUEUE_STAGE_KEY)
        : [];
      // FB-16 (W13-15): the production schedulers the lead may assign as the second assignee.
      const schedulers = canAssign
        ? await listAssignableSchedulers(tx, SCHEDULER_ROLES, ENG_QUEUE_STAGE_KEY)
        : [];
      const rules = canAssign ? await loadAssignmentRules(tx) : null;
      const all = rows.map((r) => {
        const suggested =
          rules && !r.quote.assignedEngineerId
            ? suggestedEngineerFor(rules, engineers, {
                processType: r.processType ?? null,
                resin: r.quote.resin ?? null,
              })
            : null;
        const item = this.item(r, qc, byQuote.get(r.quote.id) ?? [], now, suggested);
        const o = overridden.get(r.quote.id);
        if (o) {
          item.priorityOverride = {
            justification: o.justification,
            requestedByName: o.requestedByName,
            appliedAt: iso(o.appliedAt),
          };
        }
        return item;
      });
      const sorted = sortEngQueue(
        all.map((i) => ({ ...i.entry, item: i })),
        qc.tierOrder,
      ).map((e) => e.item);
      const entryOf = (i: (typeof all)[number]) => ({ ...i.entry, item: i });
      const engineer = query.engineer === 'me' ? actor.userId : query.engineer;
      const filtered = filterEngQueue(sorted.map(entryOf), {
        ...(query.tier ? { tiers: query.tier } : {}),
        ...(engineer ? { engineer } : {}),
        ...(query.agedOver !== undefined ? { agedOverDays: query.agedOver } : {}),
        ...(query.bucket ? { agingBuckets: query.bucket } : {}),
        ...(query.productFamily ? { productFamilies: query.productFamily } : {}),
        ...(query.q ? { q: query.q } : {}),
      })
        .map((e) => e.item)
        // Lead review: "Ready for my review" lists what waits on the lead.
        .filter((i) => query.review !== 'ready' || i.leadReview === 'submitted')
        // FB-22 (N17-16): "New to me".
        .filter((i) => query.newToMe !== 'true' || i.newToMe);

      const strip = ({ entry: _e, ...item }: (typeof all)[number]): EngQueueItem => item;
      const pinField = qc.ctx.overrides.fields.find((f) => f.field === 'queue_position');
      return {
        stage: { key: ENG_QUEUE_STAGE_KEY, label: qc.stageLabel },
        aging: {
          edges: qc.settings.agingDays,
          labels: agingBucketLabels(qc.settings.agingDays),
          counts: countByAgingBucket(all.map((i) => i.entry)),
        },
        total: all.length,
        canAssign,
        canDecide: can(actor, 'gate.G2.decide'),
        canPin:
          !!pinField &&
          holdsPermission(actor, 'override.request') &&
          actor.roles.some((r) => pinField.requestRoles.includes(r)),
        readyForReview: all.filter((i) => i.leadReview === 'submitted').length,
        engineers: engineers.map((e) => ({ ...e })),
        schedulers: schedulers.map((s) => ({ ...s })),
        // FB-16: "mine" is my engineering reviews and my capacity requests (as production scheduler).
        mine: sorted
          .filter(
            (i) => i.assignedEngineerId === actor.userId || i.assignedSchedulerId === actor.userId,
          )
          .map(strip),
        items: filtered.map(strip),
      };
    });
  }

  private async loadQuote(tx: Tx, quoteNumber: string): Promise<{ q: Quote; state: QuoteState }> {
    const q = await getQuoteByNumber(tx, quoteNumber);
    if (!q) throw notFound(quoteNumber);
    const state = (await loadQuoteState(tx, q.id))!;
    return { q, state };
  }

  private async detail(tx: Tx, actor: Actor, quoteNumber: string): Promise<EngineeringDetail> {
    const { q, state } = await this.loadQuote(tx, quoteNumber);
    return engineeringView(
      tx,
      actor,
      await loadEngQueueSettings(tx),
      q,
      state,
      await lockConfig(tx),
    );
  }

  /**
   * POST /quotes/:qn/assignment: assign or reassign; recorded, audited and the engineer is told.
   * FB-16 (W13-15): `schedulerId` sets (or, with null, clears) the production scheduler, the second
   * assignee; omitted leaves it as it is. Both are checked before either is written.
   */
  async assign(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    body: AssignmentBody,
    meta: AuditMeta,
  ): Promise<AssignmentResponse> {
    const now = this.now();
    return withTx((tx) =>
      this.assignInTx(tx, actor, quoteNumber, body.engineerId, meta, now, body.schedulerId),
    );
  }

  /**
   * FB-16 (W13-15): set, change or clear the production scheduler. Recorded on the timeline, audited,
   * and the scheduler is told (`quote.capacity_assigned`, with the plant and machine type when the
   * engineer has already saved them, so they are not told a second time that capacity can start).
   */
  private async assignSchedulerInTx(
    tx: Tx,
    actor: Actor,
    q: Quote,
    plan: { from: string | null; to: string | null },
    meta: AuditMeta,
    now: Date,
  ): Promise<string | null> {
    const names = await listUsersByIds(
      tx,
      [plan.from, plan.to].filter((x): x is string => !!x),
    );
    const nameOf = (id: string | null) => names.find((u) => u.id === id)?.displayName ?? null;
    await updateQuote(tx, q.id, {
      assignedSchedulerId: plan.to,
      assignedSchedulerAt: plan.to ? now : null,
      // FB-22 (N17-14): a new (or no) scheduler starts the capacity part afresh.
      capacitySubmittedAt: null,
      capacitySubmittedBy: null,
    });
    await insertActivityEvent(tx, {
      quoteId: q.id,
      type: 'scheduler_assigned',
      actorId: actor.userId,
      at: now,
      payload: {
        from: plan.from,
        fromName: nameOf(plan.from),
        to: plan.to,
        toName: nameOf(plan.to),
      },
      createdBy: actor.userId,
    });
    await recordAudit(tx, actor, meta, {
      action: 'update',
      entity: 'quote',
      entityId: q.id,
      quoteId: q.id,
      before: {
        assignedSchedulerId: plan.from,
        assignedSchedulerAt: iso(q.assignedSchedulerAt),
        ...(q.capacitySubmittedAt ? { capacitySubmittedAt: iso(q.capacitySubmittedAt) } : {}),
      },
      after: {
        assignedSchedulerId: plan.to,
        assignedSchedulerAt: plan.to ? now.toISOString() : null,
        ...(q.capacitySubmittedAt ? { capacitySubmittedAt: null } : {}),
      },
      at: now,
    });
    if (plan.to) {
      const eng = await getEngReview(tx, q.id);
      const ready = await this.capacityStart(tx, eng);
      await deliverPlanned(
        tx,
        planCapacityAssigned(asUserId(plan.to)),
        actor.userId,
        () => ({
          title: `${q.quoteNumber}: capacity is assigned to you`,
          body: ready
            ? `You are the production scheduler on this quote. Capacity can start: ${ready.plant}, ${ready.machine}.`
            : 'You are the production scheduler on this quote. The engineer has not saved the plant and machine type yet; you can start any time.',
          payload: {
            reassigned: plan.from ? 'yes' : 'no',
            ...(ready ? { plant: ready.plant, machine: ready.machine } : {}),
          },
        }),
        q.id,
        { log: this.opts.log, at: now },
      );
      // Told with the assignment: no second "capacity can start" in this stay.
      if (ready && !eng?.capacityReadyAt) await markCapacityReady(tx, q.id, now);
    }
    return nameOf(plan.to);
  }

  /** The plant and machine type labels once both are saved (what "capacity can start" names), else null. */
  private async capacityStart(
    tx: Tx,
    eng: { plantCode: string | null; machineType: string | null } | undefined,
  ): Promise<{ plant: string; machine: string } | null> {
    if (!eng?.plantCode || !eng.machineType) return null;
    const [plants, machines] = await Promise.all([
      listValueList(tx, 'plant', { activeOnly: false }),
      listValueList(tx, 'machine_type', { activeOnly: false }),
    ]);
    return {
      plant: plants.find((p) => p.code === eng.plantCode)?.label ?? eng.plantCode,
      machine: machines.find((m) => m.code === eng.machineType)?.label ?? eng.machineType,
    };
  }

  private async assignInTx(
    tx: Tx,
    actor: Actor,
    quoteNumber: string,
    engineerId: string,
    meta: AuditMeta,
    now: Date,
    /** FB-16: undefined = leave the production scheduler as it is; null = nobody. */
    schedulerId?: string | null,
  ): Promise<AssignmentResponse> {
    const { q, state } = await this.loadQuote(tx, quoteNumber);
    const settings = await loadEngQueueSettings(tx);
    const user = await getUserWithRoles(tx, engineerId);
    const plan = planAssignment(
      actor,
      settings,
      state,
      user ? { id: user.id, roles: user.roles as Role[], active: user.active } : undefined,
    );
    // FB-16: the scheduler is checked with the engineer, so a bad pick changes nothing.
    const schedulerUser = schedulerId ? await getUserWithRoles(tx, schedulerId) : undefined;
    const schedulerPlan =
      schedulerId === undefined
        ? null
        : planSchedulerAssignment(
            actor,
            settings,
            state,
            schedulerId === null
              ? null
              : schedulerUser
                ? {
                    id: schedulerUser.id,
                    roles: schedulerUser.roles as Role[],
                    active: schedulerUser.active,
                  }
                : undefined,
          );
    const errors = [
      ...(plan.ok ? [] : plan.errors),
      ...(schedulerPlan && !schedulerPlan.ok ? schedulerPlan.errors : []),
    ];
    if (!plan.ok || errors.length > 0) fail(errors);

    let assignedSchedulerId = q.assignedSchedulerId;
    let assignedSchedulerName: string | null = null;
    let schedulerChanged = false;
    if (schedulerPlan?.ok && schedulerPlan.changed) {
      assignedSchedulerName = await this.assignSchedulerInTx(
        tx,
        actor,
        q,
        schedulerPlan,
        meta,
        now,
      );
      assignedSchedulerId = schedulerPlan.to;
      schedulerChanged = true;
    } else if (assignedSchedulerId) {
      const [current] = await listUsersByIds(tx, [assignedSchedulerId]);
      assignedSchedulerName = current?.displayName ?? null;
    }
    const schedulerOut = { assignedSchedulerId, assignedSchedulerName, schedulerChanged };
    if (!plan.changed) {
      return {
        quoteNumber,
        assignedEngineerId: plan.to,
        assignedEngineerName: user!.displayName,
        assignedAt: iso(q.assignedAt),
        changed: false,
        ...schedulerOut,
      };
    }
    const names = await listUsersByIds(
      tx,
      [plan.from, plan.to].filter((x): x is string => !!x),
    );
    const nameOf = (id: string | null) => names.find((u) => u.id === id)?.displayName ?? null;

    await updateQuote(tx, q.id, { assignedEngineerId: plan.to, assignedAt: now });
    // A new engineer starts their own review: acceptance is per assignee.
    if (plan.from) await resetEngReviewAcceptance(tx, q.id, { keepCapacitySignoff: true });
    await insertActivityEvent(tx, {
      quoteId: q.id,
      type: 'engineer_assigned',
      actorId: actor.userId,
      at: now,
      payload: {
        from: plan.from,
        fromName: nameOf(plan.from),
        to: plan.to,
        toName: nameOf(plan.to),
      },
      createdBy: actor.userId,
    });
    await recordAudit(tx, actor, meta, {
      action: 'update',
      entity: 'quote',
      entityId: q.id,
      quoteId: q.id,
      before: { assignedEngineerId: plan.from, assignedAt: iso(q.assignedAt) },
      after: { assignedEngineerId: plan.to, assignedAt: now.toISOString() },
      at: now,
    });
    await persistNotifications(
      tx,
      [{ type: 'quote.assigned', recipient: { kind: 'user', userId: asUserId(plan.to) } }],
      {
        quoteId: q.id,
        title: `${quoteNumber} is assigned to you`,
        body: plan.from
          ? 'The engineering review was reassigned to you.'
          : 'You have a new engineering review.',
        excludeUserId: actor.userId,
        payload: { reassigned: plan.from ? 'yes' : 'no' },
      },
      this.opts.log,
    );
    return {
      quoteNumber,
      assignedEngineerId: plan.to,
      assignedEngineerName: nameOf(plan.to),
      assignedAt: now.toISOString(),
      changed: true,
      ...schedulerOut,
    };
  }

  /**
   * B-26 (CCQ demo, 10/20, Bailey): POST /queue/engineering/reassign. Move an engineer's open
   * Engineering Review work (all of it, or the listed quotes) to another engineer in one transaction,
   * e.g. when someone leaves. Each move is recorded, audited and announced like a single assignment.
   * Listed quotes not in the queue or not assigned to `fromUserId` are skipped, with why.
   */
  async bulkReassign(
    withTx: EngWithTx,
    actor: Actor,
    body: BulkReassignBody,
    meta: AuditMeta,
  ): Promise<BulkReassignResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const rows = await listEngQueueRows(tx, ENG_QUEUE_STAGE_KEY);
      // FB-16 (W13-16): messages that name the stage read its configured label.
      const stageName = await engStageLabel(tx);
      const held = rows.filter((r) => r.quote.assignedEngineerId === body.fromUserId);
      const wanted = body.quoteNumbers ? new Set(body.quoteNumbers) : null;
      const skipped: BulkReassignResponse['skipped'] = [];
      for (const n of wanted ?? []) {
        if (!held.some((r) => r.quote.quoteNumber === n)) {
          skipped.push({ quoteNumber: n, reason: `Not in ${stageName} with this engineer` });
        }
      }
      const reassigned: string[] = [];
      for (const row of held) {
        if (wanted && !wanted.has(row.quote.quoteNumber)) continue;
        const r = await this.assignInTx(tx, actor, row.quote.quoteNumber, body.toUserId, meta, now);
        if (r.changed) reassigned.push(r.quoteNumber);
      }
      const [to] = await listUsersByIds(tx, [body.toUserId]);
      return { reassigned, skipped, toUserName: to?.displayName ?? null };
    });
  }

  /**
   * B-26: PUT /quotes/:qn/capacity-signoff. The capacity owner approves or blocks capacity for this
   * stay in the queue (G2 Advance needs it approved). Recorded on the timeline and audited.
   * FB-16: the production scheduler assigned to the quote, or the EngLead. A new block (W13-17) returns
   * the work to the engineer in the same transaction and tells the engineer, the lead and the KAM.
   * FB-44 (N1204-27): approving is refused (422) until every item has
   * `capacity_signoff_min_evidence_per_item` evidence rows; a block and a clear need none.
   */
  async signOffCapacity(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    body: CapacitySignoffBody,
    meta: AuditMeta,
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      const { q, state } = await this.loadQuote(tx, quoteNumber);
      // FB-01 (F-001): the capacity sign-off is part of the engineering section, locked after G2.
      await assertSectionUnlocked(tx, 'engineering', state);
      const [eng, items, rows, minPerItem] = await Promise.all([
        getEngReview(tx, q.id),
        listQuoteItems(tx, q.id),
        listCapacityEvidenceWithNames(tx, q.id),
        loadCapacitySignoffMinEvidence(tx),
      ]);
      const plan = planCapacitySignoff(
        actor,
        state,
        { status: body.status, note: body.note },
        (eng?.capacitySignoffStatus as CapacitySignoffStatus | null | undefined) ?? null,
        // FB-44 (N1204-27): approving needs capacity evidence on every item (a block never does).
        {
          items: itemEvidenceCounts(
            items,
            rows.map(({ row }) => row),
          ),
          minPerItem,
        },
      );
      if (!plan.ok) fail(plan.errors);
      await writeCapacitySignoff(tx, actor, meta, q.id, plan, now);
      // FB-16 (W13-17): a block goes straight back to the engineer, with the blocker's note.
      if (plan.returnsToEngineer && plan.note) {
        await returnForCapacityBlock(tx, actor, meta, q, state, plan.note, now, this.opts.log);
      }
      return this.detail(tx, actor, quoteNumber);
    });
  }

  /** POST /quotes/:qn/eng-review/accept: start the review. */
  async accept(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    meta: AuditMeta,
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      const { q, state } = await this.loadQuote(tx, quoteNumber);
      const eng = await getEngReview(tx, q.id);
      const plan = planAccept(actor, state, eng?.acceptedAt ?? null);
      if (!plan.ok) fail(plan.errors);
      await upsertEngReview(tx, {
        ...reviewColumns(eng),
        quoteId: q.id,
        acceptedAt: now,
        acceptedBy: actor.userId,
        createdBy: eng?.createdBy ?? actor.userId,
      });
      await insertActivityEvent(tx, {
        quoteId: q.id,
        type: 'eng_review_accepted',
        actorId: actor.userId,
        at: now,
        payload: {},
        createdBy: actor.userId,
      });
      await recordAudit(tx, actor, meta, {
        action: 'update',
        entity: 'eng_review',
        entityId: eng?.id ?? null,
        quoteId: q.id,
        before: { acceptedAt: null },
        after: { acceptedAt: now.toISOString(), acceptedBy: actor.userId },
        at: now,
      });
      return this.detail(tx, actor, quoteNumber);
    });
  }

  private leadReviewDeps(): LeadReviewDeps {
    return { quotes: this.opts.quotes, log: this.opts.log, fail, notFound };
  }

  /** POST /quotes/:qn/eng-review/submit: the assigned engineer hands the review to the lead. */
  async submitToLead(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    meta: AuditMeta,
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      await submitToLead(tx, this.leadReviewDeps(), actor, 'engineering', quoteNumber, meta, now);
      return this.detail(tx, actor, quoteNumber);
    });
  }

  /**
   * FB-22 (N17-14): POST /quotes/:qn/eng-review/submit-capacity: the production scheduler assigned to the
   * quote hands the capacity part to the engineering lead.
   */
  async submitCapacityToLead(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    meta: AuditMeta,
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      await submitCapacityToLead(tx, this.leadReviewDeps(), actor, quoteNumber, meta, now);
      return this.detail(tx, actor, quoteNumber);
    });
  }

  /**
   * POST /quotes/:qn/eng-review/send-back: the engineering lead returns it with a note. FB-16 (W13-19):
   * to the engineer (the default) or to the production scheduler assigned to the quote.
   */
  async sendBack(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    note: string,
    meta: AuditMeta,
    target: ReturnTarget = 'assignee',
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      await returnToAssignee(
        tx,
        this.leadReviewDeps(),
        actor,
        'engineering',
        quoteNumber,
        note,
        meta,
        now,
        target,
      );
      return this.detail(tx, actor, quoteNumber);
    });
  }

  private async assertEditable(tx: Tx, actor: Actor, quoteNumber: string) {
    const loaded = await this.loadQuote(tx, quoteNumber);
    const { state } = loaded;
    // FB-01 (F-001): locked after G2 for every role, until a send-back reopens it.
    const config = await lockConfig(tx);
    await assertSectionUnlocked(tx, 'engineering', state, config);
    if (!canEditEngReview(actor, state, config)) {
      if (can(actor, 'engReview.edit', state) && lockedFor('engineering', actor, state)) {
        throw new EngineeringError(
          409,
          ENGINEERING_PROBLEM_CODES.conflict,
          'Submitted to the engineering lead: only the lead edits until it is sent back',
        );
      }
      if (can(actor, 'engReview.edit', state) && state.stageKey !== ENG_QUEUE_STAGE_KEY) {
        throw new EngineeringError(
          409,
          ENGINEERING_PROBLEM_CODES.conflict,
          `${quoteNumber} is not in ${engStageName(config)}`,
        );
      }
      if (can(actor, 'engReview.edit', state) && state.status === 'closed') {
        throw new EngineeringError(409, ENGINEERING_PROBLEM_CODES.conflict, 'The quote is closed');
      }
      throw new EngineeringError(
        403,
        ENGINEERING_PROBLEM_CODES.notPermitted,
        'Only the EngLead or the assigned engineer can edit this review',
      );
    }
    return loaded;
  }

  /**
   * FB-16 (W13-15): may the caller edit the capacity rows? `capacity.edit` (the EngLead, the assigned
   * Engineer, or the production scheduler assigned to the quote), in Engineering, unlocked, and not while
   * the engineer's submission waits on the lead.
   */
  private async assertCapacityEditable(tx: Tx, actor: Actor, quoteNumber: string) {
    const loaded = await this.loadQuote(tx, quoteNumber);
    const { state } = loaded;
    const config = await lockConfig(tx);
    await assertSectionUnlocked(tx, 'engineering', state, config);
    if (!canEditCapacity(actor, state, config)) {
      const holds = can(actor, 'capacity.edit', state);
      if (holds && capacityLockedFor(actor, state)) {
        throw new EngineeringError(
          409,
          ENGINEERING_PROBLEM_CODES.conflict,
          'Submitted to the engineering lead: only the lead edits until it is sent back',
        );
      }
      if (holds && state.status === 'closed') {
        throw new EngineeringError(409, ENGINEERING_PROBLEM_CODES.conflict, 'The quote is closed');
      }
      if (holds && state.stageKey !== ENG_QUEUE_STAGE_KEY) {
        throw new EngineeringError(
          409,
          ENGINEERING_PROBLEM_CODES.conflict,
          `${quoteNumber} is not in ${engStageName(config)}`,
        );
      }
      throw new EngineeringError(
        403,
        ENGINEERING_PROBLEM_CODES.notPermitted,
        'Only the EngLead, the assigned engineer or the assigned production scheduler can edit the capacity rows',
      );
    }
    return loaded;
  }

  /** Codes not in the active value list, as 422 errors. */
  private async checkCodes(
    tx: Tx,
    checks: {
      listKey: 'process_type' | 'machine_type' | 'plant' | 'pack_method' | 'pallet_type';
      code: string | null | undefined;
      path: string;
    }[],
  ): Promise<DomainErrorLike[]> {
    const errors: DomainErrorLike[] = [];
    const cache = new Map<string, Set<string>>();
    for (const c of checks) {
      if (c.code === null || c.code === undefined) continue;
      let codes = cache.get(c.listKey);
      if (!codes) {
        codes = new Set((await listValueList(tx, c.listKey)).map((v) => v.code));
        cache.set(c.listKey, codes);
      }
      if (!codes.has(c.code)) {
        errors.push({
          path: c.path,
          code: 'INVALID_VALUE',
          message: `"${c.code}" is not an active ${c.listKey.replace('_', ' ')} code`,
        });
      }
    }
    return errors;
  }

  /**
   * FB-19: the item an Engineering write is for: `itemId` (it must be one of the quote's items, else
   * 422), or item 1 when omitted (made from the quote's columns if the quote has no item yet).
   */
  private async resolveItem(tx: Tx, q: Quote, itemId: string | undefined) {
    const id = itemId ?? (await ensurePrimaryItem(tx, q.id));
    const items = await listQuoteItems(tx, q.id);
    const item = items.find((i) => i.id === id);
    if (!item) {
      throw new EngineeringError(
        422,
        ENGINEERING_PROBLEM_CODES.rejected,
        'That item is not on this quote',
        {
          errors: [
            { path: '/itemId', code: 'INVALID_VALUE', message: "Pick one of the quote's items" },
          ],
        },
      );
    }
    return {
      id: item.id,
      itemNo: item.itemNo,
      label: item.label,
      // A one-item quote is its item (the quote mirrors it): its volume is the quote's, as always.
      estAnnualVolume: (items.length === 1 ? q.estAnnualVolume : item.estAnnualVolume) ?? null,
      count: items.length,
    };
  }

  /**
   * PUT /quotes/:qn/eng-review: the solution fields and the cost estimate. FB-45 (N1208-01): a save that
   * carries `costLines` (an empty list included) is a save of the item's cost estimate, and writes its
   * budgetary capital estimate (`prelim_capital_usd`) from the lines as saved and
   * `app_setting.budgetary_capital_basis`, in the same transaction, audited; a card with no amount writes
   * $0 ("no capital or tooling needed"). Nobody types the figure. A capital change rescores the quote.
   */
  async updateReview(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    body: EngReviewBody,
    meta: AuditMeta,
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      const { q } = await this.assertEditable(tx, actor, quoteNumber);
      const invalid = await this.checkCodes(tx, [
        { listKey: 'process_type', code: body.processType, path: '/processType' },
        { listKey: 'machine_type', code: body.machineType, path: '/machineType' },
        { listKey: 'plant', code: body.plantCode, path: '/plantCode' },
        { listKey: 'plant', code: body.preformPlantCode, path: '/preformPlantCode' },
        { listKey: 'plant', code: body.blowPlantCode, path: '/blowPlantCode' },
        // FB-23 (N18-10)
        { listKey: 'pack_method', code: body.packMethod, path: '/packMethod' },
        { listKey: 'pallet_type', code: body.palletType, path: '/palletType' },
      ]);
      // FB-46 (N1208-06, provisional): the like-item note's limit is a setting (the column allows 2000).
      if (typeof body.likeItemNote === 'string') {
        const issue = likeItemNoteIssue(body.likeItemNote, await loadLikeItemMaxLength(tx));
        if (issue) invalid.push({ path: '/likeItemNote', code: 'INVALID_VALUE', message: issue });
      }
      if (invalid.length > 0) {
        throw new EngineeringError(
          422,
          ENGINEERING_PROBLEM_CODES.rejected,
          'The change was not accepted',
          {
            errors: invalid,
          },
        );
      }
      // FB-19: the solution is per item (omitted: item 1, as a one-item quote has always done).
      const item = await this.resolveItem(tx, q, body.itemId);
      const eng = await getEngReviewForItem(tx, item.id);
      const current = reviewColumns(eng);
      const sent = (Object.keys(body) as (keyof EngReviewBody)[]).filter(
        (k) => k !== 'itemId' && k !== 'costLines' && body[k] !== undefined,
      );
      const next = { ...current };
      for (const k of sent) (next as Record<string, unknown>)[k] = body[k] ?? null;
      // FB-16 (W13-12, W13-13): one "Process & machine type" pick. The process type is derived from the
      // machine type (`machine_type_process_map`), and a machine type the plant does not run is refused.
      // An old quote's stored pair is left alone until someone picks again.
      const [plants, machineTypes, processMap] = await Promise.all([
        listValueList(tx, 'plant'),
        listValueList(tx, 'machine_type'),
        loadMachineTypeProcessMap(tx),
      ]);
      const pick = planSolutionPick({
        stored: {
          plantCode: current.plantCode,
          machineType: current.machineType,
          processType: current.processType,
        },
        sent: {
          ...(body.plantCode !== undefined ? { plantCode: body.plantCode } : {}),
          ...(body.machineType !== undefined ? { machineType: body.machineType } : {}),
          ...(body.processType !== undefined ? { processType: body.processType } : {}),
        },
        map: processMap,
        plants: plants.map(listEntry),
        machineTypes: machineTypes.map(listEntry),
      });
      if (!pick.ok) fail(pick.errors);
      Object.assign(next, pick.pick);
      // FB-06 (F-024): unticking "Two-step process" clears its four details, so a hidden value never
      // reaches Pricing; text is trimmed. Then the length and whole-number checks (F-024, F-025).
      Object.assign(next, normalizeSolutionExtras(next));
      // FB-46: a blank like-item note is no note.
      if (body.likeItemNote !== undefined) next.likeItemNote = body.likeItemNote?.trim() || null;
      // FB-23 (N18-10, provisional): with a pack method chosen only its count is kept, and when per layer and
      // layers are both given the server writes pieces per pallet from the calculation.
      Object.assign(next, normalizeCostEstimate(next));
      const packMethods = await listValueList(tx, 'pack_method', { activeOnly: false });
      const countField = packMethodCountField(
        packMethods.find((m) => m.code === next.packMethod)?.meta ?? null,
      );
      Object.assign(next, normalizePackOutCounts(next, next.packMethod, countField));
      const figures = packOutFigures({ ...next, countField });
      if (figures.piecesPerPalletCalculated) next.unitsPerPallet = figures.piecesPerPallet;
      // FB-16 (W13-14): bag and case are never filled in together (`pack_out_rule`, provisional).
      const extrasErrors = [
        ...validateSolutionExtras(next),
        ...validateCostEstimate(next),
        ...packOutRuleErrors(next, await loadPackOutRule(tx)),
      ];
      // FB-59 (N1210-20): an "Other" pack method or pallet type (list meta freeText) needs the special
      // packaging note. Checked when the pack-out is sent, so an older row does not block another save.
      if (
        body.packMethod !== undefined ||
        body.palletType !== undefined ||
        body.specialPackagingNote !== undefined
      ) {
        const palletTypes = await listValueList(tx, 'pallet_type', { activeOnly: false });
        extrasErrors.push(
          ...packOutOtherNoteErrors(next, {
            packMethods: freeTextCodes(packMethods),
            palletTypes: freeTextCodes(palletTypes),
          }),
        );
      }
      if (figures.piecesPerPalletCalculated && (figures.piecesPerPallet ?? 0) > PACK_OUT_MAX) {
        extrasErrors.push(
          new DomainError(
            'INVALID_VALUE',
            `Pieces per pallet comes to ${figures.piecesPerPallet!.toLocaleString('en-US')}, more than ${PACK_OUT_MAX.toLocaleString('en-US')}: check the counts`,
            'unitsPerPallet',
          ),
        );
      }
      // FB-23 (N18-04 to N18-07, D4): the cost lines sent (added, changed or removed).
      const costDefs = await loadEngineeringCostLines(tx);
      const linesSent = normalizeCostLines(body.costLines ?? [], costDefs);
      extrasErrors.push(...validateCostLines(linesSent, costDefs));
      if (extrasErrors.length > 0) fail(extrasErrors);
      const storedLines = await listEngCostLines(tx, q.id, item.id);
      const lineChanges = linesSent.flatMap((l) => {
        const before = storedLines.find((r) => r.lineKey === l.lineKey) ?? null;
        const same =
          before !== null &&
          l.amountUsd !== null &&
          before.amountUsd === l.amountUsd &&
          (before.description ?? null) === l.description &&
          (before.quantity ?? null) === l.quantity;
        if (same || (before === null && l.amountUsd === null)) return [];
        return [{ line: l, before }];
      });
      // FB-45 (N1208-01): saving the cost estimate writes the budgetary capital estimate from the lines as
      // they will be after this save. An item whose cost estimate was never saved keeps what it holds (null,
      // or a figure typed before FB-45, shown read-only as an earlier estimate).
      const capitalBefore = current.prelimCapitalUsd ?? null;
      let capital: { after: number; basis: string } | null = null;
      if (body.costLines !== undefined) {
        const after = new Map(storedLines.map((r) => [r.lineKey, r.amountUsd]));
        for (const l of linesSent) {
          if (l.amountUsd === null) after.delete(l.lineKey);
          else after.set(l.lineKey, l.amountUsd);
        }
        const basis = await loadBudgetaryCapitalBasis(tx);
        const totals = costTotals(
          [...after].map(([lineKey, amountUsd]) => ({ lineKey, amountUsd: Number(amountUsd) })),
          costDefs,
          { notedPct: null, defaultPct: 0 },
        );
        capital = { after: budgetaryCapitalUsd(totals, basis) ?? 0, basis };
        next.prelimCapitalUsd = capital.after;
      }
      const capitalChanged =
        capital !== null && (capitalBefore === null || Number(capitalBefore) !== capital.after);
      // What actually moved, including details cleared by the checkbox.
      const changed = (Object.keys(EngReviewBodySchema.shape) as (keyof EngReviewBody)[]).filter(
        (k) =>
          k !== 'itemId' &&
          k !== 'costLines' &&
          (next as Record<string, unknown>)[k] !== undefined &&
          ((next as Record<string, unknown>)[k] ?? null) !==
            ((current as Record<string, unknown>)[k] ?? null),
      );
      if (changed.length === 0 && lineChanges.length === 0 && !capitalChanged) {
        return this.detail(tx, actor, quoteNumber);
      }

      for (const { line, before } of lineChanges) {
        const lineValues = (r: {
          amountUsd: number | null;
          description: string | null;
          quantity: number | null;
        }) => ({
          lineKey: line.lineKey,
          amountUsd: r.amountUsd,
          description: r.description,
          quantity: r.quantity,
        });
        let entityId = before?.id ?? null;
        if (line.amountUsd === null) {
          await deleteEngCostLine(tx, item.id, line.lineKey);
        } else {
          const row = await upsertEngCostLine(tx, {
            quoteId: q.id,
            quoteItemId: item.id,
            lineKey: line.lineKey,
            amountUsd: line.amountUsd,
            description: line.description,
            quantity: line.quantity,
            actorId: actor.userId,
          });
          entityId = row.id;
        }
        await recordAudit(tx, actor, meta, {
          // A blank line is removed: an update whose `after` has no amount (`removed: true`).
          action: before === null ? 'create' : 'update',
          entity: 'eng_cost_line',
          entityId,
          quoteId: q.id,
          before: before ? lineValues(before) : null,
          after: {
            ...(line.amountUsd === null
              ? { lineKey: line.lineKey, amountUsd: null, removed: true }
              : lineValues(line)),
            quoteItemId: item.id,
          },
          at: now,
        });
      }
      const timelineFields = [
        ...changed,
        ...(lineChanges.length > 0 ? ['costLines'] : []),
        ...(capitalChanged ? ['prelimCapitalUsd'] : []),
      ];
      if (changed.length === 0 && !capitalChanged) {
        await insertActivityEvent(tx, {
          quoteId: q.id,
          type: 'eng_review_updated',
          actorId: actor.userId,
          at: now,
          payload: { fields: timelineFields, ...(item.count > 1 ? { itemNo: item.itemNo } : {}) },
          createdBy: actor.userId,
        });
        return this.detail(tx, actor, quoteNumber);
      }

      await upsertEngReview(tx, {
        ...next,
        quoteId: q.id,
        quoteItemId: item.id,
        createdBy: eng?.createdBy ?? actor.userId,
      });
      // Timeline payloads are shown to every reader: field names only, never values.
      await insertActivityEvent(tx, {
        quoteId: q.id,
        type: 'eng_review_updated',
        actorId: actor.userId,
        at: now,
        payload: { fields: timelineFields, ...(item.count > 1 ? { itemNo: item.itemNo } : {}) },
        createdBy: actor.userId,
      });
      const value = (o: object, k: string) => (o as Record<string, unknown>)[k] ?? null;
      if (changed.length > 0) {
        await recordAudit(tx, actor, meta, {
          action: 'update',
          entity: 'eng_review',
          entityId: eng?.id ?? null,
          quoteId: q.id,
          before: Object.fromEntries(changed.map((k) => [k, value(current, k)])),
          after: {
            ...Object.fromEntries(changed.map((k) => [k, value(next, k)])),
            quoteItemId: item.id,
          },
          at: now,
        });
      }
      // FB-45: the figure the server wrote, in a row of its own, so its source is plain.
      if (capitalChanged) {
        await recordAudit(tx, actor, meta, {
          action: 'update',
          entity: 'eng_review',
          entityId: eng?.id ?? null,
          quoteId: q.id,
          before: { prelimCapitalUsd: capitalBefore === null ? null : Number(capitalBefore) },
          after: {
            prelimCapitalUsd: capital!.after,
            source: 'cost_estimate',
            basis: capital!.basis,
            quoteItemId: item.id,
          },
          at: now,
        });
      }
      if (capitalChanged) {
        await this.opts.scoring.recalculate(tx, q.id, actor.userId, now, 'input_change');
      }
      // F-059: utilization after depends on the cavitation, so the stored figures follow it.
      if (changed.includes('cavitation')) {
        await this.recalculateUtilization(
          tx,
          actor,
          q,
          item.id,
          next.cavitation ?? null,
          meta,
          now,
        );
      }
      // FB-16 (W13-15): the first time in a stay that the solution holds the plant and the machine
      // type, the production scheduler (when one is assigned) is told capacity can start. FB-19: once
      // per quote (the flag is on item 1's row), for the first item that has both.
      const primary = item.itemNo === 1 ? eng : await getEngReview(tx, q.id);
      if (q.assignedSchedulerId && !primary?.capacityReadyAt) {
        const ready = await this.capacityStart(tx, next);
        if (ready) {
          await deliverPlanned(
            tx,
            planCapacityReady({
              kamUserId: asUserId(q.kamUserId),
              assignedSchedulerId: asUserId(q.assignedSchedulerId),
            }),
            actor.userId,
            () => ({
              title: `${quoteNumber}: capacity can start`,
              body: `Capacity can start: ${ready.plant}, ${ready.machine}.`,
              payload: { plant: ready.plant, machine: ready.machine },
            }),
            q.id,
            { log: this.opts.log, at: now },
          );
          await markCapacityReady(tx, q.id, now);
        }
      }
      return this.detail(tx, actor, quoteNumber);
    });
  }

  /** PUT /quotes/:qn/capacity-evidence: replaces the set (CR-19). */
  async updateCapacity(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    body: CapacityEvidenceBody,
    meta: AuditMeta,
  ): Promise<EngineeringDetail> {
    const now = this.now();
    return withTx(async (tx) => {
      const { q } = await this.assertCapacityEditable(tx, actor, quoteNumber);
      // FB-19 (W13-34): capacity rows are per item; the set sent replaces that item's rows only.
      const item = await this.resolveItem(tx, q, body.itemId);
      const stored = await listCapacityEvidence(tx, q.id, item.id);
      const errors = await this.checkCodes(
        tx,
        body.rows.map((r, i) => ({
          listKey: 'plant' as const,
          code: r.site,
          path: `/rows/${i}/site`,
        })),
      );
      const analysts = new Set(
        (await listUsersByIds(tx, [...new Set(body.rows.map((r) => r.analystId))])).map(
          (u) => u.id,
        ),
      );
      body.rows.forEach((r, i) => {
        if (!analysts.has(r.analystId)) {
          errors.push({
            path: `/rows/${i}/analystId`,
            code: 'INVALID_VALUE',
            message: 'Unknown analyst',
          });
        }
      });
      const [eng, basis] = await Promise.all([
        getEngReviewForItem(tx, item.id),
        loadCapacityBasis(tx),
      ]);
      const plan = planCapacityEvidence(
        actor,
        body.rows,
        stored.map((r) => ({
          id: r.id,
          assumedEffectivenessPct: r.assumedEffectivenessPct,
          cycleTimeS: r.cycleTimeS,
          utilizationBeforePct: r.utilizationBeforePct,
          allocatedAnnualVolume: r.allocatedAnnualVolume,
          scheduledRunDaysPerYear: r.scheduledRunDaysPerYear,
        })),
        {
          cavitation: eng?.cavitation ?? null,
          // FB-19: a row's default allocation, and the allocation check, use the item's volume.
          quoteAnnualVolume: item.estAnnualVolume,
          basis,
        },
      );
      if (!plan.ok) {
        errors.push(
          ...plan.errors.map((e) => ({
            path: e.field ? `/${e.field}` : '/',
            code: e.code,
            message: e.message,
          })),
        );
      }
      if (errors.length > 0 || !plan.ok) {
        throw new EngineeringError(
          422,
          ENGINEERING_PROBLEM_CODES.rejected,
          'The change was not accepted',
          {
            errors,
          },
        );
      }

      await deleteCapacityEvidence(tx, q.id, plan.deleteIds);
      let added = 0;
      let updated = 0;
      for (const { id, ...row } of plan.upsert) {
        if (id) {
          await updateCapacityEvidence(tx, id, row);
          updated += 1;
        } else {
          await insertCapacityEvidence(tx, {
            ...row,
            quoteId: q.id,
            quoteItemId: item.id,
            createdBy: actor.userId,
          });
          added += 1;
        }
      }
      const removed = plan.deleteIds.length;
      await insertActivityEvent(tx, {
        quoteId: q.id,
        type: 'capacity_evidence_updated',
        actorId: actor.userId,
        at: now,
        payload: {
          added,
          updated,
          removed,
          rows: plan.upsert.length,
          ...(plan.allocationWarning ? { allocationWarning: true } : {}),
          ...(item.count > 1 ? { itemNo: item.itemNo } : {}),
        },
        createdBy: actor.userId,
      });
      await recordAudit(tx, actor, meta, {
        action: 'update',
        entity: 'capacity_evidence',
        entityId: null,
        quoteId: q.id,
        before: stored.map(({ createdAt: _c, updatedAt: _u, createdBy: _b, ...r }) => r),
        after: plan.upsert.map((r) => ({ ...r, quoteItemId: item.id })),
        at: now,
      });
      return this.detail(tx, actor, quoteNumber);
    });
  }

  /**
   * F-059: re-derive every capacity row's stored utilization after, because the review's cavitation
   * changed. Only rows whose figure actually moves are written; the change is audited like any other.
   */
  private async recalculateUtilization(
    tx: Tx,
    actor: Actor,
    q: Quote,
    /** FB-19: the item whose cavitation changed (its rows only). */
    quoteItemId: string,
    cavitation: number | null,
    meta: AuditMeta,
    now: Date,
  ): Promise<void> {
    const rows = await listCapacityEvidence(tx, q.id, quoteItemId);
    const before: { id: string; utilizationAfterPct: number | null }[] = [];
    const after: { id: string; utilizationAfterPct: number | null }[] = [];
    for (const r of rows) {
      const calc = computeUtilization({
        cycleTimeS: r.cycleTimeS,
        cavitation,
        effectivenessPct: r.assumedEffectivenessPct,
        scheduledRunDaysPerYear: r.scheduledRunDaysPerYear,
        allocatedAnnualVolume: r.allocatedAnnualVolume,
        utilizationBeforePct: r.utilizationBeforePct,
      });
      const next = calc.ok ? storedUtilizationPct(calc.utilizationAfterPct) : null;
      if (next === (r.utilizationAfterPct ?? null)) continue;
      await updateCapacityEvidence(tx, r.id, { utilizationAfterPct: next });
      before.push({ id: r.id, utilizationAfterPct: r.utilizationAfterPct ?? null });
      after.push({ id: r.id, utilizationAfterPct: next });
    }
    if (after.length === 0) return;
    await recordAudit(tx, actor, meta, {
      action: 'update',
      entity: 'capacity_evidence',
      entityId: null,
      quoteId: q.id,
      before,
      after,
      changeReason: 'Utilization after recalculated: the review cavitation changed',
      at: now,
    });
  }

  /**
   * GET /quotes/:qn/capacity-evidence.csv (F-061): the capacity evidence as a CSV that can support a later
   * CER. One line per row with the calculated utilization after, the basis label, the quote number and
   * when it was generated. The export is audited (`action = 'export'`). Same read permission as the tab.
   */
  async capacityCsv(
    withTx: EngWithTx,
    actor: Actor,
    quoteNumber: string,
    meta: AuditMeta,
  ): Promise<{ fileName: string; lines: string[]; rows: number }> {
    const now = this.now();
    return withTx(async (tx) => {
      const { q } = await this.loadQuote(tx, quoteNumber);
      const [rows, reviews, items, basis] = await Promise.all([
        listCapacityEvidenceWithNames(tx, q.id),
        listEngReviews(tx, q.id),
        listQuoteItems(tx, q.id),
        loadCapacityBasis(tx),
      ]);
      // FB-19: each row is an item's; its cavitation is that item's.
      const cavitationOf = (quoteItemId: string) =>
        reviews.find((r) => r.quoteItemId === quoteItemId)?.cavitation ?? null;
      const itemOf = (quoteItemId: string) => items.find((i) => i.id === quoteItemId);
      // DR-engineering-11: the site as its label ("St. Charles"), retired plants included, not its code.
      const plants = new Map(
        (await listValueList(tx, 'plant', { activeOnly: false })).map((v) => [v.code, v.label]),
      );
      const generatedAt = now.toISOString();
      const header = [
        'quote_number',
        'generated_at_utc',
        'basis',
        'item',
        'site',
        'line_asset',
        'assumed_effectiveness_pct',
        'cycle_time_s',
        'cavitation',
        'scheduled_run_days_per_year',
        'allocated_annual_volume',
        'annual_capacity_units',
        'utilization_before_pct',
        'utilization_after_pct',
        'status',
        'analysis_date',
        'analyst',
        'notes',
      ];
      // FB-42 (N1204-11): the columns the Engineering tab strips for a reader without the figures
      // (Finance), and the two calculated from them, go out blank, as on the tab.
      const blank = new Set(
        canSeeCommercialFields(actor)
          ? []
          : [
              ...header.filter((h) => isCommercialKey(h, ['capacity_evidence'])),
              'annual_capacity_units',
              'status',
            ],
      );
      const lines = [
        header.map(csvCell).join(','),
        ...rows.map(({ row, analystName }) => {
          const cavitation = cavitationOf(row.quoteItemId);
          const item = itemOf(row.quoteItemId);
          const capacity = annualCapacityUnits({
            cycleTimeS: row.cycleTimeS,
            cavitation,
            effectivenessPct: row.assumedEffectivenessPct,
            scheduledRunDaysPerYear: row.scheduledRunDaysPerYear,
          });
          const level =
            row.utilizationAfterPct === null
              ? null
              : utilizationLevel(row.utilizationAfterPct, basis);
          const status =
            level === 'over'
              ? EXCEEDS_CAPACITY_MESSAGE
              : level === 'warn'
                ? `above ${basis.warnAbovePct}%`
                : level === 'ok'
                  ? 'within limit'
                  : 'not calculated';
          return [
            q.quoteNumber,
            generatedAt,
            basis.basisLabel,
            item ? itemName(item.itemNo, item.label) : null,
            plants.get(row.site) ?? row.site,
            row.lineAsset,
            row.assumedEffectivenessPct,
            row.cycleTimeS,
            cavitation,
            row.scheduledRunDaysPerYear,
            row.allocatedAnnualVolume,
            capacity === null ? null : Math.round(capacity),
            row.utilizationBeforePct,
            row.utilizationAfterPct === null ? null : roundPct(row.utilizationAfterPct, 1),
            status,
            row.analysisDate,
            analystName,
            row.notes,
          ]
            .map((cell, i) => csvCell(blank.has(header[i]!) ? null : cell))
            .join(',');
        }),
      ];
      await recordAudit(tx, actor, meta, {
        at: now,
        action: 'export',
        entity: 'capacity_evidence',
        entityId: null,
        quoteId: q.id,
        after: { format: 'csv', view: 'capacity_evidence', quoteNumber, rows: rows.length },
      });
      return { fileName: `${q.quoteNumber}-capacity-evidence.csv`, lines, rows: rows.length };
    });
  }

  /** GET /quotes/:qn/stage-times: per-stage durations excluding holds (`computeTimeInStage`). */
  async stageTimes(
    withTx: EngWithTx,
    quoteNumber: string,
  ): Promise<{ quoteId: string; response: StageTimesResponse }> {
    const now = this.now();
    return withTx(async (tx) => {
      const q = await getQuoteByNumber(tx, quoteNumber);
      if (!q) throw notFound(quoteNumber);
      const [history, holds, workflow] = await Promise.all([
        listStageHistory(tx, q.id),
        listHolds(tx, q.id),
        loadWorkflowConfigInput(tx).then(parseWorkflowConfig),
      ]);
      const visits = computeTimeInStage(history, holds, now);
      const label = (key: string) => workflow.stages.find((s) => s.key === key)?.label ?? key;
      return {
        quoteId: q.id,
        response: {
          quoteNumber,
          asOf: now.toISOString(),
          stages: summarizeStageTimes(visits).map((s) => ({ ...s, label: label(s.stageKey) })),
          visits: visits.map((v) => ({
            stageKey: v.stageKey,
            enteredAt: v.enteredAt.toISOString(),
            exitedAt: iso(v.exitedAt),
            elapsedMs: v.elapsedMs,
            heldMs: v.heldMs,
            activeMs: v.activeMs,
          })),
        },
      };
    });
  }
}

interface DomainErrorLike {
  path: string;
  code: string;
  message: string;
}

/** A value-list row as the domain's pick helpers read it (code, label and the plant's `meta`). */
const listEntry = (v: { code: string; label: string; meta: unknown }) => ({
  code: v.code,
  label: v.label,
  meta: (v.meta ?? null) as Record<string, unknown> | null,
});

/** FB-16 (W13-16): the engineering stage's configured label, for messages that name the stage. */
const engStageName = (config: { stages: readonly { key: string; label: string }[] }): string =>
  config.stages.find((s) => s.key === ENG_QUEUE_STAGE_KEY)?.label ?? 'Engineering';
