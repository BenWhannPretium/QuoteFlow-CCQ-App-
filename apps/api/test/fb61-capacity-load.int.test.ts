import {
  CapacityLoadResponse,
  IntakeDraft,
  MeResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import type { Role } from '@ccq/domain';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-61 (N1210-09, N1210-24) on a real Postgres: "Capacity by line" groups the capacity rows of open
 * quotes by site and the line typed (case and extra spaces ignored), totals the allocated volume, leaves
 * out closed quotes, pages the groups, and the CSV is audited as an export. Synthetic quotes from the seed
 * may have capacity rows too, so every assertion filters on this file's line names ("FB61 …").
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};
const as = (role: Role) => asRole(app, role);
const ok = (res: { statusCode: number; body: string }, status = 200) =>
  expect(res.statusCode, res.body).toBe(status);

async function engineered(rows: { site: string; lineAsset: string | null; volume: number }[]) {
  const sfOpportunityId = nextFree();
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
  const draft = await as('KAM').post('/api/v1/quotes/drafts', {
    data: {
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
      productFamily: 'BOTTLE',
      components: ['CONTAINER'],
      market: 'FOOD',
      subMarket: 'FOOD_SNACKS',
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
      estAnnualRevenue: 150_000,
      quoteNeededBy: '2027-01-15',
      productNeededBy: '2027-03-01',
      containerSize: '16 oz',
      standardDescription: '16 oz Bottle, HDPE',
      drawingStatus: 'HAVE_DRAWING',
    },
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
  const [item] = await db.db
    .select()
    .from(schema.quoteItem)
    .where(eq(schema.quoteItem.quoteId, quoteId))
    .orderBy(asc(schema.quoteItem.itemNo));
  ok(
    await as('EngLead').put(`/api/v1/quotes/${qn}/eng-review`, {
      itemId: item!.id,
      plantCode: rows[0]!.site,
      machineType: 'EBM',
      processType: 'EBM',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: [],
    }),
  );
  const analystId = MeResponse.parse((await as('Engineer').get('/api/v1/me')).json()).user.id;
  ok(
    await as('EngLead').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      itemId: item!.id,
      rows: rows.map((r) => ({
        site: r.site,
        lineAsset: r.lineAsset,
        assumedEffectivenessPct: 70,
        cycleTimeS: 14.5,
        utilizationBeforePct: 62,
        allocatedAnnualVolume: r.volume,
        analysisDate: '2026-12-10',
        analystId,
      })),
    }),
  );
  return qn;
}

const load = async (role: Role, query: string) => {
  const res = await as(role).get(`/api/v1/capacity/load?${query}`);
  ok(res);
  return CapacityLoadResponse.parse(res.json());
};

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb61_capacity_load');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), { db });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
}, 120_000);
afterAll(async () => {
  await app.close();
});

let q1: string;
let q2: string;
let q3: string;
let q4: string;

describe('FB-61 capacity by line', () => {
  it('setup: four engineered quotes on two sites', async () => {
    q1 = await engineered([{ site: 'AURORA', lineAsset: 'FB61 Line 4', volume: 300_000 }]);
    q2 = await engineered([{ site: 'AURORA', lineAsset: '  fb61   LINE 4 ', volume: 200_000 }]);
    q3 = await engineered([
      { site: 'AURORA', lineAsset: 'FB61 Line 7', volume: 100_000 },
      { site: 'BETHLEHEM', lineAsset: 'FB61 Line 4', volume: 50_000 },
    ]);
    q4 = await engineered([{ site: 'AURORA', lineAsset: 'FB61 Line 4', volume: 999_000 }]);
  }, 120_000);

  it('groups by site then line (case and spaces ignored), with totals; a closed quote drops out', async () => {
    ok(
      await as('EngLead').post(`/api/v1/quotes/${q4}/gates/G2/decisions`, {
        outcomeKey: 'stop',
        reasonCode: 'not_strategic',
        note: 'No line fits',
      }),
      201,
    );
    const res = await load('EngLead', 'line=fb61&pageSize=100');
    expect(res.caveat).toMatch(/two spellings are two lines/);
    const groups = res.groups.map((g) => ({
      site: g.site,
      line: g.lineKey,
      quotes: g.rows.map((r) => r.quoteNumber).sort(),
      count: g.quoteCount,
      total: g.totalAllocatedVolume,
    }));
    expect(groups).toEqual([
      { site: 'AURORA', line: 'fb61 line 4', quotes: [q1, q2].sort(), count: 2, total: 500_000 },
      { site: 'AURORA', line: 'fb61 line 7', quotes: [q3], count: 1, total: 100_000 },
      { site: 'BETHLEHEM', line: 'fb61 line 4', quotes: [q3], count: 1, total: 50_000 },
    ]);
    const row = res.groups[0]!.rows.find((r) => r.quoteNumber === q2)!;
    expect(row).toMatchObject({
      lineAsset: 'fb61   LINE 4',
      utilizationBeforePct: 62,
      allocatedAnnualVolume: 200_000,
      signoff: 'pending',
    });
    expect(row.utilizationAfterPct).not.toBeNull();
  });

  it('filters by site, and pages the groups', async () => {
    const beth = await load('Engineer', 'line=fb61&site=BETHLEHEM');
    expect(beth.groups.map((g) => g.site)).toEqual(['BETHLEHEM']);
    const p1 = await load('Leadership', 'line=fb61&pageSize=1&page=1');
    const p2 = await load('Leadership', 'line=fb61&pageSize=1&page=2');
    expect(p1.totalGroups).toBe(3);
    expect(p1.groups).toHaveLength(1);
    expect(`${p1.groups[0]!.site}/${p1.groups[0]!.lineKey}`).not.toBe(
      `${p2.groups[0]!.site}/${p2.groups[0]!.lineKey}`,
    );
  });

  it('"my sign-offs only" keeps the quotes the caller schedules', async () => {
    const me = MeResponse.parse((await as('ProductionScheduler').get('/api/v1/me')).json()).user.id;
    await db.db.execute(
      sql`update quote set assigned_scheduler_id = ${me} where quote_number = ${q1}`,
    );
    const mine = await load('ProductionScheduler', 'line=fb61&mine=true');
    expect(mine.groups.flatMap((g) => g.rows.map((r) => r.quoteNumber))).toEqual([q1]);
  });

  it('Finance, the KAM and Pricing are refused', async () => {
    for (const role of ['Finance', 'KAM', 'Pricing'] as Role[]) {
      expect((await as(role).get('/api/v1/capacity/load')).statusCode, role).toBe(403);
      expect((await as(role).get('/api/v1/capacity/load.csv')).statusCode, role).toBe(403);
    }
  });

  it('the CSV export has a line per row with the group totals, and is audited', async () => {
    const res = await as('EngLead').get('/api/v1/capacity/load.csv?line=fb61');
    ok(res);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const lines = res.body.trim().split('\r\n');
    expect(lines[0]).toMatch(/^"site","line","line_as_typed","quote_number"/);
    expect(lines).toHaveLength(1 + 4);
    expect(lines.some((l) => l.includes(q2) && l.includes('500000'))).toBe(true);
    const audits = [
      ...(await db.db.execute<{ after: Record<string, unknown> }>(sql`
        select after from audit_event where action = 'export' and entity = 'capacity_evidence'
          and after->>'view' = 'capacity_load'`)),
    ];
    expect(audits).toHaveLength(1);
    expect(audits[0]!.after).toMatchObject({ rows: 4, groups: 3, filters: { line: 'fb61' } });
  });
});
