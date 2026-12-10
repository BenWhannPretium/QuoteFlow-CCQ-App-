/**
 * FB-48 (N1209-01 to N1209-04, Bailey Schmitt; provisional): "Colour is added to the resin", the two
 * colour choices (In-house colour needs the like item, Custom colour its description) and the like item
 * on every item, read back on the quote, its items and the Engineering tab. Synthetic data only.
 *
 * The routes are the existing intake draft and submit routes (no route is added): their allowed and
 * denied roles stay covered by the permission registry (`permissions/registry.ts`). The re-quote copy is
 * in `fb26-requote.int.test.ts`; the migration in `packages/db/test/fb48-migration.int.test.ts`.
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
import type { Role } from '@ccq/domain';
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
const KEY = (n: number) => `0193f2a0-0000-4000-8000-0000000048${String(n).padStart(2, '0')}`;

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
  standardDescription: '16 oz Bottle, HDPE',
  drawingStatus: 'HAVE_DRAWING',
  ...over,
});

async function createDraft(data: IntakeDraftData) {
  const res = await asRole(app, 'KAM').post('/api/v1/quotes/drafts', { data });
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
const blocking = (d: IntakeDraft) =>
  d.evaluation.blocking.map((b) => `${b.code}:${b.field}${b.item ? `#${b.item}` : ''}`);
const quoteRow = async (id: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.id, id)))[0]!;
const itemRows = (quoteId: string) =>
  db.db
    .select()
    .from(schema.quoteItem)
    .where(eq(schema.quoteItem.quoteId, quoteId))
    .orderBy(asc(schema.quoteItem.itemNo));
async function detail(quoteNumber: string, role: Role = 'KAM') {
  const res = await asRole(app, role).get(`/api/v1/quotes/${quoteNumber}`);
  expect(res.statusCode, `${role} ${res.body}`).toBe(200);
  return QuoteDetail.parse(res.json());
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('intake_fb48');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, now: () => clock });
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

describe('FB-48 the colour block (N1209-01, N1209-02)', () => {
  it('box clear and no like item: submits exactly as before, nothing stored', async () => {
    const { quoteId, quoteNumber } = await submitted({
      ...(await request(nextFree())),
      items: [item(KEY(1))],
    });
    expect(await quoteRow(quoteId)).toMatchObject({
      colorAdded: false,
      colorType: null,
      colorDescription: null,
      likeItemRef: null,
    });
    expect(await itemRows(quoteId)).toEqual([
      expect.objectContaining({ colorAdded: false, colorType: null, likeItemRef: null }),
    ]);
    const d = await detail(quoteNumber);
    expect(d.intakeFacts).toMatchObject({ colorAdded: false, likeItemRef: null });
    const facts = Object.fromEntries(d.engineering.productFacts.map((f) => [f.key, f.value]));
    expect(facts).toMatchObject({ color_added: 'No', like_item: '–' });
    expect(facts.color).toBeUndefined();
  });

  it('box ticked: a colour is required; a retired colour (Stock white) is refused', async () => {
    const base = await request(nextFree());
    const ticked = await createDraft({ ...base, items: [item(KEY(2), { colorAdded: true })] });
    expect(blocking(ticked)).toContain('MISSING_FIELD:color_type');
    expect((await submit(ticked.id)).statusCode).toBe(422);

    // Refused when it is saved, as every retired list code is (DR-cross-cutting-02).
    const res = await asRole(app, 'KAM').post('/api/v1/quotes/drafts', {
      data: { ...base, items: [item(KEY(3), { colorAdded: true, colorType: 'STOCK_WHITE' })] },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'invalid_list_value' });
  });

  it('custom colour needs its description; stored with the box and shown as the description', async () => {
    const base = await request(nextFree());
    const draft = await createDraft({
      ...base,
      items: [item(KEY(4), { colorAdded: true, colorType: 'CUSTOM' })],
    });
    expect(blocking(draft)).toContain('MISSING_FIELD:color_description');
    const { quoteId, quoteNumber } = await submitted({
      ...base,
      items: [
        item(KEY(4), { colorAdded: true, colorType: 'CUSTOM', colorDescription: 'Synthetic teal' }),
      ],
    });
    expect((await itemRows(quoteId))[0]).toMatchObject({
      colorAdded: true,
      colorType: 'CUSTOM',
      colorDescription: 'Synthetic teal',
      likeItemRef: null,
    });
    const d = await detail(quoteNumber);
    expect(d.items[0]).toMatchObject({ colorAdded: true, colorLabel: 'Synthetic teal' });
    const facts = Object.fromEntries(d.engineering.productFacts.map((f) => [f.key, f.value]));
    expect(facts).toMatchObject({ color_added: 'Yes', color: 'Synthetic teal' });
  });

  it('box cleared: a colour left in the draft is not stored, the like item is kept', async () => {
    const { quoteId } = await submitted({
      ...(await request(nextFree())),
      items: [
        item(KEY(5), {
          colorAdded: false,
          colorType: 'CUSTOM',
          colorDescription: 'stale blue',
          likeItemRef: 'LIKE-005',
        }),
      ],
    });
    expect((await itemRows(quoteId))[0]).toMatchObject({
      colorAdded: false,
      colorType: null,
      colorDescription: null,
      likeItemRef: 'LIKE-005',
    });
  });
});

describe('FB-48 the like item (N1209-03)', () => {
  it('in-house colour is stopped until a like item is given; then stored, mirrored and audited', async () => {
    const base = await request(nextFree());
    const draft = await createDraft({
      ...base,
      items: [item(KEY(6), { colorAdded: true, colorType: 'IN_HOUSE' })],
    });
    expect(blocking(draft)).toContain('MISSING_FIELD:like_item_ref');
    const refused = await submit(draft.id);
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('like_item_ref');

    const out = await submitted({
      ...base,
      items: [item(KEY(6), { colorAdded: true, colorType: 'IN_HOUSE', likeItemRef: 'ITEM-12345' })],
    });
    expect(await quoteRow(out.quoteId)).toMatchObject({
      colorAdded: true,
      colorType: 'IN_HOUSE',
      likeItemRef: 'ITEM-12345',
    });
    const [row] = await itemRows(out.quoteId);
    expect(row).toMatchObject({
      colorAdded: true,
      colorType: 'IN_HOUSE',
      likeItemRef: 'ITEM-12345',
    });
    const audit = await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(eq(schema.auditEvent.entityId, row!.id), eq(schema.auditEvent.entity, 'quote_item')),
      );
    expect(audit[0]?.after).toMatchObject({ colorAdded: true, likeItemRef: 'ITEM-12345' });

    // Read back: the KAM, Engineering, Pricing and Finance all see the like item (not a figure).
    for (const role of ['KAM', 'EngLead', 'PricingLead', 'Finance'] as const) {
      const d = await detail(out.quoteNumber, role);
      expect(d.intakeFacts, role).toMatchObject({ colorAdded: true, likeItemRef: 'ITEM-12345' });
      expect(d.items[0], role).toMatchObject({
        likeItemRef: 'ITEM-12345',
        colorLabel: 'In-house colour',
      });
    }
    // The like item and the colour are not commercial figures: Finance reads them like every role
    // (its redaction, FB-42, is unchanged: fb42-unchanged and the policy tests cover it).
  });

  it('optional otherwise, per item; over 60 characters is refused', async () => {
    const base = await request(nextFree());
    const { quoteId, quoteNumber } = await submitted({
      ...base,
      items: [
        item(KEY(7), { likeItemRef: '24 oz amber jar' }),
        item(KEY(8), { label: '24 oz jar', containerSize: '24 oz' }),
      ],
    });
    expect((await itemRows(quoteId)).map((r) => r.likeItemRef)).toEqual(['24 oz amber jar', null]);
    expect((await detail(quoteNumber)).items.map((i) => i.likeItemRef ?? null)).toEqual([
      '24 oz amber jar',
      null,
    ]);

    const tooLong = await asRole(app, 'KAM').post('/api/v1/quotes/drafts', {
      data: { ...base, items: [item(KEY(9), { likeItemRef: 'x'.repeat(61) })] },
    });
    expect(tooLong.statusCode).toBe(400);
  });
});

describe('FB-48 the colour match form link (N1209-04)', () => {
  it('is public to the wizard, empty by seed; an Admin may set only an https link', async () => {
    const pub = async () => {
      const body: { settings: Record<string, unknown> } = (
        await asRole(app, 'KAM').get('/api/v1/config/public')
      ).json();
      return body.settings.color_match_form_url;
    };
    expect(await pub()).toBe('');
    const version = async () =>
      (
        await db.db.execute<{ version: number }>(
          sql`select version from app_setting where key = 'color_match_form_url'`,
        )
      )[0]!.version;
    const patch = async (role: Role, value: unknown) =>
      asRole(app, role).patch('/api/v1/admin/config/settings/color_match_form_url', {
        version: await version(),
        changeReason: 'FB-48 test',
        value,
      });
    expect((await patch('KAM', 'https://forms.example.test/colour')).statusCode).toBe(403);
    for (const value of ['http://forms.example.test/colour', 'javascript:alert(1)', 42]) {
      expect((await patch('Admin', value)).statusCode, JSON.stringify(value)).toBe(422);
    }
    const ok = await patch('Admin', 'https://forms.example.test/colour');
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await pub()).toBe('https://forms.example.test/colour');
    expect((await patch('Admin', '')).statusCode).toBe(200);
  });
});
