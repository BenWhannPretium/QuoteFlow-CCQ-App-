import { readFile } from 'node:fs/promises';

import {
  buildOfferCostingWorkbook,
  offerCostingMap,
} from '@ccq/integrations/test/synthetic-workbooks';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok } from './customer-decision';
import { prepareModels } from './models';
import { signInAs } from './personas';
import {
  freeOpportunities,
  isoDaysFromNow,
  pickFirstFree,
  signOffCapacity,
  submitQuote,
} from './quotes';
import { LEGAL_REVIEW_STAGE, readSetting, writeSetting } from './settings';

// Bundle D (Dec 10 Final Review walkthrough; provisional), on one quote, with `legal_review_stage` at its
// seed (COMMIT_HANDOFF):
// - FB-52 (N1210-02): a Legal review that applies does not hold Final Review; it is recorded on the
//   hand-off card at Commit & Hand Off.
// - FB-53 (N1210-06): Pricing's tooling markup shows on the Quoting tab's record.
// - FB-55 (N1210-10 to N1210-14): the customer contact from intake prefills Attention, the tooling
//   payment sentence follows the terms (customer funded, 50/50), the up-front box shows half the Molds
//   total, and the second letter starts from the first one's Part #.
// - FB-52 (N1210-03, N1210-04) and FB-53 on a second, amortized quote: Pricing types the markup on the
//   Quoting tab, Final Review shows it with its source, the "Steps to a decision" checklist names the next
//   step, waits for Leadership's finance review, the approver decides and stays on the quote, and the
//   locked Commercial terms say why.
// FB-54 is not built in this bundle (cut). Checked at 1366 × 768 and 390 px, light and dark, axe.
// Synthetic data only (SF_MODE=fake): the costing workbook is built in the test and read through a
// synthetic costing map that is removed afterwards.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function checkLayouts(page: Page, where: string) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [PHONE, LAPTOP]) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page), `${where} ${theme} ${size.width}`).toBe(true);
    }
    expect(await seriousViolations(page), `${where} ${theme}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}

const ITEM = {
  key: '0193f2a0-0000-4000-8000-000000000955',
  label: '16 oz bottle',
  productFamily: 'BOTTLE',
  components: ['CONTAINER'],
  resin: 'HDPE',
  neckDiameter: '38',
  neckFinishType: '400',
  pcrLevel: '0',
  heightMm: 180,
  widthOrDiameterMm: 65,
  depthMm: 65,
  gramWeightG: 24,
  packagingType: 'BULK',
  estAnnualVolume: 500_000,
  productNeededBy: isoDaysFromNow(120),
  containerSize: '16 oz',
  standardDescription: '16 oz Bottle, HDPE',
  drawingStatus: 'HAVE_DRAWING',
};

/**
 * One item, engineered, costed (the synthetic offer workbook, molds $30,000), priced with a 12 % tooling
 * markup, customer-funded tooling paid 50/50, a tooling commitment (so a Legal review applies), and
 * approved at G4 without a Legal review.
 */
async function approvedQuote(request: APIRequestContext): Promise<string> {
  const me = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'pricing-lead', 'approver']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const engineerId = await me('engineer');
  const pricingId = await me('pricing');
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 3, { preferShared: true }),
    {
      items: [ITEM],
      customerContactName: 'Alex Buyer, Procurement',
    },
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
  await put('terms/engineering', 'eng-lead', { toolingFundingModel: 'CUSTOMER_FUNDED' });
  await post('gates/G2/decisions', 'eng-lead', { outcomeKey: 'proceed' });

  await prepareModels(request, qn);
  const workbook = await buildOfferCostingWorkbook([{ piece: 0.0825, mold: 30_000 }]);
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
    erfRefs: ['ERF26-213'],
    costingCompleted: true,
    toolingMarkupPct: 12,
  });
  await put('capital-readiness', 'pricing', { capitalReadiness: 'pre_approved' });
  await post('gates/G3/decisions', 'pricing-lead', { outcomeKey: 'submit' });
  await put('terms', 'kam', {
    termsPaymentTermsCode: 'NET_30',
    termsToolingCommitment: true,
    termsToolingPayment: 'SPLIT_50_50',
    checked: true,
  });
  await put('terms/capital', 'approver', {
    termsMoldOwnership: 'CUSTOMER',
    termsAmortized: false,
    termsMinSupply: 'None',
    termsAgreementInPlace: false,
    finalized: true,
  });
  // FB-52: the Legal review applies (a tooling commitment) but no longer holds Final Review.
  await post('gates/G4/decisions', 'approver', { outcomeKey: 'approve' });
  return qn;
}

test('bundle D on one quote: markup, offer letter, Legal review at hand-off', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  // The fb52-55 project runs with the seed: the Legal review is recorded at Commit & Hand Off.
  const stage = await readSetting(request, LEGAL_REVIEW_STAGE);
  await writeSetting(request, LEGAL_REVIEW_STAGE, 'COMMIT_HANDOFF', 'FB-52 e2e: the seed');
  const templates = (await readSetting(request, 'model_summary_templates')).value as {
    templateId: string;
  }[];
  await writeSetting(
    request,
    'model_summary_templates',
    [...templates.filter((t) => t.templateId !== 'synthetic_offer_costing'), offerCostingMap(1)],
    'FB-55 e2e: a synthetic costing map, removed after the spec',
  );
  try {
    const qn = await approvedQuote(request);

    // FB-53: Pricing's markup on the Quoting tab's record.
    await signInAs(page, 'pricing');
    await page.goto(`/quotes/${qn}?tab=quoting`);
    await expect(page.getByText('Tooling markup', { exact: true })).toBeVisible();
    await expect(page.getByText('12 %', { exact: true })).toBeVisible();
    // FB-53 (N1210-08): the Quoting steps stack; nothing scrolls sideways down to 320 px; axe clean.
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const size of [LAPTOP, PHONE, { width: 320, height: 640 }]) {
        await page.setViewportSize(size);
        expect(await noSideScroll(page), `quoting ${theme} ${size.width}`).toBe(true);
        expect(await seriousViolations(page), `quoting ${theme} ${size.width}`).toEqual([]);
      }
    }
    await page.emulateMedia({ colorScheme: null });
    await page.setViewportSize(LAPTOP);

    // FB-55: the offer letter card, prefilled from the customer contact.
    await signInAs(page, 'kam');
    await page.goto(`/quotes/${qn}#offer-letter`);
    const card = page.getByTestId('offer-letter-card');
    await expect(card).toHaveAttribute('data-state', 'ready');
    const attention = card.getByRole('textbox', { name: 'Attention (printed on the letter)' });
    await expect(attention).toHaveValue('Alex Buyer, Procurement');
    await expect(card.getByTestId('offer-letter-upfront')).toContainText(
      'Up-front payment required: $15,000.00 for tooling, due with the order.',
    );
    await card.getByText(/^Pricing assumptions on the letter/).click();
    await expect(card).toContainText(
      'Tooling payment terms: 50% of the tooling charge is due with the order and 50% at qualification.',
    );
    await checkLayouts(page, 'offer letter');

    await card.getByRole('textbox', { name: 'Part # for 16 oz bottle' }).fill('SYN-055');
    for (const box of await card.getByTestId('offer-letter-warnings').getByRole('checkbox').all())
      await box.check();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.getByRole('button', { name: 'Generate Word document' }).click(),
    ]);
    expect((await readFile(await download.path())).subarray(0, 2).toString('latin1')).toBe('PK');
    // The next letter starts from this one.
    await page.reload();
    await expect(card.getByRole('textbox', { name: 'Part # for 16 oz bottle' })).toHaveValue(
      'SYN-055',
    );
    await expect(attention).toHaveValue('Alex Buyer, Procurement');

    // FB-52: the customer accepts; the Legal review is recorded on the hand-off card.
    await ok(
      request.post(`/api/v1/quotes/${qn}/gates/G5/decisions`, {
        headers: as('kam'),
        data: { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: centralToday() },
      }),
      201,
    );
    await page.goto(`/quotes/${qn}`);
    const legal = page.getByTestId('handoff-legal');
    await expect(legal.getByTestId('handoff-legal-line')).toContainText('A Legal review applies');
    await checkLayouts(page, 'hand-off Legal review');
    await legal.getByLabel('Legal reviewed on').fill(centralToday());
    await legal.getByLabel('Reviewed by (Legal)').fill('Legal reviewer (synthetic)');
    await legal.getByRole('button', { name: 'Save Legal review' }).click();
    await expect(page.getByText('Legal review saved')).toBeVisible();
  } finally {
    await writeSetting(
      request,
      'model_summary_templates',
      (
        (await readSetting(request, 'model_summary_templates')).value as { templateId: string }[]
      ).filter((t) => t.templateId !== 'synthetic_offer_costing'),
      'FB-55 e2e: remove the synthetic costing map',
    );
    await writeSetting(request, LEGAL_REVIEW_STAGE, stage.value, 'FB-52 e2e: put back');
  }
});

/**
 * One item with a customer-funded Molds line ($40,000), amortized tooling, priced without a markup; the
 * caller types the markup, then `toFinalReview` takes it through G3 to Final Review with the capital terms
 * confirmed (amortized over 36 months).
 */
async function amortizedToQuoting(request: APIRequestContext): Promise<string> {
  for (const p of [
    'kam',
    'sales-leader',
    'eng-lead',
    'pricing',
    'pricing-lead',
    'approver',
    'leadership',
  ]) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const id = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 3, { preferShared: true }),
    {
      items: [{ ...ITEM, key: '0193f2a0-0000-4000-8000-000000000956' }],
    },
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
    costLines: [{ lineKey: 'molds', amountUsd: 40_000 }],
  });
  await put('capacity-evidence', 'eng-lead', {
    rows: [
      {
        site: 'AURORA',
        assumedEffectivenessPct: 70,
        cycleTimeS: 14.5,
        utilizationBeforePct: 62,
        analysisDate: isoDaysFromNow(0),
        analystId: await id('engineer'),
      },
    ],
  });
  await signOffCapacity(request, qn);
  // The Molds line is capital above the $0 threshold, so G2 needs an equipment BOM on file.
  const bom = await buildOfferCostingWorkbook([{ piece: 0.0825, mold: 40_000 }]);
  const bomUpload = await request.post(`/api/v1/quotes/${qn}/attachments`, {
    headers: as('eng-lead'),
    multipart: {
      kind: 'equipment_bom',
      size: String(bom.length),
      file: {
        name: 'Equipment BOM.synthetic.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: bom,
      },
    },
  });
  expect(bomUpload.status(), await bomUpload.text()).toBe(201);
  await put('terms/engineering', 'eng-lead', { toolingFundingModel: 'AMORTIZED' });
  await post('gates/G2/decisions', 'eng-lead', { outcomeKey: 'proceed' });
  await prepareModels(request, qn);
  await put('pricing-record', 'pricing', {
    approvedBy: await id('pricing'),
    erfRefs: ['ERF26-214'],
    costingCompleted: true,
  });
  return qn;
}

async function toFinalReview(request: APIRequestContext, qn: string) {
  const post = (path: string, persona: string, data: unknown) =>
    ok(request.post(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }), 201);
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }));
  await put('capital-readiness', 'pricing', { capitalReadiness: 'pre_approved' });
  await post('gates/G3/decisions', 'pricing-lead', { outcomeKey: 'submit' });
  await put('terms', 'kam', {
    termsPaymentTermsCode: 'NET_30',
    termsToolingCommitment: false,
    checked: true,
  });
  await put('terms/capital', 'approver', {
    termsMoldOwnership: 'PRETIUM',
    termsAmortized: true,
    termsAmortizationMonths: 36,
    termsMinSupply: 'None',
    termsAgreementInPlace: false,
    finalized: true,
  });
}

test('Final Review on an amortized quote: Pricing types the markup, the checklist, the finance review, decide and stay', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const qn = await amortizedToQuoting(request);

  // FB-53: Pricing types the markup on the Quoting tab and saves it.
  await signInAs(page, 'pricing');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}?tab=quoting`);
  await page.getByTestId('pricing-tooling-markup').fill('12');
  await page.getByRole('button', { name: 'Save price approval' }).click();
  await expect(page.getByTestId('pricing-tooling-markup')).toHaveValue('12');
  await expect(page.getByRole('button', { name: 'Save price approval' })).toBeDisabled();
  await expect
    .poll(async () => {
      const res = await request.get(`/api/v1/quotes/${qn}`, { headers: as('pricing') });
      return (
        (await res.json()) as {
          quoting: { pricingRecord: { toolingMarkupPct: number | null } | null };
        }
      ).quoting.pricingRecord?.toolingMarkupPct;
    })
    .toBe(12);
  await toFinalReview(request, qn);

  // FB-52: the approver reads the checklist; the next step is Leadership's finance review.
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  const checklist = page.getByTestId('review-checklist');
  await expect(checklist.getByRole('heading', { name: 'Steps to a decision' })).toBeVisible();
  await expect(checklist.locator('[data-step="confirmed"]')).toHaveAttribute('data-state', 'done');
  await expect(checklist.locator('[data-step="signoffs"]')).toHaveAttribute('data-state', 'next');
  await expect(page.getByTestId('signoff-waiting').first()).toHaveText(
    'waiting for Leadership to sign off',
  );
  // FB-53: Final Review shows the markup with its source.
  await expect(page.getByTestId('review-cost-estimate')).toContainText(
    '+12 % markup (set by Pricing)',
  );
  await checkLayouts(page, 'Final Review checklist');

  // Leadership signs off the finance review.
  await signInAs(page, 'leadership');
  await page.goto(`/quotes/${qn}/review`);
  const approvals = page.getByTestId('additional-approvals').first();
  await expect(approvals.getByTestId('signoff-yours')).toBeVisible();
  await approvals.getByRole('button', { name: 'Sign off' }).click();
  await expect(approvals).toContainText('signed by');

  // The approver decides and stays on the quote.
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  await expect(checklist.locator('[data-step="signoffs"]')).toHaveAttribute('data-state', 'done');
  await expect(checklist.locator('[data-step="decide"]')).toHaveAttribute('data-state', 'next');
  await page
    .getByTestId('decision-bar')
    .getByRole('button', { name: 'Decide final review' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Advance (release the offer)', exact: true }).check();
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('after-decision')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/quotes/${qn}/review`));

  // The Commercial terms are locked, and say why and what to do.
  await page.goto(`/quotes/${qn}?tab=commercial`);
  await expect(
    page.getByTestId('section-lock').filter({ hasText: 'Locked because' }),
  ).toContainText(/Locked because .+ advanced on .+; send it back to change it\./);
  await checkLayouts(page, 'locked Commercial terms');
});

test('intake: the customer contact field on step 2, at both widths and themes', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const named: { id: string; name: string }[] = [];
  for (const id of await freeOpportunities(request, 5)) {
    const res = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: as('kam') });
    expect(res.ok(), await res.text()).toBe(true);
    named.push({
      id,
      name: ((await res.json()) as { opportunity: { name: string } }).opportunity.name,
    });
  }
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, named), 'a free opportunity').toBeTruthy();
  const contact = page.getByTestId('intake-customer-contact-name');
  await expect(contact).toBeVisible();
  await expect(
    page.getByText(
      'Who the offer is addressed to. You can change it when you generate the letter.',
    ),
  ).toBeVisible();
  await contact.fill('Alex Buyer, Procurement');
  await checkLayouts(page, 'intake step 2');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
});
