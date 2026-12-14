/**
 * The notification catalogue (B-18). Every notification `type` the app writes is listed here with how
 * it reaches people. In-app is always on and cannot be switched off; email is per type and a user can
 * opt out of it (`user_preference`). Types not listed are in-app only.
 *
 * - `immediate`: one email per notification, sent by the dispatcher within about a minute.
 * - `daily_digest`: no email per item; one email at 7:00 US Central listing everything still waiting.
 * - `none`: in-app only.
 */
import { DomainError } from '../errors';

export type EmailDelivery = 'immediate' | 'daily_digest' | 'none';

export interface NotificationEventDef {
  type: string;
  /** Preferences page: what the user is opting in or out of. */
  label: string;
  description: string;
  email: EmailDelivery;
}

export const NOTIFICATION_EVENTS: readonly NotificationEventDef[] = [
  {
    type: 'quote.ready_for_eng_review',
    label: 'A quote is ready for engineering review',
    description:
      'Engineering leads, backup assigners and the assigned engineer: a quote is waiting to be assigned, or came back from Pricing, Final Review or the customer.',
    email: 'immediate',
  },
  {
    type: 'quote.assigned',
    label: 'A quote is assigned or reassigned to you',
    description: 'Engineers: you have a new engineering review.',
    email: 'immediate',
  },
  {
    type: 'quote.reworked',
    label: 'A quote is returned to you for rework',
    description:
      'KAMs: qualification, engineering or pricing sent your intake back with the reason and what to fix.',
    email: 'immediate',
  },
  {
    type: 'quote.to_qualify',
    label: 'Quotes waiting to qualify (daily at 7:00 AM Central)',
    description: 'Sales leaders: one email each morning listing every quote waiting at G1.',
    email: 'daily_digest',
  },
  {
    type: 'quote.ready_for_final_review',
    label: 'A quote is awaiting Final Review',
    description:
      'Approvers: the pricing lead approved the price and the quote needs a Final Review decision.',
    email: 'immediate',
  },
  {
    type: 'quote.approved_for_customer',
    label: 'Final Review approved a quote',
    description: 'KAMs and the pricing approver: the proposal can be issued to the customer.',
    email: 'immediate',
  },
  {
    type: 'quote.declined',
    label: 'Final Review declined a quote',
    description: 'KAMs and Pricing: the proposition was declined with a reason.',
    email: 'immediate',
  },
  {
    type: 'comment.posted',
    label: 'Someone comments on a quote you follow',
    description:
      'The quote’s KAM, the assigned engineer or pricer, the stage lead and earlier commenters. The email says how many new comments and links to them; it never repeats the text. Several comments within a few minutes arrive as one email.',
    email: 'immediate',
  },
  {
    type: 'comment.mention',
    label: 'Someone @mentions you in a comment',
    description: 'The email says who and where; it never repeats the comment.',
    email: 'immediate',
  },
  {
    type: 'quote.validity_expiring',
    label: 'A proposal validity date is within the warning window',
    description: 'KAMs: revalidate the proposal or record the outcome before it lapses.',
    email: 'immediate',
  },
  {
    type: 'quote.validity_expired',
    label: 'A proposal validity date has passed',
    description: 'KAMs: revalidate the proposal or record the outcome.',
    email: 'immediate',
  },
  // Lead review (2026-10-30)
  {
    type: 'quote.submitted_to_lead',
    label: 'An engineer or pricer submits their part for your review',
    description:
      'Engineering and pricing leads: the assignee finished their part; review it and move the quote on or send it back.',
    email: 'immediate',
  },
  {
    // FB-22 (N17-14, provisional): in-app only; the lead's own notice is quote.submitted_to_lead.
    type: 'quote.part_submitted',
    label: 'The other person on an engineering review submits their part',
    description:
      'Engineers and production schedulers: the person who owns the other part (solution or capacity) submitted it to the engineering lead.',
    email: 'none',
  },
  {
    type: 'quote.returned_by_lead',
    label: 'Your lead sends your part back',
    description: 'Engineers and pricers: your lead asked for changes before moving the quote on.',
    email: 'immediate',
  },
  // B-26
  {
    type: 'quote.pricing_assigned',
    label: 'Quoting work is assigned or reassigned to you',
    description: 'Pricers: the pricing lead assigned you a quote to price.',
    email: 'immediate',
  },
  {
    type: 'quote.escalated',
    label: 'A quote is escalated to you',
    description:
      'Escalation recipients (by type) and the CCQ Process Owner: someone raised a concern on a quote.',
    email: 'immediate',
  },
  {
    type: 'quote.capital_likely',
    label: 'A quote is flagged "capital likely"',
    description:
      'Capital Management: early notice (awareness, not approval) of significant capital.',
    email: 'immediate',
  },
  {
    type: 'quote.market_dev',
    label: 'A qualified quote is above the Market Development threshold',
    description: 'Market Development: a large opportunity has entered engineering.',
    email: 'immediate',
  },
  // FB-08 (T-007, F-021): non-standard payment terms need the pricing lead's exception decision.
  {
    type: 'quote.terms_exception_requested',
    label: 'Non-standard payment terms need your decision',
    description:
      'Pricing leads: a quote has payment terms outside the standard (Net 15 or Net 30). Approve or reject the exception, with a rationale.',
    email: 'immediate',
  },
  {
    type: 'quote.terms_exception_decided',
    label: 'A payment-terms exception is decided',
    description:
      'Whoever entered the non-standard payment terms, and the KAM: the pricing lead approved or rejected them, with the rationale.',
    email: 'immediate',
  },
  // FB-07 (D-001, F-032): costing, then ROI, then price confirmation inside Quoting.
  {
    type: 'quote.ready_for_roi',
    label: 'A payback model is asked for',
    description:
      'Finance: the pricer or the pricing lead asked for a payback model on a quote (FB-21). Build it from the costing model and upload it on the Quoting tab.',
    email: 'immediate',
  },
  {
    type: 'quote.roi_uploaded',
    label: 'A payback model is uploaded',
    description:
      'Pricing leads, and whoever asked Finance for it: Finance uploaded the payback model (or a new version), so the price can be confirmed.',
    email: 'immediate',
  },
  {
    type: 'quote.payback_request_withdrawn',
    label: 'A payback request is withdrawn',
    description:
      'Finance: the pricer or the pricing lead withdrew their request for a payback model, so you can stop work on it.',
    email: 'immediate',
  },
  // FB-05 (F-079): hand-offs, holds and closures reach the next owner and the KAM.
  {
    type: 'quote.ready_for_quoting',
    label: 'A quote is ready for pricing',
    description:
      'Pricing leads, pricers and the assigned pricer: engineering cleared the quote, or it came back to Quoting (from Final Review, the customer, or the KAM with no scope change).',
    email: 'immediate',
  },
  {
    type: 'quote.progress',
    label: 'Your quote moves or a decision is recorded',
    description:
      'KAMs: the quote advanced to the next stage, was sent back to Engineering or Pricing, or a gate recorded a decision that keeps it where it is.',
    email: 'immediate',
  },
  {
    type: 'quote.on_hold',
    label: 'A quote is put on hold',
    description: 'The hold owner and the KAM: who owns the hold and the review date.',
    email: 'immediate',
  },
  {
    type: 'quote.closed',
    label: 'Your quote is closed',
    description:
      'KAMs: stopped, redirected, declined, lost, expired, commitment not authorized, or won.',
    email: 'immediate',
  },
  {
    type: 'quote.lead_review_update',
    label: 'Your quote is in lead review',
    description:
      'KAMs, in-app only: engineering or pricing was submitted to the lead, the lead sent it back, or capacity was blocked and Engineering is reworking it.',
    email: 'none',
  },
  // FB-16 (W13-15, W13-17; D-008 open, provisional): the production scheduler and capacity.
  {
    type: 'quote.capacity_assigned',
    label: 'A quote’s capacity is assigned to you',
    description:
      'Production schedulers: the engineering lead assigned you the capacity part of a quote in Engineering.',
    email: 'immediate',
  },
  {
    type: 'quote.capacity_ready',
    label: 'Capacity can start on a quote assigned to you',
    description:
      'Production schedulers: the engineer saved the plant and the machine type, so the capacity rows can be worked. You may start earlier.',
    email: 'immediate',
  },
  {
    type: 'quote.capacity_blocked',
    label: 'Capacity is blocked on a quote',
    description:
      'The assigned engineer and the engineering lead: capacity was blocked and the work is back with the engineer, with the blocker’s note.',
    email: 'immediate',
  },
  // FB-36 (N1201-11, N1201-12; provisional, each behind its own switch, seeded off): who receives an award.
  {
    type: 'quote.handoff_npi_review',
    label: 'An award needs an NPI project engineer',
    description:
      'NPI hand-off leads: the customer’s award was recorded. Review the hand-off and assign an NPI project engineer (post-award); the assignment is the hand-off acceptance.',
    email: 'immediate',
  },
  {
    type: 'quote.handoff_csr_review',
    label: 'An award needs a CSR',
    description: 'CSR leads: the customer’s award was recorded. Assign the CSR for the customer.',
    email: 'immediate',
  },
  {
    type: 'quote.handoff_assigned',
    label: 'An awarded quote is assigned to you',
    description:
      'NPI project engineers (post-award) and CSRs: the NPI hand-off lead or a CSR lead assigned you to an awarded quote.',
    email: 'immediate',
  },
  {
    type: 'quote.handoff_accepted',
    label: 'The NPI team accepts your hand-off',
    description:
      'KAMs: the NPI hand-off lead assigned an NPI project engineer (post-award) to your awarded quote, which accepts the hand-off.',
    email: 'immediate',
  },
  {
    type: 'override.requested',
    label: 'An override is requested',
    description: 'Approvers: a field override needs a decision.',
    email: 'none',
  },
  {
    type: 'override.approved',
    label: 'An override is approved',
    description: 'The requester.',
    email: 'none',
  },
  {
    type: 'override.rejected',
    label: 'An override is rejected',
    description: 'The requester.',
    email: 'none',
  },
  {
    type: 'override.reverted',
    label: 'An override is reverted',
    description: 'The requester.',
    email: 'none',
  },
  {
    type: 'integration.failed',
    label: 'An integration failed',
    description: 'Admins: a scheduled sync did not complete.',
    email: 'none',
  },
  {
    type: 'notification.delivery_failed',
    label: 'Email delivery failed',
    description: 'Admins (owners) only: an email could not be sent after every retry.',
    email: 'none',
  },
  {
    // FB-47 (N1208-07; provisional, `stalled_reminders_enabled` seeded off): in-app only, never emailed.
    type: 'quote.stalled_reminder',
    label: 'A quote has waited on you too long',
    description:
      'Whoever has the move on a quote (the assigned engineer, production scheduler or pricer, the KAM, or the role that assigns or decides): the quote has been in its stage longer than the configured number of business days. In-app only.',
    email: 'none',
  },
  {
    // FB-29: one notice per Admin per failed outbox row (its dedupe key is the row id).
    type: 'sf_writeback.failed',
    label: 'A Salesforce write-back failed',
    description: 'Admins: QuoteFlow could not update a Salesforce opportunity after every retry.',
    email: 'none',
  },
  {
    // FB-56 (N1210-18; provisional, `offer_sent_prompt_enabled` seeded off): in-app unless
    // `email_default_modes` names it.
    type: 'quote.offer_not_sent',
    label: 'An offer letter you generated is not marked as sent',
    description:
      'KAMs: an offer letter was generated for your quote some business days ago and nobody has recorded that it went to the customer. Record "Sent" or "Not yet" from My quotes.',
    email: 'none',
  },
  {
    // FB-57 (N1210-19; provisional, `time_budget_enabled` seeded off): in-app unless
    // `email_default_modes` names it.
    type: 'quote.time_budget_over',
    label: 'A quote’s stage has used its share of the time to the needed-by date',
    description:
      'Whoever has the move on a quote (the assigned engineer, production scheduler or pricer, the KAM, or the role that assigns or decides): the stage has used its share of the business days to the KAM’s needed-by date, and what that leaves the stages after it. Say "I need more time" on the quote.',
    email: 'none',
  },
  {
    // FB-57 (N1210-19, build step 4): in-app only; kept out of the "everything" candidates below.
    type: 'quote.time_note',
    label: 'Someone asked for more time on your quote',
    description:
      'KAMs: the person whose move it is (or a lead of the stage) said they need more time, and why. Your needed-by date is unchanged.',
    email: 'none',
  },
];

const BY_TYPE = new Map(NOTIFICATION_EVENTS.map((e) => [e.type, e]));

export const notificationEvent = (type: string): NotificationEventDef | undefined =>
  BY_TYPE.get(type);

// ── FB-56 (N1210-17): which types email, as config ──────────────────────────────────────────────────

/** `app_setting.email_default_modes`: type → mode, overriding the catalogue's mode for the types it names. */
export const EMAIL_DEFAULT_MODES_SETTING = 'email_default_modes';

/** A type's email mode can be set to these by the setting (a digest needs its own job: only the catalogue's). */
export const EMAIL_OVERRIDE_MODES = ['immediate', 'none'] as const;
export type EmailOverrideMode = (typeof EMAIL_OVERRIDE_MODES)[number];
export type EmailDefaultModes = Readonly<Record<string, EmailOverrideMode>>;

/**
 * System notices that stay in-app whatever the setting says: they go to Admins about the system itself,
 * and an email about a failing mail or integration path is the wrong channel (FB-56: "never email a type
 * marked in-app only for a safety reason").
 */
export const EMAIL_LOCKED_TYPES: ReadonlySet<string> = new Set([
  'integration.failed',
  'notification.delivery_failed',
  'sf_writeback.failed',
]);

/**
 * Validates `email_default_modes` for the Admin console: an object of known, unlocked types to
 * `immediate` or `none`; a digest type cannot be changed (its email is the morning digest).
 */
export function parseEmailDefaultModes(value: unknown): Record<string, EmailOverrideMode> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DomainError(
      'INVALID_CONFIG',
      `${EMAIL_DEFAULT_MODES_SETTING} must map notification types to "immediate" or "none"`,
    );
  }
  const out: Record<string, EmailOverrideMode> = {};
  for (const [type, mode] of Object.entries(value as Record<string, unknown>)) {
    const def = BY_TYPE.get(type);
    if (!def) {
      throw new DomainError(
        'INVALID_CONFIG',
        `${EMAIL_DEFAULT_MODES_SETTING}: "${type}" is not a notification type`,
      );
    }
    if (EMAIL_LOCKED_TYPES.has(type)) {
      throw new DomainError(
        'INVALID_CONFIG',
        `${EMAIL_DEFAULT_MODES_SETTING}: "${type}" is a system notice and stays in-app only`,
      );
    }
    if (def.email === 'daily_digest') {
      throw new DomainError(
        'INVALID_CONFIG',
        `${EMAIL_DEFAULT_MODES_SETTING}: "${type}" is sent as a morning digest and cannot be changed here`,
      );
    }
    if (!(EMAIL_OVERRIDE_MODES as readonly unknown[]).includes(mode)) {
      throw new DomainError(
        'INVALID_CONFIG',
        `${EMAIL_DEFAULT_MODES_SETTING}: "${type}" must be "immediate" or "none"`,
      );
    }
    out[type] = mode as EmailOverrideMode;
  }
  return out;
}

/** The setting as the app runs on it: a missing or malformed value is empty (every type as the catalogue says). */
export function emailDefaultModes(value: unknown): EmailDefaultModes {
  if (value === null || value === undefined) return {};
  try {
    return parseEmailDefaultModes(value);
  } catch {
    return {};
  }
}

/**
 * How a type reaches people by email: the catalogue's mode, unless `overrides` (the setting) names the
 * type. Unknown types and the locked system types are in-app only whatever the setting says.
 */
export const emailDeliveryFor = (
  type: string,
  overrides: EmailDefaultModes = {},
): EmailDelivery => {
  const def = BY_TYPE.get(type);
  if (!def) return 'none';
  if (EMAIL_LOCKED_TYPES.has(type) || def.email === 'daily_digest') return def.email;
  return overrides[type] ?? def.email;
};

/** The types a user can opt out of email for (everything that has an email at all). */
export const emailPreferenceEvents = (overrides: EmailDefaultModes = {}): NotificationEventDef[] =>
  NOTIFICATION_EVENTS.filter((e) => emailDeliveryFor(e.type, overrides) !== 'none').map((e) => ({
    ...e,
    email: emailDeliveryFor(e.type, overrides),
  }));

export const isEmailPreferenceType = (type: string, overrides: EmailDefaultModes = {}): boolean =>
  emailDeliveryFor(type, overrides) !== 'none';

/**
 * Types whose build step says in-app only, so they are not offered to "everything" below (an Admin may
 * still name one in `email_default_modes` on purpose). FB-57: the KAM's "asked for more time" notice.
 */
export const IN_APP_BY_DESIGN: ReadonlySet<string> = new Set(['quote.time_note']);

/**
 * FB-56 (N1210-17): the types "everything" would turn on at launch (Bailey Schmitt: everything a KAM
 * submits reaches the sales leader by email; mentions too) that do **not** email today. Listed for her
 * approval; the setting is seeded empty, so nothing changes until she does.
 */
export const EMAIL_EVERYTHING_CANDIDATES: readonly string[] = NOTIFICATION_EVENTS.filter(
  (e) => e.email === 'none' && !EMAIL_LOCKED_TYPES.has(e.type) && !IN_APP_BY_DESIGN.has(e.type),
).map((e) => e.type);

/** `user_preference.key` holding whether a user wants email for a type; a missing row means yes. */
export const emailPreferenceKey = (type: string): string => `email.${type}`;

/** The dispatcher's retry schedule: 3 tries, so two waits (1 min, then 5 min). */
export const EMAIL_MAX_ATTEMPTS = 3;
const BACKOFF_MS = [60_000, 300_000] as const;

/** Wait before the next try after `attempts` failed ones, or null when the tries are used up. */
export function emailRetryDelayMs(attempts: number): number | null {
  if (attempts >= EMAIL_MAX_ATTEMPTS) return null;
  return BACKOFF_MS[Math.max(0, attempts - 1)] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!;
}

/**
 * FB-05 (F-034): comment emails wait this many minutes so a burst of comments goes out as one email
 * ("3 new comments on CCQ-…"). `app_setting.comment_email_collapse_minutes`, provisional; 0 = send each
 * one as it is posted. The in-app notification is never delayed.
 */
export const COMMENT_EMAIL_COLLAPSE_MINUTES_SEED = 10;
export const COMMENT_EMAIL_COLLAPSE_MINUTES_MAX = 120;

/** The configured window in minutes; anything that is not a whole number from 0 to 120 falls back to the seed. */
export function parseCommentCollapseMinutes(value: unknown): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= COMMENT_EMAIL_COLLAPSE_MINUTES_MAX
    ? value
    : COMMENT_EMAIL_COLLAPSE_MINUTES_SEED;
}
