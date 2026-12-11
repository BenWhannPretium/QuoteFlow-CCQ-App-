/**
 * FB-59 (N1210-20, N1210-22; provisional): "Customer accepts several" at intake, and Engineering's "Other" pack method or pallet asking for words.
 *
 * - A FLEXIBLE intake needs its list of ways (the packaging note), is saved as it is and shows on the
 *   engineering view as a product fact.
 * - Engineering can neither submit to the lead nor take G2 forward until it chooses the pack method it will
 *   quote; any other intake pack-out is unchanged.
 * - Engineering's "Other" pack method or pallet needs the special-packaging note (422 without it).
 *
 * - A FLEXIBLE intake is audited as it was given; a linked re-quote copies it to the new draft.
 * - The offer letter's Packaging row prints the configured wording (setting
 *   offer_letter_flexible_packaging_text), never the KAM's list. The quote is driven through the API to
 *   Customer Decision as in `fb20-offer-letter.int.test.ts`, with the synthetic one-column costing map.
 *
 * No route and no permission change: the routes used keep their own permission tests. The migration is
 * covered by `packages/db/test/fb58-63-migration.int.test.ts`. Synthetic data only.
 */
import { inflateRawSync } from 'node:zlib';

import {
  GenerateOfferLetterResponse,
  IntakeDraft,
  MeResponse,
  RequoteResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import {
  FLEXIBLE_PACK_OUT_FACT_KEY,
  OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING,
  FLEXIBLE_PACK_OUT_MESSAGE,
  FLEXIBLE_PACK_OUT_REQUIREMENT_KEY,
  type Role,
} from '@ccq/domain';
import {
  buildOfferCostingWorkbook,
  offerCostingMap,
} from '@ccq/integrations/test/synthetic-workbooks';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { confirmCapitalTerms, uploadModelFile } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-12-11T15:00:00Z');
const HOUR = 3_600_000;
const tick = () => {
  clock = new Date(clock.getTime() + HOUR);
};
const as = (role: Role) => asRole(app, role);
const ok = (res: { statusCode: number; body: string }, status = 200) =>
  expect(res.statusCode, res.body).toBe(status);
const errors = (res: { json: () => unknown }) =>
  (res.json() as { errors?: { path: string; message: string }[] }).errors ?? [];

let free: string[] = [];
const ids: Partial<Record<Role, string>> = {};
async function userId(role: Role): Promise<string> {
  ids[role] ??= MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;
  return ids[role];
}

async function request(over: IntakeDraftData = {}): Promise<IntakeDraftData> {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  const sf = SfOpportunityDetail.parse(
    (await as('KAM').get(`/api/v1/salesforce/opportunities/${id}`)).json(),
  );
  const shipTo = {
    line1: '1 Test St',
    city: 'Testville',
    state: 'MO',
    postal: '63101',
    country: 'US',
  };
  return {
    sfOpportunityId: id,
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
    ...over,
  };
}

async function submitDraft(data: IntakeDraftData) {
  const draft = await as('KAM').post('/api/v1/quotes/drafts', { data });
  ok(draft, 201);
  return as('KAM').post(`/api/v1/quotes/drafts/${IntakeDraft.parse(draft.json()).id}/submit`);
}

/** Submitted, G1 advanced, the engineer assigned: in Engineering & Capacity. */
async function inEngineering(over: IntakeDraftData) {
  const sub = await submitDraft(await request(over));
  ok(sub, 201);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  ok(
    await as('SalesLeader').post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      outcomeKey: 'advance',
    }),
    201,
  );
  ok(
    await as('EngLead').post(`/api/v1/quotes/${qn}/assignment`, {
      engineerId: await userId('Engineer'),
    }),
  );
  return qn;
}

const putReview = (qn: string, body: Record<string, unknown>) =>
  as('Engineer').put(`/api/v1/quotes/${qn}/eng-review`, body);
const detail = async (qn: string, role: Role = 'EngLead') => {
  const res = await as(role).get(`/api/v1/quotes/${qn}`);
  ok(res);
  return QuoteDetail.parse(res.json());
};
const proceedMissing = async (qn: string) =>
  ((await detail(qn)).availableActions.find((a) => a.outcomeKey === 'proceed')?.missing ?? []).map(
    (m) => m.field,
  );

async function setSetting(key: string, value: unknown) {
  await db.db.update(schema.appSetting).set({ value }).where(eq(schema.appSetting.key, key));
}

/** The text of a Word document's body (the runs joined, the tags dropped). */
function docxText(buf: Buffer): string {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (name === 'word/document.xml') {
      const at = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(at, at + size);
      return (method === 0 ? data : inflateRawSync(data)).toString('utf8').replace(/<[^>]+>/g, '');
    }
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  throw new Error('no word/document.xml');
}

/** The engineer's solution, a capacity row and the scheduler's part accepted: ready to submit. */
async function engineered(qn: string) {
  ok(
    await putReview(qn, {
      plantCode: 'AURORA',
      machineType: 'EBM',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: [],
    }),
  );
  ok(
    await as('Engineer').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      rows: [
        {
          site: 'AURORA',
          lineAsset: 'Line 4',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: '2026-11-14',
          analystId: await userId('Engineer'),
        },
      ],
    }),
  );
  ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/accept`));
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb59_pack_out');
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
  // The synthetic one-column costing map, active in this test only (as fb20-offer-letter).
  const [maps] = await db.db
    .select()
    .from(schema.appSetting)
    .where(eq(schema.appSetting.key, 'model_summary_templates'));
  await setSetting('model_summary_templates', [...(maps!.value as unknown[]), offerCostingMap(1)]);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('FB-59: customer accepts several (intake)', () => {
  it('needs the list of ways, then saves it as the KAM gave it', async () => {
    const missing = await submitDraft(await request({ packagingType: 'FLEXIBLE' }));
    ok(missing, 422);
    expect(JSON.stringify(missing.json())).toContain('packaging_notes');

    const sub = await submitDraft(
      await request({ packagingType: 'FLEXIBLE', packagingNotes: 'Bagged or trayed' }),
    );
    ok(sub, 201);
    const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
    const rows = await db.db.execute<{ packaging_type: string; packaging_notes: string }>(sql`
      select i.packaging_type, i.packaging_notes from quote_item i
      join quote q on q.id = i.quote_id where q.quote_number = ${qn}`);
    expect(rows.map((r) => [r.packaging_type, r.packaging_notes])).toEqual([
      ['FLEXIBLE', 'Bagged or trayed'],
    ]);
  });
});

describe('FB-59: Engineering chooses the pack method it will quote', () => {
  it('shows the KAM list, and holds submit and G2 forward until a pack method is chosen', async () => {
    const qn = await inEngineering({ packagingType: 'FLEXIBLE', packagingNotes: 'Bags or trays' });
    const item = (await detail(qn, 'Engineer')).engineering.items[0]!;
    expect(item.productFacts.find((f) => f.key === FLEXIBLE_PACK_OUT_FACT_KEY)).toMatchObject({
      value: 'Customer accepts several: Bags or trays',
    });

    await engineered(qn);
    expect(await proceedMissing(qn)).toContain(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    const refused = await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`);
    ok(refused, 422);
    expect(JSON.stringify(refused.json())).toContain(FLEXIBLE_PACK_OUT_MESSAGE);
    const g2 = await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      outcomeKey: 'proceed',
    });
    ok(g2, 422);
    expect(errors(g2).map((e) => e.path)).toContain(`/${FLEXIBLE_PACK_OUT_REQUIREMENT_KEY}`);

    ok(await putReview(qn, { packMethod: 'TRAY', unitsPerTray: 12 }));
    expect(await proceedMissing(qn)).not.toContain(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`));
  });

  it('changes nothing for a named pack-out', async () => {
    const qn = await inEngineering({ packagingType: 'BULK' });
    const item = (await detail(qn, 'Engineer')).engineering.items[0]!;
    expect(item.productFacts.map((f) => f.key)).not.toContain(FLEXIBLE_PACK_OUT_FACT_KEY);
    await engineered(qn);
    expect(await proceedMissing(qn)).not.toContain(FLEXIBLE_PACK_OUT_REQUIREMENT_KEY);
    ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`));
  });
});

describe('FB-59: Engineering Other pack method or pallet', () => {
  it('needs the special-packaging note', async () => {
    const qn = await inEngineering({ packagingType: 'BULK' });
    const method = await putReview(qn, { packMethod: 'OTHER' });
    ok(method, 422);
    expect(errors(method)).toEqual([
      expect.objectContaining({
        path: '/specialPackagingNote',
        message: 'Say what the other pack method is in "Special packaging"',
      }),
    ]);
    const pallet = await putReview(qn, { palletType: 'OTHER' });
    ok(pallet, 422);
    expect(errors(pallet)[0]!.message).toBe('Say what the other pallet is in "Special packaging"');

    ok(await putReview(qn, { packMethod: 'OTHER', specialPackagingNote: 'Returnable tote' }));
    // Clearing the note while Other stays is refused; a listed choice needs no note.
    ok(await putReview(qn, { specialPackagingNote: null }), 422);
    ok(await putReview(qn, { packMethod: 'BULK', specialPackagingNote: null }));
  });
});

describe('FB-59: a FLEXIBLE intake is audited and copied to a re-quote', () => {
  it('audits the packaging and the list of ways on the item, and a re-quote starts from them', async () => {
    const sub = await submitDraft(
      await request({ packagingType: 'FLEXIBLE', packagingNotes: 'Bagged or trayed' }),
    );
    ok(sub, 201);
    const { quoteNumber: qn, quoteId } = SubmitIntakeResponse.parse(sub.json());
    const audits = await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(eq(schema.auditEvent.quoteId, quoteId), eq(schema.auditEvent.entity, 'quote_item')),
      );
    expect(audits.map((a) => a.after)).toContainEqual(
      expect.objectContaining({ packagingType: 'FLEXIBLE', packagingNotes: 'Bagged or trayed' }),
    );

    // Closed "No response / Expired" (set in the database, as fb26-requote does), then re-quoted.
    await db.db.execute(sql`
      update quote set stage_key = 'EXPIRED', status = 'closed', outcome = 'expired',
        outcome_reason_code = 'no_response', closure_owner_id = kam_user_id, closed_at = now(),
        validity_until = '2026-09-30', submitted_at = coalesce(submitted_at, now())
      where id = ${quoteId}`);
    const res = await as('KAM').post(`/api/v1/quotes/${qn}/requote`, {
      note: 'Customer came back',
    });
    ok(res);
    const { draftId } = RequoteResponse.parse(res.json());
    const draft = await as('KAM').get(`/api/v1/quotes/drafts/${draftId}`);
    ok(draft);
    expect(IntakeDraft.parse(draft.json()).data.items![0]).toMatchObject({
      packagingType: 'FLEXIBLE',
      packagingNotes: 'Bagged or trayed',
    });
  });
});

describe('FB-59: the offer letter Packaging row', () => {
  it('prints the configured wording for "Customer accepts several", not the KAM list', async () => {
    const qn = await inEngineering({ packagingType: 'FLEXIBLE', packagingNotes: 'Bags or trays' });
    await engineered(qn);
    ok(await putReview(qn, { packMethod: 'TRAY', unitsPerTray: 12 }));
    ok(await as('Engineer').post(`/api/v1/quotes/${qn}/eng-review/submit`));
    await signOffCapacity(app, qn);
    ok(
      await as('EngLead').post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
        outcomeKey: 'proceed',
      }),
      201,
    );
    tick();
    const workbook = await buildOfferCostingWorkbook([{ piece: 0.0825, mold: 45_000 }]);
    ok(
      await uploadModelFile(app, qn, 'cost_model', 'Pricing', 'costing.synthetic.xlsx', workbook),
      201,
    );
    ok(
      await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
        approvedBy: await userId('Pricing'),
        approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
        erfRefs: ['ERF26-213'],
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
    ok(
      await as('KAM').put(`/api/v1/quotes/${qn}/terms`, {
        termsPaymentTermsCode: 'NET_30',
        termsToolingCommitment: false,
        checked: true,
      }),
    );
    await confirmCapitalTerms(app, qn);
    ok(
      await as('Approver').post(`/api/v1/quotes/${qn}/gates/G4/decisions`, {
        outcomeKey: 'approve',
      }),
      201,
    );
    tick();

    // An Admin's wording, so the row is read from the setting, not the seed.
    await setSetting(OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING, 'Pack-out confirmed at order');
    const gen = await as('KAM').post(`/api/v1/quotes/${qn}/offer-letter`, {
      attention: 'Alex Buyer',
      items: [],
      acknowledgedWarnings: ['wording_not_approved', 'no_attention', 'no_part_number'],
    });
    ok(gen, 201);
    const { downloadPath } = GenerateOfferLetterResponse.parse(gen.json());
    const link = (await as('KAM').get(`${downloadPath}?format=json`)).json<{ url: string }>();
    const file = await app.inject({
      method: 'GET',
      url: link.url.replace(/^https?:\/\/[^/]+/, ''),
    });
    ok(file);
    const text = docxText(file.rawPayload);
    expect(text).toContain('Pack-out confirmed at order');
    expect(text).not.toContain('Bags or trays');
    expect(text).not.toContain('Customer accepts several');
  });
});
