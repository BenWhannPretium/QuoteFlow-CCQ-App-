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
import { ROLES, type Role } from '@ccq/domain';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-45 (N1208-01, N1208-21; decided 2026-12-09): the budgetary capital estimate is no longer typed. Every
 * save of an item's cost estimate (`PUT /quotes/:qn/eng-review` carrying `costLines`) writes
 * `eng_review.prelim_capital_usd` from the lines and `app_setting.budgetary_capital_basis`, in the same
 * transaction, audited, and rescores the quote. Synthetic figures only.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-10T15:00:00Z');

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};
const as = (role: Role) => asRole(app, role);
const ids: Partial<Record<Role, string>> = {};
async function userId(role: Role): Promise<string> {
  ids[role] ??= MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;
  return ids[role];
}
const ok = (res: { statusCode: number; body: string }, status = 200) =>
  expect(res.statusCode, res.body).toBe(status);
const putReview = (qn: string, body: Record<string, unknown>, role: Role = 'EngLead') =>
  as(role).put(`/api/v1/quotes/${qn}/eng-review`, body);
const detail = async (qn: string, role: Role = 'EngLead') => {
  const res = await as(role).get(`/api/v1/quotes/${qn}`);
  ok(res);
  return QuoteDetail.parse(res.json());
};
const figure = async (qn: string) => (await detail(qn)).engineering.review.prelimCapitalUsd;
const g2Missing = async (qn: string) =>
  (await detail(qn)).availableActions
    .find((a) => a.outcomeKey === 'proceed')!
    .missing.map((m) => m.field);
const setSetting = (key: string, value: unknown) =>
  db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );

const KEY = (n: number) => `0193f2a0-0000-4000-8000-${String(n).padStart(12, '0')}`;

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
    quoteNeededBy: '2026-12-15',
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
  // FB-48: Natural is retired; an uncoloured item submits no colour.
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

/** A quote in Engineering Review, past G1. */
async function inEngineering(items: IntakeItemData[] = [item(KEY(1))]) {
  const res = await as('KAM').post('/api/v1/quotes/drafts', {
    data: { ...(await request(nextFree())), items },
  });
  ok(res, 201);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub, 201);
  const { quoteNumber: qn, quoteId } = SubmitIntakeResponse.parse(sub.json());
  ok(
    await as('SalesLeader').post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      outcomeKey: 'advance',
    }),
    201,
  );
  return { qn, quoteId };
}

const capitalAudits = async (quoteId: string) =>
  (
    await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(eq(schema.auditEvent.quoteId, quoteId), eq(schema.auditEvent.entity, 'eng_review')),
      )
      .orderBy(schema.auditEvent.at, schema.auditEvent.id)
  ).filter((a) => (a.after as { source?: string } | null)?.source === 'cost_estimate');

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb45_budgetary_capital');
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
  expect(free.length).toBeGreaterThanOrEqual(8);
}, 180_000);
afterAll(async () => {
  await app.close();
});

describe('FB-45: the server writes the budgetary capital estimate from the cost lines', () => {
  it('a save of the cost lines writes the project total in the same request, audited, and rescores the quote', async () => {
    const { qn, quoteId } = await inEngineering();
    const before = await detail(qn);
    expect(before.engineering.review.prelimCapitalUsd).toBeNull();
    expect(before.priority.unknowns).toContain('capital_exposure');

    // Molds and freight are customer funded; under project_total (the seed) they are included.
    const res = await putReview(qn, {
      costLines: [
        { lineKey: 'molds', amountUsd: 40_000 },
        { lineKey: 'unit_mold', amountUsd: 12_500.5 },
      ],
    });
    ok(res);
    expect(await figure(qn)).toBe(52_500.5);
    const after = await detail(qn);
    expect(after.priority.unknowns).not.toContain('capital_exposure');

    // A second save changes the figure again; a save that leaves the lines as they are writes nothing.
    ok(await putReview(qn, { costLines: [{ lineKey: 'unit_mold', amountUsd: null }] }));
    expect(await figure(qn)).toBe(40_000);
    ok(await putReview(qn, { costLines: [{ lineKey: 'molds', amountUsd: 40_000 }] }));

    const audits = await capitalAudits(quoteId);
    expect(audits.map((a) => [a.before, a.after])).toEqual([
      [
        { prelimCapitalUsd: null },
        expect.objectContaining({
          prelimCapitalUsd: 52_500.5,
          source: 'cost_estimate',
          basis: 'project_total',
        }),
      ],
      [{ prelimCapitalUsd: 52_500.5 }, expect.objectContaining({ prelimCapitalUsd: 40_000 })],
    ]);
    // The timeline names the fields only, never the figure.
    const events = await db.db
      .select()
      .from(schema.activityEvent)
      .where(
        and(
          eq(schema.activityEvent.quoteId, quoteId),
          eq(schema.activityEvent.type, 'eng_review_updated'),
        ),
      );
    expect(events.map((e) => e.payload)).toEqual([
      { fields: ['costLines', 'prelimCapitalUsd'] },
      { fields: ['costLines', 'prelimCapitalUsd'] },
    ]);
  });

  it('a blank save writes $0 and clears the G2 requirement; never saved stays null and blocks a G2 Advance', async () => {
    const { qn } = await inEngineering();
    // The solution alone (no cost lines key) is not a save of the cost estimate.
    ok(
      await putReview(qn, {
        processType: 'EBM',
        machineType: 'EBM',
        plantCode: 'AURORA',
        cavitation: 8,
        cycleTimeS: 14.5,
        moldLeadTime: '12 weeks',
      }),
    );
    expect(await figure(qn)).toBeNull();
    expect(await g2Missing(qn)).toContain('prelim_capital_usd');
    const refused = await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      outcomeKey: 'proceed',
    });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('Save the cost estimate');

    // "No capital or tooling needed": the cost estimate saved with every line blank.
    ok(await putReview(qn, { costLines: [] }));
    expect(await figure(qn)).toBe(0);
    const missing = await g2Missing(qn);
    expect(missing).not.toContain('prelim_capital_usd');
    // $0 is no capital: the equipment BOM is not asked for.
    expect(missing).not.toContain('eng_capital_needed,equipment_bom_on_file');

    // Clearing every line after amounts were saved also comes back to $0.
    ok(await putReview(qn, { costLines: [{ lineKey: 'blow_molders', amountUsd: 300_000 }] }));
    expect(await figure(qn)).toBe(300_000);
    expect(await g2Missing(qn)).toContain('eng_capital_needed,equipment_bom_on_file');
    ok(await putReview(qn, { costLines: [{ lineKey: 'blow_molders', amountUsd: null }] }));
    expect(await figure(qn)).toBe(0);
  });

  it('refuses a typed figure (a stale client is told, not silently ignored)', async () => {
    const { qn } = await inEngineering();
    const typed = await putReview(qn, { prelimCapitalUsd: 250_000, cavitation: 4 });
    expect(typed.statusCode).toBe(400);
    expect(typed.body).toContain('prelimCapitalUsd');
    const d = await detail(qn);
    expect(d.engineering.review.prelimCapitalUsd).toBeNull();
    expect(d.engineering.review.cavitation).toBeNull();
  });

  it('net_cost leaves customer-funded lines out, and a basis change applies at the next save', async () => {
    const { qn } = await inEngineering();
    const lines = [
      { lineKey: 'molds', amountUsd: 40_000 },
      { lineKey: 'unit_mold', amountUsd: 5_000 },
    ];
    ok(await putReview(qn, { costLines: lines }));
    expect(await figure(qn)).toBe(45_000);
    await setSetting('budgetary_capital_basis', 'net_cost');
    try {
      // Not until the cost estimate is saved again.
      expect(await figure(qn)).toBe(45_000);
      ok(await putReview(qn, { costLines: [{ lineKey: 'unit_mold', amountUsd: 6_000 }] }));
      expect(await figure(qn)).toBe(6_000);
      // Every line customer funded: $0 to Pretium.
      ok(await putReview(qn, { costLines: [{ lineKey: 'unit_mold', amountUsd: null }] }));
      expect(await figure(qn)).toBe(0);
    } finally {
      await setSetting('budgetary_capital_basis', 'project_total');
    }
  });

  it('each item writes its own figure; the quote list and the score read the sum', async () => {
    const { qn } = await inEngineering([
      item(KEY(1)),
      item(KEY(2), { label: '24 oz bottle', containerSize: '24 oz' }),
    ]);
    const [one, two] = (await detail(qn)).engineering.items;
    ok(
      await putReview(qn, {
        itemId: one!.id,
        costLines: [{ lineKey: 'unit_mold', amountUsd: 30_000 }],
      }),
    );
    ok(await putReview(qn, { itemId: two!.id, costLines: [] }));
    const eng = (await detail(qn)).engineering;
    expect(eng.items.map((i) => i.review.prelimCapitalUsd)).toEqual([30_000, 0]);
    const list = await as('EngLead').get(`/api/v1/quotes?pageSize=200&stage=ENG_REVIEW`);
    ok(list);
    const row = list
      .json<{
        items: {
          quoteNumber: string;
          commercial: { prelimCapitalUsd: number | null };
          priority: { breakdown: { key: string; raw: unknown }[] };
        }[];
      }>()
      .items.find((r) => r.quoteNumber === qn)!;
    // The list reads the sum of the items' figures, and so does the score's capital exposure.
    expect(row.commercial.prelimCapitalUsd).toBe(30_000);
    expect(row.priority.breakdown.find((b) => b.key === 'capital_exposure')?.raw).toBe(30_000);
  });

  it('an earlier typed figure with no cost lines is kept until the cost estimate is saved', async () => {
    const { qn, quoteId } = await inEngineering();
    // Before FB-45 the figure was typed. The solution save creates the item's review row.
    ok(await putReview(qn, { cavitation: 8 }));
    await db.db
      .update(schema.engReview)
      .set({ prelimCapitalUsd: 175_000 })
      .where(eq(schema.engReview.quoteId, quoteId));
    ok(await putReview(qn, { cavitation: 6, moldLeadTime: '10 weeks' }));
    expect(await figure(qn)).toBe(175_000);
    ok(await putReview(qn, { costLines: [{ lineKey: 'head_tooling', amountUsd: 9_000 }] }));
    expect(await figure(qn)).toBe(9_000);
  });

  it('allowed and denied for every role; Finance (FB-42) still reads no capital figure', async () => {
    const { qn } = await inEngineering();
    ok(
      await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, {
        engineerId: await userId('Engineer'),
        schedulerId: await userId('ProductionScheduler'),
      }),
    );
    // A figure every reader can see before the loop (the roles run in ROLES order).
    ok(await putReview(qn, { costLines: [{ lineKey: 'unit_mold', amountUsd: 500 }] }));
    let n = 1;
    for (const role of ROLES) {
      const amount = 1_000 * n++;
      const res = await putReview(
        qn,
        { costLines: [{ lineKey: 'unit_mold', amountUsd: amount }] },
        role,
      );
      if (role === 'EngLead' || role === 'Engineer') {
        expect(res.statusCode, `${role}: ${res.body}`).toBe(200);
        expect(await figure(qn), role).toBe(amount);
      } else {
        expect(res.statusCode, `${role}: ${res.body}`).toBe(403);
        expect(await figure(qn), role).not.toBe(amount);
      }
      const read = await as(role).get(`/api/v1/quotes/${qn}`);
      if (read.statusCode !== 200) continue;
      const body = read.json<{ engineering: { review: Record<string, unknown> } }>();
      if (role === 'Finance') {
        expect(body.engineering.review, role).not.toHaveProperty('prelimCapitalUsd');
        expect(JSON.stringify(body), role).not.toContain('prelimCapitalUsd');
      } else {
        expect(body.engineering.review.prelimCapitalUsd, role).toEqual(expect.any(Number));
      }
    }
  });
});
