import { buildErfCostingWorkbook } from '@ccq/integrations/test/synthetic-workbooks';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok } from './customer-decision';
import { uploadModel } from './models';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, signOffCapacity, submitQuote } from './quotes';

// FB-40 (N1204-01): the offer letter reads the costing workbook. A two-item quote; Pricing uploads a
// synthetic workbook shaped like the real costing workbook (fifteen made-up variant columns, read by the
// seeded costing map that FB-40 switches on), chooses a costing column for each item on the Quoting tab,
// and the KAM's offer letter at Customer Decision prices each item from its column. Synthetic data only.

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

const item = (n: number) => ({
  key: `0193f2a0-0000-4000-8000-${String(940 + n).padStart(12, '0')}`,
  label: `${8 * n} oz bottle`,
  productFamily: 'BOTTLE',
  components: ['CONTAINER'],
  resin: 'HDPE',
  neckDiameter: '38',
  neckFinishType: '400',
  pcrLevel: '0',
  colorType: 'NATURAL',
  heightMm: 180,
  widthOrDiameterMm: 65,
  depthMm: 65,
  gramWeightG: 24,
  packagingType: 'BULK',
  estAnnualVolume: 250_000 * n,
  productNeededBy: isoDaysFromNow(120),
  containerSize: `${8 * n} oz`,
  standardDescription: `${8 * n} oz Bottle, HDPE`,
  drawingStatus: 'HAVE_DRAWING',
});

const userId = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string };
    }
  ).user.id;

/** A two-item quote in Quoting with the synthetic costing workbook uploaded (and the ROI model if needed). */
async function twoItemQuoteInQuoting(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'pricing-lead', 'approver']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const engineerId = await userId(request, 'engineer');
  // Built through the API, never through the intake picker: take an opportunity that already has a
  // quote, leaving the free ones to the specs that pick one in the intake UI.
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 3, { preferShared: true }),
    {
      items: [item(1), item(2)],
    },
  );
  const post = (path: string, persona: string, data: unknown) =>
    ok(request.post(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }), 201);
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }));
  await post('gates/G1/decisions', 'sales-leader', { outcomeKey: 'advance' });
  const detail = (await (
    await request.get(`/api/v1/quotes/${qn}`, { headers: as('eng-lead') })
  ).json()) as { engineering: { items: { id: string }[] } };
  for (const { id: itemId } of detail.engineering.items) {
    await put('eng-review', 'eng-lead', {
      itemId,
      processType: 'EBM',
      machineType: 'EBM',
      plantCode: 'AURORA',
      cavitation: 8,
      cycleTimeS: 14.5,
      prelimCapitalUsd: 0,
    });
    await put('capacity-evidence', 'eng-lead', {
      itemId,
      rows: [
        {
          site: 'AURORA',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: isoDaysFromNow(0),
          analystId: engineerId,
        },
      ],
    });
  }
  await signOffCapacity(request, qn);
  await post('gates/G2/decisions', 'eng-lead', { outcomeKey: 'proceed' });

  const quote = (await (
    await request.get(`/api/v1/quotes/${qn}`, { headers: as('pricing') })
  ).json()) as { quoting: { steps: { roi: { required: boolean } } } };
  if (quote.quoting.steps.roi.required) {
    await request.get('/api/v1/me', { headers: as('finance') });
    await uploadModel(request, qn, 'roi_model', 'finance');
  }
  const workbook = await buildErfCostingWorkbook();
  const upload = await request.post(`/api/v1/quotes/${qn}/attachments`, {
    headers: as('pricing'),
    multipart: {
      kind: 'cost_model',
      size: String(workbook.length),
      file: {
        name: 'Costing.synthetic.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: workbook,
      },
    },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  // Assigned, with the price approval recorded: the pricer's submit line is ready.
  const pricerId = await userId(request, 'pricing');
  await ok(
    request.post(`/api/v1/quotes/${qn}/pricing-assignment`, {
      headers: as('pricing-lead'),
      data: { pricerId },
    }),
  );
  await put('pricing-record', 'pricing', {
    approvedBy: pricerId,
    erfRefs: ['ERF26-440'],
    costingCompleted: true,
  });
  await put('capital-readiness', 'pricing', { capitalReadiness: 'pre_approved' });
  return { qn, post, put };
}

test('Pricing chooses a costing column per item; the offer letter prices each item from it', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { qn, post, put } = await twoItemQuoteInQuoting(request);

  // The Quoting tab: the fifteen columns, a choice per item, the advisory warning until both are chosen.
  await signInAs(page, 'pricing');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/quotes/${qn}?tab=quoting`);
  const panel = page.getByTestId('costing-columns');
  await expect(panel.getByTestId('costing-variants').locator('tbody tr')).toHaveCount(15);
  await expect(panel.getByTestId('costing-columns-warning')).toHaveText(
    'The offer letter will need a costing column for Item 1 and Item 2.',
  );
  await expect(page.getByTestId('pricer-submit-top')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('pricer-submit-costing-warning')).toContainText(
    'The offer letter will need a costing column for Item 1 and Item 2.',
  );

  const one = page.getByRole('combobox', { name: /^Costing column for Item 1/ });
  const two = page.getByRole('combobox', { name: /^Costing column for Item 2/ });
  await one.selectOption('C');
  await expect(panel.getByTestId('costing-column-item-1')).toHaveAttribute('data-status', 'chosen');
  await expect(panel.getByTestId('costing-columns-warning')).toHaveText(
    'The offer letter will need a costing column for Item 2.',
  );
  await two.selectOption('D');
  await expect(panel.getByTestId('costing-column-item-2')).toHaveAttribute('data-status', 'chosen');
  await expect(panel.getByTestId('costing-columns-warning')).toHaveCount(0);
  await expect(page.getByTestId('pricer-submit-costing-warning')).toHaveCount(0);
  await expect(one).toHaveValue('C');
  await expect(two).toHaveValue('D');

  // Light and dark, desktop and phone: the panel fits and is accessible.
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await panel.scrollIntoViewIfNeeded();
      expect(await noSideScroll(page), `${theme} ${size.width}`).toBe(true);
      expect(await seriousViolations(page), `${theme} ${size.width}`).toEqual([]);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1366, height: 768 });

  // Through G3 and Final Review to Customer Decision.
  await post('gates/G3/decisions', 'pricing-lead', { outcomeKey: 'submit' });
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
  await post('gates/G4/decisions', 'approver', { outcomeKey: 'approve' });

  // The KAM's offer letter: Item 1 from column C, Item 2 from column D (per 1,000).
  const kam = await page.context().newPage();
  await signInAs(kam, 'kam');
  await kam.setViewportSize({ width: 1366, height: 768 });
  await kam.goto(`/quotes/${qn}?tab=overview#offer-letter`);
  const card = kam.getByTestId('offer-letter-card');
  await expect(card).toHaveAttribute('data-state', 'ready');
  const preview = card.getByTestId('offer-letter-preview');
  await expect(preview.getByTestId('offer-item-1')).toContainText('$85.00');
  await expect(preview.getByTestId('offer-item-2')).toContainText('$90.00');
  await expect(card.getByText(/costing column for Item/)).toHaveCount(0);
  for (const theme of ['light', 'dark'] as const) {
    await kam.emulateMedia({ colorScheme: theme });
    for (const size of [
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await kam.setViewportSize(size);
      expect(await noSideScroll(kam), `KAM ${theme} ${size.width}`).toBe(true);
    }
    expect(await seriousViolations(kam), `KAM ${theme}`).toEqual([]);
  }
  await kam.close();
});
