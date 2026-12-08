/* eslint-disable no-console -- a command-line script: its output is its job */
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/**
 * MCP-05: the demo's scripted rehearsal (`pnpm --filter @ccq/mcp demo:rehearse`).
 *
 * A fixed script, not an AI. It starts the stdio server the way Claude Desktop does (`node
 * quoteflow-mcp.mjs`, a KAM persona, `QUOTEFLOW_MCP_FILES_DIR` set to `demo/files`) and calls the tools in
 * the order `instructions.md` gives, with the values `files/rfq-email.txt` states and a source for each.
 * It proves the flow and the demo data line up (the seeded opportunity, the list codes, the drawing's
 * type), so a live demo with an assistant does not fail on the data. It never submits (it cannot).
 *
 * Environment: `QUOTEFLOW_API_URL` (default `http://localhost:3000`), `QUOTEFLOW_WEB_URL` (default
 * `http://localhost:5173`), `QUOTEFLOW_DEV_PERSONA` (default `kam`).
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const LAUNCHER = fileURLToPath(new URL('../quoteflow-mcp.mjs', import.meta.url));
export const DEMO_FILES_DIR = fileURLToPath(new URL('./files/', import.meta.url));

/** The seeded opportunity the email refers to (`packages/db/seeds/synthetic`, the same on every machine). */
export const DEMO_OPPORTUNITY_NAME = 'Rare Pillbox';
export const DEMO_DRAWING = 'sample-bottle-drawing.pdf';

/** Where the email says each value is, for the sources. The same words a person would use. */
const EMAIL = 'RFQ email from the customer, 7 Dec';
const DRAWING = 'Drawing title block (sample-bottle-drawing.pdf)';

/**
 * What `files/rfq-email.txt` states, as the fields of the draft. `demo.test.ts` checks every number and
 * date here against the email. The colour is left out on purpose: the email names two shades, so the
 * assistant must ask. The cycle time is not a field of the intake; Engineering sets it.
 */
export const EMAIL_VALUES = {
  market: 'NUTRITION_WELLNESS',
  shipTo: { city: 'Lake Reagan', state: 'IA', country: 'US' },
  quoteNeededBy: '2027-04-30',
  item: {
    label: '16 oz square bottle',
    productFamily: 'BOTTLE',
    containerSize: '16 oz',
    resin: 'HDPE',
    pcrLevel: '30',
    additive: 'NONE',
    neckDiameter: '28',
    neckFinishType: '410',
    neckSpecialFeature: 'CT',
    labelsPurchasedBy: 'CUSTOMER',
    heightMm: 178,
    widthOrDiameterMm: 62,
    depthMm: 62,
    gramWeightG: 28,
    estAnnualVolume: 1_576_000,
    productNeededBy: '2027-09-15',
  },
} as const;

/** The codes the values use, by list field: checked against `get_intake_schema` so a changed list is named. */
const CODE_CHECKS: [field: string, code: string][] = [
  ['market', EMAIL_VALUES.market],
  ['productFamily', EMAIL_VALUES.item.productFamily],
  ['resin', EMAIL_VALUES.item.resin],
  ['pcrLevel', EMAIL_VALUES.item.pcrLevel],
  ['additive', EMAIL_VALUES.item.additive],
  ['neckDiameter', EMAIL_VALUES.item.neckDiameter],
  ['neckFinishType', EMAIL_VALUES.item.neckFinishType],
  ['neckSpecialFeature', EMAIL_VALUES.item.neckSpecialFeature],
  ['labelsPurchasedBy', EMAIL_VALUES.item.labelsPurchasedBy],
];

export interface RehearsalOptions {
  apiUrl: string;
  webUrl: string;
  persona: string;
  /** Defaults to `demo/files`. */
  filesDir?: string;
  /** One line per step, as it happens. Defaults to nothing. */
  log?: (line: string) => void;
}

export interface RehearsalResult {
  draftId: string;
  link: string;
  opportunityId: string;
  opportunityName: string;
  /** What `check_intake_draft` still lists as missing, and as worth checking. */
  stillMissing: string[];
  worthChecking: string[];
  readyToSubmit: boolean;
  /** The draft's fields, as `check_intake_draft` returns them. */
  fields: Record<string, unknown>;
  /** The sources the draft holds, as `check_intake_draft` returns them. */
  sources: { fieldKey: string; kind: string; note: string; item?: number }[];
  attachedFileName: string;
  instructionsChars: number;
}

class RehearsalError extends Error {
  constructor(step: string, detail: string) {
    super(`step "${step}" failed: ${detail}`);
    this.name = 'RehearsalError';
  }
}

const textOf = (r: CallToolResult) =>
  r.content.map((c) => (c.type === 'text' ? c.text : '')).join('');

/** Calls a tool and returns its JSON (or the instructions text), or fails the step with the tool's own words. */
async function call(
  client: Client,
  step: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  if (result.isError) throw new RehearsalError(step, textOf(result));
  return textOf(result);
}
const callJson = async (
  client: Client,
  step: string,
  name: string,
  args?: Record<string, unknown>,
) => JSON.parse(await call(client, step, name, args)) as Record<string, unknown>;

export async function runRehearsal(options: RehearsalOptions): Promise<RehearsalResult> {
  const log = options.log ?? (() => undefined);
  const env = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [LAUNCHER],
    cwd: HERE,
    env: {
      ...env,
      QUOTEFLOW_API_URL: options.apiUrl,
      QUOTEFLOW_WEB_URL: options.webUrl,
      QUOTEFLOW_DEV_PERSONA: options.persona,
      QUOTEFLOW_MCP_FILES_DIR: options.filesDir ?? DEMO_FILES_DIR,
    },
    stderr: 'pipe',
  });
  let refusal = '';
  transport.stderr?.on('data', (d: Buffer) => (refusal += d.toString()));
  const client = new Client({ name: 'quoteflow-demo-rehearsal', version: '0' });
  try {
    try {
      await client.connect(transport);
    } catch (err) {
      // The server's guard writes why it refused to stderr and exits.
      throw new RehearsalError(
        'start the server',
        `${refusal.trim() || (err instanceof Error ? err.message : String(err))}`,
      );
    }

    // 1. get_instructions
    const instructions = await call(client, 'get_instructions', 'get_instructions');
    log(`1. get_instructions: ${instructions.length} characters of working instructions`);

    // 2. find_opportunity
    const found = await callJson(client, 'find_opportunity', 'find_opportunity', {
      q: DEMO_OPPORTUNITY_NAME,
    });
    const matches = (found.items as { id: string; name: string }[]).filter((o) =>
      o.name.includes(DEMO_OPPORTUNITY_NAME),
    );
    if (matches.length !== 1) {
      throw new RehearsalError(
        'find_opportunity',
        `expected one opportunity named "${DEMO_OPPORTUNITY_NAME}" in the synthetic seed, found ${matches.length}. Is the database seeded with \`pnpm db:seed --synthetic\`?`,
      );
    }
    const opportunity = matches[0]!;
    log(`2. find_opportunity "${DEMO_OPPORTUNITY_NAME}": ${opportunity.name} (${opportunity.id})`);

    // 3. get_opportunity, then start_intake_draft with its prefill unchanged.
    const detail = await callJson(client, 'get_opportunity', 'get_opportunity', {
      opportunityId: opportunity.id,
    });
    const started = await callJson(client, 'start_intake_draft', 'start_intake_draft', {
      fields: detail.prefill,
    });
    const draftId = started.draftId as string;
    const link = started.link as string;
    log(`3. start_intake_draft: draft ${draftId}`);

    // The codes this script uses must still be on the lists (they are config).
    const schema = await callJson(client, 'get_intake_schema', 'get_intake_schema');
    const lists = schema.lists as Record<string, { codes: { code: string }[] }>;
    const kinds = (schema.sources as { kinds: { code: string }[] }).kinds.map((k) => k.code);
    for (const [field, code] of CODE_CHECKS) {
      if (!lists[field]?.codes.some((c) => c.code === code)) {
        throw new RehearsalError(
          'get_intake_schema',
          `the list for "${field}" no longer has the code "${code}" this script uses; update EMAIL_VALUES in demo/rehearse.ts`,
        );
      }
    }
    for (const kind of ['email', 'drawing']) {
      if (!kinds.includes(kind)) {
        throw new RehearsalError('get_intake_schema', `no source kind "${kind}" in sources.kinds`);
      }
    }

    // 4. update_intake_draft: the values the email states, each with a source. Not the colour (two
    // shades) and no cycle time (not in the email, not a field).
    const v = EMAIL_VALUES;
    const updated = await callJson(client, 'update_intake_draft', 'update_intake_draft', {
      draftId,
      fields: {
        market: v.market,
        shipTo: v.shipTo,
        quoteNeededBy: v.quoteNeededBy,
        items: [v.item],
      },
      sources: [
        { fieldKey: 'market', kind: 'email', note: `${EMAIL}: a nutritional-supplement customer` },
        { fieldKey: 'ship_to', kind: 'email', note: `${EMAIL}: ship to the filling plant` },
        { fieldKey: 'quote_needed_by', kind: 'email', note: `${EMAIL}: quote by 30 April 2027` },
        { fieldKey: 'product_family', item: 1, kind: 'email', note: `${EMAIL}: a 16 oz bottle` },
        { fieldKey: 'resin', item: 1, kind: 'email', note: `${EMAIL}: HDPE, no grade named` },
        { fieldKey: 'pcr_level', item: 1, kind: 'email', note: `${EMAIL}: 30% recycled content` },
        { fieldKey: 'additive', item: 1, kind: 'email', note: `${EMAIL}: no additives` },
        {
          fieldKey: 'neck',
          item: 1,
          kind: 'drawing',
          note: `${DRAWING}: 28-410, continuous thread`,
        },
        {
          fieldKey: 'labels_purchased_by',
          item: 1,
          kind: 'email',
          note: `${EMAIL}: customer labels`,
        },
        {
          fieldKey: 'dimensions',
          item: 1,
          kind: 'drawing',
          note: `${DRAWING}: 178 x 62 x 62 mm, 28 g`,
        },
        {
          fieldKey: 'est_annual_volume',
          item: 1,
          kind: 'email',
          note: `${EMAIL}: 1,576,000 a year`,
        },
        {
          fieldKey: 'product_needed_by',
          item: 1,
          kind: 'email',
          note: `${EMAIL}: first bottles 15 Sep 2027`,
        },
      ],
    });
    const filled = ((updated.sources as unknown[]) ?? []).length;
    log(`4. update_intake_draft: ${filled} answers filled, each with a source`);

    // 5. attach_to_draft: the drawing.
    const attached = await callJson(client, 'attach_to_draft', 'attach_to_draft', {
      draftId,
      path: DEMO_DRAWING,
      kind: 'bottle_drawing',
      note: 'Sample drawing from the RFQ',
    });
    const attachedFileName = (attached.attached as { fileName: string }).fileName;
    log(`5. attach_to_draft: ${attachedFileName} as a bottle drawing`);

    // 6. check_intake_draft
    const checked = await callJson(client, 'check_intake_draft', 'check_intake_draft', { draftId });
    const stillMissing = (checked.stillMissing as string[]) ?? [];
    const worthChecking = (checked.worthChecking as string[]) ?? [];
    const sources = (checked.sources as RehearsalResult['sources']) ?? [];
    log(
      `6. check_intake_draft: ${stillMissing.length} still missing, ${worthChecking.length} worth checking`,
    );

    return {
      draftId,
      link,
      opportunityId: opportunity.id,
      opportunityName: opportunity.name,
      stillMissing,
      worthChecking,
      readyToSubmit: checked.readyToSubmit === true,
      fields: (checked.fields as Record<string, unknown>) ?? {},
      sources,
      attachedFileName,
      instructionsChars: instructions.length,
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Today in US Central (Pretium HQ), as YYYY-MM-DD: the day the intake's date rule uses. */
export const todayInCentral = (now = new Date()): string =>
  now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

async function main(): Promise<void> {
  const apiUrl = process.env.QUOTEFLOW_API_URL?.trim() || 'http://localhost:3000';
  const webUrl = process.env.QUOTEFLOW_WEB_URL?.trim() || 'http://localhost:5173';
  const persona = process.env.QUOTEFLOW_DEV_PERSONA?.trim() || 'kam';
  console.log(`Rehearsal: ${apiUrl} as ${persona}, files from ${DEMO_FILES_DIR}`);
  const result = await runRehearsal({ apiUrl, webUrl, persona, log: (line) => console.log(line) });
  if (EMAIL_VALUES.quoteNeededBy <= todayInCentral()) {
    console.warn(
      `
WARNING: the email's "quote needed by" date (${EMAIL_VALUES.quoteNeededBy}) is on or before today (US Central). The check will list "Quote needed by must be after today" and the submit is refused until the date is changed: edit the date in files/rfq-email.txt and in EMAIL_VALUES (demo/rehearse.ts).`,
    );
  }
  console.log('');
  console.log(`Draft link:    ${result.link}`);
  console.log(`Ready to submit: ${result.readyToSubmit ? 'yes' : 'no'}`);
  console.log('Still missing (ask the user):');
  for (const m of result.stillMissing) console.log(`  - ${m}`);
  if (result.stillMissing.length === 0) console.log('  (nothing)');
  console.log('Worth checking:');
  for (const m of result.worthChecking) console.log(`  - ${m}`);
  if (result.worthChecking.length === 0) console.log('  (nothing)');
  console.log('');
  console.log(
    'Left empty on purpose: the colour (the email names two shades) and anything the email does not say.',
  );
  console.log('Nothing was submitted: a person reviews and submits the draft in QuoteFlow.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
