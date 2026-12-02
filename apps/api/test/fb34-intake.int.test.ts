/**
 * FB-34 (N1201-02, N1201-04): the end user and the distributor or filler (optional request fields, one
 * provisional length setting) and the per-item "no channel conflict confirmed" check behind
 * `intake_channel_conflict_check_enabled` (seeded OFF). Synthetic data only.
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
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-02T15:00:00Z');

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};
const KEY = (n: number) => `0193f2a0-0000-4000-8000-0000000034${String(n).padStart(2, '0')}`;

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
    quoteNeededBy: '2026-12-15',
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

async function createDraft(data: IntakeDraftData) {
  const res = await asRole(app, 'KAM').post('/api/v1/quotes/drafts', { data });
  expect(res.statusCode, res.body).toBe(201);
  return IntakeDraft.parse(res.json());
}
async function submitted(data: IntakeDraftData) {
  const draft = await createDraft(data);
  const res = await asRole(app, 'KAM').post(`/api/v1/quotes/drafts/${draft.id}/submit`);
  expect(res.statusCode, res.body).toBe(201);
  return SubmitIntakeResponse.parse(res.json());
}
const quoteRow = async (id: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.id, id)))[0]!;
const itemRows = (quoteId: string) =>
  db.db
    .select()
    .from(schema.quoteItem)
    .where(eq(schema.quoteItem.quoteId, quoteId))
    .orderBy(asc(schema.quoteItem.itemNo));
async function facts(quoteNumber: string, role: Parameters<typeof asRole>[1] = 'KAM') {
  const res = await asRole(app, role).get(`/api/v1/quotes/${quoteNumber}`);
  expect(res.statusCode, `${role} ${res.body}`).toBe(200);
  return QuoteDetail.parse(res.json()).intakeFacts;
}
async function setSetting(key: string, value: unknown) {
  await db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('intake_fb34');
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

describe('FB-34 end user and distributor or filler (N1201-02)', () => {
  it('are optional: an intake without them submits as before, and both stay null', async () => {
    const { quoteId, quoteNumber } = await submitted({
      ...(await request(nextFree())),
      items: [item(KEY(1))],
    });
    expect(await quoteRow(quoteId)).toMatchObject({
      endUserName: null,
      distributorOrFillerName: null,
    });
    expect(await facts(quoteNumber)).toMatchObject({
      endUserName: null,
      distributorOrFillerName: null,
      channelConflictChecks: [],
    });
  });

  it('round trip: stored trimmed, and every role that reads the quote reads both (rule 2)', async () => {
    const { quoteId, quoteNumber } = await submitted({
      ...(await request(nextFree())),
      endUserName: '  Synthetic Retail Brand  ',
      distributorOrFillerName: 'Synthetic Fill Co',
      items: [item(KEY(2))],
    });
    expect(await quoteRow(quoteId)).toMatchObject({
      endUserName: 'Synthetic Retail Brand',
      distributorOrFillerName: 'Synthetic Fill Co',
    });
    for (const role of [
      'KAM',
      'SalesLeader',
      'EngLead',
      'Pricing',
      'Leadership',
      'Admin',
    ] as const) {
      expect(await facts(quoteNumber, role), role).toMatchObject({
        endUserName: 'Synthetic Retail Brand',
        distributorOrFillerName: 'Synthetic Fill Co',
      });
    }
  });

  it('the setting is the only limit: too long is a validation message, and raising it lets the save through', async () => {
    const draft = await createDraft({
      ...(await request(nextFree())),
      endUserName: 'E'.repeat(250),
      items: [item(KEY(3))],
    });
    expect(draft.evaluation.blocking.map((b) => `${b.code}:${b.field}`)).toEqual([
      'INVALID_VALUE:end_user_name',
    ]);
    const refused = await asRole(app, 'KAM').post(`/api/v1/quotes/drafts/${draft.id}/submit`);
    expect(refused.statusCode).toBe(422);
    await setSetting('intake_end_user_distributor_max_length', 400);
    try {
      const res = await asRole(app, 'KAM').post(`/api/v1/quotes/drafts/${draft.id}/submit`);
      expect(res.statusCode, res.body).toBe(201);
      const { quoteId } = SubmitIntakeResponse.parse(res.json());
      expect((await quoteRow(quoteId)).endUserName).toBe('E'.repeat(250));
    } finally {
      await setSetting('intake_end_user_distributor_max_length', 200);
    }
  });
});

describe('FB-34 channel-conflict check (N1201-04)', () => {
  it('is seeded off and provisional', async () => {
    const [row] = await db.db.execute<{ value: unknown; provisional: boolean }>(
      sql`select value, provisional from app_setting where key = 'intake_channel_conflict_check_enabled'`,
    );
    expect(row).toMatchObject({ value: false, provisional: true });
  });

  it('off: nothing is stored, whatever a client sends, and the facts show nothing', async () => {
    const { quoteId, quoteNumber } = await submitted({
      ...(await request(nextFree())),
      items: [
        item(KEY(4), { noChannelConflictConfirmed: true }),
        item(KEY(5), { label: '24 oz bottle' }),
      ],
    });
    expect((await itemRows(quoteId)).map((i) => i.noChannelConflictConfirmed)).toEqual([
      null,
      null,
    ]);
    expect((await facts(quoteNumber)).channelConflictChecks).toEqual([]);
  });

  it('on: a ticked box is true, an unticked one false (optional, never required); the facts show both', async () => {
    await setSetting('intake_channel_conflict_check_enabled', true);
    try {
      const data = {
        ...(await request(nextFree())),
        items: [
          item(KEY(6), { noChannelConflictConfirmed: true }),
          item(KEY(7), { label: '24 oz bottle' }),
        ],
      };
      const draft = await createDraft(data);
      expect(draft.evaluation.blocking).toEqual([]);
      expect(draft.evaluation.warnings.map((w) => w.field)).not.toContain(
        'no_channel_conflict_confirmed',
      );
      const res = await asRole(app, 'KAM').post(`/api/v1/quotes/drafts/${draft.id}/submit`);
      expect(res.statusCode, res.body).toBe(201);
      const { quoteId, quoteNumber } = SubmitIntakeResponse.parse(res.json());
      expect((await itemRows(quoteId)).map((i) => i.noChannelConflictConfirmed)).toEqual([
        true,
        false,
      ]);
      expect((await facts(quoteNumber)).channelConflictChecks).toEqual([
        { itemNo: 1, name: 'Item 1 (16 oz bottle)', confirmed: true },
        { itemNo: 2, name: 'Item 2 (24 oz bottle)', confirmed: false },
      ]);
      // Turned off again: the facts look as before FB-34 (the stored answers stay, unread).
      await setSetting('intake_channel_conflict_check_enabled', false);
      expect((await facts(quoteNumber)).channelConflictChecks).toEqual([]);
    } finally {
      await setSetting('intake_channel_conflict_check_enabled', false);
    }
  });
});
