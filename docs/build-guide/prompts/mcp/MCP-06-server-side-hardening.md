# MCP-06 · Server-side hardening before hosting: the API refuses the person-only confirmations from an assistant, `GET /me` tells an assistant the truth, and the Salesforce amount never reaches one

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 1** (first; MCP-07 and MCP-08 wait for it to merge) · one draft PR · branch `claude/mcp-06-server-hardening`

**Ports:** Postgres `5486` · `E2E_PORT=3370` `E2E_DEV_API_PORT=3371` `E2E_WEB_PORT=4251`

**Migration:** none. If you find you need one, stop and say why in the PR: take the next free number after `origin/main`'s last journal entry, with a journal `when` of the largest `when` ever merged to `origin/main` plus 1 (CLAUDE.md rule 12), and run `pnpm build && pnpm release:upgrade-check`.

**Plan items:** "Phase 1: what to build", MCP-06 (`11-mcp-agents-plan.md`); the Phase 0 review findings recorded under MCP-01 and MCP-03 in `03-build-steps.md`.

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-phase1-ground-rules.md` in full.
2. **What this step is for.** Phase 0 left three gaps that only mattered while the one client was Ben's local server. Once an assistant can sign in through Entra, its token reaches the API directly, not only through `packages/mcp`, so each limit must hold **in the API**:
   - three intake confirmations only a person may give are refused today **only by the MCP tool**;
   - `GET /me` lists, for an assistant, permissions it cannot use and does not say the request is an assistant's;
   - the Salesforce opportunity's `amount` reaches an assistant, because the commercial-field registry does not catch it.
3. **Scope:** those three fixes, their tests (allowed **and** denied per role, assistant **and** web), and the small `packages/mcp` changes that follow from them. Not in scope: the hosted `/mcp` route (MCP-07), the sign-in kit (MCP-08), any screen, any change to the agent allow-list, any Entra or Azure change.
4. **You own:**
   - `apps/api/src/services/intake.ts` (create and patch: the confirmation check and the withheld-field check) and, if you prefer, a small helper module beside it;
   - `packages/contracts/src/intake.ts` (the person-only list and two new problem codes), `packages/contracts/src/auth.ts` (`MeResponse`);
   - `apps/api/src/routes/v1/me.ts`; `packages/domain/src/policy/can.ts` (a helper for an actor's reported permissions) and its tests;
   - **the withholding rule, in the domain:** `packages/domain/src/policy/` (`AGENT_WITHHELD_FIELDS`, `redact.ts`, `sensitivity.ts` if a helper belongs there), `packages/domain/src/scoring/score.ts` (`redactScore`) and `packages/domain/src/scoring/qualification.ts` (the `below_min_value` warning), with their unit tests;
   - the services that build what an assistant reads, **only** to call that domain rule where they do not already go through `redact` or `redactScore`: `apps/api/src/services/salesforce.ts` (search and detail), the `IntakeService` responses, `GET /quotes/:quoteNumber` (`gateService.detail`, `services/quotes.ts`). No withholding logic in route handlers;
   - in `packages/mcp`: `src/intake-schema.ts` (import the person-only list from contracts; the revenue fields left out), `src/opportunity.ts` (no revenue pre-fill), `src/instructions.md` and the regenerated `skill/quoteflow-intake/SKILL.md` (`pnpm --filter @ccq/mcp skill:build`), `src/fake-client.ts` and the package's tests, `README.md`;
   - the web app's `MeResponse` fixtures, only if the new field makes them fail (`apps/web/src/lib/api.test.ts` and any other fixture you find);
   - tests; `01-architecture.md` §3.5.

## What the code does today (read 2026-12-09 at `53a83b2b`: re-read everything)

**Since PR #171 (merged 2026-12-09)** `01-architecture.md` §3.5's Entra bullet, `docs/audit/08-threat-model.md` row 1 and `docs/audit/01-prod-readiness.md`'s JWT row say the client check is on prod only from a build containing MCP-01. Build your §3.5 changes on that wording; do not restate prod as protected.

**The person-only confirmations.**
- `separateQuoteConfirmed` (request level: "start a separate quote beside an open one", FB-19), `estAnnualVolumeConfirmed` (per item: "this round volume is real") and `noChannelConflictConfirmed` (per item: "no channel conflict", FB-34) are fields of the draft data in `packages/contracts/src/intake.ts` (~153, ~185, ~250).
- `packages/mcp/src/intake-schema.ts` (~49-57) keeps them in `HUMAN_ONLY_FIELDS`, and the tools refuse them. The API accepts them from any caller on `POST /quotes/drafts` and `PATCH /quotes/drafts/:id` (`IntakeService.create` ~362, `patch` ~552). `01-architecture.md` §3.5 says so: "the API itself does not refuse these from an assistant".
- A precedent for an assistant-only rule in the same service: MCP-04's `sources` is refused from the web app with 422 `sources_assistant_only` (`INTAKE_PROBLEM_CODES`, `packages/contracts/src/intake.ts` ~636). Follow the same shape, the other way round.
- `PATCH` replaces the given top-level fields, so a patch that sends `items` replaces every item, confirmations included.

**`GET /me`** (`apps/api/src/routes/v1/me.ts`, allow-listed for assistants since MCP-01).
- `permissions` is `permissionsForRoles(actor.roles)` (`packages/domain/src/policy/can.ts` ~201): every permission the roles hold. For an assistant that includes the three it is never granted (`AGENT_WITHHELD_PERMISSIONS`, `can.ts` ~110: `quote.read.commercialFields`, `roi.read`, `offer.read`) and every permission whose routes are closed to it (gate decisions, outcomes, overrides, config…).
- `MeResponse` (`packages/contracts/src/auth.ts` ~57) has no field saying the request is an assistant's. MCP-03's guard and MCP-08's sign-in check both read `/me`.
- The route list with each route's permission and `agentAllowed` flag is `app.apiRoutes` (`apps/api/src/plugins/auth.ts`).

**The Salesforce amount.**
- `amount` is on `SfOpportunityDetail` and `SfOpportunitySummary` (`packages/contracts/src/salesforce.ts` ~49, ~108), returned by `GET /salesforce/opportunities` and `GET /salesforce/opportunities/:id` (both allow-listed; `services/salesforce.ts` ~90, ~116).
- The commercial-field registry (`packages/domain/src/policy/sensitivity.ts`) matches `price…`, `margin…` and listed keys; `amount` and `est_annual_revenue` are neither, so MCP-01's stripping leaves them **[verified]**.
- MCP-03's `get_opportunity` pre-fills `estAnnualRevenue` from the amount and returns `estAnnualRevenueSf` (`packages/mcp/src/opportunity.ts` ~15-26). The wizard does the same pre-fill for a person, so a draft's `estAnnualRevenue` is often the amount, and `estAnnualRevenueSf` always is. Drafts are not redacted (MCP-01: the assistant reads back what it wrote). `QuoteDetail.estAnnualRevenue` (`packages/contracts/src/quotes.ts` ~171) is on `GET /quotes/:quoteNumber`.
- `dataQuality` flags (`amount_missing`, `amount_suspect`) say whether an amount is usable, not what it is.
- **The revenue also travels inside other fields** of `GET /quotes/:quoteNumber` **[verified]**:
  - `priority.breakdown`: the seeded scoring attribute `revenue` reads `quote.est_annual_revenue` (`packages/domain/src/scoring/seeds.ts` ~17-27). `redactScore` (`scoring/score.ts` ~153) hides only attributes where `isCommercialKey` is true, so for an assistant `raw` holds the figure and `explanation` reads "<revenue> → N points";
  - the qualification warning `below_min_value` (`scoring/qualification.ts` ~67-75) carries the figure as `actual` and inside its `message`; it reaches `QuoteDetail.warnings` (`packages/contracts/src/quotes.ts` ~181) through `services/quotes.ts` ~150, and the pipeline (not open to assistants) through `services/pipeline.ts` ~182.

## What to build

### 1. The API refuses the person-only confirmations from an assistant
- Move the list to `packages/contracts` (for example `INTAKE_PERSON_ONLY_FIELDS`, with the level of each: request or item) and have `packages/mcp` import it, so there is one list.
- In `IntakeService.create` and `patch`: when `isAgent(actor)` and the body sets any of them to **`true`** (at the request level, or on any item), answer **422** problem+json, code `person_only_confirmation`, detail "Only a person can confirm this in QuoteFlow", naming the field (and item key) in the problem's extras. `false`, `null` or absent is accepted, so an assistant that echoes back what it read is not refused for an unticked box.
- **A person's earlier confirmation and an assistant's patch.** Read how `patch` treats `items` today and decide, with a test, what happens to a stored `estAnnualVolumeConfirmed: true` when an assistant's patch replaces the items. The safe direction is that it is never **set** by an assistant and may be **lost** (the person confirms again); it must never survive a change to the volume it confirmed. Record what you chose.
- The web app is unchanged: a person's request may set all three, as today.

### 2. `GET /me` does not overstate an assistant
- `MeResponse` gains `client: { channel: 'web' | 'agent'; clientApp: string }`, from `req.actor`. Required if the web app's fixtures are few to update; optional only if they are many (say which and why).
- For an assistant's request, `permissions` lists only what it can use: the permissions its roles hold, **minus** `AGENT_WITHHELD_PERMISSIONS`, **and** only those that at least one allow-listed route needs (from `app.apiRoutes` where `agentAllowed`), plus nothing else. Put the rule in the domain (`permissionsForActor(actor, agentRoutePermissions)` or similar) so it is unit-tested, and keep `permissionsForRoles` for the web app. A web request's `/me` is byte-for-byte as today apart from `client`.
- `roles` stays the user's roles (they are the user's, and the KAM persona checks in MCP-03 read them). Say so in the field's comment.

### 3. The Salesforce amount never reaches an assistant (provisional, for Ben)
**Default, provisional:** an assistant gets no Salesforce amount and no figure derived from it. Like `AGENT_WITHHELD_PERMISSIONS`, this is a limit on the assistant channel written in code (a named constant in the domain, `AGENT_WITHHELD_FIELDS`: the Salesforce `amount`, `est_annual_revenue` and `est_annual_revenue_sf`, matched in snake_case like the commercial registry), not a business value list, so it is not a config row; mark it **provisional** in the constant's comment, in `01-architecture.md` §3.5 and in the PR's questions. It is also an open question for D-MCP (b)'s owners, IT and D&A (`04`).
- **One rule, in the domain, so every path is covered.** Do not strip fields route by route:
  - `redact` (`packages/domain/src/policy/redact.ts`) treats `AGENT_WITHHELD_FIELDS` as hidden when the actor is an assistant, as it hides the commercial fields from Finance; the key is dropped, or `null` where the contract requires it (say which, per contract);
  - `redactScore` hides an attribute whose input is a withheld field when the actor is an assistant (`raw: null`, an explanation without the figure), as it does for a commercial attribute;
  - the qualification warning `below_min_value` drops the figure for an assistant (no `actual`, a `message` without the amount), through a domain function the services call with the actor;
  - the services whose responses do not already go through `redact` (the Salesforce search and detail, the draft responses) call the same rule with the actor. The web app's responses go through the same functions and come out unchanged.
- **Reads, as a result.** For an assistant's request:
  - `GET /salesforce/opportunities` and `GET /salesforce/opportunities/:id`: `amount` is `null` (the contract stays as it is). `dataQuality` is unchanged;
  - `GET /quotes/drafts/:id`, and the draft `POST` and `PATCH` responses: no `estAnnualRevenue` and no `estAnnualRevenueSf`; the draft's evaluation messages carry no figure;
  - `GET /quotes/:quoteNumber`: `estAnnualRevenue` is `null`, the `revenue` score attribute has no `raw` and no figure in its explanation, and no warning carries the figure;
  - any other path on the ten allow-listed routes the value-search test (below) finds. List each one in the PR.
- **Writes.** Rule 2 forbids a rule that lets a caller write a field it then cannot read back. So an assistant's create or patch that sets `estAnnualRevenue` or `estAnnualRevenueSf` gets **422**, code `assistant_withheld_field`, detail "A person enters this in QuoteFlow". A value already in the draft (a person's) is kept unchanged by an assistant's patch that does not name it.
- **The tools.** `get_opportunity` no longer pre-fills `estAnnualRevenue` or returns `estAnnualRevenueSf`; `get_intake_schema` lists both under `leftOut` with the reason; `instructions.md` says the estimated revenue is the KAM's to enter in QuoteFlow (one sentence), and `SKILL.md` is regenerated. MCP-04's source vocabulary keeps `est_annual_revenue`: an assistant simply cannot set it.
- The web app is unchanged everywhere: a person sees the amount and the revenue as today.

## Tests
Build every assistant request **through the real sign-in code**, as MCP-01's route walk does: a dev request with `x-dev-client: mcp-local`, and an Entra test token whose `azp` is a listed MCP id. Do both paths for each group below.
- **Confirmations (integration):**
  - for **every role**: an assistant's create and patch with each of the three set to `true` is refused, 422 `person_only_confirmation` for a role that holds `quote.create`, and the route's own 403 for a role that does not (unchanged);
  - the same requests from the web app succeed for every role that holds `quote.create`;
  - an assistant may send `false` or leave them out;
  - your decision on a person's stored confirmation when an assistant replaces items, both ways round.
- **`/me` (domain unit and integration):**
  - for every role, an assistant's `permissions` contains none of `AGENT_WITHHELD_PERMISSIONS` and no permission that only a closed route needs (assert against `app.apiRoutes`), and `client` is `{ agent, <client> }`;
  - for every role, the web `/me` equals `permissionsForRoles` and `client` is `{ web, web }`.
- **Amount (domain unit):** `redact`, `redactScore` and the qualification warning, for an assistant and a web actor of every role: the withheld fields and the figure in `raw`, `explanation`, `actual` and `message` are gone for the assistant and unchanged for the web actor.
- **Amount (integration):**
  - **a value walk of all ten allow-listed routes as an assistant** (both sign-in paths): seed an opportunity, a draft a person pre-filled from it, and a quote, each with a distinctive amount and revenue (for example `987654.32`, written in every form the app may print: raw, with separators, as currency); call every allow-listed route that can return them; search each response body's **text** for those values, not only key names. None may appear. The same walk as the web app finds them where it does today (so the test proves it searches the right places);
  - an assistant's search and detail return `amount: null` on a seeded opportunity that has one; the web app's return it;
  - an assistant's read of a draft a person pre-filled from Salesforce has no `estAnnualRevenue` or `estAnnualRevenueSf`; the same read from the web app has both;
  - an assistant's `GET /quotes/:quoteNumber` has `estAnnualRevenue: null`, no commercial key, no figure in the `revenue` score attribute and no figure in a warning; the web app's is unchanged;
  - an assistant's write of either field is 422 `assistant_withheld_field`; the person's stored value survives an assistant's patch of other fields.
- **`packages/mcp`:** the unit tests for the moved list, `get_opportunity` without the revenue, `get_intake_schema`'s `leftOut`; `skill.test.ts` passes after `skill:build`; the MCP integration test and `demo:rehearse` still pass (the demo fills no revenue; check).
- The permission matrix, MCP-01's route walk and the existing integration suites pass unchanged, apart from fixtures that gain `client`.

## Questions for Ben (draft in the PR)
- Is withholding the Salesforce amount, and the estimated revenue it pre-fills (with the score explanation and the qualification warning that show it), from assistants right? Or may an assistant see and enter the revenue (it is not price, margin or capital)? The default is provisional, and the question is also IT's and D&A's (D-MCP (b), `04`).
- Should `amount_missing` and `amount_suspect` also be hidden from assistants? (Default: no; they say whether an amount is usable, not what it is.)

## Done when
- [ ] the API refuses each person-only confirmation from an assistant (create and patch, request and item level) with 422 `person_only_confirmation`, for both sign-in paths and every role; the web app is unchanged; one list in contracts, used by `packages/mcp`
- [ ] an assistant's `GET /me` says it is an assistant (`client`) and lists only permissions it can use; the web app's `/me` is unchanged apart from `client`
- [ ] the Salesforce amount and the revenue derived from it (score breakdown and qualification warning included) reach no assistant on any allow-listed route, enforced by one domain rule in `redact`, `redactScore` and the warning, and proven by a value walk of all ten routes; an assistant cannot write them; marked provisional; the web app is unchanged
- [ ] `get_opportunity`, `get_intake_schema`, `instructions.md` and `SKILL.md` match; `pnpm verify` passes; the agent allow-list is unchanged
- [ ] `01-architecture.md` §3.5 updated (the "API does not refuse" line corrected; `/me`; the amount); close-out done (ground rules)
