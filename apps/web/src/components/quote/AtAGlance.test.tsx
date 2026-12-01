import type { QuoteDetail } from '@ccq/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CapitalTotal } from './AtAGlance';

/**
 * EL-05 (UAT run 1): the Overview's Engineering card shows the quote's total budgetary capital on a
 * multi-item quote, the same total as the G2 timeline line. Rendered to static markup.
 */
type Engineering = QuoteDetail['engineering'];
const review = (prelimCapitalUsd: number | null) =>
  ({ prelimCapitalUsd }) as unknown as Engineering['review'];
const eng = (figures: (number | null)[]) =>
  ({
    review: review(figures[0] ?? null),
    capacityEvidence: [],
    selectedLabels: {},
    items: figures.map((f, n) => ({
      id: `item-${n + 1}`,
      name: `Item ${n + 1}`,
      review: review(f),
      capacityEvidence: [],
      selectedLabels: {},
    })),
  }) as unknown as Engineering;

describe('CapitalTotal (Overview, Engineering card)', () => {
  it('shows the items’ total on a multi-item quote', () => {
    const html = renderToStaticMarkup(
      <CapitalTotal engineering={eng([150_000, 150_000, 150_000])} />,
    );
    expect(html).toContain('data-testid="glance-engineering-capital-total"');
    expect(html).toContain('Total budgetary capital estimate (USD), all 3 items');
    expect(html).toContain('$450,000');
  });

  it('leaves a blank item figure out of the total', () => {
    const html = renderToStaticMarkup(<CapitalTotal engineering={eng([150_000, null, 25_000])} />);
    expect(html).toContain('$175,000');
    expect(html).toContain('2 of 3 items (the others have no figure yet)');
    expect(html).not.toContain('all 3 items');
  });

  it('shows nothing on a one-item quote or while no item has a figure', () => {
    expect(renderToStaticMarkup(<CapitalTotal engineering={eng([150_000])} />)).toBe('');
    expect(renderToStaticMarkup(<CapitalTotal engineering={eng([null, null])} />)).toBe('');
  });
});
