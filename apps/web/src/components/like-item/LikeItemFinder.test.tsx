import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { meQueryKey } from '@/auth/permissions';
import { publicConfigQueryKey } from '@/config/public-config';

import { LIKE_ITEM_DISCLAIMER, LikeItemFinder } from './LikeItemFinder';
import { likeItemFinderEnabled, likeItemSpecsQuery } from './model';

/**
 * FB-60 (N1210-23): the like-item finder. Rendered to static markup with the public config and the
 * signed-in user in the query cache; the search, suggestions and "Use this item" run in `e2e/fb60.spec.ts`.
 */
function render(opts: { enabled: unknown; permissions: string[] }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(publicConfigQueryKey, {
    settings: { like_item_finder_enabled: opts.enabled },
  });
  qc.setQueryData(meQueryKey, { permissions: opts.permissions });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <LikeItemFinder specs={{ resin: 'HDPE' }} field="like_item_ref" onUse={() => {}} />
    </QueryClientProvider>,
  );
}

describe('LikeItemFinder', () => {
  it('switched off renders nothing (so intake and the Engineering tab are as before)', () => {
    expect(render({ enabled: false, permissions: ['quote.read.commercialFields'] })).toBe('');
    expect(render({ enabled: undefined, permissions: ['quote.read.commercialFields'] })).toBe('');
  });

  it('renders nothing for a role without commercial fields (Finance)', () => {
    expect(render({ enabled: true, permissions: ['quote.read'] })).toBe('');
  });

  it('switched on: the search, the suggestions and the permanent line', () => {
    const html = render({ enabled: true, permissions: ['quote.read.commercialFields'] });
    expect(html).toContain('Find a like item');
    expect(html).toContain('Search by item name, item number, description or mold number');
    expect(html).toContain('Suggested from what you entered');
    expect(html).toContain(LIKE_ITEM_DISCLAIMER);
    expect(LIKE_ITEM_DISCLAIMER).toBe(
      'These are suggestions. You are still responsible for choosing the right item.',
    );
    // Never called AI, never a confidence figure.
    expect(html).not.toMatch(/\bAI\b|confidence|%/);
  });
});

describe('model', () => {
  it('the switch is on only when exactly true', () => {
    expect(likeItemFinderEnabled({ like_item_finder_enabled: true })).toBe(true);
    expect(likeItemFinderEnabled({ like_item_finder_enabled: 'true' })).toBe(false);
    expect(likeItemFinderEnabled(undefined)).toBe(false);
  });

  it('the query holds only the entered fields', () => {
    expect(
      likeItemSpecsQuery({
        resin: 'HDPE',
        neckDiameter: ' 28 ',
        neckFinishType: '',
        containerSize: null,
        heightMm: 180,
        widthOrDiameterMm: 0,
        gramWeightG: Number.NaN,
      }),
    ).toEqual({ resin: 'HDPE', neckDiameter: '28', heightMm: 180 });
  });
});
