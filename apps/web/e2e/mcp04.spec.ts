import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { as, checkLayouts, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { freeOpportunities } from './quotes';

// MCP-04 (P0-4): an assistant fills two answers of a KAM's draft with where each came from; the wizard
// marks both and counts them on the review step; the KAM changes one, its mark goes once the autosave
// returns and the count says 1. Checked at 1366 × 768 and 390 px, light and dark, axe. Synthetic data
// only (SF_MODE=fake).

/** The local MCP server's requests: the KAM's persona, through the assistant channel. */
const asAssistant = { ...as('kam'), 'x-dev-client': 'mcp-local' };

test('the wizard marks the answers an assistant filled, and a person’s change clears the mark', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const [opportunityId] = await freeOpportunities(request, 1, { preferShared: true });
  const detail = (await (
    await request.get(`/api/v1/salesforce/opportunities/${opportunityId}`, { headers: as('kam') })
  ).json()) as {
    opportunity: { name: string; accountId: string; accountName: string };
    account: { id: string; name: string } | null;
  };

  // ── The assistant starts the draft and fills Market and item 1's Resin, each with a source ──
  const created = await ok(
    request.post('/api/v1/quotes/drafts', {
      headers: asAssistant,
      data: {
        data: {
          sfOpportunityId: opportunityId,
          sfOpportunityName: detail.opportunity.name,
          customer: {
            status: 'existing',
            sfAccountId: detail.account?.id ?? detail.opportunity.accountId,
            name: detail.account?.name ?? detail.opportunity.accountName,
          },
        },
      },
    }),
    201,
  );
  const { id: draftId } = (await created.json()) as { id: string };
  const item = randomUUID();
  const saved = await ok(
    request.patch(`/api/v1/quotes/drafts/${draftId}`, {
      headers: asAssistant,
      data: {
        data: {
          market: 'FOOD',
          subMarket: 'FOOD_SNACKS',
          items: [{ key: item, label: 'Sauce bottle', resin: 'HDPE' }],
        },
        sources: [
          { fieldKey: 'market', kind: 'email', note: 'RFQ email from the customer, 3 Nov' },
          { fieldKey: 'resin', itemKey: item, kind: 'drawing', note: 'Drawing title block' },
        ],
      },
    }),
  );
  expect(((await saved.json()) as { sources: unknown[] }).sources).toHaveLength(2);

  // ── The KAM opens it at the review step: the line counts two and links to the first ──
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/intake/new?draft=${draftId}&at=review`);
  const wizard = page.getByTestId('intake-wizard');
  await expect(wizard).toHaveAttribute('data-step', '4');
  const summary = page.getByTestId('assisted-summary');
  await expect(summary).toContainText(
    'Your assistant filled 2 answers. Check them before you submit.',
  );
  await checkLayouts(page, 'assisted summary on the review step');

  await summary.getByRole('button', { name: 'Go to the first one' }).click();
  await expect(wizard).toHaveAttribute('data-step', '3');
  await expect(page.locator('#intake-market')).toBeFocused();

  // ── Two quiet marks, with the source note, and not errors ──
  const market = page.locator('[data-field="intake-market"]');
  await expect(market).toHaveAttribute('data-assisted', 'email');
  await expect(page.getByTestId('assisted-intake-market')).toHaveText(
    'Filled by your assistant: RFQ email from the customer, 3 Nov',
  );
  await expect(page.locator('#intake-market')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-field="intake-resin"]')).toHaveAttribute(
    'data-assisted',
    'drawing',
  );
  await expect(page.getByTestId('assisted-intake-resin')).toHaveText(
    'Filled by your assistant: Drawing title block',
  );
  await expect(page.locator('#intake-resin')).not.toHaveAttribute('aria-invalid', 'true');
  await checkLayouts(page, 'assisted marks on the product step');

  // ── The KAM changes the market: its mark goes when the autosave returns; resin keeps its own ──
  await page.locator('#intake-market').selectOption({ label: 'Beverage' });
  await expect(page.getByTestId('assisted-intake-market')).toHaveCount(0, { timeout: 15_000 });
  await expect(market).not.toHaveAttribute('data-assisted');
  await expect(page.getByTestId('assisted-intake-resin')).toBeVisible();

  while ((await wizard.getAttribute('data-step')) !== '4') {
    await page.getByRole('button', { name: /^Next/ }).click();
  }
  await expect(page.getByTestId('assisted-summary')).toContainText(
    'Your assistant filled 1 answer. Check them before you submit.',
  );

  // The server agrees: the market's source was cleared as edited by the KAM.
  const after = (await (
    await request.get(`/api/v1/quotes/drafts/${draftId}`, { headers: as('kam') })
  ).json()) as { sources: { fieldKey: string }[] };
  expect(after.sources.map((s) => s.fieldKey)).toEqual(['resin']);

  // Leave nothing behind: the draft is discarded (its sources stay as cleared history).
  await ok(request.delete(`/api/v1/quotes/drafts/${draftId}`, { headers: as('kam') }), 204);
});
