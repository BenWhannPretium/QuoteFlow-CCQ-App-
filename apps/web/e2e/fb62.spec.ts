import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, quoteInCustomerDecision } from './customer-decision';
import { signInAs } from './personas';
import { isoDaysFromNow } from './quotes';

// FB-62 (Dec 10 feedback, N1210-25): an expired quote is re-quoted with "nothing has
// changed": the new question, the new quote qualified at G1 as any re-quote (the G1 skip is its own
// switch, seeded off), then Engineering review with the "copied from" banner, and "Nothing has changed:
// confirm" leading the lead into the usual G2 decision. 1366 × 768 and 390 px,
// light and dark, axe clean. Synthetic data only (SF_MODE=fake). The validity is put in the past through
// the approval's send date, as in fb26.spec.ts.

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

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

const id = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string };
    }
  ).user.id;

test('an expired quote re-quoted with nothing changed is qualified, then Engineering re-confirms the copy', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'approver', 'pricing-lead']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const old = await quoteInCustomerDecision(
    request,
    await id(request, 'engineer'),
    await id(request, 'pricing'),
    { issuedDaysAgo: 40 },
  );

  await signInAs(page, 'kam');
  await page.goto(`/quotes/${old}`);
  await page
    .getByTestId('start-requote')
    .getByRole('button', { name: 'Start a linked re-quote' })
    .click();
  const dialog = page.getByRole('alertdialog');
  const question = dialog.getByTestId('requote-mode');
  await expect(question).toContainText('Has anything changed for the customer?');
  await dialog.getByTestId('requote-reason').selectOption({ label: 'Proposal validity lapsed' });
  await dialog.getByTestId('requote-note').fill('Same bottle, the customer said yes late.');
  // The answer is needed.
  await dialog.getByRole('button', { name: 'Start the re-quote' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Say whether anything has changed');
  await checkLayouts(page, 'start question');
  await dialog.getByTestId('requote-mode-unchanged').check();
  await dialog.getByRole('button', { name: 'Start the re-quote' }).click();

  await expect(page).toHaveURL(/\/intake\/new\?draft=/);
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(21));
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '4');
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(page.getByTestId('submitted')).toBeVisible();
  await page.getByRole('link', { name: 'Open the quote' }).click();
  const newNumber = (await page.locator('h1').first().textContent())?.match(/CCQ-\d{4}-\d{5}/)?.[0];
  expect(newNumber).toBeTruthy();
  expect(newNumber).not.toBe(old);
  // With requote_unchanged_skip_g1 off (the seed) it waits for G1 like any re-quote.
  const g1 = await request.post(`/api/v1/quotes/${newNumber!}/gates/G1/decisions`, {
    headers: as('sales-leader'),
    data: { outcomeKey: 'advance' },
  });
  expect(g1.status(), await g1.text()).toBe(201);

  // The engineering lead: the banner, what was copied, and the confirm control.
  await signInAs(page, 'eng-lead');
  await page.goto(`/quotes/${newNumber!}?tab=engineering`);
  const banner = page.getByTestId('requote-unchanged-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute('data-changed', 'false');
  await expect(banner.getByTestId('requote-unchanged-text')).toContainText(
    `Re-quote of ${old}, expired on`,
  );
  await expect(banner.getByTestId('requote-unchanged-text')).toContainText(
    'Confirm it is still right, then send it to Quoting.',
  );
  await checkLayouts(page, 'unchanged banner');

  await banner.getByTestId('requote-unchanged-confirm').click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Confirm and decide' }).click();
  await expect(confirm.getByRole('alert')).toContainText('Tick all three');
  for (const k of ['costLines', 'packOut', 'capacity']) {
    await confirm.getByTestId(`requote-check-${k}`).check();
  }
  await confirm.getByRole('button', { name: 'Confirm and decide' }).click();
  // The usual G2 decision opens; nothing is decided for the lead.
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(banner.getByTestId('requote-unchanged-confirmed')).toContainText(
    'Confirmed unchanged',
  );
  await expect(page.locator('h1').first()).toBeVisible();

  // The timeline calls out the expiry and the confirmation.
  await page.goto(`/quotes/${newNumber!}?tab=overview`);
  const timeline = page.getByTestId('quote-timeline');
  await expect(timeline.getByText('Re-quote confirmed unchanged')).toBeVisible();
  await timeline.getByRole('button', { name: 'Decisions' }).click();
  await expect(timeline.getByText(`re-quote after expiry (${old} expired`)).toBeVisible();
});
