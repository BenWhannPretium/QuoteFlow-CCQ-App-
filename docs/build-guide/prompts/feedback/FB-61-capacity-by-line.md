# FB-61 · Capacity by line: the other open quotes on the same machine, and the line shown at Final Review

> **Bundled (2026-12-10): this step is built in bundle E · Notices, capacity and re-quote (FB-56, FB-57, FB-61, FB-62, in that order), in ONE draft PR on branch `claude/fb-56-62-notices-capacity-requote`, ports 5511 · 3460 · 3461 · 4321, with ONE migration for the whole bundle.** Read `FB-52-to-63-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **medium** effort · **third of four in bundle E** · branch `claude/fb-56-62-notices-capacity-requote`
**Ports:** Postgres `5511` · `E2E_PORT=3460` `E2E_DEV_API_PORT=3461` `E2E_WEB_PORT=4321` · **Migration:** none expected; if one is needed, its statements go in the bundle's one migration.
**Feedback items:** N1210-09, N1210-24 (`docs/build-guide/feedback/inputs/feedback-2026-12-10.md`) · **Tracker rows it follows:** FB-33 and FB-39 (capacity evidence, capacity hand-off), FB-34 (capacity)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-52-to-63-ground-rules.md` in full.
2. **The ask** (Dec 10 Final Review walkthrough, and the Dec 9 call with the colleague who covers capacity; paraphrased): (a) a sales leader asked which **production line** an item will run on; Bailey pointed at the Capacity tab. (b) A sales operations lead asked whether the capacity check takes **other open projects on the same machine** into account; Bailey: a table of all incoming quotes for the capacity owner is planned; real asset data cannot be integrated yet. (c) Two colleagues can cover for the capacity owner with the same model: delegation.
3. **Scope.** One **read-only table** of the capacity rows across open quotes, grouped by site and line, for the roles that work capacity; the line shown where Final Review looks; nothing else. **Not** a scheduler, an optimisation, a change to the utilization maths, asset data, a new permission (read the existing ones), or the delegation (the engineering lead can already reassign; see below).
4. **You own:** a new read route and service under `apps/api/src/routes/v1/` and `apps/api/src/services/` (capacity load), `packages/contracts/src/` (one DTO file or an addition to the capacity contract), a new section on the Engineering queue page (`apps/web/src/routes/queue/engineering.tsx`) or a tab beside the existing "Capacity requests" list, one line on `ReviewScreen.tsx`, `docs/security/route-inventory.md` (regenerate), the UAT script and quick-start lines, and the tests.

## What the code does today (read 2026-12-10 at `ea0a6bd9`; verify before relying on it)
- `capacity_evidence` (`packages/db/src/schema/workflow.ts` ~1718) rows per quote item: `site`, `line_asset` (**one free-text field**, "Line / asset", max 120), `assumed_effectiveness_pct` (labelled "Assumed effectiveness %"), `cycle_time_s`, `utilization_before_pct`, `allocated_annual_volume`, `scheduled_run_days_per_year` and the server-calculated `utilization_after_pct`. The machine type is `eng_review.machine_type`. There are **no separate fields for a machine name and a production line number**: the line is whatever text was typed.
- The Capacity tab is in `EngineeringTab.tsx` (~1269 to 1650); a quote can have several capacity lines ("add capacity line").
- No view lists capacity across quotes. The Engineering queue page has a **"Capacity requests"** list by status (approved, blocked, pending) and analytics counts sign-offs.
- Permissions (`matrix.ts`): `capacity.edit` is the engineering lead, the assigned engineer and the assigned production scheduler; `capacity.signoff` the assigned scheduler only. Capacity figures read with `quote.read.commercialFields` (every role but Finance, FB-42). The engineering queue is readable by EngLead, Engineer, ProductionScheduler, Leadership and Admin.
- Delegation: the engineering lead can reassign the scheduler; a colleague holding the ProductionScheduler role can be assigned like any other. **Verify** the reassign control and say in the PR whether it already covers "cover when the owner is out"; build nothing for it unless a gap shows.

## Build
1. **The read.** A route `GET /capacity/load` (permission: the one the Engineering queue already uses, reused, not a new one) returning, for open quotes only (not closed, expired, held-with-no-capacity-line), the capacity rows grouped by **site then a normalised line key** (trim, collapse spaces, case-insensitive). Each group lists its quotes (number, customer, item, stage, KAM, the utilization before and after, the allocated annual volume, the status of capacity sign-off) and the **group's total allocated volume**. Because the line is free text, the group key is a best match: **say so on screen** ("Lines are matched by the name typed; two spellings are two lines") and show an "unassigned line" group for rows with no line text. Do not guess synonyms. Filters: site; a text search on the line; "my sign-offs only". Paged. **Finance gets no rows** (permission matrix), the figures are commercial figures through the sensitivity registry and read shapes.
2. **The table.** On the Engineering queue page, under the existing capacity list, **"Capacity by line"**: group header (site · line · n quotes · total volume), rows beneath, each linking to the quote's Capacity tab. Read-only; an export to Excel (CSV is acceptable) for the roles that can read it, audited as an export (every export writes an audit event, rule 3). Plain words; keyboard reachable; no horizontal scroll at 320 px (stack the columns on narrow screens).
3. **At Final Review.** Show the line and machine type already entered, next to the capacity summary on the Final Review screen: "Runs on <site> · <line> · utilization <before>% to <after>%", and **"No line entered"** when there is none (the answer to "which line?"). Read-only; no new data.
4. **Do not touch the utilization maths.** The "after" figure stays the server-calculated one; the table shows what is stored.
5. **Later, listed under CUT:** separate machine name and line number fields with value lists per plant; asset data; a calendar of the line; conflict warnings when a group's total volume passes a limit (a limit is a config decision for the capacity owner).

## Out of scope
New fields, new permissions, a scheduler, any change to capacity sign-off.

## Tests
Unit: the line normalisation (case, spaces, empty), the grouping, the totals, an open-only filter. Integration (real Postgres): the route returns the right groups for synthetic quotes across two sites; closed quotes excluded; paged; the export audited. Permission matrix: allowed for the queue's roles and denied for every other role in `ROLES`, including Finance and the KAM. Playwright: the table shows two quotes on one line, a link opens the capacity tab; Final Review shows the line; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey and the capacity owner (draft them; send nothing)
1. Do you want machine name and line number as two fields (with a list per plant) so the groups are exact?
2. What total on one line should be flagged as too much, and by whom?
3. Who covers for you, and should they hold the scheduler role all the time or be assigned per quote?

## Done when
- [ ] the "Capacity by line" table lists open quotes grouped by site and line with totals, read-only, exportable and audited; the grouping caveat is on screen
- [ ] Final Review shows the line, machine type and utilization, or "No line entered"
- [ ] no new permission, no new field; Finance sees nothing new (matrix tests); `pnpm verify` passes; close-out file written (ground rules)
