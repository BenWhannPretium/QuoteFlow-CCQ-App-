import { expect, test } from '@playwright/test';

import { seriousViolations } from './axe';
import { signInAs } from './personas';
import { freeOpportunities, submitQuote } from './quotes';

// B-08: a SalesLeader works the "To qualify" (G1) queue: qualifies one quote and stops another as not
// CCQ work (FB-17, W13-23: the former "Redirect" sits under Stop; it still closes as Redirected).
// The quotes are created through the API as the KAM (the intake UI has its own spec).

test('a SalesLeader qualifies one quote and stops another as not CCQ work from the G1 queue', async ({
  page,
  request,
}) => {
  const candidates = await freeOpportunities(request, 2, { preferShared: true });
  const toAdvance = await submitQuote(request, candidates);
  // FB-02 (F-067): only CCQ can be submitted; G1 still redirects one that turns out not to be.
  const toRedirect = await submitQuote(request, candidates);

  await signInAs(page, 'sales-leader');
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Primary' }).locator('[data-nav="qualify"]').click();
  await expect(page).toHaveURL(/\/approvals\?gate=G1/);
  await expect(page.getByRole('heading', { level: 1, name: 'To qualify' })).toBeVisible();

  // Both quotes are listed with an advisory score, a tier and the request class.
  const advanceCard = page.locator(`[data-testid="queue-item"][data-quote="${toAdvance}"]`);
  const redirectCard = page.locator(`[data-testid="queue-item"][data-quote="${toRedirect}"]`);
  await expect(advanceCard).toBeVisible();
  await expect(redirectCard.getByTestId('request-class')).toContainText('CCQ');
  await expect(advanceCard.getByRole('img', { name: /^Priority score \d+/ })).toBeVisible();

  // "Why this priority?" explains the score attribute by attribute.
  await advanceCard.getByRole('button', { name: `Why this priority? ${toAdvance}` }).click();
  const breakdown = page.getByTestId('score-breakdown');
  await expect(breakdown).toContainText('Capital exposure');
  await expect(breakdown).toContainText('unknown until Engineering Review');
  expect(await seriousViolations(page)).toEqual([]);
  await page.keyboard.press('Escape');

  // Qualify (Advance) the first one.
  const decide = advanceCard.getByRole('button', { name: `Decide ${toAdvance}` });
  await decide.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('completeness')).toContainText('Intake complete');
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose a decision.');
  expect(await seriousViolations(page)).toEqual([]);
  await dialog.getByRole('radio', { name: 'Advance' }).check();
  await dialog.getByLabel('Note (optional)').fill('Good fit for the Midwest plants');
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(`${toAdvance} is now in Engineering & Capacity`)).toBeVisible();
  await expect(advanceCard).toHaveCount(0);

  // Stop the second as not CCQ work: a reason and (FB-01, F-027) a note are required.
  await redirectCard.getByRole('button', { name: `Decide ${toRedirect}` }).click();
  // FB-17 (W13-23): four plain choices; "not CCQ work" is one of the two under Stop.
  const stop = dialog.getByRole('group', { name: 'Stop', exact: true });
  await expect(stop.getByRole('radio')).toHaveCount(2);
  await expect(dialog.getByRole('radio', { name: /Redirect/ })).toHaveCount(0);
  await stop.getByRole('radio', { name: 'Stop: not CCQ work (send elsewhere)' }).check();
  // DR-kam-sales-leader-16: the note helper fits the outcome.
  await expect(dialog.getByText('Say where the work goes instead, and why.')).toBeVisible();
  // FB-17 (W13-27): the decider owns this closure, so no closure-owner question is asked.
  await expect(dialog.getByLabel('Closure owner')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose a reason.');
  await expect(dialog.getByRole('alert')).toContainText('Add a note.');
  await dialog.getByLabel('Reason (required)').selectOption({ label: 'Stock item' });
  await dialog.getByLabel('Note (required)').fill('Catalog bottle 4471');
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(redirectCard).toHaveCount(0);

  // The quote pages show the outcomes and the decisions.
  await page.goto(`/quotes/${toRedirect}`);
  await expect(page.getByTestId('quote-detail')).toHaveAttribute('data-stage', 'REDIRECTED');
  await expect(page.getByTestId('decisions')).toContainText(
    'Qualify & prioritize · Stop: not CCQ work (send elsewhere)',
  );
  await page.goto(`/quotes/${toAdvance}`);
  await expect(page.getByTestId('quote-detail')).toHaveAttribute('data-stage', 'ENG_REVIEW');
  await expect(page.getByTestId('decisions')).toContainText('Good fit for the Midwest plants');
  expect(await seriousViolations(page)).toEqual([]);
});

test('Send back to… returns the quote to the KAM with what to fix', async ({ page, request }) => {
  const candidates = await freeOpportunities(request, 1, { preferShared: true });
  const quoteNumber = await submitQuote(request, candidates);

  await signInAs(page, 'sales-leader');
  await page.goto('/approvals?gate=G1');
  const card = page.locator(`[data-testid="queue-item"][data-quote="${quoteNumber}"]`);
  const decide = card.getByRole('button', { name: `Decide ${quoteNumber}` });
  const dialog = page.getByRole('dialog');
  // Escape closes the dialog and returns focus to the button that opened it.
  await decide.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(decide).toBeFocused();

  await decide.click();
  // FB-17 (W13-23): "Send back to…" is one choice. From G1 the quote can only go to the KAM, so that
  // is chosen already, and shown.
  await dialog.getByRole('radio', { name: 'Send back to…' }).check();
  await expect(dialog.getByLabel('Send to (required)').locator('option:checked')).toHaveText(
    'The KAM (fix the intake)',
  );
  await expect(dialog.getByText('Say what needs to change, and where.')).toBeVisible();
  await dialog.getByLabel('Reason (required)').selectOption({ label: 'Missing information' });
  await dialog.getByLabel('Note (required)').fill('Add the target neck finish');
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);

  // The KAM sees it under "Returned for rework" and on the quote, with the note.
  const kamPage = await page.context().browser()!.newPage();
  await signInAs(kamPage, 'kam');
  await kamPage.goto(`/quotes/${quoteNumber}`);
  await expect(kamPage.getByTestId('rework-banner')).toContainText('Add the target neck finish');
  await kamPage.getByRole('button', { name: 'Fix and resubmit' }).click();
  await expect(kamPage.getByTestId('rework-notice')).toContainText(`Rework of ${quoteNumber}`);
  await kamPage.close();
});
