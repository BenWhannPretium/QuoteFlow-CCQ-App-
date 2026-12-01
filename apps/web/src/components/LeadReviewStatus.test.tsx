import type { LeadReviewView } from '@ccq/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LeadReviewStatus } from './LeadReviewPanel';

/**
 * PL-03 (UAT run 1): after the pricing lead sends the work back (the lead-review "Send back to pricer",
 * or the G3 "Send back to… Pricing (re-cost)"), the pricer's Quoting tab shows who sent it back to whom,
 * when, and the lead's note, as the Engineering tab does. Once they resubmit, the box is gone.
 */
const base: LeadReviewView = {
  status: 'returned',
  submittedAt: null,
  submittedByName: null,
  returnedAt: '2026-11-30T15:00:00.000Z',
  returnedByName: 'Brandi Franey',
  returnNote: 'Use the October resin index',
  returnedToName: 'Lorenza McGlynn',
  canSubmit: true,
  canSendBack: false,
};
const render = (review: LeadReviewView) =>
  renderToStaticMarkup(<LeadReviewStatus kind="pricing" review={review} />);

describe('LeadReviewStatus on the Quoting tab', () => {
  it('says "Sent back to <pricer> by <lead> on <date>" with the note', () => {
    const html = render(base);
    expect(html).toContain('data-testid="lead-review-returned"');
    expect(html).toMatch(/Sent back to Lorenza McGlynn by Brandi Franey on [^<]*2026/);
    expect(html).toContain('Use the October resin index');
  });

  it('is gone once the pricer resubmits', () => {
    const html = render({
      ...base,
      status: 'submitted',
      submittedAt: '2026-11-30T16:00:00.000Z',
      submittedByName: 'Lorenza McGlynn',
    });
    expect(html).not.toContain('lead-review-returned');
    expect(html).not.toContain('Use the October resin index');
    expect(html).toContain('Submitted to the pricing lead');
  });
});
