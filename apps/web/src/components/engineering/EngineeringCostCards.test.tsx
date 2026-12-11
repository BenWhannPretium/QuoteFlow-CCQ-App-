import type { EngineeringDetail } from '@ccq/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BudgetaryCapitalLine, CostEstimateSummary, CostTotalsGrid } from './EngineeringCostCards';

/**
 * FB-23 (N18-03, N18-06, D5): the Final Review summary (lead time and totals per item) and the totals grid.
 * Rendered to static markup; the Engineering and Quoting cards are covered by `e2e/fb23.spec.ts`.
 */
const totals = {
  projectTotalUsd: 271_000,
  customerFundedUsd: 259_000,
  netCostUsd: 12_000,
  customerToolingPriceUsd: 297_850,
  markupPct: 15,
  markupNoted: true,
  markupSource: 'pricing' as const,
};
const review = (over: Partial<EngineeringDetail['review']>) =>
  ({ moldLeadTime: null, costTotals: null, ...over }) as EngineeringDetail['review'];
const eng = (items: { name: string; review: EngineeringDetail['review'] }[]) =>
  ({
    review: items[0]?.review ?? review({}),
    items: items.map((i, n) => ({ id: `item-${n + 1}`, ...i })),
  }) as unknown as EngineeringDetail;

describe('CostEstimateSummary (Final Review)', () => {
  it('shows each item’s lead time and totals, naming the items on a multi-item quote', () => {
    const html = renderToStaticMarkup(
      <CostEstimateSummary
        engineering={eng([
          {
            name: 'Item 1 (16 oz bottle)',
            review: review({ moldLeadTime: '16-18 weeks', costTotals: totals }),
          },
          { name: 'Item 2 (24 oz bottle)', review: review({ moldLeadTime: '12 weeks' }) },
        ])}
      />,
    );
    expect(html).toContain('Item 1 (16 oz bottle)');
    expect(html).toContain('16-18 weeks');
    expect(html).toContain('$259,000.00');
    expect(html).toContain('$12,000.00');
    expect(html).toContain('$271,000.00');
    // FB-53 (N1210-06): the markup and where it came from.
    expect(html).toContain('$297,850.00 · +15 % markup (set by Pricing)');
    expect(html).toContain('12 weeks');
  });

  it('shows nothing when no item has a lead time or a cost line', () => {
    expect(
      renderToStaticMarkup(
        <CostEstimateSummary engineering={eng([{ name: 'Item 1', review: review({}) }])} />,
      ),
    ).toBe('');
  });
});

describe('CostTotalsGrid', () => {
  it('FB-53: the default markup is named as the default', () => {
    const html = renderToStaticMarkup(
      <CostTotalsGrid totals={{ ...totals, markupNoted: false, markupSource: 'default' }} />,
    );
    expect(html).toContain('$297,850.00 · +15 % markup (default)');
  });

  it('a quote-level sum (no markup fields): the price, with no markup words', () => {
    const html = renderToStaticMarkup(
      <CostTotalsGrid
        totals={{
          projectTotalUsd: 271_000,
          customerFundedUsd: 259_000,
          netCostUsd: 12_000,
          customerToolingPriceUsd: 259_000,
        }}
      />,
    );
    expect(html).not.toContain('markup');
    expect(html.match(/\$259,000\.00/g)).toHaveLength(2);
  });
});

describe('BudgetaryCapitalLine (FB-45: from the cost lines, read-only)', () => {
  const line = (amountUsd: number) =>
    ({ lineKey: 'unit_mold', amountUsd }) as EngineeringDetail['review']['costLines'][number];
  const withFigure = (prelimCapitalUsd: number | null, costLines = [line(52_500)]) =>
    ({ prelimCapitalUsd, costLines }) as unknown as EngineeringDetail['review'];
  const noCapital = { onClick: () => undefined, disabled: false, pending: false };

  it('shows the figure the server wrote and says what it includes, by the basis', () => {
    const total = renderToStaticMarkup(
      <BudgetaryCapitalLine review={withFigure(52_500)} basis="project_total" required />,
    );
    expect(total).toContain('Budgetary capital estimate (from the cost lines)');
    expect(total).toContain('$52,500.00');
    expect(total).toContain('customer-funded lines are included');
    expect(total).not.toContain('(required)');
    const net = renderToStaticMarkup(
      <BudgetaryCapitalLine review={withFigure(12_500)} basis="net_cost" required={false} />,
    );
    expect(net).toContain('customer-funded lines are excluded');
  });

  it('never saved: not calculated yet, (required) when G2 lists it, and offers "No capital or tooling needed"', () => {
    const html = renderToStaticMarkup(
      <BudgetaryCapitalLine
        review={withFigure(null, [])}
        basis="project_total"
        required
        noCapital={noCapital}
      />,
    );
    expect(html).toContain('(required)');
    expect(html).toContain('Not calculated yet');
    expect(html).toContain('No capital or tooling needed');
    expect(html).not.toMatch(/<input/);
  });

  it('a typed figure from before FB-45 with no cost lines reads as an earlier estimate', () => {
    const html = renderToStaticMarkup(
      <BudgetaryCapitalLine
        review={withFigure(175_000, [])}
        basis="project_total"
        required
        noCapital={noCapital}
      />,
    );
    expect(html).toContain('$175,000.00: earlier estimate (typed before the cost lines)');
    expect(html).toContain('No capital or tooling needed');
  });

  it('$0 with no cost line: no capital needed, and no button', () => {
    const html = renderToStaticMarkup(
      <BudgetaryCapitalLine
        review={withFigure(0, [])}
        basis="project_total"
        required
        noCapital={noCapital}
      />,
    );
    expect(html).toContain('$0.00: no capital or tooling needed');
    expect(html).not.toContain('data-testid="no-capital-needed"');
  });

  it('shows nothing to a reader without the figure (Finance, FB-42)', () => {
    const hidden = { costLines: [] } as unknown as EngineeringDetail['review'];
    expect(
      renderToStaticMarkup(<BudgetaryCapitalLine review={hidden} basis="project_total" required />),
    ).toBe('');
  });
});
