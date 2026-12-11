import {
  DashboardResponse,
  IntakeDraft,
  MeResponse,
  NotificationAdminResponse,
  OfferLetterResponse,
  OfferSentResponse,
  PreferencesResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import type { Role } from '@ccq/domain';
import {
  buildOfferCostingWorkbook,
  offerCostingMap,
} from '@ccq/integrations/test/synthetic-workbooks';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, uploadModelFile } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { runOfferSentPrompts } from '../src/jobs/offerSentPrompts';
import { createStalledRemindersScheduler } from '../src/jobs/stalledReminders';
import { testConfig } from '../src/test-utils';

/**
 * FB-56 (N1210-17, N1210-18; provisional) on a real Postgres:
 *
 * - The KAM's move notices name what is next ("Waiting on: … Next: …"), per gate decision.
 * - "Have you sent the offer?" is seeded off: no card line, no landing block, the route refuses, the job
 *   writes nothing. On: the KAM records "Sent on <date>" (audited; never a future date, never before the
 *   letter; only a role that edits the terms), the landing block lists the quote and then clears it, the
 *   recorder may undo it the same day, "Not yet" holds the reminder back, and the daily job reminds the
 *   KAM in-app once per due round, never twice, never once it is recorded.
 * - email_default_modes: one entry changes only that type's email; the Admin's read-only page reads it.
 *
 * The clock: 2026-12-07 is a Monday; each step ticks an hour from 15:00Z (09:00 US Central).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-12-07T15:00:00Z');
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

const ITEM_KEY = '0193f2a0-0000-4000-8000-000000000561';
const ITEM: IntakeItemData = {
  key: ITEM_KEY,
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
};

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
    requestClass: 'CCQ' as const,
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 150_000,
    quoteNeededBy: '2027-01-15',
    priceBasis: 'FOB_PLANT',
    freightType: 'VAN',
    items: [ITEM],
  };
}

async function setSetting(key: string, value: unknown) {
  await db.db.update(schema.appSetting).set({ value }).where(eq(schema.appSetting.key, key));
}

type Notice = {
  type: string;
  title: string;
  body: string;
  channel: string;
  user_id: string;
};
const noticesFor = async (qn: string, userIdOf: string, type?: string): Promise<Notice[]> => [
  ...(await db.db.execute<Notice>(sql`
    select n.type, n.title, n.body, n.channel, n.user_id from notification n
    join quote q on q.id = n.quote_id
    where q.quote_number = ${qn} and n.user_id = ${userIdOf}
      ${type ? sql`and n.type = ${type}` : sql``}
    order by n.created_at, n.channel`)),
];

const g = (qn: string, gate: string, role: Role, body: Record<string, unknown>) =>
  as(role).post(`/api/v1/quotes/${qn}/gates/${gate}/decisions`, body);

/** Submitted, G1, engineered, G2: in Quoting. */
async function toQuoting() {
  const draft = await as('KAM').post('/api/v1/quotes/drafts', { data: await request(nextFree()) });
  ok(draft, 201);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(draft.json()).id}/submit`,
  );
  ok(sub, 201);
  const { quoteNumber: qn, quoteId } = SubmitIntakeResponse.parse(sub.json());
  ok(await g(qn, 'G1', 'SalesLeader', { outcomeKey: 'advance' }), 201);
  tick();
  const [itemRow] = await db.db
    .select()
    .from(schema.quoteItem)
    .where(eq(schema.quoteItem.quoteId, quoteId))
    .orderBy(asc(schema.quoteItem.itemNo));
  const itemId = itemRow!.id;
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
          analysisDate: '2026-12-07',
          analystId: await userId('Engineer'),
        },
      ],
    }),
  );
  await signOffCapacity(app, qn);
  ok(await g(qn, 'G2', 'EngLead', { outcomeKey: 'proceed' }), 201);
  tick();
  return { qn, quoteId };
}

/** Then priced, G3, terms, G4: in Customer Decision. */
async function toCustomerDecision() {
  const { qn, quoteId } = await toQuoting();
  ok(
    await uploadModelFile(
      app,
      qn,
      'cost_model',
      'Pricing',
      'costing.synthetic.xlsx',
      await buildOfferCostingWorkbook([{ piece: 0.0825 }]),
    ),
    201,
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('Pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      erfRefs: ['ERF26-561'],
      costingCompleted: true,
    }),
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
      capitalReadiness: 'pre_approved',
    }),
  );
  ok(await g(qn, 'G3', 'PricingLead', { outcomeKey: 'submit' }), 201);
  tick();
  ok(
    await as('KAM').put(`/api/v1/quotes/${qn}/terms`, {
      termsPaymentTermsCode: 'NET_30',
      termsToolingCommitment: false,
      checked: true,
    }),
  );
  await confirmCapitalTerms(app, qn);
  ok(await g(qn, 'G4', 'Approver', { outcomeKey: 'approve' }), 201);
  tick();
  return { qn, quoteId };
}

const generate = (qn: string) =>
  as('KAM').post(`/api/v1/quotes/${qn}/offer-letter`, {
    attention: 'Alex Buyer',
    items: [],
    acknowledgedWarnings: ['wording_not_approved', 'no_attention', 'no_part_number'],
  });
const view = async (qn: string, role: Role = 'KAM') => {
  const res = await as(role).get(`/api/v1/quotes/${qn}/offer-letter`);
  ok(res);
  return OfferLetterResponse.parse(res.json());
};
const kamDashboard = async () => {
  const res = await as('KAM').get('/api/v1/dashboards/KAM');
  ok(res);
  const d = DashboardResponse.parse(res.json());
  if (d.role !== 'KAM') throw new Error('not the KAM dashboard');
  return d;
};
const record = (qn: string, body: Record<string, unknown>, role: Role = 'KAM') =>
  as(role).post(`/api/v1/quotes/${qn}/offer-sent`, body);
const runJob = () =>
  runOfferSentPrompts({
    database: db.db,
    sql: db.sql,
    logger: { info: () => {}, error: () => {} },
    now: () => clock,
  });
const audits = async (qn: string, entity: string) => [
  ...(await db.db.execute<{ action: string; after: Record<string, unknown> | null }>(sql`
    select a.action, a.after from audit_event a join quote q on q.id = a.quote_id
    where q.quote_number = ${qn} and a.entity = ${entity} order by a.at`)),
];

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb56_notices');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
  const [maps] = await db.db
    .select()
    .from(schema.appSetting)
    .where(eq(schema.appSetting.key, 'model_summary_templates'));
  await setSetting('model_summary_templates', [...(maps!.value as unknown[]), offerCostingMap(1)]);
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(4);
}, 180_000);
afterAll(async () => {
  await app.close();
});

let qnA: string;
let qnB: string;

describe('FB-56 (A): what the KAM is told at each decision', () => {
  it('each move notice to the KAM names the step and what is next', async () => {
    const { qn } = await toCustomerDecision();
    qnA = qn;
    const kam = await userId('KAM');
    const progress = await noticesFor(qn, kam, 'quote.progress');
    const inApp = progress.filter((n) => n.channel === 'in_app');
    // G1 advance → Engineering & Capacity; G2 proceed → Quoting; G3 submit → Final Review.
    expect(inApp.map((n) => n.title)).toEqual([
      `${qn} moved on to Engineering & Capacity`,
      `${qn} moved on to Quoting`,
      `${qn} moved on to Final Review`,
    ]);
    for (const n of inApp) {
      expect(n.body).toMatch(/advanced from .+ to .+\./);
      expect(n.body).toMatch(/Waiting on/);
    }
    expect(inApp[0]!.body).toMatch(/Next: /);
    // G4 approve: the declared "approved for the customer" notice, with what to do next.
    const approved = await noticesFor(qn, kam, 'quote.approved_for_customer');
    expect(approved.length).toBeGreaterThan(0);
    // Emailed as well as in-app (the catalogue: quote.progress is immediate).
    expect(progress.some((n) => n.channel === 'email')).toBe(true);
  }, 120_000);

  it('a send-back: the KAM is told where it went back to and what is next', async () => {
    const { qn } = await toQuoting();
    const kam = await userId('KAM');
    const before = (await noticesFor(qn, kam, 'quote.progress')).length;
    ok(
      await g(qn, 'G3', 'PricingLead', {
        outcomeKey: 'rework',
        reasonCode: 'missing_information',
        note: 'Check the cavitation',
      }),
      201,
    );
    const back = (await noticesFor(qn, kam, 'quote.progress')).slice(before);
    const inApp = back.filter((n) => n.channel === 'in_app');
    expect(inApp).toHaveLength(1);
    expect(inApp[0]!.title).toMatch(new RegExp(`^${qn} was sent back to Engineering`));
    expect(inApp[0]!.body).toMatch(/Next: .+/);
    expect(inApp[0]!.body).toMatch(/Waiting on/);
    // The same words by email.
    expect(back.some((n) => n.channel === 'email')).toBe(true);
  }, 120_000);

  it('setup: a second quote reaches Customer Decision', async () => {
    const { qn } = await toCustomerDecision();
    qnB = qn;
    expect(qnB).not.toBe(qnA);
  }, 120_000);
});

describe('FB-56 (B): "have you sent the offer?" is seeded off', () => {
  it('off: no card line, no landing block, the route refuses, the job writes nothing', async () => {
    ok(await generate(qnA), 201);
    const v = await view(qnA);
    expect(v.offerSent).toBeUndefined();
    expect((await kamDashboard()).offersToSend).toBeUndefined();
    const res = await record(qnA, { action: 'sent', sentOn: '2026-12-07', note: null });
    expect(res.statusCode, res.body).toBe(409);
    tick(5 * 24 * HOUR);
    expect(await runJob()).toMatchObject({ outcome: 'off', prompted: 0 });
    expect(await noticesFor(qnA, await userId('KAM'), 'quote.offer_not_sent')).toEqual([]);
    expect(await audits(qnA, 'offer_sent')).toEqual([]);
  });
});

describe('FB-56 (B): switched on', () => {
  it('lists the quote under "Offers to send" and on the card, with nothing recorded', async () => {
    await setSetting('offer_sent_prompt_enabled', true);
    ok(await generate(qnB), 201);
    const d = await kamDashboard();
    const listed = d.offersToSend!.items.map((i) => i.quoteNumber);
    expect(listed).toEqual(expect.arrayContaining([qnA, qnB]));
    const v = await view(qnA);
    expect(v.offerSent).toMatchObject({ sentOn: null, canUndo: false, mayRecord: true });
  });

  it('refuses a future date, a date before the letter, and a role that does not edit the terms', async () => {
    const future = await record(qnA, { action: 'sent', sentOn: '2027-06-01', note: null });
    expect(future.statusCode, future.body).toBe(422);
    const before = await record(qnA, { action: 'sent', sentOn: '2026-11-01', note: null });
    expect(before.statusCode, before.body).toBe(422);
    for (const role of ['Engineer', 'Finance', 'Approver'] as Role[]) {
      const res = await record(qnA, { action: 'not_yet' }, role);
      expect(res.statusCode, `${role}: ${res.body}`).toBe(403);
    }
    expect(await audits(qnA, 'offer_sent')).toEqual([]);
  });

  it('the daily job reminds the KAM once per due round, in-app only, never twice', async () => {
    const kam = await userId('KAM');
    const first = await runJob();
    expect(first.outcome).toBe('succeeded');
    // qnA's letter is five days old; qnB's was generated today (too soon).
    expect(first.quoteNumbers).toContain(qnA);
    expect(first.quoteNumbers).not.toContain(qnB);
    const a1 = await noticesFor(qnA, kam, 'quote.offer_not_sent');
    expect(a1).toHaveLength(1);
    expect(a1[0]).toMatchObject({ channel: 'in_app', title: `${qnA}: have you sent the offer?` });
    expect(a1[0]!.body).toMatch(/We saw an offer was generated on .+\. Have you emailed it\?/);
    // A re-run the same day writes nothing twice.
    const again = await runJob();
    expect(again.quoteNumbers).not.toContain(qnA);
    expect(await noticesFor(qnA, kam, 'quote.offer_not_sent')).toHaveLength(1);
    expect((await audits(qnA, 'offer_sent_prompt')).length).toBe(1);
  });

  it('records "Sent on <date>": stored, audited, shown on the card, and cleared from the block', async () => {
    const res = await record(qnA, {
      action: 'sent',
      sentOn: '2026-12-08',
      note: 'Emailed to the buyer',
    });
    ok(res);
    expect(OfferSentResponse.parse(res.json())).toMatchObject({
      quoteNumber: qnA,
      sentOn: '2026-12-08',
      note: 'Emailed to the buyer',
    });
    const v = await view(qnA);
    expect(v.offerSent).toMatchObject({ sentOn: '2026-12-08', canUndo: true });
    expect(v.offerSent!.recordedByName).toBeTruthy();
    const listed = (await kamDashboard()).offersToSend!.items.map((i) => i.quoteNumber);
    expect(listed).not.toContain(qnA);
    expect(listed).toContain(qnB);
    const a = await audits(qnA, 'offer_sent');
    expect(a).toHaveLength(1);
    expect(a[0]!.after).toMatchObject({ sentOn: '2026-12-08' });
  });

  it('undo: the recorder, the same day; the quote returns to the block', async () => {
    const res = await as('KAM').delete(`/api/v1/quotes/${qnA}/offer-sent`);
    ok(res);
    expect((await view(qnA)).offerSent).toMatchObject({ sentOn: null });
    expect((await kamDashboard()).offersToSend!.items.map((i) => i.quoteNumber)).toContain(qnA);
    expect((await audits(qnA, 'offer_sent')).length).toBe(2);
    // A second undo has nothing to undo.
    expect((await as('KAM').delete(`/api/v1/quotes/${qnA}/offer-sent`)).statusCode).toBe(409);
  });

  it('recorded again: the job reminds no more, and a later day cannot undo it', async () => {
    ok(await record(qnA, { action: 'sent', sentOn: '2026-12-08', note: null }));
    tick(4 * 24 * HOUR);
    const run = await runJob();
    expect(run.quoteNumbers).not.toContain(qnA);
    expect(run.quoteNumbers).toContain(qnB);
    expect(await noticesFor(qnA, await userId('KAM'), 'quote.offer_not_sent')).toHaveLength(1);
    const late = await as('KAM').delete(`/api/v1/quotes/${qnA}/offer-sent`);
    expect(late.statusCode, late.body).toBe(409);
  });

  it('"Not yet" holds the reminder back, and records nothing as sent', async () => {
    const res = await record(qnB, { action: 'not_yet' });
    ok(res);
    const body = OfferSentResponse.parse(res.json());
    expect(body.sentOn).toBeNull();
    expect(body.snoozedUntil).not.toBeNull();
    const before = (await noticesFor(qnB, await userId('KAM'), 'quote.offer_not_sent')).length;
    const run = await runJob();
    expect(run.quoteNumbers).not.toContain(qnB);
    expect(await noticesFor(qnB, await userId('KAM'), 'quote.offer_not_sent')).toHaveLength(before);
    const row = await db.db
      .select({ sentAt: schema.quote.offerSentAt })
      .from(schema.quote)
      .where(eq(schema.quote.quoteNumber, qnB));
    expect(row[0]!.sentAt).toBeNull();
  });

  it('a lapsed offer drops out of the block and gets no reminder', async () => {
    expect((await kamDashboard()).offersToSend!.items.map((i) => i.quoteNumber)).toContain(qnB);
    const [{ validity }] = [
      ...(await db.db.execute<{ validity: string }>(sql`
        select to_char(validity_until, 'YYYY-MM-DD') as validity from quote where quote_number = ${qnB}`)),
    ] as [{ validity: string }];
    // The validity ended yesterday (US Central, by the app's clock), and the "Not yet" hold has passed.
    await db.db.execute(sql`
      update quote set validity_until = (${clock.toISOString()}::timestamptz at time zone 'America/Chicago')::date - 1,
        offer_prompt_snoozed_until = null
      where quote_number = ${qnB}`);
    try {
      expect((await kamDashboard()).offersToSend!.items.map((i) => i.quoteNumber)).not.toContain(
        qnB,
      );
      const before = (await noticesFor(qnB, await userId('KAM'), 'quote.offer_not_sent')).length;
      tick(4 * 24 * HOUR);
      const run = await runJob();
      expect(run.quoteNumbers).not.toContain(qnB);
      expect(await noticesFor(qnB, await userId('KAM'), 'quote.offer_not_sent')).toHaveLength(
        before,
      );
    } finally {
      await db.db.execute(
        sql`update quote set validity_until = ${validity}::date where quote_number = ${qnB}`,
      );
    }
  });

  it('switching it off again hides the block and the card line; nothing recorded is lost', async () => {
    await setSetting('offer_sent_prompt_enabled', false);
    expect((await kamDashboard()).offersToSend).toBeUndefined();
    expect((await view(qnA)).offerSent).toBeUndefined();
    const row = await db.db
      .select({ sentAt: schema.quote.offerSentAt })
      .from(schema.quote)
      .where(eq(schema.quote.quoteNumber, qnA));
    expect(row[0]!.sentAt).not.toBeNull();
  });
});

describe('FB-56: the daily task rides the stalled-item schedule', () => {
  it('runs each task once per US Central day, keeps the day open when off or failed, then runs the reminders', async () => {
    const calls: string[] = [];
    let offerOutcome = 'off';
    const scheduler = createStalledRemindersScheduler(
      {
        database: db.db,
        sql: db.sql,
        logger: { info: () => undefined, error: () => undefined },
        now: () => clock,
      },
      0,
      {
        daily: [
          {
            name: 'offer-sent',
            run: async () => {
              calls.push('offer-sent');
              return { outcome: offerOutcome };
            },
          },
          {
            name: 'throws',
            run: async () => {
              calls.push('throws');
              throw new Error('synthetic failure');
            },
          },
        ],
      },
    );
    const saved = clock;
    try {
      clock = new Date('2027-01-22T18:00:00Z'); // Friday, noon Central (after the 6:00 run hour).
      // Off: the task runs, the day stays open; the one that throws does not stop the reminders' run.
      const first = await scheduler.tick();
      expect(first).not.toBeNull();
      expect(calls).toEqual(['offer-sent', 'throws']);
      // Switched on later the same day: it runs today, then not again today.
      offerOutcome = 'succeeded';
      calls.length = 0;
      expect(await scheduler.tick()).not.toBeNull();
      expect(calls).toEqual(['offer-sent', 'throws']);
      calls.length = 0;
      await scheduler.tick();
      expect(calls).toEqual(['throws']);
      // Before the run hour nothing runs; the next Central day it runs again.
      clock = new Date('2027-01-25T10:00:00Z'); // Monday, 4:00 Central.
      calls.length = 0;
      expect(await scheduler.tick()).toBeNull();
      expect(calls).toEqual([]);
      clock = new Date('2027-01-25T18:00:00Z');
      expect(await scheduler.tick()).not.toBeNull();
      expect(calls).toEqual(['offer-sent', 'throws']);
    } finally {
      clock = saved;
      await scheduler.stop();
    }
  });
});

describe('FB-56 (C): which notices email', () => {
  it('the Admin page reads the mail settings and every type; Leadership reads it; a KAM cannot', async () => {
    const res = await as('Admin').get('/api/v1/admin/notifications');
    ok(res);
    const v = NotificationAdminResponse.parse(res.json());
    expect(v.overridesValid).toBe(true);
    expect(v.types.find((t) => t.type === 'comment.mention')).toMatchObject({
      effective: 'immediate',
    });
    expect(v.types.find((t) => t.type === 'quote.offer_not_sent')).toMatchObject({
      effective: 'none',
    });
    ok(await as('Leadership').get('/api/v1/admin/notifications'));
    expect((await as('KAM').get('/api/v1/admin/notifications')).statusCode).toBe(403);
  });

  it('one entry changes only that type; the preferences page follows it', async () => {
    await setSetting('email_default_modes', { 'quote.part_submitted': 'immediate' });
    const v = NotificationAdminResponse.parse(
      (await as('Admin').get('/api/v1/admin/notifications')).json(),
    );
    expect(v.types.find((t) => t.type === 'quote.part_submitted')).toMatchObject({
      effective: 'immediate',
    });
    expect(v.types.find((t) => t.type === 'comment.mention')).toMatchObject({
      effective: 'immediate',
    });
    const prefs = PreferencesResponse.parse((await as('KAM').get('/api/v1/me/preferences')).json());
    expect(prefs.email.map((e) => e.type)).toContain('quote.part_submitted');
    await setSetting('email_default_modes', {});
    const after = PreferencesResponse.parse((await as('KAM').get('/api/v1/me/preferences')).json());
    expect(after.email.map((e) => e.type)).not.toContain('quote.part_submitted');
  });
});
