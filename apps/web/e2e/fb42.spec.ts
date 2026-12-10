import { buildPaybackWorkbook } from '@ccq/integrations/test/synthetic-workbooks';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok, quoteInCustomerDecision } from './customer-decision';
import { uploadBom, uploadModel } from './models';
import { signInAs, visibleNavKeys } from './personas';
import { freeOpportunities, signOffCapacity, submitQuote } from './quotes';
import { toastMessage } from './toast';

// FB-42 (Dec 4 QuoteFlow Sync; provisional):
//
// - N1204-11: Finance uploads its payback model and sees no price figure, no price table and no costing
//   summary; the costing workbook file follows `finance_reads_costing_workbook` (seeded on).
// - N1204-13: the Pricing role reads "Pricer" on screen.
// - N1204-14: the product engineer (post-award) lands on Awarded quotes.
// - N1204-15: a CSR lead with a team in `csr_teams` is offered only that team (switched on here only).
//
// The settings are global, so this spec runs in its own Playwright project after the others
// (playwright.config.ts) and puts every one back when it ends.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** A full load (a same-address hash change would keep the persona or theme a test just set). */
async function open(page: Page, url: string) {
  await page.goto('about:blank');
  await page.goto(url);
}

async function setSetting(request: APIRequestContext, key: string, value: unknown) {
  const res = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const list = (await res.json()) as
    { items?: { key: string; version: number }[] } | { key: string; version: number }[];
  const rows = Array.isArray(list) ? list : (list.items ?? []);
  const row = rows.find((s) => s.key === key);
  expect(row, key).toBeDefined();
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row!.version, changeReason: 'FB-42 e2e', value },
    }),
  );
}

const me = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string; displayName: string; upn: string; email?: string | null };
    }
  ).user;

/** Engineered into Quoting with $420,000 of capital (so a payback model may be asked for). */
async function inQuoting(request: APIRequestContext, engineerId: string): Promise<string> {
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  const post = (path: string, persona: string, data: unknown) =>
    ok(request.post(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }), 201);
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }));
  await post('gates/G1/decisions', 'sales-leader', { outcomeKey: 'advance' });
  await put('eng-review', 'eng-lead', {
    processType: 'EBM',
    machineType: 'EBM',
    plantCode: 'AURORA',
    cavitation: 8,
    cycleTimeS: 14.5,
    costLines: [{ lineKey: 'unit_mold', amountUsd: 420000 }],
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
  await signOffCapacity(request, qn);
  await uploadBom(request, qn);
  await post('gates/G2/decisions', 'eng-lead', { outcomeKey: 'proceed' });
  return qn;
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request }) => {
  await setSetting(request, 'finance_reads_costing_workbook', true);
  await setSetting(request, 'csr_teams', []);
  await setSetting(request, 'handoff_csr_assignment_enabled', false);
});

test('the Pricing role reads "Pricer"; the product engineer lands on Awarded quotes', async ({
  page,
}) => {
  await signInAs(page, 'pricing');
  await open(page, '/');
  await expect(page.getByText('Command Center · Pricer')).toBeVisible();
  await page.getByTestId('user-menu').click();
  await expect(page.getByTestId('user-roles')).toHaveText(/Pricer/);
  await expect(page.getByTestId('user-roles')).not.toContainText('Pricing');
  await page.keyboard.press('Escape');

  await signInAs(page, 'product-engineer');
  await open(page, '/');
  await expect(page.getByTestId('landing')).toHaveAttribute('data-role', 'ProductEngineer');
  await expect(page.getByRole('heading', { level: 1, name: 'Awarded quotes' })).toBeVisible();
  await expect(page.getByText('Command Center · Product engineer (post-award)')).toBeVisible();
  expect(await visibleNavKeys(page)).toEqual(['home', 'pipeline']);
});

test('Finance uploads its payback model and sees no price figure, no price table and no costing summary', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'pricing-lead', 'finance']) {
    await me(request, p);
  }
  const engineer = await me(request, 'engineer');
  const pricer = await me(request, 'pricing');
  const qn = await inQuoting(request, engineer.id);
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
  await uploadModel(request, qn, 'price_table', 'pricing-lead');

  // The pricer sees every model and the costing summary panel.
  await signInAs(page, 'pricing');
  await open(page, `/quotes/${qn}?tab=quoting`);
  const pSteps = page.getByTestId('quoting-steps');
  await expect(pSteps.getByTestId('model-price_table')).toBeVisible();
  await expect(pSteps.getByTestId('summary-cost_model')).toBeVisible();

  // Finance uploads the payback model and reads its summary.
  await signInAs(page, 'finance');
  await open(page, `/quotes/${qn}?tab=quoting`);
  const steps = page.getByTestId('quoting-steps');
  await steps.getByTestId('upload-roi_model').setInputFiles({
    name: 'Payback.synthetic.xlsx',
    mimeType: XLSX,
    buffer: await buildPaybackWorkbook(),
  });
  await expect(steps.getByTestId('model-roi_model')).toContainText('v1 · current');
  await expect(steps.getByTestId('summary-roi_model')).toHaveAttribute('data-status', 'complete');
  // No costing summary, no price table, no price approval form; the costing workbook file is there.
  await expect(steps.getByTestId('model-cost_model')).toBeVisible();
  await expect(steps.getByTestId('summary-cost_model')).toHaveCount(0);
  await expect(steps.getByTestId('model-price_table')).toHaveCount(0);
  await expect(page.getByTestId('pricing-record-form')).toHaveCount(0);
  await expect(page.getByText('No updated price table')).toHaveCount(0);

  // The Attachments tab: no price table.
  await open(page, `/quotes/${qn}?tab=attachments`);
  const rows = page.getByTestId('attachment-row');
  await expect(rows.filter({ hasText: 'Payback.synthetic.xlsx' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'price_table.synthetic.xlsx' })).toHaveCount(0);
  await expect(rows.filter({ hasText: 'cost_model.synthetic.xlsx' })).toHaveCount(1);

  // The costing workbook switched off: the file is hidden as well.
  await setSetting(request, 'finance_reads_costing_workbook', false);
  try {
    for (const theme of ['light', 'dark'] as const) {
      await signInAs(page, 'finance', theme);
      for (const size of [LAPTOP, PHONE]) {
        await page.setViewportSize(size);
        await open(page, `/quotes/${qn}?tab=quoting`);
        const s = page.getByTestId('quoting-steps');
        await expect(s.getByTestId('costing-hidden')).toHaveText(
          'The costing model is on file. Your role does not open it.',
        );
        await expect(s.getByTestId('model-cost_model')).toHaveCount(0);
        const where = `finance ${theme} ${size.width}`;
        expect(await sideways(page), where).toBeLessThanOrEqual(0);
        expect(await seriousViolations(page), where).toEqual([]);
      }
    }
    await page.setViewportSize(LAPTOP);
    await open(page, `/quotes/${qn}?tab=attachments`);
    await expect(
      page.getByTestId('attachment-row').filter({ hasText: 'cost_model.synthetic.xlsx' }),
    ).toHaveCount(0);
    // The landing stops telling Finance to build from the costing model.
    await open(page, '/');
    await expect(
      page.getByText(
        'Quotes that need a payback model: read the request on the quote and upload the payback model.',
      ),
    ).toBeVisible();
  } finally {
    await setSetting(request, 'finance_reads_costing_workbook', true);
  }
});

test('a CSR lead with a team is offered only that team; with no team, every CSR', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const csr = await me(request, 'csr');
  const lead = await me(request, 'csr-lead');
  for (const p of ['kam', 'admin']) await me(request, p);
  const engineer = await me(request, 'engineer');
  const pricer = await me(request, 'pricing');
  await setSetting(request, 'handoff_csr_assignment_enabled', true);
  // The "no team" step needs the seed's empty list, whatever an earlier run of this test left.
  await setSetting(request, 'csr_teams', []);
  const qn = await quoteInCustomerDecision(request, engineer.id, pricer.id, {
    preferShared: true,
  });
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G5/decisions`, {
      headers: as('kam'),
      data: { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: centralToday() },
    }),
    201,
  );
  const url = `/quotes/${qn}?tab=overview#handoff`;
  const csrOption = (p: Page) =>
    p
      .getByTestId('handoff-card')
      .getByTestId('handoff-csr')
      .getByRole('option', { name: csr.displayName });

  // No team (the seed): the CSR is offered.
  await signInAs(page, 'csr-lead');
  await open(page, url);
  await expect(csrOption(page)).toHaveCount(1);

  // A team without the CSR (the lead's email in capitals): not offered.
  const leadEmail = (lead.email ?? lead.upn).toUpperCase();
  await setSetting(request, 'csr_teams', [{ leadEmail, memberEmails: ['nobody@example.com'] }]);
  await open(page, url);
  await expect(page.getByTestId('handoff-card').getByTestId('handoff-csr')).toBeVisible();
  await expect(csrOption(page)).toHaveCount(0);
  // An Admin is still offered every CSR.
  await signInAs(page, 'admin');
  await open(page, url);
  await expect(csrOption(page)).toHaveCount(1);

  // The CSR on the lead's team: offered and assigned.
  await setSetting(request, 'csr_teams', [
    { leadEmail, memberEmails: ['nobody@example.com', (csr.email ?? csr.upn).toUpperCase()] },
  ]);
  await signInAs(page, 'csr-lead');
  await open(page, url);
  const block = page.getByTestId('handoff-card').getByTestId('handoff-csr');
  await block.getByLabel('Assign a CSR').selectOption({ label: csr.displayName });
  await block.getByRole('button', { name: 'Assign' }).click();
  // The toast, not the words: the timeline's "CSR assigned: <name>" entry also matches them once the
  // timeline's refetch renders, a moment after the toast.
  await expect(block.getByTestId('handoff-csr-status')).toContainText(`CSR: ${csr.displayName}`);
  await expect(toastMessage(page, 'CSR assigned')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});
