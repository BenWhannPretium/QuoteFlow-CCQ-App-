import {
  buildErfCostingWorkbook,
  ERF_SYNTHETIC_FLOOR_ROW,
  ERF_SYNTHETIC_TARGET_ROW,
} from '@ccq/integrations/test/synthetic-workbooks';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok } from './customer-decision';
import { prepareModels } from './models';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, signOffCapacity, submitQuote } from './quotes';

// FB-54 Part A (N1210-05; provisional, switched off): Pricing's floor and target price, read from the
// costing workbook, beside the price the offer letter will print, on Final Review and the Quoting tab, with
// the advisory "below Pricing's floor" warning. The seeded costing map names no floor or target cell, so
// this spec adds the synthetic workbook's made-up rows to the map, as an Admin would once Pricing names the
// real cells, and switches `final_review_price_check_enabled` on.
//
// Both are global app settings, so this spec runs in its own project after every other one and puts each
// back when it ends. Synthetic data only.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

interface Setting {
  key: string;
  version: number;
  value: unknown;
}
const admin = as('admin');
async function setting(request: APIRequestContext, key: string): Promise<Setting> {
  const res = await ok(request.get('/api/v1/admin/config/settings', { headers: admin }));
  return ((await res.json()) as { items: Setting[] }).items.find((s) => s.key === key)!;
}
async function patchSetting(request: APIRequestContext, key: string, value: unknown) {
  const s = await setting(request, key);
  if (JSON.stringify(s.value) === JSON.stringify(value)) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: admin,
      data: { version: s.version, changeReason: 'FB-54 e2e', value },
    }),
  );
}

interface CostingMap {
  templateId: string;
  variants?: { fields: Record<string, unknown>[] };
}
/** The seeded costing map plus the synthetic floor and target rows. */
const withPriceRows = (maps: CostingMap[]) =>
  maps.map((m) =>
    m.templateId !== 'erf_costing_pre_makeover' || !m.variants
      ? m
      : {
          ...m,
          variants: {
            ...m.variants,
            fields: [
              ...m.variants.fields,
              {
                key: 'floor_price',
                label: 'Floor',
                unit: 'usd_per_1000',
                type: 'number',
                row: ERF_SYNTHETIC_FLOOR_ROW,
                headline: false,
                proposed: true,
              },
              {
                key: 'recommended_target_price',
                label: 'Target',
                unit: 'usd_per_1000',
                type: 'number',
                row: ERF_SYNTHETIC_TARGET_ROW,
                headline: false,
                proposed: true,
              },
            ],
          },
        },
  );

/** A one-item quote in Final Review, priced from a workbook whose price ($80) is below its floor ($85). */
async function quoteBelowFloor(request: APIRequestContext): Promise<string> {
  const id = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'pricing-lead', 'approver']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const engineerId = await id('engineer');
  const pricingId = await id('pricing');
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
    costLines: [],
  });
  await put('capacity-evidence', 'eng-lead', {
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
  await signOffCapacity(request, qn);
  await post('gates/G2/decisions', 'eng-lead', { outcomeKey: 'proceed' });
  await prepareModels(request, qn);
  // The costing workbook, a new version: one variant, priced below its floor.
  const workbook = await buildErfCostingWorkbook([
    { label: 'Synthetic 16 oz', pricePer1000: 80, floorPer1000: 85, targetPer1000: 95 },
  ]);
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
  await put('pricing-record', 'pricing', {
    approvedBy: pricingId,
    erfRefs: ['ERF26-541'],
    costingCompleted: true,
  });
  await put('capital-readiness', 'pricing', { capitalReadiness: 'pre_approved' });
  await post('gates/G3/decisions', 'pricing-lead', { outcomeKey: 'submit' });
  return qn;
}

let originalMaps: unknown;
test.beforeAll(async ({ request }) => {
  originalMaps = (await setting(request, 'model_summary_templates')).value;
  await patchSetting(
    request,
    'model_summary_templates',
    withPriceRows(originalMaps as CostingMap[]),
  );
});
test.afterAll(async ({ request }) => {
  await patchSetting(request, 'final_review_price_check_enabled', false);
  await patchSetting(request, 'model_summary_templates', originalMaps);
});

test('Final Review shows the floor, the target and the offer price, and warns below the floor', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await quoteBelowFloor(request);

  // Switched off (the seed): nothing new on the screen.
  await signInAs(page, 'approver');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}/review`);
  await expect(page.getByTestId('review-pricing')).toBeVisible();
  await expect(page.getByTestId('review-price-check')).toHaveCount(0);
  await expect(page.getByTestId('review-warnings')).not.toContainText("Pricing's floor");

  // Switched on.
  await patchSetting(request, 'final_review_price_check_enabled', true);
  await page.reload();
  const block = page.getByTestId('review-price-check');
  await expect(block).toBeVisible();
  await expect(block.getByTestId('review-price-check-floor-1')).toHaveText('$85.00 per 1,000');
  await expect(block.getByTestId('review-price-check-target-1')).toHaveText('$95.00 per 1,000');
  await expect(block.getByTestId('review-price-check-offer-1')).toContainText('$80.00 per 1,000');
  await expect(block.getByTestId('review-price-check-offer-1')).toContainText('Below the floor');
  await expect(block.getByTestId('review-price-check-warning')).toHaveText(
    "The price in the costing workbook is below Pricing's floor. Send it back to Pricing, or ask Pricing to update the workbook.",
  );
  await expect(page.getByTestId('review-warnings')).toContainText("below Pricing's floor");

  // Light and dark, laptop and phone: it fits and is accessible.
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      await block.scrollIntoViewIfNeeded();
      expect(await sideways(page), `${theme} ${size.width}`).toBeLessThanOrEqual(1);
      expect(await seriousViolations(page), `${theme} ${size.width}`).toEqual([]);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize(LAPTOP);

  // The Quoting tab shows the same block to Pricing.
  await signInAs(page, 'pricing');
  await page.goto(`/quotes/${qn}?tab=quoting`);
  const quoting = page.getByTestId('quoting-price-check');
  await expect(quoting).toBeVisible();
  await expect(quoting.getByTestId('quoting-price-check-floor-1')).toHaveText('$85.00 per 1,000');
});
