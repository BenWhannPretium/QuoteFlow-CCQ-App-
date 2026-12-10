import {
  AttachmentListResponse,
  AttachmentUploadResponse,
  AuthConfigResponse,
  DEV_AGENT_CLIENTS,
  DEV_CLIENT_HEADER,
  DEV_USER_HEADER,
  IntakeDraft,
  MeResponse,
  PublicConfigResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SfOpportunitySearchResponse,
  type DevAgentClient,
} from '@ccq/contracts';
import type { z } from 'zod';

import { QuoteFlowApiError, type OpportunitySearch, type QuoteFlowClient } from './client';

/** The one client value this package sends: the API treats every request as an assistant's (MCP-01). */
export const MCP_LOCAL_CLIENT: DevAgentClient = DEV_AGENT_CLIENTS[0];

export interface LocalClientOptions {
  /** The API origin, e.g. `http://localhost:3000` (no `/api/v1`). */
  baseUrl: string;
  /** The dev persona key, sent as `x-dev-user` (AUTH_MODE=dev). */
  persona: string;
  /** For tests. */
  fetch?: typeof fetch;
}

/**
 * The Phase 0 client: HTTP to the local API with dev sign-in. Every request carries `x-dev-user: <persona>`
 * and **always** `x-dev-client: mcp-local`, so the API knows it is an assistant (it then allows only the
 * routes open to assistants; it reads what the user reads). The headers are set last, so nothing can drop them.
 * It follows no redirect: one is an error (`unreachable`).
 */
export function createLocalQuoteFlowClient(options: LocalClientOptions): QuoteFlowClient {
  const doFetch = options.fetch ?? fetch;
  const api = new URL('/api/v1/', options.baseUrl);

  async function call<S extends z.ZodType>(
    method: string,
    path: string,
    schema: S,
    body?: { json: unknown } | { form: FormData },
  ): Promise<z.infer<S>> {
    const headers = new Headers({ accept: 'application/json' });
    let payload: string | FormData | undefined;
    if (body && 'json' in body) {
      headers.set('content-type', 'application/json');
      payload = JSON.stringify(body.json);
    } else if (body) {
      payload = body.form;
    }
    headers.set(DEV_USER_HEADER, options.persona);
    headers.set(DEV_CLIENT_HEADER, MCP_LOCAL_CLIENT);

    let res: Response;
    try {
      // `redirect: 'error'`: a redirect could carry the persona headers to another host, so none is followed.
      res = await doFetch(new URL(path, api), {
        method,
        headers,
        body: payload ?? null,
        redirect: 'error',
      });
    } catch (err) {
      throw new QuoteFlowApiError(
        0,
        'unreachable',
        `QuoteFlow did not answer at ${options.baseUrl} (${err instanceof Error ? err.message : String(err)}). Is the local API running?`,
      );
    }
    return apiResult(method, path, res.status, await res.text(), schema);
  }

  const draft = (id: string) => `quotes/drafts/${encodeURIComponent(id)}`;

  return {
    authConfig: () => call('GET', 'auth/config', AuthConfigResponse),
    me: () => call('GET', 'me', MeResponse),
    publicConfig: () => call('GET', 'config/public', PublicConfigResponse),
    searchOpportunities: (query) =>
      call('GET', `salesforce/opportunities?${searchParams(query)}`, SfOpportunitySearchResponse),
    getOpportunity: (id) =>
      call('GET', `salesforce/opportunities/${encodeURIComponent(id)}`, SfOpportunityDetail),
    createDraft: (body) => call('POST', 'quotes/drafts', IntakeDraft, { json: body }),
    getDraft: (id) => call('GET', draft(id), IntakeDraft),
    patchDraft: (id, body) => call('PATCH', draft(id), IntakeDraft, { json: body }),
    uploadDraftAttachment: (id, upload) => {
      // The API reads the text fields before the file part (`readPart`), so they go first.
      const form = new FormData();
      form.append('kind', upload.kind);
      if (upload.note) form.append('note', upload.note);
      form.append('size', String(upload.bytes.byteLength));
      if (upload.itemKey) form.append('itemKey', upload.itemKey);
      form.append('file', new Blob([upload.bytes]), upload.fileName);
      return call('POST', `${draft(id)}/attachments`, AttachmentUploadResponse, { form });
    },
    listDraftAttachments: (id) => call('GET', `${draft(id)}/attachments`, AttachmentListResponse),
    getQuote: (quoteNumber) =>
      call('GET', `quotes/${encodeURIComponent(quoteNumber)}`, QuoteDetail),
  };
}

/**
 * An API answer as the tools take it: a 2xx body parsed with the route's contract, or the problem+json as a
 * `QuoteFlowApiError`. Shared by the local client and the hosted in-process client (MCP-07), so both read
 * the API the same way.
 */
export function apiResult<S extends z.ZodType>(
  method: string,
  path: string,
  status: number,
  text: string,
  schema: S,
): z.infer<S> {
  const json = parseJson(text);
  if (status < 200 || status > 299) throw problemError(status, json);
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new QuoteFlowApiError(
      0,
      'unexpected_response',
      `QuoteFlow answered ${method} ${path} with something this server does not understand: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
    );
  }
  return parsed.data;
}

/** The query string of `GET /salesforce/opportunities`. */
export function searchParams(query: OpportunitySearch): string {
  const params = new URLSearchParams();
  if (query.q !== undefined) params.set('q', query.q);
  if (query.mine !== undefined) params.set('mine', String(query.mine));
  if (query.openOnly !== undefined) params.set('openOnly', String(query.openOnly));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  return params.toString();
}

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** The API's problem+json body as a typed error: its `status`, `code` and `detail`. */
function problemError(status: number, body: unknown): QuoteFlowApiError {
  const p = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const code = typeof p.code === 'string' ? p.code : `http_${status}`;
  const detail =
    typeof p.detail === 'string'
      ? p.detail
      : typeof p.title === 'string'
        ? p.title
        : `QuoteFlow answered ${status}`;
  const errors = Array.isArray(p.errors)
    ? p.errors.flatMap((e) =>
        e && typeof e === 'object' && 'message' in e
          ? [
              {
                path:
                  typeof (e as { path?: unknown }).path === 'string'
                    ? (e as { path: string }).path
                    : '',
                message: String((e as { message: unknown }).message),
              },
            ]
          : [],
      )
    : undefined;
  return new QuoteFlowApiError(status, code, detail, errors);
}
