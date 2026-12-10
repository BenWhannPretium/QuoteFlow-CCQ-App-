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

import { signOffCapacity } from './capacity-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-46 (N1208-02 to N1208-06, Dec 8 walkthroughs). Two optional solution fields per item, neither required
 * by a gate rule: the color letdown ratio (`colorLetdownPct`, 0 to 100 %, two decimals) and the like item
 * Engineering reviewed (`likeItemNote`, limited by `app_setting.eng_like_item_max_length`, seed 300). Both
 * are audited, on the timeline, and read back by every role that reads the quote (not commercial). The
 * Resin list offers MDPE through config; intake accepts it and the engineer suggestion treats it as a
 * polyolefin. Synthetic data only.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-10T16:00:00Z');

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

const reviewAudits = async (quoteId: string) =>
  (
    await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(eq(schema.auditEvent.quoteId, quoteId), eq(schema.auditEvent.entity, 'eng_review')),
      )
      .orderBy(schema.auditEvent.at, schema.auditEvent.id)
  ).map((a) => ({
    before: a.before as Record<string, unknown>,
    after: a.after as Record<string, unknown>,
  }));

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb46_engineering_fields');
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
}, 180_000);
afterAll(async () => {
  await app.close();
});

describe('FB-46: color letdown and like item on the engineering solution', () => {
  it('both save, are audited, on the timeline and read back; blank is null, never 0', async () => {
    const { qn, quoteId } = await inEngineering();
    const before = await detail(qn);
    expect(before.engineering.review).toMatchObject({ colorLetdownPct: null, likeItemNote: null });

    ok(
      await putReview(qn, {
        colorLetdownPct: 4.5,
        likeItemNote: '  Bottle 1234, 16 oz Boston round  ',
      }),
    );
    expect((await detail(qn)).engineering.review).toMatchObject({
      colorLetdownPct: 4.5,
      likeItemNote: 'Bottle 1234, 16 oz Boston round',
    });
    const audits = await reviewAudits(quoteId);
    expect(audits.at(-1)!.before).toMatchObject({ colorLetdownPct: null, likeItemNote: null });
    expect(audits.at(-1)!.after).toMatchObject({
      colorLetdownPct: 4.5,
      likeItemNote: 'Bottle 1234, 16 oz Boston round',
    });
    const timeline = await db.db
      .select()
      .from(schema.activityEvent)
      .where(eq(schema.activityEvent.quoteId, quoteId));
    expect(
      timeline.some((e) =>
        ((e.payload as { fields?: string[] } | null)?.fields ?? []).includes('colorLetdownPct'),
      ),
    ).toBe(true);

    // Cleared: back to null (a blank note is no note).
    ok(await putReview(qn, { colorLetdownPct: null, likeItemNote: '   ' }));
    expect((await detail(qn)).engineering.review).toMatchObject({
      colorLetdownPct: null,
      likeItemNote: null,
    });
  });

  it('refuses a letdown out of range or with more than two decimals', async () => {
    const { qn } = await inEngineering();
    for (const bad of [-0.01, 100.01, 1.234]) {
      const res = await putReview(qn, { colorLetdownPct: bad });
      expect(res.statusCode, String(bad)).toBe(400);
    }
    ok(await putReview(qn, { colorLetdownPct: 100 }));
    ok(await putReview(qn, { colorLetdownPct: 0 }));
    expect((await detail(qn)).engineering.review.colorLetdownPct).toBe(0);
  });

  it('measures the like-item note against the setting, not a fixed number', async () => {
    const { qn } = await inEngineering();
    const long = 'x'.repeat(301);
    const refused = await putReview(qn, { likeItemNote: long });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('Keep it to 300 characters');
    await setSetting('eng_like_item_max_length', 400);
    try {
      ok(await putReview(qn, { likeItemNote: long }));
      await setSetting('eng_like_item_max_length', 40);
      const short = await putReview(qn, { likeItemNote: 'y'.repeat(41) });
      expect(short.statusCode).toBe(422);
      expect(short.body).toContain('Keep it to 40 characters');
    } finally {
      await setSetting('eng_like_item_max_length', 300);
    }
    // The contract's cap (the column's) applies whatever the setting says.
    expect((await putReview(qn, { likeItemNote: 'z'.repeat(2001) })).statusCode).toBe(400);
  });

  it('every role that reads the quote reads both; only EngLead and Engineer may write them', async () => {
    const { qn } = await inEngineering();
    ok(await putReview(qn, { colorLetdownPct: 2.25, likeItemNote: 'Like item A' }));
    // An Engineer writes only a quote assigned to them (the existing rule; nothing new here).
    expect((await putReview(qn, { colorLetdownPct: 3 }, 'Engineer')).statusCode).toBe(403);
    ok(
      await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, {
        engineerId: await userId('Engineer'),
      }),
    );
    for (const role of ROLES) {
      const write = await putReview(qn, { colorLetdownPct: 3 }, role);
      if (role === 'EngLead' || role === 'Engineer') {
        expect(write.statusCode, role).toBe(200);
        ok(await putReview(qn, { colorLetdownPct: 2.25 }));
      } else {
        expect(write.statusCode, role).toBe(403);
      }
      const read = await as(role).get(`/api/v1/quotes/${qn}`);
      if (read.statusCode !== 200) continue;
      const review = read.json<{ engineering: { review: Record<string, unknown> } }>().engineering
        .review;
      expect(review, role).toMatchObject({ colorLetdownPct: 2.25, likeItemNote: 'Like item A' });
    }
  });

  it('a quote with both blank advances G2 exactly as before (no new required field)', async () => {
    const { qn } = await inEngineering();
    ok(
      await putReview(qn, {
        processType: 'EBM',
        machineType: 'EBM',
        plantCode: 'AURORA',
        cavitation: 8,
        cycleTimeS: 14.5,
        costLines: [],
      }),
    );
    ok(
      await as('EngLead').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
        rows: [
          {
            site: 'AURORA',
            assumedEffectivenessPct: 70,
            cycleTimeS: 14.5,
            utilizationBeforePct: 62,
            analysisDate: '2026-10-26',
            analystId: await userId('Engineer'),
          },
        ],
      }),
    );
    await signOffCapacity(app, qn);
    const missing = (await detail(qn)).availableActions.find(
      (a) => a.gateKey === 'G2' && a.outcomeKey === 'proceed',
    )!.missing;
    expect(missing).toEqual([]);
    ok(
      await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
        outcomeKey: 'proceed',
      }),
      201,
    );
    expect((await detail(qn)).engineering.review).toMatchObject({
      colorLetdownPct: null,
      likeItemNote: null,
    });
  });
});

describe('FB-46: MDPE on the Resin list', () => {
  it('the public config offers MDPE, provisional; an intake with MDPE submits; Engineering reads its label', async () => {
    const config = (await as('KAM').get('/api/v1/config/public')).json<{
      valueLists: { resin?: { code: string; label: string }[] };
    }>();
    expect(config.valueLists.resin?.map((e) => e.code)).toContain('MDPE');
    const [row] = await db.db
      .select()
      .from(schema.valueList)
      .where(and(eq(schema.valueList.listKey, 'resin'), eq(schema.valueList.code, 'MDPE')));
    expect(row).toMatchObject({
      label: 'MDPE (HDPE / LDPE blend)',
      active: true,
      provisional: true,
    });
    expect(row!.approvedAt).toBeNull();

    // No resin grade asked (as for HDPE); the quote reads the label wherever it shows the resin.
    const { qn } = await inEngineering([
      item(KEY(7), { resin: 'MDPE', standardDescription: '16 oz Bottle, MDPE' }),
    ]);
    const d = await detail(qn);
    expect(d.items[0]).toMatchObject({ resin: 'MDPE', resinLabel: 'MDPE (HDPE / LDPE blend)' });
    // The engineer suggestion's polyolefin fallback covers MDPE (domain test fb06.test.ts and the
    // migration test); here the stored setting carries it too.
    const [rules] = await db.db
      .select()
      .from(schema.appSetting)
      .where(eq(schema.appSetting.key, 'engineering_assignment_rules'));
    expect(JSON.stringify(rules!.value)).toContain('MDPE');
  });
});
