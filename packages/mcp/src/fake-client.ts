import { randomUUID } from 'node:crypto';

import type {
  Attachment,
  AuthConfigResponse,
  IntakeDraft,
  IntakeEvaluation,
  MeResponse,
  PublicConfigResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SfOpportunitySummary,
} from '@ccq/contracts';

import { QuoteFlowApiError, type DraftUpload, type QuoteFlowClient } from './client';

type Method = keyof QuoteFlowClient;

/** A call the fake received, for assertions. */
export interface FakeCall {
  method: Method;
  args: unknown[];
}

export interface FakeQuoteFlowClient extends QuoteFlowClient {
  /** Every call, in order. */
  readonly calls: FakeCall[];
  /** The drafts it holds, by id. */
  readonly drafts: Map<string, IntakeDraft>;
  /** The files uploaded, by draft id. */
  readonly uploads: Map<string, DraftUpload[]>;
  /** Make every later call of `method` fail with this problem (until `fail` is called again with null). */
  fail(method: Method, error: QuoteFlowApiError | null): void;
  /** What the next draft read or save reports as its evaluation. */
  setEvaluation(evaluation: IntakeEvaluation): void;
}

export interface FakeClientData {
  authConfig?: AuthConfigResponse;
  me?: MeResponse;
  publicConfig?: PublicConfigResponse;
  opportunities?: SfOpportunityDetail[];
  quotes?: QuoteDetail[];
}

/** Synthetic, obviously made up (rule 8). */
export const FAKE_OPPORTUNITY_ID = '006FAKE000000001AA';

const entry = (code: string, label: string, sort: number, meta: Record<string, unknown> = {}) => ({
  code,
  label,
  sort,
  meta,
});

export const fakeAuthConfig = (): Extract<AuthConfigResponse, { authMode: 'dev' }> => ({
  authMode: 'dev',
  environment: 'local',
  personas: [{ key: 'kam', roles: ['KAM'], scope: { type: 'all' } }],
  sfMode: 'fake',
});

export const fakeMe = (): MeResponse => ({
  user: {
    id: '00000000-0000-4000-8000-0000000000aa',
    displayName: 'Dev kam',
    upn: 'kam@dev.example.com',
    email: 'kam@dev.example.com',
  },
  roles: ['KAM'],
  permissions: [
    'quote.create',
    'quote.read',
    'quote.read.commercialFields',
    'roi.read',
    'offer.read',
  ],
  client: { channel: 'agent', clientApp: 'mcp-local' },
  scope: { type: 'all' },
  featureFlags: {},
  authMode: 'dev',
  devPersona: 'kam',
});

export const fakePublicConfig = (): PublicConfigResponse => ({
  stages: [],
  gates: [],
  outcomes: [],
  reasonCodes: [],
  valueLists: {
    resin: [entry('HDPE', 'HDPE', 1), entry('PET', 'PET', 2)],
    market: [entry('FOOD', 'Food', 1), entry('HOME', 'Home care', 2)],
    sub_market: [entry('SAUCES', 'Sauces', 1, { market: 'FOOD' })],
    component: [entry('BOTTLE', 'Bottle', 1), entry('CLOSURE', 'Closure', 2)],
    request_class: [entry('CCQ', 'Commercial capital quote', 1)],
    intake_source_kind: [entry('email', 'E-mail', 1), entry('drawing', 'Drawing', 2)],
    // An inactive-looking list no intake field uses: never offered to the assistant.
    plant: [entry('P1', 'Plant 1', 1)],
  },
  settings: {
    intake_required_fields: ['present(market)'],
    intake_default_request_class: 'CCQ',
    intake_allowed_request_classes: ['CCQ'],
    attachment_kinds_by_place: { intake: ['bottle_drawing', 'bid_file', 'other'] },
    intake_field_help: { market: 'The market the product is sold into' },
  },
  tiers: [],
});

export const fakeOpportunity = (): SfOpportunityDetail => ({
  opportunity: {
    id: FAKE_OPPORTUNITY_ID,
    name: 'Northwind Bottling: 16 oz sauce bottle',
    accountId: '001FAKE000000001AA',
    accountName: 'Northwind Bottling',
    ownerId: null,
    ownerName: 'Dev kam',
    ownerAlias: 'kam',
    ownerEmail: 'kam@dev.example.com',
    amount: 250000,
    closeDate: '2027-03-31',
    stage: 'Qualification',
    isClosed: false,
    isWon: false,
    erfNumber: null,
    quoteSource: null,
    shipToLocations: 'Springfield, IL',
    systemModstamp: null,
    dataQuality: [],
  },
  account: {
    id: '001FAKE000000001AA',
    name: 'Northwind Bottling',
    shipTo: {
      line1: '1 Example Way',
      city: 'Springfield',
      state: 'IL',
      postal: null,
      country: 'US',
    },
  },
  productSpecs: [],
  productSpecsStatus: 'none',
  ccqStageHint: null,
  snapshotSyncedAt: null,
  liveRefreshedAt: null,
  liveError: null,
  deletedInSf: false,
});

const summaryOf = (d: SfOpportunityDetail): SfOpportunitySummary => ({
  id: d.opportunity.id,
  name: d.opportunity.name,
  accountId: d.opportunity.accountId,
  accountName: d.opportunity.accountName,
  ownerAlias: d.opportunity.ownerAlias,
  ownerEmail: d.opportunity.ownerEmail,
  amount: d.opportunity.amount,
  closeDate: d.opportunity.closeDate,
  stage: d.opportunity.stage,
  isClosed: d.opportunity.isClosed,
  erfNumber: d.opportunity.erfNumber,
  quoteSource: d.opportunity.quoteSource,
  dataQuality: d.opportunity.dataQuality,
  source: 'snapshot',
  activeQuote: null,
  activeQuotes: [],
});

const notFound = (what: string) => new QuoteFlowApiError(404, 'not_found', `${what} not found`);

/**
 * An in-memory `QuoteFlowClient` for unit tests: canned synthetic config and one made-up opportunity,
 * drafts kept in a map, and `fail()` to make a method answer with a problem as the API would. It
 * evaluates nothing: a draft's evaluation is whatever `setEvaluation` last set (empty and ready by default).
 */
export function createFakeQuoteFlowClient(data: FakeClientData = {}): FakeQuoteFlowClient {
  const calls: FakeCall[] = [];
  const drafts = new Map<string, IntakeDraft>();
  const uploads = new Map<string, DraftUpload[]>();
  const failures = new Map<Method, QuoteFlowApiError>();
  const opportunities = data.opportunities ?? [fakeOpportunity()];
  const quotes = data.quotes ?? [];
  let evaluation: IntakeEvaluation = { blocking: [], warnings: [], ready: true };

  /** Records the call, then fails it if asked to. */
  const enter = (method: Method, ...args: unknown[]) => {
    calls.push({ method, args });
    const failure = failures.get(method);
    if (failure) throw failure;
  };
  const withEvaluation = (draft: IntakeDraft): IntakeDraft => ({ ...draft, evaluation });

  return {
    calls,
    drafts,
    uploads,
    fail(method, error) {
      if (error) failures.set(method, error);
      else failures.delete(method);
    },
    setEvaluation(next) {
      evaluation = next;
    },

    async authConfig() {
      enter('authConfig');
      return data.authConfig ?? fakeAuthConfig();
    },
    async me() {
      enter('me');
      return data.me ?? fakeMe();
    },
    async publicConfig() {
      enter('publicConfig');
      return data.publicConfig ?? fakePublicConfig();
    },
    async searchOpportunities(query) {
      enter('searchOpportunities', query);
      const q = (query.q ?? '').toLowerCase();
      const items = opportunities
        .filter((o) =>
          `${o.opportunity.name} ${o.opportunity.accountName}`.toLowerCase().includes(q),
        )
        .map(summaryOf);
      return { items, liveSearched: false, liveError: null };
    },
    async getOpportunity(id) {
      enter('getOpportunity', id);
      const found = opportunities.find((o) => o.opportunity.id === id);
      if (!found) throw notFound('Salesforce opportunity');
      return found;
    },
    async createDraft(body) {
      enter('createDraft', body);
      const now = new Date().toISOString();
      const draft: IntakeDraft = {
        id: randomUUID(),
        ownerUserId: fakeMe().user.id,
        step: body.step ?? 1,
        data: body.data ?? {},
        evaluation,
        sfCloseDate: null,
        activeQuote: null,
        openQuotes: [],
        openQuoteWarning: null,
        openQuotesMode: 'warn',
        rework: null,
        requote: null,
        keptListValues: {},
        sources: [],
        createdAt: now,
        updatedAt: now,
      };
      drafts.set(draft.id, draft);
      return draft;
    },
    async getDraft(id) {
      enter('getDraft', id);
      const draft = drafts.get(id);
      if (!draft) throw notFound('Draft');
      return withEvaluation(draft);
    },
    async patchDraft(id, body) {
      enter('patchDraft', id, body);
      const draft = drafts.get(id);
      if (!draft) throw notFound('Draft');
      const now = new Date().toISOString();
      // MCP-04: a new source replaces the open one for the same answer (the API's rules, simplified).
      const added = (body.sources ?? []).map((s) => ({
        id: randomUUID(),
        fieldKey: s.fieldKey,
        itemKey: s.itemKey ?? null,
        kind: s.kind,
        note: s.note,
        clientApp: 'mcp-local',
        filledAt: now,
      }));
      const same = (a: { fieldKey: string; itemKey: string | null }) =>
        added.some((n) => n.fieldKey === a.fieldKey && n.itemKey === a.itemKey);
      const next: IntakeDraft = {
        ...draft,
        step: body.step ?? draft.step,
        data: { ...draft.data, ...(body.data ?? {}) },
        sources: [...draft.sources.filter((s) => !same(s)), ...added],
        updatedAt: now,
      };
      drafts.set(id, next);
      return withEvaluation(next);
    },
    async uploadDraftAttachment(id, upload) {
      enter('uploadDraftAttachment', id, upload);
      if (!drafts.has(id)) throw notFound('Draft');
      uploads.set(id, [...(uploads.get(id) ?? []), upload]);
      const item: Attachment = {
        id: randomUUID(),
        kind: upload.kind,
        fileName: upload.fileName,
        storedName: upload.fileName,
        size: upload.bytes.byteLength,
        mime: 'application/pdf',
        note: upload.note ?? null,
        uploadedById: fakeMe().user.id,
        uploadedByName: 'Dev kam',
        quoteItemId: upload.itemKey ?? null,
        uploadedAt: new Date().toISOString(),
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
      return { item, drawingStatus: null };
    },
    async listDraftAttachments(id) {
      enter('listDraftAttachments', id);
      if (!drafts.has(id)) throw notFound('Draft');
      return { items: [], canUpload: true };
    },
    async getQuote(quoteNumber) {
      enter('getQuote', quoteNumber);
      const found = quotes.find((q) => q.quoteNumber === quoteNumber);
      if (!found) throw notFound('Quote');
      return found;
    },
  };
}
