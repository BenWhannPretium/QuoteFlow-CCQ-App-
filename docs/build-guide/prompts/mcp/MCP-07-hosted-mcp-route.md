# MCP-07 · The hosted `/mcp` route: the same tools on the existing API, over Streamable HTTP, behind Entra sign-in the way Claude's custom connector expects, rate-limited and audited per tool call

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 2.** It starts after MCP-06 merges and runs **beside MCP-08** · one draft PR · branch `claude/mcp-07-hosted-route`

**Ports:** Postgres `5487` · `E2E_PORT=3380` `E2E_DEV_API_PORT=3381` `E2E_WEB_PORT=4261` · the API you start for the hosted-route integration test listens on **3382**

**Migration:** one, for the new audit action (section 6): take the next free number after `origin/main`'s last journal entry (`0073` on 2026-12-09 if nothing else has landed; FB-45 to FB-47 claim `0073` to `0075`), with a journal `when` of **the largest `when` ever merged to `origin/main` plus 1** (1795150000024 on 2026-12-09; recompute, CLAUDE.md rule 12, reverted migrations included). Before the PR is ready: `pnpm build && pnpm release:upgrade-check` (`origin/main`'s migrations first, then yours, then the API starts).

**Plan items:** "How it fits together" (hosted), "Phase 1: what to build" (MCP-07) and "Claude's custom connector" with its four open points (`11-mcp-agents-plan.md`).

**Running beside you:** MCP-08 writes `scripts/mcp-signin-check.ts`, its test, one line in the root `package.json`, and owns `12-mcp-entra-it-request.md`. You touch none of those; it touches nothing of yours. Its follow-on checklist names your settings exactly as this prompt does (section 2), so **do not rename them**; if you must, say so in your final reply so the orchestrator can tell MCP-08.

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-phase1-ground-rules.md` in full.
2. **What this step is for.** Claude.ai (a custom connector) can call QuoteFlow's tools as the signed-in user, from Anthropic's cloud, on the **test** site, once Ben has registered the client and listed it. This step builds everything on QuoteFlow's side of that. It must be **safe to deploy to test and prod as it is**: with `ENTRA_MCP_CLIENT_IDS` empty (every environment today), every assistant's token is refused, so `/mcp` answers only its metadata and 401s.
3. **Scope:**
   - `POST /mcp` (Streamable HTTP, stateless) on the existing API, serving `packages/mcp`'s tools and prompt;
   - an in-process `QuoteFlowClient` that passes the caller's own bearer token to the API's own routes;
   - the OAuth Protected Resource Metadata and the 401 challenge Claude's connector needs;
   - a per-user rate limit on `/mcp`, and one audit row per tool call (and a migration for its action);
   - the README's hosted section with the exact Claude connector setup;
   - recording, not guessing, the four open points.

   Not in scope: any Entra or Azure change or app setting on any environment; a new Azure resource; Copilot or Cowork; attaching files from the chat (a question for Ben); the sign-in kit (MCP-08); any change to the agent allow-list or to `/api` behaviour.
4. **You own:**
   - a new folder `apps/api/src/mcp/` (the route plugin, the in-process client, the resource metadata, their tests) and `apps/api/test/mcp07-*.int.test.ts`;
   - `apps/api/src/app.ts` (registering the plugin, before the SPA) and `apps/api/src/config.ts` (the new settings in section 2);
   - `apps/api/src/plugins/auth.ts`: **only** to expose the existing sign-in (`authenticate` and `identity.resolve`) for reuse by `/mcp`, with no change to how `/api` routes behave;
   - `apps/api/package.json` (`"@ccq/mcp": "workspace:*"`), `apps/api/tsup.config.ts` if the instructions file needs it (section 3), `pnpm-lock.yaml`;
   - `packages/mcp/src/server.ts` and `src/index.ts` (a hosted server name and options), `packages/mcp/README.md` (the hosted section), `packages/mcp/src/instructions.md` and the regenerated `SKILL.md` **only** for one sentence about attaching (section 3);
   - `packages/db/src/schema/enums.ts` (`AUDIT_ACTIONS`), the migration with its journal entry and snapshot;
   - tests; `01-architecture.md` §3.5; `docs/audit/08-threat-model.md` (a new boundary row for `/mcp`); `docs/data-dictionary.md` (generated, if the action list appears in it).

## What the code does today (read 2026-12-09 at `53a83b2b`, before MCP-06: re-read everything)

**Sign-in and routes.**
- `authPlugin` (`apps/api/src/plugins/auth.ts`) authenticates in an `onRequest` hook, but only for routes with a `permission`; it returns early for public routes, 404s and **non-`/api` routes** (~173). `routeDeclarationProblem` also checks declarations only under `/api` (~71). So a route at `/mcp` gets no sign-in from the plugin and must sign the caller in itself, with the **same** code.
- On a refused sign-in the plugin answers 401 with `WWW-Authenticate: Bearer realm="QuoteFlow", error=…` (~199) and counts the failure per address with `authFailureLimit` (~135).
- `createEntraVerifier` (`auth/entra.ts`) checks signature, issuer `https://login.microsoftonline.com/<tenant>/v2.0`, audience (`[ENTRA_API_AUDIENCE, ENTRA_API_CLIENT_ID]`, `app.ts` ~367), RS256, exp, `oid`, the `access_as_user` scope, and `azp` (web app or `ENTRA_MCP_CLIENT_IDS`, else 401 `unknown_client`).
- `buildApp` takes `deps.entraKeySet` so tests sign their own tokens (`auth/test-jwt.ts`); `test/mcp01-agent.int.test.ts` and `test/mcp02-audit-client.int.test.ts` show how.

**Request context, RLS, audit.**
- `app.withTx(req, fn)` (`requestContext.ts`) runs each route's queries as `ccq_app` with `SET LOCAL app.user_id / roles / scope_*` from `req.actor`.
- `auditMeta(req)` (`plugins/audit.ts`) takes `ip` (`clientIp(req)`, which reads `req.ip`), `user-agent`, `req.id` and `actor.clientApp`. `recordAudit(db, actor, meta, entry)` (~73) writes a row.
- `trustProxy` trusts one hop in production only (`app.ts` ~261). `app.inject` (light-my-request) takes a `remoteAddress` option **[unverified: check that `req.ip` then equals it, in production mode and out]**.
- `audit_event.action` has a CHECK, `audit_event_action_check`, over `AUDIT_ACTIONS` (`packages/db/src/schema/enums.ts` ~55), unchanged since `0002_schema.sql`. There is no action for a tool call.

**Rate limits.** `@fastify/rate-limit` runs on `preHandler`, keyed per user (`RATE_LIMIT_MAX`, 300 a minute), but its `allowList` skips every non-`/api` URL (`app.ts` ~314), so `/mcp` would have **no** limit. `app.createRateLimit` builds a separate limiter (used for sign-in failures).

**The SPA.** In production the API serves the built SPA (`spaPlugin`) and the not-found handler falls back to `index.html` for page loads outside `/api` (`plugins/problem-json.ts` ~167). A registered `/mcp` or `/.well-known/…` route is matched first.

**`packages/mcp`** (MCP-03 to MCP-06).
- `createQuoteFlowMcpServer({ client, webUrl, filesDir, instructions })` (`src/server.ts` ~143) registers the nine tools and the `fill_intake_from_rfq` prompt on an SDK `McpServer` named `quoteflow-local`. `filesDir` unset turns attaching off **[unverified: read what `attach_to_draft` then answers]**.
- `QuoteFlowClient` (`src/client.ts`) is the interface; `local-client.ts` parses each response with the contracts and turns problem+json into a typed error. Reuse that parsing and that error.
- `loadInstructions()` reads `instructions.md` next to the module (`new URL('./instructions.md', import.meta.url)`). The API is bundled by **tsup** (`apps/api/tsup.config.ts`, entries `src/server.ts` and `src/azureStart.ts`), so that path will not exist in `apps/api/dist` as it stands.
- SDK 1.32.2 has a Streamable HTTP server transport (`@modelcontextprotocol/sdk/server/streamableHttp.js`) with a stateless mode (`sessionIdGenerator: undefined`) and JSON responses (`enableJsonResponse`) **[unverified: read the SDK's source at that version, not its latest docs]**.

## What to build

### 1. Where it lives
A Fastify plugin in `apps/api/src/mcp/`, registered in `buildApp` **only when `AUTH_MODE=entra`**, after the auth, request-context and audit plugins and **before** `spaPlugin`. In `AUTH_MODE=dev` the routes do not exist (Phase 0's local server covers dev). Routes:
- `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp`: the metadata (section 4), public, the same body on both.
- `POST /mcp`: the MCP endpoint.
- `GET /mcp` and `DELETE /mcp`: 405 with `Allow: POST` (stateless: no server-to-client stream, no sessions). Check this is what the SDK's stateless mode expects of a server.

### 2. Settings (`config.ts`), all optional, none in `infra/`
- `MCP_RESOURCE_URL`: the MCP URL exactly as entered in Claude. Default `new URL('/mcp', APP_BASE_URL)` (on test: `https://quoteflow-test.azurewebsites.net/mcp`). Must be `https` when `NODE_ENV=production`, and its path must be `/mcp`. It exists so that a custom domain (open point 1) needs no code change.
- `MCP_OAUTH_SCOPES`: what `scopes_supported` lists. Default `<ENTRA_API_AUDIENCE>/<ENTRA_API_SCOPE>` (`api://<api client id>/access_as_user`). Each entry must end with `/<ENTRA_API_SCOPE>`, so it can name only the existing scope by another prefix (open point 3); boot fails otherwise.
- `MCP_RATE_LIMIT_MAX`: tool calls a minute per user on `/mcp`, default **60**.

Add no setting that widens what a token may be (no extra audience, no extra issuer, no client list): those stay `entra.ts`'s, unchanged.

### 3. The hosted server and its client
- **Server.** Reuse `createQuoteFlowMcpServer` with a hosted name (for example `quoteflow`) and the web origin `APP_BASE_URL` for draft links. **`attach_to_draft` is not offered when hosted**: there is no files folder on the server, and taking a file from the chat would be a new argument and a new question (for Ben). Either omit the tool when `filesDir` is unset and the server is hosted, or keep it with a clear "attach the file in QuoteFlow" answer; say which. Add one sentence to `instructions.md` for that case, and regenerate `SKILL.md`.
- **The instructions file in the bundle.** Make `loadInstructions()` work from `apps/api/dist` (a tsup copy step or a text loader). A test runs the built API (`pnpm --filter @ccq/api build`, then the start script) far enough to serve `get_instructions`, or proves it another way; say which.
- **One server and one transport per request** (the SDK's stateless pattern): App Service may run more than one instance, and every request carries its own token, so nothing is kept between requests. Hand the raw request to the transport with `reply.hijack()` (or the pattern the SDK's own examples use for a Node server). JSON responses, not SSE.
- **The in-process `QuoteFlowClient`** (`apps/api/src/mcp/in-process-client.ts`, implementing `QuoteFlowClient` from `@ccq/mcp`; `packages/mcp` still depends on nothing but contracts and the SDK). Each method is `app.inject` to the matching `/api/v1/…` route with:
  - `authorization`: the caller's own `Bearer` header, unchanged. **The token goes nowhere else** (ground rules);
  - `remoteAddress`: the caller's address (`clientIp(outer request)`), so the inner request's audit rows record it, not `127.0.0.1`;
  - `user-agent`: the caller's, so the inner rows match the outer request;
  - the response parsed with the contracts and problem+json mapped to the same typed error as the local client.
- **Confirm the carry-over; do not assume it.** With tests (section 8), show for an inner request: (a) `req.actor` is the token's user with `channel: 'agent'` and `clientApp` = the token's `azp`; (b) RLS applies (another KAM's draft is not found through the tool); (c) its audit rows carry `client_app` = the `azp`, the caller's `ip` and `user_agent`; (d) its request id can be joined to the tool-call row (section 6). **If any of these does not hold through `inject` and you cannot make it hold, stop calling routes for that tool and call the service with an actor built by the same sign-in code**, and say so in the PR.
- The inner requests sign in again (the verifier's key set is cached; MCP-02's debounce writes one `sign_in` row per user and client per window) and count against the user's normal API rate limit. Say so in the README.

### 4. The metadata and the 401 challenge (Claude's docs as read on 2026-12-09; `11`, "Claude's custom connector")
- **Metadata** (RFC 9728), `application/json`, cacheable for a short time:
  ```json
  {
    "resource": "<MCP_RESOURCE_URL, exactly>",
    "authorization_servers": ["https://login.microsoftonline.com/<ENTRA_TENANT_ID>/v2.0"],
    "scopes_supported": ["<MCP_OAUTH_SCOPES>"],
    "bearer_methods_supported": ["header"]
  }
  ```
  **One** authorization server, built with `entraIssuer` (`auth/entra.ts`), so it is the issuer the verifier checks. Add nothing Claude's docs do not ask for unless RFC 9728 requires it.
- **`POST /mcp` without a usable token** answers **401** problem+json with `WWW-Authenticate: Bearer resource_metadata="<origin of MCP_RESOURCE_URL>/.well-known/oauth-protected-resource/mcp"`, plus `error="invalid_token"` when a token was sent but refused (expired, wrong signature, wrong audience, missing scope, **unknown client**). Never a 200: Claude ignores the header on a 200. Count each refusal against the same per-address failure limit as `/api` (`authFailureLimit`).
- **A web app token at `/mcp`** (`azp` = `ENTRA_SPA_CLIENT_ID`, so `channel: 'web'`) answers **403**, code `mcp_assistants_only`: through `/mcp` it would skip the assistant limits, and its audit rows would say `web`. Test it.
- A user without a CCQ role: the existing 403.

### 5. Rate limit
A per-user limiter on `POST /mcp` with `app.createRateLimit`, key `mcp:user:<userId>`, `MCP_RATE_LIMIT_MAX` a minute. Over it: **429** problem+json with `Retry-After`, before any tool runs. Unauthenticated requests are limited per address by section 4. Count each `POST`, not each tool inside a batch, unless the SDK lets one request carry several calls: then count calls; say which.

### 6. Audit every tool call (rule 3)
- Add `tool_call` to `AUDIT_ACTIONS`, and a migration that replaces `audit_event_action_check` to allow it. This is the first change to that CHECK since `0002`: re-create it so an existing database with millions of rows is not locked longer than needed (`NOT VALID`, then `VALIDATE`), and confirm the append-only trigger and `audit_event_fabric` are untouched. The column list does not change (rule 10).
- One row per `tools/call` and per `prompts/get`, success **or** failure: actor (the token's user), `client_app` = the `azp`, the caller's `ip` and `user_agent`, `action: 'tool_call'`, `entity: 'mcp_tool'`, `entity_id`: the tool or prompt name, and `after`: `{ ok, code?, status?, innerRequestIds: [...], argumentKeys: [...] }`. **Never argument values or results** (they hold customer text; what changed is already in the inner routes' rows).
- `initialize`, `tools/list` and `prompts/list` are logged (pino, no token, no arguments), not audited. A refused `/mcp` request is logged with its reason.

### 7. Docs
- **`packages/mcp/README.md`, a "Hosted (Claude custom connector)" section** with the exact setup:
  - the MCP URL: `https://quoteflow-test.azurewebsites.net/mcp` on test (or `MCP_RESOURCE_URL`);
  - Claude › Settings › Connectors › **Add custom connector**: that URL, and under advanced settings **"Your own OAuth client"**: the `QuoteFlow-MCP-Claude` client id and secret (from `12` §2; the secret is typed into Claude once and never stored in the repo);
  - **Team or Enterprise plans:** the organization's Owner adds the connector under **Organization settings › Connectors**; members then connect and sign in themselves;
  - what Claude does (PKCE S256, redirect `https://claude.ai/api/mcp/auth_callback`, calls from `160.79.104.0/21` on port 443), what the user sees, which tools exist hosted, and that nothing works until Ben lists the client in `ENTRA_MCP_CLIENT_IDS` on test (`12`).
  - Check each Claude-side step against Claude's docs on the day you build, and write the date you read them.
- **`01-architecture.md` §3.5**: the hosted route, its sign-in, the web-token refusal, the rate limit, the tool-call rows.
- **`docs/audit/08-threat-model.md`**: a boundary row "Anthropic's cloud → `/mcp`" (spoofing: the same verifier, `azp`; elevation: the agent allow-list behind it, no web tokens; disclosure: no figures, no amount; denial of service: the per-user limit; repudiation: the tool-call rows).
- **`11`**: the four open points (below), each **[verified]** with what you found or still **[unverified]** with what Ben's walk-through must show.

### 7a. The four open points: handle or record each
Do not guess any of them, and change nothing in Entra to find out.
1. **The identifier URI.** Write up in `11` (and point to it from the README) the options, with what each needs and how it is undone:
   - **A:** add `MCP_RESOURCE_URL` as an extra Application ID URI on `QuoteFlow-API` (keeping `api://<client id>`). It is shared with prod: say what that means (it adds a name for the same API; existing tokens and their `aud` do not change). Entra may refuse it because `azurewebsites.net` is not a verified domain of the tenant **[unverified]**.
   - **B:** if A is refused, a **custom domain** on the test App Service under a domain the tenant has verified (IT DNS work, an App Service managed certificate), then `MCP_RESOURCE_URL` set to it. Not assumed: an option for Ben and IT.
   - **C:** a separate Entra app as the MCP resource. Say why it is the last choice (a different `aud` and scope, so `entra.ts` would change).
   The code supports A and B with no change (the setting).
2. **The token's `aud`.** A v2 access token's `aud` is expected to be the API's client id, which `entra.ts` already accepts **[unverified]**. Add a test that pins today's audiences: a token whose `aud` is `MCP_RESOURCE_URL` is **refused**, so accepting another audience later is a deliberate change. Do not add one now.
3. **RFC 8707 `resource`.** Whether Claude sends it, and whether Entra then accepts a scope with the `api://` prefix or needs the `MCP_RESOURCE_URL` prefix (AADSTS9010010). `MCP_OAUTH_SCOPES` lets Ben switch the advertised prefix without a code change. Record it as a walk-through check.
4. **Entra's discovery document.** Read the tenant's public OIDC discovery document (`https://login.microsoftonline.com/<tenant>/v2.0/.well-known/openid-configuration`, a plain GET) and record whether it lists what an MCP client checks (`code_challenge_methods_supported`, the endpoints, `issuer`). If something is missing, say what Claude's docs say it does then.

## Tests
All on synthetic data, with tokens minted by the test key set (`AUTH_MODE=entra`, `entraKeySet`), one MCP client id listed in the test's `ENTRA_MCP_CLIENT_IDS` (and a second app built with it **empty**). No real sign-in.
- **Metadata:** both paths return the same body; `resource` equals `MCP_RESOURCE_URL` exactly (the default and a set value); one authorization server equal to the verifier's issuer; `scopes_supported` from the setting; a bad `MCP_RESOURCE_URL` or `MCP_OAUTH_SCOPES` fails boot.
- **The challenge:** `POST /mcp` with no token, a malformed one, an expired one, a wrong audience, no `access_as_user` scope, an unlisted `azp`, and (with the setting empty) a would-be MCP client: **401** with the `resource_metadata` header each time, never 200. A web app token: 403 `mcp_assistants_only`. No role: 403. A token whose `aud` is the MCP URL: 401 (open point 2).
- **End to end:** start the API on **3382** against your Postgres with the synthetic seed. With the SDK's Streamable HTTP **client** and a minted KAM assistant token: `initialize`, `tools/list` (the hosted set, no `attach_to_draft` if you omitted it), then `get_instructions`, `get_intake_schema`, `find_opportunity`, `get_opportunity`, `start_intake_draft`, `update_intake_draft` with `sources`, `check_intake_draft`, `get_quote` on a seeded quote (no commercial key, no amount or revenue: MCP-06), and the prompt.
- **Carry-over:** section 3's (a) to (d), each as its own assertion. Another KAM's draft id through `check_intake_draft`: not found.
- **Nothing more than Phase 0:** a direct `POST /api/v1/quotes/drafts/:id/submit` with the same token: 403 `agent_not_allowed`; no hosted tool submits, discards or lists drafts.
- **Audit:** a `tool_call` row per call, success and failure, with the fields above, `client_app` = the `azp`, and no argument value (search the row's JSON for a value the test sent); the inner rows have the caller's `ip` and `user_agent`; `initialize` and `tools/list` write none.
- **Rate limit:** with `MCP_RATE_LIMIT_MAX=3`, the fourth call in a minute is 429 with `Retry-After`; another user is not limited.
- **Routing:** `GET`/`DELETE /mcp` 405; in production mode `GET /mcp` with `Accept: text/html` is not the SPA; `/api` behaviour, the permission matrix, MCP-01's route walk and `route-inventory.md` are unchanged; `AUTH_MODE=dev` has no `/mcp`.
- **Migration:** an integration test (as `mcp02-migration.int.test.ts`): on a database with audit rows, the new action is accepted, old rows are untouched, a re-run is a no-op, UPDATE and DELETE are still refused; `pnpm release:upgrade-check`; the Fabric guards (`fabricCompat`, `fabricTwins`, `test/fabric.int.test.ts`).
- `pnpm verify` passes.

## Before merge (Ben, written in the PR as a checklist)
This step adds public routes to test and prod. With `ENTRA_MCP_CLIENT_IDS` empty they refuse every token.
- [ ] After the merge's Deploy (test): `/api/v1/health` reports the merged commit with `"db":"up"`; sign in on the test site and open a quote (the web app is unchanged).
- [ ] `curl https://quoteflow-test.azurewebsites.net/.well-known/oauth-protected-resource/mcp` returns the metadata with `resource` = `https://quoteflow-test.azurewebsites.net/mcp`.
- [ ] `curl -i -X POST https://quoteflow-test.azurewebsites.net/mcp` returns 401 with the `resource_metadata` header.
- [ ] Prod: nothing to do for this step. Prod is stopped or runs a build with MCP-01 (`12` §0); whenever it next runs `main`, the same two checks apply there and every token is refused.
- [ ] Rollback: revert the merge commit. The migration only widens a CHECK; a revert does not un-apply it and needs no fix forward (an unused allowed value).

## Questions for Ben (draft in the PR)
- Attaching a file from the chat (the hosted server has no files folder): wanted, and if so, how large a file?
- `MCP_RATE_LIMIT_MAX` 60 tool calls a minute per user: right for a pilot?
- The identifier URI option (A, B or C) to try first in the walk-through.

## Done when
- [ ] `POST /mcp` serves the tools and prompt over Streamable HTTP (stateless) on the existing API, under `AUTH_MODE=entra` only, through an in-process client that passes the caller's own token; the carry-over of actor, RLS and audit is proven by tests (or the fallback is used and explained)
- [ ] the metadata is served at both paths exactly as Claude's docs ask; every unauthenticated or refused request gets 401 with `resource_metadata`; a web app token gets 403; with `ENTRA_MCP_CLIENT_IDS` empty every token is refused
- [ ] a per-user rate limit on `/mcp`; one `tool_call` audit row per call with no argument values; the migration passes `release:upgrade-check` and its own test
- [ ] the agent allow-list and `/api` behaviour are unchanged; no setting was added to `infra/` or set anywhere
- [ ] the README has the exact connector setup; `11` records the four open points; `01` §3.5 and the threat model are updated; `pnpm verify` passes; close-out done (ground rules)
