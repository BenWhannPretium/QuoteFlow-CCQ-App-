/**
 * FB-44 (N1204-25; Bailey Schmitt, Ben Whann, Dec 4 QuoteFlow Sync): a task notice opens the exact
 * section where its reader acts. "Needs a payback model" opens Finance's payback upload, not the top of
 * the Quoting tab.
 *
 * One table, read by the in-app notification row (the API sends each notice's target with it) and by the
 * email deep links (`quoteEmailPath`), so a notice and its email always open the same place. Dashboard
 * task cards and queue rows that open a quote for a known task use the same targets (`taskTarget`).
 *
 * Pure and dependency-free: the web resolves a target into a link, the API into a path.
 */

/** The quote page's tabs (the web's `QUOTE_TABS`, kept in step by a test). */
export const QUOTE_PAGE_TABS = [
  'overview',
  'engineering',
  'capacity',
  'quoting',
  'commercial',
  'attachments',
] as const;
export type QuotePageTab = (typeof QUOTE_PAGE_TABS)[number];

/**
 * The sections a task link lands on, by element id, with the tab each is on. The web's `tabForHash`
 * claims every one of them (a test checks), so a link to one opens its tab even from an older address.
 */
export const QUOTE_SECTION_ANCHORS = {
  /** The engineer's assignment and acceptance card (the lead assigns, the engineer accepts). */
  'engineering-assignment': 'engineering',
  /** The engineering solution (the engineer's own work). */
  'engineering-solution': 'engineering',
  /** The capacity evidence (the production scheduler's work). */
  'capacity-evidence': 'capacity',
  /** The capacity sign-off, below the evidence. */
  'capacity-signoff': 'capacity',
  /** Quoting step 1: the costing model upload. */
  costing: 'quoting',
  /** Quoting step 2: the payback request and Finance's payback upload. */
  payback: 'quoting',
  /** The payment-terms exception card on Commercial terms. */
  'terms-exception': 'commercial',
  /** The hand-off card on the Overview (NPI project engineer and CSR assignments). */
  handoff: 'overview',
  /** The customer offer letter on the Overview. */
  'offer-letter': 'overview',
} as const satisfies Record<string, QuotePageTab>;
export type QuoteSectionAnchor = keyof typeof QUOTE_SECTION_ANCHORS;

/**
 * Anchors that exist on more than one tab, so the link names the tab: `#decision` is the lead's decision
 * at the end of the Engineering tab (G2) and of the Quoting tab (G3).
 */
export const TAB_RELATIVE_ANCHORS = ['decision'] as const;
export type TabRelativeAnchor = (typeof TAB_RELATIVE_ANCHORS)[number];

/** Where a task link goes. */
export type TaskTarget =
  /** A tab of the quote page, at a section (`anchor`) or at its top (null). A null tab opens the reader's own. */
  | {
      kind: 'quote';
      tab: QuotePageTab | null;
      anchor: QuoteSectionAnchor | TabRelativeAnchor | null;
    }
  /** The Final Review screen (`/quotes/:qn/review`). */
  | { kind: 'final_review' }
  /** The KAM's rework of a sent-back intake (`/intake/new?rework=`). */
  | { kind: 'rework' }
  /** To qualify, with the quote's card open (`/approvals?tab=to-qualify&quote=`). */
  | { kind: 'qualify' };

const at = (anchor: QuoteSectionAnchor): TaskTarget => ({
  kind: 'quote',
  tab: QUOTE_SECTION_ANCHORS[anchor],
  anchor,
});
/** The bare quote: it opens on the reader's own tab (UX-012). Only where no section fits. */
const BARE: TaskTarget = { kind: 'quote', tab: null, anchor: null };

type Payload = Readonly<Record<string, string | undefined>>;
type TargetRule = TaskTarget | ((payload: Payload) => TaskTarget);

/**
 * The lead review notices carry which work they are about (`kind`: engineering or pricing). A lead's
 * send-back to the production scheduler says so with `to: 'scheduler'` (`lead-review.ts`); one to the
 * engineer or the pricer has no `to`.
 */
const submittedToLead = (p: Payload): TaskTarget => ({
  kind: 'quote',
  tab: p.kind === 'pricing' ? 'quoting' : 'engineering',
  anchor: 'decision',
});
const returnedByLead = (p: Payload): TaskTarget =>
  p.kind === 'pricing'
    ? at('costing')
    : p.to === 'scheduler'
      ? at('capacity-evidence')
      : at('engineering-solution');

/**
 * Every notification type, with where it opens. Types not about a quote (override, integration and
 * delivery alerts) have no quote link at all; they are listed so the table is complete.
 */
export const NOTIFICATION_TASK_TARGETS: Readonly<Record<string, TargetRule>> = {
  // Engineering: a quote waiting to be assigned, or assigned to you: the assignment card (assign, accept).
  'quote.ready_for_eng_review': at('engineering-assignment'),
  'quote.assigned': at('engineering-assignment'),
  // FB-16 (W13-17): capacity was blocked: the engineer reworks the solution.
  'quote.capacity_blocked': at('engineering-solution'),
  // FB-30: the production scheduler's notices: the capacity evidence.
  'quote.capacity_assigned': at('capacity-evidence'),
  'quote.capacity_ready': at('capacity-evidence'),
  // FB-22: the other part of an engineering review was submitted: that part.
  'quote.part_submitted': (p) =>
    p.part === 'scheduler' ? at('capacity-evidence') : at('engineering-solution'),
  // Lead review: the lead's decision for submitted work; a send-back opens the work sent back.
  'quote.submitted_to_lead': submittedToLead,
  'quote.returned_by_lead': returnedByLead,
  // Quoting: the costing upload (the pricer's first step); the payback step for Finance and the pricer.
  'quote.ready_for_quoting': at('costing'),
  'quote.pricing_assigned': at('costing'),
  'quote.ready_for_roi': at('payback'),
  'quote.roi_uploaded': at('payback'),
  'quote.payback_request_withdrawn': at('payback'),
  // UX-012, FB-25: a payment-terms exception is asked for and decided on its card.
  'quote.terms_exception_requested': at('terms-exception'),
  'quote.terms_exception_decided': at('terms-exception'),
  // FB-36: who receives an award: the hand-off card.
  'quote.handoff_npi_review': at('handoff'),
  'quote.handoff_csr_review': at('handoff'),
  'quote.handoff_assigned': at('handoff'),
  'quote.handoff_accepted': at('handoff'),
  // Approved for the customer: the KAM sends the offer letter.
  'quote.approved_for_customer': at('offer-letter'),
  'quote.ready_for_final_review': { kind: 'final_review' },
  'quote.reworked': { kind: 'rework' },
  'quote.to_qualify': { kind: 'qualify' },
  // No section fits (see BARE_QUOTE_NOTIFICATION_TYPES): the quote, on the reader's own tab.
  'quote.lead_review_update': BARE,
  'quote.declined': BARE,
  'quote.validity_expiring': BARE,
  'quote.validity_expired': BARE,
  'quote.escalated': BARE,
  'quote.capital_likely': BARE,
  'quote.market_dev': BARE,
  'quote.progress': BARE,
  'quote.on_hold': BARE,
  'quote.closed': BARE,
  'quote.returned': BARE,
  'quote.requote': BARE,
  'comment.posted': BARE,
  'comment.mention': BARE,
  'override.requested': BARE,
  'override.approved': BARE,
  'override.rejected': BARE,
  'override.reverted': BARE,
  'integration.failed': BARE,
  'notification.delivery_failed': BARE,
  'sf_writeback.failed': BARE,
  // FB-47: a reminder that the quote has waited too long: the quote, on the reader's own tab.
  'quote.stalled_reminder': BARE,
  // FB-56 (N1210-18): "have you sent the offer?": the offer letter card, where "Sent on" shows.
  'quote.offer_not_sent': at('offer-letter'),
  // FB-57 (N1210-19): a stage over its time budget: the quote, where the header line has "I need more time".
  'quote.time_budget_over': BARE,
  // FB-57 (N1210-19): the KAM's "<stage> asked for more time": the quote, where the note shows.
  'quote.time_note': BARE,
};

/**
 * The types that open the bare quote, and why: news about the quote with no section for the reader to
 * act in (the header shows the stage, the hold, the validity and the decision button), comments (the
 * timeline), and alerts that are not about one quote.
 */
export const BARE_QUOTE_NOTIFICATION_TYPES: Readonly<Record<string, string>> = {
  'quote.lead_review_update': 'The KAM is told where the work is; nothing to do on it.',
  'quote.declined': 'Final Review declined the quote; the header says so.',
  'quote.validity_expiring': 'The validity and "Record outcome" are in the header, above the tabs.',
  'quote.validity_expired': 'The validity and "Record outcome" are in the header, above the tabs.',
  'quote.escalated': 'An escalation to read; the person decides where to act.',
  'quote.capital_likely': 'News for capital planning; nothing to do on the quote.',
  'quote.market_dev': 'News for market development; nothing to do on the quote.',
  'quote.progress': 'The quote moved on; the header shows its stage.',
  'quote.on_hold': 'The hold is shown in the header.',
  'quote.closed': 'The closure is shown in the header.',
  'quote.returned': 'An arrival alert; the quote opens on the reader’s own tab.',
  'quote.requote': 'An arrival alert; the quote opens on the reader’s own tab.',
  'comment.posted': 'Comments are on the timeline.',
  'comment.mention': 'Comments are on the timeline.',
  'override.requested': 'Not a quote section: decided in Approvals.',
  'override.approved': 'Not a quote section.',
  'override.rejected': 'Not a quote section.',
  'override.reverted': 'Not a quote section.',
  'integration.failed': 'Not about one quote.',
  'notification.delivery_failed': 'Not about one quote.',
  'sf_writeback.failed': 'Not about one quote.',
  'quote.stalled_reminder':
    'A reminder for whoever has the move; the quote opens on their own tab, where the next step is.',
  'quote.time_budget_over':
    'The time-budget line and "I need more time" are in the quote header, above the tabs, on every tab.',
  'quote.time_note':
    'The note ("<stage> asked for more time: <reason>.") is under the time-budget line in the quote header.',
};

/** Where a notification of `type` opens (a type not in the table opens the bare quote). */
export function notificationTaskTarget(type: string, payload: Payload = {}): TaskTarget {
  const rule = NOTIFICATION_TASK_TARGETS[type];
  if (!rule) return BARE;
  return typeof rule === 'function' ? rule(payload) : rule;
}

/**
 * Tasks that dashboards and queues know about a quote, and where each is worked. A list row that opens a
 * quote for one of these lands where a notice for the same task would.
 */
export const TASK_TARGETS = {
  /** An engineering assignment: the solution. */
  engineering: at('engineering-solution'),
  /** A capacity request (the production scheduler): the evidence. */
  capacity: at('capacity-evidence'),
  /** A pricing assignment: the costing upload. */
  quoting: at('costing'),
  /** An open payback request (Finance): the payback upload. */
  payback: at('payback'),
  /** An award to hand off: the hand-off card. */
  handoff: at('handoff'),
  /** FB-56 (N1210-18): an offer to record as sent: the offer letter card. */
  offer_letter: at('offer-letter'),
} as const satisfies Record<string, TaskTarget>;
export type TaskKey = keyof typeof TASK_TARGETS;

export const taskTarget = (task: TaskKey): TaskTarget => TASK_TARGETS[task];

/** FB-25 (N18-17): To qualify with the quote's card expanded and scrolled into view. */
export const toQualifyPath = (quoteNumber: string) =>
  `/approvals?tab=to-qualify&quote=${encodeURIComponent(quoteNumber)}`;

/**
 * The address of a target for one quote (the path after the app's base URL): what an email links to,
 * and what the in-app link resolves to (a test checks they agree).
 */
export function taskTargetPath(target: TaskTarget, quoteNumber: string): string {
  const n = encodeURIComponent(quoteNumber);
  switch (target.kind) {
    case 'final_review':
      return `/quotes/${n}/review`;
    case 'rework':
      return `/intake/new?rework=${n}`;
    case 'qualify':
      return toQualifyPath(quoteNumber);
    case 'quote':
      return `/quotes/${n}${target.tab ? `?tab=${target.tab}` : ''}${target.anchor ? `#${target.anchor}` : ''}`;
  }
}
