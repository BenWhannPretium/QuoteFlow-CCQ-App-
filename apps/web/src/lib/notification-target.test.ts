import {
  BARE_QUOTE_NOTIFICATION_TYPES,
  HANDOFF_TYPES,
  NOTIFICATION_EVENTS,
  NOTIFICATION_TASK_TARGETS,
  QUOTE_PAGE_TABS,
  QUOTE_SECTION_ANCHORS,
  TAB_RELATIVE_ANCHORS,
  TASK_TARGETS,
  notificationTaskTarget,
  taskTargetPath,
  type TaskTarget,
} from '@ccq/domain';
import { describe, expect, it } from 'vitest';

import { chooseFocus } from './focus-anchor';
import { notificationTarget, taskLink, taskLinkHref } from './notification-target';
import { QUOTE_TABS, ownSectionAnchor, tabForHash } from './quote-tabs';

const QN = 'CCQ-2026-00042';

/** Every notification type the app writes: the catalogue, and the hand-off planner's types. */
const ALL_TYPES = [
  ...new Set([...NOTIFICATION_EVENTS.map((e) => e.type), ...Object.values(HANDOFF_TYPES)]),
];

/** The payload variants the payload-dependent types are written with. */
const PAYLOADS: Record<string, string>[] = [
  {},
  { kind: 'engineering', part: 'engineer' },
  { kind: 'engineering', part: 'scheduler' },
  { kind: 'engineering', to: 'scheduler' },
  { kind: 'engineering', actor: 'A Lead', to: 'scheduler' },
  { kind: 'pricing' },
];

/** FB-44 (N1204-25): one table of where each notice opens, shared by the bell and the email. */
describe('the notification table', () => {
  it('has an entry for every notification type', () => {
    const missing = ALL_TYPES.filter((t) => !(t in NOTIFICATION_TASK_TARGETS));
    expect(missing).toEqual([]);
  });

  it('opens the bare quote only for the listed types (no section fits)', () => {
    for (const type of ALL_TYPES) {
      for (const payload of PAYLOADS) {
        const t = notificationTaskTarget(type, payload);
        const bare = t.kind === 'quote' && t.tab === null && t.anchor === null;
        expect(bare, `${type} ${JSON.stringify(payload)}`).toBe(
          type in BARE_QUOTE_NOTIFICATION_TYPES,
        );
      }
    }
    // And the list names nothing that is not in the table.
    for (const type of Object.keys(BARE_QUOTE_NOTIFICATION_TYPES)) {
      expect(NOTIFICATION_TASK_TARGETS[type], type).toBeDefined();
    }
  });

  it('has every target’s anchor claimed by tabForHash, on the target’s tab', () => {
    const targets: TaskTarget[] = [
      ...ALL_TYPES.flatMap((type) => PAYLOADS.map((p) => notificationTaskTarget(type, p))),
      ...Object.values(TASK_TARGETS),
    ];
    for (const t of targets) {
      if (t.kind !== 'quote' || !t.anchor) continue;
      if ((TAB_RELATIVE_ANCHORS as readonly string[]).includes(t.anchor)) {
        // `#decision` is on the tab the link names (Engineering or Quoting).
        expect(t.tab, t.anchor).not.toBeNull();
        expect(tabForHash(`#${t.anchor}`), t.anchor).toBeNull();
      } else {
        expect(tabForHash(`#${t.anchor}`), t.anchor).toBe(t.tab);
      }
    }
    for (const [anchor, tab] of Object.entries(QUOTE_SECTION_ANCHORS)) {
      expect(tabForHash(`#${anchor}`), anchor).toBe(tab);
    }
  });

  it('knows the same tabs as the quote page', () => {
    expect([...QUOTE_PAGE_TABS]).toEqual([...QUOTE_TABS]);
  });

  it('the in-app link and the email link agree for every type', () => {
    for (const type of [...ALL_TYPES, 'something.new']) {
      for (const payload of PAYLOADS) {
        const target = notificationTaskTarget(type, payload);
        expect(taskLinkHref(taskLink(target, QN)), `${type} ${JSON.stringify(payload)}`).toBe(
          taskTargetPath(target, QN),
        );
      }
    }
  });
});

describe('where the notices open', () => {
  const href = (type: string, payload: Record<string, string> = {}) =>
    taskLinkHref(taskLink(notificationTarget(type, payload), QN));

  it('Finance’s payback notices open the payback step', () => {
    expect(href('quote.ready_for_roi')).toBe(`/quotes/${QN}?tab=quoting#payback`);
    expect(href('quote.payback_request_withdrawn')).toBe(`/quotes/${QN}?tab=quoting#payback`);
    expect(href('quote.roi_uploaded')).toBe(`/quotes/${QN}?tab=quoting#payback`);
  });

  it('the pricer’s notices open the costing upload', () => {
    expect(href('quote.ready_for_quoting')).toBe(`/quotes/${QN}?tab=quoting#costing`);
    expect(href('quote.pricing_assigned')).toBe(`/quotes/${QN}?tab=quoting#costing`);
  });

  it('the production scheduler’s notices open the capacity evidence', () => {
    expect(href('quote.capacity_assigned')).toBe(`/quotes/${QN}?tab=capacity#capacity-evidence`);
    expect(href('quote.capacity_ready')).toBe(`/quotes/${QN}?tab=capacity#capacity-evidence`);
  });

  it('engineering notices open the assignment, the solution, or the lead’s decision', () => {
    expect(href('quote.ready_for_eng_review')).toBe(
      `/quotes/${QN}?tab=engineering#engineering-assignment`,
    );
    expect(href('quote.capacity_blocked')).toBe(
      `/quotes/${QN}?tab=engineering#engineering-solution`,
    );
    expect(href('quote.submitted_to_lead', { kind: 'engineering' })).toBe(
      `/quotes/${QN}?tab=engineering#decision`,
    );
    expect(href('quote.submitted_to_lead', { kind: 'pricing' })).toBe(
      `/quotes/${QN}?tab=quoting#decision`,
    );
    // The payload a lead's send-back is written with (`lead-review.ts`): `to: 'scheduler'` for capacity.
    expect(href('quote.returned_by_lead', { kind: 'engineering', to: 'scheduler' })).toBe(
      `/quotes/${QN}?tab=capacity#capacity-evidence`,
    );
    expect(href('quote.returned_by_lead', { kind: 'engineering' })).toBe(
      `/quotes/${QN}?tab=engineering#engineering-solution`,
    );
    expect(href('quote.returned_by_lead', { kind: 'pricing' })).toBe(
      `/quotes/${QN}?tab=quoting#costing`,
    );
  });

  it('keeps Final Review, the rework, To qualify and the terms exception', () => {
    expect(href('quote.ready_for_final_review')).toBe(`/quotes/${QN}/review`);
    expect(href('quote.reworked')).toBe(`/intake/new?rework=${QN}`);
    expect(href('quote.to_qualify')).toBe(`/approvals?tab=to-qualify&quote=${QN}`);
    expect(href('quote.terms_exception_requested')).toBe(
      `/quotes/${QN}?tab=commercial#terms-exception`,
    );
  });

  it('opens the quote for news with no section', () => {
    for (const type of ['quote.progress', 'quote.closed', 'comment.posted', 'something.new']) {
      expect(href(type), type).toBe(`/quotes/${QN}`);
    }
  });
});

/** FB-44 (N1204-25): the control a task link focuses. */
describe('chooseFocus', () => {
  const c = (
    el: string,
    over: Partial<{ marked: boolean; inHeader: boolean; actionable: boolean }>,
  ) => ({
    el,
    marked: false,
    inHeader: false,
    actionable: true,
    ...over,
  });

  it('takes the marked control first (the payback upload)', () => {
    expect(chooseFocus([c('download', {}), c('upload', { marked: true })])).toBe('upload');
  });

  it('skips a marked control that cannot be used', () => {
    expect(chooseFocus([c('download', {}), c('upload', { marked: true, actionable: false })])).toBe(
      'download',
    );
  });

  it('skips the card header (the collapse chevron) and disabled controls', () => {
    expect(
      chooseFocus([
        c('chevron', { inHeader: true }),
        c('approve', { actionable: false }),
        c('note', {}),
      ]),
    ).toBe('note');
  });

  it('is null when nothing can be acted on (the heading takes focus)', () => {
    expect(
      chooseFocus([c('chevron', { inHeader: true }), c('x', { actionable: false })]),
    ).toBeNull();
  });

  // A Quoting step (`data-anchor-marked-only`): once costing is done, "Upload a new version" comes first
  // but is not the task, so the step's title takes the focus.
  it('takes only the marked control in a marked-only section, else the heading', () => {
    const done = [c('download', {}), c('upload-new-version', {})];
    expect(chooseFocus(done, { markedOnly: true })).toBeNull();
    expect(chooseFocus(done)).toBe('download');
    expect(
      chooseFocus([c('download', {}), c('upload', { marked: true })], { markedOnly: true }),
    ).toBe('upload');
    expect(
      chooseFocus([c('upload', { marked: true, actionable: false })], { markedOnly: true }),
    ).toBeNull();
  });
});

/** FB-44 (N1204-25): from a list, Finance lands on the payback upload when that is its only action. */
describe('ownSectionAnchor', () => {
  const quote = (current: string, canUpload = true, inQuoting = true) => ({
    quoting: { inQuoting, steps: { current, roi: { canUpload } } },
  });

  it('is the payback step for Finance while the payback waits on it', () => {
    expect(ownSectionAnchor(quote('roi'), ['quote.read', 'roi.upload'])).toBe('payback');
  });

  it('is nothing for a pricer or pricing lead (they work the rest of Quoting too)', () => {
    expect(ownSectionAnchor(quote('roi'), ['roi.upload', 'quoting.edit'])).toBeNull();
    expect(ownSectionAnchor(quote('roi'), ['roi.upload', 'gate.G3.submit'])).toBeNull();
  });

  it('is nothing when the payback is not the step, or not theirs to upload', () => {
    expect(ownSectionAnchor(quote('price'), ['roi.upload'])).toBeNull();
    expect(ownSectionAnchor(quote('roi', false), ['roi.upload'])).toBeNull();
    expect(ownSectionAnchor(quote('roi', true, false), ['roi.upload'])).toBeNull();
  });
});
