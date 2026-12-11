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

/** Every configured intake help text (`intake_field_help`), as the form reads it. */
async function intakeHelpTexts(request: APIRequestContext) {
  const res = await request.get('/api/v1/config/public', { headers: as('kam') });
  expect(res.ok(), await res.text()).toBe(true);
  const { settings } = (await res.json()) as { settings: Record<string, unknown> };
  return Object.values((settings.intake_field_help ?? {}) as Record<string, string>).filter(
    (t) => typeof t === 'string' && t.trim().length > 0,
  );
}

/** The help texts visible on the page now (substring: a help line may end with its glossary link). */
async function visibleHelp(page: Page, texts: string[]) {
  const shown: string[] = [];
  for (const t of texts) {
    if ((await page.getByText(t).filter({ visible: true }).count()) > 0) shown.push(t);
  }
  return shown;
}

test('definitions off: no configured help text shows on the customer and product steps', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const texts = await intakeHelpTexts(request);
  expect(texts.length).toBeGreaterThan(10);
  await setDefinitions(request, false);
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, await freeNamed(request, 5)), 'a free opportunity').toBeTruthy();
  const wizard = page.getByTestId('intake-wizard');
  await expect(wizard).toHaveAttribute('data-step', '2');
  expect(await visibleHelp(page, texts), 'step 2, definitions off').toEqual([]);
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(wizard).toHaveAttribute('data-step', '3');
  // Reveal the help that only shows with an answer: a custom packaging, a mold change, dunnage.
  await page.locator('#intake-modify-existing-mold').check();
  expect(await visibleHelp(page, texts), 'step 3, definitions off').toEqual([]);
  // No dangling description: every id an aria-describedby names is on the page.
  const dangling = await page.evaluate(() =>
    [...document.querySelectorAll('[aria-describedby]')].flatMap((el) =>
      (el.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter((id) => id.endsWith('-help') && !document.getElementById(id)),
    ),
  );
  expect(dangling, 'help ids described but not rendered').toEqual([]);

  // The check sees help when it is there: on, the same step shows several lines.
  await setDefinitions(request, true);
  await page.reload();
  while ((await wizard.getAttribute('data-step')) !== '3') {
    await page.getByRole('button', { name: /^Next/ }).click();
  }
  expect((await visibleHelp(page, texts)).length).toBeGreaterThan(3);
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
