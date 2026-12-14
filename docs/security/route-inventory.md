# API route inventory

> Generated from `apps/api/test/permissions/registry.ts` and `packages/domain/src/policy/matrix.ts`.
> **Do not edit by hand.** Regenerate with `UPDATE_ROUTE_INVENTORY=1 pnpm --filter @ccq/api test routeMatrix`.
> `routeMatrix.test.ts` fails if this file is stale, and `test/permissions/matrix.int.test.ts` sends
> every route below as every role (allowed: not 401/403; denied: 403 problem+json) and anonymously (401).

162 routes: 3 public, 6 for any signed-in role, 153 gated by a matrix permission.

Qualified grants (own, assigned, fields, stages) pass the route gate; the service then checks the
quote with `assertCan`, and Postgres RLS enforces the data scope as the second layer.

MCP-01: **Assistants** marks the routes an AI assistant's request may reach (✔). Every other route
that needs sign-in answers it 403 `agent_not_allowed`; public routes answer it as they answer anyone.
`test/mcp01-agent.int.test.ts` sends every route below as an assistant, through both sign-in paths.

| Method | Route | Permission | Passes the gate | Assistants | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/admin/audit` | `audit.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/audit/export.csv` | `audit.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/config/decision-log` | `config.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/config/decision-log/export.csv` | `config.read` | Leadership, Admin |  |  |
| PATCH | `/api/v1/admin/config/gates/:gateKey/outcomes/:key` | `config.manage` | Admin |  |  |
| PATCH | `/api/v1/admin/config/gates/:key` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/config/reason-codes` | `config.read` | Leadership, Admin |  |  |
| POST | `/api/v1/admin/config/reason-codes` | `config.manage` | Admin |  |  |
| PUT | `/api/v1/admin/config/reason-codes/:context/order` | `config.manage` | Admin |  |  |
| PATCH | `/api/v1/admin/config/reason-codes/:id` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/config/scoring` | `config.read` | Leadership, Admin |  |  |
| POST | `/api/v1/admin/config/scoring/draft` | `config.manage` | Admin |  |  |
| PUT | `/api/v1/admin/config/scoring/draft` | `config.manage` | Admin |  |  |
| POST | `/api/v1/admin/config/scoring/draft/activate` | `config.manage` | Admin |  |  |
| POST | `/api/v1/admin/config/scoring/draft/discard` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/config/scoring/draft/preview` | `config.read` | Leadership, Admin |  |  |
| POST | `/api/v1/admin/config/scoring/preview` | `config.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/config/settings` | `config.read` | Leadership, Admin |  |  |
| PATCH | `/api/v1/admin/config/settings/:key` | `config.manage` | Admin |  |  |
| PATCH | `/api/v1/admin/config/stages/:key` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/config/value-lists` | `config.read` | Leadership, Admin |  |  |
| POST | `/api/v1/admin/config/value-lists` | `config.manage` | Admin |  |  |
| PATCH | `/api/v1/admin/config/value-lists/:id` | `config.manage` | Admin |  |  |
| PUT | `/api/v1/admin/config/value-lists/:listKey/order` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/config/workflow` | `config.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/feedback` | `feedback.triage` | Admin |  |  |
| PATCH | `/api/v1/admin/feedback/:id` | `feedback.triage` | Admin |  |  |
| GET | `/api/v1/admin/feedback/:id/screenshot` | `feedback.triage` | Admin |  |  |
| GET | `/api/v1/admin/integrations` | `config.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/integrations/health` | `config.read` | Leadership, Admin |  |  |
| POST | `/api/v1/admin/model-summaries/read-again` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/notifications` | `config.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/override-log` | `overrideLog.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/pricing-history` | `config.manage` | Admin |  |  |
| POST | `/api/v1/admin/pricing-history/import` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/reports/erf-linkage` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/reports/outcomes` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/admin/reports/usage` | `audit.read` | Leadership, Admin |  |  |
| POST | `/api/v1/admin/salesforce/sync` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/salesforce/writeback` | `config.read` | Leadership, Admin |  |  |
| PUT | `/api/v1/admin/salesforce/writeback` | `config.manage` | Admin |  |  |
| POST | `/api/v1/admin/salesforce/writeback/:id/retry` | `config.manage` | Admin |  |  |
| POST | `/api/v1/admin/salesforce/writeback/:id/skip` | `config.manage` | Admin |  |  |
| GET | `/api/v1/admin/salesforce/writeback/preview` | `config.read` | Leadership, Admin |  |  |
| GET | `/api/v1/admin/users` | `config.read` | Leadership, Admin |  |  |
| PUT | `/api/v1/admin/users/:id/scope` | `config.manage` | Admin |  |  |
| GET | `/api/v1/analytics/adoption` | `audit.read` | Leadership, Admin |  |  |
| GET | `/api/v1/analytics/cycle-time` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/engineering` | `engQueue.read` | EngLead, Engineer, ProductionScheduler, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/filters` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/first-pass` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/flow` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/g1-yield` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/gate-compliance` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/outcomes` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/overrides` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/pipeline` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/analytics/priority` | `analytics.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/approvals` | `finalReview.read` | Approver, Leadership, Admin |  |  |
| DELETE | `/api/v1/attachments/:id` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/attachments/:id/download` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/auth/config` | `public` | anyone (no sign-in) | public | MSAL bootstrap (tenant, client id, auth mode): the SPA needs it before anyone can sign in |
| GET | `/api/v1/capacity/load` | `engQueue.read` | EngLead, Engineer, ProductionScheduler, Leadership, Admin |  |  |
| GET | `/api/v1/capacity/load.csv` | `engQueue.read` | EngLead, Engineer, ProductionScheduler, Leadership, Admin |  |  |
| GET | `/api/v1/config/public` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) | ✔ |  |
| GET | `/api/v1/dashboards/:role` | `quote.read` | SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  | also requires `analytics.read` |
| POST | `/api/v1/feedback` | `feedback.submit` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/files/local` | `public` | anyone (no sign-in) | public | FILESTORE_MODE=local only (dev/CI; not registered with SharePoint): the signed, short-lived token is the credential, standing in for a SharePoint pre-authenticated link |
| GET | `/api/v1/gates/:gateKey/queue` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/health` | `public` | anyone (no sign-in) | public | Liveness/readiness probe for App Service and the availability alert: no data, no identity |
| GET | `/api/v1/like-item/search` | `quote.read.commercialFields` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, ProductionScheduler, PostAward, NpiLead, CsrLead, Csr, ProductEngineer |  |  |
| GET | `/api/v1/like-item/suggestions` | `quote.read.commercialFields` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, ProductionScheduler, PostAward, NpiLead, CsrLead, Csr, ProductEngineer |  |  |
| POST | `/api/v1/like-item/use` | `quote.create` | KAM, SalesLeader, Admin |  |  |
| GET | `/api/v1/me` | `authenticated` | any signed-in CCQ role | ✔ | The caller's own profile, roles and permissions |
| GET | `/api/v1/me/preferences` | `authenticated` | any signed-in CCQ role |  | The caller's own email preferences |
| PUT | `/api/v1/me/preferences` | `authenticated` | any signed-in CCQ role |  | Updates the caller's own email preferences |
| GET | `/api/v1/notifications` | `authenticated` | any signed-in CCQ role |  | The caller's own notifications |
| POST | `/api/v1/notifications/:id/read` | `authenticated` | any signed-in CCQ role |  | Marks one of the caller's own notifications read (another user's is 404) |
| POST | `/api/v1/notifications/read` | `authenticated` | any signed-in CCQ role |  | Marks the caller's own notifications read |
| GET | `/api/v1/overrides` | `override.approve` | SalesLeader, EngLead (priority_tier, queue_position), Admin |  |  |
| POST | `/api/v1/overrides/:id/approve` | `override.approve` | SalesLeader, EngLead (priority_tier, queue_position), Admin |  |  |
| POST | `/api/v1/overrides/:id/reject` | `override.approve` | SalesLeader, EngLead (priority_tier, queue_position), Admin |  |  |
| POST | `/api/v1/overrides/:id/revert` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/pricing/erf/:erfNumber` | `quote.read.commercialFields` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, ProductionScheduler, PostAward, NpiLead, CsrLead, Csr, ProductEngineer |  |  |
| GET | `/api/v1/pricing/history` | `quote.read.commercialFields` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, ProductionScheduler, PostAward, NpiLead, CsrLead, Csr, ProductEngineer |  |  |
| GET | `/api/v1/queue/engineering` | `engQueue.read` | EngLead, Engineer, ProductionScheduler, Leadership, Admin |  |  |
| POST | `/api/v1/queue/engineering/reassign` | `queue.assign` | EngLead, Admin |  |  |
| GET | `/api/v1/queue/pricing` | `pricingQueue.read` | Pricing, PricingLead, Leadership, Admin |  |  |
| POST | `/api/v1/queue/pricing/reassign` | `pricingQueue.assign` | PricingLead, Admin |  |  |
| GET | `/api/v1/quotes` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/:quoteNumber` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) | ✔ |  |
| POST | `/api/v1/quotes/:quoteNumber/assignment` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/attachments` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/attachments` | `attachment.upload` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/attachments/:id/model-summary/read-again` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/capacity-evidence` | `capacity.edit` | EngLead, Engineer (assigned), ProductionScheduler (assigned as scheduler) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/capacity-evidence.csv` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/capacity-signoff` | `capacity.signoff` | ProductionScheduler (assigned as scheduler) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/capital-flag` | `capitalFlag.edit` | KAM (own), SalesLeader, EngLead, Engineer (assigned), Pricing, PricingLead |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/capital-readiness` | `quoting.edit` | Pricing, PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/comments` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/eng-review` | `engReview.edit` | EngLead, Engineer (assigned) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/eng-review/accept` | `engReview.edit` | EngLead, Engineer (assigned) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/eng-review/like-item-use` | `engReview.edit` | EngLead, Engineer (assigned) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/eng-review/send-back` | `gate.G2.decide` | EngLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/eng-review/submit` | `engReview.edit` | EngLead, Engineer (assigned) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/eng-review/submit-capacity` | `capacity.edit` | EngLead, Engineer (assigned), ProductionScheduler (assigned as scheduler) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/escalations` | `quote.escalate` | KAM (own), SalesLeader, EngLead, Engineer (assigned), Pricing, PricingLead, Approver, Admin |  |  |
| GET | `/api/v1/quotes/:quoteNumber/field-flags` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/field-flags` | `quote.flagField` | KAM, SalesLeader, EngLead, PricingLead, Approver |  |  |
| DELETE | `/api/v1/quotes/:quoteNumber/field-flags/:flagId` | `quote.flagField` | KAM, SalesLeader, EngLead, PricingLead, Approver |  |  |
| PATCH | `/api/v1/quotes/:quoteNumber/field-flags/:flagId` | `quote.flagField` | KAM, SalesLeader, EngLead, PricingLead, Approver |  |  |
| POST | `/api/v1/quotes/:quoteNumber/final-review/signoffs` | `finalReview.signoff` | SalesLeader, Leadership |  |  |
| POST | `/api/v1/quotes/:quoteNumber/gates/:gateKey/decisions` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/handoff` | `handoff.edit` | KAM (own), SalesLeader, Admin |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/handoff/csr` | `handoff.assignCsr` | CsrLead (COMMIT_HANDOFF, AWARDED), Admin |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/handoff/npi-engineer` | `handoff.review` | NpiLead (COMMIT_HANDOFF, AWARDED), Admin |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/handoff/promise-date` | `handoff.promiseDate` | KAM (own), SalesLeader, NpiLead (COMMIT_HANDOFF, AWARDED), Admin |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/items/:itemId/costing-column` | `quoting.chooseCostingColumn` | Pricing, PricingLead, Admin |  |  |
| GET | `/api/v1/quotes/:quoteNumber/model-summaries` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/offer-letter` | `offer.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/offer-letter` | `offer.generate` | KAM (own), SalesLeader, Pricing, PricingLead, Admin |  |  |
| DELETE | `/api/v1/quotes/:quoteNumber/offer-sent` | `terms.edit` | KAM (own), SalesLeader, Pricing, PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/offer-sent` | `terms.edit` | KAM (own), SalesLeader, Pricing, PricingLead |  |  |
| GET | `/api/v1/quotes/:quoteNumber/overrides` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/overrides` | `override.request` | KAM, SalesLeader, EngLead, Pricing, PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/pricing-assignment` | `pricingQueue.assign` | PricingLead, Admin |  |  |
| GET | `/api/v1/quotes/:quoteNumber/pricing-context` | `quote.read.commercialFields` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, ProductionScheduler, PostAward, NpiLead, CsrLead, Csr, ProductEngineer |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/pricing-record` | `quoting.edit` | Pricing, PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/quoting/payback-request` | `payback.request` | PricingLead, Pricing (assigned as pricer) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/quoting/payback-request/withdraw` | `payback.request` | PricingLead, Pricing (assigned as pricer) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/quoting/send-back` | `gate.G3.submit` | PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/quoting/submit` | `quoting.edit` | Pricing, PricingLead |  |  |
| POST | `/api/v1/quotes/:quoteNumber/requote` | `quote.requote` | KAM (own), SalesLeader |  |  |
| POST | `/api/v1/quotes/:quoteNumber/requote-confirm` | `engReview.edit` | EngLead, Engineer (assigned) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/requote-source` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/review-summary` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/rework` | `quote.create` | KAM, SalesLeader, Admin |  |  |
| POST | `/api/v1/quotes/:quoteNumber/roi-model` | `roi.upload` | Finance, PricingLead, Admin |  |  |
| GET | `/api/v1/quotes/:quoteNumber/stage-times` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/terms` | `terms.edit` | KAM (own), SalesLeader, Pricing, PricingLead |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/terms/capital` | `terms.finalize` | Approver (FINAL_REVIEW) |  |  |
| PUT | `/api/v1/quotes/:quoteNumber/terms/engineering` | `terms.engineering.edit` | EngLead, Engineer (assigned) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/terms/exception/decision` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/time-budget` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| POST | `/api/v1/quotes/:quoteNumber/time-notes` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/:quoteNumber/timeline` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/board` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |
| GET | `/api/v1/quotes/drafts` | `quote.create` | KAM, SalesLeader, Admin |  |  |
| POST | `/api/v1/quotes/drafts` | `quote.create` | KAM, SalesLeader, Admin | ✔ |  |
| DELETE | `/api/v1/quotes/drafts/:id` | `quote.create` | KAM, SalesLeader, Admin |  |  |
| GET | `/api/v1/quotes/drafts/:id` | `quote.create` | KAM, SalesLeader, Admin | ✔ |  |
| PATCH | `/api/v1/quotes/drafts/:id` | `quote.create` | KAM, SalesLeader, Admin | ✔ |  |
| GET | `/api/v1/quotes/drafts/:id/attachments` | `quote.create` | KAM, SalesLeader, Admin | ✔ |  |
| POST | `/api/v1/quotes/drafts/:id/attachments` | `quote.create` | KAM, SalesLeader, Admin | ✔ |  |
| POST | `/api/v1/quotes/drafts/:id/submit` | `quote.create` | KAM, SalesLeader, Admin |  |  |
| GET | `/api/v1/quotes/export.csv` | `export.csv` | KAM, SalesLeader, EngLead, Pricing, PricingLead, Approver, Leadership, Admin |  |  |
| GET | `/api/v1/quotes/mine/handoffs` | `handoff.edit` | KAM (own), SalesLeader, Admin |  |  |
| GET | `/api/v1/quotes/mine/proposals` | `outcome.record` | KAM (own), SalesLeader |  |  |
| GET | `/api/v1/salesforce/opportunities` | `quote.create` | KAM, SalesLeader, Admin | ✔ |  |
| GET | `/api/v1/salesforce/opportunities/:id` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) | ✔ |  |
| GET | `/api/v1/users` | `quote.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward (COMMIT_HANDOFF, AWARDED), NpiLead (COMMIT_HANDOFF, AWARDED), CsrLead (COMMIT_HANDOFF, AWARDED), Csr (COMMIT_HANDOFF, AWARDED), ProductEngineer (COMMIT_HANDOFF, AWARDED) |  |  |

## Permissions checked in services

These matrix permissions are not a route gate; the service checks them against the resource.

| Permission | Holders | Where, and the test that proves it |
| --- | --- | --- |
| `gate.G1.decide` | SalesLeader | POST /quotes/:quoteNumber/gates/G1/decisions (floor quote.read): gates.int.test.ts |
| `gate.G4.decide` | Approver | POST /quotes/:quoteNumber/gates/G4/decisions (floor quote.read): final-review.int.test.ts |
| `gate.G6.decide` | KAM (own), SalesLeader | POST /quotes/:quoteNumber/gates/G6/decisions (floor quote.read): outcome.int.test.ts |
| `outcome.assignOwner` | SalesLeader | G5 decision closureOwnerId other than the KAM (floor quote.read): outcome.int.test.ts |
| `override.revert` | SalesLeader, EngLead, Admin | POST /overrides/:id/revert (floor quote.read): overrides.int.test.ts |
| `attachment.removeAny` | Admin | DELETE /attachments/:id (floor quote.read): attachments.int.test.ts |
| `terms.exception.decide` | PricingLead | POST /quotes/:quoteNumber/terms/exception/decision, a request in its tier (floor quote.read): terms-fb31.int.test.ts |
| `terms.exception.decide.senior` | Leadership | POST /quotes/:quoteNumber/terms/exception/decision, a request in its tier (floor quote.read): terms-fb31.int.test.ts |
| `roi.read` | KAM, SalesLeader, EngLead, Engineer, Pricing, PricingLead, Approver, Leadership, Admin, Finance, ProductionScheduler, PostAward, NpiLead, CsrLead, Csr, ProductEngineer | GET /quotes/:quoteNumber/model-summaries, GET /quotes/:quoteNumber/attachments and GET /attachments/:id/download, the roi_model kind (floor quote.read): quoting-steps.int.test.ts |

## Routes outside `/api`

MCP-07: the hosted MCP route for AI assistants (Claude's custom connector) and its OAuth metadata,
registered only under `AUTH_MODE=entra` (with `ENTRA_MCP_CLIENT_IDS` empty, every token is refused).
`src/mcp/plugin.test.ts` and `test/mcp07-hosted-route.int.test.ts` prove each row. The SPA fallback
(production) never answers for them: an unregistered `/.well-known/…` path, `/mcp/` or anything under
`/mcp/` is a 404 problem+json, not `index.html` (`isMachinePath`, `plugins/problem-json.ts`).

| Method | Route | Who may call it | Notes |
| --- | --- | --- | --- |
| GET | `/.well-known/oauth-protected-resource` | anyone (no sign-in) | RFC 9728 metadata for `/mcp` (`resource`, one authorization server, `scopes_supported`) |
| GET | `/.well-known/oauth-protected-resource/mcp` | anyone (no sign-in) | the same body as the path above |
| POST | `/mcp` | sign-in by `signInRequest` (the `/api` sign-in); assistants only (a web app token: 403 `mcp_assistants_only`) | no permission of its own: it is not an API route (a departure from rule 1's per-route permission, `01` §3.5); each tool reaches only the `/api/v1` routes marked ✔ above, with the caller's own token, so every authorization decision is still the route's. 401 with `resource_metadata` on any refused sign-in; per-user limit `MCP_RATE_LIMIT_MAX`; one `tool_call` audit row per tool call or prompt read |
| GET | `/mcp` | anyone | 405, `Allow: POST` (stateless: no event stream) |
| DELETE | `/mcp` | anyone | 405, `Allow: POST` (stateless: no session) |
