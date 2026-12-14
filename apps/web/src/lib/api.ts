import {
  ActivateScoringResponse,
  AdminReasonCodesResponse,
  AdminScoringResponse,
  AdminSettingsResponse,
  AdminUsersResponse,
  AdminValueListsResponse,
  AdminWorkflowResponse,
  ConnectorHealthResponse,
  DecisionLogResponse,
  ScoringPreviewResponse,
  type ActivateScoringDraftBody,
  type CreateReasonCodeBody,
  type CreateValueListEntryBody,
  type DecisionLogQuery,
  type ReorderBody,
  type ScoringModelBody,
  type UpdateGateBody,
  type UpdateOutcomeBody,
  type UpdateReasonCodeBody,
  type UpdateScoringDraftBody,
  type UpdateSettingBody,
  type UpdateStageBody,
  type UpdateUserScopeBody,
  type UpdateValueListEntryBody,
  AdoptionResponse,
  CreateFeedbackResponse,
  FeedbackItem,
  FeedbackListResponse,
  type CreateFeedbackBody,
  type UpdateFeedbackBody,
  EngineeringAnalyticsResponse,
  AnalyticsFiltersResponse,
  CycleTimeResponse,
  DashboardResponse,
  FirstPassResponse,
  FlowResponse,
  G1YieldResponse,
  GateComplianceResponse,
  OutcomesResponse,
  OverridesResponse,
  PipelineResponse,
  PriorityResponse,
  type DashboardRole,
  AttachmentDownloadResponse,
  AttachmentListResponse,
  AttachmentUploadResponse,
  BoardResponse,
  QuoteListResponse,
  HandoffResponse,
  RequoteConfirmResponse,
  RequoteResponse,
  RequoteSourceResponse,
  type RequoteBody,
  GenerateOfferLetterResponse,
  FieldFlagsResponse,
  type CreateFieldFlagRequest,
  type UpdateFieldFlagRequest,
  OfferLetterResponse,
  type GenerateOfferLetterBody,
  MyProposalsResponse,
  MyHandoffsResponse,
  OutcomesReport,
  type HandoffAssignBody,
  type HandoffPromiseDateBody,
  type HandoffBody,
  FinalReviewQueueResponse,
  PricingQueueResponse,
  PricingContext,
  PricingHistoryImportResponse,
  PricingHistorySearchResponse,
  LikeItemSearchResponse,
  LikeItemSuggestionsResponse,
  LikeItemUseResponse,
  type LikeItemEngUseBody,
  type LikeItemUseBody,
  PricingHistoryStatusResponse,
  type PricingHistorySearchQuery,
  QuotingDetail,
  ReviewSummary,
  type CapitalReadinessBody,
  type PricingRecordBody,
  AssignmentResponse,
  BulkReassignResponse,
  CapacityLoadResponse,
  PricerAssignmentResponse,
  type BulkReassignBody,
  type CapacitySignoffBody,
  EngineeringDetail,
  EngQueueResponse,
  MarkNotificationReadResponse,
  MarkNotificationsReadResponse,
  NotificationListResponse,
  PreferencesResponse,
  NotificationAdminResponse,
  OfferSentResponse,
  type RecordOfferSentBody,
  type UpdatePreferencesBody,
  StageTimesResponse,
  type CapacityEvidenceBody,
  type EngReviewBody,
  AuditListResponse,
  CommentResponse,
  OverrideListResponse,
  OverrideLogResponse,
  OverrideResponse,
  TimelineResponse,
  UsageReportResponse,
  UserSearchResponse,
  type AuditExportQuery,
  type AuditQuery,
  type CreateCommentBody,
  type CreateOverrideBody,
  type OverrideLogQuery,
  type TimelineFilter,
  GateDecisionResponse,
  GateQueueResponse,
  QuoteDetail,
  EscalationResponse,
  type CapitalFlagBody,
  type EscalationBody,
  type TermsBody,
  type EngineeringTermsBody,
  type CapitalTermsBody,
  type TermsExceptionDecisionBody,
  type G4SignoffBody,
  type GateDecisionBody,
  AuthConfigResponse,
  IntakeDraft,
  IntakeDraftListResponse,
  SfOpportunityDetail,
  SfOpportunitySearchResponse,
  SubmitIntakeResponse,
  type CreateIntakeDraftBody,
  type PatchIntakeDraftBody,
  ErfLinkageResponse,
  HealthResponse,
  IntegrationRunsResponse,
  MeResponse,
  ProblemDetails,
  PublicConfigResponse,
  SfSyncTriggerResponse,
  ModelSummaryBulkReadAgainResponse,
  ModelSummaryListResponse,
  ModelSummaryReadAgainResponse,
  type ChooseCostingColumnBody,
  SfWritebackPreview,
  SfWritebackRow,
  SfWritebackSummary,
  type SfWritebackSwitchBody,
  TimeBudgetResponse,
  type RequestMoreTimeBody,
} from '@ccq/contracts';
import { z } from 'zod';

import { getAuthSession } from '@/auth/session';

export class ApiError extends Error {
  constructor(public readonly problem: ProblemDetails) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
  }
  get status() {
    return this.problem.status;
  }
}

/** GET /queue/engineering filters (contracts `EngQueueQuery`), as sent on the URL. */
export interface EngQueueParams {
  tier?: string;
  engineer?: string;
  agedOver?: number;
  bucket?: string;
  productFamily?: string;
  q?: string;
  /** Lead review: `ready` = only what waits on the lead ("Ready for my review"). */
  review?: 'ready';
  /** FB-22 (N17-16): only what is "New" to the caller. */
  newToMe?: 'true';
}

/** GET /analytics/* filters: US Central days and single or comma-joined dimension values. */
export type AnalyticsQueryParams = {
  from?: string | undefined;
  to?: string | undefined;
  market?: string | undefined;
  productFamily?: string | undefined;
  kam?: string | undefined;
  region?: string | undefined;
};

/** GET /queue/pricing filters (contracts `PricingQueueQuery`), as sent on the URL. */
export interface PricingQueueParams {
  tier?: string;
  g2?: string;
  capital?: string;
  approved?: 'yes' | 'no';
  productFamily?: string;
  kam?: string;
  /** B-26: a pricer's id, `me` or `unassigned`. */
  pricer?: string;
  q?: string;
  /** Lead review: `ready` = only what waits on the pricing lead. */
  review?: 'ready';
}

/** GET /approvals?gate=G4 filters (contracts `FinalReviewQueueQuery`), as sent on the URL. */
export interface FinalReviewQueueParams {
  tier?: string;
  g2?: string;
  capital?: string;
  kam?: string;
  q?: string;
}

export const isApiError = (err: unknown, status?: number): err is ApiError =>
  err instanceof ApiError && (status === undefined || err.status === status);

interface RequestOptions {
  /** Statuses whose body is still valid data (health's 503). */
  okStatuses?: number[];
  /** Attach the signed-in user's credentials (every route except public ones). */
  auth?: boolean;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON request body. */
  body?: unknown;
}

/** `?a=1&b=2` from the defined, non-empty values (or ''). */
function queryString(params: Record<string, string | number | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
}

const quotePath = (quoteNumber: string) => `/api/v1/quotes/${encodeURIComponent(quoteNumber)}`;

async function getJson<S extends z.ZodType>(
  path: string,
  schema: S,
  { okStatuses = [], auth = true, method = 'GET', body }: RequestOptions = {},
): Promise<z.infer<S>> {
  const send = async (forceRefresh: boolean) => {
    const session = auth ? getAuthSession() : null;
    if (auth && !session) throw new Error('Not signed in');
    const authHeaders = session ? await session.headers({ forceRefresh }) : {};
    const headers: Record<string, string> = { accept: 'application/json', ...authHeaders };
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(path, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  };

  let res = await send(false);
  // A 401 usually means a stale token: re-acquire once, then give up.
  if (res.status === 401 && auth) res = await send(true);

  const payload: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok && !okStatuses.includes(res.status)) {
    const parsed = ProblemDetails.safeParse(payload);
    throw new ApiError(
      parsed.success
        ? parsed.data
        : { type: 'about:blank', title: res.statusText, status: res.status },
    );
  }
  return schema.parse(payload);
}

export const api = {
  // 503 still carries a valid health body (db: down), so treat it as data, not an error.
  health: () => getJson('/api/v1/health', HealthResponse, { okStatuses: [503], auth: false }),
  authConfig: () => getJson('/api/v1/auth/config', AuthConfigResponse, { auth: false }),
  me: () => getJson('/api/v1/me', MeResponse),
  /** B-23: the "Report an issue" button. */
  reportIssue: (body: CreateFeedbackBody) =>
    getJson('/api/v1/feedback', CreateFeedbackResponse, { method: 'POST', body }),
  publicConfig: () => getJson('/api/v1/config/public', PublicConfigResponse),
  integrationRuns: (source?: string) =>
    getJson(
      `/api/v1/admin/integrations${source ? `?source=${encodeURIComponent(source)}` : ''}`,
      IntegrationRunsResponse,
    ),
  // 202 = still running after 25 s; the body is still a valid result. `full` re-reads every opportunity.
  syncSalesforce: (full = false) =>
    getJson(`/api/v1/admin/salesforce/sync${full ? '?full=true' : ''}`, SfSyncTriggerResponse, {
      method: 'POST',
      okStatuses: [202],
    }),
  erfLinkage: () => getJson('/api/v1/admin/reports/erf-linkage', ErfLinkageResponse),

  // B-07 intake
  searchOpportunities: (p: { q: string; mine: boolean; limit?: number }) => {
    const qs = new URLSearchParams({
      q: p.q,
      mine: String(p.mine),
      openOnly: 'true',
      limit: String(p.limit ?? 20),
    });
    return getJson(`/api/v1/salesforce/opportunities?${qs}`, SfOpportunitySearchResponse);
  },
  opportunity: (id: string) =>
    getJson(`/api/v1/salesforce/opportunities/${encodeURIComponent(id)}`, SfOpportunityDetail),
  listDrafts: () => getJson('/api/v1/quotes/drafts?mine=true', IntakeDraftListResponse),
  getDraft: (id: string) => getJson(`/api/v1/quotes/drafts/${id}`, IntakeDraft),
  createDraft: (body: CreateIntakeDraftBody) =>
    getJson('/api/v1/quotes/drafts', IntakeDraft, { method: 'POST', body }),
  patchDraft: (id: string, body: PatchIntakeDraftBody) =>
    getJson(`/api/v1/quotes/drafts/${id}`, IntakeDraft, { method: 'PATCH', body }),
  deleteDraft: (id: string) =>
    getJson(`/api/v1/quotes/drafts/${id}`, z.null(), { method: 'DELETE' }),
  /** FB-01 (F-030): `scopeChanged` answers "Did the scope change?" after a G3 send-back. */
  submitDraft: (id: string, body?: { scopeChanged?: boolean }) =>
    getJson(`/api/v1/quotes/drafts/${id}/submit`, SubmitIntakeResponse, {
      method: 'POST',
      ...(body ? { body } : {}),
    }),

  // B-08 quotes, gates and rework
  quote: (quoteNumber: string) =>
    getJson(`/api/v1/quotes/${encodeURIComponent(quoteNumber)}`, QuoteDetail),
  gateQueue: (gateKey: string) =>
    getJson(`/api/v1/gates/${encodeURIComponent(gateKey)}/queue`, GateQueueResponse),
  decideGate: (quoteNumber: string, gateKey: string, body: GateDecisionBody) =>
    getJson(
      `/api/v1/quotes/${encodeURIComponent(quoteNumber)}/gates/${encodeURIComponent(gateKey)}/decisions`,
      GateDecisionResponse,
      { method: 'POST', body },
    ),
  startRework: (quoteNumber: string) =>
    getJson(`/api/v1/quotes/${encodeURIComponent(quoteNumber)}/rework`, IntakeDraft, {
      method: 'POST',
    }),

  // B-09 governed overrides
  requestOverride: (quoteNumber: string, body: CreateOverrideBody) =>
    getJson(`${quotePath(quoteNumber)}/overrides`, OverrideResponse, { method: 'POST', body }),
  quoteOverrides: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/overrides`, OverrideListResponse),
  overrideInbox: () => getJson('/api/v1/overrides?status=requested', OverrideListResponse),
  approveOverride: (id: string, note?: string) =>
    getJson(`/api/v1/overrides/${id}/approve`, OverrideResponse, {
      method: 'POST',
      body: note ? { note } : {},
    }),
  rejectOverride: (id: string, note: string) =>
    getJson(`/api/v1/overrides/${id}/reject`, OverrideResponse, { method: 'POST', body: { note } }),
  revertOverride: (id: string) =>
    getJson(`/api/v1/overrides/${id}/revert`, OverrideResponse, { method: 'POST' }),
  overrideLog: (q: Partial<OverrideLogQuery>) =>
    getJson(`/api/v1/admin/override-log${queryString(q)}`, OverrideLogResponse),

  // B-09 timeline and comments
  timeline: (quoteNumber: string, p: { filter?: TimelineFilter; cursor?: string | null }) =>
    getJson(
      `${quotePath(quoteNumber)}/timeline${queryString({ filter: p.filter, cursor: p.cursor })}`,
      TimelineResponse,
    ),
  addComment: (quoteNumber: string, body: CreateCommentBody) =>
    getJson(`${quotePath(quoteNumber)}/comments`, CommentResponse, { method: 'POST', body }),
  searchUsers: (q: string) => getJson(`/api/v1/users${queryString({ q })}`, UserSearchResponse),

  // B-10 engineering queue and Engineering Review
  /** List filters are comma-separated (`tier: 'CRITICAL,HIGH'`). */
  engQueue: (q: EngQueueParams = {}) =>
    getJson(`/api/v1/queue/engineering${queryString({ ...q })}`, EngQueueResponse),
  /** FB-61 (N1210-24): "Capacity by line" (engQueue.read). */
  capacityLoad: (q: CapacityLoadParams = {}) =>
    getJson(`/api/v1/capacity/load${queryString({ ...q })}`, CapacityLoadResponse),
  /** FB-61: the same groups as a CSV (audited as an export). */
  capacityLoadCsv: (q: CapacityLoadParams = {}) =>
    getCsv(`/api/v1/capacity/load.csv${queryString({ ...q })}`),
  /**
   * FB-16 (W13-15): `schedulerId` is the production scheduler, the second assignee: undefined leaves it
   * as it is, null clears it.
   */
  assignEngineer: (quoteNumber: string, engineerId: string, schedulerId?: string | null) =>
    getJson(`${quotePath(quoteNumber)}/assignment`, AssignmentResponse, {
      method: 'POST',
      body: { engineerId, ...(schedulerId !== undefined ? { schedulerId } : {}) },
    }),
  acceptEngReview: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/eng-review/accept`, EngineeringDetail, { method: 'POST' }),
  updateEngReview: (quoteNumber: string, body: EngReviewBody) =>
    getJson(`${quotePath(quoteNumber)}/eng-review`, EngineeringDetail, { method: 'PUT', body }),
  /** F-061: the capacity evidence as a CSV Blob (needs the bearer token; audited server-side). */
  capacityEvidenceCsv: (quoteNumber: string): Promise<Blob> =>
    getCsv(`${quotePath(quoteNumber)}/capacity-evidence.csv`),
  updateCapacityEvidence: (quoteNumber: string, body: CapacityEvidenceBody) =>
    getJson(`${quotePath(quoteNumber)}/capacity-evidence`, EngineeringDetail, {
      method: 'PUT',
      body,
    }),
  /** B-26 (A1): move an engineer's open work (or the listed quotes) to another engineer. */
  bulkReassignEngineering: (body: BulkReassignBody) =>
    getJson('/api/v1/queue/engineering/reassign', BulkReassignResponse, { method: 'POST', body }),
  /** B-26 (B5): the capacity owner's sign-off. */
  updateCapacitySignoff: (quoteNumber: string, body: CapacitySignoffBody) =>
    getJson(`${quotePath(quoteNumber)}/capacity-signoff`, EngineeringDetail, {
      method: 'PUT',
      body,
    }),
  // Lead review (2026-10-30): the engineer submits to the engineering lead, who may send it back.
  submitEngReviewToLead: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/eng-review/submit`, EngineeringDetail, { method: 'POST' }),
  /** FB-22 (N17-14): the production scheduler submits the capacity part to the engineering lead. */
  submitCapacityToLead: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/eng-review/submit-capacity`, EngineeringDetail, {
      method: 'POST',
    }),
  /** FB-16 (W13-19): `to` is the engineer (`assignee`, the default) or the production scheduler. */
  sendBackEngReview: (quoteNumber: string, note: string, to?: 'assignee' | 'scheduler') =>
    getJson(`${quotePath(quoteNumber)}/eng-review/send-back`, EngineeringDetail, {
      method: 'POST',
      body: { note, ...(to ? { to } : {}) },
    }),
  stageTimes: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/stage-times`, StageTimesResponse),
  // B-18 notifications and email preferences
  notifications: (q: { limit?: number; cursor?: string | undefined; unread?: boolean } = {}) =>
    getJson(
      `/api/v1/notifications${queryString({
        limit: q.limit,
        cursor: q.cursor,
        unread: q.unread ? 'true' : undefined,
      })}`,
      NotificationListResponse,
    ),
  markNotificationRead: (id: string) =>
    getJson(`/api/v1/notifications/${encodeURIComponent(id)}/read`, MarkNotificationReadResponse, {
      method: 'POST',
    }),
  markNotificationsRead: () =>
    getJson('/api/v1/notifications/read', MarkNotificationsReadResponse, { method: 'POST' }),
  preferences: () => getJson('/api/v1/me/preferences', PreferencesResponse),
  updatePreferences: (body: UpdatePreferencesBody) =>
    getJson('/api/v1/me/preferences', PreferencesResponse, { method: 'PUT', body }),
  /** FB-56 (N1210-17): the Admin's read-only view of every notice type and whether email is live. */
  notificationAdmin: () => getJson('/api/v1/admin/notifications', NotificationAdminResponse),

  // B-11 pricing queue and the Quoting tab
  pricingQueue: (q: PricingQueueParams = {}) =>
    getJson(`/api/v1/queue/pricing${queryString({ ...q })}`, PricingQueueResponse),
  /** B-26 (A6): the pricing lead assigns a pricer. */
  assignPricer: (quoteNumber: string, pricerId: string) =>
    getJson(`${quotePath(quoteNumber)}/pricing-assignment`, PricerAssignmentResponse, {
      method: 'POST',
      body: { pricerId },
    }),
  bulkReassignPricing: (body: BulkReassignBody) =>
    getJson('/api/v1/queue/pricing/reassign', BulkReassignResponse, { method: 'POST', body }),
  // Lead review: the pricer submits to the pricing lead, who may send it back.
  submitQuotingToLead: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/quoting/submit`, QuotingDetail, { method: 'POST' }),
  sendBackQuoting: (quoteNumber: string, note: string) =>
    getJson(`${quotePath(quoteNumber)}/quoting/send-back`, QuotingDetail, {
      method: 'POST',
      body: { note },
    }),
  updatePricingRecord: (quoteNumber: string, body: PricingRecordBody) =>
    getJson(`${quotePath(quoteNumber)}/pricing-record`, QuotingDetail, { method: 'PUT', body }),
  updateCapitalReadiness: (quoteNumber: string, body: CapitalReadinessBody) =>
    getJson(`${quotePath(quoteNumber)}/capital-readiness`, QuotingDetail, { method: 'PUT', body }),
  // FB-21 (N17-21): ask Finance for a payback model, or withdraw the request.
  requestPayback: (quoteNumber: string, note: string | null) =>
    getJson(`${quotePath(quoteNumber)}/quoting/payback-request`, QuotingDetail, {
      method: 'POST',
      body: { note },
    }),
  withdrawPayback: (quoteNumber: string, reason: string) =>
    getJson(`${quotePath(quoteNumber)}/quoting/payback-request/withdraw`, QuotingDetail, {
      method: 'POST',
      body: { reason },
    }),
  // B-15 pricing-app context (read-only; commercial roles only, 403 otherwise)
  pricingContext: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/pricing-context`, PricingContext),
  // B-15 (revised): the imported legacy pricing history (commercial roles) and its Admin import
  pricingHistory: (q: Partial<PricingHistorySearchQuery>) =>
    getJson(`/api/v1/pricing/history${queryString({ ...q })}`, PricingHistorySearchResponse),
  pricingHistoryStatus: () =>
    getJson('/api/v1/admin/pricing-history', PricingHistoryStatusResponse),
  // FB-60 (N1210-23): the like-item finder (every role but Finance; 409 while switched off).
  likeItemSearch: (q: Record<string, string | number | undefined | null>) =>
    getJson(`/api/v1/like-item/search${queryString(q)}`, LikeItemSearchResponse),
  likeItemSuggestions: (q: Record<string, string | number | undefined | null>) =>
    getJson(`/api/v1/like-item/suggestions${queryString(q)}`, LikeItemSuggestionsResponse),
  likeItemUse: (body: LikeItemUseBody) =>
    getJson('/api/v1/like-item/use', LikeItemUseResponse, { method: 'POST', body }),
  likeItemEngUse: (quoteNumber: string, body: LikeItemEngUseBody) =>
    getJson(`${quotePath(quoteNumber)}/eng-review/like-item-use`, LikeItemUseResponse, {
      method: 'POST',
      body,
    }),

  // B-12 Final Review: the approvals queue and the one-page review summary (decisions: decideGate, G4)
  finalReviewQueue: (q: FinalReviewQueueParams = {}) =>
    getJson(`/api/v1/approvals${queryString({ gate: 'G4', ...q })}`, FinalReviewQueueResponse),
  reviewSummary: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/review-summary`, ReviewSummary),

  // B-13 customer decision (G5 decisions: decideGate), the hand-off record and the outcomes report
  myProposals: () => getJson('/api/v1/quotes/mine/proposals', MyProposalsResponse),
  /** FB-44 (N1204-26): the caller's quotes in Commit & Hand Off. */
  myHandoffs: () => getJson('/api/v1/quotes/mine/handoffs', MyHandoffsResponse),
  updateHandoff: (quoteNumber: string, body: HandoffBody) =>
    getJson(`${quotePath(quoteNumber)}/handoff`, HandoffResponse, { method: 'PUT', body }),
  // FB-36 (N1201-11, N1201-12): the NPI hand-off lead assigns the NPI project engineer, a CSR lead the CSR.
  assignHandoffNpiEngineer: (quoteNumber: string, body: HandoffAssignBody) =>
    getJson(`${quotePath(quoteNumber)}/handoff/npi-engineer`, HandoffResponse, {
      method: 'PUT',
      body,
    }),
  assignHandoffCsr: (quoteNumber: string, body: HandoffAssignBody) =>
    getJson(`${quotePath(quoteNumber)}/handoff/csr`, HandoffResponse, { method: 'PUT', body }),
  // FB-39 (N1203-13): the promise date on the hand-off.
  setHandoffPromiseDate: (quoteNumber: string, body: HandoffPromiseDateBody) =>
    getJson(`${quotePath(quoteNumber)}/handoff/promise-date`, HandoffResponse, {
      method: 'PUT',
      body,
    }),
  outcomesReport: () => getJson('/api/v1/admin/reports/outcomes', OutcomesReport),
  // FB-26 (N17-30): the linked re-quote of an expired quote, and its "From the expired quote" panel.
  startRequote: (quoteNumber: string, body: RequoteBody) =>
    getJson(`${quotePath(quoteNumber)}/requote`, RequoteResponse, { method: 'POST', body }),
  requoteSource: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/requote-source`, RequoteSourceResponse),
  // FB-62 (N1210-25): "Nothing has changed: confirm" on an unchanged re-quote (all three ticked).
  confirmRequoteUnchanged: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/requote-confirm`, RequoteConfirmResponse, {
      method: 'POST',
      body: { costLines: true, packOut: true, capacity: true },
    }),

  // FB-20 (F-070): the customer offer letter (Word), made after Final Review approves the quote.
  offerLetter: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/offer-letter`, OfferLetterResponse),
  generateOfferLetter: (quoteNumber: string, body: GenerateOfferLetterBody) =>
    getJson(`${quotePath(quoteNumber)}/offer-letter`, GenerateOfferLetterResponse, {
      method: 'POST',
      body,
    }),
  /** FB-56 (N1210-18): "Sent on <date>" or "Not yet". */
  recordOfferSent: (quoteNumber: string, body: RecordOfferSentBody) =>
    getJson(`${quotePath(quoteNumber)}/offer-sent`, OfferSentResponse, { method: 'POST', body }),
  undoOfferSent: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/offer-sent`, OfferSentResponse, { method: 'DELETE' }),

  // FB-38 (N1203-10; provisional, switched off): flag an intake answer for the KAM before a send-back.
  fieldFlags: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/field-flags`, FieldFlagsResponse),
  createFieldFlag: (quoteNumber: string, body: CreateFieldFlagRequest) =>
    getJson(`${quotePath(quoteNumber)}/field-flags`, FieldFlagsResponse, { method: 'POST', body }),
  updateFieldFlag: (quoteNumber: string, id: string, body: UpdateFieldFlagRequest) =>
    getJson(`${quotePath(quoteNumber)}/field-flags/${id}`, FieldFlagsResponse, {
      method: 'PATCH',
      body,
    }),
  clearFieldFlag: (quoteNumber: string, id: string) =>
    getJson(`${quotePath(quoteNumber)}/field-flags/${id}`, FieldFlagsResponse, {
      method: 'DELETE',
    }),

  // FB-57 (N1210-19; provisional, switched off): the time budget line and "I need more time".
  timeBudget: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/time-budget`, TimeBudgetResponse),
  askForMoreTime: (quoteNumber: string, body: RequestMoreTimeBody) =>
    getJson(`${quotePath(quoteNumber)}/time-notes`, TimeBudgetResponse, { method: 'POST', body }),

  // B-26 commercial: the capital-likely flag, the terms check and Legal review, escalations
  setCapitalFlag: (quoteNumber: string, body: CapitalFlagBody) =>
    getJson(`${quotePath(quoteNumber)}/capital-flag`, QuoteDetail, { method: 'PUT', body }),
  updateTerms: (quoteNumber: string, body: TermsBody) =>
    getJson(`${quotePath(quoteNumber)}/terms`, QuoteDetail, { method: 'PUT', body }),
  // FB-08 (F-021, F-068, T-007, F-082): Engineering's terms, the approver's capital terms, the pricing
  // lead's exception decision and the extra Final Review sign-offs.
  updateEngineeringTerms: (quoteNumber: string, body: EngineeringTermsBody) =>
    getJson(`${quotePath(quoteNumber)}/terms/engineering`, QuoteDetail, { method: 'PUT', body }),
  updateCapitalTerms: (quoteNumber: string, body: CapitalTermsBody) =>
    getJson(`${quotePath(quoteNumber)}/terms/capital`, QuoteDetail, { method: 'PUT', body }),
  decideTermsException: (quoteNumber: string, body: TermsExceptionDecisionBody) =>
    getJson(`${quotePath(quoteNumber)}/terms/exception/decision`, QuoteDetail, {
      method: 'POST',
      body,
    }),
  signFinalReview: (quoteNumber: string, body: G4SignoffBody) =>
    getJson(`${quotePath(quoteNumber)}/final-review/signoffs`, QuoteDetail, {
      method: 'POST',
      body,
    }),
  escalate: (quoteNumber: string, body: EscalationBody) =>
    getJson(`${quotePath(quoteNumber)}/escalations`, EscalationResponse, { method: 'POST', body }),

  // B-17 role dashboards and operational analytics. Every figure is computed on the server.
  dashboard: (role: DashboardRole) => getJson(`/api/v1/dashboards/${role}`, DashboardResponse),
  analyticsFilters: () => getJson('/api/v1/analytics/filters', AnalyticsFiltersResponse),
  analyticsPipeline: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/pipeline${queryString(q)}`, PipelineResponse),
  analyticsCycleTime: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/cycle-time${queryString(q)}`, CycleTimeResponse),
  analyticsFlow: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/flow${queryString(q)}`, FlowResponse),
  analyticsOutcomes: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/outcomes${queryString(q)}`, OutcomesResponse),
  analyticsFirstPass: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/first-pass${queryString(q)}`, FirstPassResponse),
  analyticsG1Yield: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/g1-yield${queryString(q)}`, G1YieldResponse),
  analyticsOverrides: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/overrides${queryString(q)}`, OverridesResponse),
  analyticsGateCompliance: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/gate-compliance${queryString(q)}`, GateComplianceResponse),
  analyticsPriority: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/priority${queryString(q)}`, PriorityResponse),
  analyticsAdoption: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/adoption${queryString(q)}`, AdoptionResponse),
  // B-26 (A5): the Engineering lens (engQueue.read).
  analyticsEngineering: (q: AnalyticsQueryParams) =>
    getJson(`/api/v1/analytics/engineering${queryString(q)}`, EngineeringAnalyticsResponse),

  // B-09 usage audit (Leadership + Admin)
  auditEvents: (q: Partial<AuditQuery>) =>
    getJson(`/api/v1/admin/audit${queryString(q)}`, AuditListResponse),
  usageReport: (q: { from?: string | undefined; to?: string | undefined }) =>
    getJson(`/api/v1/admin/reports/usage${queryString(q)}`, UsageReportResponse),
  /** The CSV export as a Blob (it needs the bearer token, so it can't be a plain link). */
  auditExport: (q: Partial<AuditExportQuery>): Promise<Blob> =>
    getCsv(`/api/v1/admin/audit/export.csv${queryString(q)}`),

  // B-14 pipeline views. The query is the URL's filters (lib/pipeline-search), passed through.
  quotes: (q: Record<string, string>) =>
    getJson(`/api/v1/quotes${queryString(q)}`, QuoteListResponse),
  board: (q: Record<string, string>) =>
    getJson(`/api/v1/quotes/board${queryString(q)}`, BoardResponse),
  /** The filtered list as CSV (audited server-side; 422 above 5,000 rows). */
  quotesExport: (q: Record<string, string>): Promise<Blob> =>
    getCsv(`/api/v1/quotes/export.csv${queryString(q)}`),

  // B-16 attachments (uploads: uploadAttachment below, for progress)
  quoteAttachments: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/attachments`, AttachmentListResponse),
  /** FB-14 (D-013): the summaries read from the current costing / payback / price table models. */
  modelSummaries: (quoteNumber: string) =>
    getJson(`${quotePath(quoteNumber)}/model-summaries`, ModelSummaryListResponse),
  /** FB-40: read the current version of a Quoting model again against today's maps (audited). */
  readModelSummaryAgain: (quoteNumber: string, attachmentId: string) =>
    getJson(
      `${quotePath(quoteNumber)}/attachments/${attachmentId}/model-summary/read-again`,
      ModelSummaryReadAgainResponse,
      { method: 'POST' },
    ),
  /** FB-40: the costing column that prices an item on the offer letter (audited). */
  chooseCostingColumn: (quoteNumber: string, itemId: string, body: ChooseCostingColumnBody) =>
    getJson(`${quotePath(quoteNumber)}/items/${itemId}/costing-column`, ModelSummaryListResponse, {
      method: 'PUT',
      body,
    }),
  /** FB-40 (Admin): read again every current model version the maps could not read, 50 at a time. */
  readModelSummariesAgain: () =>
    getJson('/api/v1/admin/model-summaries/read-again', ModelSummaryBulkReadAgainResponse, {
      method: 'POST',
    }),
  draftAttachments: (draftId: string) =>
    getJson(`/api/v1/quotes/drafts/${draftId}/attachments`, AttachmentListResponse),
  /** A short-lived link (the download is authorized and audited server-side first). */
  attachmentLink: (id: string) =>
    getJson(`/api/v1/attachments/${id}/download?format=json`, AttachmentDownloadResponse),
  removeAttachment: (id: string) =>
    getJson(`/api/v1/attachments/${id}`, z.null(), { method: 'DELETE' }),

  // B-19 admin configuration console (reads config.read; writes config.manage, each with a reason)
  admin: {
    valueLists: () => getJson('/api/v1/admin/config/value-lists', AdminValueListsResponse),
    createValueListEntry: (body: CreateValueListEntryBody) =>
      getJson('/api/v1/admin/config/value-lists', Created, { method: 'POST', body }),
    updateValueListEntry: (id: string, body: UpdateValueListEntryBody) =>
      getJson(`/api/v1/admin/config/value-lists/${id}`, Saved, { method: 'PATCH', body }),
    reorderValueList: (listKey: string, body: ReorderBody) =>
      getJson(`/api/v1/admin/config/value-lists/${encodeURIComponent(listKey)}/order`, Ok, {
        method: 'PUT',
        body,
      }),
    reasonCodes: () => getJson('/api/v1/admin/config/reason-codes', AdminReasonCodesResponse),
    createReasonCode: (body: CreateReasonCodeBody) =>
      getJson('/api/v1/admin/config/reason-codes', Created, { method: 'POST', body }),
    updateReasonCode: (id: string, body: UpdateReasonCodeBody) =>
      getJson(`/api/v1/admin/config/reason-codes/${id}`, Saved, { method: 'PATCH', body }),
    reorderReasonCodes: (context: string, body: ReorderBody) =>
      getJson(`/api/v1/admin/config/reason-codes/${encodeURIComponent(context)}/order`, Ok, {
        method: 'PUT',
        body,
      }),
    workflow: () => getJson('/api/v1/admin/config/workflow', AdminWorkflowResponse),
    updateStage: (key: string, body: UpdateStageBody) =>
      getJson(`/api/v1/admin/config/stages/${encodeURIComponent(key)}`, Saved, {
        method: 'PATCH',
        body,
      }),
    feedbackScreenshot: (id: string) =>
      getCsv(`/api/v1/admin/feedback/${encodeURIComponent(id)}/screenshot`, 'image/*'),
    updateGate: (key: string, body: UpdateGateBody) =>
      getJson(`/api/v1/admin/config/gates/${encodeURIComponent(key)}`, Saved, {
        method: 'PATCH',
        body,
      }),
    updateOutcome: (gateKey: string, key: string, body: UpdateOutcomeBody) =>
      getJson(
        `/api/v1/admin/config/gates/${encodeURIComponent(gateKey)}/outcomes/${encodeURIComponent(key)}`,
        Saved,
        { method: 'PATCH', body },
      ),
    settings: () => getJson('/api/v1/admin/config/settings', AdminSettingsResponse),
    updateSetting: (key: string, body: UpdateSettingBody) =>
      getJson(`/api/v1/admin/config/settings/${encodeURIComponent(key)}`, Saved, {
        method: 'PATCH',
        body,
      }),
    scoring: () => getJson('/api/v1/admin/config/scoring', AdminScoringResponse),
    previewScoring: (model: ScoringModelBody) =>
      getJson('/api/v1/admin/config/scoring/preview', ScoringPreviewResponse, {
        method: 'POST',
        body: { model },
      }),
    // FB-10: the SAVED draft against the live model on the open quotes.
    previewScoringDraft: () =>
      getJson('/api/v1/admin/config/scoring/draft/preview', ScoringPreviewResponse),
    createScoringDraft: (changeReason: string) =>
      getJson(
        '/api/v1/admin/config/scoring/draft',
        z.object({ id: z.string(), modelVersion: z.number() }),
        { method: 'POST', body: { changeReason } },
      ),
    updateScoringDraft: (body: UpdateScoringDraftBody) =>
      getJson('/api/v1/admin/config/scoring/draft', Saved, { method: 'PUT', body }),
    activateScoringDraft: (body: ActivateScoringDraftBody) =>
      getJson('/api/v1/admin/config/scoring/draft/activate', ActivateScoringResponse, {
        method: 'POST',
        body,
      }),
    discardScoringDraft: (body: { version: number; changeReason: string }) =>
      getJson('/api/v1/admin/config/scoring/draft/discard', Ok, { method: 'POST', body }),
    users: () => getJson('/api/v1/admin/users', AdminUsersResponse),
    updateUserScope: (id: string, body: UpdateUserScopeBody) =>
      getJson(`/api/v1/admin/users/${id}/scope`, Ok, { method: 'PUT', body }),
    connectorHealth: () => getJson('/api/v1/admin/integrations/health', ConnectorHealthResponse),
    // B-23 Admin → Feedback triage.
    feedback: (status?: string) =>
      getJson(`/api/v1/admin/feedback${queryString({ status })}`, FeedbackListResponse),
    updateFeedback: (id: string, body: UpdateFeedbackBody) =>
      getJson(`/api/v1/admin/feedback/${encodeURIComponent(id)}`, FeedbackItem, {
        method: 'PATCH',
        body,
      }),
    decisionLog: (q: Partial<DecisionLogQuery>) =>
      getJson(`/api/v1/admin/config/decision-log${queryString(q)}`, DecisionLogResponse),
    decisionLogExport: (q: Partial<DecisionLogQuery>): Promise<Blob> =>
      getCsv(`/api/v1/admin/config/decision-log/export.csv${queryString(q)}`),
    // FB-29: Admin → Integrations → Salesforce write-back.
    sfWriteback: () => getJson('/api/v1/admin/salesforce/writeback', SfWritebackSummary),
    setSfWriteback: (body: SfWritebackSwitchBody) =>
      getJson('/api/v1/admin/salesforce/writeback', SfWritebackSummary, { method: 'PUT', body }),
    retrySfWrite: (id: string) =>
      getJson(
        `/api/v1/admin/salesforce/writeback/${encodeURIComponent(id)}/retry`,
        SfWritebackRow,
        {
          method: 'POST',
        },
      ),
    skipSfWrite: (id: string) =>
      getJson(`/api/v1/admin/salesforce/writeback/${encodeURIComponent(id)}/skip`, SfWritebackRow, {
        method: 'POST',
      }),
    previewSfWrite: (quoteNumber: string) =>
      getJson(
        `/api/v1/admin/salesforce/writeback/preview${queryString({ quoteNumber })}`,
        SfWritebackPreview,
      ),
  },
};

const Created = z.object({ id: z.string() });
const Saved = z.object({ id: z.string(), version: z.number() });
const Ok = z.object({ ok: z.literal(true) });

/** Where an upload goes: a quote (any stage) or an open intake draft. */
export type AttachmentTarget = { quoteNumber: string } | { draftId: string };

export const attachmentsPath = (target: AttachmentTarget, kind?: string) =>
  'quoteNumber' in target
    ? // FB-07 (F-083): the ROI model has its own route (Finance holds roi.upload, not attachment.upload).
      kind === 'roi_model'
      ? `${quotePath(target.quoteNumber)}/roi-model`
      : `${quotePath(target.quoteNumber)}/attachments`
    : `/api/v1/quotes/drafts/${target.draftId}/attachments`;

export interface UploadHandle {
  promise: Promise<AttachmentUploadResponse>;
  abort: () => void;
}

/**
 * Upload one file with progress (XMLHttpRequest: fetch has no upload progress). The text fields go
 * first, `size` included, because the server streams the file straight to SharePoint, whose upload
 * session needs the total up front.
 */
export function uploadAttachment(
  target: AttachmentTarget,
  file: File,
  /** FB-19: `itemKey` names the item a drawing is for (a draft item's key or a quote item's id). */
  fields: { kind: string; note?: string; itemKey?: string },
  onProgress: (fraction: number) => void,
): UploadHandle {
  let xhr: XMLHttpRequest | null = null;
  let aborted = false;
  const send = async (forceRefresh: boolean): Promise<{ status: number; body: unknown }> => {
    const session = getAuthSession();
    if (!session) throw new Error('Not signed in');
    const headers = await session.headers({ forceRefresh });
    const form = new FormData();
    form.append('kind', fields.kind);
    if (fields.note) form.append('note', fields.note);
    if (fields.itemKey) form.append('itemKey', fields.itemKey);
    form.append('size', String(file.size));
    form.append('file', file, file.name);
    return new Promise((resolve, reject) => {
      if (aborted) return reject(new DOMException('Upload cancelled', 'AbortError'));
      const req = new XMLHttpRequest();
      xhr = req;
      req.open('POST', attachmentsPath(target, fields.kind));
      req.setRequestHeader('accept', 'application/json');
      for (const [k, v] of Object.entries(headers)) req.setRequestHeader(k, v);
      req.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
      req.onload = () => {
        let body: unknown = null;
        try {
          body = JSON.parse(req.responseText);
        } catch {
          body = null;
        }
        resolve({ status: req.status, body });
      };
      req.onerror = () => reject(new Error('The connection dropped during the upload'));
      req.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
      req.send(form);
    });
  };
  const promise = (async () => {
    let res = await send(false);
    if (res.status === 401) res = await send(true);
    if (res.status < 200 || res.status >= 300) {
      const parsed = ProblemDetails.safeParse(res.body);
      throw new ApiError(
        parsed.success
          ? parsed.data
          : { type: 'about:blank', title: 'Upload failed', status: res.status },
      );
    }
    return AttachmentUploadResponse.parse(res.body);
  })();
  return {
    promise,
    abort: () => {
      aborted = true;
      xhr?.abort();
    },
  };
}

/**
 * B-15: send the pricing-app export to the Admin import. `apply` false checks the file and reports;
 * true writes it. One request, no progress (the file is ~30 MB; the server answers in under a minute).
 */
export async function importPricingHistory(
  file: File,
  apply: boolean,
): Promise<PricingHistoryImportResponse> {
  const send = async (forceRefresh: boolean) => {
    const session = getAuthSession();
    if (!session) throw new Error('Not signed in');
    const form = new FormData();
    form.append('file', file, file.name);
    return fetch(`/api/v1/admin/pricing-history/import?apply=${apply}`, {
      method: 'POST',
      headers: { accept: 'application/json', ...(await session.headers({ forceRefresh })) },
      body: form,
    });
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);
  const payload: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = ProblemDetails.safeParse(payload);
    throw new ApiError(
      parsed.success
        ? parsed.data
        : { type: 'about:blank', title: 'Import failed', status: res.status },
    );
  }
  return PricingHistoryImportResponse.parse(payload);
}

/** FB-61: the "Capacity by line" filters and page. */
export interface CapacityLoadParams {
  site?: string;
  line?: string;
  mine?: 'true';
  page?: number;
  pageSize?: number;
}

/** A signed-in GET of a file (CSV exports; B-23 feedback screenshots). */
async function getCsv(path: string, accept = 'text/csv'): Promise<Blob> {
  const session = getAuthSession();
  if (!session) throw new Error('Not signed in');
  const res = await fetch(path, {
    headers: { accept, ...(await session.headers({ forceRefresh: false })) },
  });
  if (!res.ok) {
    const parsed = ProblemDetails.safeParse(await res.json().catch(() => null));
    throw new ApiError(
      parsed.success
        ? parsed.data
        : { type: 'about:blank', title: res.statusText, status: res.status },
    );
  }
  return res.blob();
}

/** Save a Blob as a file (the CSV exports). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
