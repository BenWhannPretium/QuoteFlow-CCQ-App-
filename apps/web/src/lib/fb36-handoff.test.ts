import type { QuoteNextStep } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { decisionLabel } from './decision-label';
import { holdSummary } from './hold-text';
import { nextStepLine } from './next-step';
import { notificationTarget } from './notification-target';

/** FB-36 (N1201-05, N1201-11, N1201-12): the hand-off words and links in the web. */

const step = (over: Partial<QuoteNextStep>): QuoteNextStep => ({
  waitingOn: 'nobody',
  personName: null,
  state: 'at_gate',
  since: null,
  gateKey: null,
  place: null,
  yourMove: false,
  hold: null,
  ...over,
});

describe('the next-step line knows the hand-off (FB-36 D.1)', () => {
  const review = step({
    waitingOn: 'npi_lead',
    state: 'handoff_review',
    gateKey: 'G6',
    place: 'handoff',
  });

  it('names the NPI hand-off lead and what happens next', () => {
    expect(nextStepLine(review)).toEqual({
      text: 'Waiting on: the NPI hand-off lead. Next: assign an NPI project engineer (post-award).',
      action: null,
    });
  });

  it('gives the lead the way to the hand-off card', () => {
    expect(nextStepLine({ ...review, yourMove: true })).toEqual({
      text: 'Waiting on you. Next: assign an NPI project engineer (post-award).',
      action: { kind: 'handoff', label: 'Assign an NPI project engineer' },
    });
  });
});

describe('the words moved to the domain read the same (FB-36 D.2)', () => {
  it('decisionLabel and holdSummary are unchanged', () => {
    expect(decisionLabel('G6')).toBe('Commit and hand off');
    expect(decisionLabel('X1', 'Custom')).toBe('Decide: Custom');
    expect(
      holdSummary({
        reasonLabel: 'Awaiting internal input',
        ownerName: 'Avery Stone',
        reviewDate: '2026-12-01',
      }),
    ).toBe('On hold: Awaiting internal input. Owner: Avery Stone. Review by Dec 1, 2026.');
  });
});

describe('notificationTarget: who receives an award (FB-36)', () => {
  const hand = { kind: 'quote', tab: 'overview', anchor: 'handoff' };
  it('opens the hand-off card for the four new notices', () => {
    for (const type of [
      'quote.handoff_npi_review',
      'quote.handoff_csr_review',
      'quote.handoff_assigned',
      'quote.handoff_accepted',
    ]) {
      expect(notificationTarget(type), type).toEqual(hand);
    }
  });

  it('leaves the other notices where they were', () => {
    const bare = { kind: 'quote', tab: null, anchor: null };
    expect(notificationTarget('quote.progress')).toEqual(bare);
    expect(notificationTarget('quote.closed')).toEqual(bare);
  });
});
