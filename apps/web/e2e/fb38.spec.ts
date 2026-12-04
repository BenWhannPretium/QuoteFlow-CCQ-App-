import { expect, test } from '@playwright/test';

import { checkLayouts, inEngineering, inQuoting, reworkAtReview, sendBack } from './fb38-helpers';
import { signInAs } from './personas';

// FB-38 (Dec 3 feedback, N1203-08, N1203-09): "Submit to CCQ" says what is missing instead of sitting
// grey, and the rework's scope question opens the review step. `field_flags_enabled` stays off here
// (seeded off): no flag button anywhere. The flags-on flow is fb38-flags.spec.ts (its own project).
// Checked at 1366 × 768 and 390 px, light and dark, axe. Synthetic data only (SF_MODE=fake).

test.describe.configure({ mode: 'serial' });

test('G3 send-back: the scope question is first, explained, and named when Submit is pressed without it', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const qn = await inQuoting(request);
  await sendBack(request, qn, 'G3', 'pricing-lead');

  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await reworkAtReview(page, qn);

  // The question is at the top of the review step, with the asterisk and why it is asked.
  const scope = page.getByTestId('scope-change');
  await expect(scope).toContainText('Did the scope change? (required)');
  await expect(scope.locator('legend [aria-hidden="true"]')).toHaveText('*');
  await expect(scope).toContainText('Pricing sent this back.');
  const review = page.getByTestId('review-step').or(page.getByTestId('blocking-list')).first();
  if (await review.isVisible()) {
    const [q, r] = [await scope.boundingBox(), await review.boundingBox()];
    expect(q!.y).toBeLessThan(r!.y);
  }
  const group = scope.getByRole('radiogroup');
  await expect(group).toHaveAttribute('aria-required', 'true');
  await expect(group).not.toHaveAttribute('aria-invalid', 'true');

  // Submit is not grey: pressing it shows the summary, focused, with the question in it.
  const submit = page.getByRole('button', { name: 'Submit to CCQ' });
  await expect(submit).toBeEnabled();
  await submit.click();
  const summary = page.getByTestId('submit-error');
  await expect(summary).toContainText('Answer “Did the scope change?”');
  await expect(page.locator('[role="alert"]:has([data-testid="submit-error"])')).toBeFocused();
  await expect(group).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('scope-missing')).toBeVisible();
  await checkLayouts(page, 'scope summary');

  // Fix lands on the question; answering it clears the mark; the submit goes.
  await summary.getByRole('button', { name: 'Fix' }).first().click();
  await expect(scope.getByRole('radio', { name: 'No, same scope' })).toBeFocused();
  await scope.getByRole('radio', { name: 'No, same scope' }).check();
  await expect(page.getByTestId('scope-missing')).toHaveCount(0);
  await submit.click();
  await expect(page.getByTestId('submitted')).toContainText('resubmitted');
});

test('G2 send-back: a missing required answer is listed, outlined and focused by Fix', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const qn = await inEngineering(request);
  await sendBack(request, qn, 'G2', 'eng-lead');

  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/intake/new?rework=${qn}`);
  const wizard = page.getByTestId('intake-wizard');
  // Blank a required answer on step 3.
  while ((await wizard.getAttribute('data-step')) !== '3') {
    const step = Number(await wizard.getAttribute('data-step'));
    await page.getByRole('button', { name: step < 3 ? /^Next/ : /Back/ }).click();
  }
  const needBy = page.locator('#intake-quote-needed-by');
  await needBy.fill('');
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(wizard).toHaveAttribute('data-step', '4');
  // No scope question after an Engineering send-back.
  await expect(page.getByTestId('scope-change')).toHaveCount(0);

  const submit = page.getByRole('button', { name: 'Submit to CCQ' });
  await expect(submit).toBeEnabled();
  await submit.click();
  const summary = page.getByTestId('submit-error');
  await expect(summary).toContainText('Quote needed by is required');
  await expect(page.locator('[role="alert"]:has([data-testid="submit-error"])')).toBeFocused();
  await checkLayouts(page, 'missing summary');

  await summary
    .getByRole('listitem')
    .filter({ hasText: 'Quote needed by' })
    .getByRole('button', { name: 'Fix' })
    .click();
  await expect(wizard).toHaveAttribute('data-step', '3');
  await expect(needBy).toBeFocused();
  await expect(needBy).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('missing-intake-quote-needed-by')).toBeVisible();
  await checkLayouts(page, 'missing field');

  // Answering it clears the mark.
  const inMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await needBy.fill(inMonth);
  await expect(page.getByTestId('missing-intake-quote-needed-by')).toHaveCount(0);
  await expect(needBy).not.toHaveAttribute('aria-invalid', 'true');
});

test('flags switched off: no flag button on the quote, and no flags asked for', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const qn = await inEngineering(request);
  await signInAs(page, 'eng-lead');
  await page.goto(`/quotes/${qn}?tab=overview`);
  await expect(page.getByTestId('glance-intake')).toBeVisible();
  await expect(page.getByTestId('glance-intake')).toContainText('Market');
  await expect(page.getByRole('button', { name: /for the KAM$/ })).toHaveCount(0);
  await expect(page.locator('[data-testid^="flag-"][data-testid$="market"]')).toHaveCount(0);
  // No request for flags is made while they are off.
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/field-flags')) asked.push(r.url());
  });
  await page.reload();
  await expect(page.getByTestId('glance-intake')).toBeVisible();
  expect(asked).toEqual([]);
});
