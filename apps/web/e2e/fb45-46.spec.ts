import { expect, test, type Page } from '@playwright/test';

import { as, checkLayouts, inEngineering, me, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { asKam, freeOpportunities, pickFirstFree, signOffCapacity } from './quotes';

// Bundle A of the Dec 8 walkthroughs (synthetic data only, SF_MODE=fake):
// - FB-45 (N1208-01): the Solution card asks for no capital figure; the cost estimate card shows the
//   budgetary capital estimate read-only, and "No capital or tooling needed" saves $0.
// - FB-46 (N1208-02, N1208-06): an engineer enters a color letdown and a like item; Pricing reads them on
//   the engineering summary. N1208-04, N1208-05: the intake's Resin list offers MDPE and Depth says to
//   enter the diameter for a round item.
// Each screen: 1366 × 768 and 390 px, light and dark, nothing scrolls sideways, axe clean.

test('FB-45: no typed capital; "No capital or tooling needed" saves $0, shown read-only', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const qn = await inEngineering(request);
  await signInAs(page, 'eng-lead');
  await page.goto(`/quotes/${qn}?tab=engineering`);
  const solution = page.getByTestId('solution-form');
  await expect(solution).toBeVisible();
  await expect(solution.getByText(/Budgetary capital/)).toHaveCount(0);

  const tooling = page.getByTestId('tooling-card');
  const line = tooling.getByTestId('budgetary-capital');
  await expect(line).toContainText('Budgetary capital estimate (from the cost lines)');
  await expect(line).toContainText('Not calculated yet');
  await tooling.getByTestId('no-capital-needed').click();
  await expect(line.getByTestId('budgetary-capital-value')).toHaveText(
    '$0.00: no capital or tooling needed',
  );
  await expect(tooling.getByTestId('no-capital-needed')).toHaveCount(0);
  await checkLayouts(page, 'engineering tab');
});

test('FB-46: an engineer enters a color letdown and a like item; Pricing sees them read-only', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await inEngineering(request);
  await signInAs(page, 'eng-lead');
  await page.goto(`/quotes/${qn}?tab=engineering`);
  const solution = page.getByTestId('solution-form');
  const letdown = solution.getByLabel('Color letdown ratio (%)');
  const like = solution.getByLabel('Like item reviewed');
  await expect(solution).toContainText(
    'Your best estimate. It is often confirmed after a color sample.',
  );
  await expect(solution).toContainText(
    'The existing item number or description you compared this to, or leave blank if there is none.',
  );
  await expect(like).toHaveAttribute('maxlength', '300');
  // FB-48 with FB-46: the KAM's like item sits read-only above the note (none given on this quote).
  await expect(solution.getByTestId('solution-kam-like-item')).toHaveText(
    'Like item (from the KAM): –',
  );

  // Out of range is refused in words; then a real value saves.
  await letdown.fill('101');
  await expect(solution).toContainText(/0 to 100/);
  await expect(solution.getByRole('button', { name: 'Save solution' })).toBeDisabled();
  await letdown.fill('4.5');
  await like.fill('Bottle 1234, 16 oz Boston round');
  await solution.getByRole('button', { name: 'Save solution' }).click();
  await expect(page.getByText('Solution saved').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('solution-form').getByLabel('Color letdown ratio (%)')).toHaveValue(
    '4.5',
  );
  await expect(page.getByTestId('solution-form').getByLabel('Like item reviewed')).toHaveValue(
    'Bottle 1234, 16 oz Boston round',
  );
  await checkLayouts(page, 'engineering tab with FB-46 fields');

  // The rest of the review through the API, then G2: no new required field.
  const engineer = await me(request, 'engineer');
  const put = (path: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as('eng-lead'), data }));
  await put('eng-review', {
    processType: 'EBM',
    machineType: 'EBM',
    plantCode: 'AURORA',
    cavitation: 8,
    cycleTimeS: 14.5,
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

  const pricerContext = await browser.newContext();
  const pricer = await pricerContext.newPage();
  await signInAs(pricer, 'pricing-lead');
  await pricer.goto(`/quotes/${qn}?tab=quoting`);
  const summary = pricer.getByTestId('quoting-engineering-summary');
  await expect(summary).toContainText('Color letdown ratio (%)');
  await expect(summary).toContainText('4.5 %');
  await expect(summary).toContainText('Like item reviewed');
  await expect(summary).toContainText('Bottle 1234, 16 oz Boston round');
  await expect(summary.getByRole('textbox')).toHaveCount(0);
  await checkLayouts(pricer, 'quoting tab');
  await pricerContext.close();
});

test('FB-46: the intake Resin list offers MDPE; Depth says to enter the diameter for a round item', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const free: { id: string; name: string }[] = [];
  for (const id of await freeOpportunities(request, 5)) {
    const res = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: asKam });
    expect(res.ok(), await res.text()).toBe(true);
    free.push({
      id,
      name: ((await res.json()) as { opportunity: { name: string } }).opportunity.name,
    });
  }
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, free), 'a free opportunity').toBeTruthy();
  await toProductStep(page);
  const resin = page.locator('#intake-resin');
  await expect(resin.locator('option', { hasText: 'MDPE (HDPE / LDPE blend)' })).toHaveCount(1);
  await resin.selectOption({ label: 'MDPE (HDPE / LDPE blend)' });
  await expect(resin).toHaveValue('MDPE');
  // No resin grade is asked for (as for HDPE).
  await expect(page.locator('#intake-resin-grade')).toHaveCount(0);
  await expect(page.locator('#intake-depth-mm-help')).toHaveText(
    'For a round item, enter the diameter.',
  );
  await checkLayouts(page, 'intake product step');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
});

/** From step 2 to the item's fields (step 3), filling the ship-to and the quote date when asked. */
async function toProductStep(page: Page) {
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await expect(page.getByTestId('item-fields')).toBeVisible();
}
