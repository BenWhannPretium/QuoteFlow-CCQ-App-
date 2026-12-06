import {
  DEV_USER_HEADER,
  EngineeringDetail,
  IntakeDraft,
  MeResponse,
  MyHandoffsResponse,
  NotificationListResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
} from '@ccq/contracts';
import { type DbClient } from '@ccq/db';
import { listOpenInHandoffStage } from '@ccq/db/repos';
import { ROLES, permissionsForRoles, proposalCalendarDate, type Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addCapacityEvidence, signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, prepareModels } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-44 (Dec 4 feedback; N1204-25, N1204-26, N1204-27), through the API on a real Postgres.
 *
 * - B: GET /quotes/mine/handoffs, the KAM's quotes in Commit & Hand Off. `handoff.edit` through the
 *   policy: the KAM (own quotes only), the sales leader and Admin are allowed; every other role is
 *   refused. The list carries the stage's configured name, the award time, the NPI engineer and CSR
 *   (null = "not yet"), the promise date and the next step.
 * - C: approving capacity needs `capacity_signoff_min_evidence_per_item` evidence rows on every item
 *   (seeded 1); a block with its note needs none; 0 restores the rule before FB-44. The engineering
 *   view says why approving is refused (`capacityApproveBlockedReason`).
 * - A: each notice carries the target it opens (the same table the email link is built from).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-12-04T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};
const today = () => proposalCalendarDate(clock);

let free: string[] = [];

const persona = (key: string) => {
  const send = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      headers: { [DEV_USER_HEADER]: key },
      ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
    });
  return {
    get: (url: string) => send('GET', url),
    post: (url: string, body?: unknown) => send('POST', url, body),
    put: (url: string, body?: unknown) => send('PUT', url, body),
  };
};
const ids: Record<string, string> = {};
async function userId(key: string): Promise<string> {
  ids[key] ??= MeResponse.parse((await persona(key).get('/api/v1/me')).json()).user.id;
  return ids[key];
}
const decide = (qn: string, gate: string, body: Record<string, unknown>, by: string) =>
  persona(by).post(`/api/v1/quotes/${qn}/gates/${gate}/decisions`, body);
const ok = (res: { statusCode: number; body: string }, status = 201) =>
  expect(res.statusCode, res.body).toBe(status);
const errors = (res: { json: () => unknown }) =>
  (res.json() as { errors?: { path: string; code: string; message: string }[] }).errors ?? [];

async function prefill(sfOpportunityId: string) {
  const sf = SfOpportunityDetail.parse(
    (await persona('kam').get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`)).json(),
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
    productFamily: 'BOTTLE',
    components: ['CONTAINER'],
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    resin: 'HDPE',
    neckDiameter: '38',
    neckFinishType: '400',
    pcrLevel: '0',
    colorType: 'NATURAL',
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
  };
}

/** The product fields of `prefill`, which a quote with several items carries per item instead. */
const ITEM_FIELDS = [
  'productFamily',
  'components',
  'resin',
  'neckDiameter',
  'neckFinishType',
  'pcrLevel',
  'colorType',
  'heightMm',
  'widthOrDiameterMm',
  'depthMm',
  'gramWeightG',
  'packagingType',
  'estAnnualVolume',
  'productNeededBy',
  'containerSize',
  'standardDescription',
  'drawingStatus',
] as const;
const ITEM_KEY = (n: number) => `0193f2a0-0000-4000-8000-${String(4400 + n).padStart(12, '0')}`;

/** The intake for one opportunity: one product, or `items` products (FB-19) labelled 1..n. */
async function intake(sfOpportunityId: string, items = 1) {
  const data: Record<string, unknown> = await prefill(sfOpportunityId);
  if (items === 1) return data;
  const product = Object.fromEntries(ITEM_FIELDS.map((f) => [f, data[f]]));
  for (const f of ITEM_FIELDS) delete data[f];
  data.items = Array.from({ length: items }, (_, i) => ({
    ...product,
    key: ITEM_KEY(i + 1),
    label: `Bottle ${i + 1}`,
  }));
  return data;
}

/** Past G1, in Engineering & Capacity, with the engineer and the production scheduler assigned. */
async function inEngineering(kam = 'kam', items = 1) {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  const res = await persona(kam).post('/api/v1/quotes/drafts', { data: await intake(id, items) });
  ok(res);
  const sub = await persona(kam).post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  ok(await decide(qn, 'G1', { outcomeKey: 'advance' }, 'sales-leader'));
  ok(
    await persona('eng-lead').post(`/api/v1/quotes/${qn}/assignment`, {
      engineerId: await userId('engineer'),
      schedulerId: await userId('production-scheduler'),
    }),
    200,
  );
  ok(
    await persona('eng-lead').put(`/api/v1/quotes/${qn}/eng-review`, {
      processType: 'EBM',
      machineType: 'EBM',
      plantCode: 'AURORA',
      cavitation: 8,
      cycleTimeS: 14.5,
      prelimCapitalUsd: 0,
    }),
    200,
  );
  return qn;
}

/** Awarded by the customer (G5): in Commit & Hand Off. */
async function inCommit(kam = 'kam') {
  const qn = await inEngineering(kam);
  await signOffCapacity(app, qn);
  ok(await decide(qn, 'G2', { outcomeKey: 'proceed' }, 'eng-lead'));
  tick();
  await prepareModels(app, qn);
  ok(
    await persona('pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      erfRefs: ['ERF26-213'],
      costingCompleted: true,
    }),
    200,
  );
  ok(
    await persona('pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
      capitalReadiness: 'pre_approved',
    }),
    200,
  );
  ok(await decide(qn, 'G3', { outcomeKey: 'submit' }, 'pricing-lead'));
  tick();
  ok(
    await persona(kam).put(`/api/v1/quotes/${qn}/terms`, {
      termsPaymentTermsCode: 'NET_30',
      termsToolingCommitment: false,
      checked: true,
    }),
    200,
  );
  await confirmCapitalTerms(app, qn);
  ok(await decide(qn, 'G4', { outcomeKey: 'approve' }, 'approver'));
  tick();
  ok(await decide(qn, 'G5', { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: today() }, kam));
  tick();
  return qn;
}

const handoffs = async (who: string) => {
  const res = await persona(who).get('/api/v1/quotes/mine/handoffs');
  ok(res, 200);
  return MyHandoffsResponse.parse(res.json());
};

const engineering = async (qn: string, by = 'production-scheduler') => {
  const res = await persona(by).get(`/api/v1/quotes/${qn}`);
  ok(res, 200);
  return EngineeringDetail.parse(QuoteDetail.parse(res.json()).engineering);
};
const signOff = (qn: string, body: Record<string, unknown>) =>
  persona('production-scheduler').put(`/api/v1/quotes/${qn}/capacity-signoff`, body);

async function setMinEvidence(value: number) {
  await db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb
        where key = 'capacity_signoff_min_evidence_per_item'`,
  );
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb44');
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
  expect(free.length).toBeGreaterThanOrEqual(9);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('FB-44 B: the Commit & Hand Off list (N1204-26)', () => {
  let mine: string;
  let other: string;
  beforeAll(async () => {
    mine = await inCommit('kam');
    // Another KAM's quote: made the same way, then handed to the owner-scoped KAM persona (whose own
    // Salesforce opportunities are not in the free pool).
    other = await inCommit('kam');
    await db.db.execute(
      sql`update quote set kam_user_id = ${await userId('kam-owner')} where quote_number = ${other}`,
    );
  }, 240_000);

  it('allows the roles holding handoff.edit and refuses every other role', async () => {
    // The seeded matrix: handoff.edit is the KAM's (own quotes), the sales leader's and Admin's.
    const expected = (role: Role) => permissionsForRoles([role]).includes('handoff.edit');
    expect(ROLES.filter(expected).sort()).toEqual(['Admin', 'KAM', 'SalesLeader']);
    for (const role of ROLES) {
      const res = await asRole(app, role).get('/api/v1/quotes/mine/handoffs');
      expect(res.statusCode, `${role}: ${res.body}`).toBe(expected(role) ? 200 : 403);
    }
    // No persona header: refused before the policy.
    const anon = await app.inject({ method: 'GET', url: '/api/v1/quotes/mine/handoffs' });
    expect(anon.statusCode).toBe(401);
  });

  it('narrows a KAM’s list in SQL, before the list’s cap; unnarrowed for the others', async () => {
    const kamId = await userId('kam');
    const narrowed = await listOpenInHandoffStage(db.db, 'COMMIT_HANDOFF', kamId);
    expect(narrowed.map((r) => r.quote.quoteNumber)).toContain(mine);
    expect(narrowed.every((r) => r.quote.kamUserId === kamId)).toBe(true);
    const all = (await listOpenInHandoffStage(db.db, 'COMMIT_HANDOFF')).map(
      (r) => r.quote.quoteNumber,
    );
    expect(all).toEqual(expect.arrayContaining([mine, other]));
  });

  it('a KAM sees only their own quotes; the sales leader and Admin see every one', async () => {
    const kam = (await handoffs('kam')).items.map((i) => i.quoteNumber);
    expect(kam).toContain(mine);
    expect(kam).not.toContain(other);
    const owner = (await handoffs('kam-owner')).items.map((i) => i.quoteNumber);
    expect(owner).toContain(other);
    expect(owner).not.toContain(mine);
    for (const who of ['sales-leader', 'admin']) {
      const all = (await handoffs(who)).items.map((i) => i.quoteNumber);
      expect(all, who).toEqual(expect.arrayContaining([mine, other]));
    }
  });

  it('each row says when it was awarded, who has the hand-off (or nobody yet), and the next step', async () => {
    const row = (await handoffs('kam')).items.find((i) => i.quoteNumber === mine)!;
    expect(row).toMatchObject({
      stageKey: 'COMMIT_HANDOFF',
      kamUserId: await userId('kam'),
      npiEngineerName: null,
      csrName: null,
      promiseDate: null,
      handoffCompletedAt: null,
    });
    expect(row.awardedAt).not.toBeNull();
    expect(Date.parse(row.awardedAt!)).toBeLessThanOrEqual(clock.getTime());
    expect(row.nextStep).toMatch(/\S/);
    expect(row.customerName).toMatch(/\S/);
  });

  it('carries the stage name from the stage config, not a fixed one', async () => {
    expect((await handoffs('kam')).stageLabel).toBe('Commit & Hand Off');
    await db.db.execute(
      sql`update stage_definition set label = 'Stage six, renamed' where key = 'COMMIT_HANDOFF'`,
    );
    try {
      expect((await handoffs('kam')).stageLabel).toBe('Stage six, renamed');
    } finally {
      await db.db.execute(
        sql`update stage_definition set label = 'Commit & Hand Off' where key = 'COMMIT_HANDOFF'`,
      );
    }
  });

  it('lists only open quotes in the stage (one still in Engineering is not there)', async () => {
    const early = await inEngineering('kam');
    const list = (await handoffs('kam')).items;
    expect(list.map((i) => i.quoteNumber)).not.toContain(early);
    expect(list.every((i) => i.stageKey === 'COMMIT_HANDOFF' && i.status !== 'closed')).toBe(true);
  });
});

describe('FB-44 C: capacity is approved only with evidence (N1204-27)', () => {
  it('the setting is seeded 1 and provisional', async () => {
    const [row] = await db.db.execute<{ value: unknown; provisional: boolean }>(
      sql`select value, provisional from app_setting
          where key = 'capacity_signoff_min_evidence_per_item'`,
    );
    expect(row).toEqual({ value: 1, provisional: true });
  });

  it('refuses the approval without evidence, says why on the card, and allows it once a row exists', async () => {
    const qn = await inEngineering();
    expect((await engineering(qn)).capacityApproveBlockedReason).toBe(
      'Add capacity evidence before signing off.',
    );
    const refused = await signOff(qn, { status: 'approved' });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(errors(refused)).toEqual([
      expect.objectContaining({
        code: 'CAPACITY_EVIDENCE_REQUIRED',
        message: 'Add capacity evidence before signing off.',
      }),
    ]);
    expect((await engineering(qn)).capacitySignoff.status).toBeNull();

    await addCapacityEvidence(app, qn);
    expect((await engineering(qn)).capacityApproveBlockedReason).toBeNull();
    ok(await signOff(qn, { status: 'approved' }), 200);
    expect((await engineering(qn)).capacitySignoff.status).toBe('approved');
  });

  it('on two items, refuses until each has evidence and names the item still without', async () => {
    const qn = await inEngineering('kam', 2);
    const eng = await engineering(qn);
    expect(eng.items).toHaveLength(2);
    // Evidence on the first item only.
    ok(
      await persona('production-scheduler').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
        itemId: eng.items[0]!.id,
        rows: [
          {
            site: 'AURORA',
            lineAsset: 'Line 1',
            assumedEffectivenessPct: 70,
            cycleTimeS: 14.5,
            utilizationBeforePct: 50,
            analysisDate: '2026-11-14',
            analystId: await userId('production-scheduler'),
          },
        ],
      }),
      200,
    );
    const reason = 'Add capacity evidence for Item 2 before signing off.';
    expect((await engineering(qn)).capacityApproveBlockedReason).toBe(reason);
    const refused = await signOff(qn, { status: 'approved' });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(errors(refused)).toEqual([
      expect.objectContaining({ code: 'CAPACITY_EVIDENCE_REQUIRED', message: reason }),
    ]);

    // The second item's evidence (the helper fills only items with none), then approve.
    await addCapacityEvidence(app, qn);
    expect((await engineering(qn)).capacityApproveBlockedReason).toBeNull();
    ok(await signOff(qn, { status: 'approved' }), 200);
    expect((await engineering(qn)).capacitySignoff.status).toBe('approved');
  });

  it('a block with its note needs no evidence', async () => {
    const qn = await inEngineering();
    ok(await signOff(qn, { status: 'blocked', note: 'Line 4 is full until June' }), 200);
  });

  it('a minimum of 2 needs two rows', async () => {
    const qn = await inEngineering();
    await addCapacityEvidence(app, qn);
    await setMinEvidence(2);
    try {
      expect((await engineering(qn)).capacityApproveBlockedReason).toBe(
        'Add at least 2 rows of capacity evidence before signing off.',
      );
      expect((await signOff(qn, { status: 'approved' })).statusCode).toBe(422);
    } finally {
      await setMinEvidence(1);
    }
  });

  it('0 behaves as before FB-44: approved with no evidence', async () => {
    const qn = await inEngineering();
    await setMinEvidence(0);
    try {
      expect((await engineering(qn)).capacityApproveBlockedReason).toBeNull();
      ok(await signOff(qn, { status: 'approved' }), 200);
      expect((await engineering(qn)).capacitySignoff.status).toBe('approved');
    } finally {
      await setMinEvidence(1);
    }
  });
});

describe('FB-44 A: each notice says where it opens (N1204-25)', () => {
  it('the scheduler’s "capacity assigned" notice opens the capacity evidence', async () => {
    const qn = await inEngineering();
    const res = await persona('production-scheduler').get('/api/v1/notifications');
    ok(res, 200);
    const notice = NotificationListResponse.parse(res.json()).items.find(
      (n) => n.quoteNumber === qn && n.type === 'quote.capacity_assigned',
    );
    expect(notice?.target).toEqual({ kind: 'quote', tab: 'capacity', anchor: 'capacity-evidence' });
  });
});
