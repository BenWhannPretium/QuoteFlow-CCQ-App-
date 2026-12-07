import { MeResponse, PROBLEM_CONTENT_TYPE } from '@ccq/contracts';
import { PERMISSIONS } from '@ccq/domain';
import { createSalesforceReader } from '@ccq/integrations';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { NO_ROLE_MESSAGE, UNKNOWN_CLIENT_MESSAGE } from '../auth/identity';
import { entraTestEnv, TEST_MCP_CLIENT_ID, TEST_OTHER_CLIENT_ID, testKeys } from '../auth/test-jwt';
import { fakeDb, memoryDirectory, testConfig } from '../test-utils';
import { AGENT_NOT_ALLOWED, requireActor, routeDeclarationProblem } from './auth';

type App = Awaited<ReturnType<typeof buildApp>>;
let app: App | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const devApp = async (mem = memoryDirectory()) =>
  (app = await buildApp(testConfig(), { db: fakeDb(), directory: mem.directory }));

describe('route permission declarations', () => {
  it('classifies declarations', () => {
    expect(routeDeclarationProblem('/api/v1/x', { permission: 'quote.read' })).toBeNull();
    expect(routeDeclarationProblem('/api/v1/x', { permission: 'authenticated' })).toBeNull();
    expect(routeDeclarationProblem('/api/v1/x', { public: true })).toBeNull();
    expect(routeDeclarationProblem('/api/v1/x', {})).toMatch(/neither/);
    expect(routeDeclarationProblem('/api/v1/x', undefined)).toMatch(/neither/);
    expect(routeDeclarationProblem('/api/v1/x', { permission: 'quote.reed' })).toMatch(/unknown/);
    expect(
      routeDeclarationProblem('/api/v1/x', { public: true, permission: 'quote.read' }),
    ).toMatch(/both/);
    expect(routeDeclarationProblem('/docs/json', {})).toBeNull();
    // MCP-01: open to assistants only on a route that signs in, and only as `true`.
    expect(
      routeDeclarationProblem('/api/v1/x', { permission: 'quote.read', agentAllowed: true }),
    ).toBeNull();
    expect(routeDeclarationProblem('/api/v1/x', { public: true, agentAllowed: true })).toMatch(
      /agentAllowed on a public route/,
    );
    expect(
      routeDeclarationProblem('/api/v1/x', { permission: 'quote.read', agentAllowed: false }),
    ).toMatch(/agentAllowed other than true/);
  });

  it('boot fails when an /api route lacks a permission', async () => {
    app = await buildApp(testConfig(), { db: fakeDb(), directory: memoryDirectory().directory });
    app.get('/api/v1/forgot-permission', () => ({ ok: true }));
    await expect(app.ready()).rejects.toThrow(
      /GET \/api\/v1\/forgot-permission declares neither a permission nor public: true/,
    );
  });

  it('boot fails on an unknown permission name', async () => {
    app = await buildApp(testConfig(), { db: fakeDb(), directory: memoryDirectory().directory });
    app.post('/api/v1/typo', { config: { permission: 'quote.creat' as never } }, () => ({}));
    await expect(app.ready()).rejects.toThrow(/unknown permission "quote.creat"/);
  });

  it('boots when every route declares one', async () => {
    await devApp();
    await expect(app!.ready()).resolves.toBeDefined();
  });
});

describe('AUTH_MODE=dev', () => {
  it('401 problem+json without the x-dev-user header', async () => {
    await devApp();
    const res = await app!.inject({ method: 'GET', url: '/api/v1/me' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(res.json()).toMatchObject({ status: 401, code: 'missing_token' });
  });

  it('401 for an unknown persona', async () => {
    await devApp();
    const res = await app!.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { 'x-dev-user': 'ceo' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'unknown_persona' });
  });

  it('GET /me returns the persona user, roles, permissions, scope and flags', async () => {
    await devApp();
    const res = await app!.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { 'x-dev-user': 'multi-role' },
    });
    expect(res.statusCode).toBe(200);
    const me = MeResponse.parse(res.json());
    expect(me.roles).toEqual(['SalesLeader', 'Approver']);
    expect(me.permissions).toEqual(expect.arrayContaining(['gate.G1.decide', 'gate.G4.decide']));
    expect(me.permissions).not.toContain('config.manage');
    expect(me).toMatchObject({
      scope: { type: 'all' },
      featureFlags: { g1Enabled: true },
      authMode: 'dev',
      devPersona: 'multi-role',
    });
  });

  it('carries the persona scope', async () => {
    await devApp();
    const res = await app!.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { 'x-dev-user': 'kam-region' },
    });
    expect(res.json()).toMatchObject({ scope: { type: 'region', values: ['West'] } });
  });

  it('GET /auth/config lists personas and needs no auth', async () => {
    await devApp();
    const res = await app!.inject({ method: 'GET', url: '/api/v1/auth/config' });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ authMode: string; personas: { key: string }[]; sfMode: string }>();
    expect(body.authMode).toBe('dev');
    // MCP-01: SF_MODE, for the local MCP server's synthetic-data guard (fake by default).
    expect(body.sfMode).toBe('fake');
    expect(body.personas.map((p) => p.key)).toEqual(
      expect.arrayContaining(['kam', 'kam-owner', 'admin', 'multi-role']),
    );
  });

  it('records one sign_in per user per window', async () => {
    const mem = memoryDirectory();
    await devApp(mem);
    for (let i = 0; i < 3; i++) {
      await app!.inject({ method: 'GET', url: '/api/v1/me', headers: { 'x-dev-user': 'kam' } });
    }
    await app!.inject({ method: 'GET', url: '/api/v1/me', headers: { 'x-dev-user': 'admin' } });
    expect(mem.signIns).toHaveLength(2);
    expect(mem.provisionCalls).toBe(2); // cached for 5 minutes
  });
});

describe('route-level permission enforcement', () => {
  it('403 problem+json for a role without the permission; handler runs for one with it', async () => {
    await devApp();
    let ran = 0;
    app!.get('/api/v1/test-config', { config: { permission: 'config.manage' } }, () => {
      ran += 1;
      return { ok: true };
    });
    const denied = await app!.inject({
      method: 'GET',
      url: '/api/v1/test-config',
      headers: { 'x-dev-user': 'kam' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    expect(denied.json()).toMatchObject({ status: 403, permission: 'config.manage' });
    expect(ran).toBe(0);

    const allowed = await app!.inject({
      method: 'GET',
      url: '/api/v1/test-config',
      headers: { 'x-dev-user': 'admin' },
    });
    expect(allowed.statusCode).toBe(200);
    expect(ran).toBe(1);
  });

  it('qualified grants pass the route check (resource checks are the service’s job)', async () => {
    await devApp();
    app!.post('/api/v1/test-outcome', { config: { permission: 'outcome.record' } }, () => ({}));
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/test-outcome',
      headers: { 'x-dev-user': 'kam' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects unauthorised callers before the body is validated', async () => {
    await devApp();
    const { z } = await import('zod');
    app!.post(
      '/api/v1/test-validated',
      {
        config: { permission: 'config.manage' },
        schema: { body: z.object({ name: z.string() }) },
      },
      () => ({}),
    );
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/test-validated',
      headers: { 'x-dev-user': 'kam' },
      payload: { wrong: 1 },
    });
    expect(res.statusCode).toBe(403);
  });

  it('404s stay 404 without credentials', async () => {
    await devApp();
    const res = await app!.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
  });

  it('every domain permission is a valid route declaration', () => {
    for (const p of PERMISSIONS)
      expect(routeDeclarationProblem('/api/v1/x', { permission: p })).toBeNull();
  });
});

describe('AUTH_MODE=entra', () => {
  let keys: Awaited<ReturnType<typeof testKeys>>;
  beforeAll(async () => {
    keys = await testKeys();
  });

  const entraApp = async (mem = memoryDirectory()) =>
    (app = await buildApp(testConfig(entraTestEnv), {
      db: fakeDb(),
      directory: mem.directory,
      entraKeySet: keys.keySet,
    }));

  const me = async (token?: string) =>
    app!.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  it('accepts a valid bearer token and provisions the user', async () => {
    const mem = memoryDirectory();
    await entraApp(mem);
    const res = await me(await keys.sign({ roles: ['CCQ.Pricing'] }));
    expect(res.statusCode).toBe(200);
    expect(MeResponse.parse(res.json())).toMatchObject({
      user: { displayName: 'Pat Kam', upn: 'pat.kam@pretium.example' },
      roles: ['Pricing'],
      authMode: 'entra',
    });
    expect(res.json()).not.toHaveProperty('devPersona');
    expect(mem.users.size).toBe(1);
  });

  it('401 for missing, expired and wrong-audience tokens', async () => {
    await entraApp();
    expect((await me()).statusCode).toBe(401);
    expect((await me(await keys.sign({}, { expiresIn: -300 }))).statusCode).toBe(401);
    const wrongAud = await me(await keys.sign({ aud: 'api://not-us' }));
    expect(wrongAud.statusCode).toBe(401);
    expect(wrongAud.headers['www-authenticate']).toContain('error="invalid_token"');
  });

  it('403 with the SG-CCQ message for a token with no CCQ role', async () => {
    await entraApp();
    const res = await me(await keys.sign({ roles: [] }));
    expect(res.statusCode).toBe(403);
    expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    expect(res.json()).toMatchObject({ status: 403, detail: NO_ROLE_MESSAGE, code: 'no_role' });
  });

  it('ignores x-dev-user in entra mode', async () => {
    await entraApp();
    const res = await app!.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { 'x-dev-user': 'admin' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('role changes in the token apply immediately, bypassing the cache', async () => {
    const mem = memoryDirectory();
    await entraApp(mem);
    await me(await keys.sign({ roles: ['CCQ.KAM', 'CCQ.Admin'] }));
    const res = await me(await keys.sign({ roles: ['CCQ.KAM'] }));
    expect(res.json()).toMatchObject({ roles: ['KAM'] });
    expect(mem.provisionCalls).toBe(2);
  });

  it('ignores x-dev-client in entra mode: the token says which client it is', async () => {
    await entraApp();
    for (const client of ['mcp-local', 'anything']) {
      const res = await app!.inject({
        method: 'GET',
        url: '/api/v1/me',
        headers: { authorization: `Bearer ${await keys.sign()}`, 'x-dev-client': client },
      });
      expect(res.statusCode, client).toBe(200);
    }
  });

  it('401 unknown_client for a token issued to another client app, or with no azp (MCP-01)', async () => {
    await entraApp();
    // ENTRA_MCP_CLIENT_IDS is empty here (the default), so an assistant's id is refused too.
    for (const azp of [TEST_OTHER_CLIENT_ID, undefined, TEST_MCP_CLIENT_ID]) {
      const res = await me(await keys.sign({ azp }));
      expect(res.statusCode, String(azp)).toBe(401);
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
      expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
      expect(res.json()).toMatchObject({ code: 'unknown_client', detail: UNKNOWN_CLIENT_MESSAGE });
    }
  });

  it("a listed assistant's token is an agent request on every route (MCP-01)", async () => {
    app = await buildApp(
      testConfig({ ...entraTestEnv, ENTRA_MCP_CLIENT_IDS: TEST_MCP_CLIENT_ID }),
      { db: fakeDb(), directory: memoryDirectory().directory, entraKeySet: keys.keySet },
    );
    app.get(
      '/api/v1/test-who',
      { config: { permission: 'authenticated', agentAllowed: true } },
      (req) => {
        const { channel, clientApp } = requireActor(req);
        return { channel, clientApp };
      },
    );
    app.get('/api/v1/test-closed', { config: { permission: 'authenticated' } }, () => ({}));
    const token = await keys.sign({ azp: TEST_MCP_CLIENT_ID, roles: ['CCQ.Admin'] });
    const headers = { authorization: `Bearer ${token}` };
    const who = await app.inject({ method: 'GET', url: '/api/v1/test-who', headers });
    expect(who.json()).toEqual({ channel: 'agent', clientApp: TEST_MCP_CLIENT_ID });
    const closed = await app.inject({ method: 'GET', url: '/api/v1/test-closed', headers });
    expect(closed.statusCode).toBe(403);
    expect(closed.json()).toMatchObject(AGENT_NOT_ALLOWED);
    // The web app's token on the same app is still a web request.
    const web = await app.inject({
      method: 'GET',
      url: '/api/v1/test-who',
      headers: { authorization: `Bearer ${await keys.sign()}` },
    });
    expect(web.json()).toEqual({ channel: 'web', clientApp: 'web' });
  });

  it('GET /auth/config returns the MSAL settings', async () => {
    await entraApp();
    const res = await app!.inject({ method: 'GET', url: '/api/v1/auth/config' });
    expect(res.json()).toEqual({
      authMode: 'entra',
      environment: 'local',
      tenantId: entraTestEnv.ENTRA_TENANT_ID,
      spaClientId: entraTestEnv.ENTRA_SPA_CLIENT_ID,
      apiScope: `${entraTestEnv.ENTRA_API_AUDIENCE}/access_as_user`,
    });
  });

  it('health stays public', async () => {
    await entraApp();
    expect((await app!.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200);
  });
});

describe('the client app and the agent allow-list (MCP-01)', () => {
  /** A dev app with three test routes: one open to assistants, one not, one public. */
  const agentApp = async () => {
    await devApp();
    const ran: string[] = [];
    app!.get(
      '/api/v1/test-open',
      { config: { permission: 'quote.read', agentAllowed: true } },
      (req) => {
        ran.push('open');
        const { channel, clientApp } = requireActor(req);
        return { channel, clientApp };
      },
    );
    app!.post('/api/v1/test-closed', { config: { permission: 'quote.read' } }, () => {
      ran.push('closed');
      return {};
    });
    app!.get('/api/v1/test-public', { config: { public: true } }, (req) => ({
      actor: req.actor,
    }));
    return ran;
  };
  const send = (method: 'GET' | 'POST', url: string, persona: string, client?: string) =>
    app!.inject({
      method,
      url,
      headers: {
        'x-dev-user': persona,
        ...(client === undefined ? {} : { 'x-dev-client': client }),
      },
    });

  it('dev: no x-dev-client is the web app', async () => {
    await agentApp();
    expect((await send('GET', '/api/v1/test-open', 'kam')).json()).toEqual({
      channel: 'web',
      clientApp: 'web',
    });
  });

  it('dev: x-dev-client mcp-local is an assistant', async () => {
    await agentApp();
    expect((await send('GET', '/api/v1/test-open', 'kam', 'mcp-local')).json()).toEqual({
      channel: 'agent',
      clientApp: 'mcp-local',
    });
  });

  it('dev: any other x-dev-client is refused (401 unknown_client), before the persona is checked', async () => {
    const ran = await agentApp();
    for (const [persona, client] of [
      ['kam', 'web'],
      ['kam', 'MCP-LOCAL'],
      ['kam', 'claude'],
      ['admin', ''],
      ['ceo', 'other'],
    ] as const) {
      const res = await send('GET', '/api/v1/test-open', persona, client);
      expect(res.statusCode, client).toBe(401);
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
      expect(res.json()).toMatchObject({ code: 'unknown_client', detail: UNKNOWN_CLIENT_MESSAGE });
    }
    expect(ran).toEqual([]);
  });

  it('an assistant gets 403 agent_not_allowed on a route not open to assistants, whatever its roles', async () => {
    const ran = await agentApp();
    for (const persona of ['kam', 'admin', 'multi-role']) {
      const res = await send('POST', '/api/v1/test-closed', persona, 'mcp-local');
      expect(res.statusCode, persona).toBe(403);
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
      expect(res.json()).toMatchObject({ status: 403, ...AGENT_NOT_ALLOWED });
    }
    expect(ran).toEqual([]);
    // The same person through the web app is let in.
    expect((await send('POST', '/api/v1/test-closed', 'kam')).statusCode).toBe(200);
    expect(ran).toEqual(['closed']);
  });

  it('the allow-list only narrows: an open route still checks the permission', async () => {
    await devApp();
    app!.get(
      '/api/v1/test-open-config',
      { config: { permission: 'config.manage', agentAllowed: true } },
      () => ({}),
    );
    const kam = await send('GET', '/api/v1/test-open-config', 'kam', 'mcp-local');
    expect(kam.statusCode).toBe(403);
    expect(kam.json()).toMatchObject({ permission: 'config.manage' });
    const admin = await send('GET', '/api/v1/test-open-config', 'admin', 'mcp-local');
    expect(admin.statusCode).toBe(200);
  });

  it('a public route answers an assistant as it answers anyone (no identity read)', async () => {
    await agentApp();
    for (const client of [undefined, 'mcp-local', 'unknown']) {
      const res = await send('GET', '/api/v1/test-public', 'kam', client);
      expect(res.statusCode, String(client)).toBe(200);
      expect(res.json()).toEqual({ actor: null });
    }
    const config = await send('GET', '/api/v1/auth/config', 'kam', 'mcp-local');
    expect(config.statusCode).toBe(200);
    expect(config.json()).toMatchObject({ authMode: 'dev', environment: 'local', sfMode: 'fake' });
  });

  it('GET /auth/config reports SF_MODE=live in dev too', async () => {
    app = await buildApp(
      { ...testConfig(), SF_MODE: 'live' },
      {
        db: fakeDb(),
        directory: memoryDirectory().directory,
        salesforce: createSalesforceReader({ mode: 'fake' }),
      },
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/config' });
    expect(res.json()).toMatchObject({ authMode: 'dev', sfMode: 'live' });
  });
});
