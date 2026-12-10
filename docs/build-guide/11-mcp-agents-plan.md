# 11 · QuoteFlow for AI assistants (MCP): plan

**Written:** 2026-12-07 (Ben, with Claude Code). **Status (2026-12-09):** **Phase 0 built** (MCP-01 to MCP-05, PRs #162 to #167, 2026-12-07 and 12-08; Ben's live Claude Desktop demo and timing sheet still to do). **Phase 1 build steps written:** MCP-06 to MCP-08; MCP-06 built 2026-12-09 (PR #174); **MCP-07 built 2026-12-10** (the hosted `POST /mcp` route, draft PR #177, not merged); MCP-08 not built (below, "Phase 1: what to build"). Nothing is hosted yet: `/mcp` refuses every token while `ENTRA_MCP_CLIENT_IDS` is empty, and no Entra registration exists. **Backlog row:** "MCP / API for Copilot and Cowork agents, user-scoped" (`03-build-steps.md`, post-MVP backlog), still **P2** until Ben moves it. **Decision:** D-MCP (`04-decisions-and-risks.md` §2): (a) **Claude** first (Ben, 2026-12-09); (b) **test only, approved verbally** on 2026-12-09 by IT (Oliver Kade) and D&A (Brennan Paul), written record to follow, **prod not approved**; (c) settled by Phase 0. **Reads (Ben, 2026-12-09; IT and D&A aware):** through MCP an assistant **sees all the data its signed-in user sees** in the web app, nothing withheld (prices, margin, capital, the ROI and offer files, the Salesforce amount, the estimated revenue, the score breakdown and the qualification warnings). **Only actions are limited:** it cannot submit or discard a draft, decide a gate, do lead review, record an outcome, override, change config, or give the person-only intake confirmations. Decided, not provisional; no setting. MCP-01's read stripping (P0-3) is superseded and MCP-06 removes it. **Direction:** the MCP server becomes a robust mirror of the app's read surface over time; opening more read routes and tools is a later step, not Phase 1. **IT request:** [`12-mcp-entra-it-request.md`](12-mcp-entra-it-request.md). **Build steps:** Phase 0 MCP-01 to MCP-05, Phase 1 MCP-06 to MCP-08 (`03-build-steps.md`, prompts in [`prompts/mcp/`](prompts/mcp/)).

Every statement below is marked **[verified]** (checked in this repository on 2026-12-07) or **[unverified]** (an assumption about a client, Microsoft or Pretium that someone must confirm).

## Why

Filling in QuoteFlow by hand is the part users are most likely to resist. Most answers already exist in RFQ emails, drawings, bid files and Salesforce. An AI assistant the user already works in (Claude, or Microsoft 365 Copilot / Cowork) can collect them and fill QuoteFlow's fields, if QuoteFlow exposes a safe way in. **MCP** (Model Context Protocol) is the standard way to do that: QuoteFlow publishes a small set of tools, and the assistant calls them as the signed-in user.

What users get:
- **A pre-filled intake draft.** The KAM pastes or forwards the customer thread and gets back a draft with most fields filled and only the gaps listed.
- **Questions only about the gaps.** The assistant asks for exactly what the draft check says is missing.
- **A visible source for every AI-filled value** ("from the RFQ email, 11/3"), so Engineering can trust it.
- **Later: capacity evidence.** Up to 50 repeating rows from the engineer's capacity workbook, the most tedious entry in the app.

## What it is not

- **AI never decides (rule 9).** The assistant writes **drafts and suggestions only**. It never submits a draft, decides a gate, records an outcome, applies an override or changes config. A person does that in the app.
- **Not a second path to the database.** The MCP layer calls the QuoteFlow API. Every request goes through the same Entra validation, permission check (`packages/domain/src/policy`), row-level security and audit as the web app.
- **Not hosted outside Azure.** A third-party host was considered and rejected (2026-12-07): the MCP layer needs a QuoteFlow behind it, so a third-party proof of concept means running the whole app there with dev sign-in exposed on the internet. Local development needs no hosting at all.

## How it fits together

```
Claude Desktop / Claude Code (Phase 0)            Claude.ai or Copilot / Cowork (Phase 1+)
        │ stdio                                            │ HTTPS + Entra OAuth (user-delegated)
        ▼                                                  ▼
packages/mcp  (tools, instructions)   ── same code ──►  /mcp route on the QuoteFlow API (App Service)
        │ QuoteFlowClient: HTTP + x-dev-user                │ QuoteFlowClient: in-process, caller's own token
        ▼                                                  ▼
          QuoteFlow API /api/v1  →  policy  →  RLS  →  audit_event   (unchanged)
```

- **`packages/mcp`** holds the tool definitions and the assistant instructions. It depends on `packages/contracts` for the zod schemas, **not** on `packages/db`.
- The tools call QuoteFlow through a **`QuoteFlowClient` interface**, the same pattern as `SF_MODE` and `FILESTORE_MODE`:
  - **local:** HTTP to `localhost:3000/api/v1` with the `x-dev-user` header (`AUTH_MODE=dev`, `apps/api/src/auth/dev.ts`) **[verified]**, plus a new dev-only `x-dev-client: mcp-local` header that marks the request as an agent's (P0-3);
  - **hosted:** the `/mcp` route on the API itself, which passes the caller's bearer token to the API's own routes (Fastify's `app.inject`) so every check runs unchanged **[verified in MCP-07, 2026-12-10: `test/mcp07-hosted-route.int.test.ts` proves the inner request signs in as the caller (actor and `client_app` from the token), runs in its own RLS transaction (another KAM's draft is not found), and audits with the caller's address and user agent; `inject`'s `remoteAddress` carries the address]**.
- **Sign-in when hosted.** The assistant's Entra app asks for the **existing** `access_as_user` scope on `QuoteFlow-API`. The token then has the same audience, scope and `CCQ.*` roles as the web app's, and `apps/api/src/auth/entra.ts` validates it as it does today, plus the one new `azp` check below **[verified for the validator; unverified that each client can sign in to Entra with a pre-registered client, since Entra has no dynamic client registration]**. Because `/mcp` lives on the same API, the user's token is never passed on to another service.
- **The token says whether it is an agent, not the route it arrives on.** The token's `azp` claim is the client app's id. Before MCP-01 the validator did not read it **[verified]**, so any client app consented for `access_as_user` was accepted. The check in `entra.ts` (**built in MCP-01, 2026-12-07 [verified]**; `01-architecture.md` §3.5):
  - `azp` is the `QuoteFlow-SPA` client id: a web request (`client_app = 'web'`);
  - `azp` is in `ENTRA_MCP_CLIENT_IDS`: an **agent** request (`channel: 'agent'`, `client_app = azp`) on **every** route, so an assistant's token sent straight to `/api/v1` gets the same limit (P0-3) as one sent through `/mcp`;
  - any other `azp`, or none: 401 `unknown_client`. `ENTRA_MCP_CLIENT_IDS` is empty by default, so until an environment lists a client only the web app's tokens are accepted (an Azure CLI token is refused too).

  **This check must be deployed on test before any MCP client registration exists** (`12` §0), because an Entra registration can get tokens as soon as it is created and consented. Test and prod share `QuoteFlow-API`, so the tokens are good for prod too, and prod holds production Salesforce data: prod must either run a build with the check or be stopped (`12` §0). Prod need not be brought up to date for MCP while it is unused (decided by Ben, 2026-12-09); stopping it meets the rule.

## Phases

| Phase | Where | Sign-in | Data | Needs from others |
|---|---|---|---|---|
| **0. Local** | Ben's machine: stdio server in Claude Desktop or Claude Code, against the local stack | `AUTH_MODE=dev` personas | **Synthetic only** (`pnpm db:seed --synthetic`) | Nothing |
| **1. Sign-in spike, then test** | `/mcp` on the **test** App Service | Entra OAuth, user-delegated | Test runs on **production Salesforce data** (D-23, 2026-10-23) **[verified in `04`]**, so this needs D-MCP's data approval first: **approved verbally for test on 2026-12-09** (IT and D&A; written record to follow), for Claude only | First the `azp` check live on test (`12` §0; prod runs the check or is stopped). Then one client app registration per assistant ([`12`](12-mcp-entra-it-request.md)): Ben may do it himself as owner of `QuoteFlow-API` if the tenant lets him register apps (`12` §0a), otherwise IT. IT + D&A: which assistant may see customer and commercial data |
| **2. Pilot** | test, a few named KAMs and engineers | as Phase 1 | as Phase 1 | Pilot users with the assistant licensed **[unverified: who holds Claude or M365 Copilot seats]** |
| **3. Production** | `/mcp` on prod | as Phase 1 | Production | No new Entra change (test and prod share `QuoteFlow-API`, `12` §4): set `ENTRA_MCP_CLIENT_IDS` on the prod App Service after D-MCP (b) approves prod, a separate approval from test's (**not given**) |

**Phase 0 needs no admin access, no hosting and no approvals**, and it is most of the work. Phase 1 changes only how the tools sign in.

## Phase 0: what to build

Small pull requests, between UAT fixes. Each item lists what "done" means.

### P0-1 · `packages/mcp` and the local server

- New workspace package with the TypeScript MCP SDK (`@modelcontextprotocol/sdk`; not in the repo before MCP-03 **[verified]**; **MCP-03 added it, 1.32.2, MIT [verified]**), a `QuoteFlowClient` interface, a fake for unit tests and the local HTTP implementation. **Built in MCP-03 (`packages/mcp`) [verified]**. The entry point is a launcher, `node packages/mcp/quoteflow-mcp.mjs`, which loads tsx relative to itself, because Claude Desktop's config has no working-folder setting.
- A stdio entry point (`pnpm mcp:local`) that reads `QUOTEFLOW_API_URL` and `QUOTEFLOW_DEV_PERSONA` and **refuses to start unless the data is synthetic**: `GET /auth/config` must report `authMode: 'dev'`, `environment: 'local'` and `sfMode: 'fake'`. The response reported `authMode` and `environment` **[verified]** but not `SF_MODE`; MCP-01 added `sfMode` to the dev response **[verified]**. Dev sign-in alone proves nothing about the data: `config.ts` accepts `SF_MODE=live` with `AUTH_MODE=dev` outside prod **[verified]**. The local database must be the synthetic seed (rule 8); the guard cannot check that, so the package's README says so.
- **Done when:** Claude Desktop lists the tools; a unit test runs every tool against the fake; a unit test shows the entry point refusing `environment: 'test'` and `sfMode: 'live'`. **MCP-03:** the unit tests are built, and the SDK's own MCP client lists the tools over stdio against a real local API **[verified]**. Claude Desktop itself is Ben's check (MCP-05's live demo) **[unverified]**.

### P0-2 · The tools

Task-shaped, few, and built on routes that exist. Every tool maps to **one route** and needs the permission that route already declares **[verified, 2026-12-07]**.

| Tool | Route | Permission | Notes |
|---|---|---|---|
| `get_intake_schema` | `GET /config/public` plus the intake contracts (`packages/contracts/src/intake.ts`) as JSON Schema | `quote.read` | The live value lists, required fields and limits, so the assistant never invents a pick-list code. Read from config (rule 4), never copied into the tool |
| `find_opportunity` | `GET /salesforce/opportunities` | `quote.create` | Salesforce is the front door (rule 6) |
| `get_opportunity` | `GET /salesforce/opportunities/:id` | `quote.read` | Includes what the intake already pre-fills from Salesforce (FB-32). **Corrected in MCP-03 [verified]:** the API does not pre-fill a draft; the wizard does it in `apps/web` with domain rules (`pickShipTo`, `PREFILL_MAP`), which `packages/mcp` may not import. The tool returns the rule-free part (the link, the customer, the revenue, Salesforce's own text) plus the ship-to and product specifications as source material |
| `start_intake_draft` | `POST /quotes/drafts` | `quote.create` | Returns 422 for a code that is not an active value-list entry **[verified]** |
| `update_intake_draft` | `PATCH /quotes/drafts/:id` | `quote.create` | Partial updates, one section at a time |
| `check_intake_draft` | `GET /quotes/drafts/:id` | `quote.create` | Returns the blocking and warning evaluation (`evaluateIntake`, `packages/domain/src/intake/intake.ts`) **[verified]**: the "what is still missing" list |
| `attach_to_draft` | `POST /quotes/drafts/:id/attachments` | `quote.create` | Only the intake kinds in `attachment_kinds_by_place.intake` **[verified]** |
| `get_quote` | `GET /quotes/:quoteNumber` | `quote.read` | Read only. Phase 0 returned it without the figures; since D-MCP's read decision (2026-12-09, MCP-06) it returns what the user's web read returns, less the gate actions and every boolean `can*` flag (what the user may do; see "Data and safety") **[verified in MCP-06: `mcp.int.test.ts` step 7]** |

**Never exposed:** submitting or discarding a draft, gate decisions, lead review, overrides, outcomes, offer letters, config, admin, exports.

- **Done when:** each tool has a test for an allowed and a denied persona (the CLAUDE.md "routes" rule applied to tools). **MCP-03:** every tool has an allowed test end to end (a KAM) and an error test against the fake. The denied persona is shown end to end for `start_intake_draft` (Leadership: 403). The other routes' role denials are MCP-01's route walk and the existing permission-matrix tests, since each tool is one route **[verified]**.

### P0-3 · The agent limit (server-side, not "we left the tool out")

- The actor carries `channel: 'agent'` whenever **the identity** says so, never because of the route the request came in on:
  - **hosted:** the token's `azp` is an MCP client id (see "How it fits together");
  - **local:** dev sign-in maps the `x-dev-client: mcp-local` header to `channel: 'agent'` and `client_app = 'mcp-local'`. The header exists only under `AUTH_MODE=dev`, which cannot run in production **[verified, `config.ts`]**, and the local `QuoteFlowClient` always sends it (unit test).
- In the API, **agent requests may only reach routes marked `agentAllowed: true`**; everything else returns 403 problem+json (`agent_not_allowed`). Default deny, so a route added later is closed to agents until someone opens it on purpose. **Built in MCP-01 [verified]**: ten routes, the tools above plus `GET /me`; public routes answer an assistant as they answer anyone.
- ~~**The API trims what agents read**~~ **Superseded 2026-12-09** (D-MCP, Ben; IT and D&A aware): an assistant now reads exactly what its user reads, and MCP-06 removed the stripping below **[verified: `mcp06-hardening.int.test.ts`]**. Kept for the record of what MCP-01 built: **The API trims what agents read**, not only the tool: for an agent request, `GET /quotes/:quoteNumber` strips the commercial fields through the existing redaction machinery (`packages/domain/src/policy/redact.ts`, which strips them for Finance today). So the assistant's vendor never receives a price, margin or capital figure, whichever way the token is used. **Built in MCP-01 [verified]**: `canSeeCommercialFields` is false for an agent, and the resource checks never grant it `quote.read.commercialFields`, `roi.read` or `offer.read`, so the file kinds and summaries Finance cannot open are closed to it as well. Intake drafts are not redacted (the assistant reads back what it wrote).
- Why a route allow-list and not a permission list: **submitting a draft needs the same permission as creating one** (`quote.create` on `POST /quotes/drafts/:id/submit`) **[verified]**, so removing permissions cannot stop an agent from submitting.
- **Done when:** a test walks every route in the route inventory (`docs/security/route-inventory.md`) and asserts that only the allow-listed ones accept an agent request, and that a gate decision or a draft submit from an agent is refused even for a role that holds the permission. The test builds the agent actor **through the real sign-in code** (a token whose `azp` is an MCP client id, sent straight to `/api/v1`; and a dev request with `x-dev-client`), not by setting the channel by hand. A further test showed an agent's `GET /quotes/:quoteNumber` had no commercial fields (superseded 2026-12-09: MCP-06 replaced it with a test that an assistant's reads equal the web app's for the same user, on all ten open routes, every role, both sign-in paths **[verified]**).

### P0-4 · Which client, and where each value came from

- **`audit_event.client_app`** (text, nullable): `web`, `mcp-local`, or the MCP client's id. Set on every row. `audit_event` has `user_agent` today but no trustworthy client field **[verified]**. Mirror-safe (text, rule 10); it is a new column on an append-only table, nothing is updated. **Built in MCP-02 (migration 0071) [verified]**: no backfill; job rows (and the synthetic seed's) are null; sign-in rows take the client from the request's identity, not the provisioning cache.
- **The audit debounces must include the client.** Quote views are written once per user and quote every 10 minutes (`AuditRecorder.scheduleView`, `apps/api/src/plugins/audit.ts`, key `userId:quoteId`), and sign-ins once per user per window (`recordSignIn`, `apps/api/src/auth/directory.ts`) **[verified]**. Left as they are, a KAM's browser view would hide the assistant's read of the same quote minutes later. Key both on the client too (`userId:clientApp:quoteId`, with the database re-checks filtered on `client_app`). **Built in MCP-02 [verified]**: the sign-in debounce has a second, in-memory layer (`lastSignInCheck` in `createIdentityService`, keyed on the user alone before MCP-02), which is keyed on the client too.
- **`field_provenance`** (new table, mirror-safe): draft or quote id, field path, source kind (`email`, `drawing`, `bid_file`, `salesforce`, `user`, …), a short source note, the client app, who accepted it and when. The intake wizard shows a small "AI-filled: from RFQ email, 11/3" marker; editing the field clears it. **Built in MCP-04 (migration 0072) as `intake_field_source` [verified]** (`01-architecture.md` §3.5, §5). Corrections from the build:
  - Keyed as FB-38's field flags, by the wizard's answer key (`field_key`) and item key, not a field path; an answer can be a group of fields (`resin` = resin + customer-specified) **[verified]**.
  - There is no `user` kind and no "who accepted it": only an assistant writes a source (422 from the web app), and a person's acceptance is the review and submit, already audited. The kinds are a provisional value list (`intake_source_kind`: email, drawing, bid_file, salesforce, other) **[verified]**.
  - "Editing the field clears it" holds when the stored value changes, compared as stored, so the wizard's autosave of an unchanged value keeps the mark **[verified]** (API integration test and Playwright).
  - Discarding a draft hard-deletes the draft row, so the rows are cleared first and kept with `draft_id` null, readable by Admin only **[verified]**.
  - The marker shows in the wizard only; on the quote page after submit is a question for Ben.
- **Done when:** both migrations pass `pnpm release:upgrade-check` and the Fabric guard tests; the marker shows in the wizard (one Playwright path); a test shows a web view and an agent's `get_quote` of the same quote within 10 minutes write **two** view rows, and a web and an agent sign-in in one window write two sign-in rows.

### P0-5 · How the assistant should work

- A short **`get_instructions`** tool (and the same text as an MCP prompt), served by QuoteFlow so it updates with a deploy. It says how to work, not what the fields are:
  - which sources to read first (the customer thread, attachments, Salesforce);
  - never guess engineering judgments (cavitation, cycle time, capacity) or prices;
  - call `check_intake_draft` and ask the user only about what it lists;
  - always tell the user the draft is ready to review in QuoteFlow, with the link; never say it was submitted.
- The same text packaged as a **Claude skill** (and later a Cowork plugin) as a fallback. "Skills over MCP" is not relied on **[unverified: client support as of 2026-12]**.
- **Built in MCP-05:** `packages/mcp/skill/quoteflow-intake/SKILL.md`, generated from `instructions.md` (`pnpm --filter @ccq/mcp skill:build`) with a test that keeps them equal. Its front matter is `name` and `description` only. Anthropic's Agent Skills overview and the Claude Code skills page (checked 2026-12-08; neither shows a version or date) require those two and give limits (name at most 64 characters of lower-case letters, digits and hyphens, no "anthropic" or "claude"; description at most 1,024 characters, no XML tags), and claude.ai uploads accept only `name`, `description`, `license`, `compatibility`, `metadata` and `allowed-tools` **[verified from the docs]**. An actual upload to Claude Desktop was not tried **[unverified]**.

### P0-6 · Demo

- A script for a 10-minute demo on synthetic data: a synthetic RFQ email and drawing in, a pre-filled draft out, the gap questions, then the KAM reviews and submits in the app.
- **Built in MCP-05 (`packages/mcp/demo/`):** a made-up RFQ email and a one-page sample drawing that match a seeded opportunity, a scripted rehearsal (`pnpm --filter @ccq/mcp demo:rehearse`) that runs the whole flow through the stdio server against a local API **[verified]**, the demo script and an empty timing sheet. The build found two things: **cycle time is not an intake field**, so the draft's check never asks for it (the instructions still tell the assistant never to invent it), and the **review warns when the opportunity already has an open quote**, which the KAM confirms (the assistant cannot). Claude Desktop cannot read a file from the files folder, only attach it, so the demo has the PDF dragged into the chat too.
- **Done when:** run end to end once in Claude Desktop, and timed against filling the same draft by hand. **Ben's live run and the timing sheet are still to do [unverified].**

## Phase 1: what to build (steps written 2026-12-09, not built)

Everything up to, but **not** including, the live Entra sign-in. Ben walks through that sign-in by hand with Claude (MCP-08's kit). No build step changes anything in Entra or Azure. The steps are in `03-build-steps.md` → "AI assistants over MCP: Phase 1 (MCP-06 to MCP-08)", with prompts in [`prompts/mcp/`](prompts/mcp/).

| Step | What | Why first or after |
|---|---|---|
| **MCP-06** (built 2026-12-09, PR #174) | Server-side hardening found in the Phase 0 reviews: the API itself refuses the three person-only intake confirmations from an assistant; `GET /me` tells an assistant what it can really do (and says it is one); an assistant reads what its user reads (MCP-01's stripping removed, D-MCP 2026-12-09) | Before anything is hosted: Phase 0 relies on the local tool for the first, and the other two leak or overstate through any client |
| **MCP-07** (built 2026-12-10, draft PR #177) | The hosted `/mcp` route on the existing API (no new Azure resource): Streamable HTTP, the same tools through an in-process `QuoteFlowClient` that passes the caller's own token to the API's routes, the OAuth protected-resource metadata Claude's custom connector needs, per-user rate limits, and an audit row per tool call; the MCP SDK becomes a runtime dependency of the deployed API | After MCP-06 |
| **MCP-08** | The Entra sign-in proof kit, built but not run: a local script that signs in as Ben through `QuoteFlow-MCP-Local` (auth code + PKCE, loopback) and checks the API treats it as an assistant; the walk-through and undo checklists in `12`; the follow-on checklist for `QuoteFlow-MCP-Claude` and the connector | Beside MCP-07 (no shared files) |

### Claude's custom connector (Claude's docs as read on 2026-12-09)

Source: `https://claude.com/docs/connectors/building` and its `authentication.md`, and Claude support article 11175166. What the hosted route must meet:
- An unauthenticated `/mcp` request gets **401** with `WWW-Authenticate: Bearer resource_metadata="<url>"`. Claude ignores the header on a 200.
- **OAuth Protected Resource Metadata** (RFC 9728) at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`:
  - `resource` exactly equals the MCP URL as entered in Claude (on test, `https://quoteflow-test.azurewebsites.net/mcp`);
  - `authorization_servers` has a **single** entry, the Entra tenant's v2.0 issuer (`https://login.microsoftonline.com/<tenant>/v2.0`), whose OIDC discovery Claude accepts;
  - `scopes_supported` holds the existing `access_as_user` scope (Claude adds `offline_access` itself; corrected on 2026-12-10, below: only when the 401 challenge carries no `scope`).
- Claude signs in with **PKCE S256**, the redirect URI `https://claude.ai/api/mcp/auth_callback`, and a **static client** ("Your own OAuth client": client id and secret), because Entra has no dynamic client registration. That client is `QuoteFlow-MCP-Claude` (`12` §2).
- Calls come from Anthropic's cloud, egress range `160.79.104.0/21`, on HTTPS port 443. Nothing in `infra/` restricts callers of the test App Service by address **[verified: no `ipSecurityRestrictions`]**; a restriction set by hand in the portal would not show there **[unverified]**.
- Entra needs the MCP server URL registered as an **Application ID URI**, or the token request fails with **AADSTS9010010**.
- Connector setup: Claude › Settings › Connectors › Add custom connector, the URL above, "Your own OAuth client". On Team or Enterprise plans, the organization's Owner adds it under **Organization settings › Connectors**.

**Re-read on 2026-12-10 (MCP-07)**, the same pages plus `troubleshooting` and `lazy-authentication` (no version or date shown). What changed or was added **[verified against the docs, not against Claude]**:
- The menus: an individual adds the connector under **Customize › Connectors › + Add › Add custom connector**; a Team or Enterprise Owner under **Organization settings › Connectors › Add › Custom › Web**, sign-in method **OAuth**, **Your own OAuth client** (the secret is optional for a custom connector); members then **Customize › Connectors › Connect**. The README's hosted section has the exact steps.
- Claude uses the 401's `resource_metadata` URL; without one it tries `/.well-known/oauth-protected-resource/<path>`, then the root form. It uses only the **first** `authorization_servers` entry.
- Claude reads a **`scope`** in the 401 challenge and requests that; without one it requests `scopes_supported`, plus `offline_access` when the authorization server's metadata lists it (Entra's does). So the route sends **no `scope=`** (the MCP authorization spec suggests one): with one, Claude would ask for `access_as_user` alone and, it seems, get no refresh token, so users would sign in again about every hour. **[unverified]** that Claude then holds a refresh token and does not ask the user to sign in hourly; Ben's walk-through checks it (sign in, wait past an hour, call a tool).
- Claude tries `/.well-known/oauth-authorization-server` (RFC 8414) first, then `/.well-known/openid-configuration`; one answering is enough, and the docs say Entra typically serves only the second.
- Claude sends **`code_challenge_method=S256`** on every authorization request, and the **RFC 8707 `resource`** parameter on the authorization **and** token requests, set to the canonical MCP URL (lower-case scheme and host, no trailing slash, no default port).
- For Entra, the troubleshooting page says to register that full MCP URL (with its path, no trailing slash) under **Expose an API › Application ID URI**, because the default `api://<client id>` alone fails with **AADSTS9010010** or `invalid_target`; and that an unverified domain needs `requestedAccessTokenVersion: 2` first. `QuoteFlow-API` already has 2 (`06-azure-entra-setup.md` A2), which is what `entra.ts` checks.
- The docs show a stateless server with JSON responses (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) in their example, but do not state that Claude supports either. **[unverified]** until the walk-through: MCP-07 uses exactly that mode.

**Open points (written 2026-12-09; MCP-07's findings 2026-12-10).** Nothing was changed in Entra to find these out; Ben's walk-through settles what is still **[unverified]**.
1. **The identifier URI.** Claude sends the MCP URL as RFC 8707 `resource` (docs, above), so Entra needs that URL as an Application ID URI of the API it issues the token for **[verified against Claude's docs; Entra's answer unverified]**. The options, in the order to try them:
   - **A: an extra identifier URI on `QuoteFlow-API`.** Add `https://quoteflow-test.azurewebsites.net/mcp` under **Expose an API › Application ID URI**, keeping `api://<client id>`. Needs: Ben (owner) or IT, one field. `QuoteFlow-API` is shared by test and prod: this adds a second **name** for the same API; existing tokens and their `aud` do not change (a v2 token's `aud` is the client id, open point 2), the web app keeps asking for `api://…/access_as_user`, and prod gains nothing it uses. Undo: remove that URI (Claude's sign-in then fails; nothing else notices). **[unverified]** whether Entra refuses it because `azurewebsites.net` is not a verified domain of the tenant; Claude's troubleshooting page implies unverified domains are accepted when `requestedAccessTokenVersion` is 2, which `QuoteFlow-API` already has. **Try first.**
   - **B: a custom domain on the test App Service** under a domain the tenant has verified (for example a `pretiumpkg.com` subdomain: IT's DNS record, an App Service managed certificate, a hostname binding), then `MCP_RESOURCE_URL` set to `https://<that host>/mcp` and A done with that URL. Needs IT DNS work and an Azure change (not in `infra/` today). Undo: remove the binding and the URI, unset the setting. Only if A is refused; an option for Ben and IT, not assumed.
   - **C: a separate Entra app as the MCP resource** (its own identifier URI and `access_as_user` scope). Last choice: its tokens carry a different `aud` and scope, so `entra.ts` would have to accept a second audience and scope, and the API's app roles (`CCQ.*`) live on `QuoteFlow-API`, so the roles would have to be defined and assigned twice.
   The code supports A and B with no change: `MCP_RESOURCE_URL` sets the metadata's `resource`, `MCP_OAUTH_SCOPES` the scope's prefix.
2. **The token's `aud`.** A v2 access token's `aud` is the API's client id, whichever of its identifier URIs the scope was requested by, and `entra.ts` already accepts the client id **[unverified for this flow]**. MCP-07 pins today's audiences: a token whose `aud` is the MCP URL is **refused** (401, `src/mcp/plugin.test.ts`), so accepting another audience later is a deliberate change. None was added.
3. **RFC 8707 `resource`.** **[verified against Claude's docs]** Claude sends it on both requests. **[unverified]** whether Entra then accepts the scope `api://<client id>/access_as_user` next to `resource=https://…/mcp` or answers AADSTS9010010 ("the resource does not match the scopes") and needs the same scope named by the MCP URL, `https://quoteflow-test.azurewebsites.net/mcp/access_as_user`. The walk-through checks it; if Entra wants the second, Ben sets `MCP_OAUTH_SCOPES` to it on test, with no code change (`scopes_supported` follows; the challenge carries no scope).
4. **Entra's discovery document.** Read on 2026-12-10 (a plain GET of the tenant's public `https://login.microsoftonline.com/<tenant>/v2.0/.well-known/openid-configuration`, no credentials) **[verified]**: `issuer` is `https://login.microsoftonline.com/<tenant>/v2.0` (the same string as the metadata's authorization server and the verifier's issuer); `authorization_endpoint`, `token_endpoint` (`…/oauth2/v2.0/authorize`, `…/token`) and `jwks_uri` are present; `response_types_supported` includes `code`; `token_endpoint_auth_methods_supported` includes `client_secret_post` and `client_secret_basic`; `scopes_supported` lists `offline_access`. **Missing:** `code_challenge_methods_supported`, `grant_types_supported` and `registration_endpoint`; and `/.well-known/oauth-authorization-server` answers 404. Claude's docs do not say what Claude does when `code_challenge_methods_supported` is missing, only that it always sends S256 and that "the flow fails at the token endpoint" if S256 is unsupported (Entra supports it). The MCP SDK's own client (1.32.2, `client/auth.js`) refuses only a list that **omits** S256, not a missing list. A missing `registration_endpoint` is expected: the connector uses its own OAuth client. **[unverified]** whether Claude accepts the missing field; the walk-through shows it.

## Later (not Phase 0)

- **A fuller read surface** (direction, Ben, 2026-12-09): the MCP server mirrors the app's read surface over time, so an assistant can read what its user reads anywhere in QuoteFlow, not only on the ten Phase 0 routes. Each new read route is opened on purpose (`agentAllowed`) with its own tests; actions stay closed (rule 9). A later step, not Phase 1.

- **Engineering and capacity evidence.** These are edited live on assigned quotes, not in a draft, so AI values must land as **suggestions** the engineer accepts in the app, not as direct writes. Needs a suggestion table and UI. The `capacity.edit` permission and the assignee rules are unchanged.
- **Cowork form widget** (MCP Apps): the pre-filled intake shown inside Copilot for review **[unverified: Cowork support and the widget format]**.
- **Forward-to-quote** by email: the mailbox side needs Graph mail read, a separate IT ask.

## Data and safety

- **Synthetic only in Phase 0.** Phase 0 never touches test or prod (P0-1 enforces it). Rule 8 applies. **Phase 1 runs on test** under D-MCP (b)'s verbal approval of 2026-12-09 (Claude only; written record to follow). Every Phase 1 build step still tests on synthetic data and locally minted tokens only; the only real sign-in is Ben's walk-through (MCP-08). Prod stays closed to assistants until a separate approval: it refuses an assistant's token only on a build with MCP-01, so until then it stays stopped (`12` §0). **Written before cloud use** (default, for Ben to confirm): Ben's local proof (`12` §5) may run on the verbal approval; the Claude connector (`12` §6), the first time real data goes to Anthropic's cloud, waits for the written record.
- **The assistant sees what its user sees** (D-MCP, Ben, 2026-12-09; IT and D&A aware). Through MCP an assistant reads exactly what the same user reads in the web app: prices, margin, capital, the ROI and offer files, the Salesforce amount, the estimated revenue, the score breakdown and the qualification warnings. Finance's assistant sees what Finance sees (rule 2's exception still applies). MCP-01's stripping for assistants (P0-3) is **superseded** and MCP-06 removed it **[verified]**; the redaction machinery stays for Finance. **Only actions are limited:** the agent route allow-list, the person-only confirmations (MCP-06), human submit and rule 9.
- **The assistant's vendor sees what the API returns to it**, which is now everything the user may read on the allow-listed routes. That is what D-MCP (b) approves for test (IT and D&A aware of the read decision); prod is a separate approval. The tools still never return pricing-history records (no route for them is allow-listed). **[unverified]** whether Microsoft 365 Copilot's tenant boundary and Pretium's Claude agreement are treated differently.
- **Prompt injection.** The assistant reads customer emails and then writes to QuoteFlow. Drafts only, the agent route allow-list, human submit and visible provenance together keep a bad email from doing more than putting a wrong value in a draft someone reviews.
- **Rate limits** on `/mcp` per user, and every tool call audited like any other request (rule 3).

## Open questions (in D-MCP)

1. ~~Which assistant first: Claude or Copilot / Cowork?~~ **Decided 2026-12-09 (Ben): Claude.**
2. ~~Data approval: may the chosen assistant see test data (production Salesforce data) in Phase 1?~~ **Test: approved verbally on 2026-12-09** by Oliver Kade (IT) and Brennan Paul (D&A); the written approval is to be recorded in `04` (D-MCP), as D-23 was. **Prod: still open**, a separate approval.
3. ~~Priority: stays P2, or a time-boxed Phase 0 now?~~ **Settled:** Phase 0 was built (MCP-01 to MCP-05).
4. Which section saves the most time: intake (33 KAM fields at intake is Copilot's count, **[unverified]**) or capacity evidence? Ask two KAMs and Jim's team before building past intake.
5. **Phase 1 (2026-12-09):** the four open points under "Claude's custom connector" above; ~~whether the Salesforce amount stays withheld from assistants~~ (decided 2026-12-09: an assistant sees all the data its user sees); whether the written D-MCP (b) record is required before `12` §6 only (the default) or before §5 too; whether the hosted server should take a file from the chat for `attach_to_draft` (MCP-07 leaves attaching to the app: the hosted server does not offer the tool, and the instructions ask the user to attach the files in QuoteFlow); whether 60 tool calls a minute per user (`MCP_RATE_LIMIT_MAX`) is right for a pilot; which identifier URI option (A, B or C, above) to try first (MCP-07 suggests A); and who in Pretium's Claude organization is its Owner, who adds the connector (Team or Enterprise plans).
