import { DEV_CLIENT_HEADER, DEV_USER_HEADER, IntakeDraft, MeResponse } from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { HTTPMethods, InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { personaFor } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { devIdentity } from '../src/auth/dev';
import { createIdentityService, createPgDirectory } from '../src/auth/directory';
import { entraTestEnv, TEST_MCP_CLIENT_ID, testKeys } from '../src/auth/test-jwt';
import { testConfig } from '../src/test-utils';

/**
 * MCP-02 (plan P0-4): every audit row a request writes says which client made it (`client_app`: `web`,
 * `mcp-local`, or the assistant's Entra client id), and the view and sign-in debounces are kept per client,
 * so a person's row never hides an assistant's, or the reverse. Every request goes through the real
 * sign-in code (a dev persona with or without `x-dev-client`, an Entra token with the SPA's or an MCP
 * client's `azp`); nothing sets the client by hand.
 */
type App = Awaited<ReturnType<typeof buildApp>>;
let db: DbClient;
let devApp: App;
let entraApp: App;
let keys: Awaited<ReturnType<typeof testKeys>>;
let clock = new Date('2026-12-07T15:00:00Z');
const minutes = (n: number) => (clock = new Date(clock.getTime() + n * 60_000));

type Client = 'web' | 'agent';

/** A dev request as `persona`, from the web app or from the local MCP server. */
function dev(persona: string, client: Client, method: HTTPMethods, url: string, payload?: unknown) {
  const opts: InjectOptions = {
    method,
    url,
    headers: {
      [DEV_USER_HEADER]: persona,
      ...(client === 'agent' ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
    },
  };
  if (payload !== undefined) opts.payload = payload as NonNullable<InjectOptions['payload']>;
  return devApp.inject(opts);
}

/** An Entra request for a made-up KAM, with the web app's `azp` or a listed MCP client's. */
async function entra(
  client: Client,
  method: HTTPMethods,
  url: string,
  payload?: unknown,
): Promise<LightMyRequestResponse> {
  const token = await keys.sign({
    oid: '0b8e1c9e-0000-4000-8000-000000000202',
    preferred_username: 'kam.mcp02@pretium.example',
    name: 'MCP02 KAM',
    roles: ['CCQ.KAM'],
    // The web app's azp is test-jwt's default.
    ...(client === 'agent' ? { azp: TEST_MCP_CLIENT_ID } : {}),
  });
  const opts: InjectOptions = { method, url, headers: { authorization: `Bearer ${token}` } };
  if (payload !== undefined) opts.payload = payload as NonNullable<InjectOptions['payload']>;
  return entraApp.inject(opts);
}

const userIdOf = async (persona: string) =>
  MeResponse.parse((await dev(persona, 'web', 'GET', '/api/v1/me')).json()).user.id;

/** The audit rows of `action` by `actorId` (on `quoteId` when given), oldest first. */
const rows = (actorId: string, action: 'view' | 'sign_in' | 'create', quoteId?: string) =>
  db.db
    .select()
    .from(schema.auditEvent)
    .where(
      and(
        eq(schema.auditEvent.actorId, actorId),
        eq(schema.auditEvent.action, action),
        ...(quoteId ? [eq(schema.auditEvent.quoteId, quoteId)] : []),
      ),
    )
    .orderBy(schema.auditEvent.at, schema.auditEvent.id);

/** A seeded quote nobody has viewed yet, distinct per test. */
const usedQuotes: string[] = [];
async function unviewedQuote(): Promise<{ quoteNumber: string; id: string }> {
  const [row] = await db.db.execute<{ quote_number: string; id: string }>(sql`
    select quote_number, id from quote q where status = 'active'
      and not exists (select 1 from audit_event a where a.quote_id = q.id and a.action = 'view')
      ${
        usedQuotes.length
          ? sql`and q.id not in (${sql.join(
              usedQuotes.map((u) => sql`${u}`),
              sql`, `,
            )})`
          : sql``
      }
    order by quote_number limit 1`);
  usedQuotes.push(row!.id);
  return { quoteNumber: row!.quote_number, id: row!.id };
}

const KAM = () => personaFor('KAM');
const LEADER = () => personaFor('Leadership');

beforeAll(async () => {
  const fresh = await freshSfDatabase('mcp02');
  db = fresh.client;
  keys = await testKeys();
  const base = { DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' };
  devApp = await buildApp(testConfig(base), { db, now: () => clock });
  entraApp = await buildApp(
    testConfig({ ...base, ...entraTestEnv, ENTRA_MCP_CLIENT_IDS: TEST_MCP_CLIENT_ID }),
    { db, entraKeySet: keys.keySet, now: () => clock },
  );
  await devApp.ready();
  await entraApp.ready();
}, 120_000);
afterAll(async () => {
  await devApp?.close();
  await entraApp?.close();
  await db?.close();
});

describe('every request row records the client', () => {
  it('a web request writes web; a dev request with x-dev-client: mcp-local writes mcp-local', async () => {
    const kam = await userIdOf(KAM());
    const web = await dev(KAM(), 'web', 'POST', '/api/v1/quotes/drafts', { data: {} });
    const agent = await dev(KAM(), 'agent', 'POST', '/api/v1/quotes/drafts', { data: {} });
    expect(web.statusCode, web.body).toBe(201);
    expect(agent.statusCode, agent.body).toBe(201);
    const ids = [web, agent].map((r) => IntakeDraft.parse(r.json()).id);
    const created = await db.db
      .select({ entityId: schema.auditEvent.entityId, clientApp: schema.auditEvent.clientApp })
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.actorId, kam),
          eq(schema.auditEvent.entity, 'quote_draft'),
          inArray(schema.auditEvent.entityId, ids),
        ),
      );
    expect(Object.fromEntries(created.map((r) => [r.entityId, r.clientApp]))).toEqual({
      [ids[0]!]: 'web',
      [ids[1]!]: 'mcp-local',
    });

    // A row written through recordAudit (the person discards the web draft): web.
    const removed = await dev(KAM(), 'web', 'DELETE', `/api/v1/quotes/drafts/${ids[0]}`);
    expect(removed.statusCode, removed.body).toBe(204);
    const [deleted] = await db.db
      .select({ clientApp: schema.auditEvent.clientApp, after: schema.auditEvent.after })
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.entityId, ids[0]!),
          sql`${schema.auditEvent.after}->>'deleted' = 'true'`,
        ),
      );
    expect(deleted?.clientApp).toBe('web');
  });

  it('an Entra token with a listed MCP azp writes that id; the web app’s token writes web', async () => {
    const agent = await entra('agent', 'POST', '/api/v1/quotes/drafts', { data: {} });
    const web = await entra('web', 'POST', '/api/v1/quotes/drafts', { data: {} });
    expect(agent.statusCode, agent.body).toBe(201);
    expect(web.statusCode, web.body).toBe(201);
    const ids = [agent, web].map((r) => IntakeDraft.parse(r.json()).id);
    const created = await db.db
      .select({ entityId: schema.auditEvent.entityId, clientApp: schema.auditEvent.clientApp })
      .from(schema.auditEvent)
      .where(
        and(eq(schema.auditEvent.entity, 'quote_draft'), inArray(schema.auditEvent.entityId, ids)),
      );
    expect(Object.fromEntries(created.map((r) => [r.entityId, r.clientApp]))).toEqual({
      [ids[0]!]: TEST_MCP_CLIENT_ID,
      [ids[1]!]: 'web',
    });
    // The same user's sign-ins, one per client.
    const [user] = await db.db
      .select({ id: schema.appUser.id })
      .from(schema.appUser)
      .where(eq(schema.appUser.entraOid, '0b8e1c9e-0000-4000-8000-000000000202'));
    expect((await rows(user!.id, 'sign_in')).map((r) => r.clientApp)).toEqual([
      TEST_MCP_CLIENT_ID,
      'web',
    ]);
  });

  it('a gate decision (written by the transitions repository) records the client', async () => {
    const [q] = await db.db.execute<{ quote_number: string; id: string }>(sql`
      select quote_number, id from quote
      where status = 'active' and stage_key = 'INTAKE' and submitted_at is not null
      order by quote_number limit 1`);
    expect(q, 'the synthetic seed has a quote waiting at G1').toBeDefined();
    const res = await dev(
      personaFor('SalesLeader'),
      'web',
      'POST',
      `/api/v1/quotes/${q!.quote_number}/gates/G1/decisions`,
      { outcomeKey: 'advance', note: 'MCP-02 client check' },
    );
    expect(res.statusCode, res.body).toBe(201);
    const decided = await db.db
      .select({ action: schema.auditEvent.action, clientApp: schema.auditEvent.clientApp })
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.quoteId, q!.id),
          inArray(schema.auditEvent.action, ['stage_change', 'gate_decision']),
          sql`${schema.auditEvent.after}->>'gateKey' = 'G1'`,
        ),
      );
    expect(decided).toEqual([{ action: 'stage_change', clientApp: 'web' }]);
  });
});

describe('the view debounce is per client', () => {
  const view = (persona: string, client: Client, qn: string) =>
    dev(persona, client, 'GET', `/api/v1/quotes/${qn}`);

  it('a web view and an assistant’s read of the same quote within 10 minutes write two rows', async () => {
    const q = await unviewedQuote();
    const kam = await userIdOf(KAM());
    expect((await view(KAM(), 'web', q.quoteNumber)).statusCode).toBe(200);
    minutes(3);
    expect((await view(KAM(), 'agent', q.quoteNumber)).statusCode).toBe(200);
    await devApp.audit.flush();
    expect((await rows(kam, 'view', q.id)).map((r) => r.clientApp)).toEqual(['web', 'mcp-local']);
  });

  it('the assistant first, then the web app: two rows', async () => {
    const q = await unviewedQuote();
    const kam = await userIdOf(KAM());
    await view(KAM(), 'agent', q.quoteNumber);
    minutes(3);
    await view(KAM(), 'web', q.quoteNumber);
    await devApp.audit.flush();
    expect((await rows(kam, 'view', q.id)).map((r) => r.clientApp)).toEqual(['mcp-local', 'web']);
  });

  it('two views from the same client within 10 minutes still write one row each client', async () => {
    const q = await unviewedQuote();
    const kam = await userIdOf(KAM());
    for (let i = 0; i < 2; i++) {
      await view(KAM(), 'web', q.quoteNumber);
      await view(KAM(), 'agent', q.quoteNumber);
      minutes(4);
    }
    await devApp.audit.flush();
    expect((await rows(kam, 'view', q.id)).map((r) => r.clientApp)).toEqual(['web', 'mcp-local']);
    minutes(3); // 11 minutes after the first pair
    await view(KAM(), 'web', q.quoteNumber);
    await devApp.audit.flush();
    expect(await rows(kam, 'view', q.id)).toHaveLength(3);
  });

  it('an Entra assistant’s read is its own row, with its client id', async () => {
    const q = await unviewedQuote();
    await entra('web', 'GET', `/api/v1/quotes/${q.quoteNumber}`);
    await entra('agent', 'GET', `/api/v1/quotes/${q.quoteNumber}`);
    await entra('agent', 'GET', `/api/v1/quotes/${q.quoteNumber}`);
    await entraApp.audit.flush();
    const viewed = await db.db
      .select({ clientApp: schema.auditEvent.clientApp })
      .from(schema.auditEvent)
      .where(and(eq(schema.auditEvent.quoteId, q.id), eq(schema.auditEvent.action, 'view')))
      .orderBy(schema.auditEvent.at, schema.auditEvent.id);
    expect(viewed.map((r) => r.clientApp)).toEqual(['web', TEST_MCP_CLIENT_ID]);
  });

  it('across API instances the database re-check is per client too', async () => {
    // A second instance on the same database: its own in-memory debounce, so only the database decides.
    const other = await buildApp(testConfig(), {
      db: { ...db, close: () => Promise.resolve() },
      now: () => clock,
    });
    await other.ready();
    try {
      const q = await unviewedQuote();
      const leader = await userIdOf(LEADER());
      const otherView = (client: Client) =>
        other.inject({
          method: 'GET',
          url: `/api/v1/quotes/${q.quoteNumber}`,
          headers: {
            [DEV_USER_HEADER]: LEADER(),
            ...(client === 'agent' ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
          },
        });
      await view(LEADER(), 'web', q.quoteNumber);
      await devApp.audit.flush();
      // The other instance: the assistant's read is written; a second web view is not.
      await otherView('agent');
      await otherView('web');
      await other.audit.flush();
      // And back: the assistant's second read on the first instance is not written either.
      await view(LEADER(), 'agent', q.quoteNumber);
      await devApp.audit.flush();
      expect((await rows(leader, 'view', q.id)).map((r) => r.clientApp)).toEqual([
        'web',
        'mcp-local',
      ]);
    } finally {
      await other.close().catch(() => undefined);
    }
  });
});

describe('the sign-in debounce is per client', () => {
  it('through the API: web then the assistant writes two sign-in rows; repeats write none', async () => {
    // A persona no other test in this file signs in, so its sign-in rows start empty.
    const persona = personaFor('Engineer');
    expect((await dev(persona, 'web', 'GET', '/api/v1/me')).statusCode).toBe(200);
    minutes(1);
    expect((await dev(persona, 'agent', 'GET', '/api/v1/me')).statusCode).toBe(200);
    minutes(1);
    await dev(persona, 'web', 'GET', '/api/v1/me');
    await dev(persona, 'agent', 'GET', '/api/v1/me');
    const id = await userIdOf(persona);
    expect((await rows(id, 'sign_in')).map((r) => r.clientApp)).toEqual(['web', 'mcp-local']);
  });

  describe('through createIdentityService().resolve on the Postgres directory', () => {
    // One identity service, as the app has, with its own clock; each test signs in a persona whose rows
    // are not touched by any other test in this file. The Postgres directory stamps sign-in rows with the
    // database's clock, so this clock sits in the past: every row is inside the window it checks.
    function service() {
      let t = new Date('2020-01-01T08:00:00Z').getTime();
      const now = () => new Date(t);
      const svc = createIdentityService(createPgDirectory(db.db, now), { now });
      return {
        svc,
        later: (ms: number) => {
          t += ms;
        },
      };
    }
    const signIns = async (oid: string) => {
      const [user] = await db.db
        .select({ id: schema.appUser.id })
        .from(schema.appUser)
        .where(eq(schema.appUser.entraOid, oid));
      return (await rows(user!.id, 'sign_in')).map((r) => r.clientApp);
    };

    it('web first, then the assistant on a warm provisioning cache: two rows', async () => {
      const s = service();
      const web = devIdentity('pricing');
      await s.svc.resolve(web, {});
      s.later(60_000);
      // Same oid within the cache window: the provisioning cache serves this request.
      await s.svc.resolve(devIdentity('pricing', 'mcp-local'), {});
      s.later(60_000);
      await s.svc.resolve(web, {});
      await s.svc.resolve(devIdentity('pricing', 'mcp-local'), {});
      expect(await signIns(web.oid)).toEqual(['web', 'mcp-local']);
    });

    it('the assistant first, then web: two rows, the second says web', async () => {
      const s = service();
      const agent = devIdentity('approver', 'mcp-local');
      await s.svc.resolve(agent, {});
      s.later(60_000);
      await s.svc.resolve(devIdentity('approver'), {});
      expect(await signIns(agent.oid)).toEqual(['mcp-local', 'web']);
    });

    it('two web sign-ins in one window, on two identity services: one row (the database decides)', async () => {
      const a = service();
      const b = service();
      const web = devIdentity('eng-lead');
      await a.svc.resolve(web, {});
      await b.svc.resolve(web, {});
      expect(await signIns(web.oid)).toEqual(['web']);
      // And the assistant on the second service is still written.
      await b.svc.resolve(devIdentity('eng-lead', 'mcp-local'), {});
      expect(await signIns(web.oid)).toEqual(['web', 'mcp-local']);
    });
  });
});
