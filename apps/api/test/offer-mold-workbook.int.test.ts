import {
  AttachmentUploadResponse,
  IntakeDraft,
  MeResponse,
  ModelSummaryListResponse,
  ModelSummaryReadAgainResponse,
  OfferLetterResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { type Role } from '@ccq/domain';
import { buildErfCostingWorkbook } from '@ccq/integrations/test/synthetic-workbooks';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, uploadModelFile } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * The offer letter Molds from the costing workbook: the ERF costing map reads the capital block's "Customer
 * Funded" (Summary!V23 for item 1) as offer_mold_charge. On a real Postgres, with the synthetic ERF-shaped
 * workbook (V23 = 50,000, made up):
 *
 *   - uploaded with the cells, a customer-funded letter prints it as Molds;
 *   - in Customer Decision, a workbook read before the cells existed is read again (Pricing, the pricing
 *     lead, Admin; never the KAM, Approver or Engineer) to add them, once, audited; the letter then prints it;
 *   - a read that would change a figure the approvers saw is refused, and nothing is inserted.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-12-04T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};
const BULK_CAP = 2;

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

const KEY = (n: number) => `0193f2a0-0000-4000-8000-${String(n).padStart(12, '0')}`;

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
    requestClass: 'CCQ',
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 300_000,
    quoteNeededBy: '2026-12-15',
    priceBasis: 'FOB_PLANT',
    freightType: 'VAN',
  } satisfies IntakeDraftData;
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
  colorType: 'NATURAL',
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
const ITEMS = (n: number): IntakeItemData[] =>
  [item(KEY(1)), item(KEY(2), { label: '24 oz bottle', containerSize: '24 oz' })].slice(0, n);

const itemIds = async (quoteId: string) =>
  (
    await db.db
      .select()
      .from(schema.quoteItem)
      .where(eq(schema.quoteItem.quoteId, quoteId))
      .orderBy(asc(schema.quoteItem.itemNo))
  ).map((i) => i.id);

async function setSetting(key: string, value: unknown) {
  await db.db.update(schema.appSetting).set({ value }).where(eq(schema.appSetting.key, key));
}
async function getSetting(key: string) {
  const [row] = await db.db
    .select({ value: schema.appSetting.value })
    .from(schema.appSetting)
    .where(eq(schema.appSetting.key, key));
  return row!.value;
}

/** Submitted, G1 advanced, every item engineered, G2 decided: in Quoting. */
async function inQuoting(n = 2) {
  const draft = await as('KAM').post('/api/v1/quotes/drafts', {
    data: { ...(await request(nextFree())), items: ITEMS(n) },
  });
  ok(draft, 201);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(draft.json()).id}/submit`,
  );
  ok(sub, 201);
  const { quoteNumber: qn, quoteId } = SubmitIntakeResponse.parse(sub.json());
  ok(
    await as('SalesLeader').post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      outcomeKey: 'advance',
    }),
    201,
  );
  const items = await itemIds(quoteId);
  for (const itemId of items) {
    ok(
      await as('EngLead').put(`/api/v1/quotes/${qn}/eng-review`, {
        itemId,
        plantCode: 'AURORA',
        machineType: 'EBM',
        processType: 'EBM',
        cavitation: 8,
        cycleTimeS: 14.5,
        prelimCapitalUsd: 0,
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
            analysisDate: '2026-12-01',
            analystId: await userId('Engineer'),
          },
        ],
      }),
    );
  }
  await signOffCapacity(app, qn);
  ok(
    await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, { outcomeKey: 'proceed' }),
    201,
  );
  tick();
  return { qn, quoteId, items };
}

async function uploadCosting(qn: string, workbook?: Buffer) {
  const res = await uploadModelFile(
    app,
    qn,
    'cost_model',
    'Pricing',
    'costing.synthetic.xlsx',
    workbook ?? (await buildErfCostingWorkbook()),
  );
  ok(res, 201);
  return AttachmentUploadResponse.parse(res.json()).item.id;
}

/** Attested and approved: G3 sends the quote to Final Review. */
async function g3(qn: string) {
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('Pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      erfRefs: ['ERF26-401'],
      costingCompleted: true,
    }),
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
      capitalReadiness: 'pre_approved',
    }),
  );
  ok(
    await as('PricingLead').post(`/api/v1/quotes/${qn}/gates/G3/decisions`, {
      outcomeKey: 'submit',
    }),
    201,
  );
  tick();
}

/** The terms checked, the capital terms confirmed and G4 approved: in Customer Decision. */
async function released(qn: string) {
  ok(
    await as('KAM').put(`/api/v1/quotes/${qn}/terms`, {
      termsPaymentTermsCode: 'NET_30',
      termsToolingCommitment: false,
      checked: true,
    }),
  );
  await confirmCapitalTerms(app, qn);
  ok(
    await as('Approver').post(`/api/v1/quotes/${qn}/gates/G4/decisions`, { outcomeKey: 'approve' }),
    201,
  );
  tick();
}

async function summaries(qn: string, role: Role = 'Pricing') {
  const res = await as(role).get(`/api/v1/quotes/${qn}/model-summaries`);
  ok(res);
  return ModelSummaryListResponse.parse(res.json());
}
const readAgain = (qn: string, attachmentId: string, role: Role) =>
  as(role).post(`/api/v1/quotes/${qn}/attachments/${attachmentId}/model-summary/read-again`);
const offerView = async (qn: string) => {
  const res = await as('KAM').get(`/api/v1/quotes/${qn}/offer-letter`);
  ok(res);
  return OfferLetterResponse.parse(res.json());
};
const code = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;

async function auditAfter(entity: string, quoteId: string | null) {
  return db.db
    .select()
    .from(schema.auditEvent)
    .where(
      quoteId === null
        ? and(eq(schema.auditEvent.entity, entity), sql`${schema.auditEvent.quoteId} is null`)
        : and(eq(schema.auditEvent.entity, entity), eq(schema.auditEvent.quoteId, quoteId)),
    )
    .orderBy(desc(schema.auditEvent.at), desc(schema.auditEvent.id));
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('offer_mold_workbook');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
    modelSummaryBulkCap: BULK_CAP,
  });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(3);
}, 120_000);
afterAll(async () => {
  await app.close();
});

/** The seeded costing map without the offer letter Molds cells (as FB-40 shipped it), for `fn`. */
async function withoutMoldCells<T>(fn: () => Promise<T>): Promise<T> {
  const maps = (await getSetting('model_summary_templates')) as {
    templateId: string;
    fields: { key: string }[];
  }[];
  await setSetting(
    'model_summary_templates',
    maps.map((m) =>
      m.templateId === 'erf_costing_pre_makeover'
        ? { ...m, fields: m.fields.filter((f) => f.key !== 'offer_mold_charge') }
        : m,
    ),
  );
  try {
    return await fn();
  } finally {
    await setSetting('model_summary_templates', maps);
  }
}

describe('Offer letter Molds from the costing workbook (Customer Funded)', () => {
  const customerFunded = (quoteId: string) =>
    db.db
      .update(schema.quote)
      .set({ toolingFundingModel: 'CUSTOMER_FUNDED' })
      .where(eq(schema.quote.id, quoteId));
  const reads = (attachmentId: string) =>
    db.db
      .select({ readNo: schema.modelSummary.readNo })
      .from(schema.modelSummary)
      .where(eq(schema.modelSummary.attachmentId, attachmentId));

  it('a workbook uploaded with Customer Funded prints it as Molds', async () => {
    const { qn, quoteId } = await inQuoting(1);
    await uploadCosting(qn);
    await g3(qn);
    await released(qn);
    // After the release: confirming the capital terms sets the funding model.
    await customerFunded(quoteId);
    const v = await offerView(qn);
    expect(v.blockers.map((b) => b.code)).not.toContain('missing_required_row');
    expect(v.preview!.items[0]!.moldCharge).toBe('$50,000.00');
  });

  it('in Customer Decision, a workbook read before the Molds cells is read again to add them, and only that', async () => {
    const { qn, quoteId } = await inQuoting(1);
    const costId = await withoutMoldCells(() => uploadCosting(qn));
    await g3(qn);
    await released(qn);
    // After the release: confirming the capital terms sets the funding model.
    await customerFunded(quoteId);
    // Blocked: no Molds in the workbook as read, no Engineering lines, and the customer funds tooling.
    const before = await offerView(qn);
    expect(before.blockers.map((b) => b.code)).toContain('missing_required_row');

    // The maps gained figures since the read: offered to whoever may upload the costing, and Admin.
    expect((await summaries(qn, 'Pricing')).summaries[0]!.canReadAgain).toBe(true);
    for (const role of ['KAM', 'Approver', 'Engineer'] as Role[]) {
      const res = await readAgain(qn, costId, role);
      expect(res.statusCode, `${role}: ${res.body}`).toBe(403);
    }
    const res = await readAgain(qn, costId, 'Pricing');
    ok(res);
    expect(ModelSummaryReadAgainResponse.parse(res.json())).toMatchObject({
      readNo: 2,
      status: 'complete',
    });
    const after = await offerView(qn);
    expect(after.blockers.map((b) => b.code)).not.toContain('missing_required_row');
    expect(after.preview!.items[0]!.moldCharge).toBe('$50,000.00');
    // Read with today's maps now: no further read is offered or accepted.
    expect((await summaries(qn, 'Pricing')).summaries[0]!.canReadAgain).toBe(false);
    const again = await readAgain(qn, costId, 'Admin');
    expect(again.statusCode, again.body).toBe(409);
    expect(code(again)).toBe('SECTION_LOCKED');
    const [audit] = await auditAfter('model_summary', quoteId);
    expect(audit!.after).toMatchObject({ event: 'model_summary.read_again', readNo: 2 });
  });

  it('refuses a read that would change a figure the approvers saw; nothing is inserted', async () => {
    const { qn, quoteId } = await inQuoting(1);
    const costId = await withoutMoldCells(() => uploadCosting(qn));
    await g3(qn);
    await released(qn);
    // After the release: confirming the capital terms sets the funding model.
    await customerFunded(quoteId);
    // A map edited after the read: the Molds cells added, and the total cost read from another row.
    const maps = (await getSetting('model_summary_templates')) as {
      templateId: string;
      fields: { key: string; ref: string }[];
    }[];
    await setSetting(
      'model_summary_templates',
      maps.map((m) =>
        m.templateId === 'erf_costing_pre_makeover'
          ? {
              ...m,
              fields: m.fields.map((f) => (f.key === 'unit_cost' ? { ...f, ref: 'B16' } : f)),
            }
          : m,
      ),
    );
    try {
      const res = await readAgain(qn, costId, 'PricingLead');
      expect(res.statusCode, res.body).toBe(409);
      expect(code(res)).toBe('would_change_figures');
      expect(await reads(costId)).toHaveLength(1);
      // Audited, and not offered again under these maps (to the one refused, or to Admin).
      const [refusal] = await auditAfter('attachment', quoteId);
      expect(refusal!.after).toMatchObject({
        event: 'model_summary.read_again_refused',
        why: 'figures',
      });
      expect((await summaries(qn, 'PricingLead')).summaries[0]!.canReadAgain).toBe(false);
      expect((await summaries(qn, 'Admin')).summaries[0]!.canReadAgain).toBe(false);
    } finally {
      await setSetting('model_summary_templates', maps);
    }
  });

  it("refuses a read that would replace Engineering's Molds on the approved letter", async () => {
    const { qn, quoteId, items } = await inQuoting(1);
    const costId = await withoutMoldCells(() => uploadCosting(qn));
    await g3(qn);
    await released(qn);
    await customerFunded(quoteId);
    // Engineering's customer-funded tooling, entered before G2 (written directly: the section is locked).
    await db.db
      .insert(schema.engCostLine)
      .values({ quoteId, quoteItemId: items[0]!, lineKey: 'molds', amountUsd: 1_500 });
    const before = await offerView(qn);
    expect(before.blockers.map((b) => b.code)).not.toContain('missing_required_row');
    const approvedMolds = before.preview!.items[0]!.moldCharge;
    expect(approvedMolds).not.toBe('$50,000.00');

    // Reading the workbook's 50,000 would replace the figure the approvers saw: refused.
    expect((await summaries(qn, 'Pricing')).summaries[0]!.canReadAgain).toBe(true);
    const res = await readAgain(qn, costId, 'Pricing');
    expect(res.statusCode, res.body).toBe(409);
    expect(code(res)).toBe('would_change_figures');
    expect(await reads(costId)).toHaveLength(1);
    expect((await offerView(qn)).preview!.items[0]!.moldCharge).toBe(approvedMolds);
    const [refusal] = await auditAfter('attachment', quoteId);
    expect(refusal!.after).toMatchObject({
      event: 'model_summary.read_again_refused',
      why: 'offer_letter',
    });
    expect((await summaries(qn, 'Pricing')).summaries[0]!.canReadAgain).toBe(false);
  });
});
