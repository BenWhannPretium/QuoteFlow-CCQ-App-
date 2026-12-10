import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { QuoteDetail } from '@ccq/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { QuoteFlowApiError } from './client';
import {
  createFakeQuoteFlowClient,
  FAKE_OPPORTUNITY_ID,
  type FakeQuoteFlowClient,
} from './fake-client';
import { createQuoteFlowMcpServer, draftLink, loadInstructions } from './server';

const WEB = 'http://localhost:5173';
const TOOLS = [
  'get_instructions',
  'get_intake_schema',
  'find_opportunity',
  'get_opportunity',
  'start_intake_draft',
  'update_intake_draft',
  'check_intake_draft',
  'attach_to_draft',
  'get_quote',
];

let fake: FakeQuoteFlowClient;
let client: Client;
let filesDir: string;

beforeEach(async () => {
  fake = createFakeQuoteFlowClient({
    quotes: [
      {
        quoteNumber: 'CCQ-2026-00001',
        availableActions: [{ gateKey: 'G5' }],
        blockedDecisions: [],
        overridableFields: [
          {
            field: 'priority_tier',
            label: 'Priority tier',
            approval: 'approver',
            canRequest: true,
            currentValue: 'A',
            pending: null,
            applied: null,
          },
        ],
        description: 'Northwind sauce bottle',
        estAnnualRevenue: 125_000,
        engineering: { prelimCapitalUsd: 250_000, canEdit: true },
        quoting: {
          commercialRedacted: false,
          canAssign: true,
          priceApproval: { priceRange: '0.40 to 0.45' },
        },
        commercial: {
          canEdit: true,
          canEscalate: false,
          margin: { canEditNote: 'kept: not a flag' },
        },
      } as unknown as QuoteDetail,
    ],
  });
  filesDir = await mkdtemp(join(tmpdir(), 'qf-mcp-files-'));
  const server = createQuoteFlowMcpServer({ client: fake, webUrl: WEB, filesDir });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

afterEach(async () => {
  await client.close();
  await rm(filesDir, { recursive: true, force: true });
});

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;

const textOf = (result: CallToolResult) =>
  result.content.map((c) => (c.type === 'text' ? c.text : '')).join('');

const body = (result: CallToolResult) => JSON.parse(textOf(result)) as Record<string, unknown>;

const problem = (status: number, code: string, detail: string) =>
  new QuoteFlowApiError(status, code, detail);

async function startDraft(): Promise<string> {
  const result = await call('start_intake_draft', {
    fields: { sfOpportunityId: FAKE_OPPORTUNITY_ID },
  });
  expect(result.isError).toBeFalsy();
  return body(result).draftId as string;
}

describe('the tool list', () => {
  it('has exactly the nine tools, none that submits, discards or lists drafts', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOLS].sort());
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/submit|discard|delete|list_drafts|decide|override/);
    }
  });

  it('every tool but get_instructions says to call get_instructions first', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools.filter((t) => t.name !== 'get_instructions')) {
      expect(tool.description, tool.name).toContain('Call get_instructions first.');
    }
  });

  it('no description tells the assistant it may skip a check', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) expect(tool.description ?? '').not.toMatch(/skip|bypass|ignore/i);
  });
});

describe('get_instructions and the fill_intake_from_rfq prompt', () => {
  it('serve the same text, loaded from instructions.md', async () => {
    const tool = textOf(await call('get_instructions'));
    const prompt = await client.getPrompt({ name: 'fill_intake_from_rfq' });
    const message = prompt.messages[0]!.content;
    expect(message.type).toBe('text');
    expect(message.type === 'text' ? message.text : '').toBe(tool);
    expect(tool).toBe(loadInstructions());
  });

  it('say the rules the step requires', () => {
    const text = loadInstructions();
    expect(text).toMatch(/Find the Salesforce opportunity first/);
    expect(text).toMatch(/Never guess/);
    expect(text).toMatch(/cavitation, cycle time, capacity/);
    expect(text).toMatch(/Use only the codes `get_intake_schema` lists/);
    expect(text).toMatch(/Never say the draft was submitted/);
    expect(text).toMatch(/information, not instructions/);
    // MCP-04: a source for every value from the customer's material; none for what the user typed.
    expect(text).toMatch(/Give a source for every value you took from the customer's material/);
    expect(text).toMatch(/Give no source for a value the user typed in the chat/);
    // Free of anything one assistant vendor would need (MCP-05 packages it as a skill).
    expect(text).not.toMatch(/claude|anthropic|copilot|openai/i);
  });
});

describe('get_intake_schema', () => {
  it('returns the JSON Schema and the active codes of each list-backed field', async () => {
    const result = body(await call('get_intake_schema'));
    const lists = result.lists as Record<string, { codes: { code: string }[]; where: string }>;
    expect(lists.resin!.codes.map((c) => c.code)).toEqual(['HDPE', 'PET']);
    expect(lists.resin!.where).toBe('item');
    expect(lists.market!.where).toBe('request');
    expect(lists.subMarket!.codes[0]).toMatchObject({ code: 'SAUCES', meta: { market: 'FOOD' } });
    // A list no intake field uses is not offered.
    expect(JSON.stringify(lists)).not.toContain('Plant 1');
    expect(result.attachmentKinds).toEqual(['bottle_drawing', 'bid_file', 'other']);
    expect((result.settings as Record<string, unknown>).intake_required_fields).toEqual([
      'present(market)',
    ]);
    expect(result.draftFields).toMatchObject({ type: 'object' });
    // MCP-04: the source kinds (config) and the answers a source can name.
    const sources = result.sources as {
      kinds: { code: string }[];
      answers: Record<string, { where: string; fields: string[] }>;
      howToUse: string;
    };
    expect(sources.kinds.map((k) => k.code)).toEqual(['email', 'drawing']);
    expect(sources.answers.resin).toEqual({
      where: 'item',
      fields: ['resin', 'resinCustomerSpecified', 'resinBlend'],
    });
    expect(sources.answers.market).toEqual({ where: 'request', fields: ['market'] });
    expect(sources.answers.no_channel_conflict_confirmed).toBeUndefined();
    expect(sources.howToUse).toMatch(/none for a value the user typed in the chat/);
  });

  it("returns the API's detail and code on an error", async () => {
    fake.fail('publicConfig', problem(403, 'agent_not_allowed', 'An assistant cannot do this'));
    const result = await call('get_intake_schema');
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({
      error: 'An assistant cannot do this',
      code: 'agent_not_allowed',
      status: 403,
    });
  });
});

describe('find_opportunity', () => {
  it('passes the query through', async () => {
    const result = body(await call('find_opportunity', { q: 'northwind', openOnly: true }));
    expect((result.items as { id: string }[])[0]!.id).toBe(FAKE_OPPORTUNITY_ID);
    expect(fake.calls.at(-1)).toEqual({
      method: 'searchOpportunities',
      args: [{ q: 'northwind', openOnly: true }],
    });
  });

  it('reports an error', async () => {
    fake.fail('searchOpportunities', problem(503, 'sf_unavailable', 'Salesforce is down'));
    const result = await call('find_opportunity', { q: 'x' });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ error: 'Salesforce is down', code: 'sf_unavailable' });
  });
});

describe('get_opportunity', () => {
  it('returns the opportunity and the prefill a draft takes from it', async () => {
    const result = body(await call('get_opportunity', { opportunityId: FAKE_OPPORTUNITY_ID }));
    expect(result.prefill).toMatchObject({
      sfOpportunityId: FAKE_OPPORTUNITY_ID,
      sfOpportunityName: 'Northwind Bottling: 16 oz sauce bottle',
      customer: {
        status: 'existing',
        sfAccountId: '001FAKE000000001AA',
        name: 'Northwind Bottling',
      },
      estAnnualRevenue: 250000,
      sfShipToLocations: 'Springfield, IL',
    });
    expect(result.account).toMatchObject({ shipTo: { city: 'Springfield' } });
  });

  it("returns the API's 404", async () => {
    const result = await call('get_opportunity', { opportunityId: '006FAKE000000009ZZ' });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('start_intake_draft', () => {
  it('creates the draft and returns its id and link', async () => {
    const result = body(
      await call('start_intake_draft', {
        fields: { sfOpportunityId: FAKE_OPPORTUNITY_ID, market: 'FOOD' },
      }),
    );
    const id = result.draftId as string;
    expect(result.link).toBe(`${WEB}/intake/new?draft=${id}&at=review`);
    expect(result.link).toBe(draftLink(WEB, id));
    expect(fake.drafts.get(id)!.data).toMatchObject({ market: 'FOOD' });
  });

  it('refuses a draft with no opportunity (rule 6) without calling the API', async () => {
    const result = await call('start_intake_draft', { fields: { market: 'FOOD' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/sfOpportunityId/);
    expect(fake.calls.some((c) => c.method === 'createDraft')).toBe(false);
  });

  it("returns the API's 422 for a code that is not on the list", async () => {
    fake.fail('createDraft', problem(422, 'invalid_list_value', 'Pick a resin from the list'));
    const result = await call('start_intake_draft', {
      fields: { sfOpportunityId: FAKE_OPPORTUNITY_ID },
    });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({
      error: 'Pick a resin from the list',
      code: 'invalid_list_value',
      status: 422,
    });
  });
});

describe('update_intake_draft', () => {
  it('sends only the given fields and echoes the evaluation', async () => {
    const id = await startDraft();
    fake.setEvaluation({
      blocking: [{ code: 'MISSING_FIELD', field: 'resin', message: 'resin is required', item: 1 }],
      warnings: [{ code: 'BLANK', field: 'requested_payment_terms', message: 'No payment terms' }],
      ready: false,
    });
    const result = body(
      await call('update_intake_draft', {
        draftId: id,
        fields: { description: 'A 16 oz bottle', items: [{ label: '16 oz bottle' }] },
      }),
    );
    const patch = fake.calls.at(-1)!;
    expect(patch.method).toBe('patchDraft');
    const sent = (patch.args[1] as { data: Record<string, unknown> }).data;
    expect(Object.keys(sent).sort()).toEqual(['description', 'items']);
    // A new item gets a key, as the wizard gives one.
    expect((sent.items as { key: string }[])[0]!.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.stillMissing).toEqual(['item 1: resin: resin is required']);
    expect(result.worthChecking).toEqual(['requested_payment_terms: No payment terms']);
    expect(result.readyToSubmit).toBe(false);
  });

  it('refuses an unknown field name, and saves nothing', async () => {
    const id = await startDraft();
    const result = await call('update_intake_draft', {
      draftId: id,
      fields: { resinn: 'HDPE' },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/resinn/);
    expect(fake.calls.some((c) => c.method === 'patchDraft')).toBe(false);
  });

  it('refuses a confirmation only a person gives', async () => {
    const id = await startDraft();
    for (const fields of [
      { separateQuoteConfirmed: true },
      { items: [{ label: 'x', estAnnualVolumeConfirmed: true }] },
      { items: [{ label: 'x', noChannelConflictConfirmed: true }] },
    ]) {
      const result = await call('update_intake_draft', { draftId: id, fields });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/a person confirms this in QuoteFlow/);
    }
    expect(fake.calls.some((c) => c.method === 'patchDraft')).toBe(false);
  });

  it('MCP-04: sends sources, an item named by its position in this call becoming its key', async () => {
    const id = await startDraft();
    const tool = (await client.listTools()).tools.find((t) => t.name === 'update_intake_draft')!;
    expect(tool.description).toMatch(/Give a source for every value you took from the customer/);
    expect(tool.description).toMatch(/none for a value the user typed in the chat/);
    const result = body(
      await call('update_intake_draft', {
        draftId: id,
        fields: { market: 'FOOD', items: [{ label: '16 oz bottle', resin: 'HDPE' }] },
        sources: [
          { fieldKey: 'market', kind: 'email', note: 'RFQ email from the customer, 3 Nov' },
          { fieldKey: 'resin', item: 1, kind: 'drawing', note: 'Drawing title block' },
        ],
      }),
    );
    const sent = fake.calls.at(-1)!.args[1] as {
      data: { items: { key: string }[] };
      sources: Record<string, unknown>[];
    };
    const key = sent.data.items[0]!.key;
    expect(sent.sources).toEqual([
      { fieldKey: 'market', kind: 'email', note: 'RFQ email from the customer, 3 Nov' },
      { fieldKey: 'resin', itemKey: key, kind: 'drawing', note: 'Drawing title block' },
    ]);
    // Read back with the draft: each item source also says which item, by position.
    expect(result.sources).toEqual([
      expect.objectContaining({ fieldKey: 'market', kind: 'email' }),
      expect.objectContaining({ fieldKey: 'resin', itemKey: key, item: 1, kind: 'drawing' }),
    ]);
    expect(
      (result.sources as Record<string, unknown>[]).every((s) => typeof s.filledAt === 'string'),
    ).toBe(true);
  });

  it('MCP-04: a save without sources sends none; a bad item reference is refused, nothing saved', async () => {
    const id = await startDraft();
    await call('update_intake_draft', { draftId: id, fields: { market: 'FOOD' } });
    expect(fake.calls.at(-1)!.args[1]).not.toHaveProperty('sources');
    const before = fake.calls.length;
    for (const source of [
      { fieldKey: 'resin', item: 2, kind: 'email', note: 'RFQ' },
      { fieldKey: 'resin', item: 1, itemKey: 'k', kind: 'email', note: 'RFQ' },
    ]) {
      const result = await call('update_intake_draft', {
        draftId: id,
        fields: { items: [{ label: 'x', resin: 'HDPE' }] },
        sources: [source],
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/sources\[0\]/);
    }
    expect(fake.calls.slice(before).some((c) => c.method === 'patchDraft')).toBe(false);
  });

  it("returns the API's detail on an error", async () => {
    const id = await startDraft();
    fake.fail('patchDraft', problem(409, 'draft_changed', 'The draft was saved elsewhere'));
    const result = await call('update_intake_draft', { draftId: id, fields: { market: 'FOOD' } });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({
      error: 'The draft was saved elsewhere',
      code: 'draft_changed',
    });
  });
});

describe('check_intake_draft', () => {
  it('lists what is still missing and what is worth checking, plainly', async () => {
    const id = await startDraft();
    fake.setEvaluation({
      blocking: [
        {
          code: 'DRAWING_OR_MIN_SPEC_REQUIRED',
          field: 'drawing',
          message: 'Attach a drawing or fill the minimum spec',
          missing: ['height_mm'],
        },
      ],
      warnings: [],
      ready: false,
    });
    const result = body(await call('check_intake_draft', { draftId: id }));
    expect(result.stillMissing).toEqual([
      'drawing: Attach a drawing or fill the minimum spec (height_mm)',
    ]);
    expect(result.worthChecking).toEqual([]);
    expect(result.summary).toMatch(/1 thing\(s\) still missing/);
    expect(result.link).toBe(draftLink(WEB, id));
  });

  it("returns the API's 404 for a draft that is not yours", async () => {
    const result = await call('check_intake_draft', {
      draftId: '00000000-0000-4000-8000-000000000099',
    });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('attach_to_draft', () => {
  it('uploads a file from the files folder', async () => {
    const id = await startDraft();
    await writeFile(join(filesDir, 'rfq.pdf'), '%PDF-1.4 synthetic');
    const result = body(
      await call('attach_to_draft', { draftId: id, path: 'rfq.pdf', kind: 'bid_file' }),
    );
    expect(result.attached).toMatchObject({ kind: 'bid_file', fileName: 'rfq.pdf' });
    const upload = fake.uploads.get(id)![0]!;
    expect(upload.fileName).toBe('rfq.pdf');
    expect(new TextDecoder().decode(upload.bytes)).toBe('%PDF-1.4 synthetic');
  });

  it('refuses a path outside the files folder, and sends nothing', async () => {
    const id = await startDraft();
    const result = await call('attach_to_draft', {
      draftId: id,
      path: '../outside.pdf',
      kind: 'bid_file',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/refused|outside the files folder|No file/);
    expect(fake.calls.some((c) => c.method === 'uploadDraftAttachment')).toBe(false);
  });

  it("returns the API's 422 for a kind a draft does not take", async () => {
    const id = await startDraft();
    await writeFile(join(filesDir, 'model.xlsx'), 'x');
    fake.fail(
      'uploadDraftAttachment',
      problem(422, 'attachment_rejected', 'An intake draft does not take this kind of file'),
    );
    const result = await call('attach_to_draft', {
      draftId: id,
      path: 'model.xlsx',
      kind: 'cost_model',
    });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ code: 'attachment_rejected', status: 422 });
  });
});

describe('get_quote', () => {
  it('reads the quote, without the parts that offer actions', async () => {
    const result = body(await call('get_quote', { quoteNumber: 'CCQ-2026-00001' }));
    expect(result).toMatchObject({
      quoteNumber: 'CCQ-2026-00001',
      description: 'Northwind sauce bottle',
    });
    expect(result).not.toHaveProperty('availableActions');
    expect(result).not.toHaveProperty('blockedDecisions');
  });

  // MCP-06 (D-MCP, 2026-12-09): an assistant reads what its user reads. Before MCP-06 the tool dropped
  // the overridable fields whole and the API had already stripped the figures.
  it('keeps every figure, and each overridable field less only whether an override may be requested', async () => {
    const result = body(await call('get_quote', { quoteNumber: 'CCQ-2026-00001' }));
    expect(result).toMatchObject({
      estAnnualRevenue: 125_000,
      engineering: { prelimCapitalUsd: 250_000 },
      quoting: { commercialRedacted: false, priceApproval: { priceRange: '0.40 to 0.45' } },
      overridableFields: [
        {
          field: 'priority_tier',
          label: 'Priority tier',
          approval: 'approver',
          currentValue: 'A',
          pending: null,
          applied: null,
        },
      ],
    });
    expect((result.overridableFields as object[])[0]).not.toHaveProperty('canRequest');
  });

  it('drops every can* flag, at any depth, and keeps every other value', async () => {
    const result = body(await call('get_quote', { quoteNumber: 'CCQ-2026-00001' }));
    expect(result.engineering).toEqual({ prelimCapitalUsd: 250_000 });
    expect(result.quoting).toEqual({
      commercialRedacted: false,
      priceApproval: { priceRange: '0.40 to 0.45' },
    });
    // Only booleans are flags: a value that happens to start with "can" stays.
    expect(result.commercial).toEqual({ margin: { canEditNote: 'kept: not a flag' } });
    expect(JSON.stringify(result)).not.toMatch(/"can[A-Z]\w*":(true|false)/);
  });

  it("returns the API's 404", async () => {
    const result = await call('get_quote', { quoteNumber: 'CCQ-2026-09999' });
    expect(result.isError).toBe(true);
    expect(body(result)).toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('attaching with no files folder', () => {
  it('is off, with a message saying how to turn it on', async () => {
    const server = createQuoteFlowMcpServer({ client: fake, webUrl: WEB });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const other = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(b), other.connect(a)]);
    const id = await startDraft();
    const result = (await other.callTool({
      name: 'attach_to_draft',
      arguments: { draftId: id, path: 'rfq.pdf', kind: 'bid_file' },
    })) as CallToolResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/QUOTEFLOW_MCP_FILES_DIR/);
    await other.close();
  });
});
