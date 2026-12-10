import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { QuoteListResponse } from '@ccq/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runRehearsal } from '../demo/rehearse';
import { loadInstructions } from '../src/server';

/**
 * MCP-03 end to end: a real API in AUTH_MODE=dev on its own database with the synthetic seed, the stdio
 * server started as `pnpm mcp:local` and an MCP client start it (`node quoteflow-mcp.mjs`), and the SDK's own MCP client talking to it.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const API_DIR = join(ROOT, 'apps', 'api');
const DB_DIR = join(ROOT, 'packages', 'db');
/** What `pnpm mcp:local` and every MCP client run: `node <this file>`, from any folder. */
const LAUNCHER = join(ROOT, 'packages', 'mcp', 'quoteflow-mcp.mjs');
/** MCP-03's port for this test (the step file), out of the way of `pnpm dev` and Playwright. */
/** 3342 unless `MCP_INT_API_PORT` says otherwise (parallel builders on one machine each take their own). */
const API_PORT = Number(process.env.MCP_INT_API_PORT ?? 3342);
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = 'http://localhost:5173';
const KAM = 'kam';

/** A database of this test's own, so it never races the API's or db's integration tests. */
function databaseUrl(): string {
  const url = new URL(
    process.env.TEST_DATABASE_URL ?? 'postgres://ccq:ccq@localhost:5432/ccq_test',
  );
  url.pathname = `${url.pathname}_mcp`;
  return url.toString();
}

/** Runs a short script in a package (with its own tsx), so this package needs no db dependency. */
function runIn(cwd: string, code: string, env: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('exit', (status) =>
      status === 0 ? resolve() : reject(new Error(`exit ${status}: ${err}`)),
    );
  });
}

/** A tiny, valid, synthetic PDF. */
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

let api: ChildProcess | undefined;
let apiLog = '';
let tmp: string;
let filesDir: string;
const clients: Client[] = [];
const transportErrors: Error[] = [];

async function waitForApi(): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (api?.exitCode !== null && api?.exitCode !== undefined) {
      throw new Error(`the API exited (${api.exitCode}):\n${apiLog}`);
    }
    try {
      const res = await fetch(`${API}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`the API did not start on ${API}:\n${apiLog}`);
}

const stdioEnv = (persona: string): Record<string, string> => ({
  ...(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<
    string,
    string
  >),
  QUOTEFLOW_API_URL: API,
  QUOTEFLOW_DEV_PERSONA: persona,
  QUOTEFLOW_WEB_URL: WEB,
  QUOTEFLOW_MCP_FILES_DIR: filesDir,
});

/** The stdio server as `pnpm mcp:local` runs it, and an MCP client connected to it. */
async function connect(persona: string): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [LAUNCHER],
    // An MCP client may start it in any folder.
    cwd: tmp,
    env: stdioEnv(persona),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'mcp03-int', version: '0' });
  client.onerror = (err) => transportErrors.push(err);
  await client.connect(transport);
  clients.push(client);
  return client;
}

/** A request straight to the API with the assistant's own headers (not through a tool). */
const asAssistant = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { 'x-dev-user': KAM, 'x-dev-client': 'mcp-local', ...(init.headers ?? {}) },
  });

const asWeb = (path: string) => fetch(`${API}${path}`, { headers: { 'x-dev-user': KAM } });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'qf-mcp-int-'));
  filesDir = join(tmp, 'files');
  await runIn(
    DB_DIR,
    `const m = await import('./src/migrate.ts');
     const s = await import('./src/cli/seed.ts');
     const url = process.env.MCP_TEST_DB;
     await m.ensureDatabase(url);
     await m.dropAll(url);
     await m.runMigrations(url);
     await s.runSeed(url, { synthetic: true });`,
    { MCP_TEST_DB: databaseUrl() },
  );
  await mkdir(filesDir);
  await writeFile(join(filesDir, 'northwind-rfq.pdf'), PDF);

  api = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: API_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(API_PORT),
      HOST: '127.0.0.1',
      DATABASE_URL: databaseUrl(),
      AUTH_MODE: 'dev',
      APP_ENVIRONMENT: 'local',
      SF_MODE: 'fake',
      APP_BASE_URL: WEB,
      FILESTORE_MODE: 'local',
      FILESTORE_LOCAL_DIR: join(tmp, 'store'),
      RATE_LIMIT_MAX: '100000',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  api.stdout?.on('data', (d: Buffer) => (apiLog += d.toString()));
  api.stderr?.on('data', (d: Buffer) => (apiLog += d.toString()));
  await waitForApi();
});

afterAll(async () => {
  for (const c of clients) await c.close().catch(() => undefined);
  api?.kill();
  if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
});

const textOf = (r: CallToolResult) =>
  r.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
const body = (r: CallToolResult) => JSON.parse(textOf(r)) as Record<string, unknown>;
const callTool = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;

/**
 * Keys that carry a commercial figure (a number, or a non-null object): the sensitivity registry's
 * prefixes, keys and subtrees (`packages/domain/src/policy/sensitivity.ts`), read the way the MCP-01 test
 * reads them. A commercial-sounding key holding a string or a flag (`priceBasis`) is not a figure.
 */
const FIGURE_KEYS = [
  'prelim_capital_usd',
  'est_revenue_usd',
  'est_volume',
  'est_net_capital_usd',
  'current_price',
  'target_price',
  'returnable_dunnage_cost_usd',
  'tooling_markup_pct',
  'pricing_record',
  'pricing_records',
  'capital_readiness',
  'cost_totals',
];
const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
function figurePaths(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => figurePaths(v, `${path}[${i}]`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const name = snake(k);
    const commercial =
      FIGURE_KEYS.includes(name) || name.startsWith('price') || name.startsWith('margin');
    const figure =
      v !== null &&
      (typeof v === 'number' ||
        (typeof v === 'object' && !`${path}.${k}`.endsWith('.steps.price')));
    return [...(commercial && figure ? [`${path}.${k}`] : []), ...figurePaths(v, `${path}.${k}`)];
  });
}

describe('the local MCP server against a real local API (synthetic data)', () => {
  let kam: Client;
  let opportunityId: string;
  let draftId: string;

  beforeAll(async () => {
    kam = await connect(KAM);
  });

  it('lists the nine tools and the prompt', async () => {
    const { tools } = await kam.listTools();
    expect(tools).toHaveLength(9);
    const { prompts } = await kam.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['fill_intake_from_rfq']);
  });

  it('1. get_instructions', async () => {
    const result = await callTool(kam, 'get_instructions');
    expect(textOf(result)).toBe(loadInstructions());
    const prompt = await kam.getPrompt({ name: 'fill_intake_from_rfq' });
    const content = prompt.messages[0]!.content;
    expect(content.type === 'text' ? content.text : '').toBe(textOf(result));
  });

  it('2. find_opportunity', async () => {
    const result = await callTool(kam, 'find_opportunity', { q: '', limit: 10 });
    expect(result.isError, textOf(result)).toBeFalsy();
    const items = body(result).items as { id: string }[];
    expect(items.length).toBeGreaterThan(0);
    opportunityId = items[0]!.id;
  });

  it('3. start_intake_draft as a KAM, from get_opportunity', async () => {
    const opportunity = body(await callTool(kam, 'get_opportunity', { opportunityId }));
    const prefill = opportunity.prefill as Record<string, unknown>;
    expect(prefill.sfOpportunityId).toBe(opportunityId);
    const result = await callTool(kam, 'start_intake_draft', { fields: prefill });
    expect(result.isError, textOf(result)).toBeFalsy();
    const draft = body(result);
    draftId = draft.draftId as string;
    expect(draft.link).toBe(`${WEB}/intake/new?draft=${draftId}&at=review`);
    expect((draft.fields as Record<string, unknown>).sfOpportunityId).toBe(opportunityId);
  });

  it('4. update_intake_draft with a few fields, using codes get_intake_schema lists', async () => {
    const schema = body(await callTool(kam, 'get_intake_schema'));
    const lists = schema.lists as Record<string, { codes: { code: string }[] }>;
    const market = lists.market!.codes[0]!.code;
    const resin = lists.resin!.codes[0]!.code;
    // MCP-04: the source kinds are config, read live like the lists.
    const kinds = (schema.sources as { kinds: { code: string }[] }).kinds.map((k) => k.code);
    expect(kinds).toEqual(expect.arrayContaining(['email', 'drawing']));
    const result = await callTool(kam, 'update_intake_draft', {
      draftId,
      fields: {
        market,
        description: 'Northwind Bottling: a 16 oz sauce bottle (synthetic)',
        items: [{ label: '16 oz sauce bottle', resin }],
      },
      // MCP-04: where the market and the resin came from (the description has none: the user typed it).
      sources: [
        { fieldKey: 'market', kind: 'email', note: 'RFQ email from the customer, 3 Nov' },
        { fieldKey: 'resin', item: 1, kind: 'drawing', note: 'Drawing title block' },
      ],
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const draft = body(result);
    const fields = draft.fields as { market: string; items: { resin: string; key: string }[] };
    expect(fields.market).toBe(market);
    expect(fields.items[0]!.resin).toBe(resin);
    expect(Array.isArray(draft.stillMissing)).toBe(true);
    expect(draft.sources).toEqual([
      expect.objectContaining({ fieldKey: 'market', kind: 'email' }),
      expect.objectContaining({
        fieldKey: 'resin',
        itemKey: fields.items[0]!.key,
        item: 1,
        kind: 'drawing',
        note: 'Drawing title block',
      }),
    ]);

    // MCP-04: the API checks the source too: one for an answer this call does not set is refused.
    const unset = await callTool(kam, 'update_intake_draft', {
      draftId,
      fields: { description: 'Northwind Bottling: a 16 oz sauce bottle (synthetic)' },
      sources: [{ fieldKey: 'market', kind: 'email', note: 'RFQ email' }],
    });
    expect(unset.isError).toBe(true);
    expect(body(unset)).toMatchObject({ code: 'invalid_source', status: 422 });

    // A code that is not on the list: the API's 422 reaches the assistant.
    const refused = await callTool(kam, 'update_intake_draft', {
      draftId,
      fields: { market: 'NOT_A_MARKET' },
    });
    expect(refused.isError).toBe(true);
    expect(body(refused)).toMatchObject({ code: 'invalid_list_value', status: 422 });
  });

  it('5. check_intake_draft', async () => {
    const result = await callTool(kam, 'check_intake_draft', { draftId });
    expect(result.isError, textOf(result)).toBeFalsy();
    const draft = body(result);
    expect(draft.readyToSubmit).toBe(false);
    expect((draft.stillMissing as string[]).length).toBeGreaterThan(0);
    expect((draft.fields as { market: string }).market).toBeTruthy();
    // MCP-04: the sources read back with the draft.
    expect((draft.sources as { fieldKey: string }[]).map((s) => s.fieldKey).sort()).toEqual([
      'market',
      'resin',
    ]);
  });

  it('6. attach_to_draft with a small synthetic PDF', async () => {
    const result = await callTool(kam, 'attach_to_draft', {
      draftId,
      path: 'northwind-rfq.pdf',
      kind: 'bid_file',
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(body(result).attached).toMatchObject({
      kind: 'bid_file',
      fileName: 'northwind-rfq.pdf',
    });
    const outside = await callTool(kam, 'attach_to_draft', {
      draftId,
      path: '../store/anything.pdf',
      kind: 'bid_file',
    });
    expect(outside.isError).toBe(true);
  });

  // MCP-06 (D-MCP, 2026-12-09): an assistant reads what its user reads. Before MCP-06 this step asserted
  // the opposite (no figures, `commercialRedacted: true`), MCP-01's stripping, now superseded.
  it("7. get_quote on a seeded quote: the web app's figures, less only the action offers and flags", async () => {
    const list = await asWeb(
      '/api/v1/quotes?stage=FINAL_REVIEW&stage=CUSTOMER_DECISION&stage=COMMIT_HANDOFF&stage=AWARDED&pageSize=40',
    );
    expect(list.status).toBe(200);
    const numbers = QuoteListResponse.parse(await list.json()).items.map((q) => q.quoteNumber);
    let checked = 0;
    for (const quoteNumber of numbers) {
      const web = await (await asWeb(`/api/v1/quotes/${quoteNumber}`)).json();
      if (figurePaths(web).length === 0) continue;
      const result = await callTool(kam, 'get_quote', { quoteNumber });
      expect(result.isError, textOf(result)).toBeFalsy();
      const quote = body(result);
      expect(quote.quoteNumber).toBe(quoteNumber);
      expect(figurePaths(quote), quoteNumber).toEqual(figurePaths(web));
      expect((quote.quoting as { commercialRedacted: boolean }).commercialRedacted).toBe(false);
      // Everything the web app read, less the gate actions and every boolean can* flag (what the user
      // may do, which no tool does).
      const {
        availableActions: _actions,
        blockedDecisions: _blocked,
        ...rest
      } = web as Record<string, unknown>;
      const noFlags = (v: unknown): unknown =>
        Array.isArray(v)
          ? v.map(noFlags)
          : v && typeof v === 'object'
            ? Object.fromEntries(
                Object.entries(v)
                  .filter(([k, c]) => !(/^can[A-Z]/.test(k) && typeof c === 'boolean'))
                  .map(([k, c]) => [k, noFlags(c)]),
              )
            : v;
      expect(quote).toEqual(noFlags(rest));
      if (++checked === 3) break;
    }
    expect(checked, 'the synthetic seed has quotes with figures').toBeGreaterThan(0);
  });

  it('submitting the draft with the same headers is refused: 403 agent_not_allowed', async () => {
    const res = await asAssistant(`/api/v1/quotes/drafts/${draftId}/submit`, { method: 'POST' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('agent_not_allowed');
    // Nor may it discard it or list drafts.
    expect(
      (await asAssistant(`/api/v1/quotes/drafts/${draftId}`, { method: 'DELETE' })).status,
    ).toBe(403);
    expect((await asAssistant('/api/v1/quotes/drafts')).status).toBe(403);
    // The draft is still there, unsubmitted.
    const draft = body(await callTool(kam, 'check_intake_draft', { draftId }));
    expect(draft.draftId).toBe(draftId);
  });

  it('a persona without quote.create is refused by the API, and the tool says so', async () => {
    const leadership = await connect('leadership');
    const result = await callTool(leadership, 'start_intake_draft', {
      fields: { sfOpportunityId: opportunityId },
    });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ status: 403 });
  });

  it('writes nothing but MCP messages to stdout', () => {
    expect(transportErrors).toEqual([]);
  });
});

/** MCP-05: the demo's scripted rehearsal (`pnpm --filter @ccq/mcp demo:rehearse`), on the same API and seed. */
describe('the demo rehearsal on the made-up RFQ', () => {
  it('runs the whole flow: the seeded opportunity, sources, the drawing, and the questions left', async () => {
    const lines: string[] = [];
    const result = await runRehearsal({
      apiUrl: API,
      webUrl: WEB,
      persona: KAM,
      log: (line) => lines.push(line),
    });
    expect(lines).toHaveLength(6);
    expect(result.opportunityName).toContain('Rare Pillbox');
    expect(result.link).toBe(`${WEB}/intake/new?draft=${result.draftId}&at=review`);
    expect(result.attachedFileName).toBe('sample-bottle-drawing.pdf');
    // Every answer the email states carries a source; none is a person's.
    expect(result.sources.length).toBeGreaterThanOrEqual(12);
    expect(result.sources.map((s) => s.fieldKey)).toEqual(
      expect.arrayContaining([
        'market',
        'ship_to',
        'resin',
        'neck',
        'dimensions',
        'est_annual_volume',
      ]),
    );
    // The colour (natural or a stock white in the email) is left for the assistant to ask about. Since
    // FB-48 the colour is asked only once "Colour is added" is ticked, which the email does not say
    // (natural is no colour), so the draft neither sets it nor lists it.
    const items = result.fields.items as {
      colorAdded?: boolean;
      colorType?: string | null;
      heightMm?: number;
    }[];
    expect(items[0]!.colorAdded ?? false).toBe(false);
    expect(items[0]!.colorType ?? null).toBeNull();
    expect(items[0]!.heightMm).toBe(178);
    expect([...result.worthChecking, ...result.stillMissing].join(' ')).not.toContain('color_type');
    // The draft is open, not submitted: what the assistant cannot know is still listed.
    expect(result.readyToSubmit).toBe(false);
    expect(result.stillMissing.join(' ')).toContain('sub_market');
    expect(result.stillMissing.join(' ')).toContain('request_class');
  });
});

describe('pnpm mcp:local refuses to start', () => {
  const start = (env: Record<string, string>) =>
    new Promise<{ status: number | null; stderr: string; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [LAUNCHER], {
        cwd: tmp,
        env: { ...stdioEnv(KAM), ...env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stderr = '';
      let stdout = '';
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.on('exit', (status) => resolve({ status, stderr, stdout }));
    });

  it('for an unknown persona, with a clear message on stderr and nothing on stdout', async () => {
    const run = await start({ QUOTEFLOW_DEV_PERSONA: 'nobody' });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/refused to start: persona "nobody" cannot sign in/);
    expect(run.stdout).toBe('');
  });

  it('for a host that is not local', async () => {
    const run = await start({ QUOTEFLOW_API_URL: 'https://quoteflow.example.com' });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/only against a QuoteFlow on this computer/);
  });
});
