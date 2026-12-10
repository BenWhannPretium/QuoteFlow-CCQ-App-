import { isAgent } from '@ccq/domain';
import {
  createQuoteFlowMcpServer,
  HOSTED_INITIALIZE_INSTRUCTIONS,
  HOSTED_SERVER_NAME,
  loadInstructions,
  type QuoteFlowClient,
} from '@ccq/mcp';
// eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
// eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
// eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  isJSONRPCErrorResponse,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
  type JSONRPCRequest,
  // eslint-disable-next-line import-x/no-unresolved -- the SDK's "./*" export map (as in packages/mcp/eslint.config.js): TypeScript and Node resolve it
} from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

import { mcpCallContext, type McpCallContext } from './call-context';
import { createInProcessQuoteFlowClient } from './in-process-client';
import { mcpChallenge, METADATA_PATHS, protectedResourceMetadata } from './metadata';
import { mcpHostedSettings, type AppConfig } from '../config';
import { auditMeta, recordAudit } from '../plugins/audit';
import { problem, sendProblem } from '../plugins/problem-json';

/** MCP-07: the 403 a web app token gets at `/mcp` (it would skip the assistant limits and audit as `web`). */
export const MCP_ASSISTANTS_ONLY = {
  code: 'mcp_assistants_only',
  detail: 'Only an AI assistant connected to QuoteFlow may call /mcp; use QuoteFlow in the browser',
} as const;

/** The routes this plugin serves, outside `/api` (the route inventory's "Routes outside /api" section). */
export const MCP_ROUTES = [
  { method: 'GET', url: METADATA_PATHS[0] },
  { method: 'GET', url: METADATA_PATHS[1] },
  { method: 'POST', url: '/mcp' },
  { method: 'GET', url: '/mcp' },
  { method: 'DELETE', url: '/mcp' },
] as const;

/** The JSON-RPC methods that write a `tool_call` audit row: a tool call and a prompt read. */
const AUDITED = new Set(['tools/call', 'prompts/get']);

/** The most argument names a `tool_call` row keeps, and their longest; also the log line's method list. */
const MAX_NAMES = 30;
const MAX_NAME_LENGTH = 64;

/**
 * The body size `/mcp` takes (1 MiB, Fastify's default, set on purpose): the SDK's own size check is skipped
 * because the route hands it the body Fastify already parsed.
 */
export const MCP_BODY_LIMIT = 1_048_576;

/** Metadata may be cached for a short time; a setting change shows within five minutes. */
const METADATA_CACHE = 'public, max-age=300';

declare module 'fastify' {
  interface FastifyInstance {
    /** MCP-07: the routes the hosted MCP plugin registered (only under AUTH_MODE=entra). */
    mcpRoutes: readonly { method: string; url: string }[];
  }
}

export interface McpPluginOptions {
  config: AppConfig;
  now?: (() => Date) | undefined;
}

/** The JSON-RPC messages of a body (a batch is an array), without judging them: the SDK does that. */
const messagesOf = (body: unknown): unknown[] =>
  Array.isArray(body) ? body : body === undefined || body === null ? [] : [body];

const requestsOf = (body: unknown): JSONRPCRequest[] => messagesOf(body).filter(isJSONRPCRequest);

const auditedCalls = (body: unknown) => requestsOf(body).filter((m) => AUDITED.has(m.method));

/** The name a call asked for, as sent (not recorded: see `recordedName`). */
const callName = (m: JSONRPCRequest): string => {
  const name = (m.params as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' ? name : '';
};

/**
 * The tool or prompt name the audit row records: the name itself only when the hosted server declares it,
 * otherwise the fixed `(unknown)`, so a caller cannot write free text into an append-only row by calling a
 * name that does not exist.
 */
const recordedName = (m: JSONRPCRequest, declared: DeclaredArguments): string =>
  declared.has(`${m.method}:${callName(m)}`) ? callName(m) : '(unknown)';

/** `tools/call:<tool>` or `prompts/get:<prompt>` → the argument names its input schema declares. */
type DeclaredArguments = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The argument names of a call, never their values (they hold customer text): only names the tool's or
 * prompt's input schema declares, at most MAX_NAMES of them, so a caller cannot write free text or a large
 * list into the audit row. `undeclared` counts the names left out.
 */
const argumentKeys = (
  m: JSONRPCRequest,
  declared: DeclaredArguments,
): { keys: string[]; undeclared: number } => {
  const args = (m.params as { arguments?: unknown } | undefined)?.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { keys: [], undeclared: 0 };
  const allowed = declared.get(`${m.method}:${callName(m)}`);
  const names = Object.keys(args);
  const keys = names.filter((k) => allowed?.has(k) === true);
  return {
    keys: keys.slice(0, MAX_NAMES).map((k) => k.slice(0, MAX_NAME_LENGTH)),
    undeclared: names.length - keys.length,
  };
};

/** A client for a server that is only listed, never called. */
const NOT_FOR_CALLS = new Proxy(
  {},
  { get: () => () => Promise.reject(new Error('the listing server makes no API call')) },
) as QuoteFlowClient;

/**
 * What each hosted tool and prompt declares, read once at boot from the server itself (`tools/list` and
 * `prompts/list` over an in-memory transport), so the audit's allow-list cannot drift from the tools.
 */
async function declaredArguments(
  hostedServer: (client: QuoteFlowClient) => ReturnType<typeof createQuoteFlowMcpServer>,
): Promise<DeclaredArguments> {
  const server = hostedServer(NOT_FOR_CALLS);
  const client = new Client({ name: 'quoteflow-api-boot', version: '0' });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    const declared = new Map<string, ReadonlySet<string>>();
    for (const t of (await client.listTools()).tools) {
      declared.set(`tools/call:${t.name}`, new Set(Object.keys(t.inputSchema.properties ?? {})));
    }
    for (const p of (await client.listPrompts()).prompts) {
      declared.set(`prompts/get:${p.name}`, new Set((p.arguments ?? []).map((a) => a.name)));
    }
    return declared;
  } finally {
    await client.close();
    await server.close();
  }
}

/**
 * MCP-07: the hosted MCP route (`11-mcp-agents-plan.md`, "How it fits together", hosted; Claude's custom
 * connector). Registered only under AUTH_MODE=entra, after the auth, request-context and audit plugins and
 * before the SPA. Not an API route: it declares no permission (each tool reaches only `/api/v1` routes that
 * do, with the caller's own token), so the auth hook skips it and it signs the caller in itself with
 * `signInRequest`, the code the hook runs.
 *
 * - `GET /.well-known/oauth-protected-resource[/mcp]`: RFC 9728 metadata (public).
 * - `POST /mcp`: Streamable HTTP, stateless, JSON responses. A fresh server and transport per request (App
 *   Service may run several instances; each request carries its own token). Refused sign-ins get 401 with
 *   the `resource_metadata` challenge; a web app token 403 `mcp_assistants_only`; then a per-user limit;
 *   then the tools, through the in-process client; then one `tool_call` audit row per tool call or prompt read.
 * - `GET` and `DELETE /mcp`: 405 (no server-to-client stream, no sessions).
 */
export const mcpPlugin = fp(
  async (app: FastifyInstance, opts: McpPluginOptions) => {
    const { config } = opts;
    const now = opts.now ?? (() => new Date());
    const settings = mcpHostedSettings(config);
    const metadata = protectedResourceMetadata(settings, config.ENTRA_TENANT_ID!);
    // Read once at boot: a bundle without the file fails to start, not at the first call.
    const instructions = loadInstructions();
    const log = app.log.child({ component: 'mcp' });
    const hostedServer = (client: QuoteFlowClient) =>
      createQuoteFlowMcpServer({
        client,
        webUrl: config.APP_BASE_URL,
        instructions,
        name: HOSTED_SERVER_NAME,
        initializeInstructions: HOSTED_INITIALIZE_INSTRUCTIONS,
        attach: false,
      });
    const declared = await declaredArguments(hostedServer);

    const routes: { method: string; url: string }[] = [];
    app.decorate('mcpRoutes', routes);
    app.addHook('onRoute', (route) => {
      if (route.url !== '/mcp' && !(METADATA_PATHS as readonly string[]).includes(route.url))
        return;
      for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
        if (method !== 'HEAD') routes.push({ method, url: route.url });
      }
    });

    // Per user, MCP_RATE_LIMIT_MAX JSON-RPC requests a minute. `allowList: () => false`: a limiter made with
    // createRateLimit inherits the global allow-list, which skips every URL outside /api.
    const limit = app.createRateLimit({
      max: settings.rateLimitMax,
      timeWindow: 60_000,
      keyGenerator: (req) => `mcp:user:${req.actor?.userId ?? 'none'}`,
      allowList: () => false,
    });

    // The inner /api/v1 requests a tool call makes: their ids go on the call's audit row (they are the
    // request_id of the inner rows). Root level, so it sees every inner request, refused ones included.
    app.addHook('onSend', async (req) => {
      mcpCallContext.getStore()?.innerRequestIds.push(req.id);
    });

    const sendMetadata = async (_req: FastifyRequest, reply: FastifyReply) =>
      reply.header('cache-control', METADATA_CACHE).type('application/json').send(metadata);
    for (const url of METADATA_PATHS) {
      app.get(url, { schema: { hide: true } }, sendMetadata);
    }

    /** Sign-in, the client check and the web-token refusal, before the body is read. */
    async function signIn(req: FastifyRequest, reply: FastifyReply) {
      const signedIn = await app.signInRequest(req, { mcp: true });
      if (!signedIn.ok) {
        if (signedIn.limited) {
          log.info({ reason: 'too_many_refused', reqId: req.id }, 'mcp request refused');
          void reply.header('retry-after', signedIn.retryAfterSeconds);
          return sendProblem(
            reply,
            problem(429, req, { detail: 'Too many rejected requests; try again shortly' }),
          );
        }
        const err = signedIn.error;
        log.info({ reason: err.reason, status: err.status, reqId: req.id }, 'mcp request refused');
        if (err.status === 401) {
          void reply.header(
            'www-authenticate',
            mcpChallenge(settings, err.reason !== 'missing_token'),
          );
        }
        return sendProblem(
          reply,
          problem(err.status, req, {
            title: err.status === 401 ? 'Unauthorized' : 'Forbidden',
            detail: err.message,
            code: err.reason,
          }),
        );
      }
      // The identity decides, never the route: a web app token is a person's, so it may not come in here.
      if (!isAgent(signedIn.actor)) {
        log.info({ reason: MCP_ASSISTANTS_ONLY.code, reqId: req.id }, 'mcp request refused');
        return sendProblem(
          reply,
          problem(403, req, {
            title: 'Forbidden',
            detail: MCP_ASSISTANTS_ONLY.detail,
            code: MCP_ASSISTANTS_ONLY.code,
          }),
        );
      }
      return undefined;
    }

    /**
     * A batch whose requests share an id is refused (each answer and audit row is matched by id). Then each
     * JSON-RPC request in the body costs one; over the limit, 429 before any tool runs.
     */
    async function checkBody(req: FastifyRequest, reply: FastifyReply) {
      const ids = requestsOf(req.body).map((m) => m.id);
      if (new Set(ids).size !== ids.length) {
        log.info({ reason: 'mcp_duplicate_id', reqId: req.id }, 'mcp request refused');
        return sendProblem(
          reply,
          problem(400, req, {
            detail: 'Each request in a batch needs its own id',
            code: 'mcp_duplicate_id',
          }),
        );
      }
      const cost = Math.max(1, ids.length);
      for (let i = 0; i < cost; i++) {
        const result = await limit(req);
        if (!result.isAllowed && result.isExceeded) {
          log.info({ reason: 'rate_limited', reqId: req.id }, 'mcp request refused');
          void reply.header('retry-after', result.ttlInSeconds);
          return sendProblem(
            reply,
            problem(429, req, {
              detail: 'Too many assistant requests; try again shortly',
              code: 'mcp_rate_limited',
            }),
          );
        }
      }
      return undefined;
    }

    app.route({
      method: 'POST',
      url: '/mcp',
      schema: { hide: true },
      bodyLimit: MCP_BODY_LIMIT,
      onRequest: signIn,
      preHandler: checkBody,
      handler: async (req, reply) => {
        const actor = req.actor!;
        const body: unknown = req.body;
        const methods = requestsOf(body).map((m) => m.method);
        log.info(
          {
            methods: methods.slice(0, MAX_NAMES).map((m) => m.slice(0, MAX_NAME_LENGTH)),
            count: methods.length,
            reqId: req.id,
            userId: actor.userId,
          },
          'mcp request',
        );

        const server = hostedServer(createInProcessQuoteFlowClient(app, req));
        // No sessionIdGenerator: the SDK's stateless mode (no session id, no session check).
        const transport = new WebStandardStreamableHTTPServerTransport({
          enableJsonResponse: true,
        });
        // One context per audited call, entered as the SDK hands the message to the server, so everything the
        // call does (its inner requests) runs inside it. Ids are unique in the body (checkBody).
        const contexts = new Map<string | number, McpCallContext>();

        let status = 500;
        let contentType: string | null = null;
        let text = '';
        let failure: Error | undefined;
        try {
          await server.connect(transport);
          const deliver = transport.onmessage!;
          transport.onmessage = (message, extra) => {
            if (isJSONRPCRequest(message) && AUDITED.has(message.method)) {
              const ctx: McpCallContext = { innerRequestIds: [] };
              contexts.set(message.id, ctx);
              mcpCallContext.run(ctx, () => deliver(message, extra));
            } else {
              deliver(message, extra);
            }
          };
          // Only what the transport reads: never the caller's token, which it has no use for.
          const headers = new Headers();
          for (const name of ['accept', 'content-type', 'mcp-protocol-version', 'mcp-session-id']) {
            const value = req.headers[name];
            if (typeof value === 'string') headers.set(name, value);
          }
          const response = await transport.handleRequest(
            new Request(settings.resourceUrl, { method: 'POST', headers }),
            { parsedBody: body },
          );
          status = response.status;
          contentType = response.headers.get('content-type');
          text = await response.text();
        } catch (err) {
          // Audited below as not answered (rule 3: failures too), then the error handler's 500.
          failure = err instanceof Error ? err : new Error(String(err));
          status = 500;
          text = '';
        } finally {
          await transport.close().catch((err: unknown) => log.warn({ err }, 'mcp transport close'));
          await server.close().catch((err: unknown) => log.warn({ err }, 'mcp server close'));
        }

        await auditToolCalls(req, body, status, text, contexts);
        if (failure !== undefined) throw failure;

        void reply.status(status);
        if (!text) return reply.send();
        return reply.type(contentType ?? 'application/json').send(text);
      },
    });

    // Stateless: no server-to-client stream (GET) and no session to end (DELETE), as the SDK's stateless
    // examples answer.
    app.route({
      method: ['GET', 'DELETE'],
      url: '/mcp',
      schema: { hide: true },
      handler: async (req, reply) => {
        void reply.header('allow', 'POST');
        return sendProblem(
          reply,
          problem(405, req, {
            detail: 'QuoteFlow answers MCP over POST only (stateless, no event stream)',
            code: 'method_not_allowed',
          }),
        );
      },
    });

    /**
     * One `tool_call` row per `tools/call` and `prompts/get` in the body, success or failure: the caller's
     * actor, client, address and user agent (the `/mcp` request's), the tool or prompt name (`(unknown)` for a
     * name the server does not declare), and in `after`
     * whether it worked, why not, the inner request ids and the declared argument names (with a count of any
     * others). Never an argument value or a result: they hold customer text, and what changed is in the inner
     * routes' own rows. Also when the handler threw: each call is then `not_answered`, 500. A failure to write
     * is logged; the tool's work is already done, so the answer still goes back.
     */
    async function auditToolCalls(
      req: FastifyRequest,
      body: unknown,
      httpStatus: number,
      text: string,
      contexts: Map<string | number, McpCallContext>,
    ) {
      const calls = auditedCalls(body);
      if (calls.length === 0) return;
      const responses = new Map<string | number, JSONRPCMessage>();
      try {
        for (const r of messagesOf(text ? (JSON.parse(text) as unknown) : null)) {
          if (isJSONRPCResultResponse(r) || isJSONRPCErrorResponse(r)) {
            if (r.id !== undefined) responses.set(r.id, r);
          }
        }
      } catch {
        // Not JSON-RPC: every call below is recorded as not answered.
      }
      const at = now();
      const meta = auditMeta(req);
      const entries = calls.map((call) => {
        const ctx = contexts.get(call.id);
        const answer = responses.get(call.id);
        let outcome: { ok: boolean; code?: string; status?: number };
        if (answer && isJSONRPCResultResponse(answer)) {
          outcome =
            (answer.result as { isError?: unknown }).isError === true
              ? {
                  ok: false,
                  code: ctx?.lastError?.code ?? 'tool_refused',
                  ...(ctx?.lastError ? { status: ctx.lastError.status } : {}),
                }
              : { ok: true };
        } else if (answer && isJSONRPCErrorResponse(answer)) {
          outcome = { ok: false, code: `jsonrpc_${answer.error.code}` };
        } else {
          outcome = { ok: false, code: 'not_answered', status: httpStatus };
        }
        const args = argumentKeys(call, declared);
        return {
          action: 'tool_call' as const,
          entity: 'mcp_tool',
          entityId: recordedName(call, declared),
          after: {
            ...outcome,
            innerRequestIds: ctx?.innerRequestIds ?? [],
            argumentKeys: args.keys,
            ...(args.undeclared > 0 ? { undeclaredArgumentCount: args.undeclared } : {}),
          },
          at,
        };
      });
      try {
        await app.withTx(req, async (tx) => {
          for (const entry of entries) await recordAudit(tx, req.actor!, meta, entry);
        });
      } catch (err) {
        log.error({ err, reqId: req.id, calls: entries.length }, 'mcp tool_call audit not written');
      }
    }
  },
  { name: 'mcp', dependencies: ['auth', 'problem-json'] },
);
