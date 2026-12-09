import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AttachmentListResponse,
  AttachmentUploadResponse,
  DEV_CLIENT_HEADER,
  DEV_USER_HEADER,
  IntakeDraft,
  QuoteDetail,
} from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import { isCommercialKey, toSnakeCase, type Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import type { HTTPMethods, InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { personaFor } from './permissions/asRole';
import { ROUTE_REGISTRY, type RegisteredRoute } from './permissions/registry';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { entraTestEnv, TEST_MCP_CLIENT_ID, testKeys } from '../src/auth/test-jwt';
import { AGENT_NOT_ALLOWED } from '../src/plugins/auth';
import { testConfig } from '../src/test-utils';

/**
 * MCP-01 (plan P0-3, rule 9): the API tells an AI assistant's request from a person's by the identity alone
 * and lets it reach only the routes open to assistants. Every request here goes through the real sign-in
 * code: a dev persona with `x-dev-client: mcp-local`, and an Entra token whose `azp` is a listed MCP client
 * id, sent straight to /api/v1. Nothing sets the channel by hand.
 */
type App = Awaited<ReturnType<typeof buildApp>>;
let db: DbClient;
let devApp: App;
let entraApp: App;
let keys: Awaited<ReturnType<typeof testKeys>>;
let filesRoot = '';

const MATCHED = 'x-test-matched-route';
const isProblem = (res: LightMyRequestResponse) =>
  String(res.headers['content-type']).startsWith('application/problem+json');
const code = (res: LightMyRequestResponse) =>
  isProblem(res) ? res.json<{ code?: string }>().code : undefined;

beforeAll(async () => {
  filesRoot = await mkdtemp(join(tmpdir(), 'ccq-mcp01-'));
  const fresh = await freshSfDatabase('mcp01');
  db = fresh.client;
  keys = await testKeys();
  const base = {
    DATABASE_URL: fresh.url,
    RATE_LIMIT_MAX: '100000',
    FILESTORE_LOCAL_DIR: filesRoot,
  };
  devApp = await buildApp(testConfig(base), { db });
  entraApp = await buildApp(
    testConfig({ ...base, ...entraTestEnv, ENTRA_MCP_CLIENT_IDS: TEST_MCP_CLIENT_ID }),
    { db, entraKeySet: keys.keySet },
  );
  for (const app of [devApp, entraApp]) {
    // Test-only: report which route pattern handled each request.
    app.addHook('onSend', async (req, reply) => {
      if (req.routeOptions.url) void reply.header(MATCHED, req.routeOptions.url);
    });
    await app.ready();
  }
});
afterAll(async () => {
  await devApp?.close();
  await entraApp?.close();
  await db?.close();
  await rm(filesRoot, { recursive: true, force: true });
});

/** One way of signing in: dev persona headers, or an Entra token for a made-up user with the role. */
interface SignIn {
  name: string;
  app: () => App;
  /** Headers for `role`, as the web app (`agent: false`) or as an assistant. */
  headers: (role: Role, agent: boolean) => Promise<Record<string, string>>;
}

const ENTRA_OID: Partial<Record<Role, string>> = {};
const entraOid = (role: Role) =>
  (ENTRA_OID[role] ??=
    `0b8e1c9e-0000-4000-8000-${String(Object.keys(ENTRA_OID).length + 100).padStart(12, '0')}`);

const DEV: SignIn = {
  name: 'dev persona + x-dev-client: mcp-local',
  app: () => devApp,
  headers: (role, agent) =>
    Promise.resolve({
      [DEV_USER_HEADER]: personaFor(role),
      ...(agent ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
    }),
};
const ENTRA: SignIn = {
  name: 'Entra token with a listed MCP client azp',
  app: () => entraApp,
  headers: async (role, agent) => ({
    authorization: `Bearer ${await keys.sign({
      oid: entraOid(role),
      preferred_username: `${role.toLowerCase()}.mcp01@pretium.example`,
      name: `MCP01 ${role}`,
      roles: [`CCQ.${role}`],
      // The web app's azp is test-jwt's default.
      ...(agent ? { azp: TEST_MCP_CLIENT_ID } : {}),
    })}`,
  }),
};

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

const target = (r: RegisteredRoute) => r.url ?? r.route;
const nonPublic = ROUTE_REGISTRY.filter((r) => r.permission !== 'public');
const publicRoutes = ROUTE_REGISTRY.filter((r) => r.permission === 'public');

it('walks every route in the registry, and opens exactly ten to assistants', () => {
  expect(nonPublic.length + publicRoutes.length).toBe(ROUTE_REGISTRY.length);
  expect(nonPublic.filter((r) => r.agentAllowed)).toHaveLength(10);
  expect(publicRoutes.length).toBeGreaterThan(0);
});

describe.each([DEV, ENTRA])('the route walk: $name', (how) => {
  // Admin holds the most permissions, so a 403 here cannot be the role's; KAM is the intake role.
  describe.each(['Admin', 'KAM'] as const)('as %s', (role) => {
    it.each(nonPublic)('$method $route', async (r) => {
      const res = await send(how, role, true, r.method, target(r), r.sampleBody);
      expect(res.headers[MATCHED], 'sample URL reached another route').toBe(r.route);
      if (r.agentAllowed) {
        expect(code(res), `${r.route}: ${res.body}`).not.toBe(AGENT_NOT_ALLOWED.code);
        expect(res.statusCode, res.body).not.toBe(401);
        expect(res.statusCode, res.body).toBeLessThan(500);
      } else {
        expect(res.statusCode, res.body).toBe(403);
        expect(isProblem(res)).toBe(true);
        expect(res.json()).toMatchObject({ status: 403, ...AGENT_NOT_ALLOWED });
      }
    });
  });

  it.each(publicRoutes)('public: $method $route answers an assistant as the web app', async (r) => {
    const web = await send(how, 'KAM', false, r.method, target(r));
    const agent = await send(how, 'KAM', true, r.method, target(r));
    expect(agent.headers[MATCHED]).toBe(r.route);
    expect(agent.statusCode).toBe(web.statusCode);
    expect(code(agent)).not.toBe(AGENT_NOT_ALLOWED.code);
  });

  it('GET /auth/config answers an assistant 200 (with sfMode in dev)', async () => {
    const res = await send(how, 'KAM', true, 'GET', '/api/v1/auth/config');
    expect(res.statusCode).toBe(200);
    if (how === DEV) {
      expect(res.json()).toMatchObject({ authMode: 'dev', environment: 'local', sfMode: 'fake' });
    } else {
      expect(res.json()).toMatchObject({ authMode: 'entra' });
      expect(res.json()).not.toHaveProperty('sfMode');
    }
  });

  it('refuses a draft submit for a KAM assistant, though KAM holds quote.create', async () => {
    const draft = await send(how, 'KAM', false, 'POST', '/api/v1/quotes/drafts', { data: {} });
    expect(draft.statusCode, draft.body).toBe(201);
    const id = IntakeDraft.parse(draft.json()).id;
    const res = await send(how, 'KAM', true, 'POST', `/api/v1/quotes/drafts/${id}/submit`);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject(AGENT_NOT_ALLOWED);
    // Nor discard it, nor list the drafts.
    for (const [method, url] of [
      ['DELETE', `/api/v1/quotes/drafts/${id}`],
      ['GET', '/api/v1/quotes/drafts'],
    ] as const) {
      expect((await send(how, 'KAM', true, method, url)).json()).toMatchObject(AGENT_NOT_ALLOWED);
    }
    // The draft is untouched: its owner still reads it in the app.
    expect((await send(how, 'KAM', false, 'GET', `/api/v1/quotes/drafts/${id}`)).statusCode).toBe(
      200,
    );
  });

  it('refuses a gate decision for a SalesLeader assistant, though SalesLeader decides G1', async () => {
    const [row] = await db.db.execute<{ quote_number: string }>(
      sql`select quote_number from quote where stage_key = 'INTAKE' and status = 'active'
          order by quote_number limit 1`,
    );
    const qn = row?.quote_number ?? 'CCQ-2099-99999';
    const res = await send(
      how,
      'SalesLeader',
      true,
      'POST',
      `/api/v1/quotes/${qn}/gates/G1/decisions`,
      {
        outcomeKey: 'pursue',
      },
    );
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject(AGENT_NOT_ALLOWED);
  });
});

describe('the allowed paths still work (KAM assistant, dev sign-in)', () => {
  const PDF = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj << >> endobj\n%%EOF\n', 'latin1');
  const asAgent = (method: HTTPMethods, url: string, payload?: unknown) =>
    send(DEV, 'KAM', true, method, url, payload);

  function multipart(fields: Record<string, string>, file: { name: string; content: Buffer }) {
    const boundary = `----mcp01${Math.random().toString(16).slice(2)}`;
    const parts: Buffer[] = Object.entries(fields).map(([k, v]) =>
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
    );
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      file.content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    );
    return {
      payload: Buffer.concat(parts),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }

  it('creates, patches, reads and attaches to its own draft; priceBasis reads back unchanged', async () => {
    const [opp] = await db.db.execute<{ id: string }>(sql`
      select s.sf_opportunity_id as id from sf_opportunity_snapshot s
      where not s.is_closed and s.account_id is not null
        and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
      order by s.sf_opportunity_id limit 1`);
    const sf = await asAgent('GET', `/api/v1/salesforce/opportunities/${opp!.id}`);
    expect(sf.statusCode, sf.body).toBe(200);

    const created = await asAgent('POST', '/api/v1/quotes/drafts', {
      data: { sfOpportunityId: opp!.id, priceBasis: 'FOB_PLANT' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const draft = IntakeDraft.parse(created.json());
    // The draft's priceBasis key starts with "price", a commercial prefix: drafts are not redacted, so the
    // assistant reads back what it wrote (rule 2).
    expect(isCommercialKey('priceBasis', [])).toBe(true);
    expect(draft.data.priceBasis).toBe('FOB_PLANT');

    const patched = await asAgent('PATCH', `/api/v1/quotes/drafts/${draft.id}`, {
      data: { quoteNeededBy: '2026-12-15', estAnnualVolume: 500_000 },
    });
    expect(patched.statusCode, patched.body).toBe(200);

    const upload = multipart(
      { kind: 'bottle_drawing', size: String(PDF.length) },
      { name: 'northwind-drawing.pdf', content: PDF },
    );
    const attached = await DEV.app().inject({
      method: 'POST',
      url: `/api/v1/quotes/drafts/${draft.id}/attachments`,
      headers: {
        ...(await DEV.headers('KAM', true)),
        'content-type': upload.contentType,
      },
      payload: upload.payload,
    });
    expect(attached.statusCode, attached.body).toBe(201);
    AttachmentUploadResponse.parse(attached.json());

    const listed = await asAgent('GET', `/api/v1/quotes/drafts/${draft.id}/attachments`);
    expect(listed.statusCode, listed.body).toBe(200);
    expect(AttachmentListResponse.parse(listed.json()).items.map((i) => i.fileName)).toEqual([
      'northwind-drawing.pdf',
    ]);

    const read = await asAgent('GET', `/api/v1/quotes/drafts/${draft.id}`);
    expect(read.statusCode, read.body).toBe(200);
    const data = IntakeDraft.parse(read.json()).data;
    expect(data).toMatchObject({
      sfOpportunityId: opp!.id,
      priceBasis: 'FOB_PLANT',
      quoteNeededBy: '2026-12-15',
    });
    // FB-19: a product field lands on item 1.
    expect(data.items?.[0]).toMatchObject({ estAnnualVolume: 500_000 });
    // The person reads the same draft in the app.
    const web = await send(DEV, 'KAM', false, 'GET', `/api/v1/quotes/drafts/${draft.id}`);
    expect(IntakeDraft.parse(web.json()).data).toEqual(data);

    // GET /me works for the assistant (the plan's tools start there).
    expect((await asAgent('GET', '/api/v1/me')).statusCode).toBe(200);
    expect((await asAgent('GET', '/api/v1/config/public')).statusCode).toBe(200);
  });
});

/**
 * Paths of every key the sensitivity registry calls commercial that carries a figure (a number, or an
 * object or list; `null` is a withheld value). The same reading as FB-42's check for Finance in
 * `quoting-steps.int.test.ts`: a commercial-sounding key holding a string or a flag is not a figure
 * (`priceBasis` is the delivery term, `priceTableHidden` the flag that says the table is withheld), and the
 * Price step itself is a container.
 */
function commercialKeyPaths(value: unknown, path = '', ancestors: string[] = []): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => commercialKeyPaths(v, `${path}[${i}]`, ancestors));
  }
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(isCommercialKey(k, ancestors) &&
    v !== null &&
    (typeof v === 'number' || (typeof v === 'object' && !`${path}.${k}`.endsWith('.steps.price')))
      ? [`${path}.${k}`]
      : []),
    ...commercialKeyPaths(v, `${path}.${k}`, [...ancestors, toSnakeCase(k)]),
  ]);
}

/*
 * MCP-01 asserted here that a Pricing assistant's GET /quotes/:quoteNumber had no commercial figures.
 * Superseded 2026-12-09 (D-MCP: an assistant reads what its user reads); MCP-06 changed this test to
 * assert the opposite, and `mcp06-hardening.int.test.ts` proves it for every role and all ten routes.
 */
describe('the same figures as the person (Pricing; MCP-06, D-MCP 2026-12-09)', () => {
  /** Seeded quotes far enough along to carry a pricing record and capital figures. */
  async function quotesWithFigures(how: SignIn): Promise<string[]> {
    const rows = await db.db.execute<{ quote_number: string }>(
      sql`select quote_number from quote
          where stage_key in ('FINAL_REVIEW', 'CUSTOMER_DECISION', 'COMMIT_HANDOFF', 'AWARDED')
          order by quote_number limit 40`,
    );
    const found: string[] = [];
    for (const { quote_number: qn } of rows) {
      const web = await send(how, 'Pricing', false, 'GET', `/api/v1/quotes/${qn}`);
      if (web.statusCode === 200 && commercialKeyPaths(web.json()).length > 0) found.push(qn);
      if (found.length === 3) break;
    }
    return found;
  }

  it.each([DEV, ENTRA])(
    '$name: GET /quotes/:quoteNumber has every figure the web app has',
    async (how) => {
      const quotes = await quotesWithFigures(how);
      expect(quotes.length, 'the synthetic seed has quotes with figures').toBeGreaterThan(0);
      for (const qn of quotes) {
        const web = await send(how, 'Pricing', false, 'GET', `/api/v1/quotes/${qn}`);
        const agent = await send(how, 'Pricing', true, 'GET', `/api/v1/quotes/${qn}`);
        expect(agent.statusCode, agent.body).toBe(200);
        const webBody = QuoteDetail.parse(web.json());
        const agentBody = QuoteDetail.parse(agent.json());
        expect(commercialKeyPaths(webBody).length, qn).toBeGreaterThan(0);
        expect(commercialKeyPaths(agentBody), qn).toEqual(commercialKeyPaths(webBody));
        expect(webBody.quoting.commercialRedacted).toBe(false);
        expect(agentBody.quoting.commercialRedacted).toBe(false);
        expect(agentBody).toEqual(webBody);
      }
    },
  );
});
