import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { asKam, freeOpportunities, isoDaysFromNow, pickFirstFree, submitQuote } from './quotes';

// FB-49 (Dec 9 sessions, N1209-05, Lawrence Monroe, agreed by Bailey Schmitt; provisional): "The customer
// is a distributor" on step 2. While it is ticked the end user is required at submit. An account on
// `intake_distributor_account_ids` (seeded empty) is ticked for the KAM and cannot be unticked. Checked
// at 1366 × 768 and 390 px, light and dark, axe. Synthetic data only (SF_MODE=fake).

const KEY = 'intake_distributor_account_ids';
const WHY = 'FB-49 e2e';

async function setList(request: APIRequestContext, ids: string[]) {
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === KEY)!;
  expect(row, `${KEY} is seeded`).toBeTruthy();
  if (JSON.stringify(row.value) === JSON.stringify(ids)) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${KEY}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: WHY, value: ids },
    }),
  );
}

/** Free opportunities with their names and Salesforce account ids. */
async function freeWithAccounts(request: APIRequestContext, n: number) {
  const out: { id: string; name: string; accountId: string }[] = [];
  for (const id of await freeOpportunities(request, n)) {
    const res = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: asKam });
    expect(res.ok(), await res.text()).toBe(true);
    const sf = (await res.json()) as {
      opportunity: { name: string; accountId: string };
      account: { id: string } | null;
    };
    out.push({
      id,
      name: sf.opportunity.name,
      accountId: sf.account?.id ?? sf.opportunity.accountId,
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

async function startIntake(page: Page, candidates: { id: string; name: string }[]) {
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, candidates), 'a free opportunity').toBeTruthy();
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
}

async function toStep(page: Page, step: '2' | '3' | '4', direction: 'Next' | 'Back' = 'Next') {
  await page.getByRole('button', { name: direction === 'Next' ? /^Next/ : /Back/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', step);
  if (step === '3' && direction === 'Next') {
    await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(30));
  }
}

async function discard(page: Page) {
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request }) => {
  await setList(request, []);
});

test('a listed distributor: the box is ticked and locked, and the end user is required', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  // Only this opportunity's account is listed, and only while the server must see it (specs run in
  // parallel: another spec's account must not turn into a distributor under it).
  const [candidate] = await freeWithAccounts(request, 1);
  await setList(request, [candidate!.accountId]);
  try {
    await listedUntilRefused(page, candidate!);
  } finally {
    await setList(request, []);
  }

  // Given an end user, the end user no longer blocks; the review says Distributor: Yes.
  const endUser = page.locator('#intake-end-user-name');
  await toStep(page, '3', 'Back');
  await toStep(page, '2', 'Back');
  await endUser.fill('Synthetic Retail Brand');
  await toStep(page, '3');
  await toStep(page, '4');
  await expect(page.getByTestId('blocking-list').getByText(/end user/i)).toHaveCount(0);
  await expect(page.getByText('Synthetic Retail Brand')).toBeVisible();
  await checkLayouts(page, 'listed distributor, review');
  await discard(page);
});

/** A listed account: ticked and locked, end user required; refused at submit with only spaces. */
async function listedUntilRefused(page: Page, candidate: { id: string; name: string }) {
  await startIntake(page, [candidate]);
  const box = page.getByLabel('The customer is a distributor');
  await expect(box).toBeChecked();
  await expect(box).toBeDisabled();
  await expect(page.getByTestId('distributor-listed')).toHaveText(
    'Pretium treats this customer as a distributor.',
  );
  const endUser = page.locator('#intake-end-user-name');
  await expect(endUser).toHaveAttribute('aria-required', 'true');
  await checkLayouts(page, 'listed distributor, step 2');

  // Spaces only count as no end user: the review names it and the submit is refused.
  await endUser.fill('   ');
  await toStep(page, '3');
  await toStep(page, '4');
  await expect(page.getByTestId('blocking-list')).toContainText(/end user/i);
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(page.getByTestId('submit-error')).toBeVisible();
}

test('an unlisted customer: the box is clear and free, and the end user stays optional', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await setList(request, []);
  await startIntake(page, await freeWithAccounts(request, 5));
  const box = page.getByLabel('The customer is a distributor');
  await expect(box).not.toBeChecked();
  await expect(box).toBeEnabled();
  await expect(page.getByTestId('distributor-listed')).toHaveCount(0);
  const endUser = page.locator('#intake-end-user-name');
  await expect(endUser).not.toHaveAttribute('aria-required', 'true');
  // Ticking it makes the end user required; unticking makes it optional again.
  await box.check();
  await expect(endUser).toHaveAttribute('aria-required', 'true');
  await box.uncheck();
  await expect(endUser).not.toHaveAttribute('aria-required', 'true');
  await discard(page);
});

test('the quote reads "Distributor: Yes" only for a distributor', async ({ page, request }) => {
  test.setTimeout(180_000);
  const [listed, unlisted] = await freeWithAccounts(request, 2);
  await setList(request, [listed!.accountId]);
  let distributorQn: string;
  try {
    distributorQn = await submitQuote(request, [listed!.id], {
      endUserName: 'Synthetic Retail Brand',
    });
  } finally {
    await setList(request, []);
  }
  const plainQn = await submitQuote(request, [unlisted!.id]);

  await signInAs(page, 'kam');
  await page.goto(`/quotes/${distributorQn}`);
  await expect(page.getByTestId('fact-customer-is-distributor')).toHaveText('Yes');
  await expect(page.getByTestId('fact-end-user')).toHaveText('Synthetic Retail Brand');
  await checkLayouts(page, 'distributor quote');

  await page.goto(`/quotes/${plainQn}`);
  await expect(page.getByRole('heading', { level: 1, name: plainQn })).toBeVisible();
  await expect(page.getByTestId('fact-customer-is-distributor')).toHaveCount(0);
});
