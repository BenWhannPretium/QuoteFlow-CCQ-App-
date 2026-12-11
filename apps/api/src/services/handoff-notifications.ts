import type { DbOrTx } from '@ccq/db';
import {
  findUserById,
  getPricingRecord,
  getSetting,
  listActiveUserIdsWithRoles,
  listUsersByIds,
  loadQuoteState,
} from '@ccq/db/repos';
import {
  HANDOFF_TYPES,
  LEAD_REVIEW_KINDS,
  asUserId,
  describeNextStep,
  stalledLeadRoles,
  stalledNextStep,
  type LeadReviewKind,
  planMoveNotifications,
  planResume,
  resolveDeliveries,
  rolesIn,
  type Delivery,
  type HandoffEvent,
  type PlannedHandoff,
  type ProposalReleasePlan,
  type QuoteState,
  type Role,
  type TransitionEffects,
  type UserId,
  type WorkflowConfig,
} from '@ccq/domain';
import type { FastifyBaseLogger } from 'fastify';

import { loadEngQueueSettings } from './engineering-view';
import { createNotifications, type NotificationDraft } from './notificationService';

/**
 * FB-05 (F-079): the notifications for a hand-off. After a gate decision (or a KAM resubmission that
 * resumes a send-back), the declared `notify` targets of the outcome, the next owner and the quote's KAM
 * are told, in-app and by email, once each. The domain decides the people (`planMoveNotifications`);
 * this loads the users, words each notice and writes the rows in the caller's transaction, so a
 * rolled-back decision leaves nothing behind.
 *
 * Free text (the note) is in the in-app body only. The email is built from `payload`, which holds
 * strings that are safe to send: the actor, a stage or reason label, a date. Never a note or a figure.
 */

/** In-app bodies carry the decider's note, shortened. */
const NOTE_MAX = 280;
const shorten = (s: string) => (s.length > NOTE_MAX ? `${s.slice(0, NOTE_MAX - 1)}…` : s);

const sentence = (...parts: (string | false | null | undefined)[]) =>
  parts.filter((p): p is string => Boolean(p)).join(' ');

/** DR-kam-sales-leader-12: one full stop at the end of free text (none added after "." "!" "?" or "…"). */
export const endSentence = (text: string) =>
  /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;

/** What the notice needs to say; everything is read in the decision's transaction. */
export interface HandoffContext {
  quote: { id: string; quoteNumber: string };
  actorName: string | null;
  workflow: Pick<WorkflowConfig, 'stages' | 'outcomes' | 'reasonCodes'>;
  event: HandoffEvent;
  /** The decider's note (in-app only). */
  note: string | null;
  reasonLabel: string | null;
  outcomeLabel: string;
  /** Approve: when the proposal is valid until. */
  validityUntil: string | null;
  /** FB-17 (W13-25): a hold's owner, so the KAM's message can name them. */
  holdOwnerName?: string | null;
  /**
   * FB-56 (N1210-16): what happens next, after the decision, as the quote page's next-step line says it
   * for nobody in particular ("Waiting on: the pricing lead. Next: assign a pricer."). The KAM's "moved
   * on" and "sent back" notices end with it. Null when it could not be read.
   */
  nextText?: string | null;
}

const stageLabel = (c: Pick<WorkflowConfig, 'stages'>, key: string) =>
  c.stages.find((s) => s.key === key)?.label ?? key;

/** "Pricing sent it back." / "Final Review returned it for another look." */
function returnedSentence(ctx: HandoffContext): string | null {
  switch (ctx.event.returnedFrom) {
    case 'final_review':
      return 'Final Review returned it for another look.';
    case 'customer_requote':
      return 'The customer asked for a re-quote.';
    case 'commitment':
      return 'Commit & Hand Off sent it back: something changed since the quote.';
    case 'pricing':
      return 'Pricing sent it back to Engineering.';
    case 'in_place':
      return 'The lead sent the work back for rework.';
    case 'kam_rework':
      return 'The KAM fixed what Pricing sent back, with no scope change.';
    default:
      return null;
  }
}

/** The title, in-app body and email payload of one delivery. */
export function composeHandoff(
  d: Pick<Delivery, 'type' | 'asAssignee' | 'reason'>,
  ctx: HandoffContext,
): { title: string; body: string; payload: Record<string, string> } {
  const n = ctx.quote.quoteNumber;
  const e = ctx.event;
  const to = stageLabel(ctx.workflow, e.toStageKey);
  const from = stageLabel(ctx.workflow, e.fromStageKey);
  const reasonAndNote = sentence(
    ctx.reasonLabel && `Reason: ${ctx.reasonLabel}.`,
    ctx.note && `Note: ${endSentence(shorten(ctx.note))}`,
  );
  const payload: Record<string, string> = {
    ...(ctx.actorName ? { actor: ctx.actorName } : {}),
    ...(ctx.reasonLabel ? { reason: ctx.reasonLabel } : {}),
    ...(e.returnedFrom ? { returnedFrom: e.returnedFrom } : {}),
    ...(d.asAssignee ? { assignee: 'yes' } : {}),
  };

  switch (d.type) {
    case HANDOFF_TYPES.readyForEng: {
      const returned = e.returnedFrom !== null || e.kind === 'resume';
      return {
        title: returned
          ? d.asAssignee
            ? `${n} is back with you in Engineering`
            : e.returnedFrom === 'pricing'
              ? `${n} was returned to Engineering from Pricing`
              : `${n} was returned to Engineering`
          : `${n} is in the engineering queue`,
        body: sentence(
          returnedSentence(ctx),
          reasonAndNote,
          d.asAssignee
            ? 'Open the engineering review to pick it up.'
            : 'Open the engineering queue to assign it.',
        ),
        payload,
      };
    }
    case HANDOFF_TYPES.readyForQuoting: {
      const returned = e.returnedFrom !== null || e.kind === 'resume';
      const resumed = e.returnedFrom === 'kam_rework' || e.kind === 'resume';
      return {
        title: resumed
          ? `${n} is back from the KAM`
          : returned
            ? e.returnedFrom === 'in_place'
              ? `${n} was sent back to you for rework`
              : `${n} was returned to Quoting`
            : `${n} is ready for pricing`,
        body: resumed
          ? 'The KAM fixed what Pricing sent back, with no scope change. It is back in Quoting with the same pricer: record the price approval again.'
          : returned
            ? sentence(
                returnedSentence(ctx),
                reasonAndNote,
                'Open the pricing queue to record the price approval again.',
              )
            : 'Engineering has cleared it. Open the pricing queue to record the price approval.',
        payload: resumed ? { ...payload, returnedFrom: 'kam_rework' } : payload,
      };
    }
    case HANDOFF_TYPES.readyForFinalReview:
      return {
        title: `${n} is ready for Final Review`,
        body: 'Pricing has approved the price. Open Approvals to release or return the proposition.',
        payload,
      };
    case HANDOFF_TYPES.reworked:
      return {
        title: `${n} was returned to you for rework`,
        body: sentence(
          `${from} sent it back.`,
          reasonAndNote,
          'Open the quote to see what to fix, then resubmit it.',
        ),
        payload: { ...payload, from },
      };
    case HANDOFF_TYPES.progress: {
      const direction =
        e.kind === 'advance' ? 'advanced' : e.kind === 'return' ? 'returned' : 'decision';
      const title =
        e.kind === 'advance'
          ? `${n} moved on to ${to}`
          : e.kind === 'return'
            ? e.returnedFrom === 'in_place'
              ? `${n} was sent back for rework in ${to}`
              : `${n} was sent back to ${to}`
            : `${n}: ${ctx.outcomeLabel}`;
      const who = ctx.actorName ? `${ctx.actorName} ` : '';
      const next = e.kind === 'advance' || e.kind === 'return' ? (ctx.nextText ?? null) : null;
      const body = sentence(
        e.kind === 'advance'
          ? `${who ? `${who}advanced` : 'Advanced'} from ${from} to ${to}.`
          : e.kind === 'return'
            ? sentence(returnedSentence(ctx) ?? `Sent back from ${from} to ${to}.`, reasonAndNote)
            : sentence(`${ctx.outcomeLabel} was recorded at ${from}.`, reasonAndNote),
        next,
      );
      return {
        title,
        body,
        payload: {
          ...payload,
          direction,
          stage: to,
          fromStage: from,
          outcome: ctx.outcomeLabel,
          // FB-56: the next-step sentence names a party and an action, never a figure or a note.
          ...(next ? { next } : {}),
        },
      };
    }
    case HANDOFF_TYPES.onHold: {
      const owner = d.reason === 'hold_owner';
      return {
        title: owner ? `${n} is on hold: you own the hold` : `${n} was put on hold`,
        // FB-17 (W13-25): everyone but the owner is told who owns the hold (the KAM, above all).
        body: sentence(
          owner ? 'You are the hold owner.' : `Put on hold at ${from}.`,
          !owner && ctx.holdOwnerName && `Owner: ${ctx.holdOwnerName}.`,
          ctx.reasonLabel && `Reason: ${ctx.reasonLabel}.`,
          e.holdUntil && `Review date: ${e.holdUntil}.`,
          ctx.note && `Note: ${endSentence(shorten(ctx.note))}`,
        ),
        payload: {
          ...payload,
          owner: owner ? 'you' : 'other',
          stage: from,
          ...(!owner && ctx.holdOwnerName ? { ownerName: ctx.holdOwnerName } : {}),
          ...(e.holdUntil ? { reviewDate: e.holdUntil } : {}),
        },
      };
    }
    case HANDOFF_TYPES.closed:
      return {
        title: `${n} was closed: ${to}`,
        body: sentence(
          `${ctx.outcomeLabel} was recorded at ${from}.`,
          reasonAndNote,
          'Open the quote for the details.',
        ),
        payload: { ...payload, outcome: to, stage: from },
      };
    case HANDOFF_TYPES.approved:
      return {
        title: `${n} is approved: issue the proposal`,
        body: `Approved; issue the proposal.${ctx.validityUntil ? ` It is valid until ${ctx.validityUntil}.` : ''}`,
        payload: ctx.validityUntil ? { validityUntil: ctx.validityUntil } : {},
      };
    case HANDOFF_TYPES.declined:
      return {
        title: `${n} was declined at Final Review`,
        body: `Reason: ${ctx.reasonLabel ?? 'not given'}. Open the quote for the approver's note.`,
        payload: ctx.reasonLabel ? { reason: ctx.reasonLabel } : {},
      };
    default:
      // A type the outcome declares that has no wording of its own: say what was decided.
      return {
        title: `${n}: ${ctx.outcomeLabel}`,
        body: sentence(`${ctx.outcomeLabel} was recorded at ${from}.`, reasonAndNote),
        payload,
      };
  }
}

/** The active users holding each role in `entries`, once. */
async function roleMembers(tx: DbOrTx, entries: readonly PlannedHandoff[]) {
  const roles = rolesIn(entries);
  const byRole = new Map<Role, UserId[]>();
  for (const r of roles) {
    byRole.set(r, (await listActiveUserIdsWithRoles(tx, [r])).map(asUserId));
  }
  return (r: Role): readonly UserId[] => byRole.get(r) ?? [];
}

/** The backup assigners (a setting) who are still active users. */
async function activeBackupAssigners(tx: DbOrTx): Promise<UserId[]> {
  const settings = await loadEngQueueSettings(tx);
  const users = await listUsersByIds(tx, [...settings.backupAssignerUserIds]);
  return users.filter((u) => u.active).map((u) => asUserId(u.id));
}

const handoffQuote = (
  state: Pick<QuoteState, 'kamUserId' | 'assignedEngineerId' | 'assignedPricerId'>,
) => ({
  kamUserId: state.kamUserId,
  assignedEngineerId: state.assignedEngineerId ?? null,
  assignedPricerId: state.assignedPricerId ?? null,
});

/**
 * FB-56 (N1210-16): the quote's next step after a decision, read for nobody in particular (the same rule
 * FB-47's reminders and the quote page's next-step line use), as one sentence. Read in the decision's
 * transaction after the transition was written. Null when the quote cannot be read; never throws.
 */
export async function nextStepSentence(
  tx: DbOrTx,
  quoteId: string,
  workflow: WorkflowConfig,
): Promise<string | null> {
  try {
    // A savepoint, so a failed read can never abort the decision's transaction.
    return await tx.transaction(async (sp) => nextStepSentenceIn(sp, quoteId, workflow));
  } catch {
    return null;
  }
}

async function nextStepSentenceIn(
  tx: DbOrTx,
  quoteId: string,
  workflow: WorkflowConfig,
): Promise<string | null> {
  {
    const state = await loadQuoteState(tx, quoteId);
    if (!state) return null;
    const leadIds = {} as Record<LeadReviewKind, ReadonlySet<string>>;
    for (const kind of LEAD_REVIEW_KINDS) {
      leadIds[kind] = new Set(await listActiveUserIdsWithRoles(tx, stalledLeadRoles(kind)));
    }
    const { step } = stalledNextStep(workflow, state, {
      npiAssignmentEnabled: (await getSetting(tx, 'handoff_npi_assignment_enabled')) === true,
      leadIds,
      backupAssigners: (await loadEngQueueSettings(tx)).backupAssignerUserIds,
    });
    if (step.state === 'closed') return null;
    const gate = workflow.gates.find((g) => g.key === step.gateKey);
    return describeNextStep(step, gate?.label ?? null);
  }
}

/**
 * Tell the people a gate decision concerns. Called once, in the decision's transaction, after the
 * transition has been written. Returns the number of people notified.
 */
export async function deliverDecisionNotifications(
  tx: DbOrTx,
  input: {
    quote: { id: string; quoteNumber: string };
    actorId: string;
    /** The quote before the decision (assignments are kept across stages). */
    state: Pick<QuoteState, 'kamUserId' | 'assignedEngineerId' | 'assignedPricerId'>;
    effects: TransitionEffects;
    workflow: WorkflowConfig;
    proposal: Extract<ProposalReleasePlan, { ok: true }> | null;
  },
  log?: FastifyBaseLogger,
): Promise<number> {
  const { effects, workflow } = input;
  const approver = (await getPricingRecord(tx, input.quote.id))?.priceApprovedBy;
  const plan = planMoveNotifications({
    config: workflow,
    effects,
    quote: handoffQuote(input.state),
    backupAssigners: await activeBackupAssigners(tx),
    priceApproverId: approver ? asUserId(approver) : null,
  });
  const record = effects.gateDecisionRecord;
  const holdOwnerId = record.payload?.hold_owner_id;
  const outcome = workflow.outcomes.find(
    (o) => o.gateKey === record.gateKey && o.key === record.outcomeKey,
  );
  const reasonLabel =
    workflow.reasonCodes.find(
      (r) => r.code === record.reasonCode && r.context === outcome?.reasonContext,
    )?.label ?? null;
  const ctx: HandoffContext = {
    quote: input.quote,
    actorName: (await findUserById(tx, input.actorId))?.displayName ?? null,
    workflow,
    event: plan.event,
    note: record.note?.trim() || null,
    reasonLabel,
    outcomeLabel: outcome?.label ?? record.outcomeKey,
    validityUntil: input.proposal?.validityUntil ?? null,
    holdOwnerName:
      plan.event.kind === 'hold' && typeof holdOwnerId === 'string'
        ? ((await findUserById(tx, holdOwnerId))?.displayName ?? null)
        : null,
    // FB-56 (N1210-16): only the KAM's "moved on" / "sent back" notice says what is next.
    nextText:
      (plan.event.kind === 'advance' || plan.event.kind === 'return') &&
      plan.entries.some((e) => e.type === HANDOFF_TYPES.progress)
        ? await nextStepSentence(tx, input.quote.id, workflow)
        : null,
  };
  return deliver(tx, plan.entries, input.actorId, ctx, log);
}

/**
 * The KAM fixed a send-back with no scope change and the quote resumed where it came from (FB-01, F-030):
 * tell the assignee and the stage's lead ("back from the KAM"). The KAM caused it, so they are not told.
 */
export async function deliverResumeNotifications(
  tx: DbOrTx,
  input: {
    quote: { id: string; quoteNumber: string };
    actorId: string;
    state: Pick<QuoteState, 'kamUserId' | 'assignedEngineerId' | 'assignedPricerId'>;
    originStageKey: string;
    workflow: WorkflowConfig;
  },
  log?: FastifyBaseLogger,
): Promise<number> {
  const entries = planResume(
    input.originStageKey,
    handoffQuote(input.state),
    input.workflow,
    await activeBackupAssigners(tx),
  );
  const ctx: HandoffContext = {
    quote: input.quote,
    actorName: (await findUserById(tx, input.actorId))?.displayName ?? null,
    workflow: input.workflow,
    event: {
      kind: 'resume',
      gateKey: '',
      outcomeKey: '',
      fromStageKey: 'INTAKE',
      toStageKey: input.originStageKey,
      returnedFrom: 'kam_rework',
      closeAs: null,
      holdUntil: null,
    },
    note: null,
    reasonLabel: null,
    outcomeLabel: 'Resubmitted',
    validityUntil: null,
  };
  return deliver(tx, entries, input.actorId, ctx, log);
}

async function deliver(
  tx: DbOrTx,
  entries: readonly PlannedHandoff[],
  actorId: string,
  ctx: HandoffContext,
  log?: FastifyBaseLogger,
): Promise<number> {
  const deliveries = resolveDeliveries(entries, await roleMembers(tx, entries), actorId);
  const drafts: NotificationDraft[] = deliveries.map((d) => ({
    userId: d.userId,
    type: d.type,
    quoteId: ctx.quote.id,
    ...composeHandoff(d, ctx),
  }));
  return createNotifications(tx, drafts, log);
}

/** Write notices that carry their own wording (lead review, comments): one per person, the actor excluded. */
export async function deliverPlanned(
  tx: DbOrTx,
  entries: readonly PlannedHandoff[],
  actorId: string,
  compose: (d: Delivery) => Pick<NotificationDraft, 'title' | 'body'> & {
    payload?: Record<string, string>;
    dedupeKey?: string;
  },
  quoteId: string,
  opts: {
    exclude?: ReadonlySet<string>;
    log?: FastifyBaseLogger | undefined;
    emailDelayMs?: number;
    /** The event time (the caller's clock). Default: now. */
    at?: Date;
  } = {},
): Promise<number> {
  const deliveries = resolveDeliveries(
    entries,
    await roleMembers(tx, entries),
    actorId,
    opts.exclude,
  );
  const drafts: NotificationDraft[] = deliveries.map((d) => ({
    userId: d.userId,
    type: d.type,
    quoteId,
    ...compose(d),
    ...(opts.emailDelayMs ? { emailDelayMs: opts.emailDelayMs } : {}),
    ...(opts.at ? { at: opts.at } : {}),
  }));
  return createNotifications(tx, drafts, opts.log);
}

// ── FB-36 (N1201-11, N1201-12; provisional): who receives an award ────────────────────────────────

/** FB-36: the award's notice to the NPI hand-off lead(s) (`npi`) or the CSR leads (`csr`). */
export function composeAwardReview(
  kind: 'npi' | 'csr',
  quoteNumber: string,
  actorName: string | null,
): { title: string; body: string; payload: Record<string, string> } {
  return kind === 'npi'
    ? {
        title: `${quoteNumber} was awarded: assign an NPI project engineer`,
        body: 'The customer’s award is recorded. Review the hand-off and assign an NPI project engineer (post-award); the assignment accepts the hand-off.',
        payload: { kind, ...(actorName ? { actor: actorName } : {}) },
      }
    : {
        title: `${quoteNumber} was awarded: assign a CSR`,
        body: 'The customer’s award is recorded. Assign the CSR who looks after this customer.',
        payload: { kind, ...(actorName ? { actor: actorName } : {}) },
      };
}

/** FB-36: the notices of an assignment: the person assigned, and (NPI only) the quote's KAM. */
export function composeHandoffAssignment(
  d: Pick<Delivery, 'type'>,
  input: {
    kind: 'npi' | 'csr';
    quoteNumber: string;
    assigneeName: string;
    actorName: string | null;
    /** This assignment recorded the hand-off acceptance. */
    accepted: boolean;
  },
): { title: string; body: string; payload: Record<string, string> } {
  const n = input.quoteNumber;
  const by = input.actorName ? ` Assigned by ${input.actorName}.` : '';
  const actor = input.actorName ? { actor: input.actorName } : {};
  if (d.type === HANDOFF_TYPES.handoffAccepted) {
    // Worded from whoever assigned (the NPI hand-off lead, or an Admin), never assumed.
    const who = input.actorName ?? 'Someone';
    return input.accepted
      ? {
          title: `${n} was accepted by the NPI team: ${input.assigneeName} is assigned`,
          body: `${who} assigned ${input.assigneeName} as the NPI project engineer (post-award), which accepts the hand-off.`,
          payload: { ...actor, engineer: input.assigneeName, accepted: 'yes' },
        }
      : {
          title: `${n}: ${input.assigneeName} is the NPI project engineer`,
          body: `${who} assigned ${input.assigneeName} as the NPI project engineer (post-award).`,
          payload: { ...actor, engineer: input.assigneeName, accepted: 'no' },
        };
  }
  return {
    title: `You were assigned to ${n}`,
    body:
      input.kind === 'npi'
        ? `You are the NPI project engineer (post-award) on this awarded quote.${by}`
        : `You are the CSR on this awarded quote.${by}`,
    payload: { ...actor, part: input.kind },
  };
}
