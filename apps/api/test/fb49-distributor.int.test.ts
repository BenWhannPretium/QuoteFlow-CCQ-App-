/**
 * FB-49 (N1209-05, Lawrence Monroe, agreed by Bailey Schmitt; provisional): "The customer is a distributor"
 * and its one rule: while the customer is a distributor, the end user is required at submit. A Salesforce
 * account on `intake_distributor_account_ids` (seeded empty) is a distributor whatever the box says.
 * Synthetic data only.
 *
 * The routes are the existing intake draft and submit routes (no route is added, no new permission): their
 * allowed and denied roles stay covered by the permission registry; the save is also checked here for
 * every role in ROLES. The re-quote copy is in `fb26-requote.int.test.ts`; the migration in
 * `packages/db/test/fb49-migration.int.test.ts`.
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
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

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
const KEY = (n: number) => `0193f2a0-0000-4000-8000-0000000049${String(n).padStart(2, '0')}`;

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
const blocking = (d: IntakeDraft) => d.evaluation.blocking.map((b) => `${b.code}:${b.field}`);
const quoteRow = async (id: string) =>
  (await db.db.select().from(schema.quote).where(eq(schema.quote.id, id)))[0]!;
async function detail(quoteNumber: string, role: Role = 'KAM') {
  const res = await asRole(app, role).get(`/api/v1/quotes/${quoteNumber}`);
  expect(res.statusCode, `${role} ${res.body}`).toBe(200);
  return QuoteDetail.parse(res.json());
}
async function setList(ids: string[]) {
  await db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(ids)}::jsonb
        where key = 'intake_distributor_account_ids'`,
  );
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('intake_fb49');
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
afterEach(async () => {
  await setList([]);
});
afterAll(async () => {
  await app.close();
});

describe('FB-49 the setting', () => {
  it('is seeded empty and provisional, and the wizard reads it', async () => {
    const [row] = await db.db.execute<{ value: unknown; provisional: boolean }>(
      sql`select value, provisional from app_setting where key = 'intake_distributor_account_ids'`,
    );
    expect(row).toEqual({ value: [], provisional: true });
    const body: { settings: Record<string, unknown> } = (
      await asRole(app, 'KAM').get('/api/v1/config/public')
    ).json();
    expect(body.settings.intake_distributor_account_ids).toEqual([]);
  });

  it('only an Admin edits it, and only with Salesforce account ids', async () => {
    const version = async () =>
      (
        await db.db.execute<{ version: number }>(
          sql`select version from app_setting where key = 'intake_distributor_account_ids'`,
        )
      )[0]!.version;
    const patch = async (role: Role, value: unknown) =>
      asRole(app, role).patch('/api/v1/admin/config/settings/intake_distributor_account_ids', {
        version: await version(),
        changeReason: 'FB-49 test',
        value,
      });
    expect((await patch('KAM', ['001SYN00000DIST042'])).statusCode).toBe(403);
    for (const value of [['not an id'], '001SYN00000DIST042', [42]]) {
      expect((await patch('Admin', value)).statusCode, JSON.stringify(value)).toBe(422);
    }
    const ok = await patch('Admin', ['001SYN00000DIST042']);
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await patch('Admin', [])).statusCode).toBe(200);
  });
});

describe('FB-49 the flag and the rule (N1209-05)', () => {
  it('an unlisted customer, box unticked: submits exactly as before, and reads false', async () => {
    const out = await submitted({ ...(await request(nextFree())), items: [item(KEY(1))] });
    expect(await quoteRow(out.quoteId)).toMatchObject({
      customerIsDistributor: false,
      endUserName: null,
    });
    expect((await detail(out.quoteNumber)).intakeFacts).toMatchObject({
      customerIsDistributor: false,
    });
  });

  it('box ticked: refused without an end user (blank or spaces), then saves, submits and audits', async () => {
    const base = await request(nextFree());
    const draft = await createDraft({
      ...base,
      customerIsDistributor: true,
      items: [item(KEY(2))],
    });
    expect(blocking(draft)).toContain('MISSING_FIELD:end_user_name');
    const refused = await submit(draft.id);
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('end_user_name');

    const spaces = await createDraft({
      ...base,
      customerIsDistributor: true,
      endUserName: '   ',
      items: [item(KEY(3))],
    });
    expect(blocking(spaces)).toContain('MISSING_FIELD:end_user_name');
    expect((await submit(spaces.id)).statusCode).toBe(422);

    const out = await submitted({
      ...base,
      customerIsDistributor: true,
      endUserName: 'Synthetic Retail Brand',
      items: [item(KEY(4))],
    });
    expect(await quoteRow(out.quoteId)).toMatchObject({
      customerIsDistributor: true,
      endUserName: 'Synthetic Retail Brand',
    });
    const audit = await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.entityId, out.quoteId),
          eq(schema.auditEvent.entity, 'quote'),
          eq(schema.auditEvent.action, 'create'),
        ),
      );
    expect(audit[0]?.after).toMatchObject({ customerIsDistributor: true });

    // Read back by every role that reads the quote, Finance included (it is not a figure).
    for (const role of ROLES.filter((r) => r in PERMISSION_MATRIX['quote.read'])) {
      const res = await asRole(app, role).get(`/api/v1/quotes/${out.quoteNumber}`);
      if (res.statusCode !== 200) continue; // a scoped reader with no row in scope
      expect(QuoteDetail.parse(res.json()).intakeFacts, role).toMatchObject({
        customerIsDistributor: true,
        endUserName: 'Synthetic Retail Brand',
      });
    }
    expect((await detail(out.quoteNumber, 'Finance')).intakeFacts).toMatchObject({
      customerIsDistributor: true,
    });
  });

  it('a listed account: the server stores true whatever the box says, and needs the end user', async () => {
    const base = await request(nextFree());
    const accountId = base.customer!.sfAccountId!;
    await setList([accountId]);
    const draft = await createDraft({
      ...base,
      customerIsDistributor: false,
      items: [item(KEY(5))],
    });
    expect(blocking(draft)).toContain('MISSING_FIELD:end_user_name');
    expect((await submit(draft.id)).statusCode).toBe(422);
    const out = await submitted({
      ...base,
      customerIsDistributor: false,
      endUserName: 'Synthetic Retail Brand',
      items: [item(KEY(6))],
    });
    expect(await quoteRow(out.quoteId)).toMatchObject({ customerIsDistributor: true });
  });

  it('an unlisted account with a list set is left to the KAM', async () => {
    await setList(['001SYN00000DIST042']);
    const out = await submitted({ ...(await request(nextFree())), items: [item(KEY(7))] });
    expect(await quoteRow(out.quoteId)).toMatchObject({ customerIsDistributor: false });
  });

  it('every role in ROLES saves the flag exactly as it saves a draft today', async () => {
    const base = await request(nextFree());
    for (const role of ROLES) {
      const allowed = role in PERMISSION_MATRIX['quote.create'];
      const res = await asRole(app, role).post('/api/v1/quotes/drafts', {
        data: { ...base, customerIsDistributor: true, items: [item(KEY(8))] },
      });
      if (allowed) expect(res.statusCode, `${role} ${res.body}`).toBe(201);
      else expect(res.statusCode, role).toBe(403);
    }
  });
});
