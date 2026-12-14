import {
  LikeItemSearchResponse,
  LikeItemSuggestionsResponse,
  PublicConfigResponse,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import {
  LIKE_ITEM_FINDER_ENABLED_SETTING,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SEED,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING,
  LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING,
  ROLES,
  type Role,
} from '@ccq/domain';
import { FakeSalesforceReader, loadSyntheticFixture } from '@ccq/integrations';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-60 (N1210-23; Ben's brief 2026-12-14): the like-item finder. The name search over synthetic
 * pricing-history rows (a partial name, two words, an item number, a mold number, no match, ranking, the
 * limit, an empty table), the suggestions (what to enter first, the Salesforce fake through the reader, the
 * history keys), what a row shows (no customer, no price), the switches, "Use this item" audited with its
 * source, and every role allowed or denied (Finance gets nothing).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let reader: FakeSalesforceReader;
const as = (role: Role) => asRole(app, role);

const ALLOWED = ROLES.filter((r) => r !== 'Finance');
/** A synthetic customer and price that must never reach a finder response. */
const HIDDEN_CUSTOMER = 'Hidden Customer Zeta (synthetic)';
const HIDDEN_PRICE = 98765.4321;

const ENTERED =
  'resin=HDPE&neckDiameter=28&neckFinishType=400&heightMm=180&widthOrDiameterMm=70&gramWeightG=28';

let requestId = 990_000;
async function history(row: {
  kind?: 'erf' | 'bpr' | 'spr';
  requestNumber: string;
  description: string;
  itemNumber?: string | null;
  resin?: string;
  submittedOn?: string;
  fields?: Record<string, unknown>;
}) {
  requestId += 1;
  await db.db.insert(schema.pricingHistoryRecord).values({
    kind: row.kind ?? 'bpr',
    requestId,
    requestNumber: row.requestNumber,
    requestNumberKey: row.requestNumber.toUpperCase(),
    fiscalYear: 2026,
    status: 'completed',
    customer: HIDDEN_CUSTOMER,
    customerKey: 'hidden customer zeta',
    productDescription: row.description,
    itemNumber: row.itemNumber ?? null,
    resin: row.resin ?? 'HDPE',
    plantCode: 'SYA',
    plantName: 'Synthetic plant A',
    submittedOn: row.submittedOn ?? '2026-01-15',
    estRevenueUsd: HIDDEN_PRICE,
    fields: { Customer: HIDDEN_CUSTOMER, Price_Agreed_To: HIDDEN_PRICE, ...row.fields },
  });
}

async function setSetting(key: string, value: unknown) {
  await db.db.update(schema.appSetting).set({ value }).where(eq(schema.appSetting.key, key));
}

async function search(q: string, role: Role = 'KAM', extra = '') {
  const res = await as(role).get(
    `/api/v1/like-item/search?q=${encodeURIComponent(q)}${extra ? `&${extra}` : ''}`,
  );
  expect(res.statusCode, res.body).toBe(200);
  return LikeItemSearchResponse.parse(res.json());
}
async function suggestions(query: string, role: Role = 'KAM') {
  const res = await as(role).get(`/api/v1/like-item/suggestions?${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return LikeItemSuggestionsResponse.parse(res.json());
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb60_like_item');
  db = fresh.client;
  reader = new FakeSalesforceReader(loadSyntheticFixture());
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, salesforce: reader });
  await app.ready();
  // Synthetic history with words no seed row uses ("zephyr", "quokka").
  await history({
    requestNumber: 'BPR26-9001',
    description: 'Zephyr Boston Round 16 oz',
    itemNumber: 'SYNQ-1001',
    submittedOn: '2026-03-01',
  });
  // The same item again, older, on an SPR: shown once.
  await history({
    kind: 'spr',
    requestNumber: 'SPR26-9002',
    description: 'Zephyr Boston Round 16 oz',
    itemNumber: 'SYNQ-1001',
    submittedOn: '2025-03-01',
  });
  await history({
    requestNumber: 'BPR26-9003',
    description: 'Tall Zephyr flask',
    itemNumber: 'QX-77',
    resin: 'PET',
    submittedOn: '2026-05-01',
  });
  await history({
    requestNumber: 'BPR26-9004',
    description: 'Antizephyrine bottle',
    itemNumber: 'QX-78',
    submittedOn: '2026-06-01',
  });
  // An ERF has no item number: "Use this item" copies the description.
  await history({ kind: 'erf', requestNumber: 'ERF26-9005', description: 'Zephyr oval jug' });
  for (let i = 1; i <= 14; i++) {
    await history({
      requestNumber: `BPR26-91${String(i).padStart(2, '0')}`,
      description: `Quokka jar ${i}`,
      itemNumber: `QK-${String(i).padStart(3, '0')}`,
    });
  }
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('access (server-enforced): every role but Finance', () => {
  it.each(ALLOWED)('%s searches, gets suggestions and records a use', async (role) => {
    expect((await as(role).get('/api/v1/like-item/search?q=zephyr')).statusCode).toBe(200);
    expect((await as(role).get(`/api/v1/like-item/suggestions?${ENTERED}`)).statusCode).toBe(200);
    const use = await as(role).post('/api/v1/like-item/use', {
      field: 'like_item_ref',
      value: 'SYNQ-1001',
      source: 'pricing_history',
      section: 'search',
    });
    expect(use.statusCode, use.body).toBe(200);
  });

  it('Finance gets nothing: 403 on every route, no rows in the body', async () => {
    for (const res of [
      await as('Finance').get('/api/v1/like-item/search?q=zephyr'),
      await as('Finance').get(`/api/v1/like-item/suggestions?${ENTERED}`),
      await as('Finance').post('/api/v1/like-item/use', {
        field: 'like_item_ref',
        value: 'SYNQ-1001',
        source: 'pricing_history',
        section: 'search',
      }),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.body).not.toMatch(/SYNQ|"results"|Synthetic plant/);
    }
  });
});

describe('the name search over the pricing history', () => {
  it('finds a partial name, case-insensitively, with item, description, plant and request only', async () => {
    const r = await search('zeph');
    expect(r.sources).toMatchObject({ historyImported: true, salesforceEnabled: false });
    const boston = r.results.find((x) => x.itemNumber === 'SYNQ-1001')!;
    expect(boston).toMatchObject({
      source: 'pricing_history',
      description: 'Zephyr Boston Round 16 oz',
      plant: 'Synthetic plant A',
      requestNumber: 'BPR26-9001',
      useValue: 'SYNQ-1001',
    });
    // Never the customer or a figure, anywhere in the response.
    const body = JSON.stringify(r);
    expect(body).not.toContain(HIDDEN_CUSTOMER);
    expect(body).not.toContain(String(HIDDEN_PRICE));
    expect(body).not.toMatch(/price|customer|revenue/i);
  });

  it('needs every word: two words narrow it', async () => {
    expect((await search('zephyr boston')).results.map((x) => x.itemNumber)).toEqual(['SYNQ-1001']);
    expect((await search('flask zephyr')).results.map((x) => x.itemNumber)).toEqual(['QX-77']);
  });

  it('finds an item number', async () => {
    expect((await search('qx-77')).results.map((x) => x.itemNumber)).toEqual(['QX-77']);
  });

  it('ranks text that starts with the typed words first; the same item shows once', async () => {
    const r = await search('zephyr');
    expect(r.results.map((x) => x.requestNumber)).toEqual([
      // Starts with "zephyr" (the newer first), then a word starting "zephyr", then inside a word.
      'BPR26-9001',
      'ERF26-9005',
      'BPR26-9003',
      'BPR26-9004',
    ]);
    const jug = r.results.find((x) => x.requestNumber === 'ERF26-9005')!;
    expect(jug).toMatchObject({ itemNumber: null, useValue: 'Zephyr oval jug' });
  });

  it('returns at most ten rows (or the limit asked for)', async () => {
    expect((await search('quokka')).results).toHaveLength(10);
    expect((await search('quokka', 'KAM', 'limit=3')).results).toHaveLength(3);
  });

  it('no match is an empty list; one character is refused', async () => {
    expect((await search('nothing-like-this')).results).toEqual([]);
    expect((await as('KAM').get('/api/v1/like-item/search?q=z')).statusCode).toBe(400);
  });

  it('labels a different resin, never excludes it', async () => {
    const [flask] = (await search('QX-77', 'KAM', ENTERED)).results;
    expect(flask!.differed.map((d) => d.text)).toEqual(['different resin (PET)']);
    expect(flask!.unknown).toContain('neckFinish');
  });
});

describe('the Salesforce product search (fake only, behind its switch)', () => {
  it('is not asked while the switch is off', async () => {
    const before = reader.calls.searchProducts ?? 0;
    await search('boston');
    await suggestions(ENTERED);
    expect(reader.calls.searchProducts ?? 0).toBe(before);
  });

  it('with the switch on, finds a mold number and labels the neck against what was entered', async () => {
    await setSetting(LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING, true);
    try {
      const all = await reader.searchProducts({ q: 'SYN-HDBO16-001', limit: 1 });
      const mold = all[0]!.moldNumber!;
      const r = await search(mold, 'KAM', ENTERED.replace('neckDiameter=28', 'neckDiameter=24'));
      expect(r.sources.salesforceEnabled).toBe(true);
      expect(r.results.map((x) => [x.source, x.itemNumber])).toEqual([
        ['salesforce', 'SYN-HDBO16-001'],
      ]);
      expect(r.results[0]!.moldNumber).toBe(mold);
      expect(r.results[0]!.differed.map((d) => d.text)).toEqual(['neck 28-400 vs 24-400']);
    } finally {
      await setSetting(LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING, false);
    }
  });
});

describe('the suggestions', () => {
  it('say what to enter and return nothing until the must-haves are in', async () => {
    const r = await suggestions('resin=HDPE&heightMm=180');
    expect(r).toMatchObject({
      status: 'needs',
      missing: ['neckFinish', 'dimensions', 'gramWeightG'],
      results: [],
    });
    expect(r.message).toBe(
      'Enter the neck finish, the height and width or diameter and the gram weight to get suggestions.',
    );
    // A blend is not one resin.
    expect((await suggestions(ENTERED.replace('resin=HDPE', 'resin=BLEND'))).missing).toEqual([
      'resin',
    ]);
  });

  it('come from nothing while history has no sizes and Salesforce is off', async () => {
    const r = await suggestions(ENTERED);
    expect(r).toMatchObject({ status: 'ok', results: [] });
    expect(r.sources).toMatchObject({ historyHasSizes: false, salesforceEnabled: false });
  });

  it('with Salesforce on: same resin, same neck when known, closest first, at most ten', async () => {
    await setSetting(LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING, true);
    try {
      const r = await suggestions(ENTERED);
      expect(r.status).toBe('ok');
      expect(r.results[0]).toMatchObject({ source: 'salesforce', itemNumber: 'SYN-HDBO16-001' });
      expect(r.results.length).toBeLessThanOrEqual(10);
      for (const x of r.results) {
        expect(x.matched.find((m) => m.attribute === 'resin')?.value).toBe('HDPE');
        expect(x.differed.map((d) => d.attribute)).not.toContain('neckFinish');
      }
    } finally {
      await setSetting(LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING, false);
    }
  });

  it('read history sizes from the export columns the setting names', async () => {
    await history({
      requestNumber: 'BPR26-9200',
      description: 'Quill Boston 16 oz',
      itemNumber: 'SYNQ-2000',
      fields: { Neck_Syn: '28-400', Height_Syn: '181', Gram_Syn: '28.5 g' },
    });
    await setSetting(LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING, {
      ...LIKE_ITEM_PRICING_HISTORY_KEYS_SEED,
      neckFinish: ['Neck_Syn'],
      heightMm: ['Height_Syn'],
      gramWeightG: ['Gram_Syn'],
    });
    try {
      const r = await suggestions(ENTERED);
      expect(r.sources.historyHasSizes).toBe(true);
      expect(r.results.map((x) => x.itemNumber)).toEqual(['SYNQ-2000']);
      expect(r.results[0]!.matched.map((m) => m.text)).toEqual([
        'same resin (HDPE)',
        'neck 28-400',
        'height 181 mm',
        'gram weight 28.5 g',
      ]);
      expect(JSON.stringify(r)).not.toContain(HIDDEN_CUSTOMER);
    } finally {
      await setSetting(LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING, LIKE_ITEM_PRICING_HISTORY_KEYS_SEED);
    }
  });
});

describe('"Use this item" is audited with its source', () => {
  const lastUse = async () =>
    (
      await db.db
        .select()
        .from(schema.auditEvent)
        .where(
          and(
            eq(schema.auditEvent.action, 'update'),
            sql`${schema.auditEvent.after} ? 'likeItemSuggestionUsed'`,
          ),
        )
        .orderBy(desc(schema.auditEvent.at), desc(schema.auditEvent.id))
        .limit(1)
    )[0]!;

  it("on the KAM's own draft", async () => {
    const draft = await as('KAM').post('/api/v1/quotes/drafts', { data: {} });
    expect(draft.statusCode, draft.body).toBe(201);
    const draftId = draft.json<{ id: string }>().id;
    const res = await as('KAM').post('/api/v1/like-item/use', {
      draftId,
      field: 'like_item_ref',
      value: 'SYN-HDBO16-001',
      source: 'salesforce',
      section: 'suggested',
    });
    expect(res.statusCode, res.body).toBe(200);
    const row = await lastUse();
    expect(row).toMatchObject({ entity: 'quote_draft', entityId: draftId });
    expect(row.after).toEqual({
      likeItemSuggestionUsed: {
        field: 'like_item_ref',
        itemId: null,
        value: 'SYN-HDBO16-001',
        source: 'salesforce',
        section: 'suggested',
      },
    });
    expect(row.changeReason).toMatch(/Salesforce products/);
    // Another KAM's draft is not found.
    const other = await as('SalesLeader').post('/api/v1/like-item/use', {
      draftId,
      field: 'like_item_ref',
      value: 'x',
      source: 'salesforce',
      section: 'suggested',
    });
    expect(other.statusCode).toBe(404);
  });

  it("on a quote's Engineering note", async () => {
    const [q] = await db.db.execute<{ id: string; quote_number: string }>(
      sql`select id, quote_number from quote where status <> 'closed' order by quote_number limit 1`,
    );
    expect(q).toBeDefined();
    const res = await as('EngLead').post('/api/v1/like-item/use', {
      quoteNumber: q!.quote_number,
      field: 'eng_like_item_note',
      value: 'SYNQ-1001',
      source: 'pricing_history',
      section: 'search',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await lastUse()).toMatchObject({ entity: 'quote', entityId: q!.id, quoteId: q!.id });
    const missing = await as('EngLead').post('/api/v1/like-item/use', {
      quoteNumber: 'CCQ-2099-99999',
      field: 'eng_like_item_note',
      value: 'x',
      source: 'pricing_history',
      section: 'search',
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('the finder switched off changes nothing', () => {
  it('every route answers 409 and the public config says off', async () => {
    await setSetting(LIKE_ITEM_FINDER_ENABLED_SETTING, false);
    try {
      for (const res of [
        await as('KAM').get('/api/v1/like-item/search?q=zephyr'),
        await as('KAM').get(`/api/v1/like-item/suggestions?${ENTERED}`),
        await as('KAM').post('/api/v1/like-item/use', {
          field: 'like_item_ref',
          value: 'SYNQ-1001',
          source: 'pricing_history',
          section: 'search',
        }),
      ]) {
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: 'like_item_finder_off' });
      }
      const cfg = await as('KAM').get('/api/v1/config/public');
      expect(cfg.statusCode).toBe(200);
      const settings = PublicConfigResponse.parse(cfg.json()).settings;
      expect(settings.like_item_finder_enabled).toBe(false);
    } finally {
      await setSetting(LIKE_ITEM_FINDER_ENABLED_SETTING, true);
    }
  });
});

describe('an empty pricing history', () => {
  it('says nothing has been imported, and the search still answers', async () => {
    await db.db.execute(sql`delete from pricing_history_record`);
    const r = await search('zephyr');
    expect(r).toEqual({
      sources: { historyImported: false, historyHasSizes: false, salesforceEnabled: false },
      results: [],
    });
  });
});
