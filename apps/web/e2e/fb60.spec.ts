import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, pickFirstFree, asKam } from './quotes';

// FB-60 (Dec 10 feedback, provisional): the like-item finder under the like-item field at intake. A
// typical search first (name, item number, description or mold number), then "Suggested from what you
// entered"; both use the same "Use this item" button and the same permanent line. The Salesforce product
// search is the fake reader with synthetic products (SF_MODE=fake): `like_item_salesforce_search_enabled`
// is seeded off, switched on here and put back when the spec ends (so this runs after every other
// project). No pricing history is assumed. Checked at 1366 × 768 and 390 px, light and dark, axe.

const SF_KEY = 'like_item_salesforce_search_enabled';
const WHY = 'FB-60 e2e';

async function setSetting(request: APIRequestContext, key: string, value: unknown) {
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === key)!;
  expect(row, `${key} is seeded`).toBeTruthy();
  if (row.value === value) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: WHY, value },
    }),
  );
}

async function freeNamed(request: APIRequestContext, n: number) {
  const out: { id: string; name: string }[] = [];
  for (const id of await freeOpportunities(request, n)) {
    const res = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: asKam });
    expect(res.ok(), await res.text()).toBe(true);
    out.push({
      id,
      name: ((await res.json()) as { opportunity: { name: string } }).opportunity.name,
    });
  }
  return out;
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** Both widths and both themes: nothing scrolls sideways; axe clean in each theme. */
async function checkLayouts(page: Page, where: string) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [
      { width: 390, height: 844 },
      { width: 1366, height: 768 },
    ]) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page), `${where} ${theme} ${size.width}`).toBe(true);
    }
    expect(await seriousViolations(page), `${where} ${theme}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}

async function toStep3(page: Page, request: APIRequestContext) {
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, await freeNamed(request, 5)), 'a free opportunity').toBeTruthy();
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(30));
}

async function discard(page: Page) {
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await setSetting(request, SF_KEY, true);
});

test.afterAll(async ({ request }) => {
  await setSetting(request, SF_KEY, false);
});

test('the KAM searches by name, sees suggestions from the specs, and uses one item', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await toStep3(page, request);
  const finder = page.getByTestId('like-item-finder');
  await expect(finder).toBeVisible();
  await expect(finder.getByRole('heading', { name: 'Find a like item' })).toBeVisible();
  await expect(page.getByTestId('like-item-disclaimer')).toHaveText(
    'These are suggestions. You are still responsible for choosing the right item.',
  );

  // The specs the suggestions are drawn from.
  await page.locator('select#intake-resin').selectOption({ label: 'HDPE' });
  await page.locator('select#intake-neck-diameter').selectOption({ label: '28 mm' });
  await page.locator('select#intake-neck-finish-type').selectOption({ label: '400' });
  await page.locator('#intake-height-mm').fill('180');
  await page.locator('#intake-width-or-diameter-mm').fill('70');
  await page.locator('#intake-gram-weight-g').fill('28');

  const suggestions = page.getByTestId('like-item-suggestions');
  await expect(suggestions).toBeVisible();
  await expect(suggestions).toContainText('SYN-HDBO16-001');
  // A different resin or neck is never suggested.
  await expect(suggestions).not.toContainText('PET');
  await expect(suggestions).not.toContainText('SYN-HDBO16-002');

  // The typical search: two words, every word must match, differences labelled, never hidden.
  await page.getByTestId('like-item-search').fill('boston round');
  const results = page.getByTestId('like-item-search-results');
  await expect(results).toBeVisible();
  const rows = results.getByTestId('like-item-row');
  expect(await rows.count()).toBeGreaterThan(1);
  expect(await rows.count()).toBeLessThanOrEqual(10);
  // The labels, on queries only the synthetic products answer (the seeded pricing history is random and
  // can fill all ten rows of a name search, now that it lists one row per item).
  await page.getByTestId('like-item-search').fill('SYN-PEBO');
  await expect(results.getByText(/different resin \(PET\)/).first()).toBeVisible();
  await page.getByTestId('like-item-search').fill('SYN-HDBO');
  // The candidate's value first, then what the KAM entered.
  await expect(results.getByText(/neck \S+ vs 28-400/).first()).toBeVisible();
  // No AI wording, no score, no confidence.
  await expect(finder).not.toContainText(/\bAI\b|confidence|%/);
  await checkLayouts(page, 'finder with results');

  // A mold number finds its item.
  await page.getByTestId('like-item-search').fill('SYNM-4007');
  await expect(results.getByTestId('like-item-row')).toHaveCount(1);
  await results.getByRole('button', { name: 'Use this item: SYN-HDBO16-001' }).click();
  await expect(page.locator('#intake-like-item-ref')).toHaveValue('SYN-HDBO16-001');
  await expect(page.getByTestId('like-item-used')).toContainText('SYN-HDBO16-001');
  await discard(page);
});

test('Finance never sees the finder (it reads no item figures)', async ({ request }) => {
  const res = await request.get('/api/v1/like-item/search?q=boston', { headers: as('finance') });
  expect(res.status()).toBe(403);
});
