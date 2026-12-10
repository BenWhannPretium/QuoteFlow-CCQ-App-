import { expect, test, type APIRequestContext } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, checkLayouts, me, ok } from './fb38-helpers';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, signOffCapacity, submitQuote } from './quotes';

// FB-50 (Dec 9 pricing walkthrough, N1209-07 to N1209-09): Pricing's "Engineering summary" on the Quoting
// tab, one column per item: plant, machine, cavitation, cycle time, Assumed effectiveness (OEE) %,
// Utilization after (%), resin, PCR, colour and the preform line (Not used, Used …, Not entered yet).
// Checked at 1366 × 768 and 390 px, light and dark, axe; and at 320 px, no sideways scroll. Synthetic data only (SF_MODE=fake).

const item = (key: string, label: string, over: Record<string, unknown> = {}) => ({
  key,
  label,
  productFamily: 'BOTTLE',
  components: ['CONTAINER'],
  resin: 'HDPE',
  neckDiameter: '28',
  neckFinishType: '410',
  pcrLevel: '0',
  heightMm: 180,
  widthOrDiameterMm: 65,
  depthMm: 65,
  gramWeightG: 24,
  packagingType: 'BULK',
  estAnnualVolume: 500_000,
  productNeededBy: isoDaysFromNow(120),
  containerSize: label.split(' bottle')[0],
  standardDescription: `${label}, HDPE`,
  drawingStatus: 'HAVE_DRAWING',
  ...over,
});

/** A two-item quote through G1 and G2 into Quoting: item 1 two-step with a preform, item 2 one step. */
async function twoItemsInQuoting(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing']) await me(request, p);
  const qn = await submitQuote(request, await freeOpportunities(request, 3), {
    items: [
      item('0193f2a0-0000-4000-8000-000000005001', '18 oz bottle'),
      item('0193f2a0-0000-4000-8000-000000005002', '28 oz bottle', { pcrLevel: '25' }),
    ],
  });
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  const quote = await request.get(`/api/v1/quotes/${qn}`, { headers: as('eng-lead') });
  const itemIds = (
    (await quote.json()) as { engineering: { items: { id: string }[] } }
  ).engineering.items.map((i) => i.id);
  expect(itemIds).toHaveLength(2);
  const put = (data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/eng-review`, { headers: as('eng-lead'), data }));
  const solution = {
    processType: 'EBM',
    machineType: 'EBM',
    plantCode: 'AURORA',
    // FB-45: the budgetary capital estimate comes from the cost lines; none here writes $0.
    costLines: [],
  };
  await put({
    ...solution,
    itemId: itemIds[0],
    cavitation: 8,
    cycleTimeS: 14.5,
    twoStep: true,
    preformPlantCode: 'BETHLEHEM',
    blowPlantCode: 'AURORA',
    preformNumber: 'PF-0042',
  });
  await put({ ...solution, itemId: itemIds[1], cavitation: 6, cycleTimeS: 12 });
  const engineer = await me(request, 'engineer');
  await ok(
    request.put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      headers: as('eng-lead'),
      data: {
        itemId: itemIds[0],
        rows: [
          {
            site: 'AURORA',
            assumedEffectivenessPct: 70,
            cycleTimeS: 14.5,
            utilizationBeforePct: 62,
            analysisDate: '2026-12-09',
            analystId: engineer.id,
          },
        ],
      },
    }),
  );
  await signOffCapacity(request, qn);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      headers: as('eng-lead'),
      data: { outcomeKey: 'proceed' },
    }),
    201,
  );
  return qn;
}

test('Pricing reads every item side by side, with the preform line and the OEE named apart', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await twoItemsInQuoting(request);

  await signInAs(page, 'pricing');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/quotes/${qn}?tab=quoting`);
  const card = page.getByTestId('quoting-engineering-summary');
  await expect(card.getByRole('heading', { name: 'Engineering summary' })).toBeVisible();
  const table = card.getByTestId('engineering-summary-table');
  await expect(table.getByRole('columnheader', { name: 'Item 1 (18 oz bottle)' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Item 2 (28 oz bottle)' })).toBeVisible();

  const preform = table.getByTestId('summary-row-preform');
  await expect(preform).toContainText('Used: preform plant');
  await expect(preform).toContainText('preform PF-0042');
  await expect(preform).toContainText('Not used');
  await expect(table.getByTestId('summary-row-cavitation')).toContainText('8');
  await expect(table.getByTestId('summary-row-pcr')).toContainText('25%');
  await expect(
    table.getByRole('rowheader', { name: 'Assumed effectiveness (OEE) %' }),
  ).toBeVisible();
  await expect(table.getByTestId('summary-row-oee')).toContainText('70%');
  await expect(card.getByTestId('utilization-hint')).toHaveText(
    'Utilization after is how full the line is once this item runs. It is not the OEE.',
  );
  // The existing card keeps its content under its new title.
  await expect(page.getByRole('heading', { name: 'Engineering decision' })).toBeVisible();
  await expect(page.getByTestId('quoting-capacity')).toContainText('Assumed effectiveness (OEE) %');
  await checkLayouts(page, 'Quoting engineering summary');

  // Narrow: one block per item, no table, nothing scrolls sideways (checked by checkLayouts).
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table).toBeHidden();
  const stacked = card.getByTestId('engineering-summary-stacked');
  await expect(stacked.getByRole('heading', { name: 'Item 2 (28 oz bottle)' })).toBeVisible();
  await expect(stacked).toContainText('Not used');
  // The stacked layout is checked by axe too (checkLayouts runs axe at the wide size).
  expect(await seriousViolations(page)).toEqual([]);

  // 320 px (ground rules): the stacked card still shows and nothing scrolls sideways.
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(stacked).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'no sideways scroll at 320 px',
  ).toBe(true);
});

test('Finance does not see the card', async ({ page, request }) => {
  test.setTimeout(240_000);
  const qn = await twoItemsInQuoting(request);
  await signInAs(page, 'finance');
  await page.goto(`/quotes/${qn}?tab=quoting`);
  await expect(page.getByRole('heading', { level: 1, name: qn })).toBeVisible();
  await expect(page.getByTestId('quoting-engineering-summary')).toHaveCount(0);
});
