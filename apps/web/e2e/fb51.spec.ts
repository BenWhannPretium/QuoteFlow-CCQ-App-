import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { signInAs } from './personas';
import { asKam, freeOpportunities, isoDaysFromNow, pickFirstFree, submitQuote } from './quotes';

// FB-51 (Dec 9 sessions, N1209-06, provisional): "Blend of resins" on the Resin list asks for one row per
// resin, a whole percent and a resin from the list (not the blend, not Other), at least two, at most
// `intake_resin_blend_max_rows` (seeded 4), totalling 100. The running total says what is missing; the
// submit is stopped until it is 100. The quote shows the blend as "50% HDPE, 50% LDPE". Checked at
// 1366 × 768 and 390 px, light and dark, axe. Synthetic data only (SF_MODE=fake).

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

const toStep = async (page: Page, step: string, name: RegExp) => {
  await page.getByRole('button', { name }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', step);
};

test('the KAM picks a blend, fills two rows, is stopped at 80%, then fixes it', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await toStep3(page, request);
  await expect(page.getByTestId('item-fields')).toBeVisible();
  await expect(page.getByTestId('resin-blend')).toHaveCount(0);

  await page.locator('#intake-resin').selectOption({ label: 'Blend of resins' });
  const blend = page.getByTestId('resin-blend');
  await expect(blend).toBeVisible();
  await expect(blend).toContainText('PCR is chosen separately below');
  const rows = blend.getByTestId('resin-blend-row');
  await expect(rows).toHaveCount(2);
  // A row offers only the listed resins: not the blend itself, not Other.
  const firstResin = page.locator('#intake-resin-blend-resin-0');
  await expect(firstResin.locator('option', { hasText: 'Blend of resins' })).toHaveCount(0);
  await expect(firstResin.locator('option', { hasText: /^Other$/ })).toHaveCount(0);
  // FB-46's MDPE is a blend in itself (blendPart false): on the Resin list, never in a blend row.
  await expect(page.locator('#intake-resin').locator('option', { hasText: 'MDPE' })).toHaveCount(1);
  await expect(firstResin.locator('option', { hasText: 'MDPE' })).toHaveCount(0);

  await page.locator('#intake-resin-blend-pct-0').fill('50');
  await firstResin.selectOption({ label: 'HDPE' });
  await page.locator('#intake-resin-blend-pct-1').fill('30');
  await page.locator('#intake-resin-blend-resin-1').selectOption({ label: 'LDPE' });
  // A resin one row holds is not offered again in another.
  await expect(
    page.locator('#intake-resin-blend-resin-1').locator('option', { hasText: /^HDPE$/ }),
  ).toHaveCount(0);
  await expect(page.getByTestId('resin-blend-total')).toHaveText(
    'Total: 80% · The blend adds up to 80%. Add 20%.',
  );
  await checkLayouts(page, 'blend rows at 80%');

  // Stopped at submit while it is 80%.
  await toStep(page, '4', /^Next/);
  await expect(page.getByTestId('blocking-list')).toContainText(
    'The blend adds up to 80%. Add 20%.',
  );
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(page.getByTestId('submit-error')).toBeVisible();

  // Fixed: the blend no longer blocks, and the review reads it as words.
  await toStep(page, '3', /Back/);
  await page.locator('#intake-resin-blend-pct-1').fill('50');
  await expect(page.getByTestId('resin-blend-total')).toHaveText('Total: 100%');
  await toStep(page, '4', /^Next/);
  await expect(page.getByTestId('blocking-list').getByText(/blend/i)).toHaveCount(0);
  await expect(page.getByText('50% HDPE, 50% LDPE')).toBeVisible();
  await checkLayouts(page, 'review with the blend');

  // Another resin hides and clears the rows.
  await toStep(page, '3', /Back/);
  await page.locator('#intake-resin').selectOption({ label: 'PP' });
  await expect(page.getByTestId('resin-blend')).toHaveCount(0);
  await page.locator('#intake-resin').selectOption({ label: 'Blend of resins' });
  await expect(page.locator('#intake-resin-blend-pct-0')).toHaveValue('');
  await discard(page);
});

test('the quote shows the blend as words', async ({ page, request }) => {
  test.setTimeout(120_000);
  const qn = await submitQuote(request, await freeOpportunities(request, 3), {
    resin: 'BLEND',
    resinBlend: [
      { resin: 'HDPE', pct: 50 },
      { resin: 'LDPE', pct: 50 },
    ],
  });
  await signInAs(page, 'kam');
  await page.goto(`/quotes/${qn}`);
  await expect(page.getByRole('heading', { level: 1, name: qn })).toBeVisible();
  await expect(page.getByText('50% HDPE, 50% LDPE').first()).toBeVisible();
  // The only place the list label shows is the score explanation, which names the scoring key: a blend
  // scores the neutral default (no points are set for it).
  await expect(page.getByText('Blend of resins')).toHaveCount(1);
  await expect(
    page.getByText(/Blend of resins \(no points set for it: neutral default\)/),
  ).toHaveCount(1);
  await checkLayouts(page, 'quote with a blend');
});
