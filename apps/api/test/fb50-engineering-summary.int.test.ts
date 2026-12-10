/**
 * FB-50 (N1209-07 to N1209-09): Pricing's per-item "Engineering summary" on the Quoting tab reads data the
 * quote read already returns: the items (`items`, which gains `pcrLabel`) and each item's engineering
 * review and capacity rows (`engineering.items`). No route, permission or gate is added: the quote read
 * is allowed and denied for every role in ROLES exactly as before, and Finance sees no more than it did.
 * Synthetic data only.
 */
import {
  IntakeDraft,
  MeResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { PERMISSION_MATRIX, ROLES, type Role } from '@ccq/domain';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-10T15:00:00Z');
const as = (role: Role) => asRole(app, role);
const ok = (res: { statusCode: number; body: string }, status = 200) =>
  expect(res.statusCode, res.body).toBe(status);
const KEY = (n: number) => `0193f2a0-0000-4000-8000-0000000050${String(n).padStart(2, '0')}`;

async function request(sfOpportunityId: string): Promise<IntakeDraftData> {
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
      status: 'existing',
      sfAccountId: sf.account?.id ?? sf.opportunity.accountId,
      name: sf.account?.name ?? sf.opportunity.accountName,
    },
    shipTo,
    shipToDefault: shipTo,
    requestClass: 'CCQ',
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 300_000,
    quoteNeededBy: '2026-12-28',
  };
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

let qn = '';
let itemIds: string[] = [];

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb50_engineering_summary');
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
  const draftRes = await as('KAM').post('/api/v1/quotes/drafts', {
    data: {
      ...(await request(rows[0]!.id)),
      items: [
        item(KEY(1)),
        item(KEY(2), { label: '28 oz bottle', containerSize: '28 oz', pcrLevel: '25' }),
        item(KEY(3), { label: '40 oz bottle', containerSize: '40 oz' }),
      ],
    },
  });
  ok(draftRes, 201);
  const submit = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(draftRes.json()).id}/submit`,
  );
  ok(submit, 201);
  const out = SubmitIntakeResponse.parse(submit.json());
  qn = out.quoteNumber;
  itemIds = (
    await db.db
      .select()
      .from(schema.quoteItem)
      .where(eq(schema.quoteItem.quoteId, out.quoteId))
      .orderBy(asc(schema.quoteItem.itemNo))
  ).map((i) => i.id);

  ok(
    await as('SalesLeader').post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      outcomeKey: 'advance',
    }),
    201,
  );
  const engineerId = MeResponse.parse((await as('Engineer').get('/api/v1/me')).json()).user.id;
  ok(await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, { engineerId }));
  ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/accept`));
  const solution = {
    plantCode: 'AURORA',
    machineType: 'EBM',
    cavitation: 8,
    cycleTimeS: 14.5,
    // FB-45: the budgetary capital estimate comes from the cost lines; none here writes $0.
    costLines: [],
  };
  // Item 1: two-step, with a preform; item 2: one step; item 3: not entered.
  ok(
    await as('Engineer').put(`/api/v1/quotes/${qn}/eng-review`, {
      ...solution,
      itemId: itemIds[0],
      twoStep: true,
      preformPlantCode: 'BETHLEHEM',
      blowPlantCode: 'AURORA',
      preformNumber: 'PF-0042',
    }),
  );
  ok(
    await as('Engineer').put(`/api/v1/quotes/${qn}/eng-review`, {
      ...solution,
      itemId: itemIds[1],
      cavitation: 6,
      cycleTimeS: 12,
    }),
  );
  ok(
    await as('Engineer').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      itemId: itemIds[0],
      rows: [
        {
          site: 'AURORA',
          lineAsset: 'Line 4',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: '2026-12-09',
          analystId: engineerId,
        },
      ],
    }),
  );
}, 180_000);
afterAll(async () => {
  await app.close();
});

describe('FB-50 the per-item read shape (N1209-07, N1209-08)', () => {
  it('holds what the card needs for every item of a multi-item quote', async () => {
    const res = await as('Pricing').get(`/api/v1/quotes/${qn}`);
    ok(res);
    const d = QuoteDetail.parse(res.json());
    expect(d.items.map((i) => [i.name, i.resinLabel, i.pcrLabel])).toEqual([
      ['Item 1 (16 oz bottle)', 'HDPE', '0% / Virgin'],
      ['Item 2 (28 oz bottle)', 'HDPE', '25%'],
      ['Item 3 (40 oz bottle)', 'HDPE', '0% / Virgin'],
    ]);
    expect(d.items.map((i) => [i.plantCode, i.cavitation])).toEqual([
      ['AURORA', 8],
      ['AURORA', 6],
      [null, null],
    ]);
    const engs = d.engineering.items;
    expect(engs.map((e) => e.id)).toEqual(itemIds);
    expect(engs[0]!.review).toMatchObject({
      twoStep: true,
      preformPlantCode: 'BETHLEHEM',
      blowPlantCode: 'AURORA',
      preformNumber: 'PF-0042',
      cycleTimeS: 14.5,
    });
    expect(engs[0]!.review.updatedAt).not.toBeNull();
    expect(engs[1]!.review).toMatchObject({ twoStep: false, cycleTimeS: 12 });
    expect(engs[1]!.review.updatedAt).not.toBeNull();
    // Item 3: Engineering has not saved its review ("Not entered yet").
    expect(engs[2]!.review.updatedAt).toBeNull();
    expect(engs[0]!.capacityEvidence).toHaveLength(1);
    expect(engs[0]!.capacityEvidence[0]).toMatchObject({ assumedEffectivenessPct: 70 });
    expect(engs[1]!.capacityEvidence).toEqual([]);
  });
});

describe('FB-50 who reads it (no new permission)', () => {
  it('every role in ROLES is allowed or denied the quote read exactly as before', async () => {
    for (const role of ROLES) {
      const res = await as(role).get(`/api/v1/quotes/${qn}`);
      const holds = role in PERMISSION_MATRIX['quote.read'];
      if (!holds) {
        expect(res.statusCode, role).toBe(403);
        continue;
      }
      // A scoped reader (owner or assigned scope) may have no row in scope: it is refused as before.
      if (res.statusCode !== 200) {
        expect([403, 404], role).toContain(res.statusCode);
        continue;
      }
      const d = QuoteDetail.parse(res.json());
      expect(d.items, role).toHaveLength(3);
    }
  });

  it('Finance sees no more than before: no figure, and the card stays hidden (redacted view)', async () => {
    const res = await as('Finance').get(`/api/v1/quotes/${qn}`);
    ok(res);
    const d = QuoteDetail.parse(res.json());
    expect(d.quoting.commercialRedacted).toBe(true);
    for (const i of d.items) expect(i).not.toHaveProperty('prelimCapitalUsd');
    for (const e of d.engineering.items) {
      expect(e.review.prelimCapitalUsd ?? null).toBeNull();
    }
    // The new field is an intake fact Finance already read (intakeFacts.pcrLevel), not a figure.
    expect(d.items[1]!.pcrLabel).toBe('25%');
    // Pricing (a commercial reader) is not redacted.
    const pricing = QuoteDetail.parse((await as('Pricing').get(`/api/v1/quotes/${qn}`)).json());
    expect(pricing.quoting.commercialRedacted).toBe(false);
  });
});
