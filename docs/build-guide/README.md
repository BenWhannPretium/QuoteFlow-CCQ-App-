# QuoteFlow (CCQ App): Build Guide

**Commercial Capital Quoting web app · Embedded Intelligence build · MVP due Fri 2026-11-13**
Builder: Ben Whann · Requirements and product owner (interim): Bailey Schmitt · Workflow coordination: Tre Curry · Sponsor: Darren Miller · Asana: REQ-8815

## What we're building (one paragraph)
QuoteFlow replaces the legacy ERF application for new-business quotes that need engineering and/or capital. It gives every quote one governed record, linked to its Salesforce opportunity. A KAM completes a short guided intake (Sales-knowable fields only). A sales leader qualifies it, and the upfront engineering lead works it from a prioritized, aged queue. Engineering records the solution and capacity evidence. Pricing records the price approval, an approver releases the proposition, and the KAM records the customer outcome with a reason, then commits and hands off the win (Stage 6, added in B-26). Everything is role-scoped, enforced on the server, and audited, and everything still under business decision is configuration rather than code.

## Read in this order
| File | What's in it |
|---|---|
| [`../../CLAUDE.md`](../../CLAUDE.md) | Standing context and non-negotiable rules for every Claude Code session |
| [`01-architecture.md`](01-architecture.md) | Azure architecture, repo layout, roles and permission matrix, workflow engine, data model, integrations, security, environments |
| [`02-schedule-and-meetings.md`](02-schedule-and-meetings.md) | **Who to involve and when**: people directory, dated meetings with agendas and decisions, day-by-day calendar, cut lines, IT tickets to file today |
| [`03-build-steps.md`](03-build-steps.md) | 25 ordered build steps (B-00…B-24) plus three added steps (B-25 design refresh, B-26 demo feedback and future-state alignment, B-27 Fabric data landing) with people, dates and acceptance checklists |
| [`prompts/`](prompts/) | One detailed Claude Code starter prompt per build step |
| **User feedback updates** (added 2026-11-05) | `03-build-steps.md` → "User feedback updates" (FB-01 to FB-10: readiness, run order, model and effort per step, change-log procedure), prompts in [`prompts/feedback/`](prompts/feedback/), decisions in `04` §2a, inputs in [`feedback/inputs/`](feedback/inputs/), record in [`feedback-change-log.md`](feedback-change-log.md) |
| **Walkthrough updates** (added 2026-11-13) | `03-build-steps.md` → "Walkthrough updates" (FB-15 to FB-19 from the Nov 13 walkthrough: triage, run order, actions outside the code), prompts in [`prompts/feedback/`](prompts/feedback/), the feedback record in [`feedback/inputs/walkthrough-2026-11-13.md`](feedback/inputs/walkthrough-2026-11-13.md) |
| **Offer letter** (added 2026-11-16) | `03-build-steps.md` → "Offer letter (FB-20)": generate the customer quote document after Final Review (F-070); prompt in [`prompts/feedback/FB-20-offer-letter.md`](prompts/feedback/FB-20-offer-letter.md) |
| **Nov 19 feedback** (added 2026-11-19) | `03-build-steps.md` → "Nov 19 feedback (FB-28 to FB-33)": the release guard, Salesforce write-back (P0), Engineering and Capacity apart, commercial terms governance, less double entry and words on screen; prompts in [`prompts/feedback/`](prompts/feedback/), the orchestrator that runs them in [`prompts/feedback/ORCHESTRATOR-FB-28-to-33.md`](prompts/feedback/ORCHESTRATOR-FB-28-to-33.md), the record in [`feedback/inputs/feedback-2026-11-19.md`](feedback/inputs/feedback-2026-11-19.md) |
| **Dec 1 feedback** (added 2026-12-01) | `03-build-steps.md` → "Dec 1 feedback (FB-34 to FB-36)": outcome and intake fields (competitor lost to, end user and distributor or filler, a channel-conflict check that starts off), the hand-off roles (NPI hand-off lead, CSR lead, CSR), and Commit & Hand Off with NPI review, CSR assignment and the next-step line; prompts in [`prompts/feedback/`](prompts/feedback/), the orchestrator that runs them in [`prompts/feedback/ORCHESTRATOR-FB-34-to-36.md`](prompts/feedback/ORCHESTRATOR-FB-34-to-36.md), the record in [`feedback/inputs/feedback-2026-12-01.md`](feedback/inputs/feedback-2026-12-01.md) |
| [`04-decisions-and-risks.md`](04-decisions-and-risks.md) | Locked decisions, open decisions (owner, needed-by date, fallback), PRD v1.1 corrections, risks, sources |
| [`05-path-to-mvp.md`](05-path-to-mvp.md) | **Start here for what's left.** The short version: remaining work, integrations, user feedback by app area, who to meet and what each meeting must produce, in order |
| [`06-azure-entra-setup.md`](06-azure-entra-setup.md) | Step-by-step runbook for the Entra + Azure session (IT / Dev labelled), first deploy, deploying updates, developer permissions, troubleshooting |
| [`07-fabric-mirroring-setup.md`](07-fabric-mirroring-setup.md) | Step-by-step runbook for Fabric mirroring of the test database (B-27, L-8): Fabric settings and workspace, Postgres preparation, creating the mirror, the tie-out, QuoteFlow's deploy and health hooks, troubleshooting. Portal only, no Cloud Shell |
| [`08-prod-azure-it-request.md`](08-prod-azure-it-request.md) | What IT provisions for production (B-22): providers, `rg-ccq-prod`, Owner for Ben, policy and quota checks, alert mailbox, Entra groups. Portal only; prod uses test's public network posture (2026-11-12) |
| [`11-mcp-agents-plan.md`](11-mcp-agents-plan.md) | **Plan (2026-12-07); Phase 0 built; Phase 1 steps written 2026-12-09:** QuoteFlow for AI assistants over MCP (Claude, then Copilot / Cowork). AI fills drafts, never decides; Phase 0 runs locally on synthetic data with no IT change; the tools, the agent route allow-list, field provenance. Decision D-MCP |
| **AI assistants over MCP, Phase 0** (added 2026-12-07) | `03-build-steps.md` → "AI assistants over MCP: Phase 0 (MCP-01 to MCP-05)": the agent limits in the API, the audit client column, the local MCP server, field provenance, the demo kit and skill; prompts, ground rules and the orchestrator that runs them (Ben merges) in [`prompts/mcp/`](prompts/mcp/) |
| **AI assistants over MCP, Phase 1** (added 2026-12-09) | `03-build-steps.md` → "AI assistants over MCP: Phase 1 (MCP-06 to MCP-08)": server-side hardening, the hosted `/mcp` route for Claude's custom connector, and the Entra sign-in proof kit (built, not run); everything up to the live sign-in, which Ben walks through himself. Claude first; test only (D-MCP (b), verbal, 2026-12-09); prompts, ground rules and `ORCHESTRATOR-MCP-PHASE1.md` in [`prompts/mcp/`](prompts/mcp/) |
| [`12-mcp-entra-it-request.md`](12-mcp-entra-it-request.md) | What IT (or Ben, as owner of `QuoteFlow-API`) sets up in Entra for Phase 1: one client app registration per assistant, pre-authorized for `access_as_user`, only after the API's client (`azp`) check is live. No new roles or groups, and no Graph API permissions beyond the standard sign-in scopes (`openid`, `profile`, `offline_access`) |

Elsewhere in the repo:

| Path | What's in it |
|---|---|
| [`../uat/`](../uat/) | B-23 UAT pack: session map, role scripts, quick-starts (also served in the app at `/help/quickstart.html`), how to report an issue |
| [`../gate/`](../gate/) | B-24 gate-package drafts: runbook, traceability, release notes, backlog, test results |
| [`../security/route-inventory.md`](../security/route-inventory.md) | Every API route and the permission it needs (generated; a test keeps it current) |
| [`../data-dictionary.md`](../data-dictionary.md) | Every table and column (generated by `pnpm db:dictionary`) |
| [`../../infra/`](../../infra/) | Bicep for the Azure environments (B-20); not yet applied |
| [`../../tests/load/`](../../tests/load/) | k6 load test, 50 users (B-21) |

## The plan on one page

**Where we are (2026-10-27):** B-00 to B-20 and B-25 to B-27 code is built; test runs on Azure with Entra sign-in and production Salesforce data; B-21, B-23 and B-24 are largely built or drafted. What's left is mostly people, access and decisions: see [`05-path-to-mvp.md`](05-path-to-mvp.md) §1 for the current status. The table below is the original plan.

| Week | Dates | Build | Key meetings (book now) |
|---|---|---|---|
| 0 | Oct 15–16 | B-00 repo + guide, B-01 scaffold, B-02 domain | **M1 hosting/Gate 2** (Darren, Oliver Kade, Brennan Paul) |
| 1 | Oct 19–23 | B-02 domain, B-03 DB, B-04 auth, B-05 shell, B-06 Salesforce, B-07 intake, B-20 Azure, B-25 design refresh, B-26 demo feedback (Oct 21) | **M2** Entra/Azure (IT) · **M3** Salesforce (Rachel Dew, Zac, Graham) · **M4** intake validation (Jim Zweifel, Danielle Leu, sales leader, KAM) · **M5** pricing data (Cory McGahan, Gemma Cebolla, Brennan Paul) · ⚑ **Azure go/no-go Oct 21** · M6 data dictionary (D&A) · **R1** intake review |
| 2 | Oct 26–30 | B-08 scoring + G1, B-09 overrides/audit, B-10 engineering queue, B-11 quoting, B-12 Final Review, B-27 schema prep for Fabric | **MF** Fabric data landing (Brennan Paul, IT) · M7 SharePoint/mail · ⚑ approver + taxonomy decisions Oct 28 · **R2** engineering review (Jim, Faron, Jeff Pitrak) · **M8** security → Gate 3 |
| 3 | Nov 2–6 | B-13 outcomes, B-14 board, B-15 pricing history (import), B-16 attachments, B-17 dashboards, B-18 notifications, B-19 admin, B-21 hardening, B-22 prod load, B-27 test + prod Fabric mirror | **M9** support model + prod data (Oliver) · **R3** quoting/final review (Gemma, approver) · ⚑ feature freeze Nov 6 |
| 4 | Nov 9–13 | B-23 UAT + fixes, B-24 gate package | U0–U5 UAT sessions · **U6 sign-off Fri Nov 13** · **pilot-group UAT Nov 13–20** |

## Three things that decide whether Nov 13 holds
1. **Azure provisioned by Oct 21.** Oliver Kade / IT at M1–M2. Escalate through Darren the same day if not.
2. **Production-data approval by Nov 2.** Oliver Kade and Brennan Paul. This includes resolving the 205 live SF records in the prototype.
3. **Business decisions by Oct 28.** Intake fields (Jim), Final Review approver and outcome taxonomy (via Bailey's package to Sarah). If late, they ship as provisional config, so the build doesn't wait.
