# MCP-01 · Agent identity and limits: the API knows an assistant's request, lets it reach only the allow-listed routes, and shows it no commercial figures

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 1** (first; MCP-02 and MCP-03 wait for it to merge) · one draft PR · branch `claude/mcp-01-agent-identity`

**Ports:** Postgres `5481` · `E2E_PORT=3320` `E2E_DEV_API_PORT=3321` `E2E_WEB_PORT=4211`

**Migration:** none.

**Plan items:** P0-3 (the agent limit), the `azp` check in "How it fits together", and the `sfMode` part of P0-1 (`11-mcp-agents-plan.md`).

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-ground-rules.md` in full.
2. **What this step is for.** Every later step relies on one fact: the API can tell an assistant's request from a person's, from the **identity** alone, and treats it more strictly. Build that, and nothing else.
3. **Scope:**
   - the actor's channel and client, set at sign-in (dev header and Entra `azp`);
   - the route allow-list for agent requests, enforced in the auth hook, default deny;
   - no commercial figures for agent requests;
   - `sfMode` on `GET /auth/config` for dev.

   Not in scope: the audit column (MCP-02), the MCP package (MCP-03), any hosted `/mcp` route, any Entra registration.
4. **You own:**
   - `packages/domain/src/types/actor.ts` and the policy changes for the channel (`packages/domain/src/policy/can.ts`, `canSeeCommercialFields`);
   - `apps/api/src/auth/identity.ts`, `dev.ts`, `entra.ts` and their tests;
   - `apps/api/src/plugins/auth.ts` (the `onRequest` hook and `FastifyContextConfig`);
   - `apps/api/src/config.ts` (one new setting) and `apps/api/src/app.ts` (verifier wiring);
   - `agentAllowed: true` on the allow-listed routes in `apps/api/src/routes/v1/*.ts` (one line each);
   - `packages/contracts/src/auth.ts` (`AuthConfigResponse`), `apps/api/src/routes/v1/auth-config.ts`;
   - `apps/api/test/permissions/registry.ts`, `inventory.ts`, the matrix test, and `docs/security/route-inventory.md` (generated);
   - the docs that describe token sources or token validation: `tests/load/README.md`, `docs/audit/01-prod-readiness.md` (JWT validation row), `docs/audit/08-threat-model.md` (boundary 1), and any other non-SPA token source you find (section 1).

## What the code does today (read 2026-12-07 at `0e83b855`: re-read everything)

**Identity and actor.**
- `Identity` (`apps/api/src/auth/identity.ts`) has `oid`, `upn`, `displayName`, `email`, `roles` and, for dev personas, `dev`. Nothing says which client app sent the request.
- `Actor` (`packages/domain/src/types/actor.ts`) is `{ userId, roles, scope }`.
- The auth plugin (`apps/api/src/plugins/auth.ts`, `onRequest` ~140-190) authenticates, provisions the user, sets `req.actor` (~181) and runs `assertHoldsPermission` for the route's declared permission.

**Dev sign-in.** `devIdentity(personaKey)` (`auth/dev.ts`) builds the identity from the `x-dev-user` header (read in `plugins/auth.ts` ~94-97). `config.ts` refuses `AUTH_MODE=dev` with `NODE_ENV=production` (~187) or `APP_ENVIRONMENT=prod` (~338).

**Entra sign-in.**
- `createEntraVerifier` (`auth/entra.ts`) checks signature, issuer, audience, exp/nbf and the `access_as_user` scope. It **does not read `azp`**, so a token issued to any client app that has consent for `access_as_user` is accepted.
- It is wired in `app.ts` (~365) with `ENTRA_TENANT_ID`, `ENTRA_API_AUDIENCE`, `ENTRA_API_CLIENT_ID`, `ENTRA_API_SCOPE` and `ENTRA_ROLE_PREFIX`.
- `ENTRA_SPA_CLIENT_ID` exists in `config.ts` and is required when `AUTH_MODE=entra` (~367); the verifier does not use it.
- The API only accepts v2 tokens (`06-azure-entra-setup.md` A2), and v2 access tokens carry `azp` **[unverified: confirm on a real test-site token before merge; see "Before merge"]**.
- `auth/test-jwt.ts` signs test tokens from whatever claims a test passes; it sets no `azp` by default. It is used by `auth/entra.test.ts`, `plugins/auth.test.ts` and `test/auth.int.test.ts`.
- **Tokens that do not come from the SPA.** `tests/load/README.md` (~62) tells whoever runs the k6 load test against the test site to get each token with `az account get-access-token --scope api://<ccq-api-client-id>/access_as_user`; copying the browser's bearer token is only its fallback. An Azure CLI token carries the **Azure CLI's** client id as `azp`, so after this step it is refused. Look for any other such source before you build (`grep -rn "get-access-token\|access_as_user\|Authorization: Bearer"` outside `node_modules`, the workflows in `.github/workflows/`, `scripts/`, `tests/`, `docs/`) and list each one in the PR.

**Commercial fields.**
- `canSeeCommercialFields(actor)` (`packages/domain/src/policy/can.ts`) is `hasPermission(actor, 'quote.read.commercialFields')`. `redact()` (`policy/redact.ts`) and the services that build quote views call it (`engineering-view.ts`, `final-review.ts`, `pipeline.ts`, `pricing-view.ts`, `pricing.ts`, `pricing-history.ts`, `quote-items-view.ts`, `engineering.ts`). Since FB-42 Finance is the one role without that permission.
- What `GET /quotes/:quoteNumber` (`gates.ts` ~49, `gateService.detail`) returns to Finance is **[unverified]**: read it.
- **The intake draft routes do not call `redact`** (no use in the intake service): a draft reads back what was written. Keep it that way. The intake field `priceBasis` matches the `price` key prefix in `sensitivity.ts`, so redacting drafts would strip a field the assistant itself wrote, which rule 2 forbids.

**Auth config.** `GET /auth/config` (`routes/v1/auth-config.ts`, public) returns `{ authMode: 'dev', environment, personas }` in dev. `AuthConfigResponse` is in `packages/contracts/src/auth.ts`. `SF_MODE` (`fake` | `live`) is not in it.

**Route registry.** `apps/api/test/permissions/registry.ts` lists every route with its permission and a sample request. The matrix test fails on a missing route. `docs/security/route-inventory.md` is generated from it with `UPDATE_ROUTE_INVENTORY=1 pnpm --filter @ccq/api test routeMatrix`.

## What to build

### 1. The channel on the identity and the actor
- `Identity` gains `client: { channel: 'web' | 'agent'; clientApp: string }`; `Actor` gains `channel: 'web' | 'agent'` and `clientApp: string`. Every place that builds an `Actor` sets them, including jobs and tests: a system or job actor is `web`/`system`, or whatever the code shows is right, recorded as a deviation.
- **Dev:** a new header `x-dev-client`. Absent: `web` / `web`. `mcp-local`: `agent` / `mcp-local`. Any other value: 401 (`unknown_client`). Keep the accepted values in one exported constant in `packages/contracts` (MCP-03 imports it). The header has effect only under `AUTH_MODE=dev`.
- **Entra:** the verifier takes `spaClientId` and `mcpClientIds`:
  - `azp` equals `ENTRA_SPA_CLIENT_ID`: `web` / `web`;
  - `azp` is in `ENTRA_MCP_CLIENT_IDS`: `agent` / the `azp` value;
  - anything else, or no `azp`: 401 (`unknown_client`).

  `ENTRA_MCP_CLIENT_IDS` is a new optional comma-separated setting, **empty by default**, so after this step only the web app's tokens are accepted anywhere. Do not add it to `infra/` or any environment.
- **Every non-SPA token source changes in this PR.** Do not add the Azure CLI (or any other client) to the accepted list. Instead:
  - `tests/load/README.md`: the browser-copied SPA token becomes the only way to get a load-test token; remove the `az account get-access-token` line and say why (the API accepts only the web app's tokens);
  - `docs/audit/01-prod-readiness.md` (JWT validation row) and `docs/audit/08-threat-model.md` (boundary 1, forged or replayed token): add the `azp` check to the list of what the verifier checks;
  - any other source you found: fix its doc or script the same way, or, if it cannot work with an SPA token, stop and ask in the PR.
- Add `unknown_client` to `AuthFailure`, with a plain message ("This app is not allowed to call QuoteFlow").

### 2. The agent allow-list
- `FastifyContextConfig` gains `agentAllowed?: true`. In the `onRequest` hook, after `req.actor` is set: if `actor.channel === 'agent'` and the route is not `agentAllowed`, answer **403 problem+json** with code `agent_not_allowed` and the detail "An assistant can't do this; open QuoteFlow to do it yourself". Public routes are unaffected.
- **Allow-list exactly these routes** (the plan's tools plus `GET /me`):
  - `GET /api/v1/me`
  - `GET /api/v1/config/public`
  - `GET /api/v1/salesforce/opportunities`, `GET /api/v1/salesforce/opportunities/:id`
  - `POST /api/v1/quotes/drafts`, `GET /api/v1/quotes/drafts/:id`, `PATCH /api/v1/quotes/drafts/:id`
  - `POST /api/v1/quotes/drafts/:id/attachments`, `GET /api/v1/quotes/drafts/:id/attachments`
  - `GET /api/v1/quotes/:quoteNumber`

  **Not** `GET /quotes/drafts` (the list), `DELETE /quotes/drafts/:id`, `POST /quotes/drafts/:id/submit`, or anything else. A route's permission is unchanged: the allow-list only narrows.
- **Public routes stay open to agents.** The hook returns before `req.actor` is set on a `public: true` route (`plugins/auth.ts` ~143), so the agent check never runs there and must not be moved ahead of that return. The registry's public routes (`/api/v1/health`, `/api/v1/auth/config`, `/api/v1/files/local`) answer an agent exactly as they answer the web app. MCP-03's start-up guard calls `GET /api/v1/auth/config` with `x-dev-client: mcp-local` and needs that answer.
- Registry: `RegisteredRoute` gains `agentAllowed?: true`, kept equal to the route's config by a test. The route inventory gets an **Assistants** column (✔ for allow-listed routes, "public" for public routes, blank otherwise).

### 3. No commercial figures for agent requests
- `canSeeCommercialFields(actor)` returns `false` when `actor.channel === 'agent'`, whatever the roles. Every service that already hides figures from Finance then hides them from an assistant the same way. Do not touch the intake draft routes (see above).
- `holdsPermission` and the route-level check are unchanged. An agent cannot reach the pricing-history routes anyway: they are not allow-listed.

### 4. `sfMode` on `/auth/config` (dev only)
The dev branch of `AuthConfigResponse` gains `sfMode: 'fake' | 'live'`. The entra branch is unchanged. MCP-03's guard reads it.

## Tests
- **Domain:** `canSeeCommercialFields` is false for an agent with every role and unchanged for web actors.
- **Auth unit:**
  - dev: no header → web; `mcp-local` → agent; another value → 401;
  - Entra (`test-jwt.ts`): SPA `azp` → web; a listed MCP id → agent; unlisted or missing `azp` → 401; an empty `ENTRA_MCP_CLIENT_IDS` lists nothing.
  - Update existing token tests to carry the SPA `azp`, and list each such test in the PR.
- **Route walk (the P0-3 "Done when"):** for **every non-public** route in the registry (every route whose `permission` is not `'public'`), an agent request built **through the real sign-in code** gets 403 `agent_not_allowed` unless the route is allow-listed. For every **public** route, the same agent request gets the same status as a web request (never `agent_not_allowed`); assert `GET /api/v1/auth/config` returns 200 with `sfMode` for a `mcp-local` request. Do this twice: a dev persona with `x-dev-client: mcp-local`, and an Entra test token whose `azp` is a listed MCP id. Include explicitly:
  - `POST /quotes/drafts/:id/submit` refused for a KAM agent (who holds `quote.create`);
  - a gate decision refused for a SalesLeader agent.
- **Allowed paths still work:** a KAM agent creates, patches, reads and attaches to its own draft, and reads its draft's `priceBasis` back unchanged.
- **Figures:** a Pricing agent's `GET /quotes/:quoteNumber` has no commercial fields (assert against `isCommercialKey`); the same request as web has them.
- **Auth config:** dev returns `sfMode`.
- The existing permission-matrix and integration suites pass unchanged except for the token tests above.

## Before merge (Ben, written in the PR as a checklist)
This step changes sign-in on test and prod: after it, a token without the SPA's `azp` is refused everywhere. That includes Azure CLI tokens: the k6 load test (`tests/load/README.md`) now takes only tokens copied from the browser.
- [ ] The PR lists every non-SPA token source found, and each is updated (or flagged as a question).
- [ ] Ben decodes a token the test site's web app sends (browser dev tools, `jwt.ms` **not** used: decode it locally) and confirms `azp` equals the SPA client id.
- [ ] After the merge's Deploy (test): sign in on the test site and open a quote; `/api/v1/health` reports the merged commit with `"db":"up"`.
- [ ] Only then deploy to prod; repeat the sign-in check there.
- [ ] Rollback: revert the merge commit (no migration to undo).

## Done when
- [ ] an agent request is recognised from the identity alone (dev header, Entra `azp`), and an unknown client is refused
- [ ] agent requests reach only the ten allow-listed routes; the route walk proves it for every non-public route, both sign-in paths, and public routes answer an agent as they answer the web app
- [ ] every non-SPA token source is listed in the PR; `tests/load/README.md` and the two audit docs are updated
- [ ] agent requests get no commercial figures; drafts read back unchanged
- [ ] `GET /auth/config` reports `sfMode` in dev
- [ ] `route-inventory.md` regenerated with the Assistants column; `01-architecture.md` §3 describes the channel; `pnpm verify` passes; close-out done (ground rules)
