import { expect, test, type APIRequestContext } from '@playwright/test';

import { quoteInFinalReview } from './customer-decision';
import { as, checkLayouts, me, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { createDraftOn, freeOpportunities, submitQuote } from './quotes';

// FB-58 (Dec 10 sessions, N1210-21; provisional, seeded off): answers that raise a flag. A global app
// setting, so this runs in its own project after the others and switches it off again when it ends.
// A delivered price raises the seeded flag on the Quoting tab; with the switch off there is none. With it
// on, the KAM chooses Delivered in the wizard and the same flag shows on the quote, at Final Review and on
// the offer-letter card.
// Checked at 1366 × 768 and 390 px, light and dark, axe. Synthetic data only.

test.describe.configure({ mode: 'serial' });

async function setFlags(request: APIRequestContext, on: boolean) {
  const key = 'flagged_answers_enabled';
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === key)!;
  expect(row, `${key} is seeded`).toBeTruthy();
  if (row.value === on) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: 'FB-58 e2e', value: on },
    }),
  );
}

test.afterAll(async ({ request }) => {
  await setFlags(request, false);
});

/** A delivered-price quote, qualified, waiting in Engineering. */
async function deliveredQuote(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead']) await me(request, p);
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
    { priceBasis: 'DELIVERED' },
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  return qn;
}

test('a delivered price raises the flag only while the switch is on', async ({ page, request }) => {
  test.setTimeout(150_000);
  const qn = await deliveredQuote(request);
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });

  // Seeded off: no flag anywhere on the quote.
  await page.goto(`/quotes/${qn}?tab=quoting`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('flagged-answer')).toHaveCount(0);

  await setFlags(request, true);
  await page.reload();
  const banner = page.getByTestId('flagged-answers-quoting');
  await expect(banner).toContainText(
    'Delivered pricing requested: check the freight before quoting',
  );
  await expect(banner).toContainText('Delivered or FOB: Delivered');
  await expect(banner.getByTestId('flagged-answer')).toHaveAttribute(
    'data-flag',
    'delivered_pricing',
  );
  await banner.scrollIntoViewIfNeeded();
  await checkLayouts(page, 'quoting tab with a flag');
});

test('Delivered chosen at intake: the flag on the quote, at Final Review and on the offer letter', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  await setFlags(request, true);
  const id = async (persona: string) => (await me(request, persona)).id;
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'pricing-lead', 'approver']) {
    await me(request, p);
  }
  const engineerId = await id('engineer');
  const pricingId = await id('pricing');

  // ── The KAM opens a complete draft with no price basis and chooses Delivered ──
  const [opportunity] = await freeOpportunities(request, 1, { preferShared: true });
  const draftId = await createDraftOn(request, opportunity!);
  await signInAs(page, 'kam');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/intake/new?draft=${draftId}`);
  const wizard = page.getByTestId('intake-wizard');
  while ((await wizard.getAttribute('data-step')) !== '3') {
    await page.getByRole('button', { name: /^Next/ }).click();
  }
  await page.locator('#intake-price-basis').selectOption({ label: 'Delivered' });
  while ((await wizard.getAttribute('data-step')) !== '4') {
    await page.getByRole('button', { name: /^Next/ }).click();
  }
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(page.getByTestId('quote-number')).toHaveText(/^CCQ-\d{4}-\d{5}$/);
  const qn = (await page.getByTestId('quote-number').textContent())!.trim();

  const flag = 'Delivered pricing requested: check the freight before quoting';
  const expectFlag = async (testId: string) => {
    const banner = page.getByTestId(testId);
    await expect(banner).toContainText(flag);
    await expect(banner).toContainText('Delivered or FOB: Delivered');
  };

  // ── On the quote (the Quoting tab, where the seed shows it) ──
  await quoteInFinalReview(request, engineerId, pricingId, { quoteNumber: qn });
  await page.goto(`/quotes/${qn}?tab=quoting`);
  await expectFlag('flagged-answers-quoting');

  // ── At Final Review ──
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  await expectFlag('flagged-answers-final_review');
  await checkLayouts(page, 'final review with a flag');

  // ── On the offer-letter card, once Final Review releases it ──
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }));
  await put('terms', 'kam', {
    termsPaymentTermsCode: 'NET_30',
    termsToolingCommitment: false,
    checked: true,
  });
  await put('terms/capital', 'approver', {
    toolingFundingModel: 'COMPANY_FUNDED',
    termsMoldOwnership: 'PRETIUM',
    termsAmortized: false,
    termsMinSupply: 'None',
    termsAgreementInPlace: false,
    finalized: true,
  });
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G4/decisions`, {
      headers: as('approver'),
      data: { outcomeKey: 'approve' },
    }),
    201,
  );
  await signInAs(page, 'kam');
  await page.goto(`/quotes/${qn}?tab=overview#offer-letter`);
  const card = page.getByTestId('offer-letter-card');
  await expect(card).toBeVisible();
  await expectFlag('flagged-answers-offer_letter');
  await expect(card.getByTestId('flagged-answers-offer_letter')).toHaveCount(1);
});
