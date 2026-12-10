import { readFileSync } from 'node:fs';

import {
  AttachmentKindSchema,
  QuoteNumberParams,
  SfOpportunityIdParams,
  type IntakeDraft,
  type IntakeIssue,
  type QuoteDetail,
} from '@ccq/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { isQuoteFlowApiError, type QuoteFlowClient } from './client';
import { FileRefusedError, readFileInside } from './files';
import {
  FieldsRefusedError,
  intakeSchemaView,
  parseAssistantFields,
  resolveSources,
  SourceArg,
} from './intake-schema';
import { prefillFromOpportunity } from './opportunity';

/** The working instructions: `get_instructions` and the `fill_intake_from_rfq` prompt serve this text. */
export function loadInstructions(): string {
  return readFileSync(new URL('./instructions.md', import.meta.url), 'utf8');
}

export const SERVER_NAME = 'quoteflow-local';
/** MCP-07: the hosted server's name (`POST /mcp` on the API, Claude's custom connector). */
export const HOSTED_SERVER_NAME = 'quoteflow';

const FIRST = 'Call get_instructions first.';

/** What the client shows the model on `initialize` (the MCP `instructions`), for the local server. */
export const LOCAL_INITIALIZE_INSTRUCTIONS = `QuoteFlow intake drafts on local synthetic data. ${FIRST}`;
/**
 * MCP-07: the same for the hosted server. Never "synthetic": the test site runs on production Salesforce
 * data (D-23), and the assistant works on whatever its signed-in user can read.
 */
export const HOSTED_INITIALIZE_INSTRUCTIONS = `QuoteFlow intake drafts on the signed-in user's QuoteFlow data. You only prepare drafts; a person reviews and submits them in QuoteFlow. ${FIRST}`;

export interface ServerOptions {
  client: QuoteFlowClient;
  /** The web app's origin, for the draft link (`QUOTEFLOW_WEB_URL`; hosted: `APP_BASE_URL`). */
  webUrl: string;
  /** `QUOTEFLOW_MCP_FILES_DIR`: the only folder `attach_to_draft` reads; unset turns attaching off. */
  filesDir?: string | undefined;
  /** Defaults to `instructions.md`. */
  instructions?: string;
  /** MCP-07: defaults to the local server's name (`quoteflow-local`). */
  name?: string;
  /** MCP-07: the `initialize` instructions; defaults to the local wording. */
  initializeInstructions?: string;
  /**
   * MCP-07: register `attach_to_draft` (default true). The hosted server passes false: it has no files
   * folder, and taking a file from the chat would be a new argument (a question for Ben), so the user
   * attaches the file in QuoteFlow.
   */
  attach?: boolean;
}

/** The draft's review page in the web app: the wizard opens it at its review step. */
export const draftLink = (webUrl: string, id: string): string => {
  const url = new URL('/intake/new', webUrl);
  url.searchParams.set('draft', id);
  url.searchParams.set('at', 'review');
  return url.toString();
};

const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

const failure = (value: Record<string, unknown>): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

/**
 * Runs a tool's work and turns every refusal into a tool result marked as an error, so the assistant can
 * tell the user: the API's problem+json `detail` and `code`, or why this server refused the input.
 */
async function run(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (err) {
    if (isQuoteFlowApiError(err)) {
      return failure({
        error: err.detail,
        code: err.code,
        status: err.status,
        ...(err.errors?.length ? { errors: err.errors } : {}),
      });
    }
    if (err instanceof FieldsRefusedError) {
      return failure({
        error: 'Some fields were refused; nothing was saved.',
        problems: err.problems,
      });
    }
    if (err instanceof FileRefusedError) return failure({ error: err.message });
    throw err;
  }
}

const issueLine = (i: IntakeIssue) =>
  `${i.item ? `item ${i.item}: ` : ''}${i.field}: ${i.message}${i.missing?.length ? ` (${i.missing.join(', ')})` : ''}`;

/** The draft and what its check says, plainly. */
function draftView(webUrl: string, draft: IntakeDraft) {
  const { blocking, warnings, ready } = draft.evaluation;
  return {
    draftId: draft.id,
    link: draftLink(webUrl, draft.id),
    readyToSubmit: ready,
    summary: ready
      ? 'Nothing is missing. A person reviews and submits it in QuoteFlow.'
      : `${blocking.length} thing(s) still missing before it can be submitted.`,
    stillMissing: blocking.map(issueLine),
    worthChecking: warnings.map(issueLine),
    issues: { blocking, warnings },
    fields: draft.data,
    // MCP-04: the answers you filled with a source that no person has changed since.
    sources: draft.sources.map((s) => {
      const item = s.itemKey ? (draft.data.items ?? []).findIndex((i) => i.key === s.itemKey) : -1;
      return {
        fieldKey: s.fieldKey,
        ...(s.itemKey ? { itemKey: s.itemKey, ...(item >= 0 ? { item: item + 1 } : {}) } : {}),
        kind: s.kind,
        note: s.note,
        filledAt: s.filledAt,
      };
    }),
    updatedAt: draft.updatedAt,
  };
}

/** A flag that says what the user may do (`canEdit`, `canEscalate`, `canRequest`…), not data. */
const ACTION_FLAG = /^can[A-Z]/;

/** `value` without any `can*` boolean flag, at any depth. Every other value is kept as it is. */
function withoutActionFlags(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutActionFlags);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, v]) => !(ACTION_FLAG.test(key) && typeof v === 'boolean'))
      .map(([key, v]) => [key, withoutActionFlags(v)]),
  );
}

/**
 * The quote as `get_quote` returns it: everything the API returns the user (MCP-06: an assistant reads
 * what its user reads, figures included), less what only offers an action no tool has: the gate actions
 * (`availableActions`, `blockedDecisions`) and every `can*` flag (`commercial.canEdit`,
 * `overridableFields[].canRequest`, `quoting.canAssign`…), at any depth. Every value stays, the
 * overridable fields' values and any pending or applied override included.
 */
function quoteView(quote: QuoteDetail): Record<string, unknown> {
  const { availableActions: _actions, blockedDecisions: _blocked, ...rest } = quote;
  return withoutActionFlags(rest) as Record<string, unknown>;
}

const FieldsArg = z
  .record(z.string(), z.unknown())
  .describe(
    'Draft fields by name, as get_intake_schema describes them. Each top-level field you send replaces the stored one.',
  );

/**
 * The MCP server, local over stdio or hosted at the API's `POST /mcp` (MCP-07): nine tools (eight with
 * `attach: false`) and one prompt, every tool one API route through `client`. No tool submits, discards
 * or lists drafts, and nothing here decides anything (rule 9); the API enforces the same for an
 * assistant on every route (MCP-01).
 */
export function createQuoteFlowMcpServer(options: ServerOptions): McpServer {
  const { client, webUrl, filesDir } = options;
  const instructions = options.instructions ?? loadInstructions();
  const server = new McpServer(
    { name: options.name ?? SERVER_NAME, version: '0.0.0' },
    { instructions: options.initializeInstructions ?? LOCAL_INITIALIZE_INSTRUCTIONS },
  );

  server.registerTool(
    'get_instructions',
    {
      title: 'How to work with QuoteFlow',
      description:
        'How to fill a QuoteFlow intake draft from a customer request: the order of the steps and the rules. Call this before any other QuoteFlow tool.',
      annotations: { readOnlyHint: true },
    },
    async () => ({ content: [{ type: 'text', text: instructions }] }),
  );

  server.registerTool(
    'get_intake_schema',
    {
      title: 'Intake fields and lists',
      description: `The intake draft's fields (JSON Schema), the codes each list-backed field accepts right now, and the intake settings (required fields, limits, file kinds). ${FIRST}`,
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => json(intakeSchemaView(await client.publicConfig()))),
  );

  server.registerTool(
    'find_opportunity',
    {
      title: 'Find a Salesforce opportunity',
      description: `Search Salesforce opportunities by name or account. Every quote starts from one. ${FIRST}`,
      inputSchema: {
        q: z.string().max(200).describe('Words from the opportunity or account name'),
        mine: z.boolean().optional().describe('Only opportunities you own in Salesforce'),
        openOnly: z.boolean().optional().describe('Only open opportunities (default true)'),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => run(async () => json(await client.searchOpportunities(args))),
  );

  server.registerTool(
    'get_opportunity',
    {
      title: 'Read a Salesforce opportunity',
      description: `One Salesforce opportunity with its account and product specifications, and the prefill a new draft takes from it (pass prefill to start_intake_draft). ${FIRST}`,
      inputSchema: { opportunityId: SfOpportunityIdParams.shape.id },
      annotations: { readOnlyHint: true },
    },
    async ({ opportunityId }) =>
      run(async () => {
        const detail = await client.getOpportunity(opportunityId);
        return json({
          prefill: prefillFromOpportunity(detail),
          opportunity: detail.opportunity,
          account: detail.account,
          productSpecs: detail.productSpecs,
          productSpecsStatus: detail.productSpecsStatus,
          liveError: detail.liveError,
          deletedInSf: detail.deletedInSf,
        });
      }),
  );

  server.registerTool(
    'start_intake_draft',
    {
      title: 'Start an intake draft',
      description: `Start a new intake draft from a Salesforce opportunity: pass get_opportunity's prefill as fields (sfOpportunityId is required), plus anything else you already know. Returns the draft id and its link in QuoteFlow. It does not submit anything. ${FIRST}`,
      inputSchema: { fields: FieldsArg },
    },
    async ({ fields }) =>
      run(async () => {
        const data = parseAssistantFields(fields);
        if (!data.sfOpportunityId) {
          throw new FieldsRefusedError([
            'sfOpportunityId: every quote starts from a Salesforce opportunity; use find_opportunity and get_opportunity first',
          ]);
        }
        return json(draftView(webUrl, await client.createDraft({ data })));
      }),
  );

  server.registerTool(
    'update_intake_draft',
    {
      title: 'Fill fields of an intake draft',
      description: `Set fields of your intake draft: only the fields you send change (each replaces the stored value; items replaces the whole item list, so keep each item's key). Give a source for every value you took from the customer's material (an email, a drawing, a bid file), and none for a value the user typed in the chat (get_intake_schema sources says how). Returns what is still missing. ${FIRST}`,
      inputSchema: {
        draftId: z.uuid(),
        fields: FieldsArg,
        sources: z
          .array(SourceArg)
          .optional()
          .describe(
            "Where each value you took from the customer's material came from, one per answer you set in this call. None for what the user typed in the chat.",
          ),
      },
    },
    async ({ draftId, fields, sources }) =>
      run(async () => {
        const data = parseAssistantFields(fields);
        const resolved = sources?.length ? resolveSources(sources, data) : undefined;
        return json(
          draftView(
            webUrl,
            await client.patchDraft(draftId, { data, ...(resolved ? { sources: resolved } : {}) }),
          ),
        );
      }),
  );

  server.registerTool(
    'check_intake_draft',
    {
      title: 'Check an intake draft',
      description: `Read your intake draft and its check: what is still missing before it can be submitted, and what is worth checking. Ask the user only about these. ${FIRST}`,
      inputSchema: { draftId: z.uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ draftId }) => run(async () => json(draftView(webUrl, await client.getDraft(draftId)))),
  );

  if (options.attach !== false)
    server.registerTool(
      'attach_to_draft',
      {
        title: 'Attach a file to an intake draft',
        description: `Attach a file from the QuoteFlow files folder (QUOTEFLOW_MCP_FILES_DIR) to your intake draft, as one of the kinds get_intake_schema lists in attachmentKinds. ${FIRST}`,
        inputSchema: {
          draftId: z.uuid(),
          path: z
            .string()
            .min(1)
            .describe(
              'The file, by a path relative to the files folder (an absolute, network or drive-letter path, or one with "..", is refused)',
            ),
          kind: AttachmentKindSchema,
          note: z.string().max(500).optional(),
          itemKey: z
            .string()
            .optional()
            .describe("For a drawing: the item's key (default: item 1)"),
        },
      },
      async ({ draftId, path, kind, note, itemKey }) =>
        run(async () => {
          const file = await readFileInside(filesDir, path);
          const result = await client.uploadDraftAttachment(draftId, {
            ...file,
            kind,
            note,
            itemKey,
          });
          return json({
            attached: {
              id: result.item.id,
              kind: result.item.kind,
              fileName: result.item.fileName,
              size: result.item.size,
            },
            drawingStatus: result.drawingStatus,
          });
        }),
    );

  server.registerTool(
    'get_quote',
    {
      title: 'Read a quote',
      description: `Read a submitted quote by its number (CCQ-YYYY-NNNNN), for example to reuse what an earlier quote for the customer said. You see what the user sees in QuoteFlow, figures included; seeing a price is not deciding it. ${FIRST}`,
      inputSchema: { quoteNumber: QuoteNumberParams.shape.quoteNumber },
      annotations: { readOnlyHint: true },
    },
    async ({ quoteNumber }) => run(async () => json(quoteView(await client.getQuote(quoteNumber)))),
  );

  server.registerPrompt(
    'fill_intake_from_rfq',
    {
      title: 'Fill a QuoteFlow intake draft from an RFQ',
      description:
        "The working instructions for turning a customer's request into a QuoteFlow intake draft.",
    },
    () => ({
      messages: [{ role: 'user', content: { type: 'text', text: instructions } }],
    }),
  );

  return server;
}
