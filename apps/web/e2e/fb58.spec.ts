import { expect, test, type APIRequestContext } from '@playwright/test';

import { as, checkLayouts, me, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { freeOpportunities, submitQuote } from './quotes';

// FB-58 (Dec 10 sessions, N1210-21; provisional, seeded off): answers that raise a flag. A global app
// setting, so this runs in its own project after the others and switches it off again when it ends.
// A delivered price raises the seeded flag on the Quoting tab; with the switch off there is none.
// Checked at 1366 × 768 and 390 px, light and dark, axe. Synthetic data only.

test.describe.configure({ mode: 'serial' });

async function setFlags(request: APIRequestContext, on: boolean) {
  const key = 'flagged_answers_enabled';
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === key)!;
  expect(row, `${key} is seeded`).toBeTruthy();
  if (row.value === on) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: 'FB-58 e2e', value: on },
    }),
  );
}

test.afterAll(async ({ request }) => {
  await setFlags(request, false);
});

/** A delivered-price quote, qualified, waiting in Engineering. */
async function deliveredQuote(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead']) await me(request, p);
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
    { priceBasis: 'DELIVERED' },
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  return qn;
}

test('a delivered price raises the flag only while the switch is on', async ({ page, request }) => {
  test.setTimeout(150_000);
  const qn = await deliveredQuote(request);
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });

  // Seeded off: no flag anywhere on the quote.
  await page.goto(`/quotes/${qn}?tab=quoting`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('flagged-answer')).toHaveCount(0);

  await setFlags(request, true);
  await page.reload();
  const banner = page.getByTestId('flagged-answers-quoting');
  await expect(banner).toContainText(
    'Delivered pricing requested: check the freight before quoting',
  );
  await expect(banner).toContainText('Delivered or FOB: Delivered');
  await expect(banner.getByTestId('flagged-answer')).toHaveAttribute(
    'data-flag',
    'delivered_pricing',
  );
  await banner.scrollIntoViewIfNeeded();
  await checkLayouts(page, 'quoting tab with a flag');
});
