# 12 · Entra for AI assistants (MCP): what IT sets up

**For:** Vincent Brown (IT). **From:** Ben. **Written:** 2026-12-07. **Time:** about 15 minutes in the Entra admin center. **Plan:** [`11-mcp-agents-plan.md`](11-mcp-agents-plan.md). **Not urgent:** Phase 0 runs on Ben's machine with no Entra change; this unblocks Phase 1 (the test environment). Phase 1's builds (MCP-06 to MCP-08) stop short of the live sign-in: §5 below needs MCP-06 on test (merged 2026-12-09, PR #174) and §6 needs MCP-07 there too. §5 and §6 are Ben's checklists for that sign-in (MCP-08, 2026-12-10).

## What this is for

QuoteFlow will let an AI assistant (Claude first, Microsoft 365 Copilot later) fill in **draft** quotes for the signed-in user. The assistant signs in to Entra **as that user** and calls the QuoteFlow API with the user's own `CCQ.*` roles. It gets nothing the user doesn't already have, and the API refuses it on every decision route (submit, gate decisions, outcomes, overrides, config).

So the only thing new in Entra is **one client app registration per assistant**, allowed to request the scope the web app already uses.

**Not needed:** new app roles, new groups, Graph API permissions beyond the standard sign-in scopes (`openid`, `profile`, `offline_access`), application (app-only) permissions, changes to `QuoteFlow-SPA`, changes to "Assignment required" on `QuoteFlow-API` (it stays **Yes**, L-10), API Management, or anything in production yet.

Every statement is marked **[verified]** (checked in this repository) or **[unverified]** (to confirm).

## 0. Before anything: the API's client check is live (Ben)

**Do none of steps 1 to 3 until this is done.** An Entra registration can get tokens for `QuoteFlow-API` as soon as it is created and consented, and before MCP-01 the API accepted a token from any client app **[verified: `apps/api/src/auth/entra.ts` did not read `azp`]**. MCP-01 builds the check (`01-architecture.md` §3.5); this step is deploying it. With the check, a token from an MCP client is treated as an agent request on every route, and a token from any client that is neither the web app nor listed is refused.

**Test (required).** Ben confirms the check is live on test: `/api/v1/health` on the test site reports a commit that contains MCP-01 (`d4a14e2b`). **Done 2026-12-08** (test reports `beb445d7` and later).

**Prod (required: the check, or prod stopped).** Test and prod share `QuoteFlow-API` **[verified]**, so a token from a new MCP registration is also good for prod. Prod is not in use yet (decided by Ben, 2026-12-09: it need not be brought up to date for MCP), but it is **not empty**:
- On 2026-12-09 the prod App Service still answers on its first build (`c471243c`, 2026-11-12, before MCP-01) **[verified by its `/api/v1/health`]**. That build does not read `azp`, has no agent allow-list and strips no figures for an agent.
- Its first start ran the live Salesforce sync (32,188 production-org records) and it keeps `SF_MODE=live` **[verified: `03-build-steps.md` B-22, `infra/main.prod.bicepparam`]**. So an `SG-CCQ-*` user signing in through an MCP registration could read production customer data from prod with their full roles, and write, before D-MCP (b) approves any assistant seeing it, with nothing recording which client did it.

So before steps 1 to 3, Ben does **one** of these and confirms it:
- **Stop the prod App Service** (`quoteflow-prod`): its URL then answers nothing. This is the cheap option while prod is unused. To bring it back: **Deploy (production)** needs a running site (its smoke test waits for `/api/v1/health` to report the new commit), so Start the app and run **Deploy (production)** from current `main` straight away. Until that run reports the new commit, the old build answers: first set **Enabled for users to sign-in** to **No** on each MCP client's enterprise app (Entra, Enterprise applications, Properties) and wait 90 minutes before Start (that stops new tokens only; one already issued stays valid until it expires, 60 to 90 minutes by default), and set sign-in back once prod's health shows a commit containing MCP-01.
- **Or deploy current `main` to prod**: its `/api/v1/health` reports a commit that contains MCP-01 (`d4a14e2b`). Prod's `ENTRA_MCP_CLIENT_IDS` stays empty, so it refuses every MCP client's token.

## 0a. Ben checks next: can he do it himself?

Ben is an **owner** of `QuoteFlow-API` and `QuoteFlow-SPA` (`06-azure-entra-setup.md` A8 step 3; A8a was done by Ben as owner) **[verified in the runbook]**. An owner can pre-authorize a client app on the API (step 3 below) without IT.

Whether Ben can **create** an app registration depends on the tenant setting "Users can register applications" **[unverified]**. Ben tries it: Entra admin center, **App registrations**, **New registration**.
- **If it works:** Ben does steps 1 to 3 himself and is the new app's owner automatically. IT is needed only if a consent prompt asks for an admin (step 2.4).
- **If it is refused:** IT does steps 1 and 2, makes Ben an owner of each new registration, and Ben does step 3.

## 1. `QuoteFlow-MCP-Local` (for Ben's laptop)

A public client so a local MCP server can sign in as Ben against the **test** environment. This proves the sign-in before anything is hosted.

| Setting | Value |
|---|---|
| Name | `QuoteFlow-MCP-Local` |
| Supported account types | This organizational directory only (single tenant) |
| Platform | **Mobile and desktop applications**, redirect URI `http://localhost` |
| Allow public client flows | **No** (no device code; auth code with PKCE only) |
| Client secret | **None** |
| API permissions (delegated) | `QuoteFlow-API` → `access_as_user`; Microsoft Graph `openid`, `profile`, `offline_access` |
| Assignment required (on **its own** enterprise app) | **Yes**, assigned to **Ben only** (§5 step 2). `QuoteFlow-API`'s own setting is not changed |
| Owners | Ben |

**Public client with the toggle at No [verified from Microsoft's docs, read 2026-12-10].** Entra decides whether a client is public from the **platform of the redirect URI** in the token request: a **Mobile and desktop applications** redirect URI makes it a public client, so authorization code with PKCE and no secret works with **Allow public client flows** left at **No**. The toggle is used only when a request carries no redirect URI (password, device code, Integrated Windows Authentication), which is why leaving it at No keeps device code off. Source: Microsoft Learn, "Error AADSTS7000218 when a confidential client application authenticates to Microsoft Entra ID", section "How Microsoft Entra ID determines the client type". **If the token request is still refused with AADSTS7000218** ("must contain client_assertion or client_secret"): the redirect URI is under the **Web** platform, not Mobile and desktop; move it. Turning the toggle to Yes is not the fix, and it would enable device code for this client: a change to this table, for Ben and IT to decide outside the session.

**The redirect port [verified from Microsoft's docs, read 2026-12-10].** Entra ignores the port when it matches an `http://localhost` redirect URI, so the registered `http://localhost` accepts the `http://localhost:<any port>` that `pnpm mcp:signin-check` uses. `[::1]` is not supported. Microsoft prefers `127.0.0.1` in the registration, but the portal's text box refuses an `http://127.0.0.1` URI (it needs a manifest edit), so this registration keeps `http://localhost`. Source: Microsoft Learn, "Redirect URI (reply URL) outline and restrictions", section "Localhost exceptions".

<details>
<summary>Step-by-step</summary>

1. **App registrations**, **New registration**. Name `QuoteFlow-MCP-Local`, **Accounts in this organizational directory only**. Leave the redirect URI empty. **Register**.
2. **Authentication**, **Add a platform**, **Mobile and desktop applications**, custom redirect URI `http://localhost`, **Configure**. Leave **Allow public client flows** at **No**.
3. **API permissions**, **Add a permission**, **APIs my organization uses**, **QuoteFlow-API**, **Delegated**, tick `access_as_user`, **Add permissions**. Then **Add a permission**, **Microsoft Graph**, **Delegated**, tick `openid`, `profile`, `offline_access`.
4. **Owners**, **Add owners**, Ben.
5. **Enterprise applications**, **QuoteFlow-MCP-Local**, **Properties**, **Assignment required?** **Yes**, **Save**. Then **Users and groups**, **Add user/group**, Ben, **Assign**.

</details>

## 2. `QuoteFlow-MCP-Claude` (for Claude's custom connector)

A confidential client: Claude's servers run the sign-in and keep the user's token.

| Setting | Value |
|---|---|
| Name | `QuoteFlow-MCP-Claude` |
| Supported account types | Single tenant |
| Platform | **Web**, redirect URI `https://claude.ai/api/mcp/auth_callback` (**[verified from Claude's docs, read 2026-12-09]**: `11`, "Claude's custom connector") |
| Client secret | One, **6 months**, description `claude-connector`. Give it to Ben through a secure channel; Ben types it once into Claude's connector settings, under **"Your own OAuth client"** (with the client id), and it is never stored in the repository, a chat, a ticket or a checklist |
| API permissions (delegated) | `QuoteFlow-API` → `access_as_user`; Microsoft Graph `openid`, `profile`, `offline_access` |
| Assignment required (on **its own** enterprise app) | **Yes** for the pilot, assigned to the pilot users only (Ben first; §6 step 3). `QuoteFlow-API`'s own setting is not changed |
| Owners | Ben |

<details>
<summary>Step-by-step</summary>

1. **New registration**, name `QuoteFlow-MCP-Claude`, single tenant, **Register**.
2. **Authentication**, **Add a platform**, **Web**, `https://claude.ai/api/mcp/auth_callback`, **Configure**. Leave both implicit-grant boxes unticked.
3. **Certificates & secrets**, **New client secret**, `claude-connector`, **6 months**, **Add**. Copy the **Value** now (it is shown once) and send it to Ben securely.
4. **API permissions** as in step 1.3. If the tenant asks for admin consent on any row, select **Grant admin consent for Pretium**.
5. **Owners**, add Ben.
6. **Enterprise applications**, **QuoteFlow-MCP-Claude**, **Properties**, **Assignment required?** **Yes**, **Save**; **Users and groups**, assign the pilot users (Ben first).

</details>

A Copilot / Cowork registration (`QuoteFlow-MCP-Copilot`) follows the same pattern once that client is chosen; its callback URL comes from Microsoft's MCP connector setup **[unverified]**.

## 3. Pre-authorize the new clients on `QuoteFlow-API` (Ben, as owner)

Users are then not asked to consent to QuoteFlow, as with the web app (A7 step 1).

**QuoteFlow-API**, **Expose an API**, **Add a client application**, paste the client id of `QuoteFlow-MCP-Local`, tick `access_as_user`, **Add application**. Repeat for `QuoteFlow-MCP-Claude`.

**Check:** **Authorized client applications** lists the SPA and the new clients.

## 4. What Ben sends back to the repo (not IT)

- The new client ids go into an app setting on test (`ENTRA_MCP_CLIENT_IDS`, comma-separated, empty by default; built in MCP-01 **[verified]**). The API then treats a token from these clients as an **agent** request on every route, whether it comes through `/mcp` or straight to `/api/v1`, and records which client in `audit_event.client_app`.
- Test and prod share `QuoteFlow-API` (decided 2026-11-02) **[verified]**, so these registrations will serve prod too, and prod needs **no further Entra change**. Prod stays off until D-MCP is decided (`04-decisions-and-risks.md`): its app setting stays empty, so while prod runs a build with the client check (or is stopped, §0) it refuses every MCP client's token on every route. Opening prod later is setting that value on the prod App Service.

## 5. The first sign-in, by hand: `QuoteFlow-MCP-Local` (Ben, with Claude beside him)

**What it proves.** A token Entra issues to an assistant's client app, sent to the **test** API, is treated as an assistant's: `GET /api/v1/me` says `client.channel` = `agent` with that client id and lists only what an assistant can use; decision routes answer 403 `agent_not_allowed`; the sign-in is audited with `client_app` = the client id. Under D-MCP (2026-12-09) an assistant reads what its user reads, so there is no figures check: the proof is that actions are refused.

**The tool.** `pnpm mcp:signin-check` (`scripts/mcp-signin-check.ts`, MCP-08) signs in as Ben through `QuoteFlow-MCP-Local` (authorization code with PKCE S256, as a public client, on a one-shot `127.0.0.1` loopback server) and makes exactly four requests to the test API: `GET /api/v1/me`, `POST /api/v1/quotes/drafts/<a random UUID>/submit`, `POST /api/v1/quotes/CCQ-0000-00000/gates/G1/decisions` and `GET /api/v1/quotes/drafts`. The last three name no real draft or quote and send no body, so they cannot change anything even if the refusal were broken. No draft is created, no quote is read, nothing is written on test (apart from the `sign_in` audit row the proof looks for). It accepts only `https://quoteflow-test.azurewebsites.net` (an exact origin match, no user name or password, no path), follows no redirect, keeps the token in memory only, and prints only status codes, problem codes, permission names and six token claims (`iss`, `aud`, `azp`, `scp`, `roles`, `exp`): **its output holds no token and no customer value, so it is safe to show Claude** in the session. It does not open the browser itself: it prints the address. Exit 0: every check passed; 1: one failed; 2: an input was refused (nothing was sent). It needs Node 22.6 or later (it runs through Node's `--experimental-strip-types`), as the repo does.

**Data.** §5 may run on D-MCP (b)'s **verbal** approval for test (2026-12-09): the token and every response stay on Ben's laptop and the test site; nothing is sent to Anthropic's cloud except the script's output, which holds no customer value. **§6 may not start until the written D-MCP (b) record is in `04`**, because §6 is the first time real data goes to Anthropic's cloud (default, for Ben to confirm). Prod is not approved.

**Time:** about 45 minutes, most of it steps 2 to 4. Each step says **Do**, **See** (what you should see) and **If not**.

1. **Before you start.**
   - **Do:**
     - Test: `curl -s https://quoteflow-test.azurewebsites.net/api/v1/health` and note `version`. In the repo: `git fetch origin`, then `git merge-base --is-ancestor db83af1e <version>` (`db83af1e` is MCP-06's merge, which contains MCP-01's `d4a14e2b`). It prints nothing: read its exit code, in PowerShell `$LASTEXITCODE` (`0` means the build contains it; `1` means it does not).
     - Prod (§0): `az webapp show --resource-group rg-ccq-prod --name quoteflow-prod --query state -o tsv`. If it is running, `curl -s https://quoteflow-prod.azurewebsites.net/api/v1/health` and `git merge-base --is-ancestor d4a14e2b <version>`, then `$LASTEXITCODE` again.
     - D-MCP (b): the verbal approval for test (2026-12-09) covers §5.
   - **See:** test's `status` is `ok`, `db` is `up`, and `$LASTEXITCODE` is `0` after the `merge-base` command (test runs MCP-06). Prod is `Stopped`, or its version contains MCP-01.
   - **If not, stop:** test older than MCP-06: wait for **Deploy (test)** of current `main`. Prod running a build without MCP-01: §0 first (stop it, or deploy `main`). If prod is stopped, it **stays stopped for the whole session**; while any MCP registration exists, restart it only by §0's procedure, never a plain **Start**.
2. **Create `QuoteFlow-MCP-Local`** exactly as §1 says, steps 1 to 5 (Ben if the tenant lets him register apps, §0a; otherwise IT, who makes Ben an owner).
   - **Do:** write down its **Application (client) ID** (an identifier, not a secret). On **its own** enterprise application (**Enterprise applications › QuoteFlow-MCP-Local › Properties**) set **Assignment required?** to **Yes**, **Save**; under **Users and groups** assign **Ben only**. `QuoteFlow-API`'s own "Assignment required" stays as it is (Yes, L-10).
   - **See:** **Authentication** shows the **Mobile and desktop applications** platform with `http://localhost` and **Allow public client flows: No**; **Users and groups** lists Ben alone. Anyone else who tries this client is refused (AADSTS50105); do not test that with a colleague.
   - **If not:** registration refused: §0a (IT does it). The enterprise application is missing: it is created with the registration in the portal; refresh, or search **Enterprise applications** with **Application type: All applications**.
3. **Pre-authorize it on `QuoteFlow-API`** (§3), for `access_as_user`.
   - **See:** **QuoteFlow-API › Expose an API › Authorized client applications** lists the SPA and `QuoteFlow-MCP-Local`.
   - **If not:** you are not an owner of `QuoteFlow-API` on this tenant (§0a): IT adds it.
4. **List it on test only.**
   - **Do:** set `ENTRA_MCP_CLIENT_IDS` to the client id on `quoteflow-test`: portal **App Services › quoteflow-test › Settings › Environment variables › App settings**, add `ENTRA_MCP_CLIENT_IDS` = `<QuoteFlow-MCP-Local client id>`, **Apply**, confirm. Or:
     `az webapp config appsettings set --resource-group rg-ccq-test --name quoteflow-test --settings ENTRA_MCP_CLIENT_IDS=<QuoteFlow-MCP-Local client id>`
     The app restarts. Poll `/api/v1/health` until `status` is `ok` and `time` is after the change.
   - **Check prod has no such setting:** `az webapp config appsettings list --resource-group rg-ccq-prod --name quoteflow-prod --query "[?name=='ENTRA_MCP_CLIENT_IDS']" -o tsv` prints nothing (or an empty value).
   - **See:** health ok on the same `version`; prod's list empty.
   - **If not:** health does not come back in 5 minutes: **Log stream** for the boot error (a malformed value fails `config.ts`), then clear the setting.
   - **Good to know:** **Deploy (test)** deploys code only (`az webapp deploy`), so a merge keeps the setting. A Bicep deploy of `infra/` replaces the app settings with Bicep's and **drops** `ENTRA_MCP_CLIENT_IDS`: the safe direction (assistants are refused again); set it again afterwards if you still want it.
5. **Run the script** from the repo on your laptop (Node 22, `pnpm i` done). In PowerShell:
   ```powershell
   $env:QUOTEFLOW_TEST_URL = 'https://quoteflow-test.azurewebsites.net'
   $env:ENTRA_TENANT_ID = '<tenant id>'
   $env:QUOTEFLOW_MCP_LOCAL_CLIENT_ID = '<QuoteFlow-MCP-Local client id>'
   $env:QUOTEFLOW_API_SCOPE = 'api://<QuoteFlow-API client id>/access_as_user'
   pnpm mcp:signin-check
   ```
   The tenant id and the API's client id are the test App Service's `ENTRA_TENANT_ID` and `ENTRA_API_CLIENT_ID` settings (`06` A9). Open the printed address in a browser (an InPrivate window lets you pick the account), sign in as yourself and complete MFA.
   - **See:** the browser says "QuoteFlow sign-in check: received". The terminal:
     ```
     PASS token request: 200, an access token was issued (kept in memory only)
       iss: https://login.microsoftonline.com/<tenant id>/v2.0
       aud: <QuoteFlow-API client id>          (note it for step 7)
       azp: <QuoteFlow-MCP-Local client id>
       scp: access_as_user                       (no openid or profile: those are Graph's)
       roles: <your app roles on test, with test's role prefix (06 A8a)>
       exp: <about an hour from now, UTC>
     PASS GET /api/v1/me: 200, client.channel agent, client.clientApp is this client, only assistant permissions (holds …)
     PASS POST /api/v1/quotes/drafts/<random>/submit: 403 agent_not_allowed
     PASS POST /api/v1/quotes/CCQ-0000-00000/gates/G1/decisions: 403 agent_not_allowed
     PASS GET /api/v1/quotes/drafts: 403 agent_not_allowed
     CHECK 3 (by hand): … the client id, the time window and the SQL for step 6
     RESULT: PASS (every automatic check)
     ```
     `holds` may list only `quote.create`, `quote.read`, `quote.read.commercialFields`, `roi.read` and `offer.read` (as your roles give them, MCP-06); any other permission fails the check.
   - **If not:** `Refused: …` (exit 2): fix the variable it names. The browser cannot reach `localhost:<port>`: replace `localhost` with `127.0.0.1` in the address bar and press Enter (the script listens on `127.0.0.1`; the code is still redeemed with the `localhost` redirect URI it sent). `FAIL sign-in` or `FAIL token request`: the table below. A `FAIL GET …` line: the table after it. Five minutes without the browser: run it again.
6. **Confirm the audit rows.**
   - **Do:** reach the test database the way `07-fabric-mirroring-setup.md` B4 and B5 do it (a temporary firewall rule for your address on `psql-quoteflow-test-<4 letters>`, then VS Code's PostgreSQL extension as `ccqadmin` with the password from Key Vault's `database-url` secret, not saved), and run the SQL the script printed. **Never paste the password, the connection string or any Key Vault value into the Claude session**; type them only into VS Code's connection dialog. The SQL is:
     ```sql
     begin read only;
     set local role ccq_migrator;  -- makes the migrator RLS policy apply (FORCE ROW LEVEL SECURITY); harmless if the admin login already inherits it
     select at, action, entity, client_app from audit_event
     where client_app = '<QuoteFlow-MCP-Local client id>' and at >= '<the run's start, UTC>' order by at;
     rollback;
     ```
     These columns carry no customer data. `begin read only` makes every write fail (`docs/audit/05-release-runbook.md`, "Getting a SQL session on prod", which applies to test the same way). Afterwards remove the firewall rule and the saved connection (`07` F1).
   - **See:** one `sign_in` row, `entity` `app_user`, `client_app` = the client id. The refused requests write none.
   - **If not:** no rows: check the time (UTC) and the client id; a second run within 8 hours writes no new `sign_in` row (one per user and client per 8 hours, MCP-02). No database access: the Admin audit screen does not show `client_app` yet (a question for Ben, MCP-02); say so in the record and keep the script's PASS lines as the evidence.
7. **Record the result**, with the date: in `03-build-steps.md`, MCP-08's entry, a "Walk-through" line (each PASS or FAIL, the `aud` you saw, any AADSTS code met and what fixed it, and whether you kept or undid the setup); in `11`, mark the public-client point and the loopback port **[verified]** by the run, and note the `aud` of an `api://` scope token (open point 2's first half).

**If the token request is refused** (`FAIL sign-in: Entra answered …` or `FAIL token request: …`, with the AADSTS code). Never change Conditional Access or `QuoteFlow-API`'s "Assignment required".

| Code | Likely cause | Check |
|---|---|---|
| AADSTS65001 | Not consented: the client is not pre-authorized | Step 3 |
| AADSTS90094 | The consent prompt asks for an admin | IT grants admin consent on `QuoteFlow-MCP-Local`'s API permissions (§2 step 4 does the same for the Claude client) |
| AADSTS7000218 | Entra treats the client as confidential | The redirect URI must be under **Mobile and desktop applications**, not Web (§1, the public-client note). Do not turn on public client flows in the session |
| AADSTS50011 | Redirect URI mismatch | Exactly `http://localhost` under Mobile and desktop (the port is ignored; there must be no path) |
| AADSTS50105 | You are not assigned to the client | Step 2: assign Ben on `QuoteFlow-MCP-Local`'s own enterprise app |
| AADSTS700016 | The client id or tenant is wrong | The variables against the registration's Overview |
| AADSTS50076, AADSTS50079 | MFA needed | Complete it in the browser, then run again |
| AADSTS53003 | Blocked by Conditional Access | Stop. Ask IT which policy and why; change nothing |
| AADSTS50148, AADSTS54005 | The verifier did not match, or the code was already used | Run again; if it repeats, stop: it is a script fault, not Entra |

**If the API refuses the token** (a `FAIL GET /api/v1/me` line):
- `401 unknown_client`: `ENTRA_MCP_CLIENT_IDS` is not live on test. Its value must equal the `azp` printed; check the app restarted (health `time`).
- `401 invalid_token`: compare the printed claims with the test settings: `iss` must be `https://login.microsoftonline.com/<tenant>/v2.0` (an `https://sts.windows.net/…` issuer means a v1 token: `QuoteFlow-API`'s manifest must say `requestedAccessTokenVersion: 2`, `06` A2); `aud` must be `ENTRA_API_CLIENT_ID` or `ENTRA_API_AUDIENCE`; `scp` must hold `access_as_user`; `exp` must be in the future.
- `403 no_role`: your account has no QuoteFlow role on test (`06` A8 and A8a).
- `200, client.channel is web`: the client id in `ENTRA_MCP_CLIENT_IDS` is the SPA's, or the wrong registration signed in. `lists permissions an assistant cannot use`: stop, MCP-06 is not running (step 1).
- A refused route answers anything but `403 agent_not_allowed`: **stop** and keep the setting cleared (undo step 1): the agent limit is not holding on test.

**Undo (§5),** in this order, each with its check. Do steps 1 and 2 even if you keep the registration for §6 later; step 3 is your choice.
1. **Clear `ENTRA_MCP_CLIENT_IDS` on test** (delete the setting, or set it empty: `az webapp config appsettings delete --resource-group rg-ccq-test --name quoteflow-test --setting-names ENTRA_MCP_CLIENT_IDS`). Every token from the client is then refused at once on every route. **Check:** after the restart, `pnpm mcp:signin-check` again prints `FAIL GET /api/v1/me: 401 unknown_client` (Entra still issues the token; the API refuses it).
2. **Remove the pre-authorization:** **QuoteFlow-API › Expose an API › Authorized client applications**, `QuoteFlow-MCP-Local`, delete. **Check:** only the SPA is listed.
3. **Delete or disable the registration,** whichever you prefer:
   - **Delete** (**App registrations › QuoteFlow-MCP-Local › Delete**): the enterprise app, with its assignment and "Assignment required", goes with it. It stays under **Deleted applications** for 30 days, where it can be restored; after that the client id is gone. **Check:** the client is not listed under App registrations.
   - **Disable** (**Enterprise applications › QuoteFlow-MCP-Local › Properties › Enabled for users to sign-in?** **No**): the registration, its client id, its API permissions and the Ben-only assignment stay, ready for a later run. **Check:** a sign-in attempt is refused (AADSTS7000112, the application is disabled).
- **Nothing to revoke:** the token lived only in the script's memory and expires on its own (60 to 90 minutes).
- **The browser's history** keeps the loopback address with its authorization `code`. The code is single-use, already redeemed and short-lived, so the risk is low; clear that history entry if you like.
- **The audit rows stay:** `audit_event` is append-only (rule 3), and that is intended.
- If you added a database firewall rule in step 6, remove it (`07` F1).

## 6. After §5: `QuoteFlow-MCP-Claude` and Claude's connector (once MCP-07 is on test)

The same format. It uses MCP-07's names: the route `POST /mcp`, the settings `MCP_RESOURCE_URL`, `MCP_OAUTH_SCOPES` and `MCP_RATE_LIMIT_MAX`, the metadata at `/.well-known/oauth-protected-resource/mcp`, the audit action `tool_call`, and `packages/mcp/README.md`, "Hosted (Claude custom connector)".

1. **Before you start.**
   - **Do:** check that:
     - **the written D-MCP (b) record is in `04`**: §6 sends real test data (production Salesforce data, D-23) to Anthropic's cloud for the first time; the verbal approval covers §5 only (default, for Ben to confirm);
     - §5 passed, and §0 still holds (step 1 of §5);
     - test's `/api/v1/health` `version` contains MCP-07's merge (`git merge-base --is-ancestor <MCP-07 merge sha> <version>`);
     - `curl -s https://quoteflow-test.azurewebsites.net/.well-known/oauth-protected-resource/mcp`, `curl -s https://quoteflow-test.azurewebsites.net/.well-known/oauth-protected-resource` and `curl -si -X POST https://quoteflow-test.azurewebsites.net/mcp`.
   - **See:** both metadata paths return the same body, with `resource` = `https://quoteflow-test.azurewebsites.net/mcp`, one `authorization_servers` entry (`https://login.microsoftonline.com/<tenant>/v2.0`) and `scopes_supported` with `api://<QuoteFlow-API client id>/access_as_user`. `POST /mcp` without a token answers **401** with a `WWW-Authenticate` header naming `resource_metadata` (a `scope` there is optional).
   - **If not, stop:** no written record: wait. Metadata missing or different: MCP-07 is not deployed, or `MCP_RESOURCE_URL` / `MCP_OAUTH_SCOPES` is set to something else on test.
2. **The identifier URI** (open point 1, `11`).
   - **Do:** first **QuoteFlow-API › Manifest** and write down `api.requestedAccessTokenVersion` (`accessTokenAcceptedVersion` in the older manifest view). `06` A2 set it to `2`, and the API accepts only the v2 issuer, so the web app's working sign-in on test implies `2`. Then option A: in the manifest's `identifierUris`, keep `api://<client id>` and add `https://quoteflow-test.azurewebsites.net/mcp`, **Save**.
   - **See:** both URIs under **Expose an API**. `QuoteFlow-API` is shared with prod: this adds a second name for the same API; existing tokens and their `aud` do not change, and prod's empty client list still refuses every assistant (§0 holds, step 1).
   - **If not, stop:** Entra refuses the URI because `azurewebsites.net` is not a verified domain of the tenant: option B (a custom domain on test, IT DNS work and a certificate) is a separate request; set `MCP_RESOURCE_URL` only once that domain exists. **[unverified]** The portal asks for v2 tokens and the value is `null` or `1`: stop, because changing it changes the tokens the web app gets on test **and prod** (a separate decision, with `entra.ts`'s issuer and audience checked against v2 first).
3. **Create `QuoteFlow-MCP-Claude`** as §2 says (steps 1 to 6): redirect `https://claude.ai/api/mcp/auth_callback`; a **6-month** secret handed to Ben through a secure channel and **typed only into Claude** (step 6), never the repo, a chat, a ticket or this checklist; on **its own** enterprise app **Assignment required: Yes**, the pilot users only (Ben first). `QuoteFlow-API`'s setting stays as it is.
   - **See:** the Web platform with that one redirect URI; one secret with its expiry date (note the date, not the value); the assignment lists the pilot users.
4. **Pre-authorize it** on `QuoteFlow-API` (§3). **See:** it is listed with the SPA.
5. **List it on test:** `ENTRA_MCP_CLIENT_IDS=<local id>,<claude id>` (or the Claude id alone if §5 was undone), as §5 step 4. Prod: nothing; check it as there. **See:** health ok after the restart.
6. **Add the connector in Claude**, exactly as `packages/mcp/README.md`, "Hosted (Claude custom connector)" says. The URL is `https://quoteflow-test.azurewebsites.net/mcp` (or `MCP_RESOURCE_URL`), with **"Your own OAuth client"**: `QuoteFlow-MCP-Claude`'s client id and secret.
   - **Team or Enterprise plan:** the organization's **Owner** adds it under **Organization settings › Connectors › Add › Custom › Web**, sign-in method **OAuth**, **Your own OAuth client**; then Ben connects and signs in.
   - **Individual plan:** **Customize › Connectors › + Add › Add custom connector**.
   - **See:** Entra's sign-in page, then the connector shows as connected with QuoteFlow's tools.
7. **Use it once.** In a new chat, ask Claude to call `get_instructions`, then `find_opportunity` for an opportunity you know, then to start a draft for it.
   - **See:** the tools run as you; each call writes a `tool_call` audit row with `client_app` = the Claude client id (§5 step 6's SQL with the Claude client id; also the `sign_in` row and the rows of the routes each tool called); the draft is in QuoteFlow with "Filled by your assistant" marks; the figures Claude shows are the ones you see for that opportunity in QuoteFlow (an assistant reads what its user reads).
8. **Record** in `11`, with the date, the four open points' answers: the identifier URI that worked; the token's `aud` (if `/mcp` accepted the token, it was one `entra.ts` accepts; a `401 invalid_token` on `aud` means it was the MCP URL: open point 2, a code change); whether Claude sent `resource` (AADSTS9010010 answers it); the scope prefix that worked (and `MCP_OAUTH_SCOPES` if it had to change). Record the run in `03`, MCP-08's "Walk-through" line.

**If it fails:**
- **AADSTS9010010** (the resource and the scope do not match): Claude sent `resource` = the MCP URL with an `api://` scope. Set `MCP_OAUTH_SCOPES` on test to `https://quoteflow-test.azurewebsites.net/mcp/access_as_user` (the scope with the MCP URL's prefix, open point 3), restart, reconnect.
- **AADSTS50011** (redirect mismatch): the Web redirect URI must be exactly `https://claude.ai/api/mcp/auth_callback`.
- **401 from `/mcp` with `unknown_client`**: the Claude client id is not in `ENTRA_MCP_CLIENT_IDS` on test.
- **403 `mcp_assistants_only`**: a web app token reached `/mcp`; the connector is not using `QuoteFlow-MCP-Claude`.
- **429**: the per-user limit (`MCP_RATE_LIMIT_MAX`, 60 tool calls a minute by default); wait a minute.
- The AADSTS table under §5 applies too (consent, assignment, Conditional Access).

**Undo (§6),** each with its check:
1. **Discard the test draft** Claude created in step 7: Ben, in the QuoteFlow web app (an assistant cannot discard). **Check:** it is gone from your drafts.
2. **Remove the connector** in Claude (the Owner, for an organization connector). **Check:** it is not listed under Connectors.
3. **Remove the Claude id from `ENTRA_MCP_CLIENT_IDS`** on test (§5 undo step 1). **Check:** `POST /mcp` with Claude's token would now be refused; the metadata and the 401 without a token are unchanged.
4. **Clear `MCP_OAUTH_SCOPES` on test** if you set it (the AADSTS9010010 fallback): delete the setting. **Check:** after the restart, `curl -s https://quoteflow-test.azurewebsites.net/.well-known/oauth-protected-resource/mcp` lists `api://<QuoteFlow-API client id>/access_as_user` in `scopes_supported` again.
5. **Delete the client secret** (**Certificates & secrets**), then the registration, or disable sign-in for it (§5 undo step 3; a deleted registration takes the pilot assignment with it). **Check:** no secret is listed; the registration is gone or disabled.
6. **Remove the extra Application ID URI** from `QuoteFlow-API`'s `identifierUris` (keep `api://<client id>`). **Check:** **Expose an API** shows `api://<client id>` only.
- **The audit rows stay** (`tool_call`, `sign_in` and the rows of the routes the tools called): `audit_event` is append-only (rule 3), and that is intended.
- **The browser's history** keeps Claude's callback address with its authorization `code`: single-use, already redeemed and short-lived, so the risk is low; clear that entry if you like.

## Why this is safe (for IT's review)

- **Delegated only.** The assistant never has its own access; it acts as the user, with the user's roles and data scope (row-level security), and is audited as the user, marked with the client app.
- **No decisions.** The API refuses agent requests on every route not on an explicit allow-list (drafts, Salesforce lookup and reads). Submitting a draft, gate decisions, outcomes, overrides and config are not on it. The API knows a request is an agent's from the token's client (`azp`), so this holds wherever the token is sent.
- **Sees what the user sees, nothing more.** An assistant's request reads exactly what the same user reads in the web app, figures included (decided by Ben on 2026-12-09; Oliver Kade and Brennan Paul aware; MCP-01's figure stripping superseded). It can never read more: the same roles, row-level security and ten allow-listed read routes apply, and Finance's assistant sees what Finance sees.
- **Same sign-in rules.** "Assignment required" stays on, so only people in a `SG-CCQ-*` group can get a token. Conditional Access policies that apply to `QuoteFlow-API` apply here too **[unverified: confirm no policy blocks sign-in from Claude's servers]**.
- **Easy to switch off:** remove a client id from the app setting, or delete the client registration.
