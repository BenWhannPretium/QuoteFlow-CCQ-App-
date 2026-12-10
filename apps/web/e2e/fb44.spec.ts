import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok, quoteInCustomerDecision } from './customer-decision';
import { uploadBom, uploadModel } from './models';
import { signInAs } from './personas';
import { freeOpportunities, signOffCapacity, submitQuote } from './quotes';

// FB-44 (Dec 4 feedback; provisional): find your work.
//
// - N1204-25: a task notice opens the section where the reader acts, with focus on its first control:
//   Finance's payback notice lands on the payback upload; the scheduler's "capacity assigned" on the
//   capacity evidence. From a list, Finance lands on the payback upload too (its only action there).
// - N1204-26: the KAM's Commit & Hand Off list, in the menu under the stage's configured name; each row
//   opens the quote's hand-off card.
// - N1204-27: the capacity sign-off sits below the evidence; "Approve capacity" is disabled, with the
//   reason beside it, until the quote has capacity evidence (`capacity_signoff_min_evidence_per_item`, 1).

const SIZES = [
  { width: 1366, height: 768 },
  { width: 390, height: 844 },
];
const THEMES = ['light', 'dark'] as const;

const me = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string; displayName: string };
    }
  ).user;

async function open(browser: Browser, persona: string, theme?: 'light' | 'dark'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signInAs(page, persona, theme);
  return page;
}

/** No sideways page scroll (UX-018). */
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** The `data-testid` of the focused element, or of its nearest ancestor that has one. */
const focusedTestId = (page: Page) =>
  page.evaluate(() =>
    document.activeElement?.closest('[data-testid]')?.getAttribute('data-testid'),
  );
/** Whether focus is inside the element with this id. */
const focusIsIn = (page: Page, id: string) =>
  page.evaluate(
    (anchor) => !!document.getElementById(anchor)?.contains(document.activeElement),
    id,
  );

/** Past G1 with the engineer and the production scheduler assigned, the solution saved. */
async function inEngineering(request: APIRequestContext, prelimCapitalUsd = 0) {
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  const engineer = await me(request, 'engineer');
  const scheduler = await me(request, 'production-scheduler');
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/assignment`, {
      headers: as('eng-lead'),
      data: { engineerId: engineer.id, schedulerId: scheduler.id },
    }),
  );
  await ok(
    request.put(`/api/v1/quotes/${qn}/eng-review`, {
      headers: as('eng-lead'),
      data: {
        processType: 'EBM',
        machineType: 'EBM',
        plantCode: 'AURORA',
        cavitation: 8,
        cycleTimeS: 14.5,
        costLines:
          prelimCapitalUsd > 0 ? [{ lineKey: 'unit_mold', amountUsd: prelimCapitalUsd }] : [],
      },
    }),
  );
  return qn;
}

/** In Quoting with capital, costed, and the pricing lead's payback request open for Finance. */
async function paybackRequested(request: APIRequestContext) {
  const qn = await inEngineering(request, 420_000);
  await signOffCapacity(request, qn);
  await uploadBom(request, qn);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      headers: as('eng-lead'),
      data: { outcomeKey: 'proceed' },
    }),
    201,
  );
  const pricer = await me(request, 'pricing');
  // Provision Finance before the request notifies the role: a role notice goes to the users who hold it
  // now, and the e2e database is config-seeded only, so on a fresh one nobody would be told.
  await me(request, 'finance');
  await ok(
    request.post(`/api/v1/quotes/${qn}/pricing-assignment`, {
      headers: as('pricing-lead'),
      data: { pricerId: pricer.id },
    }),
  );
  await uploadModel(request, qn, 'cost_model', 'pricing');
  await ok(
    request.put(`/api/v1/quotes/${qn}/pricing-record`, {
      headers: as('pricing'),
      data: { approvedBy: pricer.id, costingCompleted: true },
    }),
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/quoting/payback-request`, {
      headers: as('pricing-lead'),
      data: { note: 'Board pack (synthetic)' },
    }),
  );
  return qn;
}

/**
 * Opens the bell and follows the newest notice about `qn`. The notice is written in the transaction of
 * the API request that set the quote up, which has returned before the page loads, so the bell's first
 * load lists it. (Its recipient must exist by then: see `paybackRequested`.)
 */
async function openNotice(page: Page, qn: string) {
  const link = page
    .getByTestId('notification-list')
    .getByRole('link', { name: new RegExp(qn) })
    .first();
  await page.goto('/');
  await page.getByTestId('notification-bell').click();
  await link.click();
}

test('Finance opens the payback notice and lands with focus on the payback upload', async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await paybackRequested(request);

  const finance = await open(browser, 'finance');
  await openNotice(finance, qn);
  await expect(finance).toHaveURL(new RegExp(`/quotes/${qn}\\?tab=quoting#payback$`));
  await expect(finance.getByRole('tab', { selected: true })).toHaveText('Quoting');
  await expect(finance.getByTestId('upload-button-roi_model')).toBeFocused();
  await expect(finance.locator('#payback')).toBeInViewport();

  // From a list (the Pipeline, a search), the bare quote: the payback upload is Finance's only action.
  await finance.goto('about:blank');
  await finance.goto(`/quotes/${qn}`);
  await expect(finance.getByTestId('upload-button-roi_model')).toBeFocused();

  for (const theme of THEMES) {
    for (const size of SIZES) {
      const page = await open(browser, 'finance', theme);
      await page.setViewportSize(size);
      await page.goto(`/quotes/${qn}?tab=quoting#payback`);
      await expect(page.getByTestId('upload-button-roi_model')).toBeFocused();
      expect(await noSideScroll(page), `payback ${theme} ${size.width}`).toBe(true);
      expect(await seriousViolations(page), `axe ${theme} ${size.width}`).toEqual([]);
      await page.context().close();
    }
  }
});

test('a pricer opens a costed quote from the queue: the costing step’s title, not a re-upload', async ({
  browser,
  request,
}) => {
  const qn = await paybackRequested(request);
  const pricer = await open(browser, 'pricing');
  await pricer.goto('/queue/pricing');
  await pricer.getByLabel('Search the pricing queue').fill(qn);
  await pricer.getByRole('link', { name: qn }).first().click();
  await expect(pricer).toHaveURL(new RegExp(`/quotes/${qn}\\?tab=quoting#costing$`));
  // Costing is done: "Upload a new version" comes first in the step but is not the task.
  await expect(pricer.getByTestId('step-costing').locator('[data-anchor-heading]')).toBeFocused();
  await expect(pricer.getByTestId('upload-button-cost_model')).toBeVisible();
  await expect(pricer.getByTestId('upload-button-cost_model')).not.toBeFocused();
});

test('the scheduler opens "capacity assigned" on the evidence; approve waits for evidence, below it', async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await inEngineering(request);

  const sched = await open(browser, 'production-scheduler');
  await openNotice(sched, qn);
  await expect(sched).toHaveURL(new RegExp(`/quotes/${qn}\\?tab=capacity#capacity-evidence$`));
  await expect(sched.getByRole('tab', { selected: true })).toHaveText('Capacity');
  // The focus moves once the tab has rendered (an effect), so wait for it rather than read it once.
  await expect.poll(() => focusIsIn(sched, 'capacity-evidence')).toBe(true);
  await expect(sched.locator('#capacity-evidence')).toBeInViewport();

  // The sign-off sits below the evidence, and approving waits for a row, with the reason beside it.
  const cap = sched.getByTestId('capacity-tab');
  const form = cap.getByTestId('capacity-form');
  const signoff = cap.getByTestId('capacity-signoff');
  const evidenceBox = (await sched.locator('#capacity-evidence').boundingBox())!;
  const signoffBox = (await signoff.boundingBox())!;
  expect(signoffBox.y).toBeGreaterThan(evidenceBox.y + evidenceBox.height - 1);
  const approve = signoff.getByTestId('capacity-approve');
  await expect(approve).toBeDisabled();
  await expect(signoff.getByTestId('capacity-approve-blocked')).toHaveText(
    'Add capacity evidence before signing off.',
  );
  await expect(approve).toHaveAccessibleDescription('Add capacity evidence before signing off.');

  for (const theme of THEMES) {
    for (const size of SIZES) {
      const page = await open(browser, 'production-scheduler', theme);
      await page.setViewportSize(size);
      await page.goto(`/quotes/${qn}?tab=capacity#capacity-evidence`);
      await expect(page.getByTestId('capacity-approve-blocked')).toBeVisible();
      expect(await noSideScroll(page), `capacity ${theme} ${size.width}`).toBe(true);
      expect(await seriousViolations(page), `axe ${theme} ${size.width}`).toEqual([]);
      await page.context().close();
    }
  }

  // A row of evidence, then the sign-off below it.
  await form.getByRole('button', { name: 'Add capacity row' }).click();
  const row = form.getByTestId('capacity-row');
  await row.getByLabel('Line / asset').fill('Line 4');
  await row.getByLabel('Assumed effectiveness %').fill('70');
  await row.getByLabel('Utilization before %').fill('60');
  await form.getByRole('button', { name: 'Save capacity evidence' }).click();
  await expect(sched.getByText('Capacity evidence saved')).toBeVisible();
  await expect(signoff.getByTestId('capacity-approve-blocked')).toHaveCount(0);
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(signoff.getByTestId('capacity-signoff-status')).toContainText('Capacity approved');
  await sched.context().close();
});

test('a KAM opens Commit & Hand Off from the menu, then a quote’s hand-off', async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const engineer = await me(request, 'engineer');
  const pricing = await me(request, 'pricing');
  const qn = await quoteInCustomerDecision(request, engineer.id, pricing.id);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G5/decisions`, {
      headers: as('kam'),
      data: { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: centralToday() },
    }),
    201,
  );
  const config = (await (
    await request.get('/api/v1/config/public', { headers: as('kam') })
  ).json()) as { stages: { key: string; label: string }[] };
  const stageLabel = config.stages.find((s) => s.key === 'COMMIT_HANDOFF')!.label;

  const kam = await open(browser, 'kam');
  await kam.setViewportSize(SIZES[0]!);
  await kam.goto('/');
  const entry = kam.getByRole('navigation', { name: 'Primary' }).locator('[data-nav="handoffs"]');
  await expect(entry).toHaveAccessibleName(stageLabel);
  await entry.click();
  await expect(kam).toHaveURL(/\/handoffs$/);
  await expect(kam.getByRole('heading', { level: 1, name: stageLabel })).toBeVisible();
  const row = kam.getByTestId('handoff-row').filter({ hasText: qn });
  await expect(row).toContainText('NPI project engineer');
  await expect(row).toContainText('not yet');
  await expect(row.getByTestId('handoff-next-step')).not.toBeEmpty();
  await row.getByTestId('handoff-row-link').click();
  await expect(kam).toHaveURL(new RegExp(`/quotes/${qn}\\?tab=overview#handoff$`));
  await expect(kam.getByTestId('handoff-card')).toBeInViewport();
  await expect.poll(() => focusIsIn(kam, 'handoff')).toBe(true);
  expect(await focusedTestId(kam)).not.toBeNull();
  await kam.context().close();

  for (const theme of THEMES) {
    for (const size of SIZES) {
      const page = await open(browser, 'kam', theme);
      await page.setViewportSize(size);
      await page.goto('/handoffs');
      await expect(page.getByTestId('handoff-row').filter({ hasText: qn })).toBeVisible();
      expect(await noSideScroll(page), `handoffs ${theme} ${size.width}`).toBe(true);
      expect(await seriousViolations(page), `axe ${theme} ${size.width}`).toEqual([]);
      await page.context().close();
    }
  }
});
