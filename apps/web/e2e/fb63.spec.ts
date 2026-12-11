import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { as, checkLayouts, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { asKam, freeOpportunities, isoDaysFromNow, pickFirstFree } from './quotes';

// FB-63 (Dec 10 sessions, N1210-26; provisional): "Show field definitions" and the glossary. The switch
// is the KAM persona's own preference, which every other spec reads with it on, so this runs in its own
// project after the others and switches it back on when it ends. Definitions off: the intake help
// collapses to an "i"; one opens from the keyboard, Escape closes it and focus returns; its glossary link
// opens the term; the preference survives a reload. Checked at 1366 × 768 and 390 px, light and dark,
// axe. Synthetic data only (SF_MODE=fake).

test.describe.configure({ mode: 'serial' });

const setDefinitions = (request: APIRequestContext, on: boolean) =>
  ok(
    request.put('/api/v1/me/preferences', {
      headers: as('kam'),
      data: { ui: { showFieldDefinitions: on } },
    }),
  );

test.afterAll(async ({ request }) => {
  await setDefinitions(request, true);
});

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

test('definitions off: the help collapses to an "i", opens from the keyboard, links to the glossary, and stays off after a reload', async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(180_000);
  await setDefinitions(request, true);
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await toStep3(page, request);

  // On (the default): the additive help is under the field, as before.
  await expect(page.locator('#intake-additive-help')).toBeVisible();

  // Off, from the user menu: the help line goes; an "i" named for the field takes its place.
  await page.getByTestId('user-menu').click();
  const item = page.getByTestId('show-field-definitions-menu');
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await item.click();
  await expect(page.locator('#intake-additive-help')).toHaveCount(0);
  const info = page.getByRole('button', { name: 'About Additive', exact: true });
  await expect(info).toBeVisible();
  const box = await info.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);

  // Keyboard: open, read, Escape, focus back on the "i".
  await info.focus();
  await page.keyboard.press('Enter');
  const popover = page.getByTestId('field-help-popover');
  await expect(popover).toContainText('Anything added to the resin');
  await expect(popover.getByTestId('glossary-link')).toHaveAttribute(
    'href',
    '/help/glossary#additive',
  );
  await checkLayouts(page, 'intake with definitions off, one open');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(info).toBeFocused();

  // The glossary link opens the term in a new tab.
  await info.click();
  const [glossary] = await Promise.all([
    context.waitForEvent('page'),
    page.getByTestId('field-help-popover').getByTestId('glossary-link').click(),
  ]);
  await glossary.waitForLoadState();
  await expect(glossary).toHaveURL(/\/help\/glossary#additive$/);
  await expect(glossary.locator('#additive')).toContainText('Additive');
  await glossary.close();
  await page.keyboard.press('Escape');

  // A reload keeps it off (saved on the server, read with the session).
  await page.reload();
  await expect(page.getByTestId('intake-wizard')).toBeVisible();
  while ((await page.getByTestId('intake-wizard').getAttribute('data-step')) !== '3') {
    await page.getByRole('button', { name: /^Next/ }).click();
  }
  await expect(page.getByRole('button', { name: 'About Additive', exact: true })).toBeVisible();
  await expect(page.locator('#intake-additive-help')).toHaveCount(0);

  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
});

test('the glossary lists the seeded terms, filters, and opens at a term', async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/help/glossary#outcome_capture_rate');
  await expect(page.getByRole('heading', { level: 1, name: 'Glossary' })).toBeVisible();
  await expect(page.getByTestId('glossary-review-note')).toContainText(
    'Definitions are being reviewed',
  );
  await expect(page.getByTestId('glossary-term')).toHaveCount(14);
  await expect(page.locator('#outcome_capture_rate')).toContainText('close to 100%');
  await checkLayouts(page, 'glossary');
  await page.getByTestId('glossary-filter').fill('resin');
  await expect(page.locator('[data-term="mdpe"]')).toBeVisible();
  await expect(page.locator('[data-term="cer"]')).toHaveCount(0);
});
