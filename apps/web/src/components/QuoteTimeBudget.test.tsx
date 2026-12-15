import type { TimeBudgetResponse } from '@ccq/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { QuoteTimeBudget, timeBudgetKey } from './QuoteTimeBudget';

const QN = 'CCQ-2026-00001';
const OFF: TimeBudgetResponse = {
  enabled: false,
  kind: 'none',
  line: null,
  over: false,
  stageKey: null,
  stageLabel: null,
  canAskForMoreTime: false,
  reasons: [],
  noteMaxLength: 300,
  notes: [],
};
const ON: TimeBudgetResponse = {
  ...OFF,
  enabled: true,
  kind: 'budget',
  line: 'Needed by Dec 21, 2026 · Engineering & Capacity: 6 of 6 days used (over) · Quoting has 3 days after this',
  over: true,
  stageKey: 'ENG_REVIEW',
  stageLabel: 'Engineering & Capacity',
};

/** The component as the page renders it, with the time budget already loaded. */
const render = (data: TimeBudgetResponse) => {
  const client = new QueryClient();
  client.setQueryData(timeBudgetKey(QN), data);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <QuoteTimeBudget quoteNumber={QN} />
    </QueryClientProvider>,
  );
};

describe('QuoteTimeBudget (FB-57)', () => {
  it('switched off: nothing at all', () => {
    expect(render(OFF)).toBe('');
  });

  it('on: the line, read-only, "over" in words, and no button for a reader without the move', () => {
    const out = render(ON);
    expect(out).toContain('data-testid="quote-time-budget"');
    expect(out).toContain('6 of 6 days used (over)');
    expect(out).not.toContain('I need more time');
  });

  it('the person whose move it is gets "I need more time"', () => {
    const out = render({
      ...ON,
      canAskForMoreTime: true,
      reasons: [{ code: 'WORKLOAD', label: 'Workload', needsNote: false }],
    });
    expect(out).toContain('data-testid="time-budget-more-time"');
    expect(out).toContain('I need more time');
  });

  it('shows the latest note with its date and words', () => {
    const out = render({
      ...ON,
      notes: [
        {
          id: '0193f2a0-0000-7000-8000-000000000001',
          stageKey: 'ENG_REVIEW',
          stageLabel: 'Engineering & Capacity',
          reasonCode: 'WAITING_OTHER_TEAM',
          reasonLabel: 'Waiting on another team',
          note: 'Waiting on the mold shop',
          newDate: '2026-12-18',
          createdByName: 'Dev engineer',
          createdAt: '2026-12-15T15:00:00.000Z',
          text: 'Engineering & Capacity asked for more time: Waiting on another team.',
        },
      ],
    });
    expect(out).toContain(
      'Engineering &amp; Capacity asked for more time: Waiting on another team.',
    );
    expect(out).toContain('Expected by Dec 18, 2026.');
    expect(out).toContain('“Waiting on the mold shop”');
  });
});
