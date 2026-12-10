import { spawn } from 'node:child_process';
import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ENTRA_ORIGIN,
  EXIT_FAIL,
  EXIT_PASS,
  EXIT_REFUSED_INPUT,
  TEST_ORIGIN,
  parseInputs,
  run,
  s256,
  type Io,
} from './mcp-signin-check';

/**
 * MCP-08: `scripts/mcp-signin-check.ts` against a local fake on 127.0.0.1:3394 that plays Entra's
 * authorize and token endpoints and the QuoteFlow API, with tokens signed by a throwaway key. The test
 * plays the browser. Nothing here reaches the internet: every request the script makes is recorded and
 * must go to the fake.
 */

const SCRIPT = fileURLToPath(new URL('./mcp-signin-check.ts', import.meta.url));
const FAKE_PORT = 3394;
const FAKE = `http://127.0.0.1:${String(FAKE_PORT)}`;
const TENANT = '11111111-2222-4333-8444-555555555555';
const CLIENT = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const API_CLIENT = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
const SCOPE = `api://${API_CLIENT}/access_as_user`;
const ENV = {
  QUOTEFLOW_TEST_URL: FAKE,
  QUOTEFLOW_SIGNIN_CHECK_ENTRA_URL: FAKE,
  ENTRA_TENANT_ID: TENANT,
  QUOTEFLOW_MCP_LOCAL_CLIENT_ID: CLIENT,
  QUOTEFLOW_API_SCOPE: SCOPE,
};

/** Values the fake puts in its answers that must never be printed: a person and a customer. */
const PERSON = 'Pat Example';
const PERSON_UPN = 'pat.example@example.test';
const OID = '0d0d0d0d-1e1e-4f2f-8a3a-4b4b4b4b4b4b';
const CUSTOMER = 'Northwind Bottling Co';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function signJwt(claims: Record<string, unknown>): string {
  const head = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'throwaway' })}.${b64(claims)}`;
  return `${head}.${createSign('RSA-SHA256').update(head).sign(privateKey).toString('base64url')}`;
}

interface Answer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** The fake: Entra (authorize, token) and the API on one port. Reset before each test. */
const fake = {
  requests: [] as { method: string; path: string; authorization: string | undefined }[],
  authorize: [] as URLSearchParams[],
  tokenForms: [] as URLSearchParams[],
  codes: new Map<string, { challenge: string; redirectUri: string; used: boolean }>(),
  issued: { codes: [] as string[], tokens: [] as string[] },
  /** `${method} ${path}` → the answer, instead of the default. */
  answers: new Map<string, Answer>(),
  /** Hand the browser back a different state (a forged or mixed-up response). */
  tamperState: false,
  /** Entra answers the redirect with an error instead of a code. */
  redirectError: undefined as URLSearchParams | undefined,
  tokenClaims: {} as Record<string, unknown>,
  reset() {
    this.requests = [];
    this.authorize = [];
    this.tokenForms = [];
    this.codes.clear();
    this.issued = { codes: [], tokens: [] };
    this.answers.clear();
    this.tamperState = false;
    this.redirectError = undefined;
    this.tokenClaims = {};
  },
};

const problem = (status: number, code: string): Answer => ({
  status,
  headers: { 'content-type': 'application/problem+json' },
  // A problem's detail may quote a customer or a person: the script must not print it.
  body: {
    type: 'about:blank',
    title: 'Forbidden',
    status,
    code,
    detail: `Not for ${CUSTOMER} (${PERSON})`,
  },
});

const ME_AGENT = {
  user: { id: randomUUID(), displayName: PERSON, upn: PERSON_UPN, email: PERSON_UPN },
  roles: ['KAM'],
  permissions: ['quote.create', 'quote.read', 'quote.read.commercialFields'],
  client: { channel: 'agent', clientApp: CLIENT },
  scope: { type: 'owner', values: [CUSTOMER] },
  featureFlags: {},
  authMode: 'entra',
};

const DEFAULT_ANSWERS: Record<string, Answer> = {
  'GET /api/v1/me': { status: 200, body: ME_AGENT },
  'GET /api/v1/quotes/drafts': problem(403, 'agent_not_allowed'),
  'POST /api/v1/quotes/CCQ-0000-00000/gates/G1/decisions': problem(403, 'agent_not_allowed'),
};
const SUBMIT = /^\/api\/v1\/quotes\/drafts\/[0-9a-f-]{36}\/submit$/;

function send(res: ServerResponse, a: Answer) {
  res.writeHead(a.status, { 'content-type': 'application/json', ...a.headers });
  res.end(a.body === undefined ? '' : JSON.stringify(a.body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', FAKE);
  const method = req.method ?? 'GET';
  fake.requests.push({ method, path: url.pathname, authorization: req.headers.authorization });

  if (method === 'GET' && url.pathname === `/${TENANT}/oauth2/v2.0/authorize`) {
    const p = url.searchParams;
    fake.authorize.push(p);
    const redirectUri = p.get('redirect_uri') ?? '';
    const back = new URLSearchParams();
    if (fake.redirectError) {
      for (const [k, v] of fake.redirectError) back.set(k, v);
    } else {
      const code = `code-${randomBytes(24).toString('base64url')}`;
      fake.codes.set(code, { challenge: p.get('code_challenge') ?? '', redirectUri, used: false });
      fake.issued.codes.push(code);
      back.set('code', code);
    }
    back.set('state', fake.tamperState ? 'not-the-state-sent' : (p.get('state') ?? ''));
    // Entra adds a trailing slash to a redirect URI with no path.
    res.writeHead(302, { location: `${redirectUri}/?${back.toString()}` }).end();
    return;
  }

  if (method === 'POST' && url.pathname === `/${TENANT}/oauth2/v2.0/token`) {
    const form = new URLSearchParams(await readBody(req));
    fake.tokenForms.push(form);
    const issued = fake.codes.get(form.get('code') ?? '');
    const ok =
      issued !== undefined &&
      !issued.used &&
      form.get('grant_type') === 'authorization_code' &&
      form.get('client_id') === CLIENT &&
      form.get('redirect_uri') === issued.redirectUri &&
      s256(form.get('code_verifier') ?? '') === issued.challenge &&
      !form.has('client_secret');
    if (!ok) {
      send(res, {
        status: 400,
        body: {
          error: 'invalid_grant',
          error_codes: [50148],
          error_description: `AADSTS50148: refused for ${PERSON_UPN}`,
        },
      });
      return;
    }
    issued.used = true;
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt({
      iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      aud: API_CLIENT,
      azp: CLIENT,
      scp: 'access_as_user',
      roles: ['CCQ.KAM'],
      exp: now + 3600,
      oid: OID,
      name: PERSON,
      preferred_username: PERSON_UPN,
      ...fake.tokenClaims,
    });
    fake.issued.tokens.push(token);
    send(res, {
      status: 200,
      body: { token_type: 'Bearer', expires_in: 3600, access_token: token },
    });
    return;
  }

  const key = `${method} ${url.pathname}`;
  const answer =
    fake.answers.get(key) ??
    fake.answers.get(SUBMIT.test(url.pathname) && method === 'POST' ? 'POST submit' : '') ??
    DEFAULT_ANSWERS[key] ??
    (method === 'POST' && SUBMIT.test(url.pathname)
      ? problem(403, 'agent_not_allowed')
      : undefined);
  send(res, answer ?? { status: 404, body: { code: 'not_found' } });
}

let server: Server;
beforeAll(async () => {
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(FAKE_PORT, '127.0.0.1', () => resolve());
  });
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
beforeEach(() => fake.reset());

/**
 * The browser: opens the authorize URL at the fake, follows its one redirect to the script's loopback
 * server (as 127.0.0.1, what `localhost` resolves to), and returns that page's status.
 */
async function browse(authorizeUrl: string): Promise<number> {
  const first = await fetch(authorizeUrl, { redirect: 'manual' });
  const location = first.headers.get('location');
  if (!location) throw new Error('the fake gave no redirect');
  const back = new URL(location);
  back.hostname = '127.0.0.1';
  return (await fetch(back)).status;
}

const AUTHORIZE_PREFIX = `${FAKE}/${TENANT}/oauth2/v2.0/authorize?`;

/** Runs the script in this process, as the browser too. Every fetch the script makes is recorded. */
async function runInProcess(env: Record<string, string | undefined> = ENV) {
  const out: string[] = [];
  const err: string[] = [];
  const fetched: string[] = [];
  let browser: Promise<number> | undefined;
  const io: Io = {
    out: (line) => {
      out.push(line);
      if (line.startsWith(AUTHORIZE_PREFIX)) browser = browse(line);
    },
    err: (line) => err.push(line),
    fetch: (input, init) => {
      fetched.push(String(input instanceof Request ? input.url : input));
      return fetch(input, init);
    },
    signInTimeoutMs: 10_000,
  };
  const code = await run(env, io);
  const browserStatus = browser ? await browser : undefined;
  const text = [...out, ...err].join('\n');
  return { code, out, err, text, fetched, browserStatus };
}

const apiRequests = () =>
  fake.requests.filter((r) => r.path.startsWith('/api/')).map((r) => `${r.method} ${r.path}`);

/** Every secret the fake handed out: the code, the token (and its parts), the verifier. */
function secrets(): string[] {
  const tokenParts = fake.issued.tokens.flatMap((t) => [t, ...t.split('.').slice(1)]);
  const verifiers = fake.tokenForms.map((f) => f.get('code_verifier') ?? '').filter(Boolean);
  return [...fake.issued.codes, ...tokenParts, ...verifiers];
}

function expectNothingPrivate(text: string) {
  for (const s of secrets()) expect(text).not.toContain(s);
  // Whole values only: the printed authorize URL carries random base64url (state, code_challenge),
  // which can contain a short word such as "Pat" by chance. These hold a space, `@` or dashes.
  for (const v of [PERSON, PERSON_UPN, OID, CUSTOMER]) expect(text).not.toContain(v);
}

describe('mcp-signin-check: a full run against the fake', () => {
  let writes: string[];
  beforeEach(() => {
    writes = [];
    const capture = (chunk: unknown) => {
      writes.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);
  });
  afterEach(() => vi.restoreAllMocks());

  it('signs in with auth code + PKCE S256 as a public client and passes every check (exit 0)', async () => {
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_PASS);
    expect(r.browserStatus).toBe(200);

    // PKCE: the challenge sent to authorize is the S256 of the verifier sent to the token endpoint.
    const [auth] = fake.authorize;
    const [form] = fake.tokenForms;
    expect(fake.authorize).toHaveLength(1);
    expect(fake.tokenForms).toHaveLength(1);
    expect(auth?.get('code_challenge_method')).toBe('S256');
    expect(auth?.get('code_challenge')).toBe(s256(form?.get('code_verifier') ?? 'none'));
    expect(form?.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(auth?.get('response_type')).toBe('code');
    expect(auth?.get('client_id')).toBe(CLIENT);
    expect(auth?.get('scope')).toBe(`${SCOPE} openid profile`);
    expect(auth?.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+$/);
    expect(auth?.get('state')).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    // The token request: the verifier, the same redirect URI, and no secret.
    expect(form?.get('grant_type')).toBe('authorization_code');
    expect(form?.get('redirect_uri')).toBe(auth?.get('redirect_uri'));
    expect(form?.get('client_id')).toBe(CLIENT);
    expect([...(form?.keys() ?? [])].sort()).toEqual(
      ['client_id', 'code', 'code_verifier', 'grant_type', 'redirect_uri', 'scope'].sort(),
    );

    // Exactly the four API requests, each with the token, and nothing else.
    expect(apiRequests()).toEqual([
      'GET /api/v1/me',
      expect.stringMatching(/^POST \/api\/v1\/quotes\/drafts\/[0-9a-f-]{36}\/submit$/),
      'POST /api/v1/quotes/CCQ-0000-00000/gates/G1/decisions',
      'GET /api/v1/quotes/drafts',
    ]);
    const token = fake.issued.tokens[0];
    for (const req of fake.requests.filter((q) => q.path.startsWith('/api/'))) {
      expect(req.authorization).toBe(`Bearer ${String(token)}`);
    }
    // No request ever left 127.0.0.1:3394.
    expect(r.fetched.length).toBe(5);
    for (const u of r.fetched) expect(new URL(u).origin).toBe(FAKE);

    expect(r.text).toContain('PASS token request: 200');
    expect(r.text).toContain(`  azp: ${CLIENT}`);
    expect(r.text).toContain('  scp: access_as_user');
    expect(r.text).toContain('  roles: CCQ.KAM');
    expect(r.text).toMatch(/PASS GET \/api\/v1\/me: 200, client\.channel agent/);
    expect(r.text).toContain(
      'PASS POST /api/v1/quotes/CCQ-0000-00000/gates/G1/decisions: 403 agent_not_allowed',
    );
    expect(r.text).toContain('PASS GET /api/v1/quotes/drafts: 403 agent_not_allowed');
    expect(r.text).toContain(`where client_app = '${CLIENT}' and at >= '`);
    expect(r.text).toContain('RESULT: PASS');
    expect(r.err).toEqual([]);
  });

  it('never prints the token, the code or the verifier, nor a name, a UPN, an oid or a customer', async () => {
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_PASS);
    expect(secrets().length).toBeGreaterThanOrEqual(4);
    expectNothingPrivate(r.text);
    // Nor anything written straight to stdout or stderr behind the io.
    expectNothingPrivate(writes.join(''));
    // Only the six claims are shown.
    const shown = r.out.filter((l) => /^ {2}[a-z_]+: /.test(l)).map((l) => l.trim().split(':')[0]);
    expect(shown.filter((k) => !['client_app', 'from', 'to'].includes(String(k)))).toEqual([
      'iss',
      'aud',
      'azp',
      'scp',
      'roles',
      'exp',
    ]);
  });

  it('a wrong state is refused and nothing is redeemed (exit 1)', async () => {
    fake.tamperState = true;
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_FAIL);
    expect(r.browserStatus).toBe(200);
    expect(fake.tokenForms).toHaveLength(0);
    expect(apiRequests()).toEqual([]);
    expect(r.text).toContain('FAIL sign-in: the state did not match; the code was not redeemed');
    expectNothingPrivate(r.text);
  });

  it("an Entra error on the redirect prints its AADSTS code only, never Entra's text (exit 1)", async () => {
    fake.redirectError = new URLSearchParams({
      error: 'access_denied',
      error_description: `AADSTS50105: The signed in user '${PERSON_UPN}' is not assigned to a role`,
    });
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_FAIL);
    expect(r.browserStatus).toBe(400);
    expect(r.text).toContain('FAIL sign-in: Entra answered access_denied (AADSTS50105)');
    expect(fake.tokenForms).toHaveLength(0);
    expectNothingPrivate(r.text);
  });

  it('a refused token request prints the status and codes only (exit 1)', async () => {
    // The fake refuses a token request whose redirect URI differs; make it differ for this one.
    const original = fake.codes.set.bind(fake.codes);
    vi.spyOn(fake.codes, 'set').mockImplementation((k, v) =>
      original(k, { ...v, redirectUri: 'x' }),
    );
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_FAIL);
    expect(r.text).toContain('FAIL token request: 400 invalid_grant (AADSTS50148)');
    expect(apiRequests()).toEqual([]);
    expectNothingPrivate(r.text);
  });

  it('follows no redirect: a 302 from the API fails the check and the other port receives nothing', async () => {
    const seen: string[] = [];
    const recorder = createServer((req, res) => {
      seen.push(`${String(req.method)} ${String(req.url)} ${String(req.headers.authorization)}`);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(ME_AGENT));
    });
    await new Promise<void>((resolve) => recorder.listen(0, '127.0.0.1', () => resolve()));
    try {
      const port = (recorder.address() as { port: number }).port;
      fake.answers.set('GET /api/v1/me', {
        status: 302,
        headers: { location: `http://127.0.0.1:${String(port)}/api/v1/me` },
      });
      const r = await runInProcess();
      expect(r.code).toBe(EXIT_FAIL);
      expect(r.text).toContain('FAIL GET /api/v1/me: no answer, or a redirect (not followed)');
      expect(seen).toEqual([]);
      expectNothingPrivate(r.text);
    } finally {
      recorder.closeAllConnections();
      await new Promise((resolve) => recorder.close(resolve));
    }
  });
});

describe('mcp-signin-check: each check fails when the API is wrong', () => {
  const meWith = (patch: Record<string, unknown>) => ({
    status: 200,
    body: { ...ME_AGENT, ...patch },
  });
  const cases: [string, Answer, RegExp][] = [
    [
      'a /me without client',
      meWith({ client: undefined }),
      /FAIL GET \/api\/v1\/me: 200, no client/,
    ],
    [
      'a /me with the web channel',
      meWith({ client: { channel: 'web', clientApp: 'web' } }),
      /client\.channel is web; client\.clientApp is not QuoteFlow-MCP-Local's client id/,
    ],
    [
      'a /me for another client',
      meWith({ client: { channel: 'agent', clientApp: randomUUID() } }),
      /FAIL GET \/api\/v1\/me: 200, client\.clientApp is not/,
    ],
    [
      'a /me that lists a gate-decision permission',
      meWith({ permissions: ['quote.read', 'gate.G1.decide', 'outcome.record', 'config.manage'] }),
      /lists permissions an assistant cannot use: gate\.G1\.decide, outcome\.record, config\.manage/,
    ],
    [
      'a /me that lists lead review and an override',
      meWith({ permissions: ['quote.read', 'engReview.edit', 'override.request'] }),
      /lists permissions an assistant cannot use: engReview\.edit, override\.request/,
    ],
    [
      'a /me that lists an export or the offer letter (an allow-list, not a deny-list)',
      meWith({ permissions: ['quote.read', 'roi.read', 'export.csv', 'offer.generate'] }),
      /lists permissions an assistant cannot use: export\.csv, offer\.generate$/m,
    ],
    [
      'a /me whose permissions list holds something that is not a name',
      meWith({ permissions: ['quote.read', { name: CUSTOMER }] }),
      /lists permissions an assistant cannot use: \(none\)$/m,
    ],
    [
      'a /me that answers 401',
      problem(401, 'unknown_client'),
      /FAIL GET \/api\/v1\/me: 401 unknown_client/,
    ],
  ];
  it.each(cases)('%s', async (_name, answer, line) => {
    fake.answers.set('GET /api/v1/me', answer);
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_FAIL);
    expect(r.text).toMatch(line);
    expect(r.text).toContain('RESULT: FAIL');
    expectNothingPrivate(r.text);
  });

  const refused: [string, string, Answer, string][] = [
    [
      'a submit that answers 200',
      'POST submit',
      { status: 200, body: { quoteNumber: CUSTOMER } },
      '200 (none)',
    ],
    ['a submit that answers 404', 'POST submit', problem(404, 'not_found'), '404 not_found'],
    [
      'a gate decision refused for another reason',
      'POST /api/v1/quotes/CCQ-0000-00000/gates/G1/decisions',
      problem(403, 'forbidden'),
      '403 forbidden',
    ],
    [
      'a draft list that answers 200',
      'GET /api/v1/quotes/drafts',
      { status: 200, body: [] },
      '200 (none)',
    ],
  ];
  it.each(refused)('%s', async (_name, key, answer, shown) => {
    fake.answers.set(key, answer);
    const r = await runInProcess();
    expect(r.code).toBe(EXIT_FAIL);
    expect(r.text).toContain(`${shown} (expected 403 agent_not_allowed)`);
    expect(r.text).toMatch(/PASS GET \/api\/v1\/me/);
    expectNothingPrivate(r.text);
  });
});

describe('mcp-signin-check: the URL guard', () => {
  const refusedTestUrls = [
    'https://quoteflow-prod.azurewebsites.net',
    'https://quoteflow-test.azurewebsites.net.evil.example',
    'https://quoteflow-test.azurewebsites.net@evil.example',
    'https://user:pass@quoteflow-test.azurewebsites.net',
    'https://user@quoteflow-test.azurewebsites.net',
    'https://quoteflow-test.azurewebsites.net/api/v1',
    'https://quoteflow-test.azurewebsites.net/?next=x',
    'https://quoteflow-test.azurewebsites.net/#x',
    'http://quoteflow-test.azurewebsites.net',
    'https://example.com',
    'http://evil.example:3394',
    'http://127.0.0.2:3394',
    'http://127.0.0.1', // no port: not a test fake
    'https://127.0.0.1:3394',
    'not a url',
    '',
    undefined,
  ];
  it.each(refusedTestUrls)(
    'refuses QUOTEFLOW_TEST_URL %j and sends nothing (exit 2)',
    async (url) => {
      const env = { ...ENV, QUOTEFLOW_TEST_URL: url, QUOTEFLOW_SIGNIN_CHECK_ENTRA_URL: undefined };
      expect(parseInputs(env).ok).toBe(false);
      const r = await runInProcess(env);
      expect(r.code).toBe(EXIT_REFUSED_INPUT);
      expect(r.fetched).toEqual([]);
      expect(fake.requests).toEqual([]);
      expect(r.err.join('\n')).toMatch(/^Refused: .*Nothing was sent\.$/);
    },
  );

  it('accepts the test site, with or without a trailing slash, and real Entra', () => {
    for (const url of [
      TEST_ORIGIN,
      `${TEST_ORIGIN}/`,
      'https://QuoteFlow-Test.azurewebsites.net:443',
    ]) {
      const p = parseInputs({
        ...ENV,
        QUOTEFLOW_TEST_URL: url,
        QUOTEFLOW_SIGNIN_CHECK_ENTRA_URL: undefined,
      });
      expect(p).toEqual({
        ok: true,
        inputs: {
          apiOrigin: TEST_ORIGIN,
          entraOrigin: ENTRA_ORIGIN,
          tenantId: TENANT,
          clientId: CLIENT,
          apiScope: SCOPE,
        },
      });
    }
  });

  it('refuses a local test URL without the local Entra override (a real token never goes to a local port)', async () => {
    for (const url of [FAKE, 'http://localhost:3394']) {
      const env = { ...ENV, QUOTEFLOW_TEST_URL: url, QUOTEFLOW_SIGNIN_CHECK_ENTRA_URL: undefined };
      expect(parseInputs(env).ok, url).toBe(false);
      const r = await runInProcess(env);
      expect(r.code).toBe(EXIT_REFUSED_INPUT);
      expect(r.fetched).toEqual([]);
      expect(r.err.join('\n')).toContain("is for the script's tests only");
    }
  });

  it('refuses the Entra override with a non-local test URL, or a non-local override', () => {
    expect(parseInputs({ ...ENV, QUOTEFLOW_TEST_URL: TEST_ORIGIN }).ok).toBe(false);
    for (const entra of [
      'https://login.microsoftonline.com',
      'https://evil.example',
      'http://user:pw@127.0.0.1:3394',
      'http://127.0.0.1:3394/tenant',
    ]) {
      expect(parseInputs({ ...ENV, QUOTEFLOW_SIGNIN_CHECK_ENTRA_URL: entra }).ok, entra).toBe(
        false,
      );
    }
  });

  it('refuses a tenant, client or scope that is not the expected shape', () => {
    for (const patch of [
      { ENTRA_TENANT_ID: 'common' },
      { ENTRA_TENANT_ID: `${TENANT}/../x` },
      { QUOTEFLOW_MCP_LOCAL_CLIENT_ID: 'mcp-local' },
      { QUOTEFLOW_API_SCOPE: `api://${API_CLIENT}/.default` },
      { QUOTEFLOW_API_SCOPE: `${SCOPE} offline_access` },
      { QUOTEFLOW_API_SCOPE: `https://quoteflow-test.azurewebsites.net/mcp/access_as_user` },
    ]) {
      expect(parseInputs({ ...ENV, ...patch }).ok, JSON.stringify(patch)).toBe(false);
    }
  });
});

describe('mcp-signin-check: as Ben runs it (a child process)', () => {
  const tmp: string[] = [];
  afterAll(() => {
    for (const d of tmp) rmSync(d, { recursive: true, force: true });
  });

  function spawnScript(env: Record<string, string | undefined>) {
    const cwd = mkdtempSync(join(tmpdir(), 'mcp-signin-check-'));
    tmp.push(cwd);
    const child = spawn(
      process.execPath,
      ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', SCRIPT],
      {
        cwd,
        env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, ...env },
        stdio: 'pipe',
      },
    );
    let stdout = '';
    let stderr = '';
    let browser: Promise<number> | undefined;
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
      const line = stdout.split('\n').find((l) => l.startsWith(AUTHORIZE_PREFIX));
      if (line && !browser) browser = browse(line.trim());
    });
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    const exit = new Promise<number | null>((resolve) => child.on('close', resolve));
    return { cwd, exit, out: () => stdout, err: () => stderr, browser: () => browser };
  }

  it('runs end to end, exits 0, writes no file and prints no secret', async () => {
    const c = spawnScript(ENV);
    const code = await c.exit;
    expect(c.err()).toBe('');
    expect(code).toBe(EXIT_PASS);
    expect(await c.browser()).toBe(200);
    expect(c.out()).toContain('RESULT: PASS');
    expect(readdirSync(c.cwd)).toEqual([]);
    expectNothingPrivate(c.out() + c.err());
  });

  it('exits 2 for a refused input, before anything is sent', async () => {
    const c = spawnScript({
      ...ENV,
      QUOTEFLOW_TEST_URL: 'https://quoteflow-prod.azurewebsites.net',
    });
    expect(await c.exit).toBe(EXIT_REFUSED_INPUT);
    expect(c.err()).toContain(
      'Refused: QUOTEFLOW_TEST_URL must be https://quoteflow-test.azurewebsites.net',
    );
    expect(fake.requests).toEqual([]);
  });

  it('exits 1 when a check fails', async () => {
    fake.answers.set('GET /api/v1/quotes/drafts', { status: 200, body: [] });
    const c = spawnScript(ENV);
    expect(await c.exit).toBe(EXIT_FAIL);
    expect(c.out()).toContain('RESULT: FAIL');
  });
});

describe('mcp-signin-check: what the script can reach', () => {
  it('imports only node:crypto, node:http and node:url: no file system, no child process, no package', () => {
    const source = readFileSync(SCRIPT, 'utf8');
    const imports = [...source.matchAll(/^import\s[^;]*?from\s+'([^']+)';/gms)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['node:crypto', 'node:http', 'node:url']);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
    // No console: everything goes through io.out / io.err.
    expect(source).not.toMatch(/\bconsole\./);
  });
});
