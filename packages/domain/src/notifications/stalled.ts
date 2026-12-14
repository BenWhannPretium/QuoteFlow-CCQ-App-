import { businessDaysBetween, ENG_QUEUE_STAGE_KEY } from '../engineering/queue';
import { DomainError } from '../errors';
import {
  handoffReviewerRoles,
  nextOwnerEntries,
  planPaybackRequested,
  stageLeadRoles,
} from './recipients';
import { proposalCalendarDate } from '../final-review/release';
import { LEAD_REVIEW, type LeadReviewKind } from '../lead-review';
import { engineeringParts, type EngParts } from '../lead-review/parts';
import {
  describeNextStep,
  nextStep,
  nextStepNextText,
  partyOfRoles,
  type NextStep,
  type NextStepPart,
} from '../next-step';
import { centralHour } from './digest';
import { awaitingNpiAssignment } from '../outcome/handoff-assignment';
import { rolesWithPermission } from '../policy/matrix';
import { PRICING_QUEUE_STAGE_KEY } from '../pricing/queue';
import { paybackFromFields } from '../quoting-steps/payback-request';
import type { UserId } from '../types/ids';
import type { QuoteState } from '../types/quote';
import type { WorkflowConfig } from '../types/workflow-config';
import type { NotificationRecipient } from '../workflow/evaluate';
import { INTAKE_STAGE_KEY } from '../workflow/rework';

/**
 * FB-47 (N1208-07; Dec 8 walkthroughs, provisional and switched off): reminders for stalled items.
 * When a quote has sat in its stage longer than the stage's configured number of business days, the
 * person whose move it is gets an in-app reminder, again every `stalled_reminder_repeat_days`, at most
 * `stalled_reminder_max` times per stage. A new stage (or a re-quote, which is a new quote) starts over.
 *
 * Pure: the API job loads the quotes, the settings and the people, and writes the rows. This decides
 * which quotes are due, who is told and the words. Who "has the move" is the next-step line's answer
 * (`nextStep`, UX-002) read for nobody in particular, so the reminder and the line on the quote page never
 * disagree. Nothing here changes a quote, a gate or a permission, and nothing is emailed.
 *
 * Every value is a provisional setting (rule 4): the cadence is Bailey Schmitt's and Ben Whann's to set,
 * and the switch is seeded off, so nothing is sent until they decide.
 */

export const STALLED_REMINDER_TYPE = 'quote.stalled_reminder';

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

export const STALLED_REMINDERS_ENABLED_SETTING = 'stalled_reminders_enabled';
export const STALLED_REMINDER_AFTER_DAYS_SETTING = 'stalled_reminder_after_days';
export const STALLED_REMINDER_REPEAT_DAYS_SETTING = 'stalled_reminder_repeat_days';
export const STALLED_REMINDER_MAX_SETTING = 'stalled_reminder_max';
export const STALLED_REMINDER_HOUR_SETTING = 'stalled_reminder_hour_central';

/**
 * Business days in a stage before the first reminder, by stage key. **Placeholders**, deliberately on
 * the slow side so a first switch-on does not flood anyone: the only input is Lawrence Monroe's memory of
 * how the ERF ran (N1209-16: the sales leader qualified within about a day, engineering review in under
 * seven days, about five business days). Bailey Schmitt will set the real numbers from the launch data.
 * A stage that is not listed is never reminded about. Customer Decision waits on the customer, so it is
 * listed only so the map covers every working stage; its quotes are never due.
 */
export const STALLED_REMINDER_AFTER_DAYS_SEED: Readonly<Record<string, number>> = {
  INTAKE: 2,
  ENG_REVIEW: 7,
  QUOTING: 5,
  FINAL_REVIEW: 3,
  CUSTOMER_DECISION: 10,
  COMMIT_HANDOFF: 10,
};
export const STALLED_REMINDER_REPEAT_DAYS_SEED = 3;
export const STALLED_REMINDER_MAX_SEED = 3;
/** Early morning US Central, before the 7:00 to-qualify digest. */
export const STALLED_REMINDER_HOUR_SEED = 6;

/** Sanity bounds for the Admin console: larger values are typos, not rules. */
export const STALLED_REMINDER_DAYS_MAX = 120;
export const STALLED_REMINDER_MAX_MAX = 20;

/** A whole-number setting in [min, max], or INVALID_CONFIG naming the key (FB-47; reused by FB-57). */
export const wholeNumber = (key: string, value: unknown, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DomainError('INVALID_CONFIG', `${key} must be a whole number from ${min} to ${max}`);
  }
  return value;
};

/** `stalled_reminders_enabled`: only `true` switches reminders on. */
export function parseStalledRemindersEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new DomainError(
      'INVALID_CONFIG',
      `${STALLED_REMINDERS_ENABLED_SETTING} must be true or false`,
    );
  }
  return value;
}

/** `stalled_reminder_after_days`: stage key → business days (1 to 120). */
export function parseStalledReminderAfterDays(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${STALLED_REMINDER_AFTER_DAYS_SETTING} must map stage keys to business days`,
    );
  }
  const out: Record<string, number> = {};
  for (const [stageKey, days] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(stageKey)) {
      throw new DomainError(
        'INVALID_CONFIG',
        `${STALLED_REMINDER_AFTER_DAYS_SETTING}: "${stageKey}" is not a stage key`,
      );
    }
    out[stageKey] = wholeNumber(
      `${STALLED_REMINDER_AFTER_DAYS_SETTING}.${stageKey}`,
      days,
      1,
      STALLED_REMINDER_DAYS_MAX,
    );
  }
  return out;
}

/** `stalled_reminder_repeat_days`: business days between reminders (1 to 120). */
export const parseStalledReminderRepeatDays = (value: unknown): number =>
  wholeNumber(STALLED_REMINDER_REPEAT_DAYS_SETTING, value, 1, STALLED_REMINDER_DAYS_MAX);

/** `stalled_reminder_max`: reminders per quote and stage (1 to 20). */
export const parseStalledReminderMax = (value: unknown): number =>
  wholeNumber(STALLED_REMINDER_MAX_SETTING, value, 1, STALLED_REMINDER_MAX_MAX);

/** `stalled_reminder_hour_central`: the US Central hour (0 to 23) the daily run starts at. */
export const parseStalledReminderHour = (value: unknown): number =>
  wholeNumber(STALLED_REMINDER_HOUR_SETTING, value, 0, 23);

export interface StalledReminderSettings {
  enabled: boolean;
  afterDays: Readonly<Record<string, number>>;
  repeatDays: number;
  max: number;
  hourCentral: number;
}

export interface StalledReminderSettingsInput {
  enabled?: unknown;
  afterDays?: unknown;
  repeatDays?: unknown;
  max?: unknown;
  hourCentral?: unknown;
}

/** The parsed setting, or its seed when it is missing or malformed (FB-47; reused by FB-57). */
export const orSeed = <T>(parse: (v: unknown) => T, value: unknown, seed: T): T => {
  if (value === undefined || value === null) return seed;
  try {
    return parse(value);
  } catch {
    return seed;
  }
};

/**
 * The settings as the job runs on them. Anything but `true` leaves reminders off (a missing or malformed
 * switch never starts sending); a missing or malformed number falls back to its seed.
 */
export function stalledReminderSettings(
  raw: StalledReminderSettingsInput,
): StalledReminderSettings {
  return {
    enabled: raw.enabled === true,
    afterDays: orSeed(parseStalledReminderAfterDays, raw.afterDays, {
      ...STALLED_REMINDER_AFTER_DAYS_SEED,
    }),
    repeatDays: orSeed(
      parseStalledReminderRepeatDays,
      raw.repeatDays,
      STALLED_REMINDER_REPEAT_DAYS_SEED,
    ),
    max: orSeed(parseStalledReminderMax, raw.max, STALLED_REMINDER_MAX_SEED),
    hourCentral: orSeed(parseStalledReminderHour, raw.hourCentral, STALLED_REMINDER_HOUR_SEED),
  };
}

/**
 * The US Central day (`YYYY-MM-DD`) the daily run is due for, from the configured hour to midnight, or
 * null before it. The scheduler runs once per day it returns (a restart may run it again: harmless, the
 * rule below sends nothing twice).
 */
export function stalledRunDay(now: Date, hourCentral: number): string | null {
  return centralHour(now) >= hourCentral ? proposalCalendarDate(now) : null;
}

// ── Whose move it is ─────────────────────────────────────────────────────────────────────────────

/** What the job knows beyond the quote's own state. */
export interface StalledContext {
  /** `handoff_npi_assignment_enabled` (FB-36): the hand-off waits on the NPI hand-off lead. */
  npiAssignmentEnabled: boolean;
  /** Active users who lead each lead-reviewed stage (a lead who is the assignee decides, not submits). */
  leadIds: Readonly<Record<LeadReviewKind, ReadonlySet<string>>>;
  /** `eng_queue_backup_assigner_user_ids`: they assign Engineering work with the engineering lead. */
  backupAssigners?: readonly string[];
}

export interface StalledStep {
  step: NextStep;
  /** Engineering only: where each part (the engineer's, the production scheduler's) stands. */
  engParts: EngParts | null;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** When the quote was last sent back to the KAM, while it waits for their resubmission (as the quote page reads it). */
function reworkSince(state: QuoteState): string | null {
  if (state.stageKey !== INTAKE_STAGE_KEY || state.status === 'closed') return null;
  if (state.fields.submitted_at) return null;
  const sent = (state.decisions ?? [])
    .filter((d) => d.targetStageKey === INTAKE_STAGE_KEY)
    .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime())[0];
  return sent ? sent.decidedAt.toISOString() : null;
}

/**
 * The quote's next step as the quote page would show it, read for nobody in particular: the party and
 * the state, never "your move". The same facts the quote page reads, from the quote's state.
 *
 * Two approximations, both on the safe side of "who has the move": the payback step waits on Finance
 * while a request is open (the quote page also waits for the costing first, and a request can only be
 * made once costing is ready), and the hold's owner and review date are not read (a quote on hold is
 * never due).
 */
export function stalledNextStep(
  config: WorkflowConfig,
  state: QuoteState,
  ctx: StalledContext,
): StalledStep {
  const engineerId = state.assignedEngineerId ?? null;
  const engParts =
    state.stageKey === ENG_QUEUE_STAGE_KEY
      ? engineeringParts(
          state,
          {
            submittedAt: state.engSubmittedAt ?? null,
            submittedBy: null,
            returnedAt: null,
            returnedBy: null,
            returnNote: null,
            capacitySubmittedAt: state.capacitySubmittedAt ?? null,
            capacitySubmittedBy: null,
          },
          engineerId !== null && ctx.leadIds.engineering.has(engineerId),
        )
      : null;
  const handoff = (state.fields.handoff_record ?? null) as Record<string, unknown> | null;
  const step = nextStep(config, {
    stageKey: state.stageKey,
    status: state.status,
    readerId: '',
    readerRoles: [],
    kam: { id: state.kamUserId, name: null },
    reworkSince: reworkSince(state),
    hold:
      state.status === 'on_hold' ? { reviewDate: null, ownerName: null, reasonLabel: null } : null,
    work: {
      engineering: {
        assigneeId: engineerId,
        assigneeName: null,
        // FB-22: waiting on the lead once every part is in (as the Engineering tab reads it).
        submittedAt: engParts?.ready
          ? iso(state.engSubmittedAt ?? state.capacitySubmittedAt ?? null)
          : null,
        canAssign: false,
        canWork: false,
        canReview: false,
        capacity: {
          ownerId: state.assignedSchedulerId ?? null,
          decided: false,
          canWork: false,
        },
      },
      pricing: {
        assigneeId: state.assignedPricerId ?? null,
        assigneeName: null,
        submittedAt: iso(state.pricingSubmittedAt ?? null),
        canAssign: false,
        canWork: false,
        canReview: false,
      },
    },
    payback: {
      waiting:
        state.stageKey === PRICING_QUEUE_STAGE_KEY &&
        paybackFromFields(state.fields).status === 'open',
      canUpload: false,
    },
    handoff: {
      awaitingNpi: awaitingNpiAssignment({
        enabled: ctx.npiAssignmentEnabled,
        stageKey: state.stageKey,
        completedAt: (handoff?.completed_at as Date | string | null | undefined) ?? null,
        hasRecord: handoff !== null,
      }),
      canAssignNpi: false,
    },
    decidableGateKeys: [],
  });
  return { step, engParts };
}

// ── Who is reminded ──────────────────────────────────────────────────────────────────────────────

export interface StalledRecipient {
  recipient: NotificationRecipient;
  /** The reader's own part, so their reminder says what is theirs to do (as the quote page does). */
  part?: NextStepPart;
}

const user = (userId: string): NotificationRecipient => ({
  kind: 'user',
  userId: userId as UserId,
});

/**
 * The person whose move it is: the assigned engineer, production scheduler or pricer (each for their
 * own part), or the KAM; where nobody is assigned, everyone who holds the role that has the move (the
 * same recipients the arrival notices reach: the stage's leads, the engineering queue's backup
 * assigners, Finance for the payback model, the NPI hand-off leads, the gate's deciders). Nobody when the
 * quote waits on the customer, is on hold or closed.
 */
export function stalledReminderRecipients(
  config: WorkflowConfig,
  state: QuoteState,
  { step, engParts }: StalledStep,
  ctx: StalledContext,
): StalledRecipient[] {
  const roleEntries = (entries: readonly { recipient: NotificationRecipient }[]) =>
    entries.map((e): StalledRecipient => ({ recipient: e.recipient }));
  const unassigned = { kamUserId: state.kamUserId };
  switch (step.state) {
    case 'rework':
      return [{ recipient: user(state.kamUserId) }];
    case 'unassigned':
      return roleEntries(
        nextOwnerEntries(
          state.stageKey,
          unassigned,
          config,
          (ctx.backupAssigners ?? []) as UserId[],
        ),
      );
    case 'with_lead':
      return stageLeadRoles(state.stageKey).map((role) => ({
        recipient: { kind: 'role', role },
      }));
    case 'handoff_review':
      return handoffReviewerRoles('npi').map((role) => ({ recipient: { kind: 'role', role } }));
    case 'in_progress': {
      if (step.waitingOn === 'finance') return roleEntries(planPaybackRequested());
      if (state.stageKey === ENG_QUEUE_STAGE_KEY && engParts) {
        const out: StalledRecipient[] = [];
        // Each person whose part is not in yet (FB-22): the engineer's solution, the scheduler's capacity.
        // D2: an engineer who is a lead has no submit (their part counts as in): they decide the gate.
        const engineer = engParts.engineer;
        if (engineer.ownerId && (!engineer.in || engineer.ownerIsLead)) {
          out.push({
            recipient: user(engineer.ownerId),
            ...(engineer.ownerIsLead ? { part: 'decide' as const } : {}),
          });
        }
        if (engParts.scheduler?.ownerId && !engParts.scheduler.in) {
          out.push({ recipient: user(engParts.scheduler.ownerId), part: 'capacity' });
        }
        return out;
      }
      if (state.stageKey === PRICING_QUEUE_STAGE_KEY && state.assignedPricerId) {
        const pricer = state.assignedPricerId;
        return [
          {
            recipient: user(pricer),
            ...(ctx.leadIds.pricing.has(pricer) ? { part: 'decide' as const } : {}),
          },
        ];
      }
      // A stage with no gate: its owner works it.
      return roleEntries(nextOwnerEntries(state.stageKey, unassigned, config));
    }
    case 'at_gate': {
      if (step.waitingOn === 'kam') return [{ recipient: user(state.kamUserId) }];
      if (step.waitingOn === 'customer' || step.waitingOn === 'nobody') return [];
      const gate = config.gates.find((g) => g.key === step.gateKey);
      if (!gate) return [];
      // The gate's deciders who are the party waited on (the matrix lists them; Admin is never one).
      return rolesWithPermission(gate.deciderPermission)
        .filter((role) => partyOfRoles([role]) === step.waitingOn)
        .map((role) => ({ recipient: { kind: 'role', role } }));
    }
    default:
      return [];
  }
}

/** Every lead-reviewed kind's lead roles (the job loads their active members for `StalledContext.leadIds`). */
export const stalledLeadRoles = (kind: LeadReviewKind) =>
  rolesWithPermission(LEAD_REVIEW[kind].leadPermission).filter((r) => r !== 'Admin');

// ── When a quote is due ──────────────────────────────────────────────────────────────────────────

/** The quote's current stay in its stage (the open `stage_history` row). */
export interface StalledStay {
  id: string;
  stageKey: string;
  enteredAt: Date;
}

/** The reminders already sent for a stay (the job reads them back from the notifications it wrote). */
export interface PriorReminders {
  stayId: string;
  count: number;
  lastAt: Date | null;
}

export type StalledSkipReason =
  /** The switch is off. */
  | 'off'
  /** On hold, closed, waiting on the customer, or nobody can act. */
  | 'not_waiting'
  /** The stage has no threshold in `stalled_reminder_after_days`. */
  | 'no_threshold'
  /** Not in the stage long enough yet. */
  | 'too_soon'
  /** The last reminder was less than `stalled_reminder_repeat_days` ago. */
  | 'repeat_wait'
  /** `stalled_reminder_max` reminders were sent for this stay. */
  | 'max_reached';

export type StalledDecision =
  | { due: true; round: number; businessDays: number }
  | { due: false; reason: StalledSkipReason; businessDays: number };

const WAITING_STATES = new Set<NextStep['state']>([
  'rework',
  'unassigned',
  'in_progress',
  'with_lead',
  'at_gate',
  'handoff_review',
]);

/** A party who can act on the quote: a person or a role, never the customer or nobody. */
export const canActParty = (step: Pick<NextStep, 'state' | 'waitingOn'>): boolean =>
  WAITING_STATES.has(step.state) && step.waitingOn !== 'customer' && step.waitingOn !== 'nobody';

/** Business days the quote has been in its stage (the Engineering queue's count: weekdays, US Central). */
export const stalledBusinessDays = (stay: Pick<StalledStay, 'enteredAt'>, now: Date): number =>
  businessDaysBetween(stay.enteredAt, now);

/**
 * Whether the quote is in its stage long enough for its stage's threshold (the job's cheap first pass,
 * before it reads anything else about the quote).
 */
export function stalledThresholdReached(
  settings: Pick<StalledReminderSettings, 'afterDays'>,
  stay: Pick<StalledStay, 'stageKey' | 'enteredAt'>,
  now: Date,
): boolean {
  const threshold = settings.afterDays[stay.stageKey];
  return threshold !== undefined && stalledBusinessDays(stay, now) >= threshold;
}

/**
 * The rule. Due when the switch is on, the quote waits on someone who can act (not on hold, closed or
 * with the customer), it has been in its stage at least the stage's threshold in business days, fewer
 * than the maximum reminders went out for this stay, and the last one was at least the repeat interval
 * ago. Reminders from an earlier stay (an earlier stage, or the same stage entered again) do not count.
 */
export function stalledReminderDue(input: {
  settings: StalledReminderSettings;
  step: Pick<NextStep, 'state' | 'waitingOn'>;
  stay: StalledStay;
  prior: PriorReminders | null;
  now: Date;
}): StalledDecision {
  const { settings, step, stay, now } = input;
  const businessDays = stalledBusinessDays(stay, now);
  const skip = (reason: StalledSkipReason): StalledDecision => ({
    due: false,
    reason,
    businessDays,
  });
  if (!settings.enabled) return skip('off');
  if (!canActParty(step)) return skip('not_waiting');
  const threshold = settings.afterDays[stay.stageKey];
  if (threshold === undefined) return skip('no_threshold');
  if (businessDays < threshold) return skip('too_soon');
  const prior = input.prior?.stayId === stay.id ? input.prior : null;
  const count = prior?.count ?? 0;
  if (count >= settings.max) return skip('max_reached');
  if (count > 0 && prior?.lastAt && businessDaysBetween(prior.lastAt, now) < settings.repeatDays) {
    return skip('repeat_wait');
  }
  return { due: true, round: count + 1, businessDays };
}

// ── The words ────────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** `YYYY-MM-DD` of an instant in US Central → "Dec 1, 2026". */
const centralDateLabel = (at: Date) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Chicago' }).format(at);

/**
 * "CCQ-2026-00012 has been with you for 6 business days: assign an engineer." The second half is the
 * next-step line's own "Next:" wording for the reader's part (`nextStepNextText`, as `describeNextStep`
 * builds it), so the reminder says what the quote page says.
 */
export function stalledReminderText(input: {
  quoteNumber: string;
  businessDays: number;
  step: NextStep;
  part?: NextStepPart | undefined;
  gateLabel?: string | null;
  stageLabel: string;
  enteredAt: Date;
  round: number;
  max: number;
}): { title: string; body: string } {
  const mine = {
    ...input.step,
    yourMove: true,
    ...(input.part ? { part: input.part } : {}),
  };
  const next =
    nextStepNextText(mine, input.gateLabel) ??
    describeNextStep(mine, input.gateLabel).replace(/\.$/, '').toLowerCase();
  return {
    title: `${input.quoteNumber} has been with you for ${plural(input.businessDays, 'business day')}: ${next}.`,
    body: `In ${input.stageLabel} since ${centralDateLabel(input.enteredAt)}. Reminder ${input.round} of ${input.max}.`,
  };
}

/** Once per person per reminder round of a stay: a re-run, a restart or a second instance writes nothing twice. */
export const stalledReminderDedupeKey = (quoteId: string, stayId: string, round: number) =>
  `${STALLED_REMINDER_TYPE}:${quoteId}:${stayId}:${round}`;
