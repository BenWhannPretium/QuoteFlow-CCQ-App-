/**
 * FB-58 (N1210-21, also N1209-13; Lawrence Monroe, Bailey Schmitt; provisional, switched off): answers that
 * raise a flag. The quote read (`GET /quotes/:n`) and the Final Review summary carry `flaggedAnswers`; while
 * `flagged_answers_enabled` is off both are empty. Finance gets no flag on a commercial field (`price_basis`).
 * The list is validated on save (a field off the allowlist is refused). The intake price-basis default is
 * seeded off (null) and, when set, applies to a new draft only.
 *
 * No route is added and no permission changes: the quote read and the review summary keep their own
 * permission tests; the read is checked here for every role in ROLES. The migration is in
 * `packages/db/test/fb58-63-migration.int.test.ts`. Synthetic data only.
 */
import {
  AdminSettingsResponse,
  IntakeDraft,
  QuoteDetail,
  ReviewSummary,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import { FLAGGED_ANSWERS_SEED, PERMISSION_MATRIX, ROLES, type Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-11T15:00:00Z');

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};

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
}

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
async function detail(quoteNumber: string, role: Role = 'KAM') {
  const res = await asRole(app, role).get(`/api/v1/quotes/${quoteNumber}`);
  expect(res.statusCode, `${role} ${res.body}`).toBe(200);
  return QuoteDetail.parse(res.json());
}
async function setSetting(key: string, value: unknown) {
  await db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb58_flags');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, now: () => clock });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(10);
}, 120_000);
afterEach(async () => {
  await setSetting('flagged_answers_enabled', false);
  await db.db.execute(
    sql`update app_setting set value = null where key = 'intake_price_basis_default'`,
  );
});
afterAll(async () => {
  await app.close();
});

describe('FB-58 flagged answers on the quote', () => {
  it('switched off (the seed): no flag on the quote read or the review summary', async () => {
    const quote = await submitted({ ...(await request(nextFree())), priceBasis: 'DELIVERED' });
    expect((await detail(quote.quoteNumber)).flaggedAnswers).toEqual([]);
    const res = await asRole(app, 'Approver').get(
      `/api/v1/quotes/${quote.quoteNumber}/review-summary`,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(ReviewSummary.parse(res.json()).flaggedAnswers).toEqual([]);
  });

  it('switched on: a delivered price raises the seeded flag, with the answer label and where it shows', async () => {
    const delivered = await submitted({ ...(await request(nextFree())), priceBasis: 'DELIVERED' });
    const fob = await submitted({ ...(await request(nextFree())), priceBasis: 'FOB_PLANT' });
    await setSetting('flagged_answers_enabled', true);

    const flags = (await detail(delivered.quoteNumber)).flaggedAnswers;
    expect(flags).toEqual([
      {
        id: 'delivered_pricing',
        field: 'price_basis',
        fieldLabel: 'Delivered or FOB',
        answer: 'DELIVERED',
        answerLabel: 'Delivered',
        itemNo: null,
        label: 'Delivered pricing requested: check the freight before quoting',
        help: 'The customer wants a delivered price, so the freight must be in the price.',
        severity: 'warning',
        showOn: ['quoting', 'final_review', 'offer_letter'],
      },
    ]);
    expect((await detail(fob.quoteNumber)).flaggedAnswers).toEqual([]);

    const res = await asRole(app, 'Approver').get(
      `/api/v1/quotes/${delivered.quoteNumber}/review-summary`,
    );
    expect(ReviewSummary.parse(res.json()).flaggedAnswers).toEqual(flags);
  });

  it('every role that reads the quote sees the flag, except Finance (price_basis is commercial)', async () => {
    const quote = await submitted({ ...(await request(nextFree())), priceBasis: 'DELIVERED' });
    await setSetting('flagged_answers_enabled', true);
    for (const role of ROLES) {
      const res = await asRole(app, role).get(`/api/v1/quotes/${quote.quoteNumber}`);
      if (!PERMISSION_MATRIX['quote.read'][role]) {
        expect(res.statusCode, role).toBe(403);
        continue;
      }
      // RLS may hide a quote a scoped role does not own (404); then it sees no flag either.
      if (res.statusCode === 404) continue;
      expect(res.statusCode, `${role} ${res.body}`).toBe(200);
      const flags = QuoteDetail.parse(res.json()).flaggedAnswers;
      const commercial = PERMISSION_MATRIX['quote.read.commercialFields'][role] === true;
      expect(
        flags.map((f) => f.id),
        role,
      ).toEqual(commercial ? ['delivered_pricing'] : []);
    }
    // The case the exclusion exists for.
    expect((await detail(quote.quoteNumber, 'Finance')).flaggedAnswers).toEqual([]);
  });

  it('a yes/no field and an item field from an Admin-edited list', async () => {
    const quote = await submitted({
      ...(await request(nextFree())),
      returnableDunnage: true,
      packagingType: 'BAGGED',
    });
    await setSetting('flagged_answers_enabled', true);
    await setSetting('flagged_answers', [
      {
        id: 'dunnage',
        field: 'returnable_dunnage',
        answers: ['true'],
        label: 'Returnable dunnage',
        help: '',
        severity: 'notice',
        showOn: ['engineering'],
      },
      {
        id: 'bags',
        field: 'packaging_type',
        answers: ['BAGGED'],
        label: 'Bagged',
        help: '',
        severity: 'notice',
        showOn: ['quote_header'],
      },
    ]);
    try {
      const flags = (await detail(quote.quoteNumber)).flaggedAnswers;
      expect(flags.map((f) => [f.id, f.answerLabel, f.itemNo])).toEqual([
        ['dunnage', 'Yes', null],
        ['bags', 'Bagged', 1],
      ]);
      // Finance reads both fields (neither is commercial), so it sees both.
      expect((await detail(quote.quoteNumber, 'Finance')).flaggedAnswers).toHaveLength(2);
    } finally {
      await setSetting('flagged_answers', FLAGGED_ANSWERS_SEED);
    }
  });
});

describe('FB-58 the settings in the Admin editor', () => {
  const admin = () => asRole(app, 'Admin');
  const version = async (key: string) => {
    const res = await admin().get('/api/v1/admin/config/settings');
    const s = AdminSettingsResponse.parse(res.json()).items.find((x) => x.key === key)!;
    return s.version;
  };

  it('refuses a field off the allowlist with a clear message, and accepts a valid list', async () => {
    const entry = {
      id: 'price',
      field: 'target_price',
      answers: ['X'],
      label: 'x',
      help: '',
      severity: 'notice',
      showOn: ['quoting'],
    };
    const bad = await admin().patch('/api/v1/admin/config/settings/flagged_answers', {
      version: await version('flagged_answers'),
      changeReason: 'FB-58 test',
      value: [entry],
    });
    expect(bad.statusCode, bad.body).toBe(422);
    expect(bad.body).toContain('is not a field a flag can read');

    const good = await admin().patch('/api/v1/admin/config/settings/flagged_answers', {
      version: await version('flagged_answers'),
      changeReason: 'FB-58 test',
      value: [{ ...entry, id: 'freight_other', field: 'freight_type', answers: ['OTHER'] }],
    });
    expect(good.statusCode, good.body).toBe(200);
    // Audited as every setting change is.
    const [audit] = await db.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_event a join app_setting s on s.id::text = a.entity_id
          where a.entity = 'app_setting' and s.key = 'flagged_answers'`,
    );
    expect(audit!.n).toBeGreaterThan(0);
  });
});

describe('FB-58 the price basis a new intake starts on', () => {
  it('seeded off: a new draft starts blank, as before', async () => {
    const data = await request(nextFree());
    const draft = await createDraft({ ...data, priceBasis: undefined });
    expect(draft.data.priceBasis ?? null).toBeNull();
  });

  it('when set to an active code, a new draft with no choice starts on it; a choice wins', async () => {
    await setSetting('intake_price_basis_default', 'FOB_PLANT');
    const a = await createDraft({ ...(await request(nextFree())), priceBasis: undefined });
    expect(a.data.priceBasis).toBe('FOB_PLANT');
    const b = await createDraft({ ...(await request(nextFree())), priceBasis: 'DELIVERED' });
    expect(b.data.priceBasis).toBe('DELIVERED');
    // An inactive or unknown code is no default.
    await setSetting('intake_price_basis_default', 'NOT_A_CODE');
    const c = await createDraft({ ...(await request(nextFree())), priceBasis: undefined });
    expect(c.data.priceBasis ?? null).toBeNull();
  });
});
