import {
  DEV_USER_HEADER,
  HandoffResponse,
  IntakeDraft,
  MeResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { proposalCalendarDate } from '@ccq/domain';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, prepareModels } from './model-helpers';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-39 (N1203-13; Danielle Leu, Bailey Schmitt; provisional): the promise date on the hand-off card,
 * through the API on a real Postgres. Saved on its own route (PUT /quotes/:qn/handoff/promise-date,
 * `handoff.promiseDate`): KAM (own quote), sales leader, NPI hand-off lead and Admin, from the award on;
 * a change to a date already set needs a reason, and both dates are audited and on the timeline.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-12-02T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};
const today = () => proposalCalendarDate(clock);

const created: string[] = [];
async function nextFree(): Promise<string> {
  const [row] = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
      and not exists (select 1 from quote_draft d where d.sf_opportunity_id = s.sf_opportunity_id and d.submitted_quote_id is null)
    order by s.sf_opportunity_id limit 1`);
  if (row) return row.id;
  const old = created.shift();
  if (!old) throw new Error('test ran out of free opportunities');
  await db.db.execute(sql`
    update quote set stage_key = 'DECLINED', status = 'closed', outcome = 'declined', closed_at = now(),
      outcome_reason_code = 'other', closure_owner_id = kam_user_id
    where quote_number = ${old} and status <> 'closed'`);
  return nextFree();
}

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
const errorPaths = (res: { json: () => unknown }) =>
  ((res.json() as { errors?: { path: string }[] }).errors ?? []).map((e) => e.path).sort();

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

async function recordPrice(qn: string) {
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
}

/** From Quoting (price recorded) to Customer Decision. */
async function releaseFromQuoting(qn: string) {
  ok(await decide(qn, 'G3', { outcomeKey: 'submit' }, 'pricing-lead'));
  tick();
  ok(
    await persona('kam').put(`/api/v1/quotes/${qn}/terms`, {
      termsPaymentTermsCode: 'NET_30',
      termsToolingCommitment: false,
      checked: true,
    }),
    200,
  );
  await confirmCapitalTerms(app, qn);
  ok(await decide(qn, 'G4', { outcomeKey: 'approve' }, 'approver'));
  tick();
}

async function inCustomerDecision() {
  const res = await persona('kam').post('/api/v1/quotes/drafts', {
    data: await prefill(await nextFree()),
  });
  ok(res);
  const sub = await persona('kam').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  created.push(qn);
  ok(await decide(qn, 'G1', { outcomeKey: 'advance' }, 'sales-leader'));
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
  ok(
    await persona('eng-lead').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      rows: [
        {
          site: 'AURORA',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: '2026-11-26',
          analystId: await userId('engineer'),
        },
      ],
    }),
    200,
  );
  await signOffCapacity(app, qn);
  ok(await decide(qn, 'G2', { outcomeKey: 'proceed' }, 'eng-lead'));
  tick();
  await recordPrice(qn);
  await releaseFromQuoting(qn);
  return qn;
}

const award = (qn: string) =>
  decide(qn, 'G5', { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: today() }, 'kam');

/** Awarded by the customer (G5): in Commit & Hand Off. */
async function inCommit() {
  const qn = await inCustomerDecision();
  ok(await award(qn));
  tick();
  return qn;
}

const quoteRow = async (qn: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.quoteNumber, qn)))[0]!;
const handoffRow = async (qn: string) =>
  (
    await db.db
      .select()
      .from(schema.handoffRecord)
      .where(eq(schema.handoffRecord.quoteId, (await quoteRow(qn)).id))
  )[0]!;
async function detail(qn: string, by = 'kam') {
  const res = await persona(by).get(`/api/v1/quotes/${qn}`);
  expect(res.statusCode, res.body).toBe(200);
  return QuoteDetail.parse(res.json());
}

const events = async (qn: string, type: string) =>
  db.db
    .select()
    .from(schema.activityEvent)
    .where(
      and(
        eq(schema.activityEvent.quoteId, (await quoteRow(qn)).id),
        eq(schema.activityEvent.type, type),
      ),
    );
const audits = async (qn: string) =>
  db.db
    .select()
    .from(schema.auditEvent)
    .where(
      and(
        eq(schema.auditEvent.quoteId, (await quoteRow(qn)).id),
        eq(schema.auditEvent.entity, 'handoff_record'),
      ),
    );
const setPromise = (qn: string, by: string, body: Record<string, unknown>) =>
  persona(by).put(`/api/v1/quotes/${qn}/handoff/promise-date`, body);

const PERSONAS = [
  'kam',
  'kam-owner',
  'sales-leader',
  'eng-lead',
  'engineer',
  'production-scheduler',
  'pricing',
  'pricing-lead',
  'approver',
  'finance',
  'leadership',
  'admin',
  'npi-lead',
  'post-award',
  'csr-lead',
  'csr',
];
/** Who may set the promise date on an awarded quote the `kam` persona owns (provisional). */
const ALLOWED = ['kam', 'sales-leader', 'npi-lead', 'admin'];

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb39');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
  for (const key of PERSONAS) await userId(key);
}, 120_000);
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('FB-39 (N1203-13): the promise date at Commit & Hand Off', () => {
  let qn: string;
  beforeAll(async () => {
    qn = await inCommit();
  }, 120_000);

  it('the hand-off card offers it to the allowed roles only, empty to start', async () => {
    const view = (await detail(qn)).customerDecision;
    expect(view.handoff?.promiseDate ?? null).toBeNull();
    expect(view.canSetPromiseDate).toBe(true);
    for (const key of ['sales-leader', 'npi-lead', 'admin']) {
      expect((await detail(qn, key)).customerDecision.canSetPromiseDate, key).toBe(true);
    }
    for (const key of ['post-award', 'csr-lead', 'csr', 'eng-lead', 'pricing', 'leadership']) {
      expect((await detail(qn, key)).customerDecision.canSetPromiseDate, key).toBe(false);
    }
    expect((await handoffRow(qn)).promiseDate).toBeNull();
  });

  it('allowed and denied for every role (nobody else writes it)', async () => {
    for (const key of PERSONAS.filter((k) => !ALLOWED.includes(k))) {
      const res = await setPromise(qn, key, { promiseDate: '2027-04-01' });
      // A KAM who cannot see the quote gets 404; every other role that is not allowed, 403.
      expect([403, 404], key).toContain(res.statusCode);
      if (key !== 'kam-owner') expect(res.statusCode, key).toBe(403);
    }
    expect((await handoffRow(qn)).promiseDate).toBeNull();
    // Each allowed role sets it (each change after the first with a reason).
    let previous: string | null = null;
    for (const [i, key] of ALLOWED.entries()) {
      const date = `2027-04-0${i + 1}`;
      const res = await setPromise(qn, key, {
        promiseDate: date,
        ...(previous ? { reason: `Moved by ${key}` } : {}),
      });
      ok(res, 200);
      expect(HandoffResponse.parse(res.json()).customerDecision.handoff?.promiseDate).toBe(date);
      previous = date;
    }
  });

  it('a change needs a reason; both dates and the reason are audited and on the timeline', async () => {
    const before = (await handoffRow(qn)).promiseDate!;
    const noReason = await setPromise(qn, 'kam', { promiseDate: '2027-06-01' });
    ok(noReason, 422);
    expect(errorPaths(noReason)).toEqual(['/reason']);
    expect((await handoffRow(qn)).promiseDate).toBe(before);

    tick();
    ok(await setPromise(qn, 'kam', { promiseDate: '2027-06-01', reason: 'Tooling slipped' }), 200);
    expect((await handoffRow(qn)).promiseDate).toBe('2027-06-01');
    const audit = (await audits(qn)).find(
      (a) => (a.after as { reason?: string } | null)?.reason === 'Tooling slipped',
    );
    expect(audit?.actorId).toBe(await userId('kam'));
    expect(audit?.before).toMatchObject({ promiseDate: before });
    expect(audit?.after).toMatchObject({
      promiseDate: '2027-06-01',
      reason: 'Tooling slipped',
      source: 'handoff:promise_date',
    });
    const timeline = await events(qn, 'handoff_promise_date_set');
    const slipped = timeline.find(
      (e) => (e.payload as { reason?: string } | null)?.reason === 'Tooling slipped',
    );
    expect(slipped?.payload).toEqual({
      from: before,
      to: '2027-06-01',
      reason: 'Tooling slipped',
    });

    // The same date again records nothing.
    const count = (await audits(qn)).length;
    ok(await setPromise(qn, 'kam', { promiseDate: '2027-06-01' }), 200);
    expect(await audits(qn)).toHaveLength(count);

    // Clearing a date already set needs a reason too.
    ok(await setPromise(qn, 'sales-leader', { promiseDate: null }), 422);
    ok(
      await setPromise(qn, 'sales-leader', { promiseDate: null, reason: 'Entered in error' }),
      200,
    );
    expect((await handoffRow(qn)).promiseDate).toBeNull();
  });

  it('refuses a malformed date, and unknown fields', async () => {
    expect((await setPromise(qn, 'kam', { promiseDate: '04/01/2027' })).statusCode).toBe(400);
    expect(
      (await setPromise(qn, 'kam', { promiseDate: '2027-04-01', notes: 'x' })).statusCode,
    ).toBe(400);
  });

  it('not before the award: 409 for the KAM; nothing in any gate waits for it', async () => {
    const early = await inCustomerDecision();
    ok(await setPromise(early, 'kam', { promiseDate: '2027-04-01' }), 409);
    // The NPI hand-off lead holds it from the award on only: before it the quote is not theirs to read.
    expect((await setPromise(early, 'npi-lead', { promiseDate: '2027-04-01' })).statusCode).toBe(
      404,
    );
    // G6 needs nothing from it: the awarded quote's G6 action does not list it as missing.
    const g6 = (await detail(qn)).availableActions.find((a) => a.gateKey === 'G6');
    expect(g6?.missing.map((m) => m.field) ?? []).not.toContain('promise_date');
  });
});
