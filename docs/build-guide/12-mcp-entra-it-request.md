# 12 · Entra for AI assistants (MCP): what IT sets up

**For:** Vincent Brown (IT). **From:** Ben. **Written:** 2026-12-07. **Time:** about 15 minutes in the Entra admin center. **Plan:** [`11-mcp-agents-plan.md`](11-mcp-agents-plan.md). **Not urgent:** Phase 0 runs on Ben's machine with no Entra change; this unblocks Phase 1 (the test environment).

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
| Owners | Ben |

<details>
<summary>Step-by-step</summary>

1. **App registrations**, **New registration**. Name `QuoteFlow-MCP-Local`, **Accounts in this organizational directory only**. Leave the redirect URI empty. **Register**.
2. **Authentication**, **Add a platform**, **Mobile and desktop applications**, custom redirect URI `http://localhost`, **Configure**. Leave **Allow public client flows** at **No**.
3. **API permissions**, **Add a permission**, **APIs my organization uses**, **QuoteFlow-API**, **Delegated**, tick `access_as_user`, **Add permissions**. Then **Add a permission**, **Microsoft Graph**, **Delegated**, tick `openid`, `profile`, `offline_access`.
4. **Owners**, **Add owners**, Ben.

</details>

## 2. `QuoteFlow-MCP-Claude` (for Claude's custom connector)

A confidential client: Claude's servers run the sign-in and keep the user's token.

| Setting | Value |
|---|---|
| Name | `QuoteFlow-MCP-Claude` |
| Supported account types | Single tenant |
| Platform | **Web**, redirect URI: **Claude's connector callback URL** (Ben sends the exact value before the session; expected `https://claude.ai/api/mcp/auth_callback` **[unverified]**) |
| Client secret | One, **6 months**, description `claude-connector`. Give it to Ben through a secure channel; it is entered once in Claude's connector settings and is never stored in the repository |
| API permissions (delegated) | `QuoteFlow-API` → `access_as_user`; Microsoft Graph `openid`, `profile`, `offline_access` |
| Owners | Ben |

<details>
<summary>Step-by-step</summary>

1. **New registration**, name `QuoteFlow-MCP-Claude`, single tenant, **Register**.
2. **Authentication**, **Add a platform**, **Web**, the callback URL from Ben, **Configure**. Leave both implicit-grant boxes unticked.
3. **Certificates & secrets**, **New client secret**, `claude-connector`, **6 months**, **Add**. Copy the **Value** now (it is shown once) and send it to Ben securely.
4. **API permissions** as in step 1.3. If the tenant asks for admin consent on any row, select **Grant admin consent for Pretium**.
5. **Owners**, add Ben.

</details>

A Copilot / Cowork registration (`QuoteFlow-MCP-Copilot`) follows the same pattern once that client is chosen; its callback URL comes from Microsoft's MCP connector setup **[unverified]**.

## 3. Pre-authorize the new clients on `QuoteFlow-API` (Ben, as owner)

Users are then not asked to consent to QuoteFlow, as with the web app (A7 step 1).

**QuoteFlow-API**, **Expose an API**, **Add a client application**, paste the client id of `QuoteFlow-MCP-Local`, tick `access_as_user`, **Add application**. Repeat for `QuoteFlow-MCP-Claude`.

**Check:** **Authorized client applications** lists the SPA and the new clients.

## 4. What Ben sends back to the repo (not IT)

- The new client ids go into an app setting on test (`ENTRA_MCP_CLIENT_IDS`, comma-separated, empty by default; built in MCP-01 **[verified]**). The API then treats a token from these clients as an **agent** request on every route, whether it comes through `/mcp` or straight to `/api/v1`, and records which client in `audit_event.client_app`.
- Test and prod share `QuoteFlow-API` (decided 2026-11-02) **[verified]**, so these registrations will serve prod too, and prod needs **no further Entra change**. Prod stays off until D-MCP is decided (`04-decisions-and-risks.md`): its app setting stays empty, so while prod runs a build with the client check (or is stopped, §0) it refuses every MCP client's token on every route. Opening prod later is setting that value on the prod App Service.

## Why this is safe (for IT's review)

- **Delegated only.** The assistant never has its own access; it acts as the user, with the user's roles and data scope (row-level security), and is audited as the user, marked with the client app.
- **No decisions.** The API refuses agent requests on every route not on an explicit allow-list (drafts, Salesforce lookup and reads). Submitting a draft, gate decisions, outcomes, overrides and config are not on it. The API knows a request is an agent's from the token's client (`azp`), so this holds wherever the token is sent.
- **Sees what the user sees, nothing more.** An assistant's request reads exactly what the same user reads in the web app, figures included (decided by Ben on 2026-12-09; Oliver Kade and Brennan Paul aware; MCP-01's figure stripping superseded). It can never read more: the same roles, row-level security and ten allow-listed read routes apply, and Finance's assistant sees what Finance sees.
- **Same sign-in rules.** "Assignment required" stays on, so only people in a `SG-CCQ-*` group can get a token. Conditional Access policies that apply to `QuoteFlow-API` apply here too **[unverified: confirm no policy blocks sign-in from Claude's servers]**.
- **Easy to switch off:** remove a client id from the app setting, or delete the client registration.
