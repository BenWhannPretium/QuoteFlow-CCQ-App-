import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { IntakeDraft, QuoteDetail } from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import type { Actor } from '@ccq/domain';
import { HOSTED_SERVER_NAME, LOCAL_INITIALIZE_INSTRUCTIONS } from '@ccq/mcp';
// eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
// eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
// eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { entraTestEnv, TEST_MCP_CLIENT_ID, testKeys } from '../src/auth/test-jwt';
import { testConfig } from '../src/test-utils';

/**
 * MCP-07: the hosted `/mcp` route end to end, on the synthetic seed, with tokens minted by the test key set
 * (an assistant's `azp` listed in ENTRA_MCP_CLIENT_IDS). The API listens on MCP07_API_PORT (3384) and the
 * SDK's own Streamable HTTP client runs the whole tool flow against it. Then, through `inject` (to set the
 * caller's address): what carries over to the inner `/api/v1` requests (the actor, RLS, the audit metadata,
 * the request ids), that nothing more than Phase 0 is possible, the `tool_call` audit rows, the per-user
 * rate limit, and the caller's address in production mode (one trusted proxy hop).
 */
type App = Awaited<ReturnType<typeof buildApp>>;
const PORT = Number(process.env.MCP07_API_PORT ?? 3384);
const WEB = 'http://localhost:5173';

let db: DbClient;
let keys: Awaited<ReturnType<typeof testKeys>>;
let app: App;
let limited: App;
let prod: App;
let distDir = '';
const apps: App[] = [];

/** Every request that reached a handler on `app`, with the actor the auth hook set. */
const seen: { id: string; url: string; actor: Actor | null }[] = [];
/** Every request that reached a handler on the production-mode app, with its `req.ip`. */
const prodSeen: { id: string; ip: string }[] = [];

const KAM_OID = '0b8e1c9e-0000-4000-8000-000000000701';
const OTHER_KAM_OID = '0b8e1c9e-0000-4000-8000-000000000702';
const UA = 'MCP07-Test-Assistant/1.0';

const token = (oid = KAM_OID, agent = true, roles = ['CCQ.KAM']) =>
  keys.sign({
    oid,
    preferred_username: `kam.${oid.slice(-3)}.mcp07@pretium.example`,
    name: `MCP07 KAM ${oid.slice(-3)}`,
    roles,
    ...(agent ? { azp: TEST_MCP_CLIENT_ID } : {}),
  });

const userIdOf = async (oid: string): Promise<string> => {
  const [row] = await db.db
    .select({ id: schema.appUser.id })
    .from(schema.appUser)
    .where(eq(schema.appUser.entraOid, oid));
  return row!.id;
};

let nextId = 1;
/** One JSON-RPC request through `inject`, so the caller's address and user agent can be set. */
async function rpc(
  target: App,
  method: string,
  params: Record<string, unknown> = {},
  opts: {
    oid?: string;
    remoteAddress?: string;
    userAgent?: string;
    headers?: Record<string, string>;
    batch?: { method: string; params: Record<string, unknown> }[];
  } = {},
): Promise<LightMyRequestResponse> {
  const one = (m: string, p: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    id: nextId++,
    method: m,
    params: p,
  });
  return target.inject({
    method: 'POST',
    url: '/mcp',
    remoteAddress: opts.remoteAddress ?? '203.0.113.7',
    headers: {
      authorization: `Bearer ${await token(opts.oid)}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-06-18',
      'user-agent': opts.userAgent ?? UA,
      ...opts.headers,
    },
    payload: opts.batch ? opts.batch.map((b) => one(b.method, b.params)) : one(method, params),
  });
}

/** A tool call through `inject`: its JSON-RPC result. */
async function tool(
  target: App,
  name: string,
  args: Record<string, unknown> = {},
  opts: Parameters<typeof rpc>[3] = {},
): Promise<CallToolResult> {
  const res = await rpc(target, 'tools/call', { name, arguments: args }, opts);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ result: CallToolResult }>().result;
}

const textOf = (r: CallToolResult) => (r.content[0]?.type === 'text' ? r.content[0].text : '');
const body = (r: CallToolResult) => JSON.parse(textOf(r)) as Record<string, unknown>;

/** The `tool_call` rows written for requests made with `userAgent`, oldest first. */
const toolCallRows = (userAgent: string) =>
  db.db
    .select()
    .from(schema.auditEvent)
    .where(
      and(eq(schema.auditEvent.action, 'tool_call'), eq(schema.auditEvent.userAgent, userAgent)),
    )
    .orderBy(schema.auditEvent.at, schema.auditEvent.id);

const rowsWithRequestIds = (ids: string[]) =>
  ids.length === 0
    ? Promise.resolve([])
    : db.db.select().from(schema.auditEvent).where(inArray(schema.auditEvent.requestId, ids));

let opportunityName = '';
let readableQuote = '';

beforeAll(async () => {
  const fresh = await freshSfDatabase('mcp07');
  db = fresh.client;
  keys = await testKeys();
  const base = {
    ...entraTestEnv,
    DATABASE_URL: fresh.url,
    RATE_LIMIT_MAX: '100000',
    APP_BASE_URL: WEB,
    ENTRA_MCP_CLIENT_IDS: TEST_MCP_CLIENT_ID,
  };
  app = await buildApp(testConfig(base), { db, entraKeySet: keys.keySet });
  app.addHook('preHandler', async (req) => {
    seen.push({ id: req.id, url: req.url, actor: req.actor });
  });
  apps.push(app);
  await app.listen({ port: PORT, host: '127.0.0.1' });

  limited = await buildApp(testConfig({ ...base, MCP_RATE_LIMIT_MAX: '3' }), {
    db,
    entraKeySet: keys.keySet,
  });
  apps.push(limited);
  await limited.ready();

  distDir = mkdtempSync(join(tmpdir(), 'ccq-web-mcp07-'));
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><div id="root">spa</div>');
  mkdirSync(join(distDir, 'assets'));
  prod = await buildApp(
    testConfig({
      ...base,
      NODE_ENV: 'production',
      APP_BASE_URL: 'https://quoteflow.example',
      WEB_DIST_DIR: distDir,
      FILESTORE_MODE: 'sharepoint',
      SP_SITE_ID: 'site',
      SP_DRIVE_ID: 'drive',
      MAIL_MODE: 'graph',
    }),
    { db, entraKeySet: keys.keySet },
  );
  prod.addHook('preHandler', async (req) => {
    prodSeen.push({ id: req.id, ip: req.ip });
  });
  apps.push(prod);
  await prod.ready();

  const [opp] = await db.db.execute<{ name: string }>(sql`
    select s.name from sf_opportunity_snapshot s where not s.is_closed and s.account_id is not null
    order by s.sf_opportunity_id limit 1`);
  opportunityName = opp!.name;
  const [quote] = await db.db.execute<{ quote_number: string }>(sql`
    select quote_number from quote where stage_key in ('FINAL_REVIEW', 'CUSTOMER_DECISION', 'AWARDED')
    order by quote_number limit 1`);
  readableQuote = quote!.quote_number;
}, 240_000);

afterAll(async () => {
  for (const a of apps) await a.close();
  await db?.close();
  if (distDir) rmSync(distDir, { recursive: true, force: true });
});

describe('end to end with the SDK Streamable HTTP client, on port 3384', () => {
  let client: Client;
  let draftId = '';
  let opportunityId = '';

  beforeAll(async () => {
    client = new Client({ name: 'mcp07-int', version: '0' });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${await token()}`, 'user-agent': UA } },
    });
    await client.connect(transport);
  });
  afterAll(async () => {
    await client?.close();
  });

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
    expect(result.isError, textOf(result)).toBeFalsy();
    return body(result);
  };

  it('initialize: the hosted server, whose instructions never claim synthetic data', () => {
    expect(client.getServerVersion()?.name).toBe(HOSTED_SERVER_NAME);
    const instructions = client.getInstructions() ?? '';
    expect(instructions).not.toMatch(/synthetic/i);
    expect(instructions).not.toBe(LOCAL_INITIALIZE_INSTRUCTIONS);
    expect(instructions).toContain("the signed-in user's QuoteFlow data");
  });

  it('tools/list: the hosted set, without attach_to_draft; nothing submits, discards or lists drafts', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'check_intake_draft',
        'find_opportunity',
        'get_instructions',
        'get_intake_schema',
        'get_opportunity',
        'get_quote',
        'start_intake_draft',
        'update_intake_draft',
      ].sort(),
    );
    for (const n of names) expect(n).not.toMatch(/submit|discard|list_drafts|decide|override/);
  });

  it('get_instructions (the file from the bundle or package) and the prompt', async () => {
    const result = (await client.callTool({ name: 'get_instructions' })) as CallToolResult;
    expect(textOf(result)).toContain('# Filling a QuoteFlow intake draft');
    expect(textOf(result)).toContain('If you have no `attach_to_draft` tool');
    const prompt = await client.getPrompt({ name: 'fill_intake_from_rfq' });
    const content = prompt.messages[0]!.content;
    expect(content.type === 'text' ? content.text : '').toBe(textOf(result));
  });

  it('find_opportunity, get_opportunity and start_intake_draft', async () => {
    const found = await call('find_opportunity', { q: opportunityName.slice(0, 12), limit: 5 });
    const items = found.items as { id: string }[];
    expect(items.length).toBeGreaterThan(0);
    opportunityId = items[0]!.id;
    const opportunity = await call('get_opportunity', { opportunityId });
    const prefill = opportunity.prefill as Record<string, unknown>;
    expect(prefill.sfOpportunityId).toBe(opportunityId);
    const draft = await call('start_intake_draft', { fields: prefill });
    draftId = draft.draftId as string;
    expect(draft.link).toBe(`${WEB}/intake/new?draft=${draftId}&at=review`);
  });

  it('get_intake_schema and update_intake_draft with sources', async () => {
    const intake = await call('get_intake_schema');
    const lists = intake.lists as Record<string, { codes: { code: string }[] }>;
    const market = lists.market!.codes[0]!.code;
    const draft = await call('update_intake_draft', {
      draftId,
      fields: { market, description: 'A synthetic 16 oz bottle (MCP-07)' },
      sources: [{ fieldKey: 'market', kind: 'email', note: 'RFQ email (synthetic)' }],
    });
    expect((draft.fields as { market: string }).market).toBe(market);
    expect(draft.sources).toEqual([expect.objectContaining({ fieldKey: 'market', kind: 'email' })]);
  });

  it('check_intake_draft', async () => {
    const draft = await call('check_intake_draft', { draftId });
    expect(draft.draftId).toBe(draftId);
    expect(Array.isArray(draft.stillMissing)).toBe(true);
  });

  it("get_quote returns what the user's own web read returns (MCP-06), less the actions", async () => {
    const quote = await call('get_quote', { quoteNumber: readableQuote });
    const web = await app.inject({
      method: 'GET',
      url: `/api/v1/quotes/${readableQuote}`,
      headers: { authorization: `Bearer ${await token(KAM_OID, false)}` },
    });
    expect(web.statusCode, web.body).toBe(200);
    const {
      availableActions: _a,
      blockedDecisions: _b,
      ...rest
    } = QuoteDetail.parse(web.json()) as Record<string, unknown>;
    const noFlags = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(noFlags)
        : v && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v)
                .filter(([k, x]) => !(/^can[A-Z]/.test(k) && typeof x === 'boolean'))
                .map(([k, x]) => [k, noFlags(x)]),
            )
          : v;
    expect(quote).toEqual(JSON.parse(JSON.stringify(noFlags(rest))));
  });
});

describe("the carry-over to the inner /api/v1 requests (the caller's own token, in process)", () => {
  const ua = 'MCP07-CarryOver/1.0';
  let draftId = '';
  let innerIds: string[] = [];
  let kamId = '';

  beforeAll(async () => {
    kamId = await userIdOf(KAM_OID).catch(async () => {
      await tool(app, 'get_instructions');
      return userIdOf(KAM_OID);
    });
    const [opp] = await db.db.execute<{ id: string }>(sql`
      select s.sf_opportunity_id as id from sf_opportunity_snapshot s
      where not s.is_closed and s.account_id is not null order by s.sf_opportunity_id desc limit 1`);
    const result = await tool(
      app,
      'start_intake_draft',
      { fields: { sfOpportunityId: opp!.id } },
      { userAgent: ua, remoteAddress: '203.0.113.42' },
    );
    expect(result.isError, textOf(result)).toBeFalsy();
    draftId = body(result).draftId as string;
    const [row] = await toolCallRows(ua);
    innerIds = (row!.after as { innerRequestIds: string[] }).innerRequestIds;
  });

  it("(a) the inner request is the token's user, as an assistant, with the token's azp", () => {
    expect(innerIds.length).toBeGreaterThan(0);
    const inner = seen.filter((s) => innerIds.includes(s.id));
    expect(inner.map((s) => s.url)).toEqual(['/api/v1/quotes/drafts']);
    expect(inner[0]!.actor).toMatchObject({
      userId: kamId,
      channel: 'agent',
      clientApp: TEST_MCP_CLIENT_ID,
    });
  });

  it("(b) RLS applies: another KAM's draft is not found through the tool", async () => {
    const other = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes/drafts',
      headers: { authorization: `Bearer ${await token(OTHER_KAM_OID, false)}` },
      payload: { data: {} },
    });
    expect(other.statusCode, other.body).toBe(201);
    const otherDraft = IntakeDraft.parse(other.json()).id;
    const result = await tool(
      app,
      'check_intake_draft',
      { draftId: otherDraft },
      { userAgent: ua },
    );
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ status: 404 });
    // The person's own draft is found the same way.
    const own = await tool(app, 'check_intake_draft', { draftId }, { userAgent: ua });
    expect(own.isError, textOf(own)).toBeFalsy();
  });

  it("(c) the inner rows carry the azp, the caller's address and user agent", async () => {
    const rows = await rowsWithRequestIds(innerIds);
    const created = rows.filter((r) => r.entity === 'quote_draft' && r.action === 'create');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      actorId: kamId,
      clientApp: TEST_MCP_CLIENT_ID,
      ip: '203.0.113.42',
      userAgent: ua,
      entityId: draftId,
    });
  });

  it('(d) the inner request ids join to the tool_call row', async () => {
    const [row] = await toolCallRows(ua);
    expect(row).toMatchObject({
      action: 'tool_call',
      entity: 'mcp_tool',
      entityId: 'start_intake_draft',
      actorId: kamId,
      clientApp: TEST_MCP_CLIENT_ID,
      ip: '203.0.113.42',
      userAgent: ua,
    });
    const rows = await rowsWithRequestIds(innerIds);
    expect(rows.map((r) => r.requestId)).toEqual(expect.arrayContaining(innerIds));
    // The tool_call row is the /mcp request's own: not one of the inner ids.
    expect(innerIds).not.toContain(row!.requestId);
  });

  it("in production mode (one trusted hop) the inner rows record the caller's forwarded address", async () => {
    const ua2 = 'MCP07-Prod/1.0';
    const result = await tool(
      prod,
      'start_intake_draft',
      { fields: {} },
      {
        userAgent: ua2,
        remoteAddress: '10.0.0.9',
        headers: { 'x-forwarded-for': '198.51.100.23:51234' },
      },
    );
    // No opportunity: the tool refuses before any request; use one that reaches the API instead.
    expect(result.isError).toBe(true);
    const ok = await tool(
      prod,
      'check_intake_draft',
      { draftId },
      {
        userAgent: ua2,
        remoteAddress: '10.0.0.9',
        headers: { 'x-forwarded-for': '198.51.100.23' },
      },
    );
    expect(ok.isError, textOf(ok)).toBeFalsy();
    const rows = await toolCallRows(ua2);
    expect(rows.map((r) => r.ip)).toEqual(['198.51.100.23', '198.51.100.23']);
    const ids = (rows[1]!.after as { innerRequestIds: string[] }).innerRequestIds;
    expect(ids.length).toBeGreaterThan(0);
    const inner = prodSeen.filter((s) => ids.includes(s.id));
    expect(inner.map((s) => s.ip)).toEqual(ids.map(() => '198.51.100.23'));
  });
});

describe('nothing more than Phase 0', () => {
  it('a direct submit with the same assistant token: 403 agent_not_allowed', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes/drafts/00000000-0000-7000-8000-000000000000/submit',
      headers: { authorization: `Bearer ${await token()}` },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(res.json<{ code: string }>().code).toBe('agent_not_allowed');
  });

  it('an unknown tool (say, a submit) is a JSON-RPC error, audited as a failure', async () => {
    const ua = 'MCP07-Unknown/1.0';
    const res = await rpc(
      app,
      'tools/call',
      { name: 'submit_intake_draft', arguments: { draftId: 'x' } },
      { userAgent: ua },
    );
    expect(res.statusCode).toBe(200);
    const answer = res.json<{ error?: { code: number }; result?: CallToolResult }>();
    expect(answer.error ?? answer.result?.isError).toBeTruthy();
    const [row] = await toolCallRows(ua);
    // Not the name as sent: a name the server does not declare could be any text.
    expect(row!.entityId).toBe('(unknown)');
    expect(row!.after).toMatchObject({ ok: false, innerRequestIds: [], argumentKeys: [] });
  });

  it('a made-up name carrying free text is not written into the row', async () => {
    const ua = 'MCP07-FreeName/1.0';
    const freeText = 'MCP07-FREE-NAME customer note: please call back about the tooling';
    const res = await rpc(app, 'tools/call', { name: freeText, arguments: {} }, { userAgent: ua });
    expect(res.statusCode).toBe(200);
    const rows = await toolCallRows(ua);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.entityId).toBe('(unknown)');
    expect(JSON.stringify(rows[0])).not.toContain('MCP07-FREE-NAME');
  });
});

describe('the tool_call audit rows', () => {
  it('one per call, success and failure, with argument names and never their values', async () => {
    const ua = 'MCP07-Audit/1.0';
    const needle = 'MCP07-NEEDLE-a8f3';
    const ok = await tool(app, 'find_opportunity', { q: needle, limit: 3 }, { userAgent: ua });
    expect(ok.isError, textOf(ok)).toBeFalsy();
    const refused = await tool(
      app,
      'get_quote',
      { quoteNumber: 'CCQ-2099-99999' },
      { userAgent: ua },
    );
    expect(refused.isError).toBe(true);
    const rows = await toolCallRows(ua);
    expect(rows.map((r) => [r.entityId, (r.after as { ok: boolean }).ok])).toEqual([
      ['find_opportunity', true],
      ['get_quote', false],
    ]);
    expect(rows[0]!.after).toEqual({
      ok: true,
      innerRequestIds: [expect.any(String)],
      argumentKeys: ['q', 'limit'],
    });
    const { code, ...refusedRow } = rows[1]!.after as Record<string, unknown>;
    expect(typeof code).toBe('string');
    expect(refusedRow).toEqual({
      ok: false,
      status: 404,
      innerRequestIds: [expect.any(String)],
      argumentKeys: ['quoteNumber'],
    });
    for (const r of rows) {
      expect(r.clientApp).toBe(TEST_MCP_CLIENT_ID);
      expect(r.quoteId).toBeNull();
      expect(JSON.stringify(r)).not.toContain(needle);
      expect(JSON.stringify(r)).not.toContain('CCQ-2099-99999');
    }
  });

  it('a prompt read writes one; initialize, tools/list and prompts/list write none', async () => {
    const ua = 'MCP07-Lists/1.0';
    const init = await rpc(
      app,
      'initialize',
      { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
      { userAgent: ua },
    );
    expect(init.statusCode, init.body).toBe(200);
    expect((await rpc(app, 'tools/list', {}, { userAgent: ua })).statusCode).toBe(200);
    expect((await rpc(app, 'prompts/list', {}, { userAgent: ua })).statusCode).toBe(200);
    expect(await toolCallRows(ua)).toHaveLength(0);
    const prompt = await rpc(
      app,
      'prompts/get',
      { name: 'fill_intake_from_rfq' },
      { userAgent: ua },
    );
    expect(prompt.statusCode).toBe(200);
    const rows = await toolCallRows(ua);
    expect(rows.map((r) => [r.entityId, r.after])).toEqual([
      ['fill_intake_from_rfq', { ok: true, innerRequestIds: [], argumentKeys: [] }],
    ]);
  });

  it('keeps only the argument names the tool declares, capped, and counts the others', async () => {
    const ua = 'MCP07-Keys/1.0';
    const freeText = 'MCP07 customer free text in a key name';
    const args: Record<string, unknown> = { q: 'a', [freeText]: 1 };
    for (let i = 0; i < 200; i++) args[`extra_${i}_${'k'.repeat(500)}`] = i;
    await rpc(app, 'tools/call', { name: 'find_opportunity', arguments: args }, { userAgent: ua });
    const [row] = await toolCallRows(ua);
    expect(row).toBeDefined();
    const after = row!.after as { argumentKeys: string[]; undeclaredArgumentCount?: number };
    expect(after.argumentKeys).toEqual(['q']);
    expect(after.undeclaredArgumentCount).toBe(201);
    expect(JSON.stringify(row)).not.toContain(freeText);
    expect(JSON.stringify(row).length).toBeLessThan(4000);
  });

  it('a handler that throws after the tool ran still writes the row: not_answered, 500', async () => {
    const ua = 'MCP07-Throw/1.0';
    const proto = WebStandardStreamableHTTPServerTransport.prototype;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the transport as `this` below
    const original = proto.handleRequest;
    const spy = vi.spyOn(proto, 'handleRequest').mockImplementationOnce(async function (
      this: WebStandardStreamableHTTPServerTransport,
      ...args: Parameters<typeof original>
    ) {
      await original.apply(this, args);
      throw new Error('the transport failed after the call');
    });
    try {
      const res = await rpc(
        app,
        'tools/call',
        { name: 'find_opportunity', arguments: { q: 'a' } },
        { userAgent: ua },
      );
      expect(res.statusCode).toBe(500);
    } finally {
      spy.mockRestore();
    }
    const rows = await toolCallRows(ua);
    expect(rows).toHaveLength(1);
    const after = rows[0]!.after as Record<string, unknown> & { innerRequestIds: string[] };
    expect(after).toMatchObject({
      ok: false,
      code: 'not_answered',
      status: 500,
      argumentKeys: ['q'],
    });
    // The tool's inner request had run before the throw, and the row names it.
    expect(after.innerRequestIds.length).toBeGreaterThan(0);
  });

  it('a batch: one row per call, each with its own inner request ids', async () => {
    const ua = 'MCP07-Batch/1.0';
    const res = await rpc(
      app,
      '',
      {},
      {
        userAgent: ua,
        batch: [
          { method: 'tools/call', params: { name: 'get_intake_schema', arguments: {} } },
          { method: 'tools/call', params: { name: 'find_opportunity', arguments: { q: 'a' } } },
        ],
      },
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<unknown[]>()).toHaveLength(2);
    const rows = await toolCallRows(ua);
    expect(rows.map((r) => r.entityId).sort()).toEqual(['find_opportunity', 'get_intake_schema']);
    const [a, b] = rows.map((r) => (r.after as { innerRequestIds: string[] }).innerRequestIds);
    expect(a!.length).toBeGreaterThan(0);
    expect(b!.length).toBeGreaterThan(0);
    expect(a!.filter((id) => b!.includes(id))).toEqual([]);
  });
});

describe('the per-user rate limit (MCP_RATE_LIMIT_MAX=3)', () => {
  it('answers the fourth call in a minute 429 with Retry-After, before any tool runs; another user is not limited', async () => {
    const ua = 'MCP07-Limit/1.0';
    for (let i = 0; i < 3; i++) {
      const res = await rpc(
        limited,
        'tools/call',
        { name: 'get_instructions', arguments: {} },
        { userAgent: ua },
      );
      expect(res.statusCode, res.body).toBe(200);
    }
    const fourth = await rpc(
      limited,
      'tools/call',
      { name: 'get_instructions', arguments: {} },
      { userAgent: ua },
    );
    expect(fourth.statusCode).toBe(429);
    expect(fourth.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(fourth.json<{ code: string }>().code).toBe('mcp_rate_limited');
    expect(Number(fourth.headers['retry-after'])).toBeGreaterThan(0);
    // Refused before the tool ran: no fourth row.
    expect(await toolCallRows(ua)).toHaveLength(3);
    const other = await rpc(
      limited,
      'tools/call',
      { name: 'get_instructions', arguments: {} },
      { oid: OTHER_KAM_OID, userAgent: ua },
    );
    expect(other.statusCode).toBe(200);
  });

  it('a batch counts each request in it', async () => {
    const oid = '0b8e1c9e-0000-4000-8000-000000000703';
    const res = await rpc(
      limited,
      '',
      {},
      {
        oid,
        batch: Array.from({ length: 4 }, () => ({
          method: 'tools/call',
          params: { name: 'get_instructions', arguments: {} },
        })),
      },
    );
    expect(res.statusCode).toBe(429);
  });
});
