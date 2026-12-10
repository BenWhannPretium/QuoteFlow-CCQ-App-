import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEV_CLIENT_HEADER,
  DEV_USER_HEADER,
  INTAKE_ITEM_FIELDS,
  INTAKE_PERSON_ONLY_FIELDS,
  INTAKE_PROBLEM_CODES,
  IntakeDraft,
  MeResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import {
  AGENT_READ_PERMISSIONS,
  holdsPermission,
  PERMISSIONS,
  permissionsForRoles,
  ROLES,
  type Permission,
  type Role,
} from '@ccq/domain';
import { sql } from 'drizzle-orm';
import type { HTTPMethods, InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { multipart, prepareBom, uploadModel } from './model-helpers';
import { asRole, personaFor } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { entraTestEnv, TEST_MCP_CLIENT_ID, testKeys } from '../src/auth/test-jwt';
import { AGENT_NOT_ALLOWED } from '../src/plugins/auth';
import { agentRoutePermissions } from '../src/routes/v1/me';
import { PERSON_ONLY_DETAIL } from '../src/services/intake-person-only';
import { testConfig } from '../src/test-utils';

/**
 * MCP-06: server-side hardening before an assistant's Entra token can reach the API directly.
 * 1. The API refuses the intake confirmations only a person gives from an assistant (before, only the
 *    local MCP server's tools did), and an assistant's save never keeps a person's confirmation past a
 *    change to what it confirmed.
 * 2. An assistant reads exactly what its user reads (D-MCP, Ben, 2026-12-09): MCP-01's stripping is gone.
 *    The core test: on each of the ten routes open to assistants, for every role, the assistant's
 *    response equals the web app's for the same user and data.
 * 3. `GET /me` says the request is an assistant's and lists only what it can use.
 * Every assistant request goes through the real sign-in code, both ways: a dev persona with
 * `x-dev-client: mcp-local`, and an Entra token whose `azp` is a listed MCP client id.
 */
type App = Awaited<ReturnType<typeof buildApp>>;
let db: DbClient;
let devApp: App;
let entraApp: App;
let keys: Awaited<ReturnType<typeof testKeys>>;
let filesRoot = '';
let clock = new Date('2026-11-09T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};
/** Open opportunities with no open quote, each used once. */
let free: string[] = [];
/** The quote taken through G3 with every model on file (figures, files, summaries). */
let figuresQuote = '';
/** Seeded quotes at other stages, so the hand-off roles read one too. */
let seededQuotes: string[] = [];
/** The opportunity every role's drafts are started from (it has an amount). */
let draftOpportunity = '';
/** Below this the quote's revenue raises `below_min_value` (set for this file only). */
const MIN_VALUE = 200_000;

const isProblem = (res: LightMyRequestResponse) =>
  String(res.headers['content-type']).startsWith('application/problem+json');
const code = (res: LightMyRequestResponse) =>
  isProblem(res) ? res.json<{ code?: string }>().code : undefined;

/** One way of signing in: dev persona headers, or an Entra token for a made-up user with the role. */
interface SignIn {
  name: string;
  app: () => App;
  /** The assistant's `clientApp` on this path. */
  agentClient: string;
  headers: (role: Role, agent: boolean) => Promise<Record<string, string>>;
}

const ENTRA_OID: Partial<Record<Role, string>> = {};
const entraOid = (role: Role) =>
  (ENTRA_OID[role] ??=
    `0b8e1c9e-0000-4000-8000-${String(Object.keys(ENTRA_OID).length + 600).padStart(12, '0')}`);

const DEV: SignIn = {
  name: 'dev persona + x-dev-client: mcp-local',
  app: () => devApp,
  agentClient: 'mcp-local',
  headers: (role, agent) =>
    Promise.resolve({
      [DEV_USER_HEADER]: personaFor(role),
      ...(agent ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
    }),
};
const ENTRA: SignIn = {
  name: 'Entra token with a listed MCP client azp',
  app: () => entraApp,
  agentClient: TEST_MCP_CLIENT_ID,
  headers: async (role, agent) => ({
    authorization: `Bearer ${await keys.sign({
      oid: entraOid(role),
      preferred_username: `${role.toLowerCase()}.mcp06@pretium.example`,
      name: `MCP06 ${role}`,
      roles: [`CCQ.${role}`],
      // The web app's azp is test-jwt's default.
      ...(agent ? { azp: TEST_MCP_CLIENT_ID } : {}),
    })}`,
  }),
};
const SIGN_INS = [DEV, ENTRA];

async function send(
  how: SignIn,
  role: Role,
  agent: boolean,
  method: HTTPMethods,
  url: string,
  payload?: unknown,
): Promise<LightMyRequestResponse> {
  const opts: InjectOptions = { method, url, headers: await how.headers(role, agent) };
  if (payload !== undefined) opts.payload = payload as NonNullable<InjectOptions['payload']>;
  return how.app().inject(opts);
}

const PDF = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj << >> endobj\n%%EOF\n', 'latin1');
async function upload(how: SignIn, role: Role, agent: boolean, draftId: string) {
  const body = multipart(
    { kind: 'bottle_drawing', size: String(PDF.length) },
    { name: 'sample-drawing.pdf', content: PDF },
  );
  return how.app().inject({
    method: 'POST',
    url: `/api/v1/quotes/drafts/${draftId}/attachments`,
    headers: { ...(await how.headers(role, agent)), 'content-type': body.contentType },
    payload: body.payload,
  });
}

// ── Comparing an assistant's response with the web app's ────────────────────────────────────────────
/**
 * What may differ between the two responses, and why:
 * - `traceId` on a problem: the request's own id (every request has a new one);
 * - only where the two requests made two things (`POST /quotes/drafts`, `PATCH` and the upload, each
 *   on its own one of two identical drafts): the made thing's own `id`, `createdAt`, `updatedAt` and a
 *   file's `storedName` (the store numbers a repeated name), by key, wherever they sit in the body.
 *   Every other value, the drafts' data and the item keys included, is compared as it is. Reads of the
 *   same thing are compared with nothing masked but `traceId`.
 * `GET /me`'s `client` and `permissions` differ by design and are checked on their own below.
 */
/** The item key both drafts of a "made two things" comparison carry (the drafts are separate rows). */
const DRAFT_ITEM_KEY = '0192f0c0-0000-7000-8000-00000000a6c1';
const MADE_KEYS: ReadonlySet<string> = new Set(['id', 'createdAt', 'updatedAt', 'storedName']);
function comparable(res: LightMyRequestResponse, twoThings = false): unknown {
  const parse = (): unknown => {
    try {
      return JSON.parse(res.body) as unknown;
    } catch {
      return res.body;
    }
  };
  const drop = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(drop)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([k]) => k !== 'traceId')
              .map(([k, c]) => [k, twoThings && MADE_KEYS.has(k) ? `<${k}>` : drop(c)]),
          )
        : v;
  return { status: res.statusCode, body: drop(parse()) };
}
function expectSame(web: LightMyRequestResponse, agent: LightMyRequestResponse, label: string) {
  expect(code(agent), `${label}: ${agent.body}`).not.toBe(AGENT_NOT_ALLOWED.code);
  expect(comparable(agent), label).toEqual(comparable(web));
}
function expectSameMade(web: LightMyRequestResponse, agent: LightMyRequestResponse, label: string) {
  expect(code(agent), `${label}: ${agent.body}`).not.toBe(AGENT_NOT_ALLOWED.code);
  expect(comparable(agent, true), label).toEqual(comparable(web, true));
}

// ── Setup ─────────────────────────────────────────────────────────────────────────────────────────
const as = (role: Role) => asRole(devApp, role);
const ok = (res: { statusCode: number; body: string }, status = 201) =>
  expect(res.statusCode, res.body).toBe(status);
const userId = async (role: Role) =>
  MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;

async function prefill(sfOpportunityId: string) {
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
    subMarket: 'FOOD_SNACKS',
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
    // Below MIN_VALUE: the quote carries a `below_min_value` warning.
    estAnnualRevenue: 150_000,
    ...(sf.opportunity.amount != null ? { estAnnualRevenueSf: sf.opportunity.amount } : {}),
    quoteNeededBy: '2026-12-15',
    productNeededBy: '2027-03-01',
    containerSize: '16 oz',
    standardDescription: '16 oz Bottle, HDPE',
    drawingStatus: 'HAVE_DRAWING',
  };
}

/** Into Quoting with capital needed ($250,000), then costing, payback, price table and G3 (as FB-42's). */
async function throughG3(): Promise<string> {
  const id = free.shift()!;
  const res = await as('KAM').post('/api/v1/quotes/drafts', { data: await prefill(id) });
  ok(res);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  const decide = (gate: string, body: Record<string, unknown>, role: Role) =>
    as(role).post(`/api/v1/quotes/${qn}/gates/${gate}/decisions`, body);
  ok(
    await decide(
      'G1',
      { outcomeKey: 'advance', note: 'Strategic: a synthetic account worth opening' },
      'SalesLeader',
    ),
  );
  ok(
    await as('EngLead').put(`/api/v1/quotes/${qn}/eng-review`, {
      processType: 'EBM',
      machineType: 'EBM',
      plantCode: 'AURORA',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: [{ lineKey: 'unit_mold', amountUsd: 250_000 }],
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
  await signOffCapacity(devApp, qn);
  await prepareBom(devApp, qn);
  ok(await decide('G2', { outcomeKey: 'proceed' }, 'EngLead'));
  tick();
  ok(await uploadModel(devApp, qn, 'cost_model', 'Pricing'));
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
  ok(await as('PricingLead').post(`/api/v1/quotes/${qn}/quoting/payback-request`, {}), 200);
  tick();
  ok(await uploadModel(devApp, qn, 'roi_model', 'Finance', 'Payback (synthetic).xlsx'));
  ok(await uploadModel(devApp, qn, 'price_table', 'PricingLead'));
  tick();
  ok(await decide('G3', { outcomeKey: 'submit' }, 'PricingLead'));
  return qn;
}

beforeAll(async () => {
  filesRoot = await mkdtemp(join(tmpdir(), 'ccq-mcp06-'));
  const fresh = await freshSfDatabase('mcp06');
  db = fresh.client;
  await db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(MIN_VALUE)}::jsonb
        where key = 'min_opportunity_value_warning_usd'`,
  );
  keys = await testKeys();
  const base = {
    DATABASE_URL: fresh.url,
    RATE_LIMIT_MAX: '100000',
    FILESTORE_LOCAL_DIR: filesRoot,
  };
  devApp = await buildApp(testConfig(base), { db, now: () => clock });
  entraApp = await buildApp(
    testConfig({ ...base, ...entraTestEnv, ENTRA_MCP_CLIENT_IDS: TEST_MCP_CLIENT_ID }),
    { db, entraKeySet: keys.keySet, now: () => clock },
  );
  await devApp.ready();
  await entraApp.ready();
  const rows = await db.db.execute<{ id: string; amount: string | null }>(sql`
    select s.sf_opportunity_id as id, s.amount::text as amount from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  draftOpportunity = rows.find((r) => r.amount !== null)?.id ?? free[0]!;
  free = free.filter((id) => id !== draftOpportunity);
  figuresQuote = await throughG3();
  const seeded = await db.db.execute<{ quote_number: string }>(sql`
    select distinct on (stage_key) quote_number from quote
    where stage_key in ('INTAKE', 'ENG_REVIEW', 'CUSTOMER_DECISION', 'COMMIT_HANDOFF', 'AWARDED')
    order by stage_key, quote_number`);
  seededQuotes = seeded.map((r) => r.quote_number);
}, 240_000);
afterAll(async () => {
  await devApp?.close();
  await entraApp?.close();
  await db?.close();
  await rm(filesRoot, { recursive: true, force: true });
});

const creators = ROLES.filter((r) => holdsPermission({ roles: [r] }, 'quote.create'));
const nonCreators = ROLES.filter((r) => !creators.includes(r));

it('has roles on both sides of quote.create, and a quote with figures and a below-minimum warning', async () => {
  expect(creators.length).toBeGreaterThan(0);
  expect(nonCreators.length).toBeGreaterThan(0);
  const detail = QuoteDetail.parse(
    (await as('PricingLead').get(`/api/v1/quotes/${figuresQuote}`)).json(),
  );
  expect(detail.warnings.map((w) => w.code)).toContain('below_min_value');
  expect(detail.priority.breakdown.map((b) => b.key)).toContain('revenue');
  expect(detail.quoting.commercialRedacted).toBe(false);
  expect(seededQuotes.length).toBeGreaterThan(2);
});

// ── 1. The person-only confirmations ────────────────────────────────────────────────────────────────
/** A draft body that ticks `field` at `where`: the request level, an item, or an older client's top level. */
function ticking(field: string, where: 'request' | 'item' | 'top', value: unknown = true) {
  // `undefined` leaves the field out (JSON drops it).
  if (where === 'item')
    return { items: [{ key: crypto.randomUUID(), label: 'Bottle', [field]: value }] };
  return { [field]: value };
}
const leftOut = (where: 'request' | 'item' | 'top') =>
  where === 'item' ? { items: [{ key: crypto.randomUUID(), label: 'Bottle' }] } : {};
interface Case {
  field: string;
  where: 'request' | 'item' | 'top';
}
const CASES: Case[] = INTAKE_PERSON_ONLY_FIELDS.flatMap(({ field, level }): Case[] =>
  level === 'request'
    ? [{ field, where: 'request' }]
    : [
        { field, where: 'item' },
        { field, where: 'top' },
      ],
);

describe.each(SIGN_INS)('person-only confirmations: $name', (how) => {
  describe.each(creators)('as %s (holds quote.create)', (role) => {
    it.each(CASES)(
      'refuses an assistant ticking $field ($where) on create and patch',
      async (c) => {
        const created = await send(how, role, true, 'POST', '/api/v1/quotes/drafts', {
          data: ticking(c.field, c.where),
        });
        expect(created.statusCode, created.body).toBe(422);
        expect(isProblem(created)).toBe(true);
        expect(created.json()).toMatchObject({
          status: 422,
          code: INTAKE_PROBLEM_CODES.personOnlyConfirmation,
          detail: PERSON_ONLY_DETAIL,
          field: c.field,
          errors: [{ field: c.field }],
        });
        if (c.where === 'item') expect(created.json()).toHaveProperty('itemKey');

        const draft = await send(how, role, true, 'POST', '/api/v1/quotes/drafts', { data: {} });
        expect(draft.statusCode, draft.body).toBe(201);
        const id = IntakeDraft.parse(draft.json()).id;
        const patched = await send(how, role, true, 'PATCH', `/api/v1/quotes/drafts/${id}`, {
          data: ticking(c.field, c.where),
        });
        expect(patched.statusCode, patched.body).toBe(422);
        expect(patched.json()).toMatchObject({
          code: INTAKE_PROBLEM_CODES.personOnlyConfirmation,
          field: c.field,
        });
        // Nothing was saved.
        const read = IntakeDraft.parse(
          (await send(how, role, true, 'GET', `/api/v1/quotes/drafts/${id}`)).json(),
        );
        expect(JSON.stringify(read.data)).not.toContain(`"${c.field}":true`);
      },
    );

    it.each(CASES)('accepts the web app ticking $field ($where), as before', async (c) => {
      const created = await send(how, role, false, 'POST', '/api/v1/quotes/drafts', {
        data: ticking(c.field, c.where),
      });
      expect(created.statusCode, created.body).toBe(201);
      const id = IntakeDraft.parse(created.json()).id;
      const patched = await send(how, role, false, 'PATCH', `/api/v1/quotes/drafts/${id}`, {
        data: ticking(c.field, c.where),
      });
      expect(patched.statusCode, patched.body).toBe(200);
      expect(JSON.stringify(IntakeDraft.parse(patched.json()).data)).toContain(`"${c.field}":true`);
    });

    it.each(CASES)(
      'accepts an assistant sending $field ($where) as false or null, or leaving it out',
      async (c) => {
        for (const value of [false, null, undefined]) {
          if (value === null && c.field !== 'noChannelConflictConfirmed') continue; // only that one is nullable
          const data = value === undefined ? leftOut(c.where) : ticking(c.field, c.where, value);
          const created = await send(how, role, true, 'POST', '/api/v1/quotes/drafts', { data });
          expect(created.statusCode, `${String(value)}: ${created.body}`).toBe(201);
          const id = IntakeDraft.parse(created.json()).id;
          const patched = await send(how, role, true, 'PATCH', `/api/v1/quotes/drafts/${id}`, {
            data,
          });
          expect(patched.statusCode, `${String(value)}: ${patched.body}`).toBe(200);
        }
      },
    );
  });

  describe.each(nonCreators)('as %s (no quote.create)', (role) => {
    it("an assistant ticking a confirmation gets the route's own 403, as the web app does", async () => {
      const someDraft = IntakeDraft.parse(
        (await send(how, 'KAM', false, 'POST', '/api/v1/quotes/drafts', { data: {} })).json(),
      ).id;
      for (const c of CASES) {
        for (const [method, url] of [
          ['POST', '/api/v1/quotes/drafts'],
          ['PATCH', `/api/v1/quotes/drafts/${someDraft}`],
        ] as const) {
          const agent = await send(how, role, true, method, url, {
            data: ticking(c.field, c.where),
          });
          const web = await send(how, role, false, method, url, {
            data: ticking(c.field, c.where),
          });
          expect(agent.statusCode, agent.body).toBe(403);
          expect(code(agent)).toBe('forbidden');
          expectSame(web, agent, `${method} ${c.field}`);
        }
      }
    });
  });
});

describe.each(SIGN_INS)("a person's stored confirmation and an assistant's save: $name", (how) => {
  const role: Role = 'KAM';
  const KEY = '0192f0c0-0000-7000-8000-00000000a601';
  const KEY2 = '0192f0c0-0000-7000-8000-00000000a602';
  const item = (over: Record<string, unknown> = {}) => ({
    key: KEY,
    label: 'Bottle',
    estAnnualVolume: 1_000_000,
    ...over,
  });
  /** Who the items reach, as the person confirmed them. */
  const channel = {
    customer: { status: 'not_yet_established', name: 'Synthetic Bottling Co' },
    endUserName: 'Sample End User (synthetic)',
    distributorOrFillerName: 'Sample Filler (synthetic)',
  } as const;
  /** A draft a person started with every item box and the separate-quote box ticked. */
  async function confirmedByPerson() {
    const res = await send(how, role, false, 'POST', '/api/v1/quotes/drafts', {
      data: {
        sfOpportunityId: draftOpportunity,
        separateQuoteConfirmed: true,
        ...channel,
        items: [
          item({ estAnnualVolumeConfirmed: true, noChannelConflictConfirmed: true }),
          {
            key: KEY2,
            label: 'Cap',
            estAnnualVolume: 2_000_000,
            estAnnualVolumeConfirmed: true,
            noChannelConflictConfirmed: true,
          },
        ],
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return IntakeDraft.parse(res.json()).id;
  }
  const items = async (id: string, agent = false) =>
    IntakeDraft.parse((await send(how, role, agent, 'GET', `/api/v1/quotes/drafts/${id}`)).json())
      .data;
  const patch = async (id: string, agent: boolean, data: unknown) => {
    const res = await send(how, role, agent, 'PATCH', `/api/v1/quotes/drafts/${id}`, { data });
    expect(res.statusCode, res.body).toBe(200);
    return IntakeDraft.parse(res.json()).data;
  };

  it('an assistant save that leaves the items and the opportunity alone keeps every box', async () => {
    const id = await confirmedByPerson();
    const data = await patch(id, true, { description: 'Filled by the assistant' });
    expect(data.separateQuoteConfirmed).toBe(true);
    expect(data.items?.[0]).toMatchObject({
      estAnnualVolumeConfirmed: true,
      noChannelConflictConfirmed: true,
    });
    expect(data.items?.[1]).toMatchObject({
      estAnnualVolumeConfirmed: true,
      noChannelConflictConfirmed: true,
    });
  });

  it('an assistant save that sends the opportunity and who the items reach as they were keeps every box', async () => {
    const id = await confirmedByPerson();
    const data = await patch(id, true, {
      sfOpportunityId: draftOpportunity,
      // The same customer, its keys in another order.
      customer: { name: channel.customer.name, status: channel.customer.status },
      endUserName: channel.endUserName,
      distributorOrFillerName: channel.distributorOrFillerName,
    });
    expect(data.separateQuoteConfirmed).toBe(true);
    for (const i of data.items ?? []) {
      expect(i).toMatchObject({ estAnnualVolumeConfirmed: true, noChannelConflictConfirmed: true });
    }
  });

  it.each([
    [
      'the customer',
      { customer: { status: 'not_yet_established', name: 'Another Co (synthetic)' } },
    ],
    ['the end user', { endUserName: 'Another End User (synthetic)' }],
    ['the distributor or filler', { distributorOrFillerName: 'Another Filler (synthetic)' }],
    ['the end user, cleared', { endUserName: null }],
  ])(
    "an assistant's change to %s drops every item's channel box, and nothing else",
    async (_what, change) => {
      const id = await confirmedByPerson();
      const data = await patch(id, true, change);
      for (const i of data.items ?? []) {
        expect(i.noChannelConflictConfirmed).toBeUndefined();
        expect(i.estAnnualVolumeConfirmed).toBe(true);
      }
      expect(data.separateQuoteConfirmed).toBe(true);
    },
  );

  it("an assistant's change to an item's product through an older client's top-level field drops that item's channel box only", async () => {
    const id = await confirmedByPerson();
    const data = await patch(id, true, { resin: 'PP' });
    expect(data.items?.[0]).toMatchObject({ resin: 'PP', estAnnualVolumeConfirmed: true });
    expect(data.items?.[0]?.noChannelConflictConfirmed).toBeUndefined();
    expect(data.items?.[1]).toMatchObject({
      estAnnualVolumeConfirmed: true,
      noChannelConflictConfirmed: true,
    });
    expect(data.separateQuoteConfirmed).toBe(true);
  });

  it("an assistant's items without the boxes drop them (PATCH replaces items; the person confirms again)", async () => {
    const id = await confirmedByPerson();
    const data = await patch(id, true, {
      items: [item(), { key: KEY2, label: 'Cap', estAnnualVolume: 2_000_000 }],
    });
    expect(data.items?.[0]?.estAnnualVolumeConfirmed).toBeUndefined();
    expect(data.items?.[0]?.noChannelConflictConfirmed).toBeUndefined();
    expect(data.items?.[1]?.estAnnualVolumeConfirmed).toBeUndefined();
    expect(data.items?.[1]?.noChannelConflictConfirmed).toBeUndefined();
  });

  it("an assistant's change to an item's volume through an older client's top-level field drops that item's volume box", async () => {
    const id = await confirmedByPerson();
    // Before FB-19 the product fields sat at the top level; they still change item 1 and keep the rest.
    const data = await patch(id, true, { estAnnualVolume: 1_500_000 });
    expect(data.items?.[0]).toMatchObject({ estAnnualVolume: 1_500_000 });
    expect(data.items?.[0]?.estAnnualVolumeConfirmed).toBeUndefined();
    // The volume is part of the item's product, so its channel box goes too.
    expect(data.items?.[0]?.noChannelConflictConfirmed).toBeUndefined();
    // The other item's boxes, and the separate-quote box, confirmed nothing that changed.
    expect(data.items?.[1]).toMatchObject({
      estAnnualVolumeConfirmed: true,
      noChannelConflictConfirmed: true,
    });
    expect(data.separateQuoteConfirmed).toBe(true);
  });

  it("an assistant's top-level save that leaves the item's product as it was keeps both its boxes", async () => {
    const id = await confirmedByPerson();
    const data = await patch(id, true, { estAnnualVolume: 1_000_000 });
    expect(data.items?.[0]).toMatchObject({
      estAnnualVolumeConfirmed: true,
      noChannelConflictConfirmed: true,
    });
  });

  it("an assistant's change of opportunity drops the separate-quote box and every channel box", async () => {
    const id = await confirmedByPerson();
    const other = free.find((x) => x !== draftOpportunity)!;
    const data = await patch(id, true, { sfOpportunityId: other });
    expect(data.separateQuoteConfirmed).toBeUndefined();
    // The opportunity is part of the channel the items' boxes confirmed; the volumes are not.
    for (const i of data.items ?? []) {
      expect(i.noChannelConflictConfirmed).toBeUndefined();
      expect(i.estAnnualVolumeConfirmed).toBe(true);
    }
  });

  it('the other way round: a person confirms after the assistant filled the volume, and the box stays', async () => {
    const created = await send(how, role, true, 'POST', '/api/v1/quotes/drafts', {
      data: { sfOpportunityId: draftOpportunity, items: [item()] },
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = IntakeDraft.parse(created.json()).id;
    const data = await patch(id, false, {
      separateQuoteConfirmed: true,
      items: [item({ estAnnualVolumeConfirmed: true, noChannelConflictConfirmed: true })],
    });
    expect(data.items?.[0]).toMatchObject({
      estAnnualVolumeConfirmed: true,
      noChannelConflictConfirmed: true,
    });
    expect(data.separateQuoteConfirmed).toBe(true);
    // And a person changing the volume keeps whatever they send, as before MCP-06.
    const after = await patch(id, false, { estAnnualVolume: 3_000_000 });
    expect(after.items?.[0]).toMatchObject({
      estAnnualVolume: 3_000_000,
      estAnnualVolumeConfirmed: true,
    });
    expect((await items(id, true)).items?.[0]?.estAnnualVolumeConfirmed).toBe(true);
  });
});

// ── 2. The same reads as the user, on all ten routes ────────────────────────────────────────────────
describe.each(SIGN_INS)('an assistant reads what its user reads: $name', (how) => {
  it('opens exactly ten routes to assistants (the allow-list is unchanged)', () => {
    expect(how.app().apiRoutes.filter((r) => r.agentAllowed)).toHaveLength(10);
  });

  describe.each([...ROLES])('as %s', (role) => {
    it('GET /me: the same body apart from client and permissions', async () => {
      const web = MeResponse.parse((await send(how, role, false, 'GET', '/api/v1/me')).json());
      const agent = MeResponse.parse((await send(how, role, true, 'GET', '/api/v1/me')).json());
      const { client: _wc, permissions: _wp, ...webRest } = web;
      const { client: _ac, permissions: _ap, ...agentRest } = agent;
      expect(agentRest).toEqual(webRest);
    });

    it('GET /config/public', async () => {
      expectSame(
        await send(how, role, false, 'GET', '/api/v1/config/public'),
        await send(how, role, true, 'GET', '/api/v1/config/public'),
        'config',
      );
    });

    it('GET /salesforce/opportunities and /:id (the amount included)', async () => {
      for (const url of [
        '/api/v1/salesforce/opportunities?q=a',
        '/api/v1/salesforce/opportunities?mine=true',
        `/api/v1/salesforce/opportunities/${draftOpportunity}`,
      ]) {
        const web = await send(how, role, false, 'GET', url);
        const agent = await send(how, role, true, 'GET', url);
        expectSame(web, agent, url);
        if (url.endsWith(draftOpportunity) && web.statusCode === 200) {
          expect(
            agent.json<{ opportunity: { amount: unknown } }>().opportunity.amount,
          ).not.toBeNull();
        }
      }
    });

    it('GET /quotes/:quoteNumber: figures, files, summaries, score breakdown and warnings', async () => {
      for (const qn of [figuresQuote, ...seededQuotes]) {
        const web = await send(how, role, false, 'GET', `/api/v1/quotes/${qn}`);
        const agent = await send(how, role, true, 'GET', `/api/v1/quotes/${qn}`);
        expectSame(web, agent, qn);
      }
      // The figures quote, where the role reads it, carries what the decision names.
      const agent = await send(how, role, true, 'GET', `/api/v1/quotes/${figuresQuote}`);
      if (agent.statusCode === 200) {
        const body = QuoteDetail.parse(agent.json());
        expect(body.warnings.map((w) => w.code)).toContain('below_min_value');
        const figures = holdsPermission({ roles: [role] }, 'quote.read.commercialFields');
        expect(body.quoting.commercialRedacted).toBe(!figures);
        if (figures) {
          expect(JSON.stringify(body)).toMatch(/"prelimCapitalUsd":250000/);
          expect(body.priority.breakdown.map((b) => b.key)).toContain('revenue');
        }
      }
    });

    it('the draft routes: create, read, patch, upload and list (the Salesforce amount pre-filled)', async () => {
      // Two identical drafts: the web app makes one, the assistant the other. The item carries its own
      // key, so the server mints none and the two drafts' data compare as they are.
      const flat: Record<string, unknown> = await prefill(draftOpportunity);
      const product = Object.fromEntries(
        Object.entries(flat).filter(([k]) => (INTAKE_ITEM_FIELDS as string[]).includes(k)),
      );
      const data = {
        ...Object.fromEntries(
          Object.entries(flat).filter(([k]) => !(INTAKE_ITEM_FIELDS as string[]).includes(k)),
        ),
        items: [{ key: DRAFT_ITEM_KEY, label: 'Bottle', ...product }],
      };
      const webMade = await send(how, role, false, 'POST', '/api/v1/quotes/drafts', { data });
      const agentMade = await send(how, role, true, 'POST', '/api/v1/quotes/drafts', { data });
      expectSameMade(webMade, agentMade, 'POST /quotes/drafts');
      // A role without quote.create gets 403 from both; read and change the KAM's draft instead.
      const kamDraft = IntakeDraft.parse(
        (await send(how, 'KAM', false, 'POST', '/api/v1/quotes/drafts', { data })).json(),
      ).id;
      const webId = webMade.statusCode === 201 ? IntakeDraft.parse(webMade.json()).id : kamDraft;
      const agentId =
        agentMade.statusCode === 201 ? IntakeDraft.parse(agentMade.json()).id : kamDraft;
      if (webMade.statusCode === 201) {
        expect(IntakeDraft.parse(agentMade.json()).data).toMatchObject({
          estAnnualRevenue: 150_000,
          ...(flat.estAnnualRevenueSf !== undefined
            ? { estAnnualRevenueSf: flat.estAnnualRevenueSf }
            : {}),
        });
      }

      // Reads of the same draft.
      expectSame(
        await send(how, role, false, 'GET', `/api/v1/quotes/drafts/${webId}`),
        await send(how, role, true, 'GET', `/api/v1/quotes/drafts/${webId}`),
        'GET /quotes/drafts/:id',
      );

      // The same save on each.
      const change = {
        description: 'Synthetic bottle for a sample customer',
        estAnnualVolume: 900_000,
      };
      expectSameMade(
        await send(how, role, false, 'PATCH', `/api/v1/quotes/drafts/${webId}`, { data: change }),
        await send(how, role, true, 'PATCH', `/api/v1/quotes/drafts/${agentId}`, { data: change }),
        'PATCH /quotes/drafts/:id',
      );

      // The same file on each, then the lists.
      expectSameMade(
        await upload(how, role, false, webId),
        await upload(how, role, true, agentId),
        'POST /quotes/drafts/:id/attachments',
      );
      expectSameMade(
        await send(how, role, false, 'GET', `/api/v1/quotes/drafts/${webId}/attachments`),
        await send(how, role, true, 'GET', `/api/v1/quotes/drafts/${agentId}/attachments`),
        'GET /quotes/drafts/:id/attachments',
      );
      expectSame(
        await send(how, role, false, 'GET', `/api/v1/quotes/drafts/${webId}/attachments`),
        await send(how, role, true, 'GET', `/api/v1/quotes/drafts/${webId}/attachments`),
        'GET /quotes/drafts/:id/attachments (the same draft)',
      );
    });
  });
});

// ── 3. GET /me ─────────────────────────────────────────────────────────────────────────────────────
describe.each(SIGN_INS)('GET /me: $name', (how) => {
  it.each([...ROLES])('as %s', async (role) => {
    const routes = how.app().apiRoutes;
    const open = agentRoutePermissions(how.app());
    /** Permissions some route requires, and whether any route requiring it is open to assistants. */
    const required = new Map<string, boolean>();
    for (const r of routes) {
      required.set(r.permission, (required.get(r.permission) ?? false) || r.agentAllowed === true);
    }
    const held = permissionsForRoles([role]);

    const web = MeResponse.parse((await send(how, role, false, 'GET', '/api/v1/me')).json());
    expect(web.client).toEqual({ channel: 'web', clientApp: 'web' });
    expect(web.permissions).toEqual(held);

    const agent = MeResponse.parse((await send(how, role, true, 'GET', '/api/v1/me')).json());
    expect(agent.client).toEqual({ channel: 'agent', clientApp: how.agentClient });
    expect(agent.roles).toEqual([role]);
    // Every read permission behind the open routes that the role holds.
    for (const p of AGENT_READ_PERMISSIONS) {
      expect(agent.permissions.includes(p), p).toBe(held.includes(p));
    }
    // Every listed permission is usable: an open route needs it, or it is one of those reads.
    for (const p of agent.permissions) {
      expect(held, p).toContain(p);
      expect(
        open.includes(p as Permission) || AGENT_READ_PERMISSIONS.includes(p as Permission),
        p,
      ).toBe(true);
    }
    // No permission that only closed routes need.
    for (const p of held) {
      if (required.get(p) === false && !AGENT_READ_PERMISSIONS.includes(p)) {
        expect(agent.permissions, p).not.toContain(p);
      }
    }
    expect(agent.permissions).toEqual(
      held.filter((p) => open.includes(p) || AGENT_READ_PERMISSIONS.includes(p)),
    );
  });

  it('the open routes need quote.read and quote.create, and every permission is a known one', () => {
    expect(agentRoutePermissions(how.app()).sort()).toEqual(['quote.create', 'quote.read']);
    for (const p of AGENT_READ_PERMISSIONS) expect(PERMISSIONS).toContain(p);
  });
});
