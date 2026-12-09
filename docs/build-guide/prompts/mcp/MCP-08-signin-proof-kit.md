# MCP-08 · The Entra sign-in proof kit, built but not run: a local check script, Ben's walk-through and undo checklist, and the follow-on checklist for Claude's connector

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 2.** It starts after MCP-06 merges and runs **beside MCP-07** · one draft PR · branch `claude/mcp-08-signin-proof-kit`

**Ports:** Postgres `5488` (only if you run the full suite) · `E2E_PORT=3390` `E2E_DEV_API_PORT=3391` `E2E_WEB_PORT=4281` · the fake Entra and API server your script's tests start listens on **3394** (3392 is `E2E_PORT + 2`, a hand-started dev API under the FB-45 to FB-47 rules)

**Migration:** none. If you find you need one, stop and say why in the PR (CLAUDE.md rule 12: the next free number, and a `when` of the largest ever merged to `origin/main` plus 1).

**Plan items:** "Phase 1: what to build", MCP-08 (`11-mcp-agents-plan.md`); `12-mcp-entra-it-request.md` §1 to §4.

**Running beside you:** MCP-07 builds the hosted `/mcp` route in `apps/api`, `packages/mcp` and `packages/db`. You touch none of those; it does not touch `12`, `scripts/` or the root `package.json`. Your follow-on checklist (section 4) uses MCP-07's names exactly as its prompt gives them: the route `POST /mcp`, the settings `MCP_RESOURCE_URL`, `MCP_OAUTH_SCOPES` and `MCP_RATE_LIMIT_MAX`, the metadata at `/.well-known/oauth-protected-resource/mcp`, the audit action `tool_call`, and its README section "Hosted (Claude custom connector)". If the orchestrator tells you MCP-07 renamed any of them, follow the new name.

---

## Stop check
1. Follow `docs/build-guide/prompts/mcp/MCP-phase1-ground-rules.md` in full.
2. **What this step is for.** Ben will prove the first real Entra sign-in by hand, with Claude beside him: a token issued to an assistant's client app, sent to the **test** API, is treated as an assistant's (agent channel, allow-list, no figures, audited with the client). Everything he needs must be ready and reviewed before that session: a script that does the sign-in and the checks, and checklists that say exactly what to create, set, run, look at and undo. **You build it; you do not run it against test, and you sign in to nothing.**
3. **Scope:**
   - `scripts/mcp-signin-check.ts`, its unit test, and one root `package.json` script;
   - `12-mcp-entra-it-request.md`: the walk-through and undo checklist for `QuoteFlow-MCP-Local` (new §5), the follow-on checklist for `QuoteFlow-MCP-Claude` and the connector (new §6), and the small corrections §1 and §2 need.

   Not in scope: any Entra, Azure or app-setting change; running the script against any real host; the hosted route (MCP-07); any change in `apps/` or `packages/`.
4. **You own:** `scripts/mcp-signin-check.ts`, `scripts/mcp-signin-check.test.ts`, the `mcp:signin-check` line in the root `package.json`, `docs/build-guide/12-mcp-entra-it-request.md`, and your entry in `03-build-steps.md`.

## What the code and docs say today (read 2026-12-09 at `53a83b2b`: re-read everything, after MCP-06)

- **`12` §1** describes `QuoteFlow-MCP-Local`: single tenant, **Mobile and desktop applications** platform with redirect `http://localhost`, **"Allow public client flows: No"** (no device code; auth code with PKCE only), no secret, delegated `access_as_user` on `QuoteFlow-API` plus `openid`, `profile`, `offline_access`. Whether Entra issues a token to a "Mobile and desktop" client with that toggle at No, for auth code + PKCE without a secret, is **[unverified]** (the toggle is documented for device code and similar flows). Record what Microsoft's docs say, with the date read, and give Ben the fallback if the token request is refused.
- **`12` §2** describes `QuoteFlow-MCP-Claude`, with the redirect URI marked **[unverified]**. Claude's docs as read on 2026-12-09 give it as `https://claude.ai/api/mcp/auth_callback` (`11`, "Claude's custom connector"): update §2 to cite that, with the date.
- **`12` §0 and §0a** (§0 as rewritten by PR #171, merged 2026-12-09): before any registration, the `azp` check is live on test (done 2026-12-08), and prod runs a build with MCP-01 **or is stopped**. §0 also says how to bring a stopped prod back once an MCP registration exists (disable sign-in on each MCP client's enterprise app, wait out issued tokens, Start, deploy `main`). Do not edit §0's lines; your checklists start by **checking** it and point to its restart procedure.
- **`12` §3:** pre-authorize each client on `QuoteFlow-API` (Ben, as owner). **§4:** `ENTRA_MCP_CLIENT_IDS` on **test** only; prod stays empty.
- **The API** (after MCP-06):
  - `GET /api/v1/me` returns `client: { channel, clientApp }` and, for an assistant, only the permissions it can use;
  - every non-allow-listed signed-in route answers an assistant **403 `agent_not_allowed`** right after sign-in, before the route's permission check or handler (`apps/api/src/plugins/auth.ts`). So `POST /api/v1/quotes/drafts/<a random UUID>/submit` and `POST /api/v1/quotes/<a made-up quote number>/gates/G1/decisions` are refused without touching any data, and would find nothing even if the check failed;
  - `GET /api/v1/quotes/:quoteNumber` strips the commercial fields (`isCommercialKey`, `packages/domain/src/policy/sensitivity.ts`) and, since MCP-06, the amount and revenue;
  - each request writes audit rows with `audit_event.client_app` = the token's `azp` (MCP-02); a quote view writes a `view` row, a sign-in a `sign_in` row. **The Admin audit screen and its CSV do not show `client_app`** (MCP-02 left that as a question) **[verified: no `client_app` in the audit contracts or service]**.
- **Deploys.** `Deploy (test)` (`.github/workflows/deploy.yml`) runs `az webapp deploy` with the code only; it does not apply Bicep **[verified]**, so an app setting Ben sets by hand survives a merge. A Bicep deploy of `infra/` would replace the app settings with Bicep's, which drops `ENTRA_MCP_CLIENT_IDS` (the safe direction): say so in the checklist.
- **Scripts.** `scripts/` holds shell scripts and their Vitest tests, run by `pnpm test:scripts` (`scripts/vitest.config.ts`). `tsx` is a devDependency of `apps/api`, `packages/db` and `packages/mcp`, not of the root.

## What to build

### 1. `scripts/mcp-signin-check.ts`
A small TypeScript script, **Node 22 built-ins only** (`node:http`, `node:crypto`, `fetch`; no new dependency, no MSAL). Run with `pnpm mcp:signin-check` (a root script that runs it through a `tsx` the workspace already has, or Node 22's type stripping: say which).

**Input, from environment variables only** (no flags that take secrets, no config file):
- `QUOTEFLOW_TEST_URL`: the test site's origin. **Refuse** anything but `https://quoteflow-test.azurewebsites.net`, apart from `http://localhost:<port>` / `http://127.0.0.1:<port>` for the script's own tests. So it cannot be pointed at prod. Make that hold **in code**, not by a prefix match:
  - parse it with `new URL` and compare the **exact origin** (`url.origin`) with the allowed one; refuse a path, query or fragment other than empty or `/`;
  - refuse any URL with a user name or password (`url.username`, `url.password`), on the test URL and the Entra override alike;
  - send every `fetch` with **`redirect: 'error'`**, so a redirect (to prod, or anywhere) fails the check instead of being followed with the token;
  - build every request URL from the checked origin, never from a value a response returned.
- `ENTRA_TENANT_ID`, `QUOTEFLOW_MCP_LOCAL_CLIENT_ID` (`QuoteFlow-MCP-Local`'s client id) and `QUOTEFLOW_API_SCOPE` (`api://<QuoteFlow-API client id>/access_as_user`). These are identifiers, not secrets.
- `QUOTEFLOW_CHECK_QUOTE` (optional): a quote number Ben can open on test, for the figures check; skipped with a note when unset.
- The Entra endpoint is `https://login.microsoftonline.com`; a test-only override is accepted **only** when the test URL is local.

**Sign-in.** Authorization code with **PKCE S256**, as a public client (no secret):
- a random `code_verifier`, its S256 `code_challenge`, a random `state`;
- a one-shot loopback server on `127.0.0.1`, a free port, redirect `http://localhost:<port>` (Entra accepts any port on a `http://localhost` redirect for this platform **[unverified: record the Microsoft doc and date]**); it accepts one request, checks `state`, and closes;
- it **prints** the authorize URL for Ben to open (opening a browser itself is optional; say which), with `scope=<QUOTEFLOW_API_SCOPE> openid profile` (no `offline_access`: the script needs no refresh token);
- it redeems the code at the tenant's v2.0 token endpoint with the verifier.

**The token is never stored and never shown.** Keep it in memory only; never write it, the code or the verifier to disk, a log or the console. Print only these claims, decoded without verifying (the API verifies): `iss`, `aud`, `azp`, `scp`, `roles`, `exp`. No name, UPN, email or `oid`.

**Checks**, each printed as PASS or FAIL with only status codes, problem codes and key names, **never a customer value**:
1. `GET /api/v1/me` is 200, `client.channel` is `agent`, `client.clientApp` equals `QUOTEFLOW_MCP_LOCAL_CLIENT_ID`, and `permissions` holds none of `quote.read.commercialFields`, `roi.read`, `offer.read` and no gate-decision permission.
2. **An assistant is refused a decision:** `POST /api/v1/quotes/drafts/<random UUID>/submit` and `POST /api/v1/quotes/<a made-up quote number>/gates/G1/decisions` (empty body) both answer 403 with code `agent_not_allowed`. Also `GET /api/v1/quotes/drafts` (the list, not allow-listed): 403 `agent_not_allowed`. Explain in a comment why these requests cannot change anything even if the check were broken.
3. **No figures:** when `QUOTEFLOW_CHECK_QUOTE` is set, `GET /api/v1/quotes/<it>` is 200 and has no key for which `isCommercialKey` is true and no `amount`, `estAnnualRevenue` or `estAnnualRevenueSf` value (MCP-06). Print the count of offending keys and their **names** only. If importing `isCommercialKey` from `@ccq/domain` is awkward from `scripts/`, copy the rule with a test that fails when the two differ, as MCP-03 did for its list map.
4. **The audit row:** print the client id, the time window of the run (UTC) and the exact read-only SQL Ben runs to see the rows, with columns that carry no customer data, for example:
   ```sql
   select at, action, entity, client_app from audit_event
   where client_app = '<client id>' and at >= '<start UTC>' order by at;
   ```
   and what he should see (a `sign_in` row, and a `view` row when check 3 ran). Say **how** Ben reaches the test database read-only, from the repo's own runbooks (`docs/audit/05-release-runbook.md`, `06-azure-entra-setup.md`, `07-fabric-mirroring-setup.md`, `docs/gate/runbook.md`: read them and point to the one that applies). If none gives read-only access, say so in the checklist as a question for Ben.

It makes **no other request** than these five to the API (`/me`, the submit, the gate decision, the drafts list and, when set, the quote read): no draft is created and nothing is written on test. Exit 0 when every check passes, 1 otherwise, 2 for a refused input.

### 2. `scripts/mcp-signin-check.test.ts`
Against a local fake on **3394** that plays the Entra authorize and token endpoints and the API, with tokens signed by a throwaway key:
- PKCE: the challenge is the S256 of the verifier; the token request carries the verifier, the redirect URI and no secret;
- a wrong `state` is refused and nothing is redeemed;
- the URL guard: refuses `https://quoteflow-prod.azurewebsites.net`, any other host, `http://` to a non-local host, a look-alike (`https://quoteflow-test.azurewebsites.net.evil.example`, `https://quoteflow-test.azurewebsites.net@evil.example`), a URL with a user name or password, a path other than `/`, and the Entra override with a non-local test URL;
- **no redirect is followed:** the fake answers one API call with a 302 to another local port that records any request; the check fails, and the other port receives nothing (no token);
- **the token never leaks:** stdout and stderr hold neither the token nor the code (capture them and search), and no file is written (spy on `node:fs` writes, or run with a read-only temp folder as the working directory);
- **no customer value is printed:** the fake quote holds a commercial value and a customer name; neither appears in the output, only key names;
- each check's PASS and FAIL: a `/me` without `client` or with `web`; a submit that returns 200 or 404 instead of 403 `agent_not_allowed`; a quote with a commercial key or the amount;
- the exit codes.

### 3. `12` §5: the walk-through with `QuoteFlow-MCP-Local` (Ben and Claude, together)
A numbered checklist Ben can follow at the keyboard, each step with **what to do**, **what you should see** and **if not, stop and…**:
1. **Before:** `12` §0 holds (test reports a commit with MCP-01; prod runs a build with MCP-01 or is **stopped**: check its `/api/v1/health` or its state); MCP-06 is deployed on test (`/api/v1/health` reports a commit containing it); D-MCP (b) covers test (it does, verbally, 2026-12-09; prod is not approved). **§5 may go ahead on the verbal approval**: the token and every response stay on Ben's laptop and the test site. **§6 may not start until the written D-MCP (b) record is in `04`**, because §6 is the first time real data goes to Anthropic's cloud (default, for Ben to confirm; say it the same way here, in `03` and in the orchestrator). If prod is stopped, it stays stopped for the whole session; restarting it while an MCP registration exists follows §0's procedure, never a plain Start.
2. **Create `QuoteFlow-MCP-Local`** as §1 says (Ben if the tenant lets him register apps, §0a; otherwise IT). Write down its client id (an identifier, not a secret). Then, on **`QuoteFlow-MCP-Local`'s own** enterprise application (Enterprise applications › QuoteFlow-MCP-Local › Properties), set **Assignment required: Yes** and, under Users and groups, assign **Ben only**. What you should see: another user's sign-in to this client is refused (AADSTS50105). This is the client's setting; `QuoteFlow-API`'s own "Assignment required" stays as it is.
3. **Pre-authorize it on `QuoteFlow-API`** (§3) for `access_as_user`.
4. **List it on test only:** set `ENTRA_MCP_CLIENT_IDS` to that client id on the `quoteflow-test` App Service (portal: **Settings › Environment variables**, or the equivalent `az webapp config appsettings set` line for `rg-ccq-test` / `quoteflow-test`, written out). The app restarts; wait for `/api/v1/health` to answer ok. **Check prod has no such setting.** A later Bicep deploy of `infra/` removes it (safe: assistants are then refused again).
5. **Run the script** with its environment variables (written out, values as placeholders) and sign in as Ben in the browser. What each line of output should say.
6. **Confirm the audit rows** with section 1's query.
7. **Record the result** in `03-build-steps.md` (MCP-08's entry, "Walk-through") and the plan's open points in `11`, with the date.
- **If the token request is refused:** the likely causes and what to check, each with its AADSTS code where known: the client not pre-authorized; a consent prompt that asks for an admin (§2.4); the public-client toggle (§1, the **[unverified]** point above); the redirect port; Conditional Access. Never change Conditional Access or `QuoteFlow-API`'s "Assignment required".
- **If the API refuses the token:** 401 `unknown_client` (the setting is not live: restart, check the value), 401 `invalid_token` with the claim named (decode the printed claims: `aud`, `iss`, `scp`), 403 (no CCQ role).

**Undo** (§5, its own list), in this order, each with how to check it worked:
1. Clear `ENTRA_MCP_CLIENT_IDS` on test (empty): every token from the client is refused at once on every route; re-running the script shows 401 `unknown_client`.
2. Remove the pre-authorization on `QuoteFlow-API`.
3. Delete the `QuoteFlow-MCP-Local` registration (its enterprise app, with the assignment and "Assignment required", goes with it), or disable sign-in for it (**Enterprise applications › Properties › Enabled for users to sign in: No**) and leave the assignment as it is, whichever Ben prefers; say what each leaves behind.
Ben's token lives only in the script's memory and expires on its own; nothing is stored to revoke.

### 4. `12` §6: the follow-on for `QuoteFlow-MCP-Claude` and the connector (once MCP-07 is on test)
The same format, after §5 has passed:
1. **Before:** the **written D-MCP (b) record is in `04`** (§6 sends real data to Anthropic's cloud for the first time; the verbal approval covers §5 only; default, for Ben to confirm); `12` §0 still holds; MCP-07 is deployed on test; `curl` shows the metadata at `/.well-known/oauth-protected-resource/mcp` with `resource` = `https://quoteflow-test.azurewebsites.net/mcp`, and `POST /mcp` without a token answers 401 with `resource_metadata`.
2. **The identifier URI** (open point 1, `11`): try option A, adding `https://quoteflow-test.azurewebsites.net/mcp` as a second Application ID URI on `QuoteFlow-API` (keep `api://<client id>`). If Entra refuses it as an unverified domain, **stop**: option B (a custom domain on test, IT DNS work) is a separate request; set `MCP_RESOURCE_URL` only when that domain exists. Say that `QuoteFlow-API` is shared with prod and what adding the URI changes there (a second name for the same API; existing tokens unchanged). **[unverified]** Entra may also require the API to issue v2 tokens (`accessTokenAcceptedVersion: 2` in `QuoteFlow-API`'s manifest) before it accepts an Application ID URI that is not `api://…`: check the manifest's current value first and write it down; if the portal asks for v2 and the value is `null` or `1`, **stop**, because changing it changes the tokens the web app gets on test **and prod** (a separate decision for Ben, with `entra.ts`'s issuer and audience checked against v2 first).
3. **Create `QuoteFlow-MCP-Claude`** as §2 says, redirect `https://claude.ai/api/mcp/auth_callback`, a 6-month secret handed to Ben through a secure channel and **typed only into Claude** (never the repo, a chat, a ticket or this checklist). For the pilot, on its own enterprise app set **Assignment required: Yes** and assign only the pilot users (Ben first); `QuoteFlow-API`'s setting stays as it is.
4. **Pre-authorize it** on `QuoteFlow-API` (§3).
5. **List it on test:** `ENTRA_MCP_CLIENT_IDS=<local id>,<claude id>` (or only the Claude id once §5 is undone). Prod: nothing.
6. **Add the connector in Claude**, exactly as MCP-07's README section "Hosted (Claude custom connector)" says: the URL, "Your own OAuth client" with the id and secret; on Team or Enterprise plans the organization's Owner adds it under **Organization settings › Connectors**, then Ben connects and signs in.
7. **Use it once:** in a chat, ask Claude to call `get_instructions` and `find_opportunity` for a known opportunity, then start a draft. What you should see: the tools run as Ben, a `tool_call` audit row per call with `client_app` = the Claude client id, the draft visible in QuoteFlow with "Filled by your assistant" marks, and no figure or amount in anything Claude shows.
8. **Record** the four open points' answers in `11` (the identifier URI that worked, the token's `aud`, whether Claude sent `resource`, the scope prefix that worked: `MCP_OAUTH_SCOPES` if it had to change).
- **If it fails:** AADSTS9010010 (resource and scope do not match: try the scope with the MCP URL's prefix through `MCP_OAUTH_SCOPES`, open point 3); a redirect mismatch; 401 from `/mcp` with `unknown_client` (the id is not listed); 403 `mcp_assistants_only` (a web token was used); 429 (the per-user limit).
- **Undo:** discard the test draft Claude created in step 7 (Ben, in the QuoteFlow web app; an assistant cannot discard); remove the connector in Claude (Owner, for an organization connector); remove the Claude id from `ENTRA_MCP_CLIENT_IDS`; delete the client secret, then the registration (or disable sign-in; the pilot assignment goes with a deleted registration); remove the extra Application ID URI from `QuoteFlow-API`. Each with its check. Say also:
  - the `tool_call`, `sign_in` and inner audit rows **stay**: `audit_event` is append-only (rule 3), and that is intended;
  - (for §5 too) the browser's history keeps the loopback redirect URL with its authorization `code`; the code is single-use, already redeemed and short-lived, so the risk is low, and Ben may clear that history entry.

### 5. Small corrections in `12`
- §1: the **[unverified]** public-client point, with what you found and the date.
- §2: the redirect URI from Claude's docs (2026-12-09), no longer a guess; note that the secret is typed into Claude's "Your own OAuth client".
- The header's "Not urgent" line: Phase 1's builds are done up to the walk-through (say it as a fact only once MCP-06 has merged; otherwise "MCP-06 to MCP-08").
- Leave §0 and §4 as PR #171 wrote them.

## Tests
- `scripts/mcp-signin-check.test.ts` as section 2; `pnpm test:scripts` passes.
- `pnpm lint` and `pnpm typecheck` cover the script (add it to whichever config the root uses for `scripts/`, or say why it is outside them).
- No test reaches the internet: assert the script under test only ever calls `127.0.0.1:3394`.

## Actions outside the code (Ben, in the PR as a checklist)
- [ ] Read §5 and §6 of `12` before the session; say if any step needs IT.
- [ ] Run §5 with Claude beside you, then its undo or keep it, and record the result.
- [ ] Only after MCP-07 is on test: §6.

## Questions for Ben (draft in the PR)
- Who is the Owner of Pretium's Claude organization, if the plan is Team or Enterprise (they add the connector)?
- Keep `QuoteFlow-MCP-Local` registered after the proof (disabled), or delete it?
- Should the Admin audit screen show `client_app` so the proof needs no SQL (MCP-02's question)?

## Done when
- [ ] `pnpm mcp:signin-check` signs in with auth code + PKCE as a public client, keeps the token in memory only, refuses any host but the test site, makes only the five read or refused requests to the API listed in section 1, and prints no token and no customer value; its tests prove each of these without the internet
- [ ] `12` §5 is a walk-through Ben can follow at the keyboard, with expected results, stop points and an undo list; §6 is the same for `QuoteFlow-MCP-Claude` and the connector, using MCP-07's names
- [ ] `12` §1 and §2 corrected; nothing in Entra, Azure or any app setting was changed; the script was not run against any real host
- [ ] `pnpm verify` passes; close-out done (ground rules)
