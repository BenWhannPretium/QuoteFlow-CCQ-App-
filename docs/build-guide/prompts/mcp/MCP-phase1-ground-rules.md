# MCP-06 to MCP-08 · Ground rules for every Phase 1 build session (read first)

Each Phase 1 prompt says "Follow `MCP-phase1-ground-rules.md`". Read this file in full before you plan. Where a prompt and this file disagree, the prompt wins for its own step.

These steps build **Phase 1** of [`docs/build-guide/11-mcp-agents-plan.md`](../../11-mcp-agents-plan.md) up to, but **not including**, the live Entra sign-in: the server-side hardening the Phase 0 reviews found, the hosted `/mcp` route that Claude's custom connector calls, and the kit Ben uses to walk through the first real sign-in by hand. **No builder signs in to Entra, changes Entra, changes Azure, sets an app setting on any environment, or touches test or prod data.** The steps, their order and their "Done when" lists are in `03-build-steps.md` → "AI assistants over MCP: Phase 1 (MCP-06 to MCP-08)".

## Reuse the FB-45 to FB-47 rules

Read [`../feedback/FB-45-to-47-ground-rules.md`](../feedback/FB-45-to-47-ground-rules.md) and follow these sections of it **as written**:
- **While you build**;
- **Migrations: number, timestamp, upgrade path**;
- **Working on this machine** (Node 22, your own Postgres and ports, long paths, the full suite once, the known `.xlsx` flake, Windows text, Git);
- **Shared append-only files**.

**Ignore** its "Who does what", "Before you start", "Close-out" and "Your final reply" sections: this file replaces them. Its facts about which FB steps are in flight are its own; the repo facts below are current for these steps.

## Who does what
- **You build one step and open one draft PR** on the branch your prompt names. You do not merge it and do not mark it ready.
- **The orchestrator** ([`ORCHESTRATOR-MCP-PHASE1.md`](ORCHESTRATOR-MCP-PHASE1.md)) usually starts you, reviews your PR, and may send you review findings or a request to rebase. Do what it asks on your own branch.
- **Ben merges, and CI is between you and Ben.** When he messages you about a failing check, fix it on your branch and reply with the new head sha. The orchestrator does not relay CI failures unless Ben asks it to.
- **MCP-07 and MCP-08 run at the same time**, in separate worktrees. Never touch another session's branch, worktree, database or ports. Never use bare `git stash`. Force-push only your own branch, only after a rebase (`--force-with-lease`).
- Other sessions of Ben's merge fixes to `main` while you work, and the FB-45 to FB-47 builders may be running too (they use Postgres 5481 to 5483 and E2E ports 3320 to 3341). Commits you did not expect are normal: rebase onto them; never edit, close, merge or push to a pull request that is not yours.

## Before you start
- **Start from the latest `origin/main`:** `git fetch origin && git switch -c <branch> origin/main`.
- **Read:**
  - `CLAUDE.md` (rules 1 to 12);
  - `docs/build-guide/11-mcp-agents-plan.md` in full, especially "How it fits together", "Phase 1: what to build" and "Claude's custom connector";
  - `docs/build-guide/12-mcp-entra-it-request.md` in full;
  - `docs/build-guide/01-architecture.md` §3.5 (the agent channel);
  - your step's section in `03-build-steps.md`, and the Phase 0 entries there (MCP-01 to MCP-05: what was built, and every deviation).
- **The decision.** D-MCP (`04-decisions-and-risks.md` §2): (a) **Claude** first; (b) Claude may see QuoteFlow data **on test**, approved **verbally** on 2026-12-09 by IT and D&A, with the written record to follow; **prod is not approved**; (c) settled. So you build for **test**, and everything you build must be safe on prod as it stands: prod's `ENTRA_MCP_CLIENT_IDS` stays empty, which refuses every assistant's token only on a build with MCP-01, or stopped (`12` §0) (on 2026-12-09 prod still ran `c471243c`, which does not read `azp`). Never write that prod refuses assistants without that condition, and write nothing that says prod is approved. Ben's local proof (`12` §5) may run on the verbal approval; the Claude connector (`12` §6) waits for the written record (default, for Ben to confirm).
- **Verify before you build.** Every "What the code does today" note was read from `main` at `53a83b2b` on 2026-12-09 by someone who did not run the app. Re-read every file you change. If the code differs, follow the code and record the difference as a deviation. A note marked **[unverified]** is a question, not a fact.

## Rules specific to these steps
- **The assistant sees what its user sees; only actions are limited** (D-MCP, Ben, 2026-12-09; IT and D&A aware). Through MCP an assistant reads exactly what the same user reads in the web app, figures included; MCP-01's read stripping is superseded (MCP-06 removes it). No step may add a field, figure or file an assistant is hidden from, and no review may ask for one. Opening more read routes and tools (the direction: the MCP server mirrors the app's read surface over time) is a later step, not Phase 1.
- **AI never decides (rule 9).** No tool, route change or test may let an agent request submit or discard a draft, decide a gate, record an outcome, apply an override, change config or export. **The agent allow-list (`agentAllowed`) does not change in Phase 1.** `/mcp` and `/.well-known/…` are not `/api` routes and are not on it; the tools behind `/mcp` reach only the ten routes MCP-01 opened.
- **The agent marker comes from the identity, never from the route.** Code that decides "is this an assistant?" reads `actor.channel`, nothing else. Arriving at `/mcp` does not make a request an assistant's; the token's `azp` does.
- **Nothing in Entra or Azure, and no environment settings.** You may describe an Entra or Azure change in a doc or checklist for Ben. You may not make one, run `az` against any subscription, set `ENTRA_MCP_CLIENT_IDS` (or any setting) on test or prod, deploy, or start or stop an App Service. Every new setting you add is **optional, with a safe default**, and is **not** added to `infra/` or any workflow.
- **No real sign-in, no real token, no real data.** Tests mint their own tokens with the repo's test key set (`apps/api/src/auth/test-jwt.ts`, the `entraKeySet` dependency of `buildApp`) and run against the synthetic seed (`pnpm db:seed --synthetic`). No builder runs anything against `quoteflow-test.azurewebsites.net` (the orchestrator's unauthenticated health and metadata reads are its own; Ben runs the rest). Reading Microsoft's or Anthropic's **public** documentation pages, and the tenant's public OIDC discovery document (a plain GET, no credentials), is allowed; record what you read and the date.
- **Secrets.** No client secret, token, refresh token or authorization code in the repository, a test fixture, a log line, a PR or your reply. The Claude connector's client secret is entered once in Claude by Ben and is never written anywhere in the repo (`12` §2). Tokens are never logged: check every new log line.
- **The caller's token never leaves the API process.** The hosted route passes it only to the API's own routes in process; it is never sent to another host.
- **Synthetic only, and provably so.** No fixture, demo file, prompt text or screenshot may hold a real customer, opportunity, person, price or drawing.
- **New dependencies:** one is allowed, in MCP-07 only: `@modelcontextprotocol/sdk` `1.32.2` (MIT, already in `packages/mcp`) becomes a **runtime** dependency of the deployed API, in `apps/api`'s `dependencies` so `scripts/package-azure.sh` ships it (or bundled by tsup; MCP-07 says which and proves the packaged API boots). `@ccq/mcp` goes in `apps/api`'s `devDependencies` and is bundled like the other workspace packages. Anything else new needs a line in the PR saying why, pinned exactly, with its licence (MIT or Apache-2.0).
- **Names.** "Claude" (the assistant product, D-MCP (a)) may appear in docs and connector instructions. No AI **model** name in code, comments, docs, test names or PR text. No real person's name or email in code, fixtures or tests; in docs, only names already in the build guide.
- **Contact no one.** Questions are text in your PR for Ben.

## Repo facts on 2026-12-09 (`main` at `53a83b2b`)
- **Migrations:** the last is `0072_mcp_field_provenance.sql`; the largest `when` ever merged is **1795150000023**. The FB-45 to FB-47 prompts (merged in PR #170) claim `0073` to `0075` when they are built. Only MCP-07 adds a migration; its number is a starting point: recompute from `origin/main` (FB ground rules, "Migrations").
- **`@modelcontextprotocol/sdk` is 1.32.2** (MCP-03), MIT. `packages/mcp` depends on `@ccq/contracts` and the SDK only.
- **`ENTRA_MCP_CLIENT_IDS` is empty on every environment** and is not in `infra/`. No MCP client registration exists in Entra.
- **`12` §0** (rewritten by PR #171, merged 2026-12-09): before any client registration, the `azp` check must be live on test (done 2026-12-08) and prod must either run a build containing MCP-01 or be stopped (on 2026-12-09 prod still ran `c471243c`, before MCP-01, and holds the production Salesforce sync); it also says how to restart a stopped prod safely. Do not edit its lines.
- **The test site** is `https://quoteflow-test.azurewebsites.net` (resource group `rg-ccq-test`, app `quoteflow-test`); `APP_BASE_URL` is set to it.

## Close-out (do this last, in the same PR)
1. **Tick your own step** in `03-build-steps.md` → "AI assistants over MCP: Phase 1": set its heading to `**Built <YYYY-MM-DD> (in PR [#n](url))**`, tick its "Done when" boxes, and add **"Built <date>. Notes and deviations:"** under your step only (the migration or "none", deviations, provisional values, what was cut, what waits on whom, tests changed because behaviour changed, what you verified locally and on CI). MCP-07 and MCP-08 both edit this file: on a rebase conflict, keep both sides.
2. **Update the plan** (`11-mcp-agents-plan.md`): change **[unverified]** to **[verified]** where your step checked a claim, and correct anything your build proved wrong. Do not rewrite other parts of it.
3. Update the topical docs your change touches: `01-architecture.md` §3.5; `docs/audit/08-threat-model.md` (a new boundary, MCP-07); `docs/security/route-inventory.md` and `docs/data-dictionary.md` (generated: run their commands); `packages/mcp/README.md` (MCP-06, MCP-07); `12-mcp-entra-it-request.md` (MCP-08 only).
4. **Questions for Ben**, drafted in the PR description. Send nothing to anyone.

## Your final reply (use this shape, nothing longer)
```
STEP: MCP-0<n>   PR: <url>   branch: <name>   head: <sha>
STATE: draft PR open | blocked (<why>)
MIGRATION: <number, when> | none        UPGRADE CHECK: <what you ran, result>
LOCAL VERIFY: <commands run, pass/fail, anything not run and why>
CI: <status at the time you stopped>
AGENT ALLOW-LIST: unchanged | <what changed: this is a reject unless the prompt allowed it>
ENTRA / AZURE: nothing changed (anything you would ask Ben to change is under WAITING ON)
UNVERIFIED: <each [unverified] point your step owns: settled how, or still open>
DEVIATIONS: <each one line>
CUT: <what the prompt asked for that you did not build, and why>
WAITING ON: <who, what>
FILES OUTSIDE YOUR LANE: <path and why> | none
```
