import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok, quoteInFinalReview } from './customer-decision';
import { LAPTOP, PHONE, sideways, userId } from './fb37-helpers';
import { signInAs } from './personas';

// FB-41 (N1204-04 to N1204-10; Dec 4 QuoteFlow Sync): Final Review's warnings, the "Terms checked" notice,
// the live Legal line, one Commercial-terms blocker line, the release legend, and read-only confirmed
// terms. Synthetic data only; the quotes are created through the API.

/**
 * In Final Review with payment terms Net 30. By default the tooling commitment is unanswered and nothing
 * is confirmed. Built through the API on an opportunity that may already have a quote (`preferShared`),
 * leaving the free ones to the specs that pick one in the intake UI.
 */
async function inFinalReview(
  request: APIRequestContext,
  opts: { commitment?: boolean; confirm?: boolean } = {},
): Promise<string> {
  const qn = await quoteInFinalReview(
    request,
    await userId(request, 'engineer'),
    await userId(request, 'pricing'),
    { preferShared: true },
  );
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }));
  await put('terms', 'kam', {
    termsPaymentTermsCode: 'NET_30',
    ...(opts.commitment === undefined ? {} : { termsToolingCommitment: opts.commitment }),
  });
  if (opts.confirm) {
    await put('terms/capital', 'approver', {
      toolingFundingModel: 'COMPANY_FUNDED',
      termsMoldOwnership: 'PRETIUM',
      termsAmortized: false,
      termsMinSupply: 'None',
      termsAgreementInPlace: false,
      finalized: true,
    });
  }
  return qn;
}
const unanswered = (request: APIRequestContext) => inFinalReview(request);
/** A Legal trigger (the customer commits to tooling), the capital terms confirmed, the terms unchecked. */
const legalTriggered = (request: APIRequestContext) =>
  inFinalReview(request, { commitment: true, confirm: true });

const legalLine = (page: Page) => page.getByTestId('commercial-panel').getByTestId('legal-line');
const NO_LEGAL =
  'No Legal review needed: no trigger applies (new customer, non-standard terms, tooling commitment).';

test('N1204-04: Final Review does not show the three hidden warnings', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  // The terms are not checked and the tooling commitment triggers Legal.
  const qn = await legalTriggered(request);
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  const warnings = page.getByTestId('review-warnings');
  await expect(warnings.locator('li[data-code="LEGAL_REVIEW_NOT_RECORDED"]')).toBeVisible();
  for (const code of ['TERMS_NOT_CHECKED', 'G2_CAPITAL_REQUIRED', 'CAPITAL_PENDING']) {
    await expect(warnings.locator(`li[data-code="${code}"]`)).toHaveCount(0);
  }
  // It still shows where it shows: "Not checked" on Terms and Legal.
  await expect(page.getByTestId('review-terms-legal')).toContainText('Not checked');
});

test('N1204-07, N1204-08: one Commercial-terms line opens the tab with the first unanswered field focused', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const qn = await unanswered(request);
  await signInAs(page, 'approver');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}/review`);
  const items = page.getByTestId('review-blockers').getByRole('listitem');
  // The tooling commitment, the funding model and the four capital terms: one line.
  await expect(items).toHaveText([
    /Answer the required questions on the Commercial terms tab \(6 left\)/,
  ]);
  // The sticky bar groups them the same way.
  await expect(page.getByTestId('decision-bar-blockers')).toContainText(
    'The offer cannot be released yet: Answer the required questions on the Commercial terms tab (6 left).',
  );
  await expect(page.getByTestId('release-required-key')).toContainText(
    'are needed before Final Review can release the offer.',
  );
  await items.getByRole('link', { name: 'Open the Commercial terms tab' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/quotes/${qn}\\?tab=commercial#terms-tooling-commitment$`),
  );
  const panel = page.getByTestId('commercial-panel');
  // The approver reads the commitment (Sales answers it): the tab lands on it, focused.
  await expect(panel.locator('#terms-tooling-commitment')).toBeFocused();
  await expect(panel.getByTestId('release-required-key')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  // Someone who answers it lands in the field itself; every field Final Review needs is marked.
  await signInAs(page, 'sales-leader');
  // A full load first: the persona is read when the page loads, and a hash change alone does not load it.
  await page.goto('/');
  await page.goto(`/quotes/${qn}?tab=commercial#terms-tooling-commitment`);
  const panel2 = page.getByTestId('commercial-panel');
  await expect(
    panel2.getByRole('combobox', { name: 'Customer tooling commitment (required)' }),
  ).toBeFocused();
  await expect(panel2.getByTestId('release-required-key')).toBeVisible();
  for (const name of ['Customer tooling commitment', 'Mold ownership']) {
    await expect(panel2.getByRole('combobox', { name: `${name} (required)` })).toBeVisible();
  }
});

test('N1204-06, N1204-09: the Legal line follows the form; the Legal fields show only when a trigger applies', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const qn = await unanswered(request);
  await signInAs(page, 'sales-leader');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}?tab=commercial`);
  const panel = page.getByTestId('commercial-panel');
  const terms = panel.getByTestId('terms');
  // Nothing applies: one line, no date or reviewer.
  await expect(legalLine(page)).toHaveText(NO_LEGAL);
  await expect(panel.getByTestId('legal-fields')).toHaveCount(0);
  await expect(panel.getByLabel('Legal reviewed on')).toHaveCount(0);

  // Yes, not saved yet: the reason at once, "(when you save)", and the fields.
  const commitment = terms.getByRole('combobox', { name: /Customer tooling commitment/ });
  await commitment.selectOption({ label: 'Yes' });
  await expect(legalLine(page)).toHaveText(
    'A Legal review applies: the customer has committed to fund tooling (when you save).',
  );
  await expect(panel.getByTestId('legal-fields')).toBeVisible();
  // A date typed, then back to "Not answered": nothing applies, but the fields stay open while they hold
  // the unsaved date, so it is neither hidden nor dropped from the save.
  const reviewedOn = panel.getByLabel(/Legal reviewed on/);
  await reviewedOn.fill('2026-12-01');
  await commitment.selectOption({ label: 'Not answered' });
  await expect(legalLine(page)).toHaveText(NO_LEGAL);
  await expect(reviewedOn).toHaveValue('2026-12-01');
  // Cleared again: nothing to keep, so the fields go.
  await reviewedOn.fill('');
  await expect(panel.getByTestId('legal-fields')).toHaveCount(0);

  // Saved: the tab and Final Review say the same.
  await commitment.selectOption({ label: 'Yes' });
  await terms.getByRole('button', { name: 'Save terms' }).click();
  await expect(terms.getByText('Saved')).toBeVisible();
  await expect(legalLine(page)).toHaveText(
    'A Legal review applies: the customer has committed to fund tooling.',
  );
  await page.goto(`/quotes/${qn}/review`);
  await expect(page.getByTestId('review-legal-line')).toHaveText(
    'A Legal review applies: the customer has committed to fund tooling.',
  );
  // C.1: the Overview's Terms glance agrees after saving.
  await page.goto(`/quotes/${qn}?tab=overview`);
  const glance = page.getByTestId('glance-terms');
  await expect(glance).toContainText('Customer tooling commitment');
  await expect(glance).toContainText('Triggered (Tooling commitment), not recorded');
});

test('N1204-05, N1204-10: confirmed terms are read-only on Final Review; a change on the tab says it cleared the check', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const qn = await legalTriggered(request);
  await ok(
    request.put(`/api/v1/quotes/${qn}/terms`, { headers: as('kam'), data: { checked: true } }),
  );
  await signInAs(page, 'approver');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}?tab=overview`);
  await expect(page.getByTestId('glance-terms')).toContainText('Terms checked');
  await page.goto(`/quotes/${qn}/review`);
  const section = page.getByTestId('review-terms-legal');
  const confirmed = section.getByTestId('review-capital-confirmed');
  await expect(confirmed).toContainText(/^Confirmed by .+ on /);
  await expect(section.getByTestId('capital-terms').getByRole('combobox')).toHaveCount(0);
  await expect(section.getByTestId('confirm-capital-terms')).toHaveCount(0);
  const change = confirmed.getByRole('link', { name: 'Change them on the Commercial terms tab' });
  await expect(change).toHaveAttribute(
    'href',
    `/quotes/${qn}?tab=commercial#capital-term-mold_ownership`,
  );
  await change.click();

  // The approver changes the funding model on the tab: the change clears "Terms checked", and says so.
  const eng = page.getByTestId('engineering-terms');
  await eng.getByLabel(/Tooling funding model/).selectOption('CUSTOMER_FUNDED');
  await eng.getByRole('button', { name: 'Save funding model' }).click();
  await expect(eng.getByText('Saved')).toBeVisible();
  await expect(page.getByTestId('terms-check-cleared')).toHaveText(
    'Your change cleared “Terms checked”. Sales or Pricing ticks it again once the terms are right.',
  );
  // C.1: Final Review and the Overview's Terms glance agree that it is no longer checked.
  await page.goto(`/quotes/${qn}/review`);
  await expect(page.getByTestId('review-terms-legal')).toContainText('Not checked');
  await page.goto(`/quotes/${qn}?tab=overview`);
  const glance = page.getByTestId('glance-terms');
  await expect(glance).toContainText('Customer tooling commitment');
  await expect(glance).not.toContainText('Terms checked');
});

test('FB-41 screens at 1366 × 768 and 390 px, light and dark: no sideways scroll, axe clean', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await unanswered(request);
  for (const theme of ['light', 'dark'] as const) {
    await signInAs(page, 'approver', theme);
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      await page.goto(`/quotes/${qn}/review`);
      await expect(page.getByTestId('review-blockers')).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page)).toEqual([]);
      await page.goto(`/quotes/${qn}?tab=commercial`);
      await expect(legalLine(page)).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page)).toEqual([]);
    }
  }
});
