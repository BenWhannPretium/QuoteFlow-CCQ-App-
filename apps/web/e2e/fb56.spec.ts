import {
  buildOfferCostingWorkbook,
  offerCostingMap,
} from '@ccq/integrations/test/synthetic-workbooks';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok } from './customer-decision';
import { prepareModels } from './models';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, signOffCapacity, submitQuote } from './quotes';

// FB-56 (N1210-17, N1210-18; provisional, switched off): "have you sent the offer?" and "which notices
// email". The KAM generates an offer letter for an approved one-item quote; with the prompt switched on the
// quote is listed under "Offers to send" on My quotes, and "Yes, sent" records it and clears it from the
// block; the offer letter card says "Sent on <date>". On the preferences page the summary counts the
// notices that email, and "Turn all off" / "Turn all on" switch every one at once.
//
// `offer_sent_prompt_enabled` and the synthetic costing map are global app settings, so this spec runs in
// its own project after every other one and puts each back when it ends. Synthetic data only.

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
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: admin,
      data: { version: s.version, changeReason: 'FB-56 e2e', value },
    }),
  );
}

/** A one-item quote, engineered, costed (the synthetic offer workbook), priced and approved at G4. */
async function approvedQuote(request: APIRequestContext): Promise<string> {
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
  const workbook = await buildOfferCostingWorkbook([{ piece: 0.0825 }]);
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
    erfRefs: ['ERF26-561'],
    costingCompleted: true,
  });
  await put('capital-readiness', 'pricing', { capitalReadiness: 'pre_approved' });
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
  await post('offer-letter', 'kam', {
    attention: 'Alex Buyer',
    items: [],
    acknowledgedWarnings: ['wording_not_approved', 'no_attention', 'no_part_number'],
  });
  return qn;
}

let originalMaps: unknown;
test.beforeAll(async ({ request }) => {
  originalMaps = (await setting(request, 'model_summary_templates')).value;
  await patchSetting(request, 'model_summary_templates', [
    ...(originalMaps as { templateId: string }[]).filter(
      (t) => t.templateId !== 'synthetic_offer_costing',
    ),
    offerCostingMap(1),
  ]);
});
test.afterAll(async ({ request }) => {
  await patchSetting(request, 'offer_sent_prompt_enabled', false);
  await patchSetting(request, 'model_summary_templates', originalMaps);
});

test('a KAM records "Yes, sent" from Offers to send on My quotes', async ({ page, request }) => {
  test.setTimeout(240_000);
  const qn = await approvedQuote(request);

  // Off (the seed): no block on My quotes.
  await signInAs(page, 'kam');
  await page.goto('/');
  await expect(page.getByTestId('dash-returned')).toBeVisible();
  await expect(page.getByTestId('dash-offers-to-send')).toHaveCount(0);

  await patchSetting(request, 'offer_sent_prompt_enabled', true);
  await page.reload();
  const block = page.getByTestId('dash-offers-to-send');
  const row = block.getByTestId(`offer-to-send-${qn}`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('offer-sent-date')).toHaveValue(centralToday());

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      await expect(row).toBeVisible();
      expect(await sideways(page), `${theme} ${size.width}`).toBeLessThanOrEqual(1);
    }
    expect(await seriousViolations(page), theme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize(LAPTOP);

  await row.getByTestId('offer-sent-yes').click();
  await expect(block.getByTestId(`offer-to-send-${qn}`)).toHaveCount(0);

  // The offer letter card says when it went.
  await page.goto(`/quotes/${qn}?tab=overview#offer-letter`);
  const card = page.getByTestId('offer-letter-card');
  await expect(card).toContainText('Sent on');
  await expect(card.getByRole('button', { name: /Undo/ })).toBeVisible();
});

test('the preferences page turns every email off and on at once', async ({ page }) => {
  await signInAs(page, 'kam');
  await page.goto('/me/preferences');
  const summary = page.getByTestId('email-summary-text');
  await expect(summary).toContainText(/Email is on for \d+ of \d+ notices/);
  await page.getByTestId('email-all-off').click();
  await expect(summary).toContainText(/Email is on for 0 of \d+ notices/);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      expect(await sideways(page), `${theme} ${size.width}`).toBeLessThanOrEqual(1);
    }
    expect(await seriousViolations(page), theme).toEqual([]);
  }
  await page.getByTestId('email-all-on').click();
  await expect(summary).toContainText(/Email is on for (\d+) of \1 notices/);
});
