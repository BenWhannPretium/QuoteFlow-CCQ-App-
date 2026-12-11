import {
  DEV_USER_HEADER,
  IntakeDraft,
  MeResponse,
  QuoteDetail,
  RequoteResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, uuidv7, type DbClient } from '@ccq/db';
import { addCalendarDays, proposalCalendarDate } from '@ccq/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, prepareBom, prepareModels } from './model-helpers';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-62 (N1210-25): the "nothing has changed" re-quote of an expired quote. `full` (the
 * default) is FB-26 unchanged; `unchanged` copies the engineering inputs, cost lines and capacity rows
 * (never the sign-off, pricing, terms or decisions), goes straight to Engineering review, and the existing
 * G2 path follows with a new capacity sign-off. The switch hides the choice. Synthetic data only.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-10-30T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};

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
  const send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) =>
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
    patch: (url: string, body?: unknown) => send('PATCH', url, body),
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
const today = () => proposalCalendarDate(clock);

const SHIP_TO = {
  line1: '1 Test St',
  city: 'Testville',
  state: 'MO',
  postal: '63101',
  country: 'US',
};

async function request(sfOpportunityId: string): Promise<IntakeDraftData> {
  const sf = SfOpportunityDetail.parse(
    (await persona('kam').get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`)).json(),
  );
  return {
    sfOpportunityId,
    sfOpportunityName: sf.opportunity.name,
    customer: {
      status: 'existing',
      sfAccountId: sf.account?.id ?? sf.opportunity.accountId,
      name: sf.account?.name ?? sf.opportunity.accountName,
    },
    shipTo: SHIP_TO,
    shipToDefault: SHIP_TO,
    requestClass: 'CCQ',
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 300_000,
    quoteNeededBy: addCalendarDays(today(), 60),
    description: 'Synthetic re-quote test',
    commentsForEngineering: 'Same tooling as the last quote',
    // FB-49: the distributor flag and the end user are copied by a re-quote.
    customerIsDistributor: true,
    endUserName: 'Synthetic Retail Brand',
  };
}

const item = (key: string, over: Partial<IntakeItemData> = {}): IntakeItemData => ({
  key,
  label: '16 oz bottle',
  productFamily: 'BOTTLE',
  components: ['CONTAINER'],
  // FB-51: a blend's rows are copied with the item.
  resin: 'BLEND',
  resinBlend: [
    { resin: 'HDPE', pct: 50 },
    { resin: 'LDPE', pct: 50 },
  ],
  neckDiameter: '38',
  neckFinishType: '400',
  pcrLevel: '0',
  // FB-48: the colour box and the like item are copied with the item.
  colorAdded: true,
  colorType: 'IN_HOUSE',
  likeItemRef: 'LIKE-REQ-001',
  heightMm: 180,
  widthOrDiameterMm: 65,
  depthMm: 65,
  gramWeightG: 24,
  packagingType: 'BULK',
  estAnnualVolume: 750_000,
  productNeededBy: addCalendarDays(today(), 150),
  containerSize: '16 oz',
  standardDescription: '16 oz Bottle, HDPE',
  drawingStatus: 'HAVE_DRAWING',
  ...over,
});

async function submitDraft(data: IntakeDraftData, by = 'kam') {
  const res = await persona(by).post('/api/v1/quotes/drafts', { data });
  ok(res);
  const sub = await persona(by).post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub);
  const { quoteNumber } = SubmitIntakeResponse.parse(sub.json());
  created.push(quoteNumber);
  return quoteNumber;
}

/** One item, all the way to Customer Decision (validity = issued + 30 days). */
async function inCustomerDecision() {
  const qn = await submitDraft({ ...(await request(await nextFree())), items: [item(uuidv7())] });
  ok(await decide(qn, 'G1', { outcomeKey: 'advance' }, 'sales-leader'));
  ok(
    await persona('eng-lead').put(`/api/v1/quotes/${qn}/eng-review`, {
      processType: 'EBM',
      machineType: 'EBM',
      plantCode: 'AURORA',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: [{ lineKey: 'molds', amountUsd: 40_000 }],
      toolingNotes: 'Reuse the 2025 mold base',
      // FB-46 (N1208-02, N1208-06): shown read only on the re-quote's "From the expired quote" panel.
      colorLetdownPct: 4.5,
      likeItemNote: 'Bottle 1234, 16 oz round',
    }),
    200,
  );
  ok(
    await persona('eng-lead').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      rows: [
        {
          site: 'AURORA',
          lineAsset: 'Line 4',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: '2026-10-26',
          analystId: await userId('engineer'),
        },
      ],
    }),
    200,
  );
  await signOffCapacity(app, qn);
  // The $40,000 molds line means capital is needed: the equipment BOM is on file.
  await prepareBom(app, qn);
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
  return qn;
}

const quoteRow = async (qn: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.quoteNumber, qn)))[0]!;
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
    .where(eq(schema.auditEvent.quoteId, (await quoteRow(qn)).id))
    .orderBy(asc(schema.auditEvent.at));
const requote = (qn: string, body: Record<string, unknown>, by = 'kam') =>
  persona(by).post(`/api/v1/quotes/${qn}/requote`, body);
/** After the validity date (US Central): the proposal has expired. */
const lapse = async (qn: string) => {
  const until = (await quoteRow(qn)).validityUntil!;
  clock = new Date(`${addCalendarDays(until, 1)}T18:00:00Z`);
};

const setSetting = (key: string, value: unknown) =>
  db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb62_requote');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
  for (const key of ['kam', 'sales-leader', 'eng-lead', 'engineer', 'pricing', 'finance']) {
    await userId(key);
  }
}, 120_000);
afterAll(async () => {
  await app.close();
});

/** An expired quote, re-quoted in `mode` (omitted = the default), the draft submitted as it is. */
async function requoted(
  mode?: 'full' | 'unchanged',
  beforeSubmit: () => Promise<void> = async () => {},
) {
  const qn = await inCustomerDecision();
  await lapse(qn);
  const res = await requote(qn, {
    note: 'The customer said yes after the validity date',
    reasonCode: 'validity_lapsed',
    ...(mode ? { mode } : {}),
  });
  ok(res, 200);
  const started = RequoteResponse.parse(res.json());
  // The needed-by date is left for the KAM to enter (FB-26).
  ok(
    await persona('kam').patch(`/api/v1/quotes/drafts/${started.draftId}`, {
      data: { quoteNeededBy: addCalendarDays(today(), 30) },
    }),
    200,
  );
  await beforeSubmit();
  const sub = await persona('kam').post(`/api/v1/quotes/drafts/${started.draftId}/submit`);
  ok(sub);
  const { quoteNumber, stageKey } = SubmitIntakeResponse.parse(sub.json());
  created.push(quoteNumber);
  return { old: qn, qn: quoteNumber, stageKey, started };
}

const rows = async (qn: string) => {
  const id = (await quoteRow(qn)).id;
  const [reviews, lines, capacity] = await Promise.all([
    db.db.select().from(schema.engReview).where(eq(schema.engReview.quoteId, id)),
    db.db.select().from(schema.engCostLine).where(eq(schema.engCostLine.quoteId, id)),
    db.db.select().from(schema.capacityEvidence).where(eq(schema.capacityEvidence.quoteId, id)),
  ]);
  return { reviews, lines, capacity };
};

describe('FB-62 the "nothing has changed" re-quote', () => {
  it('the default (full) is the re-quote as before: a new intake to G1, nothing of Engineering copied', async () => {
    const { qn, stageKey, started } = await requoted();
    expect(started.mode).toBe('full');
    expect(stageKey).toBe('INTAKE');
    expect((await quoteRow(qn)).requoteMode).toBe('full');
    const copied = await rows(qn);
    expect(copied.reviews).toHaveLength(0);
    expect(copied.lines).toHaveLength(0);
    expect(copied.capacity).toHaveLength(0);
    expect((await detail(qn)).requote?.unchanged).toBeNull();
  });

  it('"unchanged" copies engineering and capacity by the lists, never the sign-off or the utilization; G1 still qualifies it', async () => {
    const { old, qn, stageKey, started } = await requoted('unchanged');
    expect(started.mode).toBe('unchanged');
    // requote_unchanged_skip_g1 is seeded off: the sales leader qualifies it as any re-quote.
    expect(stageKey).toBe('INTAKE');
    ok(await decide(qn, 'G1', { outcomeKey: 'advance' }, 'sales-leader'));
    expect((await quoteRow(qn)).stageKey).toBe('ENG_REVIEW');
    const oldRow = await quoteRow(old);
    const row = await quoteRow(qn);
    expect(row.requoteMode).toBe('unchanged');
    expect(row.requotedFromQuoteId).toBe(oldRow.id);

    const before = await rows(old);
    const now = await rows(qn);
    expect(before.reviews[0]!.capacitySignoffStatus).toBe('approved');
    expect(now.reviews).toHaveLength(1);
    expect(now.reviews[0]).toMatchObject({
      processType: 'EBM',
      cavitation: 8,
      toolingNotes: 'Reuse the 2025 mold base',
      likeItemNote: 'Bottle 1234, 16 oz round',
      copiedFromQuoteId: oldRow.id,
      capacitySignoffStatus: null,
      capacitySignoffBy: null,
      acceptedAt: null,
    });
    expect(now.lines.map((l) => [l.lineKey, Number(l.amountUsd), l.copiedFromQuoteId])).toEqual([
      ['molds', 40_000, oldRow.id],
    ]);
    expect(now.capacity).toHaveLength(1);
    expect(before.capacity[0]!.utilizationAfterPct).not.toBeNull();
    expect(now.capacity[0]).toMatchObject({
      site: 'AURORA',
      lineAsset: 'Line 4',
      copiedFromQuoteId: oldRow.id,
      // The calculated utilization is not copied: the capacity owner's save calculates it again.
      utilizationAfterPct: null,
      // Required columns: the earlier analysis's, until the capacity owner saves the rows again.
      analysisDate: before.capacity[0]!.analysisDate,
      analystId: before.capacity[0]!.analystId,
    });
    // Nothing of pricing comes with it.
    expect(
      await db.db
        .select()
        .from(schema.pricingRecord)
        .where(eq(schema.pricingRecord.quoteId, row.id)),
    ).toHaveLength(0);

    // The audit names the source; the timeline calls out the expiry.
    const audit = (await audits(qn)).map((a) => a.after as Record<string, unknown> | null);
    expect(audit).toContainEqual(
      expect.objectContaining({
        event: 'quote.requote_copied',
        copiedFrom: old,
        reviews: 1,
        costLines: 1,
        capacityRows: 1,
      }),
    );
    expect(audit).not.toContainEqual(
      expect.objectContaining({ event: 'quote.requote_unchanged_routed' }),
    );
    const [createdEvent] = await events(qn, 'quote_created');
    expect(createdEvent!.payload).toMatchObject({
      requoteOf: old,
      requoteExpiredOn: oldRow.validityUntil,
      requoteMode: 'unchanged',
    });

    const d = await detail(qn, 'eng-lead');
    expect(d.requote?.unchanged).toEqual({
      changed: false,
      confirmedAt: null,
      confirmedByName: null,
    });
    expect(d.requote?.requoteOf).toMatchObject({ quoteNumber: old, at: oldRow.validityUntil });

    // The capacity sign-off is required again: G2 Advance is refused until the scheduler signs off.
    const early = await decide(qn, 'G2', { outcomeKey: 'proceed' }, 'eng-lead');
    expect(early.statusCode, early.body).toBe(422);

    // "Nothing has changed: confirm": recorded (timeline, audit), decides nothing.
    const confirm = await persona('eng-lead').post(`/api/v1/quotes/${qn}/requote-confirm`, {
      costLines: true,
      packOut: true,
      capacity: true,
    });
    ok(confirm, 200);
    expect((await quoteRow(qn)).stageKey).toBe('ENG_REVIEW');
    expect(await events(qn, 'requote_unchanged_confirmed')).toHaveLength(1);
    expect((await audits(qn)).map((a) => (a.after as { event?: string } | null)?.event)).toContain(
      'quote.requote_unchanged_confirmed',
    );
    const confirmed = (await detail(qn, 'eng-lead')).requote?.unchanged;
    expect(confirmed?.changed).toBe(false);
    expect(confirmed?.confirmedAt).toBeTruthy();
    // An unticked box is refused.
    const partial = await persona('eng-lead').post(`/api/v1/quotes/${qn}/requote-confirm`, {
      costLines: true,
      packOut: true,
      capacity: false,
    });
    expect(partial.statusCode, partial.body).toBe(400);

    // A change made by Engineering shows as "changed since the earlier quote".
    ok(
      await persona('eng-lead').put(`/api/v1/quotes/${qn}/eng-review`, {
        processType: 'EBM',
        machineType: 'EBM',
        plantCode: 'AURORA',
        cavitation: 10,
        cycleTimeS: 14.5,
        costLines: [{ lineKey: 'molds', amountUsd: 40_000 }],
      }),
      200,
    );
    expect((await detail(qn, 'eng-lead')).requote?.unchanged?.changed).toBe(true);

    // Then the existing path: the sign-off, the BOM (a file is not copied), and G2 Advance to Quoting.
    await signOffCapacity(app, qn);
    await prepareBom(app, qn);
    ok(await decide(qn, 'G2', { outcomeKey: 'proceed' }, 'eng-lead'));
    expect((await quoteRow(qn)).stageKey).toBe('QUOTING');
  });

  it('with requote_unchanged_skip_g1 on, it goes past G1 straight to Engineering review (audited)', async () => {
    await setSetting('requote_unchanged_skip_g1', true);
    try {
      const { qn, stageKey } = await requoted('unchanged');
      expect(stageKey).toBe('ENG_REVIEW');
      const audit = (await audits(qn)).map((a) => a.after as Record<string, unknown> | null);
      expect(audit).toContainEqual(
        expect.objectContaining({ event: 'quote.requote_unchanged_routed', route: 'engineering' }),
      );
      expect((await rows(qn)).capacity).toHaveLength(1);
    } finally {
      await setSetting('requote_unchanged_skip_g1', false);
    }
  });

  it('switched off after the draft started: submitted as a full re-quote, nothing copied', async () => {
    try {
      const { qn, stageKey, started } = await requoted('unchanged', async () => {
        await setSetting('requote_unchanged_enabled', false);
      });
      expect(started.mode).toBe('unchanged');
      expect(stageKey).toBe('INTAKE');
      expect((await quoteRow(qn)).requoteMode).toBe('full');
      const copied = await rows(qn);
      expect(copied.reviews).toHaveLength(0);
      expect(copied.lines).toHaveLength(0);
      expect(copied.capacity).toHaveLength(0);
      const audit = (await audits(qn)).map((a) => (a.after as { event?: string } | null)?.event);
      expect(audit).not.toContain('quote.requote_copied');
    } finally {
      await setSetting('requote_unchanged_enabled', true);
    }
  });

  it('confirm: the engineering lead or the assigned engineer; another engineer is refused', async () => {
    const { qn } = await requoted('unchanged');
    ok(await decide(qn, 'G1', { outcomeKey: 'advance' }, 'sales-leader'));
    const confirm = (who: string) =>
      persona(who).post(`/api/v1/quotes/${qn}/requote-confirm`, {
        costLines: true,
        packOut: true,
        capacity: true,
      });
    // An engineer not assigned to this quote: 403, nothing recorded.
    const refused = await confirm('engineer');
    expect(refused.statusCode, refused.body).toBe(403);
    expect(await events(qn, 'requote_unchanged_confirmed')).toHaveLength(0);
    // Assigned, the same engineer may confirm; so may the lead.
    ok(
      await persona('eng-lead').post(`/api/v1/quotes/${qn}/assignment`, {
        engineerId: await userId('engineer'),
      }),
      200,
    );
    ok(await confirm('engineer'), 200);
    ok(await confirm('eng-lead'), 200);
    expect(await events(qn, 'requote_unchanged_confirmed')).toHaveLength(2);
    // Roles without engReview.edit never reach the service.
    for (const who of ['kam', 'pricing', 'finance']) {
      expect((await confirm(who)).statusCode).toBe(403);
    }
  });

  it('confirm is refused on any other quote', async () => {
    const { qn } = await requoted();
    const res = await persona('eng-lead').post(`/api/v1/quotes/${qn}/requote-confirm`, {
      costLines: true,
      packOut: true,
      capacity: true,
    });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({ code: 'not_an_unchanged_requote' });
  });

  it('the switch off hides the choice and refuses the mode; the default still works', async () => {
    const qn = await inCustomerDecision();
    await lapse(qn);
    expect((await detail(qn)).requote).toMatchObject({ canStart: true, unchangedAvailable: true });
    await setSetting('requote_unchanged_enabled', false);
    try {
      expect((await detail(qn)).requote?.unchangedAvailable).toBe(false);
      const refused = await requote(qn, {
        note: 'Customer said yes',
        reasonCode: 'validity_lapsed',
        mode: 'unchanged',
      });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({ code: 'requote_mode_off' });
      expect((await quoteRow(qn)).status).toBe('active');
      ok(await requote(qn, { note: 'Customer said yes', reasonCode: 'validity_lapsed' }), 200);
    } finally {
      await setSetting('requote_unchanged_enabled', true);
    }
  });
});
