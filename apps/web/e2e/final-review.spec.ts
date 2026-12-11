import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';

import { seriousViolations } from './axe';
import { prepareModels, uploadBom } from './models';
import { signInAs } from './personas';
import { DEV_USER_HEADER, freeOpportunities, signOffCapacity, submitQuote } from './quotes';

// B-12: an Approver on a 390 px phone works the Final Review queue: opens a quote's one-page review,
// approves it (the proposal issue and validity dates are set, the quote moves to Customer Decision),
// then opens another and declines it (note + reason code; it closes as Declined). Neither decision
// awards or loses the quote. The quotes are created, qualified, engineered and priced through the API
// (those stages have their own specs); this spec is the Final Review screen. It runs in the `mobile`
// project (390 × 844, touch).

const as = (persona: string) => ({ [DEV_USER_HEADER]: persona });

async function ok(res: Promise<APIResponse>, status = 200) {
  const r = await res;
  expect(r.status(), await r.text()).toBe(status);
  return r;
}

/**
 * Qualified, engineered and priced: submitted by Pricing to Final Review (G3). Returns the quote number.
 * FB-17 (W13-22): "Advance – capital required" is switched off, so capital is said with the figure.
 * - `none`: $0 preliminary capital, capital readiness pre-approved.
 * - `needed`: $420,000 preliminary capital and the equipment BOM; the Advance flags the quote capital
 *   likely, so capital readiness must be confirmed (pre-approved) before G3.
 * - `pending`: $0 preliminary capital, capital readiness still pending with its justification.
 */
async function quoteInFinalReview(
  request: APIRequestContext,
  engineerId: string,
  pricingId: string,
  capital: 'none' | 'needed' | 'pending',
): Promise<string> {
  const quoteNumber = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  const post = (path: string, persona: string, data: unknown) =>
    ok(request.post(`/api/v1/quotes/${quoteNumber}/${path}`, { headers: as(persona), data }), 201);
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${quoteNumber}/${path}`, { headers: as(persona), data }));
  await post('gates/G1/decisions', 'sales-leader', { outcomeKey: 'advance' });
  await put('eng-review', 'eng-lead', {
    processType: 'EBM',
    machineType: 'EBM',
    plantCode: 'AURORA',
    cavitation: 8,
    cycleTimeS: 14.5,
    costLines: capital === 'needed' ? [{ lineKey: 'unit_mold', amountUsd: 420000 }] : [],
  });
  await put('capacity-evidence', 'eng-lead', {
    rows: [
      {
        site: 'AURORA',
        assumedEffectivenessPct: 70,
        cycleTimeS: 14.5,
        utilizationBeforePct: 62,
        analysisDate: '2026-10-26',
        analystId: engineerId,
      },
    ],
  });
  // B-26: the capacity owner signs off before G2.
  await signOffCapacity(request, quoteNumber);
  // FB-06 (F-058) / FB-17: capital needed needs the equipment BOM on file.
  if (capital === 'needed') await uploadBom(request, quoteNumber);
  await post('gates/G2/decisions', 'eng-lead', { outcomeKey: 'proceed' });
  // FB-07 (F-032): the costing model (and the ROI model when needed) before costing is attested.
  await prepareModels(request, quoteNumber);
  await put('pricing-record', 'pricing', {
    approvedBy: pricingId,
    pricingBasisNote: 'March CDI, FOB Chicago',
    approvedRangeNote: 'Hold the list price; floor per Gemma',
    erfRefs: ['ERF26-213'],
    costingCompleted: true,
  });
  await put('capital-readiness', 'pricing', {
    capitalReadiness: capital === 'pending' ? 'pending' : 'pre_approved',
    ...(capital === 'pending'
      ? { capitalPendingJustification: 'CER goes to the board Nov 10' }
      : {}),
  });
  // 2026-10-30: the pricing lead decides G3.
  await post('gates/G3/decisions', 'pricing-lead', { outcomeKey: 'submit' });
  // B-26: the KAM checks the terms before the offer can be released at G4.
  await put('terms', 'kam', {
    termsPaymentTermsCode: 'NET_30',
    termsToolingCommitment: false,
    checked: true,
  });
  // FB-08 (F-068, T-031): the approver confirms the capital terms before releasing the offer.
  await put('terms/capital', 'approver', {
    toolingFundingModel: 'COMPANY_FUNDED',
    termsMoldOwnership: 'PRETIUM',
    termsAmortized: false,
    termsMinSupply: 'None',
    termsAgreementInPlace: false,
    finalized: true,
  });
  return quoteNumber;
}

const quote = async (request: APIRequestContext, quoteNumber: string, persona = 'kam') =>
  (await (await request.get(`/api/v1/quotes/${quoteNumber}`, { headers: as(persona) })).json()) as {
    stageKey: string;
    status: string;
    outcome: string | null;
    proposalIssuedAt: string | null;
    validityUntil: string | null;
  };

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('an Approver approves one quote and declines another from a phone', async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  // Provision the personas the flow names or notifies (the e2e database is config-seeded only).
  for (const p of ['approver', 'kam', 'pricing', 'eng-lead', 'sales-leader']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const id = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  const engineerId = await id('engineer');
  const pricingId = await id('pricing');

  const approveMe = await quoteInFinalReview(request, engineerId, pricingId, 'none');
  const declineMe = await quoteInFinalReview(request, engineerId, pricingId, 'needed');
  const pendingMe = await quoteInFinalReview(request, engineerId, pricingId, 'pending');

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await signInAs(page, 'approver');

  // ── The queue: cards, not a table ──
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Primary' }).locator('[data-nav="approvals"]').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Final Review' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Final Review' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // An Approver has no "To qualify" or "Overrides" tab (those are the sales leader's).
  await expect(page.getByTestId('approvals-tab-to-qualify')).toHaveCount(0);
  await expect(page.getByTestId('approvals-tab-overrides')).toHaveCount(0);

  await page.getByLabel('Search Final Review').fill(declineMe);
  const risky = page.locator(`[data-testid="final-review-item"][data-quote="${declineMe}"]`);
  await expect(risky).toHaveCount(1);
  // FB-17 (W13-22): capital needed is read from the capital figure and shown beside the G2 outcome.
  await expect(risky.getByTestId('g2-outcome')).toHaveText('Advance · capital needed');
  await expect(risky.getByTestId('capital-readiness')).toHaveText(
    'Capital pre-approved (budgetary)',
  );
  await expect(risky.getByTestId('approval-status')).toContainText('Approved');
  await expect(risky.getByTestId('waiting')).toContainText('Waiting');
  // A quote whose capital is still pending says so on its card.
  await page.getByLabel('Search Final Review').fill(pendingMe);
  const pending = page.locator(`[data-testid="final-review-item"][data-quote="${pendingMe}"]`);
  await expect(pending).toHaveCount(1);
  await expect(pending.getByTestId('g2-outcome')).toHaveText('Advance');
  await expect(pending.getByTestId('capital-readiness')).toHaveText('Capital pending (budgetary)');
  expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  expect(await seriousViolations(page)).toEqual([]);

  await page.getByLabel('Search Final Review').fill(approveMe);
  const card = page.locator(`[data-testid="final-review-item"][data-quote="${approveMe}"]`);
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId('g2-outcome')).toHaveText('Advance');
  await expect(card.getByTestId('capital-readiness')).toHaveText(
    'Capital pre-approved (budgetary)',
  );

  // ── The review: one page, the decision bar stays in reach ──
  await card.getByRole('link', { name: `Review & decide ${approveMe}` }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${approveMe}/review`));
  const review = page.getByTestId('review-screen');
  await expect(review).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: approveMe })).toBeVisible();
  await expect(page.getByTestId('review-price-status')).toContainText('Price approved');
  await expect(page.getByTestId('review-engineering')).toContainText('EBM');
  await expect(page.getByTestId('review-capacity')).toContainText('70%');
  await expect(page.getByTestId('review-pricing')).toContainText('March CDI, FOB Chicago');
  await expect(page.getByTestId('review-pricing')).toContainText('Hold the list price');
  await expect(page.getByTestId('review-capital')).toContainText(
    'Capital pre-approved (budgetary)',
  );
  // FB-07 (F-031): the costing model is on the quote, and the steps show it at Final Review.
  await expect(page.getByTestId('review-attachments')).toContainText('cost_model.synthetic.xlsx');
  await expect(page.getByTestId('quoting-steps').getByTestId('model-cost_model')).toContainText(
    'v1 · current',
  );
  await expect(page.getByTestId('review-decisions')).toContainText('G3');
  await expect(page.getByTestId('full-timeline-link')).toBeVisible();
  expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  expect(await seriousViolations(page)).toEqual([]);

  // The sticky bar is on screen above the tab bar without scrolling, and so is it after scrolling down.
  const bar = page.getByTestId('decision-bar');
  await expect(bar).toBeInViewport({ ratio: 1 });
  // DR-approver-leadership-admin-02: every decision label fits its button (it wraps, never clipped).
  const clipped = await bar
    .getByRole('button')
    .evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
    );
  expect(clipped).toEqual([]);
  await page.mouse.wheel(0, 4000);
  await expect(bar).toBeInViewport({ ratio: 1 });
  // FB-25 (N17-25): one "Decide final review" (the dialog offers Advance, Send back to…, Hold, Stop),
  // with what blocks the release beside it.
  const decide = bar.getByRole('button', { name: 'Decide final review' });
  const box = (await decide.boundingBox())!;
  expect(box.height, 'Decide final review tap target height').toBeGreaterThanOrEqual(44);
  expect(box.width, 'Decide final review tap target width').toBeGreaterThanOrEqual(44);
  await expect(bar.getByRole('button', { name: 'Hold', exact: true })).toHaveCount(0);

  // ── Approve ──
  await decide.click();
  const dialog = page.getByRole('dialog');
  for (const name of [
    'Advance (release the offer)',
    'Hold',
    'Stop (withdraw)',
    // FB-17 (W13-23): one "Send back to…" choice (the dialog then asks where to).
    'Send back to…',
  ]) {
    await expect(dialog.getByRole('radio', { name, exact: true }), name).toBeVisible();
  }
  await dialog.getByRole('radio', { name: 'Advance (release the offer)', exact: true }).check();
  await expect(dialog.getByTestId('release-dates')).toContainText('does not award the quote');
  await expect(dialog.getByTestId('validity-preview')).toContainText(
    // DR-kam-sales-leader-13: the one date style ("Dec 11, 2026"), not ISO.
    /Valid until [A-Z][a-z]{2} \d{1,2}, \d{4}/,
  );
  expect(await seriousViolations(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Advance (release the offer) recorded')).toBeVisible();
  // FB-52 (N1210-04): the approver stays on the quote, reads what happens next, and can go back.
  await expect(page.getByTestId('after-decision')).toContainText(
    'The offer letter can now be generated.',
  );
  await page.getByTestId('back-to-queue').click();
  await expect(page).toHaveURL(/\/approvals\?tab=final-review/);

  // Customer Decision, with the proposal dates; not Awarded, not Lost, still open.
  const approved = await quote(request, approveMe);
  expect(approved).toMatchObject({
    stageKey: 'CUSTOMER_DECISION',
    status: 'active',
    outcome: null,
  });
  expect(approved.proposalIssuedAt).not.toBeNull();
  expect(approved.validityUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // The KAM is told to issue the proposal.
  const inbox = (await (
    await request.get('/api/v1/notifications', { headers: as('kam') })
  ).json()) as {
    items: { title: string; body: string }[];
  };
  expect(inbox.items.find((n) => n.title.includes(approveMe))?.body).toContain(
    'Approved; issue the proposal.',
  );
  // It left the queue.
  await page.getByLabel('Search Final Review').fill(approveMe);
  await expect(page.getByTestId('final-review-item')).toHaveCount(0);

  // ── Decline the other one: a note and a reason are required ──
  // FB-41 (N1204-04) changed this: `final_review_hidden_warnings` (seeded) hides "capital is pending" and
  // "capital is needed" on Final Review (it checked both were open warnings here). Pending capital still
  // shows on the Quoting tab (pricing.spec.ts).
  await page.goto(`/quotes/${pendingMe}/review`);
  await expect(page.getByTestId('review-screen')).toBeVisible();
  await expect(page.getByTestId('review-screen')).not.toContainText('Capital is pending');
  await page.goto(`/quotes/${declineMe}/review`);
  await expect(page.getByTestId('review-screen')).toBeVisible();
  await expect(page.getByTestId('review-screen')).not.toContainText('Capital is needed');
  // FB-25 (N17-25): the same button under the terms opens the same dialog, nothing chosen yet.
  await page
    .getByTestId('decide-below-terms')
    .getByRole('button', { name: 'Decide final review' })
    .click();
  const decline = page.getByRole('dialog');
  await expect(decline.getByRole('radio', { name: 'Stop (withdraw)' })).not.toBeChecked();
  await decline.getByRole('radio', { name: 'Stop (withdraw)' }).check();
  // Declining closes the quote: say so, and no release dates are offered.
  await expect(decline.getByText('Closes the quote')).toBeVisible();
  await expect(decline.getByTestId('release-dates')).toHaveCount(0);
  await decline.getByRole('button', { name: 'Record decision' }).click();
  await expect(decline.getByRole('alert')).toContainText('Choose a reason.');
  await expect(decline.getByRole('alert')).toContainText('Add a note.');
  await decline.getByLabel(/^Reason/).selectOption({ label: 'Capital not approved' });
  await decline
    .getByLabel(/^Note/)
    .fill('The CER is not approved and the volume does not carry it.');
  expect(await seriousViolations(page)).toEqual([]);
  await decline.getByRole('button', { name: 'Record decision' }).click();
  await expect(decline).toHaveCount(0);
  await expect(page.getByText('Stop (withdraw) recorded')).toBeVisible();

  const declined = await quote(request, declineMe);
  expect(declined).toMatchObject({ stageKey: 'DECLINED', status: 'closed', outcome: 'declined' });
  expect(declined.proposalIssuedAt).toBeNull();
  // The KAM is told, and a closed quote shows no decision bar.
  const kamInbox = (await (
    await request.get('/api/v1/notifications', { headers: as('kam') })
  ).json()) as {
    items: { title: string }[];
  };
  expect(kamInbox.items.some((n) => n.title === `${declineMe} was declined at Final Review`)).toBe(
    true,
  );
  await page.goto(`/quotes/${declineMe}/review`);
  await expect(page.getByTestId('not-in-final-review')).toBeVisible();
  await expect(page.getByTestId('decision-unavailable')).toContainText('No decision is waiting');
  await expect(page.getByRole('button', { name: 'Decide final review' })).toHaveCount(0);
});

test('a KAM cannot reach the approvals queue, and a reader of the review cannot decide', async ({
  browser,
  request,
}) => {
  await request.get('/api/v1/me', { headers: as('leadership') });
  const kam = await (await browser.newContext()).newPage();
  await signInAs(kam, 'kam');
  await kam.goto('/approvals');
  await expect(kam.getByTestId('forbidden')).toBeVisible();

  // Leadership reads the Final Review queue; it has no decision to take.
  const lead = await (await browser.newContext()).newPage();
  await signInAs(lead, 'leadership');
  await lead.goto('/approvals');
  await expect(lead.getByRole('heading', { level: 1, name: 'Final Review' })).toBeVisible();
  await expect(lead.getByTestId('final-review-counts')).not.toContainText('You can decide');
  expect(await seriousViolations(lead)).toEqual([]);
});

// DR-approver-leadership-admin-05 (decided 2026-11-11): a quote held at Final Review says so on the
// review screen, with its review date and what a decision does to the hold.
test('a quote on hold at Final Review shows the hold on the review screen', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  for (const p of ['approver', 'kam', 'pricing', 'eng-lead', 'sales-leader']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const id = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  const qn = await quoteInFinalReview(request, await id('engineer'), await id('pricing'), 'none');
  const reviewDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G4/decisions`, {
      headers: as('approver'),
      data: {
        outcomeKey: 'hold',
        reasonCode: 'awaiting_customer_info',
        note: 'Customer is confirming the volume',
        holdUntil: reviewDate,
        holdOwnerId: await id('approver'),
      },
    }),
    201,
  );
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  const banner = page.getByTestId('review-on-hold');
  await expect(banner).toContainText('On hold until');
  await expect(banner).toContainText('A Final Review decision ends the hold');
  expect(await seriousViolations(page)).toEqual([]);
});
