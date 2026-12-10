import type {
  AttachmentKindValue,
  AttachmentListResponse,
  AttachmentUploadResponse,
  AuthConfigResponse,
  CreateIntakeDraftBody,
  IntakeDraft,
  MeResponse,
  PatchIntakeDraftBody,
  PublicConfigResponse,
  QuoteDetail,
  SfOpportunityDetail,
  SfOpportunitySearchResponse,
} from '@ccq/contracts';

/**
 * How the MCP tools reach QuoteFlow (`11-mcp-agents-plan.md`, "How it fits together"). Phase 0 has two
 * implementations: the local HTTP client (`createLocalQuoteFlowClient`, dev sign-in as an assistant) and
 * a fake for unit tests (`createFakeQuoteFlowClient`). A hosted one (Phase 1) would call the API in
 * process with the caller's own token. Every method is one API route; nothing here decides anything.
 */
export interface QuoteFlowClient {
  /** `GET /api/v1/auth/config` (public): the guard reads `authMode`, `environment` and `sfMode`. */
  authConfig(): Promise<AuthConfigResponse>;
  /** `GET /api/v1/me`: the guard checks the persona signs in. */
  me(): Promise<MeResponse>;
  /** `GET /api/v1/config/public` (`quote.read`): value lists, settings, labels. */
  publicConfig(): Promise<PublicConfigResponse>;
  /** `GET /api/v1/salesforce/opportunities` (`quote.create`). */
  searchOpportunities(query: OpportunitySearch): Promise<SfOpportunitySearchResponse>;
  /** `GET /api/v1/salesforce/opportunities/:id` (`quote.read`). */
  getOpportunity(id: string): Promise<SfOpportunityDetail>;
  /** `POST /api/v1/quotes/drafts` (`quote.create`). */
  createDraft(body: CreateIntakeDraftBody): Promise<IntakeDraft>;
  /** `GET /api/v1/quotes/drafts/:id` (`quote.create`): the draft with its evaluation. */
  getDraft(id: string): Promise<IntakeDraft>;
  /** `PATCH /api/v1/quotes/drafts/:id` (`quote.create`): replaces the given top-level fields. */
  patchDraft(id: string, body: PatchIntakeDraftBody): Promise<IntakeDraft>;
  /** `POST /api/v1/quotes/drafts/:id/attachments` (`quote.create`, multipart). */
  uploadDraftAttachment(id: string, upload: DraftUpload): Promise<AttachmentUploadResponse>;
  /** `GET /api/v1/quotes/drafts/:id/attachments` (`quote.create`). */
  listDraftAttachments(id: string): Promise<AttachmentListResponse>;
  /** `GET /api/v1/quotes/:quoteNumber` (`quote.read`): what the user reads, figures included (MCP-06). */
  getQuote(quoteNumber: string): Promise<QuoteDetail>;
}

/** The query of `GET /salesforce/opportunities` (`SfOpportunitySearchQuery`), before it is a query string. */
export interface OpportunitySearch {
  q?: string | undefined;
  mine?: boolean | undefined;
  openOnly?: boolean | undefined;
  limit?: number | undefined;
}

/** One file for `POST /quotes/drafts/:id/attachments`. */
export interface DraftUpload {
  fileName: string;
  bytes: Uint8Array;
  kind: AttachmentKindValue;
  note?: string | undefined;
  /** For a drawing: the draft item's key (omitted: item 1). */
  itemKey?: string | undefined;
}

/**
 * An API error, from its problem+json body (RFC 9457): `status`, the `code` extension member and `detail`.
 * `status` 0 means QuoteFlow could not be reached or answered something that is not QuoteFlow's.
 */
export class QuoteFlowApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  /** Field-level validation errors, when the API sent them. */
  readonly errors: readonly { path: string; message: string }[] | undefined;

  constructor(
    status: number,
    code: string,
    detail: string,
    errors?: readonly { path: string; message: string }[],
  ) {
    super(`${detail} (${code}, ${status})`);
    this.name = 'QuoteFlowApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.errors = errors;
  }
}

export const isQuoteFlowApiError = (err: unknown): err is QuoteFlowApiError =>
  err instanceof QuoteFlowApiError;
