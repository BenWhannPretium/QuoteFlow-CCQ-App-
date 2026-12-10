import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { entraIssuer } from '../auth/entra';
import {
  entraTestEnv,
  TEST_AUDIENCE,
  TEST_MCP_CLIENT_ID,
  TEST_OTHER_CLIENT_ID,
  TEST_TENANT,
  testKeys,
} from '../auth/test-jwt';
import { loadConfig, mcpHostedSettings } from '../config';
import { fakeDb, memoryDirectory, testConfig } from '../test-utils';
import { MCP_BODY_LIMIT, MCP_ROUTES } from './plugin';

/**
 * MCP-07, without a database: the hosted route's settings, its RFC 9728 metadata, the 401 challenge Claude's
 * connector needs for every refused request, the web-token and no-role refusals, the routing (405s, no SPA
 * shell on `/.well-known/*` and `/mcp/`), and that AUTH_MODE=dev has no `/mcp`. The tool calls themselves,
 * the carry-over and the audit are `test/mcp07-hosted-route.int.test.ts`.
 */
type App = Awaited<ReturnType<typeof buildApp>>;
let keys: Awaited<ReturnType<typeof testKeys>>;
const apps: App[] = [];

const MCP_URL = 'https://quoteflow.example/mcp';
const BASE = { APP_BASE_URL: 'https://quoteflow.example', RATE_LIMIT_MAX: '100000' };

async function entraApp(overrides: Record<string, string> = {}): Promise<App> {
  const app = await buildApp(
    testConfig({
      ...BASE,
      ...entraTestEnv,
      ENTRA_MCP_CLIENT_IDS: TEST_MCP_CLIENT_ID,
      ...overrides,
    }),
    { db: fakeDb(), entraKeySet: keys.keySet, directory: memoryDirectory().directory },
  );
  apps.push(app);
  await app.ready();
  return app;
}

/** An initialize request, as a client sends it. */
const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 't', version: '1' },
  },
};

const post = (app: App, authorization?: string) =>
  app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(authorization ? { authorization } : {}),
    },
    payload: INITIALIZE,
  });

const agentToken = (claims: Record<string, unknown> = {}, opts?: { expiresIn?: number }) =>
  keys.sign({ azp: TEST_MCP_CLIENT_ID, ...claims }, opts);

let listed: App;
let empty: App;

beforeAll(async () => {
  keys = await testKeys();
  listed = await entraApp();
  empty = await entraApp({ ENTRA_MCP_CLIENT_IDS: '' });
});
afterAll(async () => {
  for (const app of apps) await app.close();
});

describe('settings (config.ts)', () => {
  const entra = { ...BASE, ...entraTestEnv, DATABASE_URL: 'postgres://ccq@localhost/ccq' };

  it('defaults MCP_RESOURCE_URL to <APP_BASE_URL>/mcp and the scope to <audience>/access_as_user', () => {
    const settings = mcpHostedSettings(loadConfig(entra));
    expect(settings).toEqual({
      resourceUrl: MCP_URL,
      metadataUrl: 'https://quoteflow.example/.well-known/oauth-protected-resource/mcp',
      scopes: [`${TEST_AUDIENCE}/access_as_user`],
      rateLimitMax: 60,
    });
  });

  it('takes a custom domain and another scope prefix without a code change', () => {
    const settings = mcpHostedSettings(
      loadConfig({
        ...entra,
        MCP_RESOURCE_URL: 'https://ccq.pretium.example/mcp',
        MCP_OAUTH_SCOPES: 'https://ccq.pretium.example/mcp/access_as_user, api://x/access_as_user',
        MCP_RATE_LIMIT_MAX: '5',
      }),
    );
    expect(settings.resourceUrl).toBe('https://ccq.pretium.example/mcp');
    expect(settings.metadataUrl).toBe(
      'https://ccq.pretium.example/.well-known/oauth-protected-resource/mcp',
    );
    expect(settings.scopes).toEqual([
      'https://ccq.pretium.example/mcp/access_as_user',
      'api://x/access_as_user',
    ]);
    expect(settings.rateLimitMax).toBe(5);
  });

  it.each([
    ['a path other than /mcp', { MCP_RESOURCE_URL: 'https://quoteflow.example/api/mcp' }],
    ['a trailing slash', { MCP_RESOURCE_URL: 'https://quoteflow.example/mcp/' }],
    ['a query', { MCP_RESOURCE_URL: 'https://quoteflow.example/mcp?x=1' }],
    ['not a URL', { MCP_RESOURCE_URL: 'quoteflow/mcp' }],
    [
      'http in production',
      {
        MCP_RESOURCE_URL: 'http://quoteflow.example/mcp',
        NODE_ENV: 'production',
        FILESTORE_MODE: 'sharepoint',
        SP_SITE_ID: 's',
        SP_DRIVE_ID: 'd',
        MAIL_MODE: 'graph',
      },
    ],
    ['a scope for another permission', { MCP_OAUTH_SCOPES: 'api://quoteflow-test/Admin.All' }],
    ['a bare scope', { MCP_OAUTH_SCOPES: '/access_as_user' }],
    ['a scope list with one bad entry', { MCP_OAUTH_SCOPES: `${TEST_AUDIENCE}/access_as_user,x` }],
    ['a scope with a quote', { MCP_OAUTH_SCOPES: 'api://x"y/access_as_user' }],
    ['a scope with a space', { MCP_OAUTH_SCOPES: 'api://x y/access_as_user' }],
    ['an upper-case host (not canonical)', { MCP_RESOURCE_URL: 'https://QuoteFlow.example/mcp' }],
    ['the default port written out', { MCP_RESOURCE_URL: 'https://quoteflow.example:443/mcp' }],
    ['an upper-case scheme', { MCP_RESOURCE_URL: 'HTTPS://quoteflow.example/mcp' }],
  ])('fails boot on %s', (_label, bad) => {
    expect(() => loadConfig({ ...entra, ...bad })).toThrow(/MCP_RESOURCE_URL|MCP_OAUTH_SCOPES/);
  });

  it('allows http for a loopback host in production (the production-mode smoke test)', () => {
    expect(() =>
      loadConfig({
        ...entra,
        APP_BASE_URL: 'http://localhost:4173',
        NODE_ENV: 'production',
        FILESTORE_MODE: 'sharepoint',
        SP_SITE_ID: 's',
        SP_DRIVE_ID: 'd',
        MAIL_MODE: 'graph',
      }),
    ).not.toThrow();
  });

  it('checks nothing under AUTH_MODE=dev, where the route does not exist', () => {
    expect(() =>
      testConfig({ MCP_RESOURCE_URL: 'https://x.example/other', MCP_OAUTH_SCOPES: 'x' }),
    ).not.toThrow();
  });
});

describe('the protected-resource metadata (RFC 9728)', () => {
  it('serves the same body at both paths, exactly as Claude asks', async () => {
    const a = await listed.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' });
    const b = await listed.inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mcp',
    });
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(a.headers['content-type']).toMatch(/^application\/json/);
    expect(a.headers['cache-control']).toBe('public, max-age=300');
    expect(a.json()).toEqual(b.json());
    expect(a.json()).toEqual({
      resource: MCP_URL,
      authorization_servers: [entraIssuer(TEST_TENANT)],
      scopes_supported: [`${TEST_AUDIENCE}/access_as_user`],
      bearer_methods_supported: ['header'],
    });
    expect(entraIssuer(TEST_TENANT)).toBe(`https://login.microsoftonline.com/${TEST_TENANT}/v2.0`);
  });

  it('takes resource and scopes from the settings, exactly', async () => {
    const app = await entraApp({
      MCP_RESOURCE_URL: 'https://ccq.pretium.example/mcp',
      MCP_OAUTH_SCOPES: 'https://ccq.pretium.example/mcp/access_as_user',
    });
    const body = (
      await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp' })
    ).json<{ resource: string; scopes_supported: string[] }>();
    expect(body.resource).toBe('https://ccq.pretium.example/mcp');
    expect(body.scopes_supported).toEqual(['https://ccq.pretium.example/mcp/access_as_user']);
  });
});

describe('POST /mcp refuses every request without a usable token with the challenge', () => {
  // No `scope=`: without one Claude asks for `scopes_supported` plus `offline_access` (a refresh token).
  const challenge = `resource_metadata="https://quoteflow.example/.well-known/oauth-protected-resource/mcp"`;

  it('no token: 401, the challenge without an error code, problem+json', async () => {
    const res = await post(listed);
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(`Bearer ${challenge}`);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json<{ code: string }>().code).toBe('missing_token');
  });

  it('with no body or content type (a bare curl -X POST): still 401 with the challenge', async () => {
    const res = await listed.inject({ method: 'POST', url: '/mcp' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toContain('resource_metadata=');
  });

  const refused: [string, () => Promise<string>, string][] = [
    ['a malformed token', () => Promise.resolve('Bearer not.a.jwt'), 'invalid_token'],
    ['an expired token', () => agentToken({}, { expiresIn: -3600 }), 'invalid_token'],
    ['a wrong audience', () => agentToken({ aud: 'api://someone-else' }), 'invalid_token'],
    [
      // Open point 2: today's audiences are pinned; accepting the MCP URL as `aud` is a deliberate change.
      'the MCP URL as audience',
      () => agentToken({ aud: MCP_URL }),
      'invalid_token',
    ],
    ['no access_as_user scope', () => agentToken({ scp: 'User.Read' }), 'invalid_token'],
    ['an unlisted client', () => agentToken({ azp: TEST_OTHER_CLIENT_ID }), 'unknown_client'],
    ['a token signed by another key', async () => signedByAnotherKey(), 'invalid_token'],
  ];
  it.each(refused)(
    '%s: 401 with error="invalid_token" and the challenge',
    async (_l, token, code) => {
      const t = await token();
      const res = await post(listed, t.startsWith('Bearer ') ? t : `Bearer ${t}`);
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe(`Bearer error="invalid_token", ${challenge}`);
      expect(res.json<{ code: string }>().code).toBe(code);
    },
  );

  it('with ENTRA_MCP_CLIENT_IDS empty, a would-be assistant token is refused (401 unknown_client)', async () => {
    const res = await post(empty, `Bearer ${await agentToken()}`);
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toContain('resource_metadata=');
    expect(res.json<{ code: string }>().code).toBe('unknown_client');
  });

  it("a web app token (the SPA's azp): 403 mcp_assistants_only", async () => {
    const res = await post(listed, `Bearer ${await keys.sign()}`);
    expect(res.statusCode).toBe(403);
    expect(res.json<{ code: string }>().code).toBe('mcp_assistants_only');
    expect(res.headers['www-authenticate']).toBeUndefined();
  });

  it('an assistant token for a user with no CCQ role: the existing 403', async () => {
    const res = await post(listed, `Bearer ${await agentToken({ roles: ['Other.Role'] })}`);
    expect(res.statusCode).toBe(403);
    expect(res.json<{ code: string }>().code).toBe('no_role');
  });

  it('is never a 200 without a token, whatever the body', async () => {
    for (const payload of [INITIALIZE, [INITIALIZE], { jsonrpc: '2.0', method: 'x' }, 'x']) {
      const res = await listed.inject({
        method: 'POST',
        url: '/mcp',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify(payload),
      });
      expect(res.statusCode).toBe(401);
    }
  });

  it('counts refused tokens per address in its own bucket (429 past RATE_LIMIT_MAX)', async () => {
    const app = await entraApp({ RATE_LIMIT_MAX: '2' });
    const bad = await signedByAnotherKey();
    const from = (n: number) =>
      app.inject({
        method: 'POST',
        url: '/mcp',
        remoteAddress: `198.51.100.${n}`,
        headers: { authorization: `Bearer ${bad}` },
      });
    expect((await from(1)).statusCode).toBe(401);
    expect((await from(1)).statusCode).toBe(401);
    const third = await from(1);
    expect(third.statusCode).toBe(429);
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    // Another address has its own budget.
    expect((await from(2)).statusCode).toBe(401);
    // The web app's sign-ins from the same address keep theirs: /mcp's refusals used none of it.
    const api = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      remoteAddress: '198.51.100.1',
      headers: { authorization: `Bearer ${bad}` },
    });
    expect(api.statusCode).toBe(401);
  });

  it("a request with no token (the connector's discovery probe) is not counted: always the 401 challenge", async () => {
    const app = await entraApp({ RATE_LIMIT_MAX: '2' });
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: 'POST', url: '/mcp', remoteAddress: '198.51.100.9' });
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toContain('resource_metadata=');
    }
  });
});

async function signedByAnotherKey(): Promise<string> {
  const other = await testKeys();
  return other.sign({ azp: TEST_MCP_CLIENT_ID });
}

describe('the body', () => {
  it('a batch whose requests share an id: 400 mcp_duplicate_id, before the rate limit or any tool', async () => {
    const res = await listed.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${await agentToken()}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      payload: [
        { jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 7, method: 'prompts/list', params: {} },
      ],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ code: string }>().code).toBe('mcp_duplicate_id');
  });

  it('ids 7 and "7" are different ids', async () => {
    const res = await listed.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${await agentToken()}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-06-18',
      },
      payload: [
        { jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: '7', method: 'prompts/list', params: {} },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
  });

  it(`a body over ${MCP_BODY_LIMIT} bytes: 413, and an unsigned one is still the 401`, async () => {
    const big = JSON.stringify({ ...INITIALIZE, params: { pad: 'x'.repeat(MCP_BODY_LIMIT) } });
    const headers = {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    };
    const signed = await listed.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...headers, authorization: `Bearer ${await agentToken()}` },
      payload: big,
    });
    expect(signed.statusCode).toBe(413);
    const unsigned = await listed.inject({ method: 'POST', url: '/mcp', headers, payload: big });
    expect(unsigned.statusCode).toBe(401);
  });
});

describe('routing', () => {
  it('GET and DELETE /mcp: 405 with Allow: POST (stateless)', async () => {
    for (const method of ['GET', 'DELETE'] as const) {
      const res = await listed.inject({ method, url: '/mcp' });
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe('POST');
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    }
  });

  it('registers exactly the routes the inventory lists', () => {
    expect(listed.mcpRoutes.map((r) => `${r.method} ${r.url}`).sort()).toEqual(
      MCP_ROUTES.map((r) => `${r.method} ${r.url}`).sort(),
    );
  });

  it('AUTH_MODE=dev has no /mcp and no metadata', async () => {
    const dev = await buildApp(testConfig(BASE), { db: fakeDb() });
    apps.push(dev);
    expect((await dev.inject({ method: 'POST', url: '/mcp' })).statusCode).toBe(404);
    expect(
      (await dev.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' }))
        .statusCode,
    ).toBe(404);
    expect(dev.hasDecorator('mcpRoutes')).toBe(false);
  });

  describe('in production, no SPA shell around /mcp and /.well-known', () => {
    let prod: App;
    beforeAll(async () => {
      const dist = mkdtempSync(join(tmpdir(), 'ccq-web-mcp07-'));
      writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="root">spa</div>');
      mkdirSync(join(dist, 'assets'));
      prod = await entraApp({
        NODE_ENV: 'production',
        WEB_DIST_DIR: dist,
        FILESTORE_MODE: 'sharepoint',
        SP_SITE_ID: 'site',
        SP_DRIVE_ID: 'drive',
        MAIL_MODE: 'graph',
      });
    });

    it('GET /mcp asking for HTML is the 405, not the page', async () => {
      const res = await prod.inject({
        method: 'GET',
        url: '/mcp',
        headers: { accept: 'text/html' },
      });
      expect(res.statusCode).toBe(405);
      expect(res.body).not.toContain('<div id="root">');
    });

    it.each([
      '/.well-known/oauth-authorization-server',
      '/.well-known/openid-configuration',
      '/.well-known/oauth-authorization-server/mcp',
      '/.well-known/anything',
      '/.well-known',
      '/%2Ewell-known/openid-configuration',
      '/mcp/',
      '/mcp/anything',
    ])('GET %s: 404 problem+json, not index.html', async (url) => {
      const res = await prod.inject({ method: 'GET', url, headers: { accept: 'text/html' } });
      expect(res.statusCode).toBe(404);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body).not.toContain('<div id="root">');
    });

    it('the metadata is still served, and an ordinary page path still gets the SPA', async () => {
      expect(
        (await prod.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp' }))
          .statusCode,
      ).toBe(200);
      for (const url of ['/', '/quotes/CCQ-2026-00001', '/mcpx', '/intake/new?draft=x']) {
        const res = await prod.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(200);
        expect(res.body, url).toContain('<div id="root">');
      }
    });
  });
});
