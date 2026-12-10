import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok, quoteInCustomerDecision } from './customer-decision';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, pickFirstFree, asKam } from './quotes';

// FB-34 (Dec 1 feedback, N1201-01 to N1201-04): the end user and the distributor or filler on the intake
// (optional), the per-item "no channel conflict" box only while `intake_channel_conflict_check_enabled` is
// on (seeded off), "Competitor lost to" on a Lost closure, and the Note box on every customer outcome.
// Checked at 1366 × 768 and 390 px, light and dark, axe. Synthetic data only (SF_MODE=fake).

const KEY = 'intake_channel_conflict_check_enabled';
const WHY = 'FB-34 e2e';

async function setChannelCheck(request: APIRequestContext, on: boolean) {
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === KEY)!;
  expect(row, `${KEY} is seeded`).toBeTruthy();
  if (row.value === on) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${KEY}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: WHY, value: on },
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

async function startIntake(page: Page, request: APIRequestContext) {
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, await freeNamed(request, 5)), 'a free opportunity').toBeTruthy();
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
}

async function toStep(page: Page, step: '3' | '4') {
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', step);
  if (step === '3') await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(30));
}

async function discard(page: Page) {
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request }) => {
  await setChannelCheck(request, false);
});

test('the intake asks for the end user and the distributor or filler; the channel box is off', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await setChannelCheck(request, false);
  await startIntake(page, request);

  // Step 2, beside the customer: two optional fields with their help under them.
  const endUser = page.getByLabel('End user', { exact: true });
  const distributor = page.getByLabel('Distributor or filler', { exact: true });
  await expect(endUser).toBeVisible();
  await expect(endUser).toHaveValue('');
  // FB-49: the help says when it is required (a distributor customer).
  await expect(page.locator('#intake-end-user-name-help')).toContainText(
    'Required when the customer is a distributor',
  );
  await endUser.fill('Synthetic Retail Brand');
  await distributor.fill('Synthetic Fill Co');
  await checkLayouts(page, 'step 2');

  // Step 3: no channel box while the setting is off.
  await toStep(page, '3');
  await expect(page.getByTestId('item-fields')).toBeVisible();
  await expect(page.getByTestId('no-channel-conflict')).toHaveCount(0);

  // The review lists both under the customer, and no channel line.
  await toStep(page, '4');
  await expect(page.getByText('Synthetic Retail Brand')).toBeVisible();
  await expect(page.getByText('Synthetic Fill Co')).toBeVisible();
  await expect(page.getByText('No channel conflict confirmed')).toHaveCount(0);
  await checkLayouts(page, 'review');
  await discard(page);
});

test('with the setting on, each item shows one unticked, optional box', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await setChannelCheck(request, true);
  await startIntake(page, request);
  await toStep(page, '3');

  const box = page.getByTestId('no-channel-conflict');
  await expect(box).toHaveCount(1);
  await expect(box).not.toBeChecked();
  await expect(
    page.getByLabel(
      'No conflict with existing sales channels or distribution agreements for this product',
    ),
  ).toBeVisible();
  await checkLayouts(page, 'channel box');
  await box.check();

  await toStep(page, '4');
  const review = page.getByText('No channel conflict confirmed');
  await expect(review).toBeVisible();
  await discard(page);
  await setChannelCheck(request, false);
});

test('every customer outcome has a Note box; Lost shows "Competitor lost to" on the closure', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const id = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  const qn = await quoteInCustomerDecision(request, await id('engineer'), await id('pricing'));

  await signInAs(page, 'kam');
  await page.goto(`/quotes/${qn}`);
  await expect(page.getByRole('heading', { level: 1, name: qn })).toBeVisible();
  await page.getByRole('button', { name: 'Record customer decision' }).click();
  const dialog = page.getByRole('dialog');

  // N1201-03: the details box is there for every customer outcome.
  for (const outcome of [
    /^Awarded/,
    /^In negotiation/,
    /^Lost$/,
    /^No response \/ Expired/,
    /^Re-quote/,
  ]) {
    await dialog.getByRole('radio', { name: outcome }).check();
    await expect(dialog.getByLabel(/^Note \((optional|required)\)/), String(outcome)).toBeVisible();
  }

  // N1201-01: Lost names the competitor, in Salesforce's words.
  await dialog.getByRole('radio', { name: /^Lost$/ }).check();
  await dialog.getByLabel(/^Reason/).selectOption({ label: 'Price' });
  await expect(dialog.getByText('Competitor lost to (optional)')).toBeVisible();
  await dialog.getByLabel('Competitor lost to (optional)').fill('Synthetic Rival Plastics');
  await dialog.getByLabel(/^Note \(/).fill('Lost on unit price');
  await checkLayouts(page, 'Lost dialog');
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);

  const closure = page.getByTestId('closure-card');
  await expect(closure.getByText('Competitor lost to', { exact: true })).toBeVisible();
  await expect(closure.getByText('Synthetic Rival Plastics')).toBeVisible();
  // N1201-03: the note recorded with the outcome is on the closure too.
  await expect(closure.getByText('Lost on unit price')).toBeVisible();
  await checkLayouts(page, 'closure');
});
