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

/**
 * A free opportunity whose Salesforce account no other open opportunity has. Listing its account as a
 * distributor then cannot reach another spec's intake or API submit running in parallel (the synthetic
 * accounts each have several opportunities). Null when there is none.
 */
async function freeWithOwnAccount(request: APIRequestContext) {
  const accountOf = new Map<string, string>();
  const free = new Map<string, string>();
  const sizes = ['2oz', '4oz', '8oz', '12oz', '16oz', '24oz', '32oz', '64oz', '128oz'];
  for (const q of ['Bottle', 'Jar', 'Closure', 'Preform', 'Tub', 'Pack', 'Container', ...sizes]) {
    const res = await request.get(
      `/api/v1/salesforce/opportunities?q=${q}&mine=false&openOnly=true&limit=50`,
      { headers: asKam },
    );
    expect(res.ok(), await res.text()).toBe(true);
    const body = (await res.json()) as {
      items: { id: string; name: string; accountId: string | null; activeQuote: unknown }[];
    };
    for (const o of body.items) {
      if (!o.accountId) continue;
      accountOf.set(o.id, o.accountId);
      if (!o.activeQuote) free.set(o.id, o.name);
    }
  }
  const opportunitiesOf = new Map<string, number>();
  for (const account of accountOf.values()) {
    opportunitiesOf.set(account, (opportunitiesOf.get(account) ?? 0) + 1);
  }
  for (const [id, name] of free) {
    const accountId = accountOf.get(id)!;
    if (opportunitiesOf.get(accountId) === 1) return { id, name, accountId };
  }
  return null;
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
  // Only an account no other open opportunity has is listed, and only while the server must see it
  // (specs run in parallel: another spec's account must not turn into a distributor under it).
  const candidate = await freeWithOwnAccount(request);
  test.skip(!candidate, 'no free opportunity with an account of its own');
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
  // The KAM ticks the box (no account is listed, so no other spec's customer can become a distributor).
  const [distributor, plain] = await freeWithAccounts(request, 2);
  const distributorQn = await submitQuote(request, [distributor!.id], {
    customerIsDistributor: true,
    endUserName: 'Synthetic Retail Brand',
  });
  const plainQn = await submitQuote(request, [plain!.id]);

  await signInAs(page, 'kam');
  await page.goto(`/quotes/${distributorQn}`);
  await expect(page.getByTestId('fact-customer-is-distributor')).toHaveText('Yes');
  await expect(page.getByTestId('fact-end-user')).toHaveText('Synthetic Retail Brand');
  await checkLayouts(page, 'distributor quote');

  await page.goto(`/quotes/${plainQn}`);
  await expect(page.getByRole('heading', { level: 1, name: plainQn })).toBeVisible();
  await expect(page.getByTestId('fact-customer-is-distributor')).toHaveCount(0);
});
