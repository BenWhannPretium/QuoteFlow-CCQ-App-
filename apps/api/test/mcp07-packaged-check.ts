/**
 * MCP-07: prove the hosted MCP route works from the App Service package, not only from the workspace
 * (where pnpm resolves a missing package from the repo and hides it). Run by hand, not by vitest:
 *
 *   pnpm build
 *   DATABASE_URL=postgres://…/<a throwaway database> node --experimental-strip-types apps/api/test/mcp07-packaged-check.ts
 *
 * It packages the build with `scripts/package-azure.sh` (unchanged) into a temporary folder, starts
 * `node apps/api/dist/azureStart.js` from that folder (it migrates the database, seeds config, then imports
 * `server.js`, as App Service does) with AUTH_MODE=entra and made-up test tenant settings, and checks:
 *   - the package carries `@modelcontextprotocol/sdk` and not `@ccq/mcp` (bundled into the API);
 *   - `POST /mcp` with no token answers 401 with the RFC 9728 challenge, and the metadata answers;
 *   - with a token it minted itself, `initialize` names the hosted server, `tools/list` is the hosted set,
 *     and `get_instructions` returns the instructions file byte for byte (`dist/instructions.md`, copied by
 *     tsup).
 *
 * The one thing it changes in the running server: a preload (`node --import`) answers the made-up
 * tenant's JWKS URL with the check's own public key, so the server can verify the minted token, and
 * refuses every other outbound fetch, so nothing leaves the machine. No real tenant, token or data.
 *
 * Settings: DATABASE_URL (required, a throwaway database: it is migrated), MCP07_PACKAGED_PORT (3384),
 * MCP07_PACKAGE_DIR (default: a new temporary folder, removed afterwards).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type * as Jose from 'jose';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required (a throwaway database: the check migrates it).');
  process.exit(2);
}
const port = Number(process.env.MCP07_PACKAGED_PORT ?? 3384);
const base = `http://127.0.0.1:${port}`;

// Made-up values, the same as apps/api/src/auth/test-jwt.ts: no real tenant or app.
const TENANT = '11111111-2222-3333-4444-555555555555';
const AUDIENCE = 'api://quoteflow-test';
const API_CLIENT_ID = '99999999-8888-7777-6666-555555555555';
const SPA_CLIENT_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const MCP_CLIENT_ID = 'cccccccc-1111-4222-8333-444444444444';
const JWKS_URL = `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`;
/** The hosted tool set (MCP-07: no `attach_to_draft`). */
const HOSTED_TOOLS = [
  'check_intake_draft',
  'find_opportunity',
  'get_instructions',
  'get_intake_schema',
  'get_opportunity',
  'get_quote',
  'start_intake_draft',
  'update_intake_draft',
];

const work = mkdtempSync(join(tmpdir(), 'mcp07-pkg-'));
const pkg = process.env.MCP07_PACKAGE_DIR ?? join(work, 'package');
let server: ChildProcess | undefined;
let failed = false;

/** One line of the report on stdout. */
const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function check(ok: boolean, what: string): void {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
}

interface RpcAnswer {
  result?: {
    serverInfo?: { name?: string };
    instructions?: string;
    tools?: { name: string }[];
    content?: { type: string; text?: string }[];
  };
}

async function main(): Promise<void> {
  for (const built of ['apps/api/dist/azureStart.js', 'apps/api/dist/server.js']) {
    if (!existsSync(join(repo, built))) throw new Error(`missing ${built}: run pnpm build first`);
  }
  const packaged = spawnSync('bash', ['scripts/package-azure.sh', pkg], {
    cwd: repo,
    stdio: 'inherit',
  });
  if (packaged.status !== 0) throw new Error('scripts/package-azure.sh failed');

  check(
    existsSync(join(pkg, 'node_modules/@modelcontextprotocol/sdk/package.json')),
    'the package carries @modelcontextprotocol/sdk',
  );
  check(
    !existsSync(join(pkg, 'node_modules/@ccq/mcp')),
    '@ccq/mcp is bundled, not a package folder',
  );
  const instructionsFile = join(pkg, 'apps/api/dist/instructions.md');
  check(existsSync(instructionsFile), 'the package carries apps/api/dist/instructions.md');

  // The packaged jose, so the check uses only what the package carries.
  const josePath = createRequire(join(pkg, 'apps/api/package.json')).resolve('jose');
  const jose = (await import(pathToFileURL(josePath).href)) as typeof Jose;
  const { privateKey, publicKey } = await jose.generateKeyPair('RS256');
  const jwk = {
    ...(await jose.exportJWK(publicKey)),
    kid: 'mcp07-packaged',
    alg: 'RS256',
    use: 'sig',
  };

  const preload = join(work, 'local-jwks.mjs');
  writeFileSync(
    preload,
    `const jwksUrl = ${JSON.stringify(JWKS_URL)};
const body = ${JSON.stringify(JSON.stringify({ keys: [jwk] }))};
globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url === jwksUrl) return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  throw new Error('mcp07 packaged check: outbound fetch refused: ' + new URL(url).host);
};
`,
  );

  const child = spawn(
    process.execPath,
    ['--import', pathToFileURL(preload).href, 'apps/api/dist/azureStart.js'],
    {
      cwd: pkg,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        // Not development: its pretty logger is a dev dependency the package does not carry. Not production:
        // that needs Graph mail and the SharePoint file store. `test` keeps the server's log silent.
        NODE_ENV: 'test',
        DATABASE_URL: databaseUrl,
        PORT: String(port),
        HOST: '127.0.0.1',
        APP_BASE_URL: base,
        AUTH_MODE: 'entra',
        ENTRA_TENANT_ID: TENANT,
        ENTRA_API_AUDIENCE: AUDIENCE,
        ENTRA_API_CLIENT_ID: API_CLIENT_ID,
        ENTRA_SPA_CLIENT_ID: SPA_CLIENT_ID,
        ENTRA_MCP_CLIENT_IDS: MCP_CLIENT_ID,
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
  server = child;
  let exitCode: number | null | undefined;
  child.once('exit', (code) => {
    exitCode = code;
  });

  // Wait for the health route (the migrations run first).
  const deadline = Date.now() + 240_000;
  for (;;) {
    if (exitCode !== undefined) throw new Error(`the packaged API exited (${String(exitCode)})`);
    try {
      if ((await fetch(`${base}/api/v1/health`)).ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) throw new Error('the packaged API did not answer /api/v1/health');
    await new Promise((r) => setTimeout(r, 500));
  }
  say('ok   the packaged API booted (azureStart.js → server.js)');

  const metadata = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`);
  const meta = (await metadata.json()) as { resource?: string };
  check(
    metadata.status === 200 && meta.resource === `${base}/mcp`,
    'GET /.well-known/oauth-protected-resource/mcp names the resource',
  );

  const rpc = (body: unknown, token?: string) =>
    fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-06-18',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  const anonymous = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  const challenge = anonymous.headers.get('www-authenticate') ?? '';
  check(
    anonymous.status === 401 &&
      challenge.includes(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`),
    'POST /mcp with no token: 401 with the resource_metadata challenge',
  );

  const now = Math.floor(Date.now() / 1000);
  const token = await new jose.SignJWT({
    oid: '0b8e1c9e-0000-4000-8000-0000000000a7',
    preferred_username: 'packaged.check@pretium.example',
    name: 'Packaged Check',
    scp: 'access_as_user',
    roles: ['CCQ.KAM'],
    tid: TENANT,
    iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    aud: AUDIENCE,
    azp: MCP_CLIENT_ID,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'mcp07-packaged', typ: 'JWT' })
    .setIssuedAt(now - 60)
    .setNotBefore(now - 60)
    .setExpirationTime(now + 600)
    .sign(privateKey);

  const init = await rpc(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'mcp07-packaged-check', version: '0' },
      },
    },
    token,
  );
  const initBody = (await init.json()) as RpcAnswer;
  check(
    init.status === 200 && initBody.result?.serverInfo?.name === 'quoteflow',
    'initialize with a minted assistant token names the hosted server',
  );
  check(
    !/synthetic/i.test(initBody.result?.instructions ?? 'synthetic'),
    "the hosted server's instructions do not claim synthetic data",
  );

  const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, token);
  const listBody = (await list.json()) as RpcAnswer;
  const names = (listBody.result?.tools ?? []).map((t) => t.name).sort();
  check(
    list.status === 200 && JSON.stringify(names) === JSON.stringify(HOSTED_TOOLS),
    'tools/list is the hosted set (no attach_to_draft)',
  );

  const call = await rpc(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'get_instructions', arguments: {} },
    },
    token,
  );
  const callBody = (await call.json()) as RpcAnswer;
  const text = callBody.result?.content?.[0]?.text;
  check(
    call.status === 200 && text === readFileSync(instructionsFile, 'utf8'),
    'get_instructions returns the packaged instructions file',
  );
}

try {
  await main();
} catch (err) {
  console.error(`FAIL ${err instanceof Error ? err.message : String(err)}`);
  failed = true;
} finally {
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 1000));
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  if (!process.env.MCP07_PACKAGE_DIR) rmSync(work, { recursive: true, force: true });
}
say(failed ? 'packaged check FAILED' : 'packaged check passed');
process.exit(failed ? 1 : 0);
