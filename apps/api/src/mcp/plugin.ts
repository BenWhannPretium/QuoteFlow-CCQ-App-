import { isAgent } from '@ccq/domain';
import {
  createQuoteFlowMcpServer,
  HOSTED_INITIALIZE_INSTRUCTIONS,
  HOSTED_SERVER_NAME,
  loadInstructions,
} from '@ccq/mcp';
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

/** A tool or prompt name as recorded: a string, at most 100 characters. */
const callName = (m: JSONRPCRequest): string => {
  const name = (m.params as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' && name !== '' ? name.slice(0, 100) : '(none)';
};

/** The argument names of a call, never their values (they hold customer text). */
const argumentKeys = (m: JSONRPCRequest): string[] => {
  const args = (m.params as { arguments?: unknown } | undefined)?.arguments;
  return args && typeof args === 'object' && !Array.isArray(args) ? Object.keys(args) : [];
};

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
  (app: FastifyInstance, opts: McpPluginOptions) => {
    const { config } = opts;
    const now = opts.now ?? (() => new Date());
    const settings = mcpHostedSettings(config);
    const metadata = protectedResourceMetadata(settings, config.ENTRA_TENANT_ID!);
    // Read once at boot: a bundle without the file fails to start, not at the first call.
    const instructions = loadInstructions();
    const log = app.log.child({ component: 'mcp' });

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
      const signedIn = await app.signInRequest(req);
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

    /** Each JSON-RPC request in the body costs one; over the limit, 429 before any tool runs. */
    async function rateLimit(req: FastifyRequest, reply: FastifyReply) {
      const cost = Math.max(1, requestsOf(req.body).length);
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
      onRequest: signIn,
      preHandler: rateLimit,
      handler: async (req, reply) => {
        const actor = req.actor!;
        const body: unknown = req.body;
        const methods = requestsOf(body).map((m) => m.method);
        log.info({ methods, reqId: req.id, userId: actor.userId }, 'mcp request');

        const server = createQuoteFlowMcpServer({
          client: createInProcessQuoteFlowClient(app, req),
          webUrl: config.APP_BASE_URL,
          instructions,
          name: HOSTED_SERVER_NAME,
          initializeInstructions: HOSTED_INITIALIZE_INSTRUCTIONS,
          attach: false,
        });
        // No sessionIdGenerator: the SDK's stateless mode (no session id, no session check).
        const transport = new WebStandardStreamableHTTPServerTransport({
          enableJsonResponse: true,
        });
        // One context per audited call, entered as the SDK hands the message to the server, so everything the
        // call does (its inner requests) runs inside it.
        const contexts = new Map<string | number, McpCallContext>();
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

        let status: number;
        let contentType: string | null;
        let text: string;
        try {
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
        } finally {
          await transport.close();
          await server.close();
        }

        await auditToolCalls(req, body, status, text, contexts);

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
     * actor, client, address and user agent (the `/mcp` request's), the tool or prompt name, and in `after`
     * whether it worked, why not, the inner request ids and the argument names. Never an argument value or a
     * result: they hold customer text, and what changed is in the inner routes' own rows. A failure to write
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
        return {
          action: 'tool_call' as const,
          entity: 'mcp_tool',
          entityId: callName(call),
          after: {
            ...outcome,
            innerRequestIds: ctx?.innerRequestIds ?? [],
            argumentKeys: argumentKeys(call),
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
