import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it, vi } from 'vitest';

import { QuoteFlowApiError, type QuoteFlowClient } from './client';
import { fakeAuthConfig, fakeMe, fakeOpportunity, fakePublicConfig } from './fake-client';
import { createLocalQuoteFlowClient, MCP_LOCAL_CLIENT } from './local-client';

const DRAFT_ID = '00000000-0000-4000-8000-000000000001';

const draft = {
  id: DRAFT_ID,
  ownerUserId: '00000000-0000-4000-8000-0000000000aa',
  step: 1,
  data: {},
  evaluation: { blocking: [], warnings: [], ready: true },
  sfCloseDate: null,
  activeQuote: null,
  rework: null,
  createdAt: '2026-12-07T00:00:00.000Z',
  updatedAt: '2026-12-07T00:00:00.000Z',
};

const attachment = {
  id: '00000000-0000-4000-8000-000000000002',
  kind: 'bid_file',
  fileName: 'rfq.pdf',
  storedName: 'rfq.pdf',
  size: 3,
  mime: 'application/pdf',
  note: null,
  uploadedById: '00000000-0000-4000-8000-0000000000aa',
  uploadedByName: null,
  uploadedAt: '2026-12-07T00:00:00.000Z',
  available: true,
  storage: 'local',
  webUrl: null,
  canRemove: true,
  removeBlockedReason: null,
  version: null,
  current: false,
  supersededById: null,
  supersededAt: null,
};

/** A fetch that answers every request with `body` and records what it was sent. */
function recorder(body: unknown, status = 200) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { requests, fetch: fetchFn as unknown as typeof fetch };
}

const make = (fetchFn: typeof fetch) =>
  createLocalQuoteFlowClient({ baseUrl: 'http://localhost:3000', persona: 'kam', fetch: fetchFn });

const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

/** Every method, with what it calls and what it answers. */
const CASES: {
  name: keyof QuoteFlowClient;
  run: (c: QuoteFlowClient) => Promise<unknown>;
  method: string;
  path: string;
  answer: unknown;
}[] = [
  {
    name: 'authConfig',
    run: (c) => c.authConfig(),
    method: 'GET',
    path: '/api/v1/auth/config',
    answer: fakeAuthConfig(),
  },
  { name: 'me', run: (c) => c.me(), method: 'GET', path: '/api/v1/me', answer: fakeMe() },
  {
    name: 'publicConfig',
    run: (c) => c.publicConfig(),
    method: 'GET',
    path: '/api/v1/config/public',
    answer: fakePublicConfig(),
  },
  {
    name: 'searchOpportunities',
    run: (c) => c.searchOpportunities({ q: 'north wind', mine: true, openOnly: false, limit: 5 }),
    method: 'GET',
    path: '/api/v1/salesforce/opportunities?q=north+wind&mine=true&openOnly=false&limit=5',
    answer: { items: [], liveSearched: false, liveError: null },
  },
  {
    name: 'getOpportunity',
    run: (c) => c.getOpportunity('006FAKE000000001AA'),
    method: 'GET',
    path: '/api/v1/salesforce/opportunities/006FAKE000000001AA',
    answer: fakeOpportunity(),
  },
  {
    name: 'createDraft',
    run: (c) => c.createDraft({ data: { market: 'FOOD' } }),
    method: 'POST',
    path: '/api/v1/quotes/drafts',
    answer: draft,
  },
  {
    name: 'getDraft',
    run: (c) => c.getDraft(DRAFT_ID),
    method: 'GET',
    path: `/api/v1/quotes/drafts/${DRAFT_ID}`,
    answer: draft,
  },
  {
    name: 'patchDraft',
    run: (c) => c.patchDraft(DRAFT_ID, { data: { market: 'FOOD' } }),
    method: 'PATCH',
    path: `/api/v1/quotes/drafts/${DRAFT_ID}`,
    answer: draft,
  },
  {
    name: 'uploadDraftAttachment',
    run: (c) =>
      c.uploadDraftAttachment(DRAFT_ID, {
        fileName: 'rfq.pdf',
        bytes: new TextEncoder().encode('pdf'),
        kind: 'bid_file',
        note: 'From the RFQ email',
      }),
    method: 'POST',
    path: `/api/v1/quotes/drafts/${DRAFT_ID}/attachments`,
    answer: { item: attachment, drawingStatus: null },
  },
  {
    name: 'listDraftAttachments',
    run: (c) => c.listDraftAttachments(DRAFT_ID),
    method: 'GET',
    path: `/api/v1/quotes/drafts/${DRAFT_ID}/attachments`,
    answer: { items: [attachment], canUpload: true },
  },
  {
    name: 'getQuote',
    // The answer is a 404 problem: only the request matters here (the error path is tested below).
    run: (c) => c.getQuote('CCQ-2026-00001').catch(() => undefined),
    method: 'GET',
    path: '/api/v1/quotes/CCQ-2026-00001',
    answer: { title: 'Not Found', status: 404, code: 'not_found' },
  },
];

describe('createLocalQuoteFlowClient', () => {
  it.each(CASES)('$name: $method $path, always as the persona AND as an assistant', async (c) => {
    const { requests, fetch } = recorder(c.answer);
    await c.run(make(fetch));
    expect(requests).toHaveLength(1);
    const { url, init } = requests[0]!;
    expect(init.method).toBe(c.method);
    expect(url).toBe(`http://localhost:3000${c.path}`);
    expect(header(init, 'x-dev-user')).toBe('kam');
    expect(header(init, 'x-dev-client')).toBe('mcp-local');
    expect(init.redirect).toBe('error');
  });

  it('covers every method of the client', () => {
    const methods = Object.keys(make(recorder(null).fetch)).sort();
    expect(CASES.map((c) => c.name).sort()).toEqual(methods);
  });

  it('follows no redirect: the persona headers never reach another host', async () => {
    const elsewhere: string[] = [];
    const target = createServer((req, res) => {
      elsewhere.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
    const api = createServer((_req, res) => {
      const { port } = target.address() as AddressInfo;
      res.writeHead(302, { location: `http://127.0.0.1:${port}/api/v1/me` }).end();
    });
    await new Promise<void>((done) => target.listen(0, '127.0.0.1', done));
    await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
    try {
      const { port } = api.address() as AddressInfo;
      const err = await createLocalQuoteFlowClient({
        baseUrl: `http://127.0.0.1:${port}`,
        persona: 'kam',
      })
        .me()
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ status: 0, code: 'unreachable' });
      expect(elsewhere).toEqual([]);
    } finally {
      await new Promise((done) => api.close(done));
      await new Promise((done) => target.close(done));
    }
  });

  it('marks every request with the one client value the API treats as an assistant', () => {
    expect(MCP_LOCAL_CLIENT).toBe('mcp-local');
  });

  it('sends JSON bodies as JSON', async () => {
    const { requests, fetch } = recorder(draft);
    await make(fetch).patchDraft(DRAFT_ID, { data: { market: 'FOOD' } });
    const { init } = requests[0]!;
    expect(header(init, 'content-type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ data: { market: 'FOOD' } });
  });

  it('sends an upload as multipart, the text fields before the file', async () => {
    const { requests, fetch } = recorder({ item: attachment, drawingStatus: null });
    await make(fetch).uploadDraftAttachment(DRAFT_ID, {
      fileName: 'rfq.pdf',
      bytes: new TextEncoder().encode('pdf'),
      kind: 'bid_file',
      itemKey: '00000000-0000-4000-8000-000000000003',
    });
    const form = requests[0]!.init.body as FormData;
    expect([...form.keys()]).toEqual(['kind', 'size', 'itemKey', 'file']);
    expect(form.get('size')).toBe('3');
    expect((form.get('file') as File).name).toBe('rfq.pdf');
  });

  it("turns a problem+json answer into a typed error with the API's status, code and detail", async () => {
    const { fetch } = recorder(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        detail: "An assistant can't do this; open QuoteFlow to do it yourself",
        code: 'agent_not_allowed',
      },
      403,
    );
    const err = await make(fetch)
      .getQuote('CCQ-2026-00001')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuoteFlowApiError);
    expect(err).toMatchObject({
      status: 403,
      code: 'agent_not_allowed',
      detail: "An assistant can't do this; open QuoteFlow to do it yourself",
    });
  });

  it('keeps the field errors of a 400', async () => {
    const { fetch } = recorder(
      {
        title: 'Bad Request',
        status: 400,
        errors: [{ path: '/data/market', message: 'Too long' }],
      },
      400,
    );
    const err = await make(fetch)
      .createDraft({})
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      status: 400,
      code: 'http_400',
      detail: 'Bad Request',
      errors: [{ path: '/data/market', message: 'Too long' }],
    });
  });

  it('says plainly when QuoteFlow cannot be reached', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const err = await make(fetchFn)
      .me()
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 0, code: 'unreachable' });
    expect((err as Error).message).toMatch(/Is the local API running/);
  });

  it('refuses an answer that does not match the contract', async () => {
    const { fetch } = recorder({ not: 'a draft' });
    const err = await make(fetch)
      .getDraft(DRAFT_ID)
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 0, code: 'unexpected_response' });
  });
});
