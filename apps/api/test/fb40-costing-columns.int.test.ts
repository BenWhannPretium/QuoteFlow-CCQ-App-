import {
  AttachmentUploadResponse,
  GenerateOfferLetterResponse,
  IntakeDraft,
  MeResponse,
  ModelSummaryBulkReadAgainResponse,
  ModelSummaryListResponse,
  ModelSummaryReadAgainResponse,
  OfferLetterResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { ROLES, type Role } from '@ccq/domain';
import {
  buildErfCostingWorkbook,
  buildJunkWorkbook,
  ERF_SYNTHETIC_CUSTOMER,
  ERF_SYNTHETIC_LABELS,
} from '@ccq/integrations/test/synthetic-workbooks';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, uploadModel, uploadModelFile } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-40 (N1204-01): the offer letter reads the real costing workbook. On a real Postgres, with a synthetic
 * workbook shaped like the real one (`buildErfCostingWorkbook`: fifteen variant columns with made-up row-4
 * labels, a made-up customer name in row 5, a Revenue formula with cached values), read against the
 * seeded pre-makeover map that FB-40 switches on:
 *
 *   - the upload is read complete, with its variant columns; row 5 is never stored;
 *   - "Read the workbook again" inserts read 2 (the summary tables stay write-once), who may, audited;
 *   - the Admin's bulk read: the cap (lowered for the test), the counts, the audit;
 *   - each item's costing column: allowed and denied for every role in Quoting; after G3 the pricing lead
 *     fills a missing first choice, an approved choice cannot change (Admin included), the setting off
 *     accepts nothing, and nothing changes after the letter is generated;
 *   - the offer letter prices each item from its chosen column, and blocks with the plain text when one is
 *     missing.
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
const choose = (qn: string, itemId: string, attachmentId: string, col: string, role: Role) =>
  as(role).put(`/api/v1/quotes/${qn}/items/${itemId}/costing-column`, {
    attachmentId,
    variantCol: col,
  });
const readAgain = (qn: string, attachmentId: string, role: Role) =>
  as(role).post(`/api/v1/quotes/${qn}/attachments/${attachmentId}/model-summary/read-again`);
const offerView = async (qn: string) => {
  const res = await as('KAM').get(`/api/v1/quotes/${qn}/offer-letter`);
  ok(res);
  return OfferLetterResponse.parse(res.json());
};
const generate = (qn: string) =>
  as('KAM').post(`/api/v1/quotes/${qn}/offer-letter`, {
    attention: 'Alex Buyer',
    items: [],
    acknowledgedWarnings: ['wording_not_approved', 'no_attention', 'no_part_number'],
  });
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

/** The assigned pricer submits the quote's pricing to the lead (the lead-review lock). */
async function submitToLead(qn: string) {
  ok(
    await as('PricingLead').post(`/api/v1/quotes/${qn}/pricing-assignment`, {
      pricerId: await userId('Pricing'),
    }),
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('Pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      erfRefs: ['ERF26-402'],
      costingCompleted: true,
    }),
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
      capitalReadiness: 'pre_approved',
    }),
  );
  ok(await as('Pricing').post(`/api/v1/quotes/${qn}/quoting/submit`));
}

/** The seeded costing map switched off (as before FB-40), for the length of `fn`. */
async function withCostingMapOff<T>(fn: () => Promise<T>): Promise<T> {
  const maps = (await getSetting('model_summary_templates')) as {
    templateId: string;
    active: boolean;
  }[];
  await setSetting(
    'model_summary_templates',
    maps.map((m) => (m.templateId === 'erf_costing_pre_makeover' ? { ...m, active: false } : m)),
  );
  try {
    return await fn();
  } finally {
    await setSetting('model_summary_templates', maps);
  }
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb40_costing_columns');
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
  expect(free.length).toBeGreaterThanOrEqual(9);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('FB-40: the real-shaped costing workbook is read with its variant columns', () => {
  let qn: string;
  let quoteId: string;
  let items: string[];
  let costId: string;

  beforeAll(async () => {
    ({ qn, quoteId, items } = await inQuoting(2));
    costId = await uploadCosting(qn);
  }, 120_000);

  it('is read complete against the switched-on map, with all fifteen columns; row 5 is never stored', async () => {
    const v = await summaries(qn);
    const s = v.summaries.find((x) => x.kind === 'cost_model')!;
    expect(s).toMatchObject({
      status: 'complete',
      templateId: 'erf_costing_pre_makeover',
      readNo: 1,
      canReadAgain: false,
    });
    // The map's own fields stay in the summary; the variant figures are in the columns table.
    expect(s.fields.every((f) => f.variantCol === null)).toBe(true);
    const cols = v.costingColumns!;
    expect(cols.attachmentId).toBe(costId);
    expect(cols.variants.map((x) => x.col)).toEqual('BCDEFGHIJKLMNOP'.split(''));
    expect(cols.variants.map((x) => x.label)).toEqual(ERF_SYNTHETIC_LABELS);
    expect(cols.variants[0]!.fields[0]).toMatchObject({
      key: 'offer_piece_price',
      number: 80,
      unit: 'usd_per_1000',
    });
    const stored = await db.db
      .select()
      .from(schema.modelSummaryField)
      .where(eq(schema.modelSummaryField.quoteId, quoteId));
    expect(stored.some((f) => f.sheet === 'Summary' && /^[A-Z]+5$/.test(f.cellRef))).toBe(false);
    expect(JSON.stringify(stored)).not.toContain(ERF_SYNTHETIC_CUSTOMER);
  });

  it('two items and fifteen columns: each item needs a choice, with the advisory warning', async () => {
    const cols = (await summaries(qn)).costingColumns!;
    expect(cols.items.map((i) => [i.itemNo, i.status, i.col, i.canChoose])).toEqual([
      [1, 'missing', null, true],
      [2, 'missing', null, true],
    ]);
    expect(cols.warning).toBe('The offer letter will need a costing column for Item 1 and Item 2.');
    // Read-only for a role that cannot choose.
    const kam = (await summaries(qn, 'KAM')).costingColumns!;
    expect(kam.items.every((i) => !i.canChoose && i.cannotChooseReason === null)).toBe(true);
    // FB-42 (N1204-11): the columns are the costing summary's figures per column (the piece price
    // first), so Finance, which reads no costing summary, gets neither the summary nor its columns.
    const fin = await summaries(qn, 'Finance');
    expect(fin.costingColumns).toBeNull();
    expect(fin.summaries.map((s) => s.kind)).not.toContain('cost_model');
  });

  it('in Quoting: Pricing, the pricing lead and Admin choose; every other role is refused', async () => {
    for (const role of ROLES) {
      const res = await choose(qn, items[0]!, costId, 'C', role);
      if ((['Pricing', 'PricingLead', 'Admin'] as Role[]).includes(role)) {
        ok(res);
        const cols = ModelSummaryListResponse.parse(res.json()).costingColumns!;
        expect(cols.items[0]).toMatchObject({ status: 'chosen', col: 'C', afterG3: false });
      } else {
        expect([403, 404], `${role}: ${res.body}`).toContain(res.statusCode);
      }
    }
    const [last] = await auditAfter('quote_item_costing_variant', quoteId);
    expect(last!.after).toMatchObject({
      event: 'costing_column.chosen',
      itemNo: 1,
      variantCol: 'C',
      previousCol: 'C',
      afterG3: false,
    });
    // Insert-only: every choice is its own row.
    const rows = await db.db
      .select()
      .from(schema.quoteItemCostingVariant)
      .where(eq(schema.quoteItemCostingVariant.quoteId, quoteId));
    expect(rows).toHaveLength(3);
  });

  it('refuses a column the workbook does not have, and a stale workbook version', async () => {
    const unknown = await choose(qn, items[1]!, costId, 'Q', 'Pricing');
    expect(unknown.statusCode, unknown.body).toBe(422);
    const stale = await choose(qn, items[1]!, items[0]!, 'D', 'Pricing');
    expect(stale.statusCode, stale.body).toBe(409);
    expect(code(stale)).toBe('stale_costing_version');
  });

  it('the app role cannot change or delete a costing choice (insert-only)', async () => {
    for (const stmt of [
      sql`update quote_item_costing_variant set variant_col = 'B'`,
      sql`delete from quote_item_costing_variant`,
    ]) {
      const err = await db.db
        .transaction(async (tx) => {
          await tx.execute(sql`set local role ccq_app`);
          await tx.execute(stmt);
        })
        .then(
          () => null,
          (e: unknown) => e as { message: string; cause?: { message?: string } },
        );
      expect(err?.cause?.message ?? err?.message).toMatch(/permission denied/);
    }
  });
});

describe('FB-40: read the workbook again', () => {
  it('inserts read 2 against today’s maps; who may; audited; the summary stays write-once', async () => {
    const { qn, quoteId } = await inQuoting(1);
    const costId = await withCostingMapOff(() => uploadCosting(qn));
    let s = (await summaries(qn)).summaries.find((x) => x.kind === 'cost_model')!;
    expect(s).toMatchObject({ status: 'not_configured', readNo: 1, canReadAgain: true });
    // Only whoever uploads the costing workbook, or an Admin.
    for (const role of ['KAM', 'Finance', 'Engineer', 'Approver'] as Role[]) {
      const res = await readAgain(qn, costId, role);
      expect([403, 404], `${role}: ${res.body}`).toContain(res.statusCode);
    }
    expect((await summaries(qn, 'KAM')).summaries[0]!.canReadAgain).toBe(false);
    tick();
    const res = await readAgain(qn, costId, 'Pricing');
    ok(res);
    expect(ModelSummaryReadAgainResponse.parse(res.json())).toMatchObject({
      attachmentId: costId,
      readNo: 2,
      previousStatus: 'not_configured',
      status: 'complete',
      reasonText: null,
    });
    s = (await summaries(qn)).summaries.find((x) => x.kind === 'cost_model')!;
    expect(s).toMatchObject({ status: 'complete', readNo: 2, canReadAgain: false });
    const reads = await db.db
      .select({ readNo: schema.modelSummary.readNo, status: schema.modelSummary.status })
      .from(schema.modelSummary)
      .where(eq(schema.modelSummary.attachmentId, costId))
      .orderBy(asc(schema.modelSummary.readNo));
    expect(reads).toEqual([
      { readNo: 1, status: 'not_configured' },
      { readNo: 2, status: 'complete' },
    ]);
    const [audit] = await auditAfter('model_summary', quoteId);
    expect(audit).toMatchObject({ action: 'create' });
    expect(audit!.before).toMatchObject({ status: 'not_configured', readNo: 1 });
    expect(audit!.after).toMatchObject({
      event: 'model_summary.read_again',
      readNo: 2,
      status: 'complete',
    });
    // A complete summary in Quoting may be read again (Admin), never updated in place.
    ok(await readAgain(qn, costId, 'Admin'));
    for (const stmt of [
      sql`update model_summary set read_no = 9`,
      sql`delete from model_summary where read_no > 1`,
    ]) {
      const err = await db.db
        .transaction(async (tx) => {
          await tx.execute(sql`set local role ccq_app`);
          await tx.execute(stmt);
        })
        .then(
          () => null,
          (e: unknown) => e as { message: string; cause?: { message?: string } },
        );
      expect(err?.cause?.message ?? err?.message).toMatch(/permission denied/);
    }
  });

  it('refuses a version that is not current, and an attachment of another quote', async () => {
    const a = await inQuoting(1);
    const v1 = await uploadCosting(a.qn);
    tick();
    await uploadCosting(a.qn);
    const old = await readAgain(a.qn, v1, 'Pricing');
    expect(old.statusCode, old.body).toBe(409);
    expect(code(old)).toBe('not_current');
    const b = await inQuoting(1);
    expect((await readAgain(b.qn, v1, 'Pricing')).statusCode).toBe(404);
  });

  it('the Admin’s bulk read: capped, counted and audited, and it ends; others are refused', async () => {
    const quotes = [await inQuoting(1), await inQuoting(1), await inQuoting(1)];
    const junk = await inQuoting(1);
    await withCostingMapOff(async () => {
      for (const q of quotes) await uploadCosting(q.qn);
      // Read again under today's maps, this one is still not recognised: read once, then left alone.
      await uploadCosting(junk.qn, await buildJunkWorkbook());
    });
    // More price tables than the cap: no map reads a price table, so they are never candidates.
    for (const q of quotes) ok(await uploadModel(app, q.qn, 'price_table', 'PricingLead'), 201);
    expect(
      (await as('PricingLead').post('/api/v1/admin/model-summaries/read-again')).statusCode,
    ).toBe(403);
    const first = await as('Admin').post('/api/v1/admin/model-summaries/read-again');
    ok(first);
    const r1 = ModelSummaryBulkReadAgainResponse.parse(first.json());
    expect(r1).toMatchObject({ cap: BULK_CAP, candidates: 4, read: BULK_CAP, remaining: 2 });
    expect(r1.nowReadable).toBe(BULK_CAP);
    const [bulk] = await auditAfter('model_summary', null);
    expect(bulk!.after).toMatchObject({
      event: 'model_summary.read_again_bulk',
      candidates: 4,
      read: BULK_CAP,
      nowReadable: BULK_CAP,
    });
    const second = ModelSummaryBulkReadAgainResponse.parse(
      (await as('Admin').post('/api/v1/admin/model-summaries/read-again')).json(),
    );
    expect(second).toMatchObject({
      candidates: 2,
      read: 2,
      nowReadable: 1,
      stillNotReadable: 1,
      remaining: 0,
    });
    // Nothing is left: the unrecognised workbook was read with today's maps, the price tables have none.
    const third = ModelSummaryBulkReadAgainResponse.parse(
      (await as('Admin').post('/api/v1/admin/model-summaries/read-again')).json(),
    );
    expect(third).toMatchObject({ candidates: 0, read: 0, remaining: 0 });
    for (const q of quotes) {
      const s = (await summaries(q.qn)).summaries.find((x) => x.kind === 'cost_model')!;
      expect(s).toMatchObject({ status: 'complete', readNo: 2 });
    }
    const j = (await summaries(junk.qn)).summaries.find((x) => x.kind === 'cost_model')!;
    expect(j).toMatchObject({ status: 'unavailable', reason: 'not_recognised', readNo: 2 });
    const tables = await db.db
      .select({ readNo: schema.modelSummary.readNo })
      .from(schema.modelSummary)
      .where(eq(schema.modelSummary.kind, 'price_table'));
    expect(tables.length).toBe(3);
    expect(tables.every((t) => t.readNo === 1)).toBe(true);
  });

  it('never looser than the upload: the lead-review lock, and after Pricing approval only an unreadable version', async () => {
    // Submitted to the pricing lead: only the lead reads the costing workbook again.
    const a = await inQuoting(1);
    const costA = await withCostingMapOff(() => uploadCosting(a.qn));
    await submitToLead(a.qn);
    const locked = await readAgain(a.qn, costA, 'Pricing');
    expect(locked.statusCode, locked.body).toBe(409);
    expect(code(locked)).toBe('LOCKED_FOR_REVIEW');
    ok(await readAgain(a.qn, costA, 'PricingLead'));

    // After G3: a summary the approvers saw is not read again; one the maps could not read is.
    const b = await inQuoting(1);
    const costB = await uploadCosting(b.qn);
    await g3(b.qn);
    for (const role of ['Pricing', 'PricingLead', 'Admin'] as Role[]) {
      const res = await readAgain(b.qn, costB, role);
      expect(res.statusCode, `${role}: ${res.body}`).toBe(409);
      expect(code(res)).toBe('SECTION_LOCKED');
    }
    const c = await inQuoting(1);
    const costC = await withCostingMapOff(() => uploadCosting(c.qn));
    await g3(c.qn);
    expect((await summaries(c.qn)).summaries[0]!.canReadAgain).toBe(true);
    const late = await readAgain(c.qn, costC, 'Pricing');
    ok(late);
    expect(ModelSummaryReadAgainResponse.parse(late.json())).toMatchObject({
      readNo: 2,
      status: 'complete',
    });
    // Now complete after G3: no more reads.
    expect((await readAgain(c.qn, costC, 'Admin')).statusCode).toBe(409);
  });

  it('the bulk read is never looser than the per-file route: a closed quote and a lead-locked one are left alone', async () => {
    // Both uploaded while no map was on, so both would be candidates but for the guards.
    const closed = await inQuoting(1);
    const costClosed = await withCostingMapOff(() => uploadCosting(closed.qn));
    const [{ sfId } = { sfId: '' }] = await db.db
      .update(schema.quote)
      .set({
        stageKey: 'EXPIRED',
        status: 'closed',
        closedAt: clock,
        outcome: 'expired',
        outcomeReasonCode: 'validity_lapsed',
        closureOwnerId: await userId('Admin'),
      })
      .where(eq(schema.quote.id, closed.quoteId))
      .returning({ sfId: schema.quote.sfOpportunityId });
    free.unshift(sfId); // a closed quote's opportunity is free again
    const locked = await inQuoting(1);
    const costLocked = await withCostingMapOff(() => uploadCosting(locked.qn));
    await submitToLead(locked.qn);
    // The per-file route refuses both to an Admin.
    expect(code(await readAgain(closed.qn, costClosed, 'Admin'))).toBe('QUOTE_CLOSED');
    expect(code(await readAgain(locked.qn, costLocked, 'Admin'))).toBe('LOCKED_FOR_REVIEW');

    const run = async () =>
      ModelSummaryBulkReadAgainResponse.parse(
        (await as('Admin').post('/api/v1/admin/model-summaries/read-again')).json(),
      );
    // Neither is a candidate, read or counted as remaining.
    expect(await run()).toMatchObject({ candidates: 0, read: 0, remaining: 0 });
    const cost = async (qn: string) =>
      (await summaries(qn)).summaries.find((x) => x.kind === 'cost_model')!;
    expect(await cost(locked.qn)).toMatchObject({ status: 'not_configured', readNo: 1 });
    const closedReads = await db.db
      .select({ readNo: schema.modelSummary.readNo })
      .from(schema.modelSummary)
      .where(eq(schema.modelSummary.attachmentId, costClosed));
    expect(closedReads).toEqual([{ readNo: 1 }]);
    for (const q of [closed, locked]) {
      const audits = await auditAfter('model_summary', q.quoteId);
      expect(
        audits.filter(
          (e) => (e.after as { event?: string } | null)?.event === 'model_summary.read_again',
        ),
      ).toEqual([]);
    }
    // The pricing lead may still read the locked one, as on the per-file route.
    ok(await readAgain(locked.qn, costLocked, 'PricingLead'));
    expect(await cost(locked.qn)).toMatchObject({ status: 'complete', readNo: 2 });
  });
});

describe('FB-40: after Pricing approval, and the offer letter', () => {
  it('the lead fills a missing first choice; an approved one never changes; the letter prices each item from its column', async () => {
    const { qn, quoteId, items } = await inQuoting(2);
    const costId = await uploadCosting(qn);
    ok(await choose(qn, items[0]!, costId, 'C', 'Pricing'));
    await g3(qn);
    // Final Review: Pricing and Admin are refused; the lead may not change item 1's approved column.
    for (const role of ['Pricing', 'Admin'] as Role[]) {
      const res = await choose(qn, items[1]!, costId, 'D', role);
      expect(res.statusCode, `${role}: ${res.body}`).toBe(409);
      expect(code(res)).toBe('AFTER_PRICE_APPROVAL');
    }
    for (const role of ['PricingLead', 'Admin'] as Role[]) {
      const res = await choose(qn, items[0]!, costId, 'D', role);
      expect(res.statusCode, `${role}: ${res.body}`).toBe(409);
    }
    expect(code(await choose(qn, items[0]!, costId, 'D', 'PricingLead'))).toBe('APPROVED_CHOICE');
    // With the setting off nothing is accepted after G3.
    await setSetting('costing_column_first_choice_after_g3', false);
    try {
      const off = await choose(qn, items[1]!, costId, 'D', 'PricingLead');
      expect(off.statusCode, off.body).toBe(409);
      expect(code(off)).toBe('AFTER_PRICE_APPROVAL');
    } finally {
      await setSetting('costing_column_first_choice_after_g3', true);
    }
    const late = await choose(qn, items[1]!, costId, 'D', 'PricingLead');
    ok(late);
    expect(ModelSummaryListResponse.parse(late.json()).costingColumns!.items[1]).toMatchObject({
      status: 'chosen',
      col: 'D',
      afterG3: true,
    });
    await released(qn);
    const v = await offerView(qn);
    expect(v.blockers).toEqual([]);
    const res = await generate(qn);
    ok(res, 201);
    const letter = GenerateOfferLetterResponse.parse(res.json()).letter;
    const lines = await db.db
      .select()
      .from(schema.offerLetterItem)
      .where(eq(schema.offerLetterItem.offerLetterId, letter.id))
      .orderBy(asc(schema.offerLetterItem.itemNo));
    // Column C = 85, column D = 90 per 1,000 in the synthetic workbook (80 + 5 per column).
    expect(lines.map((l) => [l.itemNo, l.piecePricePer1000])).toEqual([
      [1, '85.0000'],
      [2, '90.0000'],
    ]);
    const [audit] = await auditAfter('offer_letter', quoteId);
    // The late first choice (item 2, by the pricing lead after G3) is named on the letter's audit row.
    expect(audit!.after).toMatchObject({
      costingColumns: [
        { itemNo: 1, col: 'C', status: 'chosen', chosenAfterG3: false },
        { itemNo: 2, col: 'D', status: 'chosen', chosenAfterG3: true },
      ],
    });
    // After the letter: nothing changes.
    const after = await choose(qn, items[1]!, costId, 'E', 'PricingLead');
    expect(after.statusCode, after.body).toBe(409);
  });

  it('a missing choice blocks the letter with the plain text, until the lead fills it', async () => {
    const { qn, items } = await inQuoting(2);
    const costId = await uploadCosting(qn);
    await g3(qn);
    await released(qn);
    const v = await offerView(qn);
    expect(v.blockers).toEqual([
      expect.objectContaining({
        code: 'costing_column_missing',
        itemNo: 1,
        fixAt: 'quoting',
        message:
          'The costing column for Item 1 is not chosen. Pricing chooses it on the Quoting tab.',
      }),
      expect.objectContaining({
        code: 'costing_column_missing',
        itemNo: 2,
        message:
          'The costing column for Item 2 is not chosen. Pricing chooses it on the Quoting tab.',
      }),
    ]);
    expect((await generate(qn)).statusCode).toBe(409);
    ok(await choose(qn, items[0]!, costId, 'B', 'PricingLead'));
    ok(await choose(qn, items[1]!, costId, 'P', 'PricingLead'));
    expect((await offerView(qn)).blockers).toEqual([]);
  });
});
