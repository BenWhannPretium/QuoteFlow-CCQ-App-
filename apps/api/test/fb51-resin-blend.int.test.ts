/**
 * FB-51 (N1209-06, Bailey Schmitt, confirmed by Ben Whann; provisional): "Blend of resins" with a percent
 * and a resin for each part. The rows are stored on the item (quote_item.resin_blend, mirrored on the quote
 * for item 1), audited with the item's other fields, shown as "50% HDPE, 50% LDPE", and must total 100.
 * Synthetic data only.
 *
 * The routes are the existing intake draft, submit, rework and quote read routes (no route, no new
 * permission): the save is checked here for every role in ROLES, the read for Finance. The re-quote copy is
 * in `fb26-requote.int.test.ts`; the migration in `packages/db/test/fb51-migration.int.test.ts`.
 */
import {
  IntakeDraft,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
  type IntakeItemData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { PERMISSION_MATRIX, ROLES, type Role } from '@ccq/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-10T15:00:00Z');

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};
const KEY = (n: number) => `0193f2a0-0000-4000-8000-0000000051${String(n).padStart(2, '0')}`;
const HALF_AND_HALF = [
  { resin: 'HDPE', pct: 50 },
  { resin: 'LDPE', pct: 50 },
];

async function request(sfOpportunityId: string): Promise<IntakeDraftData> {
  const res = await asRole(app, 'KAM').get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`);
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
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 300_000,
    quoteNeededBy: '2026-12-28',
  };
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
  heightMm: 180,
  widthOrDiameterMm: 65,
  depthMm: 65,
  gramWeightG: 24,
  packagingType: 'BULK',
  estAnnualVolume: 750_000,
  productNeededBy: '2027-03-01',
  containerSize: '16 oz',
  standardDescription: '16 oz Bottle',
  drawingStatus: 'HAVE_DRAWING',
  ...over,
});
const blendItem = (
  key: string,
  rows: IntakeItemData['resinBlend'] = HALF_AND_HALF,
  over: Partial<IntakeItemData> = {},
) => item(key, { label: '1 gal jug', resin: 'BLEND', resinBlend: rows, ...over });

async function createDraft(data: IntakeDraftData, role: Role = 'KAM') {
  const res = await asRole(app, role).post('/api/v1/quotes/drafts', { data });
  expect(res.statusCode, res.body).toBe(201);
  return IntakeDraft.parse(res.json());
}
const submit = (draftId: string) =>
  asRole(app, 'KAM').post(`/api/v1/quotes/drafts/${draftId}/submit`);
async function submitted(data: IntakeDraftData) {
  const draft = await createDraft(data);
  const res = await submit(draft.id);
  expect(res.statusCode, res.body).toBe(201);
  return SubmitIntakeResponse.parse(res.json());
}
const blocking = (d: IntakeDraft) => d.evaluation.blocking;
const items = async (quoteId: string) =>
  db.db
    .select()
    .from(schema.quoteItem)
    .where(eq(schema.quoteItem.quoteId, quoteId))
    .orderBy(asc(schema.quoteItem.itemNo));
const quoteRow = async (id: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.id, id)))[0]!;
async function detail(quoteNumber: string, role: Role = 'KAM') {
  const res = await asRole(app, role).get(`/api/v1/quotes/${quoteNumber}`);
  expect(res.statusCode, `${role} ${res.body}`).toBe(200);
  return QuoteDetail.parse(res.json());
}
const itemAudits = (quoteId: string) =>
  db.db
    .select()
    .from(schema.auditEvent)
    .where(and(eq(schema.auditEvent.quoteId, quoteId), eq(schema.auditEvent.entity, 'quote_item')))
    .orderBy(asc(schema.auditEvent.at), asc(schema.auditEvent.id));

beforeAll(async () => {
  const fresh = await freshSfDatabase('intake_fb51');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, now: () => clock });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(6);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('FB-51 the list entry and the setting', () => {
  it('"Blend of resins" is on the Resin list (provisional) and the maximum is 4, both public', async () => {
    const body: {
      settings: Record<string, unknown>;
      valueLists: Record<string, { code: string; label: string; meta: Record<string, unknown> }[]>;
    } = (await asRole(app, 'KAM').get('/api/v1/config/public')).json();
    expect(body.settings.intake_resin_blend_max_rows).toBe(4);
    expect(body.valueLists.resin!.find((e) => e.code === 'BLEND')).toMatchObject({
      label: 'Blend of resins',
      meta: { blend: true },
    });
    // FB-46's MDPE stays a Resin choice, marked as never a blend row.
    expect(body.valueLists.resin!.find((e) => e.code === 'MDPE')).toMatchObject({
      label: 'MDPE (HDPE / LDPE blend)',
      meta: { blendPart: false },
    });
  });

  it('only an Admin edits the maximum, and only to a whole number from 2 to 10', async () => {
    const version = async () =>
      (
        await db.db.execute<{ version: number }>(
          sql`select version from app_setting where key = 'intake_resin_blend_max_rows'`,
        )
      )[0]!.version;
    const patch = async (role: Role, value: unknown) =>
      asRole(app, role).patch('/api/v1/admin/config/settings/intake_resin_blend_max_rows', {
        version: await version(),
        changeReason: 'FB-51 test',
        value,
      });
    expect((await patch('KAM', 5)).statusCode).toBe(403);
    for (const value of [1, 11, 2.5, '4']) {
      expect((await patch('Admin', value)).statusCode, JSON.stringify(value)).toBe(422);
    }
    expect((await patch('Admin', 5)).statusCode).toBe(200);
    expect((await patch('Admin', 4)).statusCode).toBe(200);
  });
});

describe('FB-51 the blend rows (N1209-06)', () => {
  it('saves, submits, audits the whole blend and reads back as words; item 1 without a blend is unchanged', async () => {
    const out = await submitted({
      ...(await request(nextFree())),
      items: [item(KEY(1)), blendItem(KEY(2))],
    });
    const [plain, mixed] = await items(out.quoteId);
    expect(plain).toMatchObject({ resin: 'HDPE', resinBlend: [] });
    expect(mixed).toMatchObject({ resin: 'BLEND', resinBlend: HALF_AND_HALF });
    // The quote mirrors item 1 (no blend).
    expect(await quoteRow(out.quoteId)).toMatchObject({ resin: 'HDPE', resinBlend: [] });

    const created = (await itemAudits(out.quoteId)).filter((a) => a.action === 'create');
    expect(created.find((a) => a.entityId === mixed!.id)?.after).toMatchObject({
      resin: 'BLEND',
      resinBlend: HALF_AND_HALF,
    });

    const read = await detail(out.quoteNumber);
    expect(read.items.map((i) => i.resinLabel)).toEqual(['HDPE', '50% HDPE, 50% LDPE']);
  });

  it('a one-item blend: the quote mirrors it and the intake facts carry it', async () => {
    const out = await submitted({
      ...(await request(nextFree())),
      items: [
        blendItem(KEY(3), [
          { resin: 'LDPE', pct: 30 },
          { resin: 'HDPE', pct: 70 },
        ]),
      ],
    });
    expect(await quoteRow(out.quoteId)).toMatchObject({
      resin: 'BLEND',
      resinBlend: [
        { resin: 'LDPE', pct: 30 },
        { resin: 'HDPE', pct: 70 },
      ],
    });
    const read = await detail(out.quoteNumber);
    expect(read.intakeFacts.resinBlend).toHaveLength(2);
    expect(read.items[0]!.resinLabel).toBe('30% LDPE, 70% HDPE');
  });

  it('refused while it does not total 100, has one row, repeats a resin or picks Other or MDPE', async () => {
    const base = await request(nextFree());
    const cases: [IntakeItemData['resinBlend'], string][] = [
      [
        [
          { resin: 'HDPE', pct: 50 },
          { resin: 'LDPE', pct: 30 },
        ],
        'The blend adds up to 80%. Add 20%.',
      ],
      [
        [{ resin: 'HDPE', pct: 100 }],
        'Give each resin in the blend and its share: at least two resins',
      ],
      [
        [
          { resin: 'HDPE', pct: 50 },
          { resin: 'HDPE', pct: 50 },
        ],
        'Each resin once in the blend',
      ],
      [
        [
          { resin: 'OTHER', pct: 50 },
          { resin: 'HDPE', pct: 50 },
        ],
        'A blend row takes a resin from the list (not a blend or Other)',
      ],
      // FB-46's MDPE is a blend in itself (blendPart false): offered as a resin, never as a blend row.
      [
        [
          { resin: 'MDPE', pct: 50 },
          { resin: 'PP', pct: 50 },
        ],
        'A blend row takes a resin from the list (not a blend or Other)',
      ],
    ];
    for (const [rows, message] of cases) {
      const draft = await createDraft({ ...base, items: [blendItem(KEY(4), rows)] });
      expect(
        blocking(draft)
          .filter((b) => b.field === 'resin_blend')
          .map((b) => b.message),
        message,
      ).toContain(message);
      const refused = await submit(draft.id);
      expect(refused.statusCode, message).toBe(422);
      expect(refused.body).toContain('resin_blend');
    }
  });

  it('another resin clears the rows at submit (stored as no blend)', async () => {
    const out = await submitted({
      ...(await request(nextFree())),
      items: [item(KEY(5), { resin: 'PP', resinBlend: HALF_AND_HALF })],
    });
    expect((await items(out.quoteId))[0]).toMatchObject({ resin: 'PP', resinBlend: [] });
  });

  it('a rework keeps the rows; a change is audited with the whole blend before and after', async () => {
    const out = await submitted({
      ...(await request(nextFree())),
      items: [blendItem(KEY(6))],
    });
    const sent = await asRole(app, 'SalesLeader').post(
      `/api/v1/quotes/${out.quoteNumber}/gates/G1/decisions`,
      { outcomeKey: 'rework', reasonCode: 'missing_information', note: 'Check the blend' },
    );
    expect(sent.statusCode, sent.body).toBe(201);
    const open = await asRole(app, 'KAM').post(`/api/v1/quotes/${out.quoteNumber}/rework`);
    expect(open.statusCode, open.body).toBe(200);
    const draft = IntakeDraft.parse(open.json());
    const [reworked] = draft.data.items!;
    expect(reworked).toMatchObject({ resin: 'BLEND', resinBlend: HALF_AND_HALF });

    const changed = [
      { resin: 'HDPE', pct: 60 },
      { resin: 'LDPE', pct: 25 },
      { resin: 'PP', pct: 15 },
    ];
    const saved = await asRole(app, 'KAM').patch(`/api/v1/quotes/drafts/${draft.id}`, {
      data: { ...draft.data, items: [{ ...reworked!, resinBlend: changed }] },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const res = await submit(draft.id);
    expect(res.statusCode, res.body).toBe(201);

    const [row] = await items(out.quoteId);
    expect(row!.resinBlend).toEqual(changed);
    const update = (await itemAudits(out.quoteId)).find(
      (a) => a.action === 'update' && a.entityId === row!.id,
    );
    expect(update?.before).toMatchObject({ resinBlend: HALF_AND_HALF });
    expect(update?.after).toMatchObject({ resinBlend: changed });
  });

  it('every role reads the blend as words, Finance included (it is not a figure)', async () => {
    const out = await submitted({
      ...(await request(nextFree())),
      items: [item(KEY(7)), blendItem(KEY(8))],
    });
    for (const role of ROLES.filter((r) => r in PERMISSION_MATRIX['quote.read'])) {
      const res = await asRole(app, role).get(`/api/v1/quotes/${out.quoteNumber}`);
      if (res.statusCode !== 200) continue; // a scoped reader with no row in scope
      expect(
        QuoteDetail.parse(res.json()).items.map((i) => i.resinLabel),
        role,
      ).toEqual(['HDPE', '50% HDPE, 50% LDPE']);
    }
    const finance = await detail(out.quoteNumber, 'Finance');
    expect(finance.items[1]!.resinLabel).toBe('50% HDPE, 50% LDPE');
    expect(finance.items[1]).not.toHaveProperty('prelimCapitalUsd');
  });

  it('every role in ROLES saves a blend exactly as it saves a draft today', async () => {
    const base = await request(nextFree());
    for (const role of ROLES) {
      const allowed = role in PERMISSION_MATRIX['quote.create'];
      const res = await asRole(app, role).post('/api/v1/quotes/drafts', {
        data: { ...base, items: [blendItem(KEY(9))] },
      });
      if (allowed) expect(res.statusCode, `${role} ${res.body}`).toBe(201);
      else expect(res.statusCode, role).toBe(403);
    }
  });
});
