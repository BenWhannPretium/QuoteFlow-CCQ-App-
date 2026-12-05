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
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, prepareModels } from './model-helpers';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-36 (Dec 1 QuoteFlow Sync up; N1201-11, N1201-12, N1201-05; provisional): who receives an award,
 * through the API on a real Postgres, on quotes awarded through the generic gate route.
 *
 * - Both settings off (the seed): nothing changes. The award sends no FB-36 notice, the routes refuse,
 *   the KAM records the acceptance by hand and G6 closes Won as before (outcome.int.test.ts runs the
 *   whole hand-off unchanged).
 * - `handoff_npi_assignment_enabled` on: the award tells the NPI hand-off lead (never Admin) once; the
 *   lead's assignment accepts the hand-off (G6 then advances with nobody ticking the old box), is audited
 *   and on the timeline, tells the engineer and the KAM once each; the KAM's acceptance controls are
 *   refused; a hand-off accepted by hand keeps its fields; a re-quote and a new award reset and notify
 *   again.
 * - `handoff_csr_assignment_enabled` on: the CSR leads are told; a CSR lead assigns a CSR, who is told;
 *   nothing in G6 needs one.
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

const FB36_TYPES = [
  'quote.handoff_npi_review',
  'quote.handoff_csr_review',
  'quote.handoff_assigned',
  'quote.handoff_accepted',
];
/**
 * The FB-36 notices on a quote, as [user id, type], on one channel (each notice is one in-app row and,
 * the four types being emailed, one email row).
 */
async function fb36Notices(qn: string, channel: 'in_app' | 'email' = 'in_app') {
  const rows = await db.db
    .select({ userId: schema.notification.userId, type: schema.notification.type })
    .from(schema.notification)
    .where(
      and(
        eq(schema.notification.quoteId, (await quoteRow(qn)).id),
        inArray(schema.notification.type, FB36_TYPES),
        eq(schema.notification.channel, channel),
      ),
    )
    .orderBy(schema.notification.createdAt);
  return rows.map((r) => [r.userId, r.type] as const);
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

async function setSetting(key: string, value: boolean) {
  await db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );
}
const npi = (on: boolean) => setSetting('handoff_npi_assignment_enabled', on);
const csr = (on: boolean) => setSetting('handoff_csr_assignment_enabled', on);

const assignNpi = async (qn: string, by: string, assignee: string) =>
  persona(by).put(`/api/v1/quotes/${qn}/handoff/npi-engineer`, {
    userId: await userId(assignee),
  });
const assignCsr = async (qn: string, by: string, assignee: string) =>
  persona(by).put(`/api/v1/quotes/${qn}/handoff/csr`, { userId: await userId(assignee) });

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb36');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
  // Sign every persona in once (a user row exists from first sign-in; the pickers list only those).
  for (const key of [
    'kam',
    'sales-leader',
    'eng-lead',
    'engineer',
    'pricing',
    'pricing-lead',
    'approver',
    'admin',
    'npi-lead',
    'post-award',
    'csr-lead',
    'csr',
  ]) {
    await userId(key);
  }
}, 120_000);
beforeEach(async () => {
  await npi(false);
  await csr(false);
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('both settings off (the seed): the hand-off is exactly as before', () => {
  it('seeds both switches off and provisional', async () => {
    const rows = await db.db
      .select()
      .from(schema.appSetting)
      .where(
        inArray(schema.appSetting.key, [
          'handoff_npi_assignment_enabled',
          'handoff_csr_assignment_enabled',
        ]),
      );
    expect(rows).toHaveLength(2);
    // beforeEach set them off; the seed itself is checked in packages/db (fb36-migration).
    expect(rows.every((r) => r.provisional)).toBe(true);
  });

  it('the award sends no FB-36 notice; the routes refuse; the KAM accepts by hand and G6 closes Won', async () => {
    const qn = await inCommit();
    expect(await fb36Notices(qn)).toEqual([]);
    const cd = (await detail(qn)).customerDecision;
    expect(cd.handoffAssignment).toMatchObject({
      npi: { enabled: false, canAssign: false, assigneeId: null, help: null, candidates: [] },
      csr: { enabled: false, canAssign: false, assigneeId: null, help: null, candidates: [] },
    });
    // The quote waits on the KAM at G6, as before.
    expect((await detail(qn)).nextStep).toMatchObject({ waitingOn: 'kam', state: 'at_gate' });
    expect((await detail(qn, 'npi-lead')).customerDecision.handoffAssignment?.npi.canAssign).toBe(
      false,
    );
    for (const [by, route] of [
      ['admin', 'npi'],
      ['npi-lead', 'npi'],
      ['admin', 'csr'],
      ['csr-lead', 'csr'],
    ] as const) {
      const res =
        route === 'npi' ? await assignNpi(qn, by, 'post-award') : await assignCsr(qn, by, 'csr');
      expect(res.statusCode, `${by} ${route}: ${res.body}`).toBe(409);
    }
    ok(
      await persona('kam').put(`/api/v1/quotes/${qn}/handoff`, {
        cerStatus: 'not_required',
        receivingRole: 'commercial_activation',
        receivingContactName: 'Pat Doe',
        acceptedOn: today(),
        complete: true,
      }),
      200,
    );
    ok(await decide(qn, 'G6', { outcomeKey: 'advance', reasonCode: 'po' }, 'kam'));
    expect(await quoteRow(qn)).toMatchObject({ stageKey: 'AWARDED', status: 'closed' });
    expect(await fb36Notices(qn)).toEqual([]);
    expect(await handoffRow(qn)).toMatchObject({
      npiEngineerId: null,
      npiAssignedAt: null,
      csrUserId: null,
      csrAssignedAt: null,
    });
  });
});

describe('handoff_npi_assignment_enabled on: the NPI hand-off lead reviews and assigns (N1201-11)', () => {
  it('the award tells each NPI hand-off lead once (never Admin, never the CSR leads while their switch is off)', async () => {
    await npi(true);
    const qn = await inCustomerDecision();
    // No notice before the award (not at Final Review).
    expect(await fb36Notices(qn)).toEqual([]);
    ok(await award(qn));
    expect(await fb36Notices(qn)).toEqual([[await userId('npi-lead'), 'quote.handoff_npi_review']]);
    // In-app and by email.
    expect(await fb36Notices(qn, 'email')).toEqual([
      [await userId('npi-lead'), 'quote.handoff_npi_review'],
    ]);
    const [notice] = await db.db
      .select()
      .from(schema.notification)
      .where(
        and(
          eq(schema.notification.quoteId, (await quoteRow(qn)).id),
          eq(schema.notification.type, 'quote.handoff_npi_review'),
        ),
      );
    expect(notice!.title).toBe(`${qn} was awarded: assign an NPI project engineer`);
  });

  it('no FB-36 notice for any other customer outcome', async () => {
    await npi(true);
    await csr(true);
    const qn = await inCustomerDecision();
    ok(
      await decide(
        qn,
        'G5',
        { outcomeKey: 'lost', reasonCode: 'price', note: 'Lost on price' },
        'kam',
      ),
    );
    expect(await fb36Notices(qn)).toEqual([]);
  });

  it('the whole path: refused for the wrong people, the lead assigns, the hand-off is accepted, G6 closes Won', async () => {
    await npi(true);
    const qn = await inCommit();
    const kamId = await userId('kam');
    const leadId = await userId('npi-lead');
    const engId = await userId('post-award');

    // The quote waits on the NPI hand-off lead; it is their move.
    expect((await detail(qn)).nextStep).toMatchObject({
      waitingOn: 'npi_lead',
      state: 'handoff_review',
      yourMove: false,
    });
    const leadView = await detail(qn, 'npi-lead');
    expect(leadView.nextStep).toMatchObject({ state: 'handoff_review', yourMove: true });
    expect(leadView.customerDecision.handoffAssignment?.npi).toMatchObject({
      enabled: true,
      canAssign: true,
      assigneeId: null,
    });
    expect(leadView.customerDecision.handoffAssignment?.npi.candidates.map((c) => c.id)).toContain(
      engId,
    );

    // The KAM's four acceptance controls are refused; the rest of the card still saves.
    const locked = await persona('kam').put(`/api/v1/quotes/${qn}/handoff`, {
      receivingRole: 'commercial_activation',
      receivingContactName: 'Pat Doe',
      acceptedOn: today(),
      complete: true,
    });
    expect(locked.statusCode, locked.body).toBe(422);
    expect(errorPaths(locked)).toEqual([
      '/acceptedOn',
      '/complete',
      '/receivingContactName',
      '/receivingRole',
    ]);
    ok(
      await persona('kam').put(`/api/v1/quotes/${qn}/handoff`, {
        cerStatus: 'not_required',
        notes: 'Synthetic note',
        cerReady: true,
      }),
      200,
    );
    // G6 Advance is still blocked: the hand-off is not accepted.
    const blocked = await decide(qn, 'G6', { outcomeKey: 'advance', reasonCode: 'po' }, 'kam');
    expect(blocked.statusCode, blocked.body).toBe(422);

    // Refused: a role without the permission, a user without PostAward.
    for (const by of ['kam', 'csr-lead', 'post-award', 'sales-leader']) {
      const res = await assignNpi(qn, by, 'post-award');
      expect(res.statusCode, `${by}: ${res.body}`).toBe(403);
    }
    const wrongUser = await assignNpi(qn, 'npi-lead', 'csr');
    expect(wrongUser.statusCode, wrongUser.body).toBe(422);
    expect(await handoffRow(qn)).toMatchObject({ npiEngineerId: null, completedAt: null });

    // The lead assigns.
    tick();
    const assignedAt = clock;
    const res = await assignNpi(qn, 'npi-lead', 'post-award');
    expect(res.statusCode, res.body).toBe(200);
    const body = HandoffResponse.parse(res.json());
    expect(body.customerDecision.handoff).toMatchObject({
      completed: true,
      acceptedOn: today(),
      receivingRole: 'npi_post_award_pm',
    });
    expect(body.customerDecision.handoffAssignment?.npi).toMatchObject({ assigneeId: engId });
    expect(body.customerDecision.handoffAssignment?.npi.assignedByName).toBeTruthy();
    expect(await handoffRow(qn)).toMatchObject({
      npiEngineerId: engId,
      npiAssignedBy: leadId,
      npiAssignedAt: assignedAt,
      completedAt: assignedAt,
      completedBy: leadId,
      acceptedOn: today(),
      receivingRole: 'npi_post_award_pm',
      receivingContactName: body.customerDecision.handoffAssignment?.npi.assigneeName,
      csrUserId: null,
    });
    // Audited (before and after) and on the timeline.
    const audits = await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.quoteId, (await quoteRow(qn)).id),
          eq(schema.auditEvent.entity, 'handoff_record'),
          eq(schema.auditEvent.actorId, leadId),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.before).toMatchObject({ npiEngineerId: null, completedAt: null });
    expect(audits[0]!.after).toMatchObject({
      npiEngineerId: engId,
      source: 'handoff:npi_assignment',
    });
    const [event] = await events(qn, 'handoff_npi_assigned');
    expect(event!.payload).toMatchObject({ from: null, to: engId, accepted: true });
    // The engineer and the KAM are told once each.
    for (const channel of ['in_app', 'email'] as const) {
      const told = (await fb36Notices(qn, channel)).filter(
        ([, t]) => t !== 'quote.handoff_npi_review',
      );
      expect(told.map(([u, t]) => `${u} ${t}`).sort(), channel).toEqual(
        [`${engId} quote.handoff_assigned`, `${kamId} quote.handoff_accepted`].sort(),
      );
    }

    // The quote now waits on the KAM at G6, and G6 Advance passes with nobody ticking the old box.
    expect((await detail(qn)).nextStep).toMatchObject({
      waitingOn: 'kam',
      state: 'at_gate',
      yourMove: true,
    });
    ok(await decide(qn, 'G6', { outcomeKey: 'advance', reasonCode: 'po' }, 'kam'));
    expect(await quoteRow(qn)).toMatchObject({ stageKey: 'AWARDED', status: 'closed' });

    // A change on Closed – Won keeps the acceptance and its date.
    tick(24 * HOUR);
    const before = await handoffRow(qn);
    ok(await assignNpi(qn, 'admin', 'post-award'), 200); // same person: no change
    expect(await handoffRow(qn)).toEqual(before);
  });

  it('a hand-off the KAM accepted by hand keeps its acceptance fields; the lead may still assign', async () => {
    const qn = await inCommit();
    ok(
      await persona('kam').put(`/api/v1/quotes/${qn}/handoff`, {
        cerStatus: 'not_required',
        receivingRole: 'commercial_activation',
        receivingContactName: 'Pat Doe',
        acceptedOn: today(),
        complete: true,
      }),
      200,
    );
    const byHand = await handoffRow(qn);
    await npi(true);
    // Accepted with no engineer: it does not wait on the lead.
    expect((await detail(qn)).nextStep).toMatchObject({ waitingOn: 'kam', state: 'at_gate' });
    tick();
    ok(await assignNpi(qn, 'npi-lead', 'post-award'), 200);
    const after = await handoffRow(qn);
    expect(after).toMatchObject({
      completedAt: byHand.completedAt,
      completedBy: byHand.completedBy,
      acceptedOn: byHand.acceptedOn,
      receivingRole: 'commercial_activation',
      receivingContactName: 'Pat Doe',
      npiEngineerId: await userId('post-award'),
    });
    const [event] = await events(qn, 'handoff_npi_assigned');
    expect(event!.payload).toMatchObject({ accepted: false });
  });

  it('only in Commit & Hand Off or Closed – Won', async () => {
    await npi(true);
    const qn = await inCustomerDecision();
    const res = await assignNpi(qn, 'admin', 'post-award');
    expect(res.statusCode, res.body).toBe(409);
    // The NPI hand-off lead cannot even read it yet (FB-35): refused before the stage check.
    const lead = await assignNpi(qn, 'npi-lead', 'post-award');
    expect([403, 404]).toContain(lead.statusCode);
  });

  it('a re-quote and a new award reset the assignments and notify again', async () => {
    await npi(true);
    await csr(true);
    const qn = await inCommit();
    ok(await assignNpi(qn, 'npi-lead', 'post-award'), 200);
    ok(await assignCsr(qn, 'csr-lead', 'csr'), 200);
    expect(await handoffRow(qn)).toMatchObject({
      npiEngineerId: await userId('post-award'),
      csrUserId: await userId('csr'),
    });
    ok(
      await decide(
        qn,
        'G6',
        {
          outcomeKey: 'requote',
          reasonCode: 'volume_change',
          targetStageKey: 'QUOTING',
          note: 'Volume changed since the quote',
        },
        'kam',
      ),
    );
    tick();
    await recordPrice(qn);
    await releaseFromQuoting(qn);
    const reviewsBefore = (await fb36Notices(qn)).filter(([, t]) => t.endsWith('_review')).length;
    ok(await award(qn));
    expect(await handoffRow(qn)).toMatchObject({
      npiEngineerId: null,
      npiAssignedBy: null,
      npiAssignedAt: null,
      csrUserId: null,
      csrAssignedBy: null,
      csrAssignedAt: null,
      completedAt: null,
    });
    const reviewsAfter = (await fb36Notices(qn)).filter(([, t]) => t.endsWith('_review')).length;
    expect(reviewsAfter - reviewsBefore).toBe(2);
    expect((await detail(qn)).nextStep).toMatchObject({ state: 'handoff_review' });
  });
});

describe('handoff_csr_assignment_enabled on: a CSR lead assigns the CSR (N1201-12)', () => {
  it('the CSR leads are told at the award; the lead assigns; the CSR is told, not the KAM; G6 does not need a CSR', async () => {
    await csr(true);
    const qn = await inCustomerDecision();
    ok(await award(qn));
    const csrId = await userId('csr');
    expect(await fb36Notices(qn)).toEqual([[await userId('csr-lead'), 'quote.handoff_csr_review']]);
    const leadView = (await detail(qn, 'csr-lead')).customerDecision.handoffAssignment!;
    expect(leadView.csr).toMatchObject({ enabled: true, canAssign: true });
    expect(leadView.csr.candidates.map((c) => c.id)).toContain(csrId);
    expect(leadView.npi).toMatchObject({ enabled: false, canAssign: false });

    for (const by of ['kam', 'npi-lead', 'csr']) {
      const res = await assignCsr(qn, by, 'csr');
      expect(res.statusCode, `${by}: ${res.body}`).toBe(403);
    }
    expect((await assignCsr(qn, 'csr-lead', 'post-award')).statusCode).toBe(422);
    ok(await assignCsr(qn, 'csr-lead', 'csr'), 200);
    expect(await handoffRow(qn)).toMatchObject({
      csrUserId: csrId,
      csrAssignedBy: await userId('csr-lead'),
      completedAt: null,
    });
    expect((await fb36Notices(qn)).filter(([, t]) => t === 'quote.handoff_assigned')).toEqual([
      [csrId, 'quote.handoff_assigned'],
    ]);
    expect((await fb36Notices(qn)).some(([, t]) => t === 'quote.handoff_accepted')).toBe(false);
    const [event] = await events(qn, 'handoff_csr_assigned');
    expect(event!.payload).toMatchObject({ to: csrId });

    // The CSR sees the quote and who is assigned.
    expect((await detail(qn, 'csr')).customerDecision.handoffAssignment?.csr.assigneeId).toBe(
      csrId,
    );

    // G6 closes Won on the KAM's manual acceptance (the NPI switch is off); no CSR rule.
    ok(
      await persona('kam').put(`/api/v1/quotes/${qn}/handoff`, {
        cerStatus: 'not_required',
        receivingRole: 'commercial_activation',
        receivingContactName: 'Pat Doe',
        acceptedOn: today(),
        complete: true,
      }),
      200,
    );
    ok(await decide(qn, 'G6', { outcomeKey: 'advance', reasonCode: 'po' }, 'kam'));
  });

  it('an Admin can assign both, so a quote is never stuck', async () => {
    await npi(true);
    await csr(true);
    const qn = await inCommit();
    ok(await assignNpi(qn, 'admin', 'post-award'), 200);
    ok(await assignCsr(qn, 'admin', 'csr'), 200);
    expect(await handoffRow(qn)).toMatchObject({
      npiAssignedBy: await userId('admin'),
      csrAssignedBy: await userId('admin'),
    });
  });
});

describe('an acceptance made by an assignment holds whatever handoff_receiving_roles says (review blocker)', () => {
  const ONLY_CA = [{ code: 'commercial_activation', label: 'Commercial Activation' }];
  async function withReceivingRoles(value: unknown, fn: () => Promise<void>) {
    const [before] = await db.db.execute<{ value: unknown }>(
      sql`select value from app_setting where key = 'handoff_receiving_roles'`,
    );
    await db.db.execute(
      sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = 'handoff_receiving_roles'`,
    );
    try {
      await fn();
    } finally {
      await db.db.execute(
        sql`update app_setting set value = ${JSON.stringify(before!.value)}::jsonb where key = 'handoff_receiving_roles'`,
      );
    }
  }
  const saveCer = (qn: string) =>
    persona('kam').put(`/api/v1/quotes/${qn}/handoff`, {
      cerStatus: 'not_required',
      notes: 'Synthetic note',
    });

  it('the code is missing from the list: the assignment accepts with no role, the KAM saves the CER, G6 closes Won', async () => {
    await npi(true);
    const qn = await inCommit();
    await withReceivingRoles(ONLY_CA, async () => {
      ok(await assignNpi(qn, 'npi-lead', 'post-award'), 200);
      expect(await handoffRow(qn)).toMatchObject({
        receivingRole: null,
        completedBy: await userId('npi-lead'),
      });
      ok(await saveCer(qn), 200);
      expect(await handoffRow(qn)).toMatchObject({
        cerStatus: 'not_required',
        receivingRole: null,
      });
      ok(await decide(qn, 'G6', { outcomeKey: 'advance', reasonCode: 'po' }, 'kam'));
    });
    expect(await quoteRow(qn)).toMatchObject({ stageKey: 'AWARDED', status: 'closed' });
  });

  it('an Admin removes the stored code after the assignment: the KAM still saves the CER', async () => {
    await npi(true);
    const qn = await inCommit();
    ok(await assignNpi(qn, 'admin', 'post-award'), 200);
    expect((await handoffRow(qn)).receivingRole).toBe('npi_post_award_pm');
    // The KAM's notice names whoever assigned (here an Admin), not "the NPI hand-off lead".
    const [kamNotice] = await db.db
      .select({ body: schema.notification.body })
      .from(schema.notification)
      .where(
        and(
          eq(schema.notification.quoteId, (await quoteRow(qn)).id),
          eq(schema.notification.type, 'quote.handoff_accepted'),
          eq(schema.notification.channel, 'in_app'),
        ),
      );
    expect(kamNotice!.body).not.toMatch(/NPI hand-off lead/);
    await withReceivingRoles(ONLY_CA, async () => {
      ok(await saveCer(qn), 200);
      ok(await decide(qn, 'G6', { outcomeKey: 'advance', reasonCode: 'po' }, 'kam'));
    });
    expect(await handoffRow(qn)).toMatchObject({
      cerStatus: 'not_required',
      receivingRole: 'npi_post_award_pm',
    });
  });
});

/**
 * FB-42 (Dec 4 QuoteFlow Sync; provisional): the NPI picker follows `handoff_npi_assignee_roles`
 * (N1204-14) and a CSR lead's picker follows their team in `csr_teams` (N1204-15). Emails here are the
 * synthetic personas' example.com addresses; the setting ships empty.
 */
describe('FB-42: the pickers follow handoff_npi_assignee_roles and csr_teams', () => {
  async function setJson(key: string, value: unknown) {
    await db.db.execute(
      sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
    );
  }
  const emailOf = async (key: string) => {
    const [u] = await db.db
      .select({ email: schema.appUser.email, upn: schema.appUser.upn })
      .from(schema.appUser)
      .where(eq(schema.appUser.id, await userId(key)));
    return (u!.email ?? u!.upn).toUpperCase();
  };
  const candidates = async (qn: string, by: string, part: 'npi' | 'csr') =>
    (await detail(qn, by)).customerDecision.handoffAssignment![part].candidates.map((c) => c.id);

  beforeAll(async () => {
    await userId('product-engineer');
  });
  afterEach(async () => {
    await setJson('handoff_npi_assignee_roles', ['PostAward']);
    await setJson('csr_teams', []);
  });

  it('seeds both settings as today: PostAward only, no teams', async () => {
    const rows = await db.db
      .select({ key: schema.appSetting.key, value: schema.appSetting.value })
      .from(schema.appSetting)
      .where(inArray(schema.appSetting.key, ['handoff_npi_assignee_roles', 'csr_teams']))
      .orderBy(schema.appSetting.key);
    expect(rows).toEqual([
      { key: 'csr_teams', value: [] },
      { key: 'handoff_npi_assignee_roles', value: ['PostAward'] },
    ]);
  });

  it('the NPI picker offers the roles the setting names, and the server refuses any other', async () => {
    await npi(true);
    const qn = await inCommit();
    const pe = await userId('product-engineer');
    const pa = await userId('post-award');
    // Seeded: the NPI project engineer only.
    expect(await candidates(qn, 'npi-lead', 'npi')).toContain(pa);
    expect(await candidates(qn, 'npi-lead', 'npi')).not.toContain(pe);
    expect((await assignNpi(qn, 'npi-lead', 'product-engineer')).statusCode).toBe(422);
    // ProductEngineer only.
    await setJson('handoff_npi_assignee_roles', ['ProductEngineer']);
    expect(await candidates(qn, 'npi-lead', 'npi')).toEqual([pe]);
    expect((await assignNpi(qn, 'npi-lead', 'post-award')).statusCode).toBe(422);
    ok(await assignNpi(qn, 'npi-lead', 'product-engineer'), 200);
    expect(await handoffRow(qn)).toMatchObject({ npiEngineerId: pe });
    // The product engineer reads the quote it was given, and edits nothing.
    expect(
      (await detail(qn, 'product-engineer')).customerDecision.handoffAssignment?.npi,
    ).toMatchObject({ assigneeId: pe, canAssign: false });
  });

  it('no team (the seed, or a lead not listed): every active CSR, as before', async () => {
    await csr(true);
    const qn = await inCommit();
    const csrId = await userId('csr');
    expect(await candidates(qn, 'csr-lead', 'csr')).toContain(csrId);
    await setJson('csr_teams', [
      { leadEmail: 'someone.else@example.com', memberEmails: ['nobody@example.com'] },
    ]);
    expect(await candidates(qn, 'csr-lead', 'csr')).toContain(csrId);
    ok(await assignCsr(qn, 'csr-lead', 'csr'), 200);
  });

  it('a lead with a team sees only their team, matched by email without regard to case; the server refuses anyone else', async () => {
    await csr(true);
    const csrId = await userId('csr');
    const lead = await emailOf('csr-lead');
    // A team without the CSR: nobody to offer, and the assignment is refused.
    await setJson('csr_teams', [{ leadEmail: lead, memberEmails: ['nobody@example.com'] }]);
    const qn = await inCommit();
    expect(await candidates(qn, 'csr-lead', 'csr')).toEqual([]);
    const refused = await assignCsr(qn, 'csr-lead', 'csr');
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.body).toContain('your own team');
    expect((await handoffRow(qn)).csrUserId).toBeNull();
    // An Admin is offered everyone and may assign anyone.
    expect(await candidates(qn, 'admin', 'csr')).toContain(csrId);
    // The CSR on the lead's team (the email upper-cased in the setting): offered and assigned.
    await setJson('csr_teams', [
      { leadEmail: lead, memberEmails: ['nobody@example.com', await emailOf('csr')] },
    ]);
    expect(await candidates(qn, 'csr-lead', 'csr')).toEqual([csrId]);
    ok(await assignCsr(qn, 'csr-lead', 'csr'), 200);
    expect((await handoffRow(qn)).csrUserId).toBe(csrId);
  });

  it('an Admin assigns a CSR outside every team', async () => {
    await csr(true);
    await setJson('csr_teams', [
      { leadEmail: await emailOf('csr-lead'), memberEmails: ['nobody@example.com'] },
    ]);
    const qn = await inCommit();
    ok(await assignCsr(qn, 'admin', 'csr'), 200);
  });
});
