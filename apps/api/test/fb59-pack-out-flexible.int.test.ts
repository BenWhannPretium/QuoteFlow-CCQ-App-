/**
 * FB-59 (N1210-20, N1210-22; Matthew Graden, Bailey Schmitt; provisional): "Customer accepts several" at
 * intake, and Engineering's "Other" pack method or pallet asking for words.
 *
 * - A FLEXIBLE intake needs its list of ways (the packaging note), is saved as it is and shows on the
 *   engineering view as a product fact.
 * - Engineering can neither submit to the lead nor take G2 forward until it chooses the pack method it will
 *   quote; any other intake pack-out is unchanged.
 * - Engineering's "Other" pack method or pallet needs the special-packaging note (422 without it).
 *
 * No route and no permission change: the routes used keep their own permission tests. The offer letter's
 * Packaging row is covered by `offerPackagingText` (domain unit test); the migration by
 * `packages/db/test/fb58-63-migration.int.test.ts`. Synthetic data only.
 */
import {
  IntakeDraft,
  MeResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import {
  FLEXIBLE_PACK_OUT_FACT_KEY,
  FLEXIBLE_PACK_OUT_MESSAGE,
  FLEXIBLE_PACK_OUT_REQUIREMENT_KEY,
  type Role,
} from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-11T15:00:00Z');
const as = (role: Role) => asRole(app, role);
const ok = (res: { statusCode: number; body: string }, status = 200) =>
  expect(res.statusCode, res.body).toBe(status);
const errors = (res: { json: () => unknown }) =>
  (res.json() as { errors?: { path: string; message: string }[] }).errors ?? [];

let free: string[] = [];
const ids: Partial<Record<Role, string>> = {};
async function userId(role: Role): Promise<string> {
  ids[role] ??= MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;
  return ids[role];
}

async function request(over: IntakeDraftData = {}): Promise<IntakeDraftData> {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  const sf = SfOpportunityDetail.parse(
    (await as('KAM').get(`/api/v1/salesforce/opportunities/${id}`)).json(),
  );
  const shipTo = {
    line1: '1 Test St',
    city: 'Testville',
    state: 'MO',
    postal: '63101',
    country: 'US',
  };
  return {
    sfOpportunityId: id,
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
  };
}

async function submitDraft(data: IntakeDraftData) {
  const draft = await as('KAM').post('/api/v1/quotes/drafts', { data });
  ok(draft, 201);
  return as('KAM').post(`/api/v1/quotes/drafts/${IntakeDraft.parse(draft.json()).id}/submit`);
}

/** Submitted, G1 advanced, the engineer assigned: in Engineering & Capacity. */
async function inEngineering(over: IntakeDraftData) {
  const sub = await submitDraft(await request(over));
  ok(sub, 201);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  ok(
    await as('SalesLeader').post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      outcomeKey: 'advance',
    }),
    201,
  );
  ok(
    await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, {
      engineerId: await userId('Engineer'),
    }),
  );
  return qn;
}

const putReview = (qn: string, body: Record<string, unknown>) =>
  as('Engineer').put(`/api/v1/quotes/${qn}/eng-review`, body);
const detail = async (qn: string, role: Role = 'EngLead') => {
  const res = await as(role).get(`/api/v1/quotes/${qn}`);
  ok(res);
  return QuoteDetail.parse(res.json());
};
const proceedMissing = async (qn: string) =>
  ((await detail(qn)).availableActions.find((a) => a.outcomeKey === 'proceed')?.missing ?? []).map(
    (m) => m.field,
  );

/** The engineer's solution, a capacity row and the scheduler's part accepted: ready to submit. */
async function engineered(qn: string) {
  ok(
    await putReview(qn, {
      plantCode: 'AURORA',
      machineType: 'EBM',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: [],
    }),
  );
  ok(
    await as('Engineer').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      rows: [
        {
          site: 'AURORA',
          lineAsset: 'Line 4',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: '2026-11-14',
          analystId: await userId('Engineer'),
        },
      ],
    }),
  );
  ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/accept`));
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb59_pack_out');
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
  expect(free.length).toBeGreaterThanOrEqual(6);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('FB-59: customer accepts several (intake)', () => {
  it('needs the list of ways, then saves it as the KAM gave it', async () => {
    const missing = await submitDraft(await request({ packagingType: 'FLEXIBLE' }));
    ok(missing, 422);
    expect(JSON.stringify(missing.json())).toContain('packaging_notes');

    const sub = await submitDraft(
      await request({ packagingType: 'FLEXIBLE', packagingNotes: 'Bagged or trayed' }),
    );
    ok(sub, 201);
    const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
    const rows = await db.db.execute<{ packaging_type: string; packaging_notes: string }>(sql`
      select i.packaging_type, i.packaging_notes from quote_item i
      join quote q on q.id = i.quote_id where q.quote_number = ${qn}`);
    expect(rows.map((r) => [r.packaging_type, r.packaging_notes])).toEqual([
      ['FLEXIBLE', 'Bagged or trayed'],
    ]);
  });
});

describe('FB-59: Engineering chooses the pack method it will quote', () => {
  it('shows the KAM list, and holds submit and G2 forward until a pack method is chosen', async () => {
    const qn = await inEngineering({ packagingType: 'FLEXIBLE', packagingNotes: 'Bags or trays' });
    const item = (await detail(qn, 'Engineer')).engineering.items[0]!;
    expect(item.productFacts.find((f) => f.key === FLEXIBLE_PACK_OUT_FACT_KEY)).toMatchObject({
      value: 'Customer accepts several: Bags or trays',
    });

    await engineered(qn);
    expect(await proceedMissing(qn)).toContain(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    const refused = await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`);
    ok(refused, 422);
    expect(JSON.stringify(refused.json())).toContain(FLEXIBLE_PACK_OUT_MESSAGE);
    const g2 = await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      outcomeKey: 'proceed',
    });
    ok(g2, 422);
    expect(errors(g2).map((e) => e.path)).toContain(`/${FLEXIBLE_PACK_OUT_REQUIREMENT_KEY}`);

    ok(await putReview(qn, { packMethod: 'TRAY', unitsPerTray: 12 }));
    expect(await proceedMissing(qn)).not.toContain(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`));
  });

  it('changes nothing for a named pack-out', async () => {
    const qn = await inEngineering({ packagingType: 'BULK' });
    const item = (await detail(qn, 'Engineer')).engineering.items[0]!;
    expect(item.productFacts.map((f) => f.key)).not.toContain(FLEXIBLE_PACK_OUT_FACT_KEY);
    await engineered(qn);
    expect(await proceedMissing(qn)).not.toContain(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`));
  });
});

describe('FB-59: Engineering Other pack method or pallet', () => {
  it('needs the special-packaging note', async () => {
    const qn = await inEngineering({ packagingType: 'BULK' });
    const method = await putReview(qn, { packMethod: 'OTHER' });
    ok(method, 422);
    expect(errors(method)).toEqual([
      expect.objectContaining({
        path: '/specialPackagingNote',
        message: 'Say what the other pack method is in "Special packaging"',
      }),
    ]);
    const pallet = await putReview(qn, { palletType: 'OTHER' });
    ok(pallet, 422);
    expect(errors(pallet)[0]!.message).toBe('Say what the other pallet is in "Special packaging"');

    ok(await putReview(qn, { packMethod: 'OTHER', specialPackagingNote: 'Returnable tote' }));
    // Clearing the note while Other stays is refused; a listed choice needs no note.
    ok(await putReview(qn, { specialPackagingNote: null }), 422);
    ok(await putReview(qn, { packMethod: 'BULK', specialPackagingNote: null }));
  });
});
