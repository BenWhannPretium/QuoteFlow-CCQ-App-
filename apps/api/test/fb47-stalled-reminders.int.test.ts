import {
  IntakeDraft,
  MeResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import type { Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { createStalledRemindersScheduler } from '../src/jobs/stalledReminders';
import { testConfig } from '../src/test-utils';

/**
 * FB-47 (N1208-07; provisional, switched off): the daily stalled-item reminder job on a real Postgres.
 *
 * - Off (the seed): a run reads the switch and stops. No notification, no audit row.
 * - On: one in-app reminder per due quote to whoever has the move, never emailed, an audit row each;
 *   nothing twice in a day; again after the repeat interval; capped; a quote on hold is never reminded;
 *   the quote itself is never changed.
 * - The schedule runs once a day from the configured hour (US Central).
 *
 * The clock: 2026-12-07 is a Monday; 15:00Z is 09:00 US Central. Each quote's stay in its stage is set
 * to start then, so business days are exact (the synthetic quotes may be reminded too: every assertion
 * is about this file's quotes).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const T0 = new Date('2026-12-07T15:00:00Z');
const DAY = 86_400_000;
let clock = T0;
const at = (days: number, hourUtc = 15) => new Date(Date.UTC(2026, 11, 7 + days, hourUtc, 0, 0));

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
    // FB-48: Natural is retired; an uncoloured item submits no colour.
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

/** A KAM-submitted quote waiting for G1 (the sales leader's move). */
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

/** Start the quote's current stay in its stage at T0 (so its business days are exact). */
const stayFromT0 = (qn: string) =>
  db.db.execute(sql`
    update stage_history set entered_at = ${T0.toISOString()}::timestamptz
    where exited_at is null and quote_id = (select id from quote where quote_number = ${qn})`);

const setSetting = (key: string, value: unknown) =>
  db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );

interface Sent {
  userId: string;
  channel: string;
  title: string;
  body: string;
  payload: Record<string, string>;
  createdAt: Date;
}
const reminders = async (qn: string): Promise<Sent[]> =>
  [
    ...(await db.db.execute<{
      user_id: string;
      channel: string;
      title: string;
      body: string;
      payload: Record<string, string>;
      created_at: Date | string;
    }>(sql`
      select n.user_id, n.channel, n.title, n.body, n.payload, n.created_at from notification n
      join quote q on q.id = n.quote_id
      where q.quote_number = ${qn} and n.type = 'quote.stalled_reminder'
      order by n.created_at, n.user_id`)),
  ].map((r) => ({
    userId: r.user_id,
    channel: r.channel,
    title: r.title,
    body: r.body,
    payload: r.payload,
    createdAt: new Date(r.created_at),
  }));
const audits = async (qn: string) => [
  ...(await db.db.execute<{
    actor_id: string | null;
    action: string;
    after: Record<string, unknown>;
  }>(sql`
    select a.actor_id, a.action, a.after from audit_event a
    join quote q on q.id = a.quote_id
    where q.quote_number = ${qn} and a.entity = 'stalled_reminder'
    order by a.at, a.after->>'userId'`)),
];
const allReminderRows = async () =>
  Number(
    [
      ...(await db.db.execute<{ n: string }>(
        sql`select count(*)::text as n from notification where type = 'quote.stalled_reminder'`,
      )),
    ][0]!.n,
  ) +
  Number(
    [
      ...(await db.db.execute<{ n: string }>(
        sql`select count(*)::text as n from audit_event where entity = 'stalled_reminder'`,
      )),
    ][0]!.n,
  );
const quoteRow = async (qn: string) =>
  [
    ...(await db.db.execute<{
      stage_key: string;
      status: string;
      version: number;
      updated_at: string;
    }>(sql`
      select stage_key, status, version, updated_at::text from quote where quote_number = ${qn}`)),
  ][0]!;
const activeSalesLeaders = async () =>
  [
    ...(await db.db.execute<{ id: string }>(sql`
      select distinct u.id from app_user u join user_role r on r.user_id = u.id
      where u.active and r.role = 'SalesLeader' order by u.id`)),
  ].map((r) => r.id);

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb47_stalled');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, now: () => clock });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(7);
  // Provision the personas the quotes below are worked by.
  for (const role of ['KAM', 'SalesLeader', 'EngLead', 'Engineer'] as const) await userIdOf(role);
}, 180_000);
afterAll(async () => {
  await app?.close();
});

describe('FB-47 stalled-item reminders', () => {
  let waitingAtG1: string;
  let withEngineer: string;
  let onHold: string;
  let engineerId: string;

  it('setup: one quote waits at G1, one with its engineer, one on hold; all since Monday', async () => {
    clock = T0;
    waitingAtG1 = await submitted();
    withEngineer = await submitted();
    ok(await decide(withEngineer, 'G1', 'SalesLeader', { outcomeKey: 'advance' }));
    engineerId = (await userIdOf('Engineer')).id;
    ok(await as('EngLead').post(`/api/v1/quotes/${withEngineer}/assignment`, { engineerId }), 200);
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
    for (const qn of [waitingAtG1, withEngineer, onHold]) await stayFromT0(qn);
  });

  it('is seeded off: a run, even long after, writes nothing at all', async () => {
    const before = await allReminderRows();
    clock = at(60);
    expect(await app.stalledReminders!.runNow()).toEqual({
      outcome: 'off',
      reminded: 0,
      quoteNumbers: [],
      failed: 0,
    });
    expect(await app.stalledReminders!.tick()).toMatchObject({ outcome: 'off' });
    expect(await allReminderRows()).toBe(before);
    expect(before).toBe(0);
  });

  it('on: one in-app reminder per due quote to whoever has the move, with an audit row each', async () => {
    await setSetting('stalled_reminders_enabled', true);
    // Wednesday: 2 business days in Intake (its placeholder threshold); Engineering's is 7.
    clock = at(2);
    const before = await quoteRow(waitingAtG1);
    const run = await app.stalledReminders!.runNow();
    expect(run.outcome).toBe('succeeded');
    expect(run.quoteNumbers).toContain(waitingAtG1);
    expect(run.quoteNumbers).not.toContain(withEngineer);
    expect(run.quoteNumbers).not.toContain(onHold);

    // Every active sales leader (G1's deciders), once each, in-app only (never emailed).
    const sent = await reminders(waitingAtG1);
    const leaders = await activeSalesLeaders();
    expect(sent.map((s) => s.userId).sort()).toEqual(leaders);
    expect(new Set(sent.map((s) => s.channel))).toEqual(new Set(['in_app']));
    expect(sent[0]).toMatchObject({
      title: `${waitingAtG1} has been with you for 2 business days: qualify quote.`,
      body: 'In Intake since Dec 7, 2026. Reminder 1 of 3.',
      payload: { stageKey: 'INTAKE', round: '1', businessDays: '2' },
    });

    // An audit row per reminder: the quote, the stage, the person and the count; the system acted.
    const rows = await audits(waitingAtG1);
    expect(rows).toHaveLength(sent.length);
    expect(rows[0]).toMatchObject({
      actor_id: null,
      action: 'create',
      after: { quoteNumber: waitingAtG1, stageKey: 'INTAKE', round: 1, max: 3, businessDays: 2 },
    });
    expect(rows.map((r) => r.after.userId).sort()).toEqual(leaders);

    // The quote itself is untouched.
    expect(await quoteRow(waitingAtG1)).toEqual(before);
    expect(await reminders(onHold)).toEqual([]);
  });

  it('none twice in a day; again after the repeat interval; stops at the maximum', async () => {
    const leaders = (await activeSalesLeaders()).length;
    clock = at(2, 22);
    expect((await app.stalledReminders!.runNow()).quoteNumbers).not.toContain(waitingAtG1);
    clock = at(4); // Friday: 2 business days after the first, the interval is 3.
    expect((await app.stalledReminders!.runNow()).quoteNumbers).not.toContain(waitingAtG1);
    expect(await reminders(waitingAtG1)).toHaveLength(leaders);

    clock = at(7); // Monday: 3 business days later, the second round.
    expect((await app.stalledReminders!.runNow()).quoteNumbers).toContain(waitingAtG1);
    const second = (await reminders(waitingAtG1)).filter((s) => s.payload.round === '2');
    expect(second).toHaveLength(leaders);
    expect(second[0]!.title).toContain('5 business days');

    clock = at(10);
    await app.stalledReminders!.runNow();
    clock = at(30);
    await app.stalledReminders!.runNow();
    // The maximum is 3 rounds per stay.
    const rounds = new Set((await reminders(waitingAtG1)).map((s) => s.payload.round));
    expect(rounds).toEqual(new Set(['1', '2', '3']));
    expect(await reminders(waitingAtG1)).toHaveLength(3 * leaders);
    expect(await audits(waitingAtG1)).toHaveLength(3 * leaders);
  });

  it('the assigned engineer alone, in Engineering’s own words, once its threshold is reached', async () => {
    // Engineering's threshold is 7 business days (the Wednesday after next); the runs above were on the
    // Monday after next (5: too soon), then the Thursday (8: the first), then three weeks later.
    const sent = await reminders(withEngineer);
    expect(sent.map((s) => s.userId)).toEqual([engineerId, engineerId]);
    expect(sent.map((s) => s.payload.round)).toEqual(['1', '2']);
    expect(sent[0]).toMatchObject({
      title: `${withEngineer} has been with you for 8 business days: complete the solution and capacity, then submit to the engineering lead.`,
      payload: { stageKey: 'ENG_REVIEW' },
    });
    expect(sent.map((s) => s.createdAt.toISOString())).toEqual([
      at(10).toISOString(),
      at(30).toISOString(),
    ]);
    expect(await reminders(onHold)).toEqual([]);
  });

  it('a new stage starts the count again', async () => {
    ok(await decide(waitingAtG1, 'G1', 'SalesLeader', { outcomeKey: 'advance' }));
    await stayFromT0(waitingAtG1);
    clock = at(31);
    expect((await app.stalledReminders!.runNow()).quoteNumbers).toContain(waitingAtG1);
    const fresh = (await reminders(waitingAtG1)).filter((s) => s.payload.stageKey === 'ENG_REVIEW');
    expect(fresh.length).toBeGreaterThan(0);
    expect(new Set(fresh.map((s) => s.payload.round))).toEqual(new Set(['1']));
    expect(fresh[0]!.title).toContain('assign an engineer');
  });

  it('the schedule runs once a day from the configured hour (US Central)', async () => {
    await setSetting('stalled_reminder_hour_central', 6);
    clock = new Date('2027-01-11T11:00:00Z'); // 05:00 Central: not yet.
    expect(await app.stalledReminders!.tick()).toBeNull();
    clock = new Date('2027-01-11T12:30:00Z'); // 06:30 Central: today's run.
    expect(await app.stalledReminders!.tick()).toMatchObject({ outcome: 'succeeded' });
    clock = new Date('2027-01-11T20:00:00Z'); // Later the same day: already ran.
    expect(await app.stalledReminders!.tick()).toBeNull();
    clock = new Date('2027-01-12T12:30:00Z'); // The next day.
    expect(await app.stalledReminders!.tick()).toMatchObject({ outcome: 'succeeded' });
  });

  it('runs on one instance only (advisory lock)', async () => {
    const conn = await db.sql.reserve();
    try {
      await conn`select pg_advisory_lock(4701001)`;
      expect((await app.stalledReminders!.runNow()).outcome).toBe('skipped');
      await conn`select pg_advisory_unlock(4701001)`;
    } finally {
      conn.release();
    }
    expect((await app.stalledReminders!.runNow()).outcome).toBe('succeeded');
  });

  it('one quote that throws is skipped in its own savepoint; the others still get theirs', async () => {
    const good = await submitted();
    const bad = await submitted();
    await stayFromT0(good);
    await stayFromT0(bad);
    // A real database error on the bad quote's notice only, mid-run.
    await db.db.execute(
      sql.raw(`
      create function fb47_refuse_notice() returns trigger language plpgsql as $$
      begin
        if new.quote_id = (select id from quote where quote_number = '${bad}') then
          raise exception 'fb47 test: refused';
        end if;
        return new;
      end $$;
      create trigger fb47_refuse_notice before insert on notification
        for each row execute function fb47_refuse_notice();`),
    );
    try {
      clock = new Date(clock.getTime() + 7 * DAY);
      const result = await app.stalledReminders!.runNow();
      expect(result.outcome).toBe('succeeded');
      expect(result.failed).toBeGreaterThanOrEqual(1);
      expect(result.quoteNumbers).toContain(good);
      expect(result.quoteNumbers).not.toContain(bad);
      expect((await reminders(good)).length).toBeGreaterThan(0);
      expect(await audits(good)).not.toHaveLength(0);
      // Nothing of the bad quote survives its savepoint: no notice, no audit row.
      expect(await reminders(bad)).toHaveLength(0);
      expect(await audits(bad)).toHaveLength(0);
    } finally {
      await db.db.execute(
        sql.raw(
          'drop trigger fb47_refuse_notice on notification; drop function fb47_refuse_notice();',
        ),
      );
    }
    // The next run reaches it.
    clock = new Date(clock.getTime() + DAY);
    expect((await app.stalledReminders!.runNow()).quoteNumbers).toContain(bad);
    expect(new Set((await reminders(bad)).map((r) => r.payload.round))).toEqual(new Set(['1']));
  });

  it('STALLED_REMINDER_EVERY_CHECK (development and end-to-end only) runs at every check, still once per round', async () => {
    clock = T0; // Submitted while its need-by date is still ahead.
    const qn = await submitted();
    await stayFromT0(qn);
    const scheduler = createStalledRemindersScheduler(
      {
        database: db.db,
        sql: db.sql,
        logger: { info: () => undefined, error: () => undefined },
        now: () => clock,
      },
      0,
      { everyCheck: true },
    );
    clock = new Date('2027-01-21T18:00:00Z'); // A Thursday, noon Central.
    const first = await scheduler.tick();
    expect(first).toMatchObject({ outcome: 'succeeded' });
    expect(first!.quoteNumbers).toContain(qn);
    // The same day again: it runs (once a day would return null), but writes nothing twice.
    const second = await scheduler.tick();
    expect(second).toMatchObject({ outcome: 'succeeded' });
    expect(second!.quoteNumbers).not.toContain(qn);
    expect(new Set((await reminders(qn)).map((r) => r.payload.round))).toEqual(new Set(['1']));
  });

  it('switched off again: nothing more is written', async () => {
    await setSetting('stalled_reminders_enabled', false);
    const before = await allReminderRows();
    clock = new Date(clock.getTime() + 30 * DAY);
    expect((await app.stalledReminders!.runNow()).outcome).toBe('off');
    expect(await allReminderRows()).toBe(before);
  });
});
