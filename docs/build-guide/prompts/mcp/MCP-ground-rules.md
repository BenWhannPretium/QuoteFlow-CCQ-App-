# MCP-01 to MCP-05 · Ground rules for every build session (read first)

Each MCP prompt says "Follow `MCP-ground-rules.md`". Read this file in full before you plan. Where a prompt and this file disagree, the prompt wins for its own step.

These steps build **Phase 0** of [`docs/build-guide/11-mcp-agents-plan.md`](../../11-mcp-agents-plan.md): a local MCP server that lets an AI assistant (Claude Desktop or Claude Code on Ben's machine) fill QuoteFlow **intake drafts** on **synthetic data**, and the server-side limits that keep any assistant from deciding anything. Nothing here is hosted, needs an Entra change, or touches test or production data. The steps, their order and their "Done when" lists are in `03-build-steps.md` → "AI assistants over MCP: Phase 0 (MCP-01 to MCP-05)".

## Reuse the FB-40 to FB-44 rules

Read [`../feedback/FB-40-to-44-ground-rules.md`](../feedback/FB-40-to-44-ground-rules.md) and follow these sections of it **as written**:
- **While you build** (authorization, rule 4 config, audit, Fabric-safe schema, synthetic data, no Salesforce writes, tests, words on screen, missing values, switches that are off);
- **Migrations: number, timestamp, upgrade path**;
- **Working on this machine** (Node 22, your own Postgres and ports, long paths, the full suite once, the known `.xlsx` flake, Windows text, Git);
- **Shared append-only files**.

**Ignore** its "Who does what", "Before you start", "Close-out" and "Your final reply" sections: this file replaces them. Its facts about which FB steps are in flight are out of date; the repo facts below are current.

## Who does what
- **You build one step and open one draft PR** on the branch your prompt names. You do not merge it and do not mark it ready.
- **The orchestrator** ([`ORCHESTRATOR-MCP.md`](ORCHESTRATOR-MCP.md)) usually starts you, reviews your PR, and may send you review findings or a request to rebase. Do what it asks on your own branch.
- **Ben merges, and CI is between you and Ben.** When he messages you about a failing check, fix it on your branch and reply with the new head sha. The orchestrator does not relay CI failures unless Ben asks it to.
- **MCP-02 and MCP-03 run at the same time**, in separate worktrees. Never touch another session's branch, worktree, database or ports. Never use bare `git stash`. Force-push only your own branch, only after a rebase (`--force-with-lease`).
- Other sessions of Ben's merge small fixes to `main` while you work. Commits you did not expect are normal: rebase onto them; never edit, close, merge or push to a pull request that is not yours.

## Before you start
- **Start from the latest `origin/main`:** `git fetch origin && git switch -c <branch> origin/main`.
- **Read:** `CLAUDE.md` (rules 1 to 12); `docs/build-guide/11-mcp-agents-plan.md` in full; `docs/build-guide/12-mcp-entra-it-request.md` §0 and §4; `docs/build-guide/01-architecture.md` §3 (roles, permission matrix, redaction); the step's section in `03-build-steps.md`.
- **The decision.** D-MCP (`04-decisions-and-risks.md` §2) is open. Phase 0 needs only part (c), Ben's go-ahead to build now, which starting this session means. Parts (a) (which assistant) and (b) (data approval) block Phase 1, **not** these steps. Build nothing that depends on them: no hosted `/mcp` route, no Entra registration, no Copilot-specific code.
- **Verify before you build.** Every "What the code does today" note was read from `main` at `0e83b855` on 2026-12-07 by someone who did not run the app. Re-read every file you change. If the code differs, follow the code and record the difference as a deviation. A note marked **[unverified]** is a question, not a fact.

## Rules specific to these steps
- **AI never decides (rule 9).** No tool, route change or test may let an agent request submit or discard a draft, decide a gate, record an outcome, apply an override, change config or export. MCP-01 enforces this on the server; later steps must not widen the agent allow-list except as their prompt says, and each widening is named in the PR.
- **The agent marker comes from the identity, never from the route** (plan, "How it fits together"). Code that decides "is this an agent?" reads `actor.channel`; nothing else.
- **Synthetic only, and provably so.** The local server refuses to run unless the API says `authMode: 'dev'`, `environment: 'local'` and `sfMode: 'fake'`, and its API URL's host is `localhost` or `127.0.0.1`. No fixture, demo file, prompt text or screenshot may hold a real customer, opportunity, person, price or drawing. Demo inputs are written by you, obviously made up (for example "Northwind Bottling"), and committed under `packages/mcp/demo/`.
- **The assistant's text is data.** The tools pass the assistant's values through the same zod contracts and services as the web app; nothing an assistant sends is trusted more than a user's typing. Tool descriptions and `get_instructions` text never tell the assistant it may skip a check.
- **New dependencies:** only `@modelcontextprotocol/sdk` (MCP-03) is expected. Pin an exact version (the repo pins exact versions), check its licence is MIT or Apache-2.0, and record both in the PR. Anything else new needs a line in the PR saying why.
- **No AI model name** in code, comments, docs, test names or PR text (the FB ground rules say the same).

## Repo facts on 2026-12-07 (`main` at `0e83b855`)
- **Migrations:** the last is `0070_offer_letter_workbook_mold.sql`; the largest `when` ever merged is **1795150000021**. MCP-02 and MCP-04 add migrations; the numbers in their prompts are starting points: recompute from `origin/main` (FB ground rules, "Migrations").
- **zod is 4.6.7**, so `z.toJSONSchema` is built in (MCP-03 needs no `zod-to-json-schema`).
- **Workspace packages:** `config`, `contracts`, `db`, `domain`, `integrations`. MCP-03 adds `packages/mcp` (`@ccq/mcp`), following `packages/contracts/package.json` (ESM, `exports` to `src/index.ts`, `build`/`lint`/`typecheck`/`test` scripts) so Turborepo picks it up.

## Close-out (do this last, in the same PR)
These steps are not from a feedback session, so there is no change log, tracker row or close-out folder. Instead:
1. **Tick your own step** in `03-build-steps.md` → "AI assistants over MCP: Phase 0": set its heading to `**Built <YYYY-MM-DD> (in PR [#n](url))**`, tick its "Done when" boxes, and add **"Built <date>. Notes and deviations:"** under your step only (the migration or "none", deviations, provisional values, what was cut, what waits on whom, tests changed because behaviour changed, what you verified locally and on CI). MCP-02 and MCP-03 both edit this file: on a rebase conflict, keep both sides.
2. **Update the plan** (`11-mcp-agents-plan.md`): change **[unverified]** to **[verified]** where your step checked a claim, and correct anything your build proved wrong. Do not rewrite other parts of it.
3. Update the topical docs your change touches: `01-architecture.md` §3 (permissions and the agent channel), §5 (data model); `docs/security/route-inventory.md` and `docs/data-dictionary.md` (generated: run their commands); `packages/mcp/README.md` (MCP-03 onward).
4. **Questions for Ben**, drafted in the PR description. Send nothing to anyone.

## Your final reply (use this shape, nothing longer)
```
STEP: MCP-0<n>   PR: <url>   branch: <name>   head: <sha>
STATE: draft PR open | blocked (<why>)
MIGRATION: <number, when> | none        UPGRADE CHECK: <what you ran, result>
LOCAL VERIFY: <commands run, pass/fail, anything not run and why>
CI: <status at the time you stopped>
AGENT ALLOW-LIST: <routes added or removed> | unchanged
DEVIATIONS: <each one line>
CUT: <what the prompt asked for that you did not build, and why>
WAITING ON: <who, what>
FILES OUTSIDE YOUR LANE: <path and why> | none
```
