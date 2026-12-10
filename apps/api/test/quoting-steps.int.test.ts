import {
  AttachmentListResponse,
  AttachmentUploadResponse,
  IntakeDraft,
  MeResponse,
  ModelSummaryListResponse,
  QuoteDetail,
  ReviewSummary,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { isCommercialKey, toSnakeCase, type Role } from '@ccq/domain';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { prepareBom, uploadModel } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-07 (D-001, D-031; F-031, F-032, F-074, F-081, F-083; T-017 upload part, T-034): costing, then
 * ROI, then price approved, as steps inside Quoting. Pricing uploads the costing model, Finance the ROI
 * model (only when capital is required), the pricing lead approves the price (G3), optionally with an
 * updated price table. Each model is one record per quote with version history.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-11-09T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};

let free: string[] = [];
const as = (role: Role) => asRole(app, role);
const ids: Partial<Record<Role, string>> = {};
async function userId(role: Role): Promise<string> {
  ids[role] ??= MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;
  return ids[role];
}
const decide = (qn: string, gate: string, body: Record<string, unknown>, role: Role) =>
  as(role).post(`/api/v1/quotes/${qn}/gates/${gate}/decisions`, body);
const ok = (res: { statusCode: number; body: string }, status = 201) =>
  expect(res.statusCode, res.body).toBe(status);
const code = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;

async function prefill(sfOpportunityId: string, over: IntakeDraftData = {}) {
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
    productFamily: 'BOTTLE',
    components: ['CONTAINER'],
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS', // FB-15 (W13-02): required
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
    quoteNeededBy: '2026-12-15',
    productNeededBy: '2027-03-01',
    containerSize: '16 oz',
    standardDescription: '16 oz Bottle, HDPE',
    drawingStatus: 'HAVE_DRAWING',
    ...over,
  };
}

/** FB-17: switch the retired G2 outcome on (to record a historical decision) or off again. */
const setCapitalRequiredActive = (active: boolean) =>
  db.db.execute(
    sql`update gate_outcome_definition set active = ${active}
        where gate_key = 'G2' and key = 'capital_required'`,
  );

/**
 * A quote Engineering cleared into Quoting. FB-17 (W13-22): `proceed` is an Advance with $0 preliminary
 * capital; `capital_needed` an Advance with $250,000 and the equipment BOM on file; `capital_required` a
 * quote decided with the retired "Advance – capital required" outcome before FB-17 (history).
 */
async function inQuoting(g2: 'proceed' | 'capital_needed' | 'capital_required' = 'proceed') {
  const historical = g2 === 'capital_required';
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  const res = await as('KAM').post('/api/v1/quotes/drafts', { data: await prefill(id) });
  ok(res);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  ok(await decide(qn, 'G1', { outcomeKey: 'advance' }, 'SalesLeader'));
  ok(
    await as('EngLead').put(`/api/v1/quotes/${qn}/eng-review`, {
      processType: 'EBM',
      machineType: 'EBM',
      plantCode: 'AURORA',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: g2 === 'proceed' ? [] : [{ lineKey: 'unit_mold', amountUsd: 250_000 }],
    }),
    200,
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
    200,
  );
  await signOffCapacity(app, qn);
  // FB-06 (F-058) / FB-17: capital needed (and the historical "Capital required") needs the equipment
  // BOM on file.
  if (g2 !== 'proceed') await prepareBom(app, qn);
  if (historical) await setCapitalRequiredActive(true);
  try {
    ok(
      await decide(
        qn,
        'G2',
        historical ? { outcomeKey: g2, note: 'New mold set' } : { outcomeKey: 'proceed' },
        'EngLead',
      ),
    );
  } finally {
    if (historical) await setCapitalRequiredActive(false);
  }
  tick();
  return qn;
}

async function detail(qn: string, role: Role = 'Pricing') {
  const res = await as(role).get(`/api/v1/quotes/${qn}`);
  ok(res, 200);
  return QuoteDetail.parse(res.json());
}
const steps = async (qn: string, role: Role = 'Pricing') => (await detail(qn, role)).quoting.steps;
async function files(qn: string, role: Role = 'Pricing') {
  const res = await as(role).get(`/api/v1/quotes/${qn}/attachments`);
  ok(res, 200);
  return AttachmentListResponse.parse(res.json()).items;
}
const quoteId = async (qn: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.quoteNumber, qn)))[0]!.id;
async function notified(qn: string, type: string) {
  const rows = await db.db
    .select({ userId: schema.notification.userId, channel: schema.notification.channel })
    .from(schema.notification)
    .where(
      and(eq(schema.notification.quoteId, await quoteId(qn)), eq(schema.notification.type, type)),
    );
  return rows;
}
async function usersWithRole(role: string) {
  const rows = await db.db.execute<{ id: string }>(sql`
    select distinct u.id from app_user u join user_role r on r.user_id = u.id
    where r.role = ${role} and u.active`);
  return rows.map((r) => r.id).sort();
}

/** The pricer's part, ready for the lead: approval named, costing attested, capital status. */
async function pricingRecorded(qn: string) {
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('Pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      costingCompleted: true,
    }),
    200,
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
      capitalReadiness: 'pre_approved',
    }),
    200,
  );
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('quoting_steps');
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
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('F-083: the Finance role', () => {
  it('signs in with quote.read, roi.upload and roi.read, and nothing else (FB-42)', async () => {
    const me = MeResponse.parse((await as('Finance').get('/api/v1/me')).json());
    expect(me.roles).toEqual(['Finance']);
    // FB-42 (N1204-11; Ben, 2026-12-04): quote.read.commercialFields and offer.read (FB-20) are gone;
    // roi.read reads its own payback model back.
    expect([...me.permissions].sort()).toEqual(['quote.read', 'roi.read', 'roi.upload']);
  });

  it('reads the quote, its Quoting tab and its files; changes nothing else', async () => {
    const qn = await inQuoting('capital_needed');
    ok(await uploadModel(app, qn, 'cost_model', 'Pricing'));
    const d = await detail(qn, 'Finance');
    // FB-21 (N17-21): nobody asked Finance for a payback model, so the step says so; Finance may
    // still upload one.
    expect(d.quoting.steps.roi).toMatchObject({
      required: false,
      status: 'not_requested',
      canUpload: true,
    });
    // FB-42 (N1204-11): every figure is redacted for Finance; the costing workbook file stays readable
    // while finance_reads_costing_workbook is on (the seed).
    expect(d.quoting.commercialRedacted).toBe(true);
    const list = await files(qn, 'Finance');
    expect(list.map((f) => f.kind)).toContain('cost_model');
    expect(
      (await as('Finance').get(`/api/v1/attachments/${list[0]!.id}/download?format=json`))
        .statusCode,
    ).toBe(200);
    // Everything else is refused at the route gate.
    expect((await as('Finance').put(`/api/v1/quotes/${qn}/pricing-record`, {})).statusCode).toBe(
      403,
    );
    expect(
      (
        await as('Finance').put(`/api/v1/quotes/${qn}/capital-readiness`, {
          capitalReadiness: 'pending',
        })
      ).statusCode,
    ).toBe(403);
    expect((await uploadModel(app, qn, 'cost_model', 'Finance')).statusCode).toBe(403);
    expect((await as('Finance').get('/api/v1/queue/pricing')).statusCode).toBe(403);
    expect((await decide(qn, 'G3', { outcomeKey: 'submit' }, 'Finance')).statusCode).toBe(403);
    expect((await as('Finance').post('/api/v1/quotes/drafts', { data: {} })).statusCode).toBe(403);
  });
});

describe('D-001: costing, then ROI, then price approved (capital needed)', () => {
  it('FB-21: a quote decided "Advance – capital required" before FB-17 gets the hint, not a requirement', async () => {
    const s = await steps(await inQuoting('capital_required'));
    expect(s.roi.required).toBe(false);
    // The switched-off outcome keeps its label in the hint.
    expect(s.roi.reasons).toEqual(['Engineering’s decision: Advance – capital required']);
    expect(s.roi.hint).toBe(
      'Finance’s payback model may be useful here: Engineering’s decision: Advance – capital required',
    );
    expect([s.current, s.costing.status, s.roi.status, s.price.status]).toEqual([
      'costing',
      'waiting',
      'not_requested',
      'blocked',
    ]);
  });

  it('runs the sequence, versions every model, tells the next person and locks after G3', async () => {
    const qn = await inQuoting('capital_needed');
    let s = await steps(qn);
    expect(s.current).toBe('costing');
    // FB-17 (W13-22): the G2 Advance with preliminary capital above $0 flagged the quote capital likely.
    // FB-21: that is a hint; the payback step waits only once someone asks Finance.
    expect(s.roi.reasons).toEqual(['Capital is flagged likely']);
    expect([s.costing.status, s.roi.status, s.price.status]).toEqual([
      'waiting',
      'not_requested',
      'blocked',
    ]);

    // Step 2 cannot start before step 1, and costing cannot be attested without its model.
    const early = await uploadModel(app, qn, 'roi_model', 'Finance');
    expect(early.statusCode).toBe(409);
    expect(early.body).toContain('Costing comes first');
    const attest = await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      costingCompleted: true,
    });
    expect(attest.statusCode).toBe(422);
    expect(attest.body).toContain('Upload the costing model first');

    // Who may upload the costing model: Pricing and the pricing lead only.
    for (const role of ['KAM', 'SalesLeader', 'EngLead', 'Engineer'] as Role[]) {
      expect((await uploadModel(app, qn, 'cost_model', role)).statusCode, role).toBe(403);
    }

    // Step 1: costing. Version 1, then version 2 (T-034: one record, history kept, latest flagged).
    const v1 = await uploadModel(app, qn, 'cost_model', 'Pricing', 'Costing model.xlsx');
    ok(v1);
    expect(AttachmentUploadResponse.parse(v1.json()).item).toMatchObject({
      kind: 'cost_model',
      version: 1,
      current: true,
    });
    // FB-21 (N17-22): a costing upload no longer pages Finance; asking for the payback model does.
    expect(await notified(qn, 'quote.ready_for_roi')).toEqual([]);
    tick();
    const v2 = await uploadModel(app, qn, 'cost_model', 'Pricing', 'Costing model.xlsx');
    ok(v2);
    const second = AttachmentUploadResponse.parse(v2.json()).item;
    expect(second).toMatchObject({ version: 2, current: true });
    const models = (await files(qn)).filter((f) => f.kind === 'cost_model');
    expect(models.map((f) => [f.version, f.current, f.supersededById])).toEqual([
      [1, false, second.id],
      [2, true, null],
    ]);
    ok(await as('Pricing').get(`/api/v1/attachments/${models[0]!.id}/download?format=json`), 200);
    await pricingRecorded(qn);
    s = await steps(qn);
    expect(s.costing).toMatchObject({ status: 'done', attested: true });
    expect(s.costing.model).toMatchObject({
      version: 2,
      versions: 2,
      fileName: 'Costing model.xlsx',
    });
    expect(s.costing.attestedByName).toBeTruthy();
    expect([s.current, s.roi.status, s.price.status]).toEqual([
      'price',
      'not_requested',
      'waiting',
    ]);

    // FB-21: the pricing lead asks Finance for the payback model; Finance is told.
    ok(
      await as('PricingLead').post(`/api/v1/quotes/${qn}/quoting/payback-request`, {
        note: 'Board pack (synthetic)',
      }),
      200,
    );
    const finance = await usersWithRole('Finance');
    expect(
      (await notified(qn, 'quote.ready_for_roi'))
        .filter((n) => n.channel === 'in_app')
        .map((n) => n.userId)
        .sort(),
    ).toEqual(finance);
    s = await steps(qn);
    expect([s.current, s.roi.status, s.price.status]).toEqual(['roi', 'waiting', 'blocked']);

    // The lead cannot approve the price yet: the payback model asked for is missing.
    const noRoi = await decide(qn, 'G3', { outcomeKey: 'submit' }, 'PricingLead');
    expect(noRoi.statusCode).toBe(422);
    expect(noRoi.body).toContain('roi_required,payback_received');

    // Step 2: ROI. Pricing cannot upload it (no roi.upload); Finance can, and the lead is told.
    expect((await uploadModel(app, qn, 'roi_model', 'Pricing')).statusCode).toBe(403);
    tick();
    ok(await uploadModel(app, qn, 'roi_model', 'Finance', 'ROI board template.xlsx'));
    expect(
      (await notified(qn, 'quote.roi_uploaded'))
        .filter((n) => n.channel === 'in_app')
        .map((n) => n.userId)
        .sort(),
    ).toEqual(await usersWithRole('PricingLead'));
    s = await steps(qn);
    expect(s.roi).toMatchObject({ status: 'done', olderThanCostModel: false });
    expect(s.roi.model).toMatchObject({ version: 1, fileName: 'ROI board template.xlsx' });
    expect([s.current, s.price.status]).toEqual(['price', 'waiting']);
    expect(s.price.canUploadPriceTable).toBe(false); // the pricer is not the lead
    expect((await steps(qn, 'PricingLead')).price.canUploadPriceTable).toBe(true);

    // Step 3: the optional price table is the lead's; then the lead approves the price.
    expect((await uploadModel(app, qn, 'price_table', 'Pricing')).statusCode).toBe(403);
    ok(await uploadModel(app, qn, 'price_table', 'PricingLead'));
    const g3 = await decide(qn, 'G3', { outcomeKey: 'submit' }, 'PricingLead');
    ok(g3);
    s = await steps(qn);
    expect(s.current).toBe('done');
    expect(s.price).toMatchObject({ status: 'done' });
    expect(s.price.confirmedByName).toBeTruthy();
    expect(s.price.priceTable).toMatchObject({ version: 1 });

    // Locked after G3 (FB-01): 409 SECTION_LOCKED for every model, and the uploads are refused.
    for (const [kind, role] of [
      ['cost_model', 'Pricing'],
      ['roi_model', 'Finance'],
      ['price_table', 'PricingLead'],
    ] as const) {
      const locked = await uploadModel(app, qn, kind, role);
      expect(locked.statusCode, kind).toBe(409);
      expect(code(locked), kind).toBe('SECTION_LOCKED');
    }
    const fin = await steps(qn, 'Finance');
    expect([fin.costing.canUpload, fin.roi.canUpload, fin.price.canUploadPriceTable]).toEqual([
      false,
      false,
      false,
    ]);

    // Every step is on the timeline: who uploaded which version, and the approval.
    const events = await db.db
      .select({ type: schema.activityEvent.type, payload: schema.activityEvent.payload })
      .from(schema.activityEvent)
      .where(
        and(
          eq(schema.activityEvent.quoteId, await quoteId(qn)),
          eq(schema.activityEvent.type, 'attachment_uploaded'),
        ),
      );
    expect(
      events
        .map((e) => {
          const p = e.payload as { kind: string; version: number };
          return `${p.kind} v${p.version}`;
        })
        // The query has no ORDER BY and the test clock is fixed, so the rows can come back in any order:
        // compare as a set (this failed on CI when roi_model and price_table swapped).
        .sort(),
      // FB-06: Engineering's equipment BOM (uploaded before G2 "Capital required") is on the timeline too.
    ).toEqual(
      [
        'equipment_bom v1',
        'cost_model v1',
        'cost_model v2',
        'roi_model v1',
        'price_table v1',
      ].sort(),
    );
    const audits = await db.db
      .select({ action: schema.auditEvent.action, entity: schema.auditEvent.entity })
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.quoteId, await quoteId(qn)),
          eq(schema.auditEvent.entity, 'attachment'),
        ),
      );
    // 4 uploads + 1 supersede.
    // Four model uploads and the equipment BOM (FB-06).
    expect(audits.filter((a) => a.action === 'upload')).toHaveLength(5);
    expect(audits.filter((a) => a.action === 'update')).toHaveLength(1);

    // A send-back to Quoting reopens the steps: a new version, costing to attest again, uploads open.
    tick();
    ok(
      await decide(
        qn,
        'G4',
        {
          outcomeKey: 'return',
          reasonCode: 'missing_information',
          note: 'Re-check the price',
          targetStageKey: 'QUOTING',
        },
        'Approver',
      ),
    );
    s = await steps(qn);
    expect([s.current, s.costing.status, s.price.status]).toEqual([
      'costing',
      'waiting',
      'blocked',
    ]);
    expect(s.costing.model).toMatchObject({ version: 2 });
    expect(s.costing.canUpload).toBe(true);
    expect((await steps(qn, 'Finance')).roi.status).toBe('done');
  });
});

describe('payback not requested (FB-21)', () => {
  it('shows "not requested", accepts an unasked payback upload (leads told) and lets the lead approve', async () => {
    const qn = await inQuoting('proceed');
    const s0 = await steps(qn);
    expect(s0.roi).toMatchObject({ required: false, status: 'not_requested' });
    expect(s0.roi.notRequiredText).toMatch(/^Not requested/);
    ok(await uploadModel(app, qn, 'cost_model', 'Pricing'));
    // Finance is not paged on a costing upload.
    expect(await notified(qn, 'quote.ready_for_roi')).toEqual([]);
    // Finance may upload without a request; only the pricing leads are told.
    ok(await uploadModel(app, qn, 'roi_model', 'Finance'));
    expect(
      (await notified(qn, 'quote.roi_uploaded'))
        .filter((n) => n.channel === 'in_app')
        .map((n) => n.userId)
        .sort(),
    ).toEqual(await usersWithRole('PricingLead'));
    await pricingRecorded(qn);
    expect((await steps(qn)).current).toBe('price');
    ok(await decide(qn, 'G3', { outcomeKey: 'submit' }, 'PricingLead'));
  });

  it('a $0 CER funding model or the capital-likely flag suggests a payback model (roi_required_when hint)', async () => {
    const qn = await inQuoting('proceed');
    const id = await quoteId(qn);
    await db.db.execute(sql`update quote set tooling_funding_model = 'ZERO_CER' where id = ${id}`);
    expect((await steps(qn)).roi.reasons).toEqual([
      'Tooling funding: $0 CER (customer-reimbursed capital)',
    ]);
    await db.db.execute(
      sql`update quote set tooling_funding_model = 'COMPANY_FUNDED', capital_likely = true where id = ${id}`,
    );
    expect((await steps(qn)).roi.reasons).toEqual(['Capital is flagged likely']);
  });
});

describe('versions (F-074)', () => {
  it('removing the current version (within the window) makes the previous one current again', async () => {
    const qn = await inQuoting('proceed');
    ok(await uploadModel(app, qn, 'cost_model', 'Pricing', 'v1.xlsx'));
    const v2 = AttachmentUploadResponse.parse(
      (await uploadModel(app, qn, 'cost_model', 'Pricing', 'v2.xlsx')).json(),
    ).item;
    ok(await as('Pricing').delete(`/api/v1/attachments/${v2.id}`), 204);
    const left = (await files(qn)).filter((f) => f.kind === 'cost_model');
    expect(left.map((f) => [f.fileName, f.version, f.current])).toEqual([['v1.xlsx', 1, true]]);
    expect((await steps(qn)).costing.model).toMatchObject({ version: 1, versions: 1 });
    // The next upload is version 3: numbers never repeat.
    expect(
      AttachmentUploadResponse.parse((await uploadModel(app, qn, 'cost_model', 'Pricing')).json())
        .item.version,
    ).toBe(3);
  });

  it('the models are uploaded on the Quoting tab, never on an intake draft or before Quoting', async () => {
    const draft = await as('KAM').post('/api/v1/quotes/drafts', {
      data: await prefill(free.shift()!),
    });
    ok(draft);
    const body = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
    const boundary = '----ccqdraft';
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\ncost_model\r\n--${boundary}\r\nContent-Disposition: form-data; name="size"\r\n\r\n${body.length}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="c.xlsx"\r\n\r\n`,
      ),
      body,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/quotes/drafts/${IntakeDraft.parse(draft.json()).id}/attachments`,
      headers: { 'x-dev-user': 'kam', 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('uploaded on the Quoting tab');
  });
});

describe('open quotes from before FB-07 (grandfathered)', () => {
  it('keep working without a costing model and show "no model on file"', async () => {
    const qn = await inQuoting('proceed');
    const id = await quoteId(qn);
    // As migration 0031 leaves them: costing attested, no model, requirement grandfathered.
    await db.db.execute(sql`
      update pricing_record set costing_completed = true, costing_attested_at = now(),
        cost_model_requirement = 'grandfathered'
      where quote_id = ${id}`);
    const s = await steps(qn);
    expect(s.costing).toMatchObject({ status: 'done', noModelOnFile: true, model: null });
    const d = await detail(qn);
    expect(d.quoting.pricingRecord!.warnings.map((w) => w.code)).toContain('NO_COST_MODEL_ON_FILE');
    ok(
      await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
        approvedBy: await userId('Pricing'),
      }),
      200,
    );
    ok(
      await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
        capitalReadiness: 'not_required',
      }),
      200,
    );
    ok(await decide(qn, 'G3', { outcomeKey: 'submit' }, 'PricingLead'));
  });
});

describe('F-081: "Price approved"', () => {
  it('the gate and its Advance say it', async () => {
    const qn = await inQuoting('proceed');
    const d = await detail(qn, 'PricingLead');
    const action = d.availableActions.find((a) => a.gateKey === 'G3' && a.outcomeKey === 'submit');
    expect(action?.outcomeLabel).toBe('Advance – price approved');
    expect(action?.gateLabel).toBe('Price approved');
    const cfg = await as('PricingLead').get('/api/v1/config/public');
    expect(cfg.body).toContain('"Price approved"');
    expect(cfg.body).not.toContain('capital ready');
  });
});

/**
 * FB-42 (N1204-11; Ben, 2026-12-04, from Bailey Schmitt's ask at the Dec 4 QuoteFlow Sync): Finance
 * uploads the payback model and sees no price, margin or capital figure, no price table, no offer letter
 * and no costing summary. The costing workbook file stays readable while `finance_reads_costing_workbook`
 * is on (the seed, provisional). Checked on the response bodies; every other role's bodies are unchanged.
 */
describe('FB-42 (N1204-11): what Finance reads', () => {
  const setCostingWorkbook = (on: boolean) =>
    db.db.execute(
      sql`update app_setting set value = ${JSON.stringify(on)}::jsonb
          where key = 'finance_reads_costing_workbook'`,
    );
  const summaries = async (qn: string, role: Role) => {
    const res = await as(role).get(`/api/v1/quotes/${qn}/model-summaries`);
    ok(res, 200);
    return ModelSummaryListResponse.parse(res.json()).summaries;
  };
  const kinds = (items: { kind: string }[]) => [...new Set(items.map((i) => i.kind))].sort();
  /** The kinds the role's timeline names in file events (uploads and removals). */
  const fileEventKinds = async (qn: string, role: Role) => {
    const res = await as(role).get(`/api/v1/quotes/${qn}/timeline?limit=100`);
    ok(res, 200);
    return [
      ...new Set(
        res
          .json<{ items: { type: string; payload: Record<string, unknown> }[] }>()
          .items.filter((i) => i.type === 'attachment_uploaded' || i.type === 'attachment_removed')
          .map((i) => String(i.payload.kind)),
      ),
    ].sort();
  };
  const paybackNotices = async (qn: string) =>
    db.db
      .select({ body: schema.notification.body, payload: schema.notification.payload })
      .from(schema.notification)
      .where(
        and(
          eq(schema.notification.quoteId, await quoteId(qn)),
          eq(schema.notification.type, 'quote.ready_for_roi'),
        ),
      );

  it('the costing workbook follows the setting; the payback request stops saying "build it from the costing model"', async () => {
    const qn = await inQuoting('capital_needed');
    ok(await uploadModel(app, qn, 'cost_model', 'Pricing'));
    const costing = (await files(qn)).find((f) => f.kind === 'cost_model')!;
    await setCostingWorkbook(false);
    try {
      // Finance: no costing file in the list, the download is not found, the step says it is on file.
      expect(kinds(await files(qn, 'Finance'))).toEqual(['equipment_bom']);
      // Nor does the timeline name it to Finance.
      expect(await fileEventKinds(qn, 'Finance')).toEqual(['equipment_bom']);
      expect(await fileEventKinds(qn, 'Pricing')).toEqual(['cost_model', 'equipment_bom']);
      const dl = await as('Finance').get(`/api/v1/attachments/${costing.id}/download?format=json`);
      expect(dl.statusCode).toBe(404);
      const fin = await steps(qn, 'Finance');
      expect(fin.costing).toMatchObject({ model: null, modelHidden: true, summaryVisible: false });
      expect(fin.costing.status).toBe((await steps(qn)).costing.status);
      // Every other role: unchanged.
      expect(kinds(await files(qn, 'Pricing'))).toEqual(['cost_model', 'equipment_bom']);
      const pr = await steps(qn, 'Pricing');
      expect(pr.costing).toMatchObject({ modelHidden: false, summaryVisible: true });
      expect(pr.costing.model).toMatchObject({ version: 1 });
      ok(await as('Pricing').get(`/api/v1/attachments/${costing.id}/download?format=json`), 200);

      // The payback request asked while the setting is off: the bell and the email drop the sentence.
      ok(
        await as('PricingLead').post(`/api/v1/quotes/${qn}/quoting/payback-request`, {
          note: 'Board pack (synthetic)',
        }),
        200,
      );
      const rows = await paybackNotices(qn);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.body).not.toContain('costing model');
        expect(r.body).toContain('Upload it on the Quoting tab.');
        expect(r.payload).toMatchObject({ costingFile: 'no' });
      }
    } finally {
      await setCostingWorkbook(true);
    }
    // On again (the seed): Finance reads the costing workbook file, never its summary.
    expect(kinds(await files(qn, 'Finance'))).toEqual(['cost_model', 'equipment_bom']);
    ok(await as('Finance').get(`/api/v1/attachments/${costing.id}/download?format=json`), 200);
    expect((await steps(qn, 'Finance')).costing).toMatchObject({
      modelHidden: false,
      summaryVisible: false,
    });
  });

  it('Finance reads its payback model and summary, never the price table, the offer letter, the costing summary or a figure; other roles unchanged', async () => {
    const qn = await inQuoting('capital_needed');
    ok(await uploadModel(app, qn, 'cost_model', 'Pricing'));
    await pricingRecorded(qn);
    ok(await as('PricingLead').post(`/api/v1/quotes/${qn}/quoting/payback-request`, {}), 200);
    // Finance asked: the bell and the email say to build from the costing model (the setting is on).
    const asked = await paybackNotices(qn);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((r) => r.body.includes('Build it from the costing model'))).toBe(true);
    expect(asked.every((r) => !('costingFile' in (r.payload as object)))).toBe(true);
    tick();
    ok(await uploadModel(app, qn, 'roi_model', 'Finance', 'Payback (synthetic).xlsx'));
    ok(await uploadModel(app, qn, 'price_table', 'PricingLead'));

    // The Quoting view.
    const fin = await detail(qn, 'Finance');
    const pr = await detail(qn, 'Pricing');
    expect(fin.quoting.commercialRedacted).toBe(true);
    expect(pr.quoting.commercialRedacted).toBe(false);
    expect(fin.quoting.pricingRecord ?? null).toBeNull();
    expect(fin.quoting.pricingRecords ?? []).toEqual([]);
    expect(pr.quoting.pricingRecord).toBeTruthy();
    expect(fin.quoting.steps.roi.model).toMatchObject({ fileName: 'Payback (synthetic).xlsx' });
    expect(fin.quoting.steps.price).toMatchObject({ priceTable: null, priceTableHidden: true });
    expect(pr.quoting.steps.price.priceTable).toMatchObject({ version: 1 });
    expect(pr.quoting.steps.price.priceTableHidden).toBe(false);
    // The priority: the raw value behind a commercial input is hidden; points stay.
    for (const b of fin.priority.breakdown.filter((x) => x.sensitive && !x.unknown)) {
      expect(b.raw, b.key).toBeNull();
    }
    expect(pr.priority.breakdown).toEqual((await detail(qn, 'PricingLead')).priority.breakdown);

    // The files: the payback model and the costing workbook (the setting is on); no price table.
    expect(kinds(await files(qn, 'Finance'))).toEqual(['cost_model', 'equipment_bom', 'roi_model']);
    const all = await files(qn, 'Pricing');
    expect(kinds(all)).toEqual(['cost_model', 'equipment_bom', 'price_table', 'roi_model']);
    expect(kinds(await files(qn, 'KAM'))).toEqual(kinds(all));
    const table = all.find((f) => f.kind === 'price_table')!;
    expect(
      (await as('Finance').get(`/api/v1/attachments/${table.id}/download?format=json`)).statusCode,
    ).toBe(404);
    ok(await as('KAM').get(`/api/v1/attachments/${table.id}/download?format=json`), 200);
    const roi = all.find((f) => f.kind === 'roi_model')!;
    ok(await as('Finance').get(`/api/v1/attachments/${roi.id}/download?format=json`), 200);

    // The model summaries: the payback one only.
    expect(kinds(await summaries(qn, 'Finance'))).toEqual(['roi_model']);
    const prSummaries = kinds(await summaries(qn, 'Pricing'));
    expect(prSummaries).toEqual(expect.arrayContaining(['cost_model', 'roi_model']));
    expect(kinds(await summaries(qn, 'Approver'))).toEqual(prSummaries);

    // Routes gated on the figures or the offer letter: refused.
    for (const url of [
      `/api/v1/quotes/${qn}/pricing-context`,
      `/api/v1/quotes/${qn}/offer-letter`,
    ]) {
      expect((await as('Finance').get(url)).statusCode, url).toBe(403);
    }

    // The review summary (Final Review): the lead approves the price, the quote moves on.
    ok(await decide(qn, 'G3', { outcomeKey: 'submit' }, 'PricingLead'));
    const review = async (role: Role) => {
      const res = await as(role).get(`/api/v1/quotes/${qn}/review-summary`);
      ok(res, 200);
      return ReviewSummary.parse(res.json());
    };
    // FB-41 (N1204-04): the seed hides the capital warning on Final Review. With nothing hidden it shows,
    // so its words can be checked for each reader; the seed is put back afterwards.
    const hidden = await db.db.execute<{ value: unknown }>(
      sql`select value from app_setting where key = 'final_review_hidden_warnings'`,
    );
    const setHidden = (value: unknown) =>
      db.db.execute(
        sql`update app_setting set value = ${JSON.stringify(value)}::jsonb
            where key = 'final_review_hidden_warnings'`,
      );
    await setHidden([]);
    try {
      const finReview = await review('Finance');
      const apReview = await review('Approver');
      expect(finReview.commercialRedacted).toBe(true);
      expect(apReview.commercialRedacted).toBe(false);
      expect(kinds(finReview.attachments)).not.toContain('price_table');
      expect(kinds(finReview.attachments)).toContain('roi_model');
      expect(kinds(apReview.attachments)).toEqual(
        expect.arrayContaining(['cost_model', 'price_table', 'roi_model']),
      );

      // Finance's whole bodies: no key the sensitivity registry calls commercial (priceTableHidden is the
      // flag that says the table is withheld, not a figure), and the $250,000 preliminary capital nowhere,
      // in a field or a sentence (the timeline's capital_needed event, the review's capital warning).
      const bodies: Record<string, unknown> = {};
      for (const path of ['', '/attachments', '/model-summaries', '/timeline', '/review-summary']) {
        const res = await as('Finance').get(`/api/v1/quotes/${qn}${path}`);
        ok(res, 200);
        bodies[path || '/'] = res.json();
      }
      expect(commercialKeyPaths(bodies)).toEqual([]);
      const text = JSON.stringify(bodies);
      // ("250,000" alone is also the revenue band's boundary in the priority explanation, not a figure.)
      for (const figure of ['250000', '$250,000', '$250 000']) expect(text).not.toContain(figure);
      expect(text).toContain(
        'Capital is needed: the preliminary capital is above the capital-needed threshold',
      );
      // The approver still reads the figure (rule 2 for every other role).
      expect(apReview.warnings.map((w) => w.message)).toContain(
        'Capital is needed: preliminary capital $250,000',
      );
    } finally {
      await setHidden(hidden[0]?.value ?? []);
    }
    const timeline = async (role: Role) =>
      (await as(role).get(`/api/v1/quotes/${qn}/timeline`))
        .json<{
          items: { type: string; payload: Record<string, unknown> }[];
        }>()
        .items.find((i) => i.type === 'capital_needed')!.payload;
    expect(await timeline('Finance')).not.toHaveProperty('prelimCapitalUsd');
    expect(await timeline('PricingLead')).toMatchObject({ prelimCapitalUsd: 250_000 });
    // The timeline names no file Finance may not open: no price-table upload; the pricing lead sees it.
    expect(await fileEventKinds(qn, 'Finance')).toEqual([
      'cost_model',
      'equipment_bom',
      'roi_model',
    ]);
    expect(await fileEventKinds(qn, 'PricingLead')).toEqual([
      'cost_model',
      'equipment_bom',
      'price_table',
      'roi_model',
    ]);

    // The capacity CSV: the columns the Engineering tab strips go out blank for Finance.
    const csv = async (role: Role) => {
      const res = await as(role).get(`/api/v1/quotes/${qn}/capacity-evidence.csv`);
      ok(res, 200);
      const [header, row] = res.body.trim().split(/\r?\n/);
      // Commas inside quoted cells (the basis label) are not separators.
      const split = (line: string) =>
        line
          .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
          .map((c) => c.replace(/^\uFEFF?"?|"$/g, '').replace(/""/g, '"'));
      const cols = split(header!);
      const cells = split(row!);
      return Object.fromEntries(cols.map((c, i) => [c, cells[i]]));
    };
    const finCsv = await csv('Finance');
    const leadCsv = await csv('PricingLead');
    for (const col of [
      'assumed_effectiveness_pct',
      'cycle_time_s',
      'utilization_before_pct',
      'utilization_after_pct',
      'annual_capacity_units',
      'status',
    ]) {
      expect(finCsv[col], col).toBe('');
    }
    expect(leadCsv).toMatchObject({ assumed_effectiveness_pct: '70', cycle_time_s: '14.5' });
    expect(finCsv.site).toBe(leadCsv.site);
  });
});

/**
 * Paths (`a.b[0].c`) of every key the sensitivity registry calls commercial that carries a figure: a
 * number, or an object or list (`null` is a withheld value). A commercial-sounding key holding a string or
 * a flag is not a figure (`priceBasis` is the delivery term, `pricerAssignedAt` a time, `priceTableHidden`
 * the flag that says the table is withheld); the Price step itself is a container and is walked into.
 * Figures written into strings are checked separately, by their text.
 */
function commercialKeyPaths(value: unknown, path = '', ancestors: string[] = []): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => commercialKeyPaths(v, `${path}[${i}]`, ancestors));
  }
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(isCommercialKey(k, ancestors) &&
    v !== null &&
    (typeof v === 'number' || (typeof v === 'object' && !`${path}.${k}`.endsWith('.steps.price')))
      ? [`${path}.${k}`]
      : []),
    ...commercialKeyPaths(v, `${path}.${k}`, [...ancestors, toSnakeCase(k)]),
  ]);
}

/**
 * FB-42 (N1204-12): a user with the Pricing role only saves the price approval on a quote assigned to
 * them. quoting.edit is not qualified by assignment (the matrix grants it to Pricing outright), so a
 * pricer the quote is not assigned to may save it too; only the lead-review lock stops them.
 */
describe('FB-42 (N1204-12): the pricer saves the price approval', () => {
  const save = async (qn: string) =>
    as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('Pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      pricingBasisNote: 'Synthetic basis',
    });

  it('on a quote assigned to them', async () => {
    const qn = await inQuoting();
    ok(
      await as('PricingLead').post(`/api/v1/quotes/${qn}/pricing-assignment`, {
        pricerId: await userId('Pricing'),
      }),
      200,
    );
    const me = MeResponse.parse((await as('Pricing').get('/api/v1/me')).json());
    expect(me.roles).toEqual(['Pricing']);
    ok(await save(qn), 200);
    expect((await detail(qn)).quoting.pricingRecord).toMatchObject({
      pricingBasisNote: 'Synthetic basis',
    });
  });

  it('on a quote assigned to someone else, or to nobody (quoting.edit is not assignment-qualified)', async () => {
    const qn = await inQuoting();
    ok(await save(qn), 200);
    ok(
      await as('PricingLead').post(`/api/v1/quotes/${qn}/pricing-assignment`, {
        pricerId: await userId('PricingLead'),
      }),
      200,
    );
    ok(await save(qn), 200);
  });
});
