import {
  IntakeDraft,
  MeResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  TimeBudgetResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import { ROLES, type Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { runTimeBudgetNotices } from '../src/jobs/timeBudgetNotices';
import { testConfig } from '../src/test-utils';

/**
 * FB-57 (N1210-19; provisional, switched off): time budgets from the KAM's needed-by date on a real
 * Postgres.
 *
 * - Off (the seed): the daily run reads the switch and stops; the quote line says `enabled: false`;
 *   "I need more time" is refused (409). Nothing is written.
 * - On: one in-app notice to whoever has the move when their stage has used its share, with the knock-on,
 *   an audit row each, none twice in a day, again after the repeat interval, capped; never on hold.
 * - "I need more time": the person whose move it is or a lead of the stage records a reason; it pauses the
 *   notice, tells the KAM, is audited, and never changes the needed-by date or the stage. Anyone else is
 *   refused.
 *
 * The clock: 2026-12-07 is a Monday; 15:00Z is 09:00 US Central. The engineering quote's stay starts then
 * and its needed-by date is Monday 2026-12-21: ten business days. The baseline days are used throughout
 * (`time_budget_min_history` is raised so the synthetic history never replaces them).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const T0 = new Date('2026-12-07T15:00:00Z');
let clock = T0;
const at = (days: number, hourUtc = 15) => new Date(Date.UTC(2026, 11, 7 + days, hourUtc, 0, 0));
const NEEDED_BY = '2026-12-21';

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};

const as = (role: Role) => asRole(app, role);
const userIdOf = async (role: Role) =>
  MeResponse.parse((await as(role).get('/api/v1/me')).json()).user;
const ok = (res: { statusCode: number; body: string }, status = 201) =>
  expect(res.statusCode, res.body).toBe(status);

async function prefill(sfOpportunityId: string): Promise<IntakeDraftData> {
  const res = await as('KAM').get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`);
  expect(res.statusCode, res.body).toBe(200);
  const sf = SfOpportunityDetail.parse(res.json());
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
  };
}

async function submitted(): Promise<string> {
  const created = await as('KAM').post('/api/v1/quotes/drafts', {
    data: await prefill(nextFree()),
  });
  ok(created);
  const res = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(created.json()).id}/submit`,
  );
  ok(res);
  return SubmitIntakeResponse.parse(res.json()).quoteNumber;
}

const decide = (qn: string, gate: string, role: Role, body: Record<string, unknown>) =>
  as(role).post(`/api/v1/quotes/${qn}/gates/${gate}/decisions`, body);

/** Start the quote's stays at T0 (so its business days are exact) and set its needed-by date. */
const fromT0 = (qn: string, neededBy: string | null) =>
  db.db.execute(sql`
    with q as (
      update quote set quote_needed_by = ${neededBy}::date where quote_number = ${qn} returning id
    )
    update stage_history set entered_at = ${T0.toISOString()}::timestamptz,
      exited_at = case when exited_at is null then null else ${T0.toISOString()}::timestamptz end
    where quote_id = (select id from q)`);

const setSetting = (key: string, value: unknown) =>
  db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );

const run = () =>
  runTimeBudgetNotices({
    database: db.db,
    sql: db.sql,
    logger: { info: () => undefined, error: () => undefined },
    now: () => clock,
  });

interface Sent {
  userId: string;
  channel: string;
  title: string;
  body: string;
  payload: Record<string, string>;
}
const notices = async (qn: string, type = 'quote.time_budget_over'): Promise<Sent[]> =>
  [
    ...(await db.db.execute<{
      user_id: string;
      channel: string;
      title: string;
      body: string;
      payload: Record<string, string>;
    }>(sql`
      select n.user_id, n.channel, n.title, n.body, n.payload from notification n
      join quote q on q.id = n.quote_id
      where q.quote_number = ${qn} and n.type = ${type}
      order by n.created_at, n.user_id, n.channel`)),
  ].map((r) => ({
    userId: r.user_id,
    channel: r.channel,
    title: r.title,
    body: r.body,
    payload: r.payload,
  }));
const audits = async (qn: string, entity: string) => [
  ...(await db.db.execute<{
    actor_id: string | null;
    action: string;
    after: Record<string, unknown>;
  }>(sql`
    select a.actor_id, a.action, a.after from audit_event a
    join quote q on q.id = a.quote_id
    where q.quote_number = ${qn} and a.entity = ${entity}
    order by a.at`)),
];
const count = async (query: ReturnType<typeof sql>) =>
  Number([...(await db.db.execute<{ n: string }>(query))][0]!.n);
const everyRow = async () =>
  (await count(
    sql`select count(*)::text as n from notification where type = 'quote.time_budget_over'`,
  )) +
  (await count(sql`select count(*)::text as n from quote_time_note`)) +
  (await count(
    sql`select count(*)::text as n from audit_event where entity in ('time_budget_notice', 'quote_time_note')`,
  ));
const quoteRow = async (qn: string) =>
  [
    ...(await db.db.execute<{
      stage_key: string;
      status: string;
      version: number;
      quote_needed_by: string;
      updated_at: string;
    }>(sql`
      select stage_key, status, version, quote_needed_by::text, updated_at::text from quote
      where quote_number = ${qn}`)),
  ][0]!;
const budgetOf = async (qn: string, role: Role = 'KAM') => {
  const res = await as(role).get(`/api/v1/quotes/${qn}/time-budget`);
  expect(res.statusCode, res.body).toBe(200);
  return TimeBudgetResponse.parse(res.json());
};
const askMoreTime = (qn: string, role: Role, body: Record<string, unknown>) =>
  as(role).post(`/api/v1/quotes/${qn}/time-notes`, body);

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb57_time_budgets');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, now: () => clock });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(4);
  for (const role of ['KAM', 'SalesLeader', 'EngLead', 'Engineer', 'Pricing'] as const) {
    await userIdOf(role);
  }
  // The baseline days throughout: the synthetic history never reaches this many closed stays.
  await setSetting('time_budget_min_history', 10_000);
}, 180_000);
afterAll(async () => {
  await app?.close();
});

describe('FB-57 time budgets', () => {
  let eng: string;
  let noDate: string;
  let onHold: string;
  let engineerId: string;

  it('setup: one quote with its engineer, one with no needed-by date, one on hold; all since Monday', async () => {
    clock = T0;
    eng = await submitted();
    ok(await decide(eng, 'G1', 'SalesLeader', { outcomeKey: 'advance' }));
    engineerId = (await userIdOf('Engineer')).id;
    ok(await as('EngLead').post(`/api/v1/quotes/${eng}/assignment`, { engineerId }), 200);
    noDate = await submitted();
    ok(await decide(noDate, 'G1', 'SalesLeader', { outcomeKey: 'advance' }));
    ok(await as('EngLead').post(`/api/v1/quotes/${noDate}/assignment`, { engineerId }), 200);
    onHold = await submitted();
    ok(
      await decide(onHold, 'G1', 'SalesLeader', {
        outcomeKey: 'hold',
        reasonCode: 'awaiting_customer_info',
        note: 'Customer is confirming the volume',
        holdUntil: '2027-02-01',
        holdOwnerId: (await userIdOf('SalesLeader')).id,
      }),
    );
    await fromT0(eng, NEEDED_BY);
    await fromT0(noDate, null);
    await fromT0(onHold, NEEDED_BY);
  });

  it('is seeded off: no run, no line, no "I need more time", and nothing written', async () => {
    clock = at(30);
    expect(await run()).toEqual({ outcome: 'off', notified: 0, quoteNumbers: [], failed: 0 });
    expect(await budgetOf(eng)).toEqual({
      enabled: false,
      kind: 'none',
      line: null,
      over: false,
      stageKey: null,
      stageLabel: null,
      canAskForMoreTime: false,
      reasons: [],
      noteMaxLength: 300,
      notes: [],
    });
    const refused = await askMoreTime(eng, 'Engineer', { reasonCode: 'WORKLOAD' });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(await everyRow()).toBe(0);
  });

  it('on: the line shares the days left by the usual pace, read-only, for everyone who reads the quote', async () => {
    await setSetting('time_budget_enabled', true);
    // Monday Dec 14: Engineering has used 5 days; 5 left; 10 shared 5 : 3 : 1 → 6, 3, 1.
    clock = at(7);
    const kam = await budgetOf(eng);
    expect(kam).toMatchObject({
      enabled: true,
      kind: 'budget',
      over: false,
      stageKey: 'ENG_REVIEW',
      canAskForMoreTime: false,
      reasons: [],
      notes: [],
    });
    expect(kam.line).toBe(
      'Needed by Dec 21, 2026 · Engineering & Capacity: 5 of 6 days used · Quoting has 3 days after this',
    );
    const engineer = await budgetOf(eng, 'Engineer');
    expect(engineer.canAskForMoreTime).toBe(true);
    // The value list's own order (by label, "Other" last).
    expect(engineer.reasons.map((r) => r.code)).toEqual([
      'CAPACITY',
      'MISSING_INFO',
      'WAITING_OTHER_TEAM',
      'WAITING_CUSTOMER',
      'WORKLOAD',
      'OTHER',
    ]);
    expect(engineer.reasons.find((r) => r.code === 'OTHER')?.needsNote).toBe(true);
    expect((await budgetOf(eng, 'Pricing')).canAskForMoreTime).toBe(false);
    expect(await budgetOf(noDate)).toMatchObject({ enabled: true, kind: 'none', line: null });

    // Within its share: no notice yet.
    const r = await run();
    expect(r.outcome).toBe('succeeded');
    expect(r.quoteNumbers).not.toContain(eng);
    expect(await notices(eng)).toEqual([]);
  });

  it('tells whoever has the move once the stage has used its share, with the knock-on; audited; once a day', async () => {
    // Tuesday Dec 15: 6 of 6 used; 4 left for Quoting (3) and Final Review (1).
    clock = at(8);
    const before = await quoteRow(eng);
    const r = await run();
    expect(r.quoteNumbers).toContain(eng);
    expect(r.quoteNumbers).not.toContain(noDate);
    expect(r.quoteNumbers).not.toContain(onHold);
    const sent = await notices(eng);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      userId: engineerId,
      channel: 'in_app',
      title: `${eng} has used its 6 days in Engineering & Capacity.`,
      body: 'At the usual pace, Quoting then has 3 days before Dec 21, 2026 (it usually takes 3 days). If you need more time, say why on the quote.',
      payload: { stageKey: 'ENG_REVIEW', round: '1', usedDays: '6', limitDays: '6' },
    });
    const rows = await audits(eng, 'time_budget_notice');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: null,
      action: 'create',
      after: {
        quoteNumber: eng,
        stageKey: 'ENG_REVIEW',
        userId: engineerId,
        round: 1,
        max: 2,
        usedDays: 6,
        budgetDays: 6,
        daysLeft: 4,
        neededBy: NEEDED_BY,
      },
    });
    expect(await quoteRow(eng)).toEqual(before);
    // The same day again: nothing new.
    clock = at(8, 22);
    expect((await run()).quoteNumbers).not.toContain(eng);
    expect(await notices(eng)).toHaveLength(1);
    expect(await notices(onHold)).toEqual([]);
  });

  it('"I need more time" is refused to anyone whose move it is not', async () => {
    // Every role but the engineer (the move) and the engineering lead (a lead of the stage); every role
    // with its allowed outcome is the last-but-one test below.
    for (const role of ROLES.filter((r) => r !== 'Engineer' && r !== 'EngLead')) {
      const res = await askMoreTime(eng, role, { reasonCode: 'WORKLOAD' });
      expect([403, 404], `${role}: ${res.statusCode} ${res.body}`).toContain(res.statusCode);
    }
    // No date or budget: nothing to ask more time against.
    expect((await askMoreTime(noDate, 'Engineer', { reasonCode: 'WORKLOAD' })).statusCode).toBe(
      409,
    );
  });

  it('checks the reason, the note and the date', async () => {
    const bad = async (body: Record<string, unknown>, path: string) => {
      const res = await askMoreTime(eng, 'Engineer', body);
      expect(res.statusCode, res.body).toBe(422);
      expect(res.body).toContain(path);
    };
    await bad({ reasonCode: 'NOPE' }, '/reasonCode');
    await bad({ reasonCode: 'OTHER' }, '/note');
    await bad({ reasonCode: 'OTHER', note: 'x'.repeat(301) }, '/note');
    await bad({ reasonCode: 'WORKLOAD', newDate: '2026-12-01' }, '/newDate');
    // An impossible day is the documented 422, not the date column's refusal.
    await bad({ reasonCode: 'WORKLOAD', newDate: '2027-02-31' }, '/newDate');
    expect(await count(sql`select count(*)::text as n from quote_time_note`)).toBe(0);
  });

  it('the engineer says why: saved, audited, the KAM told; the needed-by date and the stage unchanged', async () => {
    const before = await quoteRow(eng);
    const res = await askMoreTime(eng, 'Engineer', {
      reasonCode: 'WAITING_OTHER_TEAM',
      note: '  Waiting on the mold shop for a cavity count  ',
      newDate: '2026-12-18',
    });
    ok(res);
    const out = TimeBudgetResponse.parse(res.json());
    expect(out.notes).toEqual([
      expect.objectContaining({
        stageKey: 'ENG_REVIEW',
        stageLabel: 'Engineering & Capacity',
        reasonCode: 'WAITING_OTHER_TEAM',
        reasonLabel: 'Waiting on another team',
        note: 'Waiting on the mold shop for a cavity count',
        newDate: '2026-12-18',
        text: 'Engineering & Capacity asked for more time: Waiting on another team.',
      }),
    ]);
    const after = await quoteRow(eng);
    expect(after).toEqual(before);
    expect(after.quote_needed_by).toBe(NEEDED_BY);
    expect(after.stage_key).toBe('ENG_REVIEW');
    // The KAM sees it on the quote and is told in-app only (quote.time_note): no email row is queued.
    expect((await budgetOf(eng)).notes[0]?.text).toBe(
      'Engineering & Capacity asked for more time: Waiting on another team.',
    );
    const kamId = (await userIdOf('KAM')).id;
    const told = await notices(eng, 'quote.time_note');
    expect(told.filter((n) => n.channel === 'email')).toEqual([]);
    expect(told).toEqual([
      expect.objectContaining({
        userId: kamId,
        channel: 'in_app',
        title: `${eng}: Engineering & Capacity asked for more time: Waiting on another team.`,
        body: '"Waiting on the mold shop for a cavity count" Your needed-by date is unchanged. They expect to finish by Dec 18, 2026.',
      }),
    ]);
    const rows = await audits(eng, 'quote_time_note');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: engineerId,
      action: 'create',
      after: {
        quoteNumber: eng,
        stageKey: 'ENG_REVIEW',
        reasonCode: 'WAITING_OTHER_TEAM',
        newDate: '2026-12-18',
        neededBy: NEEDED_BY,
      },
    });
    // A lead of the stage may say so too.
    ok(await askMoreTime(eng, 'EngLead', { reasonCode: 'WORKLOAD' }));
  });

  it('pauses the notice for the repeat interval, then sends the next round, then stops at the maximum', async () => {
    // Wednesday: one business day after the note: paused (and the last notice was a day ago).
    clock = at(9);
    expect((await run()).quoteNumbers).not.toContain(eng);
    // Thursday: two business days after the note and the first notice: the second round, now short.
    clock = at(10);
    expect((await run()).quoteNumbers).toContain(eng);
    const sent = await notices(eng);
    expect(sent.map((s) => s.payload.round)).toEqual(['1', '2']);
    expect(sent[1]).toMatchObject({
      userId: engineerId,
      title: `${eng} has used the usual 5 days in Engineering & Capacity (8 so far).`,
      body: 'Not enough time left at the usual pace: short by 2 days before Dec 21, 2026. If you need more time, say why on the quote.',
    });
    // The maximum is 2 per stay.
    clock = at(21);
    expect((await run()).quoteNumbers).not.toContain(eng);
    expect(await notices(eng)).toHaveLength(2);
    expect(await audits(eng, 'time_budget_notice')).toHaveLength(2);
    expect(await notices(onHold)).toEqual([]);
    expect(await notices(noDate)).toEqual([]);
  });

  it('rides the stalled-item schedule once a day', async () => {
    clock = at(22);
    await setSetting('time_budget_max', 5);
    const before = (await notices(eng)).length;
    await app.stalledReminders!.tick();
    expect((await notices(eng)).length).toBe(before + 1);
    await app.stalledReminders!.tick();
    expect((await notices(eng)).length).toBe(before + 1);
  });

  it('"I need more time": every role, allowed only to the move (engineer, then the scheduler) and the lead', async () => {
    const qn = await submitted();
    ok(await decide(qn, 'G1', 'SalesLeader', { outcomeKey: 'advance' }));
    ok(await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, { engineerId }), 200);
    const check = async (allowed: ReadonlySet<Role>) => {
      for (const role of ROLES) {
        const view = await as(role).get(`/api/v1/quotes/${qn}/time-budget`);
        if (view.statusCode === 200) {
          expect(TimeBudgetResponse.parse(view.json()).canAskForMoreTime, role).toBe(
            allowed.has(role),
          );
        }
        const res = await askMoreTime(qn, role, { reasonCode: 'WORKLOAD' });
        if (allowed.has(role)) expect(res.statusCode, `${role}: ${res.body}`).toBe(201);
        else expect([403, 404], `${role}: ${res.statusCode} ${res.body}`).toContain(res.statusCode);
      }
    };
    // The engineer has the move; EngLead is the stage's lead (`stageLeadRoles`); no scheduler is assigned,
    // so the ProductionScheduler is not reached (FB-47's recipients) and is refused.
    await check(new Set<Role>(['Engineer', 'EngLead']));
    // A scheduler assigned to the capacity part has a move too (FB-16, FB-47's recipients).
    const schedulerId = (await userIdOf('ProductionScheduler')).id;
    ok(
      await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, { engineerId, schedulerId }),
      200,
    );
    await check(new Set<Role>(['Engineer', 'EngLead', 'ProductionScheduler']));
    expect(
      await count(sql`select count(*)::text as n from quote_time_note t
        join quote q on q.id = t.quote_id where q.quote_number = ${qn}`),
    ).toBe(5);
  });

  it('switched off again: nothing more is written, the line goes, the notes stay', async () => {
    await setSetting('time_budget_enabled', false);
    const before = await everyRow();
    clock = at(40);
    expect((await run()).outcome).toBe('off');
    await app.stalledReminders!.tick();
    expect(await budgetOf(eng)).toMatchObject({ enabled: false, line: null, notes: [] });
    expect((await askMoreTime(eng, 'Engineer', { reasonCode: 'WORKLOAD' })).statusCode).toBe(409);
    expect(await everyRow()).toBe(before);
    expect(
      await count(sql`select count(*)::text as n from quote_time_note t
        join quote q on q.id = t.quote_id where q.quote_number = ${eng}`),
    ).toBe(2);
  });
});
