import {
  AttachmentUploadResponse,
  IntakeDraft,
  MeResponse,
  ModelSummaryListResponse,
  OfferLetterResponse,
  ReviewSummary,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { PERMISSION_MATRIX, ROLES, type ModelSummaryTemplate, type Role } from '@ccq/domain';
import {
  buildErfCostingWorkbook,
  ERF_SYNTHETIC_FLOOR_ROW,
  ERF_SYNTHETIC_TARGET_ROW,
} from '@ccq/integrations/test/synthetic-workbooks';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, uploadModelFile } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-54 Part A (N1210-05): Pricing's floor and target, read from the costing workbook, beside the price the
 * offer letter will print, on a real Postgres with a synthetic workbook (made-up floor and target rows; the
 * real workbook's cells are not known yet, so the seeded map names none and the test adds them as an Admin
 * would):
 *
 *   - `final_review_price_check_enabled` seeded off: no block, no warning, the decision record as before;
 *   - on: every role in ROLES reads the block only with `quote.read.commercialFields` (Finance never);
 *   - `PRICE_BELOW_FLOOR` on Final Review for the item below its floor, recorded with the G4 decision and
 *     never blocking it; never for Finance;
 *   - the offer letter's piece prices are unchanged (QuoteFlow holds no price).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-12-14T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};
const as = (role: Role) => asRole(app, role);
const ids: Record<string, string> = {};
async function userId(role: Role): Promise<string> {
  ids[role] ??= MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;
  return ids[role];
}
const ok = (res: { statusCode: number; body: string }, status = 200) =>
  expect(res.statusCode, res.body).toBe(status);

const KEY = (n: number) => `0193f2a0-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function request(sfOpportunityId: string) {
  const sf = SfOpportunityDetail.parse(
    (await as('KAM').get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`)).json(),
  );
  const shipTo = {
    line1: '1 Test St',
    city: 'Testville',
    state: 'MO',
    postal: '63101',
    country: 'US',
  };
  return {
    sfOpportunityId,
    sfOpportunityName: sf.opportunity.name,
    customer: {
      status: 'existing' as const,
      sfAccountId: sf.account?.id ?? sf.opportunity.accountId,
      name: sf.account?.name ?? sf.opportunity.accountName,
    },
    shipTo,
    shipToDefault: shipTo,
    requestClass: 'CCQ',
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 300_000,
    quoteNeededBy: '2026-12-22',
    priceBasis: 'FOB_PLANT',
    freightType: 'VAN',
  } satisfies IntakeDraftData;
}

const item = (key: string, over: Partial<IntakeItemData> = {}): IntakeItemData => ({
  key,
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
  estAnnualVolume: 750_000,
  productNeededBy: '2027-03-01',
  containerSize: '16 oz',
  standardDescription: '16 oz Bottle, HDPE',
  drawingStatus: 'HAVE_DRAWING',
  ...over,
});
const ITEMS = [item(KEY(1)), item(KEY(2), { label: '24 oz bottle', containerSize: '24 oz' })];

const itemIds = async (quoteId: string) =>
  (
    await db.db
      .select()
      .from(schema.quoteItem)
      .where(eq(schema.quoteItem.quoteId, quoteId))
      .orderBy(asc(schema.quoteItem.itemNo))
  ).map((i) => i.id);

async function setSetting(key: string, value: unknown) {
  await db.db.update(schema.appSetting).set({ value }).where(eq(schema.appSetting.key, key));
}
async function getSetting(key: string) {
  const [row] = await db.db
    .select({ value: schema.appSetting.value, provisional: schema.appSetting.provisional })
    .from(schema.appSetting)
    .where(eq(schema.appSetting.key, key));
  return row;
}
const SWITCH = 'final_review_price_check_enabled';

/** Submitted, G1 advanced, both items engineered, G2 decided: in Quoting. */
async function inQuoting() {
  const draft = await as('KAM').post('/api/v1/quotes/drafts', {
    data: { ...(await request(nextFree())), items: ITEMS },
  });
  ok(draft, 201);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(draft.json()).id}/submit`,
  );
  ok(sub, 201);
  const { quoteNumber: qn, quoteId } = SubmitIntakeResponse.parse(sub.json());
  ok(
    await as('SalesLeader').post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      outcomeKey: 'advance',
    }),
    201,
  );
  const items = await itemIds(quoteId);
  for (const itemId of items) {
    ok(
      await as('EngLead').put(`/api/v1/quotes/${qn}/eng-review`, {
        itemId,
        plantCode: 'AURORA',
        machineType: 'EBM',
        processType: 'EBM',
        cavitation: 8,
        cycleTimeS: 14.5,
        costLines: [],
      }),
    );
    ok(
      await as('EngLead').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
        itemId,
        rows: [
          {
            site: 'AURORA',
            assumedEffectivenessPct: 70,
            cycleTimeS: 14.5,
            utilizationBeforePct: 62,
            analysisDate: '2026-12-10',
            analystId: await userId('Engineer'),
          },
        ],
      }),
    );
  }
  await signOffCapacity(app, qn);
  ok(
    await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, { outcomeKey: 'proceed' }),
    201,
  );
  tick();
  return { qn, quoteId, items };
}

/** The seeded costing map with the synthetic floor and target rows, as an Admin adds them once Pricing names the cells. */
async function mapWithFloorAndTarget() {
  const maps = (await getSetting('model_summary_templates'))!.value as ModelSummaryTemplate[];
  return maps.map((m) =>
    m.templateId !== 'erf_costing_pre_makeover'
      ? m
      : {
          ...m,
          variants: {
            ...m.variants!,
            fields: [
              // Idempotent: a second quote maps the same rows again.
              ...m.variants!.fields.filter(
                (f) => f.key !== 'floor_price' && f.key !== 'recommended_target_price',
              ),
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
}

async function summaries(qn: string, role: Role = 'Pricing') {
  const res = await as(role).get(`/api/v1/quotes/${qn}/model-summaries`);
  ok(res);
  return ModelSummaryListResponse.parse(res.json());
}
async function review(qn: string, role: Role = 'Approver') {
  const res = await as(role).get(`/api/v1/quotes/${qn}/review-summary`);
  ok(res);
  return ReviewSummary.parse(res.json());
}
const codes = (s: ReviewSummary) => s.warnings.map((w) => w.code);

const g4Decisions = async (quoteId: string) =>
  db.db
    .select()
    .from(schema.gateDecision)
    .where(and(eq(schema.gateDecision.quoteId, quoteId), eq(schema.gateDecision.gateKey, 'G4')))
    .orderBy(asc(schema.gateDecision.decidedAt));

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb54_price_check');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(2);
}, 120_000);
afterAll(async () => {
  await app.close();
});

/**
 * A two-item quote in Final Review whose costing workbook (synthetic floor and target rows, mapped as an
 * Admin would) puts Item 1 (column B) above its floor and Item 2 (column C) below it.
 */
async function inFinalReviewWithFloors() {
  const { qn, quoteId, items } = await inQuoting();
  // An Admin maps the (synthetic) floor and target rows; Pricing uploads the workbook.
  await setSetting('model_summary_templates', await mapWithFloorAndTarget());
  {
    const upload = await uploadModelFile(
      app,
      qn,
      'cost_model',
      'Pricing',
      'costing.synthetic.xlsx',
      await buildErfCostingWorkbook([
        // B: above its floor. C: below its floor, no target. D: no floor.
        { label: 'Synthetic 16 oz', pricePer1000: 90, floorPer1000: 85, targetPer1000: 95 },
        { label: 'Synthetic 24 oz', pricePer1000: 70, floorPer1000: 75 },
        { label: 'Synthetic 32 oz', pricePer1000: 60 },
      ]),
    );
    ok(upload, 201);
    const attachmentId = AttachmentUploadResponse.parse(upload.json()).item.id;
    for (const [itemId, col] of [
      [items[0]!, 'B'],
      [items[1]!, 'C'],
    ] as const) {
      ok(
        await as('Pricing').put(`/api/v1/quotes/${qn}/items/${itemId}/costing-column`, {
          attachmentId,
          variantCol: col,
        }),
      );
    }
    // Attested, approved and decided: in Final Review.
    ok(
      await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
        approvedBy: await userId('Pricing'),
        approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
        erfRefs: ['ERF26-541'],
        costingCompleted: true,
      }),
    );
    ok(
      await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
        capitalReadiness: 'pre_approved',
      }),
    );
    ok(
      await as('PricingLead').post(`/api/v1/quotes/${qn}/gates/G3/decisions`, {
        outcomeKey: 'submit',
      }),
      201,
    );
    tick();
    ok(
      await as('KAM').put(`/api/v1/quotes/${qn}/terms`, {
        termsPaymentTermsCode: 'NET_30',
        termsToolingCommitment: false,
        checked: true,
      }),
    );
    await confirmCapitalTerms(app, qn);
  }
  return { qn, quoteId, items };
}

const HIDDEN = 'final_review_hidden_warnings';

describe('FB-54 Part A: the floor and target check at Final Review', () => {
  let qn: string;
  let quoteId: string;

  beforeAll(async () => {
    ({ qn, quoteId } = await inFinalReviewWithFloors());
  }, 240_000);

  it('the setting is seeded off and provisional', async () => {
    expect(await getSetting(SWITCH)).toEqual({ value: false, provisional: true });
  });

  it('off: no block and no warning (as before FB-54), though the workbook has a floor', async () => {
    const s = await summaries(qn);
    expect(s.priceCheck).toBeNull();
    // The rest of the summaries are as FB-40 left them.
    expect(s.costingColumns!.items.map((i) => [i.itemNo, i.col])).toEqual([
      [1, 'B'],
      [2, 'C'],
    ]);
    expect(codes(await review(qn))).not.toContain('PRICE_BELOW_FLOOR');
  });

  it('on: Item 2 is below its floor; the block shows each item from its column', async () => {
    await setSetting(SWITCH, true);
    const c = (await summaries(qn)).priceCheck!;
    expect(c.version).toBe(1);
    expect(
      c.items.map((i) => [
        i.itemNo,
        i.col,
        i.floorPrice.per1000,
        i.recommendedTargetPrice.state,
        i.offerPricePer1000,
        i.belowFloor,
      ]),
    ).toEqual([
      [1, 'B', '85.0000', 'ok', '90.0000', false],
      [2, 'C', '75.0000', 'absent', '70.0000', true],
    ]);
    expect(c.warning).toBe(
      "For Item 2, the price in the costing workbook is below Pricing's floor. Send it back to Pricing, or ask Pricing to update the workbook.",
    );
    const w = (await review(qn)).warnings.find((x) => x.code === 'PRICE_BELOW_FLOOR');
    expect(w).toMatchObject({ severity: 'risk', message: c.warning });
  });

  it('every role in ROLES: the figures only with quote.read.commercialFields; never Finance', async () => {
    for (const role of ROLES) {
      const res = await as(role).get(`/api/v1/quotes/${qn}/model-summaries`);
      const reads = PERMISSION_MATRIX['quote.read.commercialFields'][role] === true;
      if (res.statusCode !== 200) {
        // Refused outright (no figure at all), or the quote is out of the role's scope.
        expect([403, 404], `${role}: ${res.body}`).toContain(res.statusCode);
        expect(res.body).not.toMatch(/priceCheck|floorPrice/);
        continue;
      }
      const body = ModelSummaryListResponse.parse(res.json());
      if (reads) expect(body.priceCheck, role).not.toBeNull();
      else expect(body.priceCheck, role).toBeNull();
      expect(res.body.includes('floorPrice'), role).toBe(reads);
    }
    expect(PERMISSION_MATRIX['quote.read.commercialFields'].Finance).not.toBe(true);
    // Finance holds quote.read: it reads both routes, and neither carries the check.
    const fin = await as('Finance').get(`/api/v1/quotes/${qn}/model-summaries`);
    ok(fin);
    expect(ModelSummaryListResponse.parse(fin.json()).priceCheck).toBeNull();
    const finReview = await as('Finance').get(`/api/v1/quotes/${qn}/review-summary`);
    ok(finReview);
    const finSummary = ReviewSummary.parse(finReview.json());
    expect(codes(finSummary)).not.toContain('PRICE_BELOW_FLOOR');
    expect(finSummary.priceCheckEnabled).toBe(false);
    // The approver sees it.
    const approver = await review(qn, 'Approver');
    expect(codes(approver)).toContain('PRICE_BELOW_FLOOR');
    expect(approver.priceCheckEnabled).toBe(true);
  });

  it('final_review_hidden_warnings hides PRICE_BELOW_FLOOR: the block keeps its figures, without the warning', async () => {
    const before = (await getSetting(HIDDEN))!.value as string[];
    await setSetting(HIDDEN, [...before, 'PRICE_BELOW_FLOOR']);
    try {
      const c = (await summaries(qn)).priceCheck!;
      expect(c.warning).toBeNull();
      expect(c.items.map((i) => [i.itemNo, i.belowFloor])).toEqual([
        [1, false],
        [2, true],
      ]);
      expect(codes(await review(qn))).not.toContain('PRICE_BELOW_FLOOR');
    } finally {
      await setSetting(HIDDEN, before);
    }
    expect((await summaries(qn)).priceCheck!.warning).toMatch(/^For Item 2/);
  });

  it('warns, never blocks: G4 approves, and the decision records what the approver was told', async () => {
    ok(
      await as('Approver').post(`/api/v1/quotes/${qn}/gates/G4/decisions`, {
        outcomeKey: 'approve',
      }),
      201,
    );
    tick();
    const [d] = await g4Decisions(quoteId);
    const recorded = (d!.evidence as { review: { warnings: { code: string; message: string }[] } })
      .review.warnings;
    expect(recorded.find((w) => w.code === 'PRICE_BELOW_FLOOR')?.message).toMatch(/^For Item 2/);
  });

  it("the offer letter's prices are the workbook's, unchanged (QuoteFlow holds no price)", async () => {
    const res = await as('KAM').get(`/api/v1/quotes/${qn}/offer-letter`);
    ok(res);
    const view = OfferLetterResponse.parse(res.json());
    expect(view.preview!.items.map((i) => i.piecePricePer1000)).toEqual(['$90.00', '$70.00']);
    // The block's "price the offer letter will use" is that same figure (unformatted).
    const c = (await summaries(qn)).priceCheck!;
    expect(c.items.map((i) => i.offerPricePer1000)).toEqual(['90.0000', '70.0000']);
  });

  it('off again: the block and the warning go', async () => {
    await setSetting(SWITCH, false);
    expect((await summaries(qn)).priceCheck).toBeNull();
    const s = await review(qn);
    expect(codes(s)).not.toContain('PRICE_BELOW_FLOOR');
    expect(s.priceCheckEnabled).toBe(false);
  });
});

describe('FB-54 Part A: off changes nothing at the G4 decision', () => {
  it('a quote below its mapped floor, decided with the switch off, records no PRICE_BELOW_FLOOR', async () => {
    await setSetting(SWITCH, false);
    const { qn, quoteId } = await inFinalReviewWithFloors();
    const s = await review(qn);
    expect(codes(s)).not.toContain('PRICE_BELOW_FLOOR');
    expect(s.priceCheckEnabled).toBe(false);
    expect((await summaries(qn)).priceCheck).toBeNull();
    ok(
      await as('Approver').post(`/api/v1/quotes/${qn}/gates/G4/decisions`, {
        outcomeKey: 'approve',
      }),
      201,
    );
    tick();
    const [d] = await g4Decisions(quoteId);
    const recorded = (d!.evidence as { review: { warnings: { code: string }[] } }).review.warnings;
    expect(recorded.map((w) => w.code)).not.toContain('PRICE_BELOW_FLOOR');
  });
});
