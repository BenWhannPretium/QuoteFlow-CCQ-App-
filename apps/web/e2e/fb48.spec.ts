import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, me, ok } from './fb38-helpers';
import { signInAs } from './personas';
import {
  asKam,
  freeOpportunities,
  isoDaysFromNow,
  pickFirstFree,
  signOffCapacity,
  submitQuote,
} from './quotes';

// FB-48 (Dec 9 sessions, N1209-01 to N1209-04, provisional): "Colour is added to the resin" asks for the
// colour (In-house colour or Custom colour); an in-house colour needs the like item, a custom colour shows
// the colour match form link while `color_match_form_url` is set (seeded empty) and the line either way.
// Engineering and Pricing read the KAM's like item. Checked at 1366 × 768 and 390 px, light and dark, axe.
// Synthetic data only (SF_MODE=fake).

const KEY = 'color_match_form_url';
const WHY = 'FB-48 e2e';
const FORM = 'https://forms.example.test/colour-match';

async function setFormUrl(request: APIRequestContext, value: string) {
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === KEY)!;
  expect(row, `${KEY} is seeded`).toBeTruthy();
  if (row.value === value) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${KEY}`, {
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

/** A quote with an in-house colour and a like item, through G1 and G2 into Quoting. */
async function inQuotingWithLikeItem(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing-lead']) await me(request, p);
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
    {
      colorAdded: true,
      colorType: 'IN_HOUSE',
      likeItemRef: 'SYN-LIKE-4821',
    },
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  const engineer = await me(request, 'engineer');
  const put = (path: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as('eng-lead'), data }));
  await put('eng-review', {
    processType: 'EBM',
    machineType: 'EBM',
    plantCode: 'AURORA',
    cavitation: 8,
    cycleTimeS: 14.5,
    // FB-45: the budgetary capital estimate comes from the cost lines; none here writes $0.
    costLines: [],
  });
  await put('capacity-evidence', {
    rows: [
      {
        site: 'AURORA',
        assumedEffectivenessPct: 70,
        cycleTimeS: 14.5,
        utilizationBeforePct: 62,
        analysisDate: '2026-10-26',
        analystId: engineer.id,
      },
    ],
  });
  await signOffCapacity(request, qn);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      headers: as('eng-lead'),
      data: { outcomeKey: 'proceed' },
    }),
    201,
  );
  return qn;
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request }) => {
  await setFormUrl(request, '');
});

test('the KAM ticks "Colour is added", picks in-house and is stopped until the like item is given', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await toStep3(page, request);
  await expect(page.getByTestId('item-fields')).toBeVisible();

  // Clear by default: no colour asked; the like item is always there, optional.
  const added = page.locator('#intake-color-added');
  await expect(added).not.toBeChecked();
  await expect(page.locator('#intake-color-type')).toHaveCount(0);
  const like = page.locator('#intake-like-item-ref');
  await expect(like).toBeVisible();
  await expect(like).not.toHaveAttribute('aria-required', 'true');

  await added.check();
  const colour = page.locator('#intake-color-type');
  await expect(colour).toBeVisible();
  // Two choices only: Natural, Stock white and Stock black are retired.
  await expect(colour).toContainText('In-house colour');
  await expect(colour).toContainText('Custom colour');
  await expect(colour.locator('option', { hasText: /Natural|Stock/ })).toHaveCount(0);
  await colour.selectOption({ label: 'In-house colour' });
  await expect(like).toHaveAttribute('aria-required', 'true');
  await checkLayouts(page, 'in-house colour');

  // The like item is asked for at submit, as the other conditional answers are.
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '4');
  const blocking = page.getByTestId('blocking-list');
  await expect(blocking).toContainText(/like item/i);
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(page.getByTestId('submit-error')).toBeVisible();

  await page.getByRole('button', { name: /Back/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await like.fill('SYN-LIKE-0042');
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('blocking-list').getByText(/like item/i)).toHaveCount(0);
  await expect(page.getByText('SYN-LIKE-0042')).toBeVisible();
  await checkLayouts(page, 'review with the like item');

  // Unticking clears the colour, never the like item.
  await page.getByRole('button', { name: /Back/ }).click();
  await added.uncheck();
  await expect(page.locator('#intake-color-type')).toHaveCount(0);
  await expect(like).toHaveValue('SYN-LIKE-0042');
  await discard(page);
});

test('a custom colour shows the form link while it is set, and only the line while it is empty', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await setFormUrl(request, '');
  await toStep3(page, request);
  await page.locator('#intake-color-added').check();
  await page.locator('#intake-color-type').selectOption({ label: 'Custom colour' });
  await expect(page.locator('#intake-color-description')).toBeVisible();
  const form = page.getByTestId('color-match-form');
  await expect(form).toHaveText('Pricing uses it to cost the custom colour.');
  await expect(form.getByRole('link')).toHaveCount(0);
  await discard(page);

  await setFormUrl(request, FORM);
  await toStep3(page, request);
  await page.locator('#intake-color-added').check();
  await page.locator('#intake-color-type').selectOption({ label: 'Custom colour' });
  const link = page.getByTestId('color-match-form').getByRole('link', {
    name: 'Fill in the colour match form',
  });
  await expect(link).toHaveAttribute('href', FORM);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await checkLayouts(page, 'custom colour with the form link');
  await discard(page);
  await setFormUrl(request, '');
});

test("Engineering and Pricing read the KAM's like item, read-only", async ({ page, request }) => {
  test.setTimeout(240_000);
  const qn = await inQuotingWithLikeItem(request);

  await signInAs(page, 'eng-lead');
  await page.goto(`/quotes/${qn}?tab=engineering`);
  const facts = page.getByTestId('product-facts');
  await expect(facts).toContainText('Like item (from the KAM)');
  await expect(facts).toContainText('SYN-LIKE-4821');
  await expect(facts).toContainText('Colour added to the resin');
  await expect(facts.getByRole('textbox')).toHaveCount(0);
  // With FB-46 merged: the Solution card shows the KAM's like item directly above Engineering's note.
  const solution = page.locator('#engineering-solution');
  await expect(solution).toContainText('Like item (from the KAM)');
  await expect(solution).toContainText('SYN-LIKE-4821');
  // The grid's labels are drawn in capitals, so compare without case.
  const text = (await solution.innerText()).replace(/\s+/g, ' ').toLowerCase();
  const kam = text.indexOf('like item (from the kam)');
  expect(kam).toBeGreaterThan(-1);
  expect(kam).toBeLessThan(text.indexOf('like item reviewed'));
  await checkLayouts(page, 'Engineering');

  await signInAs(page, 'pricing');
  await page.goto(`/quotes/${qn}?tab=quoting`);
  await expect(page.getByRole('heading', { name: 'Engineering summary' })).toBeVisible();
  await expect(page.getByText('Like item (from the KAM)').first()).toBeVisible();
  await expect(page.getByText('SYN-LIKE-4821').first()).toBeVisible();
  await checkLayouts(page, 'Quoting');
});
