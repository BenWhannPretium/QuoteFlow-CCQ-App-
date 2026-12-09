# MCP-06 · Server-side hardening before hosting: the API refuses the person-only confirmations from an assistant, `GET /me` tells an assistant the truth, and an assistant reads what its user reads

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 1** (first; MCP-07 and MCP-08 wait for it to merge) · one draft PR · branch `claude/mcp-06-server-hardening`

**Ports:** Postgres `5486` · `E2E_PORT=3370` `E2E_DEV_API_PORT=3371` `E2E_WEB_PORT=4251`

**Migration:** none. If you find you need one, stop and say why in the PR: take the next free number after `origin/main`'s last journal entry, with a journal `when` of the largest `when` ever merged to `origin/main` plus 1 (CLAUDE.md rule 12), and run `pnpm build && pnpm release:upgrade-check`.

**Plan items:** "Phase 1: what to build", MCP-06 (`11-mcp-agents-plan.md`); the Phase 0 review findings recorded under MCP-01 and MCP-03 in `03-build-steps.md`; D-MCP's read decision of 2026-12-09 (`04`).

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-phase1-ground-rules.md` in full.
2. **The decision this step builds (Ben, 2026-12-09, D-MCP in `04`; IT and D&A are aware).** Through MCP, an assistant **sees all the data its signed-in user sees** in the web app, with nothing withheld: prices, margin, capital, the ROI and offer files, the Salesforce amount, the estimated revenue, the score breakdown and the qualification warnings. **Only actions are limited:** it still cannot submit or discard a draft, decide a gate, do lead review, record an outcome, override, change config, or give the person-only intake confirmations. This is decided, not provisional, and has **no setting**. MCP-01's read stripping for assistants (plan P0-3) is **superseded**.
3. **What this step is for.** Once an assistant can sign in through Entra, its token reaches the API directly, not only through `packages/mcp`, so each limit must hold **in the API**, and the API must stop hiding what the decision says an assistant sees:
   - three intake confirmations only a person may give are refused today **only by the MCP tool**;
   - `GET /me` does not say the request is an assistant's and lists permissions it cannot use;
   - MCP-01 strips commercial figures from an assistant's reads, which the decision reverses.
4. **Scope:** those three changes, their tests (allowed **and** denied per role, assistant **and** web), and the small `packages/mcp` changes that follow. Not in scope: the hosted `/mcp` route (MCP-07), the sign-in kit (MCP-08), any screen, **any change to the agent allow-list** (opening more read routes and tools is a later step, `11`), any Entra or Azure change.
5. **You own:**
   - `apps/api/src/services/intake.ts` (create and patch: the confirmation check) and, if you prefer, a small helper module beside it;
   - `packages/contracts/src/intake.ts` (the person-only list and its problem code), `packages/contracts/src/auth.ts` (`MeResponse`);
   - `apps/api/src/routes/v1/me.ts`;
   - in `packages/domain/src/policy/`: `can.ts` (`AGENT_WITHHELD_PERMISSIONS`, `canSeeCommercialFields`, a helper for an actor's reported permissions), `attachment-access.ts` (its assistant exclusion), and their tests (`agent.test.ts` and the others that assert stripping for an assistant);
   - the API tests that assert stripping for an assistant (`apps/api/test/mcp01-agent.int.test.ts` "figures on seeded quotes", and any other you find);
   - in `packages/mcp`: `src/intake-schema.ts` (import the person-only list from contracts), `src/server.ts` and `src/client.ts` (tool descriptions and comments that say figures are not shown), `src/instructions.md` and the regenerated `skill/quoteflow-intake/SKILL.md` (`pnpm --filter @ccq/mcp skill:build`), `src/fake-client.ts` and the package's tests (`test/mcp.int.test.ts`), `README.md`;
   - the web app's `MeResponse` fixtures, only if the new field makes them fail (`apps/web/src/lib/api.test.ts` and any other fixture you find);
   - tests; `01-architecture.md` §3.5.

## What the code does today (read 2026-12-09 at `1cdb8a3c`: re-read everything)

**Since PR #171 (merged 2026-12-09)** `01-architecture.md` §3.5's Entra bullet, `docs/audit/08-threat-model.md` row 1 and `docs/audit/01-prod-readiness.md`'s JWT row say the client check is on prod only from a build containing MCP-01. Build your §3.5 changes on that wording; do not restate prod as protected.

**The person-only confirmations.**
- `separateQuoteConfirmed` (request level: "start a separate quote beside an open one", FB-19), `estAnnualVolumeConfirmed` (per item: "this round volume is real") and `noChannelConflictConfirmed` (per item: "no channel conflict", FB-34) are fields of the draft data in `packages/contracts/src/intake.ts` (~153, ~185, ~250).
- `packages/mcp/src/intake-schema.ts` (~49-57) keeps them in `HUMAN_ONLY_FIELDS`, and the tools refuse them. The API accepts them from any caller on `POST /quotes/drafts` and `PATCH /quotes/drafts/:id` (`IntakeService.create` ~362, `patch` ~552). `01-architecture.md` §3.5 says so: "the API itself does not refuse these from an assistant".
- A precedent for an assistant-only rule in the same service: MCP-04's `sources` is refused from the web app with 422 `sources_assistant_only` (`INTAKE_PROBLEM_CODES`, `packages/contracts/src/intake.ts` ~636). Follow the same shape, the other way round.
- `PATCH` replaces the given top-level fields, so a patch that sends `items` replaces every item, confirmations included.

**MCP-01's read stripping (to remove).**
- `AGENT_WITHHELD_PERMISSIONS` (`packages/domain/src/policy/can.ts` ~110) is `quote.read.commercialFields`, `roi.read`, `offer.read`: all three are **read** permissions; no action permission is on it **[verified]**. `hasPermission` and `can` refuse them to an assistant (`withheldFromAgent`, ~116).
- `canSeeCommercialFields` (`can.ts` ~182) is `!isAgent(actor) && hasPermission(actor, 'quote.read.commercialFields')`.
- `canReadAttachmentKind` (`attachment-access.ts` ~47) excludes an assistant from the costing-workbook exception (`!isAgent(actor)`, FB-42: Finance's costing workbook while `finance_reads_costing_workbook` is on).
- So `redact`, `redactScore` and the file and summary lists hide figures from an assistant as they do from Finance. The redaction machinery itself (`sensitivity.ts`, `redact.ts`) stays: rule 2 keeps it for Finance.
- `packages/mcp`: `get_quote`'s description says "Prices, margins and capital figures are not shown to assistants" (`src/server.ts` ~315); `client.ts` ~43 says "the API strips figures for an assistant"; the README's tool table says "without the figures". MCP-03's `get_quote` drops `availableActions`, `blockedDecisions` and `overridableFields` (not figures); check it trims no figure.
- The Salesforce `amount`, the draft's `estAnnualRevenue` / `estAnnualRevenueSf`, the quote's `estAnnualRevenue`, the `revenue` score attribute and the `below_min_value` warning already reach an assistant unchanged (the registry does not match them) **[verified]**. Under the decision that is correct; leave them as they are.

**`GET /me`** (`apps/api/src/routes/v1/me.ts`, allow-listed for assistants since MCP-01).
- `permissions` is `permissionsForRoles(actor.roles)` (`can.ts` ~201): every permission the roles hold, including every permission whose routes are closed to an assistant (gate decisions, outcomes, overrides, config…).
- `MeResponse` (`packages/contracts/src/auth.ts` ~57) has no field saying the request is an assistant's. MCP-03's guard and MCP-08's sign-in check both read `/me`.
- The route list with each route's permission and `agentAllowed` flag is `app.apiRoutes` (`apps/api/src/plugins/auth.ts`).

## What to build

### 1. The API refuses the person-only confirmations from an assistant
- Move the list to `packages/contracts` (for example `INTAKE_PERSON_ONLY_FIELDS`, with the level of each: request or item) and have `packages/mcp` import it, so there is one list.
- In `IntakeService.create` and `patch`: when `isAgent(actor)` and the body sets any of them to **`true`** (at the request level, or on any item), answer **422** problem+json, code `person_only_confirmation`, detail "Only a person can confirm this in QuoteFlow", naming the field (and item key) in the problem's extras. `false`, `null` or absent is accepted, so an assistant that echoes back what it read is not refused for an unticked box.
- **A person's earlier confirmation and an assistant's patch.** Read how `patch` treats `items` today and decide, with a test, what happens to a stored `estAnnualVolumeConfirmed: true` when an assistant's patch replaces the items. The safe direction is that it is never **set** by an assistant and may be **lost** (the person confirms again); it must never survive a change to the volume it confirmed. Record what you chose.
- The web app is unchanged: a person's request may set all three, as today.

### 2. An assistant reads what its user reads (MCP-01's stripping superseded)
- Remove `quote.read.commercialFields`, `roi.read` and `offer.read` from `AGENT_WITHHELD_PERMISSIONS`. The list then holds no permission: delete it and `withheldFromAgent`, or keep the empty list with a comment, whichever leaves less dead code; say which. **Actions stay limited by the agent route allow-list** (`agentAllowed`, default deny) and by section 1, not by this list; if you find an action permission that an assistant could exercise through an allow-listed route, stop and ask in the PR.
- `canSeeCommercialFields(actor)` becomes `hasPermission(actor, 'quote.read.commercialFields')`: false for Finance (rule 2), true for an assistant whose user's role holds it.
- `canReadAttachmentKind`: drop the assistant exclusion, so an assistant reads the same file kinds as its user (Finance's costing-workbook exception included, while the setting is on).
- Keep the redaction machinery (`sensitivity.ts`, `redact.ts`, `redactScore`) exactly as it is for Finance.
- Mark the change in code comments and in `01-architecture.md` §3.5 as "MCP-01's stripping for assistants, superseded 2026-12-09 (D-MCP)", not erased: say what it did and why it went.
- `packages/mcp`: `get_quote` returns what the API returns (it trims no figure; if it does, remove that); its description, `client.ts`'s comment and the README's tool table no longer say figures are hidden. In `instructions.md`, replace any sentence that says the assistant cannot see figures with one that says it sees what the user sees; keep **"Never guess prices or engineering judgments"**: seeing a figure is not deciding it, and pricing stays in Excel and the pricing app (rule 5). Regenerate `SKILL.md`.

### 3. `GET /me` does not overstate an assistant
- `MeResponse` gains `client: { channel: 'web' | 'agent'; clientApp: string }`, from `req.actor`. Required if the web app's fixtures are few to update; optional only if they are many (say which and why).
- For an assistant's request, `permissions` lists only what it can use: the permissions its roles hold that (a) at least one allow-listed route requires (from `app.apiRoutes` where `agentAllowed`), or (b) are **read** permissions the services behind those routes consult, at least `quote.read.commercialFields`, `roi.read` and `offer.read` (find the rest by reading the services, and list them in the PR). An action permission whose routes are all closed to assistants is **not** listed. Put the rule in the domain (`permissionsForActor(actor, agentRoutePermissions)` or similar) so it is unit-tested, and keep `permissionsForRoles` for the web app. A web request's `/me` is byte-for-byte as today apart from `client`.
- `roles` stays the user's roles (they are the user's, and the KAM persona checks in MCP-03 read them). Say so in the field's comment.

## Tests
Build every assistant request **through the real sign-in code**, as MCP-01's route walk does: a dev request with `x-dev-client: mcp-local`, and an Entra test token whose `azp` is a listed MCP id. Do both paths for each group below.
- **Confirmations (integration):**
  - for **every role**: an assistant's create and patch with each of the three set to `true` is refused, 422 `person_only_confirmation` for a role that holds `quote.create`, and the route's own 403 for a role that does not (unchanged);
  - the same requests from the web app succeed for every role that holds `quote.create`;
  - an assistant may send `false` or leave them out;
  - your decision on a person's stored confirmation when an assistant replaces items, both ways round.
- **Same reads as the user (integration), the core test of this step:** for **each of the ten allow-listed routes and each role**, seed synthetic data that exercises the figures (an opportunity with an amount, a draft a person pre-filled from it, a quote with commercial fields, a score breakdown with the `revenue` attribute, a `below_min_value` warning, and ROI, offer and costing files where the role may read them), and assert that the assistant's response **equals** the web app's response for the same user and data, apart from client markers (`client` on `/me`, the permission list, request ids, timestamps; list exactly what you exclude and why). Finance's assistant equals Finance's web app, so Finance's redaction still applies.
- **`/me` (domain unit and integration):**
  - for every role, an assistant's `permissions` includes the read permissions of section 3 that the role holds (`quote.read.commercialFields`, `roi.read`, `offer.read` where held) and no action permission that only a closed route needs (assert against `app.apiRoutes`), and `client` is `{ agent, <client> }`;
  - for every role, the web `/me` equals `permissionsForRoles` and `client` is `{ web, web }`.
- **Actions still refused:** MCP-01's route walk passes **unchanged**: every route that is not allow-listed (submit, discard, the drafts list, gate decisions, lead review, outcomes, overrides, config, exports) answers an assistant 403 `agent_not_allowed`, both sign-in paths.
- **Tests that asserted stripping:** update each test that asserted an assistant gets no figures (`agent.test.ts`, `mcp01-agent.int.test.ts` "figures on seeded quotes", `packages/mcp` tests, any other) to assert the new behaviour, and **list every one in the PR** under "Tests changed because the decision changed": this is a decision, not a weakened test.
- **`packages/mcp`:** the unit tests for the moved list and `get_quote`; `skill.test.ts` passes after `skill:build`; the MCP integration test and `demo:rehearse` still pass.
- The permission matrix and the existing integration suites pass, apart from fixtures that gain `client` and the tests listed above.

## Questions for Ben (draft in the PR)
- Any read permission you found in section 3 that you were unsure whether to list in an assistant's `/me`.
- Anything you found that an assistant reads differently from its user after this change (it should be nothing).

## Done when
- [ ] the API refuses each person-only confirmation from an assistant (create and patch, request and item level) with 422 `person_only_confirmation`, for both sign-in paths and every role; the web app is unchanged; one list in contracts, used by `packages/mcp`
- [ ] an assistant reads exactly what its user reads on all ten allow-listed routes, for every role, proven by an assistant-equals-web test (commercial fields, amount, revenue, score breakdown, warnings, files); `AGENT_WITHHELD_PERMISSIONS` no longer holds a read permission; `canSeeCommercialFields` is not false for assistants; Finance's redaction is unchanged; MCP-01's stripping is marked superseded
- [ ] an assistant's `GET /me` says it is an assistant (`client`) and lists the read permissions it now holds and no permission only a closed route needs; the web app's `/me` is unchanged apart from `client`
- [ ] MCP-01's route walk passes unchanged (every action still refused); every test changed because the decision changed is listed in the PR
- [ ] `get_quote`, `instructions.md` (still "Never guess prices or engineering judgments"), `SKILL.md` and the README match; `pnpm verify` passes; the agent allow-list is unchanged
- [ ] `01-architecture.md` §3.5 updated (the "API does not refuse" line corrected; `/me`; the stripping superseded); close-out done (ground rules)
