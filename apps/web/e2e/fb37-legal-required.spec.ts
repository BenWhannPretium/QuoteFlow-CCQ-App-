import { expect, test, type APIRequestContext } from '@playwright/test';

import { as, centralToday, ok } from './customer-decision';
import { LAPTOP, legal, legalTriggered } from './fb37-helpers';
import { signInAs } from './personas';

// FB-37 (N1203-01, N1203-02): with `legal_review` in `g4_required_checks` (an Admin may add it; the test
// site's value is unknown), a Legal trigger blocks the release until the review date is recorded.
//
// `g4_required_checks` is a global app setting, so this spec runs in its own Playwright project after
// the others (playwright.config.ts) and puts the setting back when it ends.

const KEY = 'g4_required_checks';
let saved: unknown;

async function setting(request: APIRequestContext) {
  const res = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const list = (await res.json()) as { items: { key: string; version: number; value: unknown }[] };
  const row = list.items.find((s) => s.key === KEY);
  expect(row, KEY).toBeDefined();
  return row!;
}

async function setChecks(request: APIRequestContext, value: unknown) {
  const row = await setting(request);
  await ok(
    request.patch(`/api/v1/admin/config/settings/${KEY}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: 'FB-37 e2e', value },
    }),
  );
}

test.beforeAll(async ({ request }) => {
  saved = (await setting(request)).value;
  const checks = Array.isArray(saved) ? (saved as string[]) : [];
  await setChecks(request, [...new Set([...checks, 'legal_review'])]);
});

test.afterAll(async ({ request }) => {
  await setChecks(request, saved);
});

test('N1203-02: with the Legal review required and a trigger, its date and reviewer are marked', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const qn = await legalTriggered(request);
  await signInAs(page, 'sales-leader');
  await page.goto(`/quotes/${qn}?tab=commercial`);
  const panel = page.getByTestId('commercial-panel');
  await expect(panel.getByTestId('release-required-key')).toHaveCount(1);
  await expect(panel.getByLabel('Legal reviewed on (required)')).toBeVisible();
  await expect(panel.getByLabel('Reviewed by (Legal) (required)')).toBeVisible();
  // The blocker counts the date and goes to it. FB-41 (N1204-07) changed this: the Commercial-terms line
  // replaced "The date Legal reviewed it (a Legal trigger applies)" and "Add it on the Commercial terms
  // tab".
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  const blocker = page.locator('[data-blocker="commercial_terms_required"]');
  await expect(blocker).toContainText(
    'Answer the required questions on the Commercial terms tab (1 left)',
  );
  await expect(
    blocker.getByRole('link', { name: 'Open the Commercial terms tab' }),
  ).toHaveAttribute('href', `/quotes/${qn}?tab=commercial#terms-legal-review`);
});

test('N1203-01: the Legal review blocks; saved on Commercial terms, Final Review releases without a reload', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const qn = await legalTriggered(request);
  await signInAs(page, 'multi-role');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}/review`);
  const blocker = page.locator('[data-blocker="commercial_terms_required"]');
  await expect(blocker).toBeVisible();

  await blocker.getByRole('link').click();
  await expect(page.getByTestId('commercial-panel')).toBeVisible();
  const l = legal(page);
  // FB-41 (N1204-07): the tab opens with the first unanswered field focused.
  await expect(l.date).toBeFocused();
  await l.date.fill(centralToday());
  await l.reviewer.fill('Legal reviewer (synthetic)');
  await l.save.click();
  await expect(page.getByTestId('terms').getByText('Saved')).toBeVisible();
  await page.getByTestId('open-final-review').click();
  await expect(page.getByTestId('review-screen')).toBeVisible();

  await expect(blocker).toHaveCount(0);
  await expect(page.getByTestId('decision-bar-ready')).toBeVisible();
  await page
    .getByTestId('decision-bar')
    .getByRole('button', { name: 'Decide final review' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Advance (release the offer)', exact: true }).check();
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  // FB-52 (N1210-04): the approver stays on the quote and reads what happens next.
  await expect(page.getByTestId('after-decision')).toBeVisible();
  const quote = (await (
    await request.get(`/api/v1/quotes/${qn}`, { headers: as('approver') })
  ).json()) as { stageKey: string };
  expect(quote.stageKey).toBe('CUSTOMER_DECISION');
});
