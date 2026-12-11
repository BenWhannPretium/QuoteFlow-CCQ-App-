import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { as, checkLayouts, me, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { asKam, freeOpportunities, isoDaysFromNow, pickFirstFree, submitQuote } from './quotes';

// FB-59 (Dec 10 sessions, N1210-20 and N1210-22; provisional): "Customer accepts several" at intake. The
// KAM picks it and lists the ways; Engineering sees the list and is asked to choose the pack method it
// will quote. Checked at 1366 × 768 and 390 px, light and dark, axe. Synthetic data only (SF_MODE=fake).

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

test('the KAM picks "Customer accepts several" and is asked for the ways', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  await toStep3(page, request);
  await page.locator('#intake-packaging-type').selectOption({ label: 'Customer accepts several' });
  await expect(page.getByLabel('Ways the customer will take it')).toBeVisible();
  await expect(page.getByTestId('packaging-flexible-hint')).toContainText(
    'Engineering will choose',
  );
  await expect(page.locator('#intake-packaging-notes')).toHaveAttribute(
    'placeholder',
    'Bagged or trayed, either is fine',
  );
  await page.locator('#intake-packaging-notes').fill('Bags or trays');
  await page.locator('#intake-packaging-notes').scrollIntoViewIfNeeded();
  await checkLayouts(page, 'intake packaging, customer accepts several');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
});

test('Engineering sees the KAM list and is asked to choose the pack method', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  for (const p of ['kam', 'sales-leader', 'eng-lead']) await me(request, p);
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
    { packagingType: 'FLEXIBLE', packagingNotes: 'Bags or trays' },
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  await signInAs(page, 'eng-lead');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/quotes/${qn}?tab=engineering`);
  const note = page.getByTestId('pack-out-flexible').first();
  await expect(note).toContainText('The KAM said the customer accepts several: Bags or trays');
  await expect(note).toContainText('Choose the one you will quote.');
  await note.scrollIntoViewIfNeeded();
  await checkLayouts(page, 'engineering pack-out, customer accepts several');
});
