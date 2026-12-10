/**
 * MCP-08: the Entra sign-in proof for AI assistants, run by hand by Ben against the TEST site only
 * (`docs/build-guide/12-mcp-entra-it-request.md` §5).
 *
 * It signs in as Ben through the `QuoteFlow-MCP-Local` client app (authorization code with PKCE S256,
 * as a public client: no secret, no MSAL, Node 22 built-ins only), then checks that the test API
 * treats the token as an assistant's:
 *   1. `GET /api/v1/me` says `client.channel` = `agent` with this client id, and lists no permission
 *      outside what an assistant can use (`ASSISTANT_PERMISSIONS`: the two route permissions and reads);
 *   2. three routes not open to assistants answer 403 `agent_not_allowed`;
 *   3. it prints the read-only SQL that shows the `sign_in` audit row with `client_app` set.
 *
 * Safety, in code (each is tested in `mcp-signin-check.test.ts`):
 *   - The token, the authorization code and the PKCE verifier stay in this process's memory. Nothing
 *     is written to disk; nothing of them is printed. Only six claims of the token are shown.
 *   - Only `https://quoteflow-test.azurewebsites.net` is accepted (an exact origin match, no user name
 *     or password, no path), so the script cannot send the token to prod or anywhere else. Local
 *     `http://127.0.0.1:<port>` / `http://localhost:<port>` exist for the tests only.
 *   - Every request is sent with `redirect: 'error'`, and every URL is built from the checked origin,
 *     never from a value a response returned.
 *   - It prints only status codes, problem codes and key names, never a value a response holds about
 *     a customer or a person.
 *
 * Run: `pnpm mcp:signin-check` (Node 22's own type stripping; no tsx). Exit 0 when every check passes,
 * 1 when one fails, 2 when an input is refused.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';

/** The only real host the script talks to (besides Entra). */
export const TEST_ORIGIN = 'https://quoteflow-test.azurewebsites.net';
export const ENTRA_ORIGIN = 'https://login.microsoftonline.com';

export const EXIT_PASS = 0;
export const EXIT_FAIL = 1;
export const EXIT_REFUSED_INPUT = 2;

/** How long the loopback server waits for the browser to come back from Entra. */
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

/** The inputs, from environment variables only. All are identifiers, none is a secret. */
export const ENV = {
  testUrl: 'QUOTEFLOW_TEST_URL',
  tenantId: 'ENTRA_TENANT_ID',
  clientId: 'QUOTEFLOW_MCP_LOCAL_CLIENT_ID',
  apiScope: 'QUOTEFLOW_API_SCOPE',
  /** Tests only: a local fake Entra. Accepted only when the test URL is local too. */
  entraUrl: 'QUOTEFLOW_SIGNIN_CHECK_ENTRA_URL',
} as const;

export interface Inputs {
  /** The checked origin of the test site (no path). */
  apiOrigin: string;
  /** The checked origin of Entra (no path). */
  entraOrigin: string;
  tenantId: string;
  clientId: string;
  apiScope: string;
}

export type InputResult = { ok: true; inputs: Inputs } | { ok: false; reason: string };

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `api://<QuoteFlow-API's client id or App ID URI name>/access_as_user`, and nothing else. */
const API_SCOPE = /^api:\/\/[A-Za-z0-9][A-Za-z0-9.-]*\/access_as_user$/;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** A local `http://127.0.0.1:<port>` or `http://localhost:<port>` origin (the tests' fakes). */
function isLocalOrigin(url: URL): boolean {
  return url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname) && url.port !== '';
}

/**
 * Parses an origin-only URL. Refuses a user name or password, a path other than `/`, a query and a
 * fragment. Returns the URL, or why it was refused.
 */
function parseOrigin(name: string, raw: string | undefined): URL | string {
  if (!raw) return `${name} is not set`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `${name} is not a URL`;
  }
  if (url.username !== '' || url.password !== '')
    return `${name} may not hold a user name or password`;
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    return `${name} must be an origin only (no path, query or fragment)`;
  }
  return url;
}

/** Checks every input. Nothing is sent anywhere until this has passed. */
export function parseInputs(env: Readonly<Record<string, string | undefined>>): InputResult {
  const api = parseOrigin(ENV.testUrl, env[ENV.testUrl]);
  if (typeof api === 'string') return { ok: false, reason: api };
  // An exact origin compare, not a prefix match: a look-alike host or another scheme is refused.
  const apiIsLocal = isLocalOrigin(api);
  if (api.origin !== TEST_ORIGIN && !apiIsLocal) {
    return { ok: false, reason: `${ENV.testUrl} must be ${TEST_ORIGIN} (the test site only)` };
  }

  // A local test URL and a local Entra go together (the script's tests): a token real Entra issued is
  // never sent to an arbitrary local port, and the test site never gets a token from a fake Entra.
  let entraOrigin = ENTRA_ORIGIN;
  const override = env[ENV.entraUrl];
  const hasOverride = override !== undefined && override !== '';
  if (apiIsLocal && !hasOverride) {
    return {
      ok: false,
      reason: `a local ${ENV.testUrl} is for the script's tests only (with a local ${ENV.entraUrl})`,
    };
  }
  if (hasOverride) {
    if (!apiIsLocal) {
      return {
        ok: false,
        reason: `${ENV.entraUrl} is for the script's tests only (a local test URL)`,
      };
    }
    const entra = parseOrigin(ENV.entraUrl, override);
    if (typeof entra === 'string') return { ok: false, reason: entra };
    if (!isLocalOrigin(entra)) return { ok: false, reason: `${ENV.entraUrl} must be a local URL` };
    entraOrigin = entra.origin;
  }

  const tenantId = env[ENV.tenantId] ?? '';
  if (!GUID.test(tenantId))
    return { ok: false, reason: `${ENV.tenantId} must be the tenant's id (a GUID)` };
  const clientId = env[ENV.clientId] ?? '';
  if (!GUID.test(clientId)) {
    return {
      ok: false,
      reason: `${ENV.clientId} must be QuoteFlow-MCP-Local's client id (a GUID)`,
    };
  }
  const apiScope = env[ENV.apiScope] ?? '';
  if (!API_SCOPE.test(apiScope)) {
    return {
      ok: false,
      reason: `${ENV.apiScope} must be api://<QuoteFlow-API client id>/access_as_user`,
    };
  }
  return { ok: true, inputs: { apiOrigin: api.origin, entraOrigin, tenantId, clientId, apiScope } };
}

/** RFC 7636: base64url without padding. */
export const base64url = (bytes: Buffer): string => bytes.toString('base64url');

/** RFC 7636 §4.2: `code_challenge` = BASE64URL(SHA256(ASCII(code_verifier))). */
export const s256 = (verifier: string): string =>
  base64url(createHash('sha256').update(verifier, 'ascii').digest());

/** What the script can do to the outside world. Tests pass their own. */
export interface Io {
  out(line: string): void;
  err(line: string): void;
  fetch: typeof fetch;
  signInTimeoutMs?: number;
}

/** The token's claims the script shows. Never the name, UPN, email or `oid`. */
export const SHOWN_CLAIMS = ['iss', 'aud', 'azp', 'scp', 'roles', 'exp'] as const;

/** A problem `code` is a short identifier; anything else is not printed. */
const printableCode = (v: unknown): string =>
  typeof v === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(v) ? v : '(none)';

/** Entra's error codes only (`AADSTS50105`…): its descriptions can name the user. */
function entraCodes(...values: unknown[]): string {
  const codes = new Set<string>();
  for (const v of values) {
    if (Array.isArray(v))
      for (const n of v) if (Number.isInteger(n)) codes.add(`AADSTS${String(n)}`);
    if (typeof v === 'string') for (const m of v.matchAll(/AADSTS\d{4,6}/g)) codes.add(m[0]);
  }
  return codes.size > 0 ? [...codes].join(', ') : 'no AADSTS code';
}

/** Decodes the JWT payload without verifying it (the API verifies). Null if it is not a JWT. */
function claimsOf(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function describeClaim(name: (typeof SHOWN_CLAIMS)[number], value: unknown): string {
  if (value === undefined) return '(absent)';
  if (name === 'exp' && typeof value === 'number') return new Date(value * 1000).toISOString();
  const simple = (v: unknown) =>
    typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '?';
  if (Array.isArray(value)) return value.map(simple).join(' ') || '(empty)';
  return typeof value === 'object' && value !== null ? '(an object)' : simple(value);
}

interface Redirect {
  code?: string;
  error?: string;
}

/**
 * A one-shot loopback server on 127.0.0.1 (a free port). The first request to `/` is the browser
 * coming back from Entra: it is answered, the state checked, and the server closed. Other paths (a
 * favicon) get 404 and do not count. The page shown never repeats anything from the URL.
 */
async function startLoopback(): Promise<{
  port: number;
  redirect: Promise<Redirect & { state: string | null }>;
  close: () => void;
}> {
  let resolveRedirect!: (r: Redirect & { state: string | null }) => void;
  const redirect = new Promise<Redirect & { state: string | null }>((r) => (resolveRedirect = r));
  let done = false;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (done || req.method !== 'GET' || url.pathname !== '/') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found\n');
      return;
    }
    done = true;
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code') ?? undefined;
    const error = url.searchParams.get('error') ?? undefined;
    const ok = code !== undefined && error === undefined;
    res
      .writeHead(ok ? 200 : 400, {
        'content-type': 'text/plain; charset=utf-8',
        connection: 'close',
      })
      .end(
        ok
          ? 'QuoteFlow sign-in check: received. You can close this tab and go back to the terminal.\n'
          : 'QuoteFlow sign-in check: the sign-in did not complete. See the terminal.\n',
      );
    resolveRedirect({
      state,
      ...(code !== undefined ? { code } : {}),
      ...(error !== undefined
        ? {
            error: `${printableCode(error)} (${entraCodes(url.searchParams.get('error_description'))})`,
          }
        : {}),
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('loopback server has no port');
  return {
    port: address.port,
    redirect,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

type SignInResult = { ok: true; token: string } | { ok: false };

/** Authorization code + PKCE S256 as a public client. Returns the access token, in memory only. */
async function signIn(inputs: Inputs, io: Io): Promise<SignInResult> {
  const verifier = base64url(randomBytes(32)); // 43 characters, RFC 7636 §4.1
  const challenge = s256(verifier);
  const state = base64url(randomBytes(16));
  // No offline_access: the script needs no refresh token.
  const scope = `${inputs.apiScope} openid profile`;
  const loopback = await startLoopback();
  // Entra ignores the port of an `http://localhost` redirect URI when it matches it (Microsoft Learn,
  // "Redirect URI (reply URL) outline and restrictions", localhost exceptions, read 2026-12-10).
  const redirectUri = `http://localhost:${String(loopback.port)}`;
  const tenantPath = `/${encodeURIComponent(inputs.tenantId)}/oauth2/v2.0`;

  const authorize = new URL(`${tenantPath}/authorize`, inputs.entraOrigin);
  authorize.search = new URLSearchParams({
    client_id: inputs.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();

  io.out(
    'Sign in: open this address in your browser and sign in as yourself (it is not opened for you):',
  );
  io.out(authorize.href);
  io.out(
    `Waiting up to ${String((io.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS) / 60_000)} minutes for the browser…`,
  );

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), io.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS);
  });
  const back = await Promise.race([loopback.redirect, timeout]);
  clearTimeout(timer);
  loopback.close();

  if (back === 'timeout') {
    io.out('FAIL sign-in: no answer from the browser in time; nothing was redeemed');
    return { ok: false };
  }
  // State first: a response to another request is never redeemed, whatever it carries.
  if (back.state !== state) {
    io.out('FAIL sign-in: the state did not match; the code was not redeemed');
    return { ok: false };
  }
  if (back.error !== undefined || back.code === undefined) {
    io.out(`FAIL sign-in: Entra answered ${back.error ?? 'without a code'}`);
    return { ok: false };
  }

  let res: Response;
  try {
    res = await io.fetch(new URL(`${tenantPath}/token`, inputs.entraOrigin), {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      // A public client: the verifier proves the caller, no client secret.
      body: new URLSearchParams({
        client_id: inputs.clientId,
        grant_type: 'authorization_code',
        code: back.code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        scope,
      }).toString(),
    });
  } catch {
    io.out('FAIL token request: no answer, or a redirect (not followed)');
    return { ok: false };
  }
  const body = await readJson(res);
  const token = body && typeof body.access_token === 'string' ? body.access_token : undefined;
  if (!res.ok || token === undefined) {
    io.out(
      `FAIL token request: ${String(res.status)} ${printableCode(body?.error)} (${entraCodes(body?.error_codes, body?.error_description)})`,
    );
    return { ok: false };
  }
  io.out(
    `PASS token request: ${String(res.status)}, an access token was issued (kept in memory only)`,
  );
  const claims = claimsOf(token);
  if (!claims) {
    io.out('  the access token is not a JWT; its claims cannot be shown');
  } else {
    for (const name of SHOWN_CLAIMS) io.out(`  ${name}: ${describeClaim(name, claims[name])}`);
  }
  return { ok: true, token };
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await res.json();
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The only permissions an assistant's `/me` may list (MCP-06, `permissionsForActor`): what the routes
 * open to assistants need (`quote.read`, `quote.create`) and the reads the services behind them consult
 * (`quote.read.commercialFields`, `roi.read`, `offer.read`). Any other permission is an action the
 * assistant cannot take (a gate decision, an outcome, an override, lead review, an export, config…), so
 * listing it fails the check. The reads are allowed: an assistant reads what its user reads.
 */
export const ASSISTANT_PERMISSIONS: ReadonlySet<string> = new Set([
  'quote.create',
  'quote.read',
  'quote.read.commercialFields',
  'roi.read',
  'offer.read',
]);

/**
 * The four API requests the script makes, and no others. None can change anything on test:
 *   - `GET /api/v1/me` reads; on sign-in the API writes the `sign_in` audit row the proof looks for.
 *   - The submit names a random UUID, so no draft exists to submit, and it has no body.
 *   - The gate decision names a quote number CCQ never issues (year 0000), with no body, so there is
 *     no quote to decide and nothing to decide it with.
 *   - The draft list is a read.
 * The API refuses the last three for an assistant (403 `agent_not_allowed`) in its sign-in hook, before
 * the body is read, the permission checked or the handler run. Even if that check were broken, the
 * submit and the decision would find nothing (404) or fail validation (400), and the list would only read.
 */
export const REFUSED_REQUESTS = (draftId: string) =>
  [
    { method: 'POST', path: `/api/v1/quotes/drafts/${draftId}/submit` },
    { method: 'POST', path: '/api/v1/quotes/CCQ-0000-00000/gates/G1/decisions' },
    { method: 'GET', path: '/api/v1/quotes/drafts' },
  ] as const;

async function callApi(
  inputs: Inputs,
  io: Io,
  token: string,
  method: 'GET' | 'POST',
  path: string,
): Promise<{ status: number; body: Record<string, unknown> | null } | null> {
  try {
    // Built from the checked origin and a fixed path, never from anything a response returned.
    const res = await io.fetch(new URL(path, inputs.apiOrigin), {
      method,
      redirect: 'error',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
    return { status: res.status, body: await readJson(res) };
  } catch {
    return null;
  }
}

async function checkMe(inputs: Inputs, io: Io, token: string): Promise<boolean> {
  const label = 'GET /api/v1/me';
  const res = await callApi(inputs, io, token, 'GET', '/api/v1/me');
  if (!res) {
    io.out(`FAIL ${label}: no answer, or a redirect (not followed)`);
    return false;
  }
  if (res.status !== 200) {
    io.out(`FAIL ${label}: ${String(res.status)} ${printableCode(res.body?.code)}`);
    return false;
  }
  const problems: string[] = [];
  const client = res.body?.client as { channel?: unknown; clientApp?: unknown } | undefined;
  if (!client || typeof client !== 'object') problems.push('no client');
  else {
    if (client.channel !== 'agent') {
      problems.push(`client.channel is ${client.channel === 'web' ? 'web' : 'not agent'}`);
    }
    if (client.clientApp !== inputs.clientId) {
      problems.push("client.clientApp is not QuoteFlow-MCP-Local's client id");
    }
  }
  const permissions = res.body?.permissions;
  if (!Array.isArray(permissions)) problems.push('no permissions list');
  const listed: unknown[] = Array.isArray(permissions) ? permissions : [];
  const names = listed.filter((p): p is string => typeof p === 'string');
  const others = listed.filter((p) => typeof p !== 'string' || !ASSISTANT_PERMISSIONS.has(p));
  if (others.length > 0) {
    problems.push(
      `lists permissions an assistant cannot use: ${others.map(printableCode).join(', ')}`,
    );
  }
  if (problems.length > 0) {
    io.out(`FAIL ${label}: 200, ${problems.join('; ')}`);
    return false;
  }
  io.out(
    `PASS ${label}: 200, client.channel agent, client.clientApp is this client, only assistant permissions (holds ${names.map(printableCode).join(', ') || 'none'})`,
  );
  return true;
}

async function checkRefused(
  inputs: Inputs,
  io: Io,
  token: string,
  req: { method: 'GET' | 'POST'; path: string },
): Promise<boolean> {
  const label = `${req.method} ${req.path}`;
  const res = await callApi(inputs, io, token, req.method, req.path);
  if (!res) {
    io.out(`FAIL ${label}: no answer, or a redirect (not followed)`);
    return false;
  }
  const code = printableCode(res.body?.code);
  if (res.status === 403 && code === 'agent_not_allowed') {
    io.out(`PASS ${label}: 403 agent_not_allowed`);
    return true;
  }
  io.out(`FAIL ${label}: ${String(res.status)} ${code} (expected 403 agent_not_allowed)`);
  return false;
}

/** Check 3: what Ben runs to see the audit rows (no customer data in these columns). */
function printAuditQuery(io: Io, inputs: Inputs, startedAt: Date): void {
  const since = new Date(Math.floor(startedAt.getTime() / 1000) * 1000).toISOString();
  io.out('');
  io.out('CHECK 3 (by hand): the audit rows. Client id and the run started at (UTC):');
  io.out(`  client_app: ${inputs.clientId}`);
  io.out(`  from:       ${since}`);
  io.out(`  to:         ${new Date().toISOString()}`);
  io.out('Read-only SQL for the test database (12 §5 step 6 says how to connect):');
  io.out('  begin read only;');
  io.out(
    '  set local role ccq_migrator;  -- makes the migrator RLS policy apply (FORCE ROW LEVEL SECURITY); harmless if the admin login already inherits it',
  );
  io.out('  select at, action, entity, client_app from audit_event');
  io.out(`  where client_app = '${inputs.clientId}' and at >= '${since}' order by at;`);
  io.out('  rollback;');
  io.out(
    'Expect one sign_in row (entity app_user) with this client_app, unless this client already signed you in within the last 8 hours. The refused requests write no row.',
  );
}

/** The whole check. Returns the exit code. */
export async function run(
  env: Readonly<Record<string, string | undefined>>,
  io: Io,
): Promise<number> {
  const parsed = parseInputs(env);
  if (!parsed.ok) {
    io.err(`Refused: ${parsed.reason}. Nothing was sent.`);
    return EXIT_REFUSED_INPUT;
  }
  const { inputs } = parsed;
  const startedAt = new Date();
  io.out(
    `QuoteFlow sign-in check against ${inputs.apiOrigin} as QuoteFlow-MCP-Local (${inputs.clientId})`,
  );

  const signedIn = await signIn(inputs, io);
  if (!signedIn.ok) return EXIT_FAIL;
  const { token } = signedIn;

  const results = [await checkMe(inputs, io, token)];
  for (const req of REFUSED_REQUESTS(randomUUID())) {
    results.push(await checkRefused(inputs, io, token, req));
  }
  printAuditQuery(io, inputs, startedAt);

  const passed = results.every(Boolean);
  io.out('');
  io.out(
    passed ? 'RESULT: PASS (every automatic check)' : 'RESULT: FAIL (see the FAIL lines above)',
  );
  return passed ? EXIT_PASS : EXIT_FAIL;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const io: Io = {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    fetch: (input, init) => fetch(input, init),
  };
  run(process.env, io).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      // No error text: it could hold a response value. The checks above print what they found.
      process.stderr.write('The sign-in check stopped on an unexpected error.\n');
      process.exitCode = EXIT_FAIL;
    },
  );
}
