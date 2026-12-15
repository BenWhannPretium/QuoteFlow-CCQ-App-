import type { Permission } from '@ccq/domain';

import type { RoutePermission } from '../../src/plugins/auth';

/**
 * Every /api route, with the permission it declares and a valid sample request.
 * The matrix test fails if a registered route is missing here, so add each new route as you build it.
 * `url` is the concrete URL to call (fill path params with sample ids); `route` is the Fastify pattern.
 */
const SAMPLE_DRAFT_ID = '019a0000-0000-7000-8000-00000000d7a1';
/** A well-formed quote number no seed uses, so allowed roles get 404 (not 403). */
const SAMPLE_QUOTE = 'CCQ-2099-99999';
/** An override id nothing uses, so allowed roles get 404 (not 403). */
const SAMPLE_OVERRIDE = '019a0000-0000-7000-8000-0000000000e1';
/** A notification id nothing uses, so every role gets 404 (it is nobody's). */
const SAMPLE_NOTIFICATION = '019a0000-0000-7000-8000-0000000000b8';
/** An attachment id nothing uses, so allowed roles get 404 (not 403). */
const SAMPLE_ATTACHMENT = '019a0000-0000-7000-8000-0000000000a7';
/** A config row / user id nothing uses, so allowed roles get 404 (not 403). */
const SAMPLE_CONFIG_ID = '019a0000-0000-7000-8000-0000000000c0';
/** A feedback id nothing uses, so Admin gets 404 (not 403). */
const SAMPLE_FEEDBACK = '019a0000-0000-7000-8000-0000000000f0';

export interface RegisteredRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  route: string;
  url?: string;
  permission: RoutePermission | 'public';
  /**
   * A permission the service checks on top of the route's own (B-17 `/dashboards/:role` opens a role's
   * dashboard only with the permission behind it). Roles without it are denied (403), not just those
   * without the route's permission.
   */
  requires?: Permission;
  /**
   * Required for `public` and `authenticated` routes (routeMatrix.test.ts enforces it): why the route
   * needs no matrix permission. Every other route is gated by a permission in PERMISSION_MATRIX.
   */
  reason?: string;
  sampleBody?: unknown;
  /**
   * MCP-01: the route is open to AI assistants' requests (`config.agentAllowed` on the route; kept equal by
   * routeMatrix.test.ts). Every other non-public route answers an assistant 403 `agent_not_allowed`.
   */
  agentAllowed?: true;
}

export const ROUTE_REGISTRY: RegisteredRoute[] = [
  {
    method: 'GET',
    route: '/api/v1/health',
    permission: 'public',
    reason:
      'Liveness/readiness probe for App Service and the availability alert: no data, no identity',
  },
  {
    method: 'GET',
    route: '/api/v1/auth/config',
    permission: 'public',
    reason:
      'MSAL bootstrap (tenant, client id, auth mode): the SPA needs it before anyone can sign in',
  },
  {
    method: 'GET',
    route: '/api/v1/me',
    permission: 'authenticated',
    reason: "The caller's own profile, roles and permissions",
    agentAllowed: true,
  },
  { method: 'GET', route: '/api/v1/config/public', permission: 'quote.read', agentAllowed: true },
  // B-06 Salesforce (SF_MODE=fake in tests). The detail id is a syntactically valid id that
  // neither the snapshot nor the fake knows, so allowed roles get 404 (not 403).
  {
    method: 'GET',
    route: '/api/v1/salesforce/opportunities',
    url: '/api/v1/salesforce/opportunities?q=packaging&openOnly=true',
    permission: 'quote.create',
    agentAllowed: true,
  },
  {
    method: 'GET',
    route: '/api/v1/salesforce/opportunities/:id',
    url: '/api/v1/salesforce/opportunities/006000000000000AAA',
    permission: 'quote.read',
    agentAllowed: true,
  },
  // The matrix app has a database, so the allowed POST runs a real sync against the fake reader.
  { method: 'POST', route: '/api/v1/admin/salesforce/sync', permission: 'config.manage' },
  { method: 'GET', route: '/api/v1/admin/integrations', permission: 'config.read' },
  { method: 'GET', route: '/api/v1/admin/reports/erf-linkage', permission: 'config.manage' },
  // B-19 admin configuration console: reads config.read (Leadership + Admin), writes config.manage.
  // Sample write bodies fail validation (400) or name nothing (404), so the matrix changes no config.
  { method: 'GET', route: '/api/v1/admin/integrations/health', permission: 'config.read' },
  { method: 'GET', route: '/api/v1/admin/config/value-lists', permission: 'config.read' },
  {
    method: 'POST',
    route: '/api/v1/admin/config/value-lists',
    permission: 'config.manage',
    sampleBody: { listKey: 'resin', code: 'X', label: 'X', changeReason: '' },
  },
  {
    method: 'PATCH',
    route: '/api/v1/admin/config/value-lists/:id',
    url: `/api/v1/admin/config/value-lists/${SAMPLE_CONFIG_ID}`,
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: 'matrix test', label: 'x' },
  },
  {
    method: 'PUT',
    route: '/api/v1/admin/config/value-lists/:listKey/order',
    url: '/api/v1/admin/config/value-lists/resin/order',
    permission: 'config.manage',
    sampleBody: { items: [], changeReason: 'matrix test' },
  },
  { method: 'GET', route: '/api/v1/admin/config/reason-codes', permission: 'config.read' },
  {
    method: 'POST',
    route: '/api/v1/admin/config/reason-codes',
    permission: 'config.manage',
    sampleBody: { context: 'lost', code: 'X', label: 'X', changeReason: '' },
  },
  {
    method: 'PATCH',
    route: '/api/v1/admin/config/reason-codes/:id',
    url: `/api/v1/admin/config/reason-codes/${SAMPLE_CONFIG_ID}`,
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: 'matrix test', label: 'x' },
  },
  {
    method: 'PUT',
    route: '/api/v1/admin/config/reason-codes/:context/order',
    url: '/api/v1/admin/config/reason-codes/lost/order',
    permission: 'config.manage',
    sampleBody: { items: [], changeReason: 'matrix test' },
  },
  { method: 'GET', route: '/api/v1/admin/config/workflow', permission: 'config.read' },
  {
    method: 'PATCH',
    route: '/api/v1/admin/config/stages/:key',
    url: '/api/v1/admin/config/stages/NO_SUCH_STAGE',
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: 'matrix test', label: 'x' },
  },
  {
    method: 'PATCH',
    route: '/api/v1/admin/config/gates/:key',
    url: '/api/v1/admin/config/gates/NO_SUCH_GATE',
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: 'matrix test', label: 'x' },
  },
  {
    method: 'PATCH',
    route: '/api/v1/admin/config/gates/:gateKey/outcomes/:key',
    url: '/api/v1/admin/config/gates/G1/outcomes/no_such_outcome',
    permission: 'config.manage',
    // FB-17 (W13-22): the same route switches an outcome on or off, so the matrix posts the toggle.
    sampleBody: { version: 1, changeReason: 'matrix test', label: 'x', active: false },
  },
  { method: 'GET', route: '/api/v1/admin/config/settings', permission: 'config.read' },
  {
    method: 'PATCH',
    route: '/api/v1/admin/config/settings/:key',
    url: '/api/v1/admin/config/settings/no_such_setting',
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: 'matrix test', value: 1 },
  },
  { method: 'GET', route: '/api/v1/admin/config/scoring', permission: 'config.read' },
  {
    method: 'POST',
    route: '/api/v1/admin/config/scoring/preview',
    permission: 'config.read',
    sampleBody: { model: { attributes: [], tiers: [], unknownScore: 50 } },
  },
  // FB-10: the saved draft against the live model on the open quotes (allowed roles get 404 or 200).
  { method: 'GET', route: '/api/v1/admin/config/scoring/draft/preview', permission: 'config.read' },
  {
    method: 'POST',
    route: '/api/v1/admin/config/scoring/draft',
    permission: 'config.manage',
    sampleBody: { changeReason: '' },
  },
  {
    method: 'PUT',
    route: '/api/v1/admin/config/scoring/draft',
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: '', model: {} },
  },
  {
    method: 'POST',
    route: '/api/v1/admin/config/scoring/draft/activate',
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: '' },
  },
  {
    method: 'POST',
    route: '/api/v1/admin/config/scoring/draft/discard',
    permission: 'config.manage',
    sampleBody: { version: 1, changeReason: '' },
  },
  { method: 'GET', route: '/api/v1/admin/users', permission: 'config.read' },
  {
    method: 'PUT',
    route: '/api/v1/admin/users/:id/scope',
    url: `/api/v1/admin/users/${SAMPLE_CONFIG_ID}/scope`,
    permission: 'config.manage',
    sampleBody: { version: null, changeReason: '', type: 'all' },
  },
  { method: 'GET', route: '/api/v1/admin/config/decision-log', permission: 'config.read' },
  {
    method: 'GET',
    route: '/api/v1/admin/config/decision-log/export.csv',
    permission: 'config.read',
  },
  // B-07 intake drafts. The sample id is a draft nobody owns, so allowed roles get 404 (not 403);
  // the allowed POST creates a real (empty) draft for the caller.
  {
    method: 'POST',
    route: '/api/v1/quotes/drafts',
    permission: 'quote.create',
    sampleBody: { data: {} },
    agentAllowed: true,
  },
  { method: 'GET', route: '/api/v1/quotes/drafts', permission: 'quote.create' },
  {
    method: 'GET',
    route: '/api/v1/quotes/drafts/:id',
    url: `/api/v1/quotes/drafts/${SAMPLE_DRAFT_ID}`,
    permission: 'quote.create',
    agentAllowed: true,
  },
  {
    method: 'PATCH',
    route: '/api/v1/quotes/drafts/:id',
    url: `/api/v1/quotes/drafts/${SAMPLE_DRAFT_ID}`,
    permission: 'quote.create',
    sampleBody: { step: 2 },
    agentAllowed: true,
  },
  {
    method: 'DELETE',
    route: '/api/v1/quotes/drafts/:id',
    url: `/api/v1/quotes/drafts/${SAMPLE_DRAFT_ID}`,
    permission: 'quote.create',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/drafts/:id/submit',
    url: `/api/v1/quotes/drafts/${SAMPLE_DRAFT_ID}/submit`,
    permission: 'quote.create',
  },
  // B-08 quote reads, rework and the generic gate-decision route. The route floor is quote.read;
  // the gate's decider permission is checked by the domain (see gates.int.test.ts for "only
  // SalesLeader decides G1").
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/rework',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/rework`,
    permission: 'quote.create',
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}`,
    permission: 'quote.read',
    agentAllowed: true,
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/gates/:gateKey/decisions',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/gates/G1/decisions`,
    permission: 'quote.read',
    sampleBody: { outcomeKey: 'advance' },
  },
  {
    method: 'GET',
    route: '/api/v1/gates/:gateKey/queue',
    url: '/api/v1/gates/G1/queue',
    permission: 'quote.read',
  },
  // B-09 governed overrides. Floors are matrix permissions; the per-field approver config and segregation
  // are domain checks (overrides.int.test.ts). Revert's floor is quote.read: a KAM may revert a
  // self-applied ship-to they made.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/overrides',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/overrides`,
    permission: 'override.request',
    sampleBody: { field: 'priority_tier', requestedValue: 'HIGH', justification: 'x'.repeat(20) },
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/overrides',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/overrides`,
    permission: 'quote.read',
  },
  { method: 'GET', route: '/api/v1/overrides', permission: 'override.approve' },
  {
    method: 'POST',
    route: '/api/v1/overrides/:id/approve',
    url: `/api/v1/overrides/${SAMPLE_OVERRIDE}/approve`,
    permission: 'override.approve',
    sampleBody: {},
  },
  {
    method: 'POST',
    route: '/api/v1/overrides/:id/reject',
    url: `/api/v1/overrides/${SAMPLE_OVERRIDE}/reject`,
    permission: 'override.approve',
    sampleBody: { note: 'no' },
  },
  {
    method: 'POST',
    route: '/api/v1/overrides/:id/revert',
    url: `/api/v1/overrides/${SAMPLE_OVERRIDE}/revert`,
    permission: 'quote.read',
  },
  { method: 'GET', route: '/api/v1/admin/override-log', permission: 'overrideLog.read' },
  // B-09 timeline, comments and the @mention picker.
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/timeline',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/timeline`,
    permission: 'quote.read',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/comments',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/comments`,
    permission: 'quote.read',
    sampleBody: { body: 'hello' },
  },
  {
    method: 'GET',
    route: '/api/v1/users',
    url: '/api/v1/users?q=a',
    permission: 'quote.read',
  },
  // B-09 usage audit (audit.read = Leadership + Admin).
  { method: 'GET', route: '/api/v1/admin/audit', permission: 'audit.read' },
  { method: 'GET', route: '/api/v1/admin/audit/export.csv', permission: 'audit.read' },
  { method: 'GET', route: '/api/v1/admin/reports/usage', permission: 'audit.read' },
  // B-10 engineering queue and Engineering Review. The queue needs engQueue.read. Assignment's floor
  // is quote.read (a backup assigner may hold no queue.assign); the domain then requires queue.assign
  // or the backup setting (engineering.int.test.ts: KAM 403, Engineer 403). Accept / edit need
  // engReview.edit; "an Engineer edits only quotes assigned to them" is engineering.int.test.ts.
  // FB-16 (W13-15): the capacity rows need capacity.edit and the sign-off capacity.signoff; "a production
  // scheduler works only the quotes they are assigned to as scheduler" is fb16-engineering-capacity.int.test.ts.
  { method: 'GET', route: '/api/v1/queue/engineering', permission: 'engQueue.read' },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/assignment',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/assignment`,
    permission: 'quote.read',
    sampleBody: { engineerId: SAMPLE_OVERRIDE },
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/eng-review/accept',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/eng-review/accept`,
    permission: 'engReview.edit',
  },
  // Lead review (2026-10-30)
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/eng-review/submit',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/eng-review/submit`,
    permission: 'engReview.edit',
  },
  // FB-22 (N17-14): the production scheduler submits the capacity part. "Only the scheduler assigned to
  // the quote" is fb22-engineering-tab.int.test.ts.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/eng-review/submit-capacity',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/eng-review/submit-capacity`,
    permission: 'capacity.edit',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/eng-review/send-back',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/eng-review/send-back`,
    permission: 'gate.G2.decide',
    sampleBody: { note: 'Check the cavitation' },
  },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/eng-review',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/eng-review`,
    permission: 'engReview.edit',
    sampleBody: { cavitation: 4 },
  },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/capacity-evidence',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/capacity-evidence`,
    permission: 'capacity.edit',
    sampleBody: { rows: [] },
  },
  // FB-03 (F-061): the capacity evidence as a CSV; the same read floor as the Engineering tab.
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/capacity-evidence.csv',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/capacity-evidence.csv`,
    permission: 'quote.read',
  },
  // B-26: the capacity sign-off (FB-39: the assigned production scheduler only), and moving one
  // engineer's open work to another.
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/capacity-signoff',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/capacity-signoff`,
    permission: 'capacity.signoff',
    sampleBody: { status: 'approved' },
  },
  {
    method: 'POST',
    route: '/api/v1/queue/engineering/reassign',
    permission: 'queue.assign',
    sampleBody: { fromUserId: SAMPLE_CONFIG_ID, toUserId: SAMPLE_OVERRIDE },
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/stage-times',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/stage-times`,
    permission: 'quote.read',
  },
  // B-18 notifications and email preferences: everything is the caller's own, so every signed-in role
  // is allowed; notifications.int.test.ts proves one user can never read or mark another's.
  {
    method: 'GET',
    route: '/api/v1/notifications',
    permission: 'authenticated',
    reason: "The caller's own notifications",
  },
  {
    method: 'POST',
    route: '/api/v1/notifications/read',
    permission: 'authenticated',
    reason: "Marks the caller's own notifications read",
  },
  {
    method: 'POST',
    route: '/api/v1/notifications/:id/read',
    url: `/api/v1/notifications/${SAMPLE_NOTIFICATION}/read`,
    permission: 'authenticated',
    reason: "Marks one of the caller's own notifications read (another user's is 404)",
  },
  {
    method: 'GET',
    route: '/api/v1/me/preferences',
    permission: 'authenticated',
    reason: "The caller's own email preferences",
  },
  {
    method: 'PUT',
    route: '/api/v1/me/preferences',
    permission: 'authenticated',
    reason: "Updates the caller's own email preferences",
    sampleBody: { email: { 'quote.assigned': true } },
  },
  // B-11 pricing queue and Quoting tab. The queue needs pricingQueue.read (Pricing, Leadership,
  // Admin); the PUTs need quoting.edit (Pricing). "Only while in Quoting", the field checks and the
  // commercial redaction of QuoteDetail.quoting for every other role are pricing.int.test.ts.
  { method: 'GET', route: '/api/v1/queue/pricing', permission: 'pricingQueue.read' },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/pricing-record',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/pricing-record`,
    permission: 'quoting.edit',
    sampleBody: { pricingBasisNote: 'March CDI' },
  },
  // B-26: the pricing lead assigns Quoting work, one quote or a pricer's whole load.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/pricing-assignment',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/pricing-assignment`,
    permission: 'pricingQueue.assign',
    sampleBody: { pricerId: SAMPLE_OVERRIDE },
  },
  {
    method: 'POST',
    route: '/api/v1/queue/pricing/reassign',
    permission: 'pricingQueue.assign',
    sampleBody: { fromUserId: SAMPLE_CONFIG_ID, toUserId: SAMPLE_OVERRIDE },
  },
  // FB-21 (N17-21): ask Finance for a payback model, or withdraw the request. Pricing passes the gate
  // (its grant is "assigned as pricer"); the service checks the quote (fb21-capital-payback test).
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/quoting/payback-request',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/quoting/payback-request`,
    permission: 'payback.request',
    sampleBody: { note: 'Board pack' },
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/quoting/payback-request/withdraw',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/quoting/payback-request/withdraw`,
    permission: 'payback.request',
    sampleBody: { reason: 'Not needed after all' },
  },
  // Lead review (2026-10-30)
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/quoting/submit',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/quoting/submit`,
    permission: 'quoting.edit',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/quoting/send-back',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/quoting/send-back`,
    permission: 'gate.G3.submit',
    sampleBody: { note: 'Recheck the capital readiness' },
  },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/capital-readiness',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/capital-readiness`,
    permission: 'quoting.edit',
    sampleBody: { capitalReadiness: 'pending' },
  },
  // B-15 pricing history (revised: the imported legacy export, no live connection). Reads are
  // commercial (quote.read.commercialFields); KAM, Engineer and SalesLeader get 403. The sample ERF
  // number is unknown, so allowed roles get 404. The import and its status are config.manage (Admin);
  // the allowed POST sends no file, so it gets 422. Context, search, import and redaction:
  // pricing-history.int.test.ts.
  {
    method: 'GET',
    route: '/api/v1/pricing/erf/:erfNumber',
    url: '/api/v1/pricing/erf/ERF99-999',
    permission: 'quote.read.commercialFields',
  },
  {
    method: 'GET',
    route: '/api/v1/pricing/history',
    url: '/api/v1/pricing/history?kind=bpr&customer=synthetic',
    permission: 'quote.read.commercialFields',
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/pricing-context',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/pricing-context`,
    permission: 'quote.read.commercialFields',
  },
  { method: 'GET', route: '/api/v1/admin/pricing-history', permission: 'config.manage' },
  {
    method: 'POST',
    route: '/api/v1/admin/pricing-history/import',
    permission: 'config.manage',
    sampleBody: {},
  },
  // B-12 Final Review. The queue is finalReview.read (Approver, Leadership, Admin); the summary is the
  // quote.read floor (commercial parts are redacted per role: final-review.int.test.ts). G4 decisions
  // are the generic gate route above, whose own decider checks are gates.int.test.ts / final-review.int.test.ts.
  { method: 'GET', route: '/api/v1/approvals', permission: 'finalReview.read' },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/review-summary',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/review-summary`,
    permission: 'quote.read',
  },
  // B-13 customer decision. "My open proposals" is the KAM's own list (outcome.record: KAM own +
  // SalesLeader). The hand-off floor is handoff.edit (KAM own, SalesLeader, Admin); the service checks
  // the quote again (outcome.int.test.ts), so allowed roles get 404 on the sample quote. G5 decisions
  // are the generic gate route above.
  { method: 'GET', route: '/api/v1/quotes/mine/proposals', permission: 'outcome.record' },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/handoff',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/handoff`,
    permission: 'handoff.edit',
    sampleBody: { notes: 'x' },
  },
  { method: 'GET', route: '/api/v1/admin/reports/outcomes', permission: 'analytics.read' },
  // FB-26 (N17-30): the linked re-quote. Starting one is quote.requote (KAM own, SalesLeader; the
  // service checks the quote again, requote.int.test.ts); the "From the expired quote" panel is
  // quote.read. Allowed roles get 404 on the sample quote.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/requote',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/requote`,
    permission: 'quote.requote',
    sampleBody: { note: 'The customer said yes after the validity date' },
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/requote-source',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/requote-source`,
    permission: 'quote.read',
  },
  // FB-20 (F-070): the offer letter. Reading is offer.read (every role that reads a quote; PostAward on
  // Awarded quotes); generating is offer.generate (KAM own, SalesLeader, Pricing, PricingLead, Admin).
  // The service checks the quote again, so allowed roles get 404 on the sample quote.
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/offer-letter',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/offer-letter`,
    permission: 'offer.read',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/offer-letter',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/offer-letter`,
    permission: 'offer.generate',
    sampleBody: { attention: null, items: [], acknowledgedWarnings: [] },
  },
  // B-26 commercial: capital flag, terms + Legal review, escalations. KAM grants are own-quote and an
  // Engineer's assigned-quote; the service checks the quote, so allowed roles get 404 on the sample.
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/capital-flag',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/capital-flag`,
    permission: 'capitalFlag.edit',
    sampleBody: { capitalLikely: true },
  },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/terms',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/terms`,
    permission: 'terms.edit',
    sampleBody: { termsNotes: 'x' },
  },
  // FB-08 (F-021): MOQ and funding (EngLead; Engineer on assigned quotes, so 404 on the sample).
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/terms/engineering',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/terms/engineering`,
    permission: 'terms.engineering.edit',
    sampleBody: { termsMoq: '50k' },
  },
  // FB-08 (F-068): the approver's capital terms (stage-qualified: Final Review; 404 on the sample).
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/terms/capital',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/terms/capital`,
    permission: 'terms.finalize',
    sampleBody: { termsMinSupply: 'none' },
  },
  // FB-08 (T-007), FB-31 (N19-07): the exception decision. Who decides depends on the request's tier
  // (terms.exception.decide or .senior), so the route is the quote.read floor (every role gets 404 on the
  // sample); the service enforces the tier, allowed and denied for every role: terms-fb31.int.test.ts.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/terms/exception/decision',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/terms/exception/decision`,
    permission: 'quote.read',
    sampleBody: { decision: 'approve', rationale: 'x' },
  },
  // FB-08 (F-082, off until A-035): an extra Final Review sign-off.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/final-review/signoffs',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/final-review/signoffs`,
    permission: 'finalReview.signoff',
    sampleBody: { ruleKey: 'customer_funded_capital', signoffKey: 'sales_leader' },
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/escalations',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/escalations`,
    permission: 'quote.escalate',
    sampleBody: { code: 'process', note: 'x' },
  },
  // B-14 pipeline views. List and board are the quote.read floor (scope + redaction:
  // pipeline.int.test.ts); the CSV export is export.csv (every role but Engineer).
  {
    method: 'GET',
    route: '/api/v1/quotes',
    url: '/api/v1/quotes?pageSize=1',
    permission: 'quote.read',
  },
  { method: 'GET', route: '/api/v1/quotes/board', permission: 'quote.read' },
  {
    method: 'GET',
    route: '/api/v1/quotes/export.csv',
    url: '/api/v1/quotes/export.csv?stage=INTAKE',
    permission: 'export.csv',
  },
  // B-16 attachments. Uploads are attachment.upload (quote) / quote.create (draft); without a
  // multipart body an allowed role gets 415 (the service then checks scope and the draft owner:
  // attachments.int.test.ts). Read, download and remove are the quote.read floor; the service checks
  // the quote's scope, the uploader / 24 h window and attachment.removeAny. The local-store link is
  // public: its HMAC-signed token is the authorization (an unsigned one is 404).
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/attachments',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/attachments`,
    permission: 'attachment.upload',
  },
  // FB-07 (F-083): Finance's ROI model upload (roi.upload: Finance, PricingLead, Admin). Without a
  // multipart body an allowed role gets 415; the service then checks the stage, the G3 lock, costing
  // first and whether the quote needs an ROI (quoting-steps.int.test.ts).
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/roi-model',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/roi-model`,
    permission: 'roi.upload',
  },
  // FB-14 (D-013): model summaries are figures. FB-42 (N1204-11): the gate is the quote.read floor and
  // the service returns each kind to whoever may read it (the payback summary with roi.read, costing and
  // price table with quote.read.commercialFields; 403 with neither): quoting-steps.int.test.ts.
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/model-summaries',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/model-summaries`,
    permission: 'quote.read',
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/attachments',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/attachments`,
    permission: 'quote.read',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/drafts/:id/attachments',
    url: `/api/v1/quotes/drafts/${SAMPLE_DRAFT_ID}/attachments`,
    permission: 'quote.create',
    agentAllowed: true,
  },
  {
    method: 'GET',
    route: '/api/v1/quotes/drafts/:id/attachments',
    url: `/api/v1/quotes/drafts/${SAMPLE_DRAFT_ID}/attachments`,
    permission: 'quote.create',
    agentAllowed: true,
  },
  {
    method: 'GET',
    route: '/api/v1/attachments/:id/download',
    url: `/api/v1/attachments/${SAMPLE_ATTACHMENT}/download`,
    permission: 'quote.read',
  },
  {
    method: 'DELETE',
    route: '/api/v1/attachments/:id',
    url: `/api/v1/attachments/${SAMPLE_ATTACHMENT}`,
    permission: 'quote.read',
  },
  {
    method: 'GET',
    route: '/api/v1/files/local',
    url: '/api/v1/files/local?t=not-a-signed-token',
    permission: 'public',
    reason:
      'FILESTORE_MODE=local only (dev/CI; not registered with SharePoint): the signed, short-lived token is the credential, standing in for a SharePoint pre-authenticated link',
  },
  // B-17 operational analytics: one endpoint per chart. analytics.read (SalesLeader, EngLead, Pricing,
  // Approver, Leadership, Admin); adoption reads the audit log, so it needs audit.read.
  { method: 'GET', route: '/api/v1/analytics/filters', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/pipeline', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/cycle-time', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/flow', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/outcomes', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/first-pass', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/g1-yield', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/overrides', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/gate-compliance', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/priority', permission: 'analytics.read' },
  { method: 'GET', route: '/api/v1/analytics/adoption', permission: 'audit.read' },
  // B-26 (A5): the Engineering lens, for the people who read the engineering queue.
  { method: 'GET', route: '/api/v1/analytics/engineering', permission: 'engQueue.read' },
  // Role dashboards: the floor is quote.read; the Leadership dashboard needs analytics.read on top
  // (the other six roles' dashboards are covered in analytics.int.test.ts).
  {
    method: 'GET',
    route: '/api/v1/dashboards/:role',
    url: '/api/v1/dashboards/Leadership',
    permission: 'quote.read',
    requires: 'analytics.read',
  },
  // B-23 "Report an issue" (every MVP role files a real report here) and Admin → Feedback triage.
  {
    method: 'POST',
    route: '/api/v1/feedback',
    permission: 'feedback.submit',
    sampleBody: { type: 'bug', severity: 3, description: 'Permission matrix sample', route: '/' },
  },
  { method: 'GET', route: '/api/v1/admin/feedback', permission: 'feedback.triage' },
  {
    method: 'GET',
    route: '/api/v1/admin/feedback/:id/screenshot',
    url: `/api/v1/admin/feedback/${SAMPLE_FEEDBACK}/screenshot`,
    permission: 'feedback.triage',
  },
  {
    method: 'PATCH',
    route: '/api/v1/admin/feedback/:id',
    url: `/api/v1/admin/feedback/${SAMPLE_FEEDBACK}`,
    permission: 'feedback.triage',
    sampleBody: { status: 'triaged' },
  },
  // FB-29 Salesforce write-back (Admin → Integrations): reads config.read (Leadership + Admin), changes
  // config.manage (Admin). The sample switch body fails validation (400) and the row ids and quote number
  // name nothing (404), so the matrix changes no setting and no row.
  { method: 'GET', route: '/api/v1/admin/salesforce/writeback', permission: 'config.read' },
  {
    method: 'PUT',
    route: '/api/v1/admin/salesforce/writeback',
    permission: 'config.manage',
    sampleBody: {},
  },
  {
    method: 'POST',
    route: '/api/v1/admin/salesforce/writeback/:id/retry',
    url: `/api/v1/admin/salesforce/writeback/${SAMPLE_CONFIG_ID}/retry`,
    permission: 'config.manage',
  },
  {
    method: 'POST',
    route: '/api/v1/admin/salesforce/writeback/:id/skip',
    url: `/api/v1/admin/salesforce/writeback/${SAMPLE_CONFIG_ID}/skip`,
    permission: 'config.manage',
  },
  {
    method: 'GET',
    route: '/api/v1/admin/salesforce/writeback/preview',
    url: `/api/v1/admin/salesforce/writeback/preview?quoteNumber=${SAMPLE_QUOTE}`,
    permission: 'config.read',
  },
  // FB-36 (N1201-11, N1201-12; provisional): who receives an award. handoff.review (NpiLead on quotes from
  // the award on, Admin) and handoff.assignCsr (CsrLead likewise, Admin); the service checks the quote
  // again (fb36-handoff-assignment.int.test.ts), so allowed roles get 404 on the sample quote.
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/handoff/npi-engineer',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/handoff/npi-engineer`,
    permission: 'handoff.review',
    sampleBody: { userId: SAMPLE_CONFIG_ID },
  },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/handoff/csr',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/handoff/csr`,
    permission: 'handoff.assignCsr',
    sampleBody: { userId: SAMPLE_CONFIG_ID },
  },
  // FB-39 (N1203-13, provisional): the promise date on the hand-off card. The service checks the quote
  // (fb39-promise-date.int.test.ts), so allowed roles get 404 on the sample quote.
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/handoff/promise-date',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/handoff/promise-date`,
    permission: 'handoff.promiseDate',
    sampleBody: { promiseDate: '2027-04-01' },
  },
  // FB-38 (N1203-10; provisional, switched off): flag an intake answer for the KAM. Reading is quote.read;
  // writing is quote.flagField (the roles that decide a gate), then the service checks the switch (409 off)
  // and the quote (fb38-field-flags.int.test.ts), so allowed roles get 404 or 409 on the sample quote.
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/field-flags',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/field-flags`,
    permission: 'quote.read',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/field-flags',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/field-flags`,
    permission: 'quote.flagField',
    sampleBody: { fieldKey: 'market', note: 'Check the market' },
  },
  {
    method: 'PATCH',
    route: '/api/v1/quotes/:quoteNumber/field-flags/:flagId',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/field-flags/${SAMPLE_CONFIG_ID}`,
    permission: 'quote.flagField',
    sampleBody: { note: 'Check the market' },
  },
  {
    method: 'DELETE',
    route: '/api/v1/quotes/:quoteNumber/field-flags/:flagId',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/field-flags/${SAMPLE_CONFIG_ID}`,
    permission: 'quote.flagField',
  },
  // FB-40 (N1204-01): read a Quoting model again (quote.read; the service then requires the kind's upload
  // permission or config.manage, fb40-costing-columns.int.test.ts), the Admin's bulk read, and each
  // item's costing column (quoting.chooseCostingColumn, then planCostingColumnChoice). Allowed roles get
  // 404 on the sample quote; the Admin's bulk read runs (nothing to read in the matrix database).
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/attachments/:id/model-summary/read-again',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/attachments/${SAMPLE_ATTACHMENT}/model-summary/read-again`,
    permission: 'quote.read',
  },
  {
    method: 'POST',
    route: '/api/v1/admin/model-summaries/read-again',
    permission: 'config.manage',
  },
  {
    method: 'PUT',
    route: '/api/v1/quotes/:quoteNumber/items/:itemId/costing-column',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/items/${SAMPLE_CONFIG_ID}/costing-column`,
    permission: 'quoting.chooseCostingColumn',
    sampleBody: { attachmentId: SAMPLE_ATTACHMENT, variantCol: 'B' },
  },
  // FB-44 (N1204-26): the KAM's "Commit & Hand Off" list. Floor: handoff.edit (KAM own, SalesLeader,
  // Admin); each row is checked again through the policy (fb44-find-your-work.int.test.ts).
  { method: 'GET', route: '/api/v1/quotes/mine/handoffs', permission: 'handoff.edit' },
  // FB-56 (N1210-17, N1210-18): record or undo "Sent on <date>" for an offer letter (terms.edit: KAM own,
  // SalesLeader, Pricing, PricingLead; the service checks the quote through the policy and refuses while
  // offer_sent_prompt_enabled is off, fb56-notices.int.test.ts). Allowed roles get 404 on the sample quote.
  // The Admin's read-only Notifications page (config.read).
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/offer-sent',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/offer-sent`,
    permission: 'terms.edit',
    sampleBody: { action: 'not_yet' },
  },
  {
    method: 'DELETE',
    route: '/api/v1/quotes/:quoteNumber/offer-sent',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/offer-sent`,
    permission: 'terms.edit',
  },
  { method: 'GET', route: '/api/v1/admin/notifications', permission: 'config.read' },
  // FB-61 (N1210-24): "Capacity by line", read-only, the Engineering queue's floor (engQueue.read:
  // EngLead, Engineer, ProductionScheduler, Leadership, Admin). The CSV is audited as an export.
  { method: 'GET', route: '/api/v1/capacity/load', permission: 'engQueue.read' },
  { method: 'GET', route: '/api/v1/capacity/load.csv', permission: 'engQueue.read' },
  // FB-62 (N1210-25): "Nothing has changed: confirm" on an unchanged re-quote: the engineering edit
  // permission (no new one). Allowed roles get 404 on the sample quote.
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/requote-confirm',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/requote-confirm`,
    permission: 'engReview.edit',
    sampleBody: { costLines: true, packOut: true, capacity: true },
  },
  // FB-60 (N1210-23): the like-item finder, the pricing-history routes' floor (quote.read.commercialFields:
  // every role but Finance). The finder is seeded on, so allowed roles get 200 on the search and the
  // suggestions. "Use this item" has the grant of the save it goes with: quote.create at intake (a draft
  // id nothing uses: 404) and engReview.edit on the Engineering tab (the sample quote: 404). Read-only
  // roles never reach either.
  {
    method: 'GET',
    route: '/api/v1/like-item/search',
    url: '/api/v1/like-item/search?q=boston&resin=HDPE',
    permission: 'quote.read.commercialFields',
  },
  {
    method: 'GET',
    route: '/api/v1/like-item/suggestions',
    url: '/api/v1/like-item/suggestions?resin=HDPE&neckDiameter=28&neckFinishType=400&heightMm=180&widthOrDiameterMm=70&gramWeightG=28',
    permission: 'quote.read.commercialFields',
  },
  {
    method: 'POST',
    route: '/api/v1/like-item/use',
    permission: 'quote.create',
    sampleBody: {
      draftId: '019a0000-0000-7000-8000-0000000000d6',
      value: 'SYN-HDBO16-001',
      source: 'salesforce',
      section: 'suggested',
    },
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/eng-review/like-item-use',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/eng-review/like-item-use`,
    permission: 'engReview.edit',
    sampleBody: { value: 'SYN-HDBO16-001', source: 'salesforce', section: 'suggested' },
  },
  // FB-57 (N1210-19; provisional, switched off): the time budget and "I need more time". Both quote.read
  // (no new permission); the service checks the quote, the switch (409 off) and, for the note, that the
  // caller has the move or leads the stage (fb57-time-budgets.int.test.ts). Allowed roles get 404 on the
  // sample quote.
  {
    method: 'GET',
    route: '/api/v1/quotes/:quoteNumber/time-budget',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/time-budget`,
    permission: 'quote.read',
  },
  {
    method: 'POST',
    route: '/api/v1/quotes/:quoteNumber/time-notes',
    url: `/api/v1/quotes/${SAMPLE_QUOTE}/time-notes`,
    permission: 'quote.read',
    sampleBody: { reasonCode: 'WORKLOAD' },
  },
];
