import {
  AttachmentListResponse,
  AuthConfigResponse,
  IntakeDraft,
  MeResponse,
  PublicConfigResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SfOpportunitySearchResponse,
} from '@ccq/contracts';
import { apiResult, isQuoteFlowApiError, QuoteFlowApiError, searchParams } from '@ccq/mcp';
import type { QuoteFlowClient } from '@ccq/mcp';
import type { FastifyInstance, FastifyRequest, HTTPMethods } from 'fastify';
import type { z } from 'zod';

import { mcpCallContext } from './call-context';
import { clientIp } from '../clientIp';

/** The answer `attach_to_draft` would give hosted: the tool is not offered there (MCP-07). */
export const ATTACH_IN_QUOTEFLOW =
  'Attaching a file is not available here: attach it to the draft in QuoteFlow.';

/**
 * MCP-07: the hosted `QuoteFlowClient`. Every method is `app.inject` to the matching `/api/v1` route of this
 * same API, so the route's sign-in, client check, agent allow-list, permission, RLS transaction, redaction
 * and audit all run unchanged, as they do for the local client's HTTP request. Each inner request carries:
 * - `authorization`: the caller's own bearer header, unchanged. It is passed only to this process's own
 *   routes and never to another host;
 * - `remoteAddress`: the caller's address (`clientIp` of the `/mcp` request), so the inner audit rows record
 *   the caller, not 127.0.0.1. No `x-forwarded-for` is sent, so the inner `req.ip` is that address in
 *   production (one trusted hop) and out;
 * - `user-agent`: the caller's, so the inner rows match the `/mcp` request's.
 * The answer is parsed with the contracts, and a problem+json becomes the same `QuoteFlowApiError` the local
 * client throws (`apiResult`). The inner requests sign in again (cached keys; one sign-in row per user and
 * client per window, MCP-02) and count against the user's API rate limit.
 */
export function createInProcessQuoteFlowClient(
  app: FastifyInstance,
  outer: FastifyRequest,
): QuoteFlowClient {
  const authorization = outer.headers.authorization;
  const userAgent = outer.headers['user-agent'];
  const remoteAddress = clientIp(outer);

  async function call<S extends z.ZodType>(
    method: HTTPMethods,
    path: string,
    schema: S,
    json?: unknown,
  ): Promise<z.infer<S>> {
    const res = await app.inject({
      method,
      url: `/api/v1/${path}`,
      remoteAddress,
      headers: {
        accept: 'application/json',
        ...(authorization ? { authorization } : {}),
        ...(userAgent ? { 'user-agent': userAgent } : {}),
        ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(json !== undefined ? { payload: JSON.stringify(json) } : {}),
    });
    try {
      return apiResult(method, path, res.statusCode, res.body, schema);
    } catch (err) {
      const ctx = mcpCallContext.getStore();
      if (ctx && isQuoteFlowApiError(err)) ctx.lastError = { status: err.status, code: err.code };
      throw err;
    }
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
    createDraft: (body) => call('POST', 'quotes/drafts', IntakeDraft, body),
    getDraft: (id) => call('GET', draft(id), IntakeDraft),
    patchDraft: (id, body) => call('PATCH', draft(id), IntakeDraft, body),
    // Hosted, `attach_to_draft` is not registered (no files folder); refuse plainly if anything asks.
    uploadDraftAttachment: () =>
      Promise.reject(new QuoteFlowApiError(400, 'attach_in_quoteflow', ATTACH_IN_QUOTEFLOW)),
    listDraftAttachments: (id) => call('GET', `${draft(id)}/attachments`, AttachmentListResponse),
    getQuote: (quoteNumber) =>
      call('GET', `quotes/${encodeURIComponent(quoteNumber)}`, QuoteDetail),
  };
}
