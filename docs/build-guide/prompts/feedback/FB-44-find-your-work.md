# FB-44 · Finding your work: a task notice opens the exact section, KAMs get a "Commit & Hand Off" list, and capacity is signed off below the evidence, and never without it

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 2.** It starts after FB-39 (from the other orchestrator) and after FB-41 and FB-42 have merged · one draft PR · branch `claude/fb-44-find-your-work`

**Ports:** Postgres `5475` · `E2E_PORT=3310` `E2E_DEV_API_PORT=3311` `E2E_WEB_PORT=4201`

**Migration:** `0069_fb44_capacity_evidence.sql`, journal `when` **1795150000017**. This is a starting point: recompute it from `origin/main` per the ground rules.

**Feedback items:** N1204-25 to N1204-27 (`docs/build-guide/feedback/inputs/feedback-2026-12-04.md`)

**Tracker rows it follows:**
- FB-16 (capacity sign-off)
- FB-30 (the Capacity tab)
- FB-36 (Commit & Hand Off)
- FB-39 (only the scheduler signs off capacity)
- UX-series notification links

**Running beside you:** FB-43 (multi-item engineering) owns the Engineering tab's item switcher. You own the **Capacity tab** part of `EngineeringTab.tsx` only.

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-40-to-44-ground-rules.md` in full.
2. **The asks** (Dec 4 QuoteFlow Sync, Bailey Schmitt and Ben Whann; paraphrased):
   - **N1204-25.** When a role has a task, or owns only one section of a page, the link should open **that section or field**.
     - Bailey's example: as Finance, the "needs a payback model" notice should open the payback upload.
     - "Relevant for any of the pages and tasks that might be assigned to a specific role."
   - **N1204-26.** The KAM has "no intuitive place" to find their quotes in Commit & Hand Off. Ben suggests its own entry in the left menu.
   - **N1204-27.** On the Capacity tab, the capacity sign-off shows **above** the capacity evidence; it belongs **below** it. And it must not be possible to sign off capacity with **no evidence**. Bailey signed with none, undid it, added evidence and signed again.
3. **Scope:**
   - where notification and task links land;
   - the anchors on the quote page's tabs;
   - one new KAM list and its menu entry;
   - the capacity sign-off's place and its server check.

   Not in scope: who receives which notice, gate rules, or who may sign off. FB-39 decided that: only the production scheduler.
4. **You own:**
   - `apps/web/src/lib/notification-target.ts` and `apps/web/src/lib/quote-tabs.ts` (`tabForHash`, the anchors);
   - `quoteEmailPath` in `apps/api/src/services/emailContent.ts` (~58-100: email deep links), and a new shared module in `packages/domain` for the type → tab and anchor table;
   - `useQuoteTab` in `apps/web/src/routes/quotes/$quoteNumber.tsx` (the hash handling only);
   - `NotificationRow.tsx`, and the dashboard and queue task links that open a quote;
   - anchor ids added to sections in `QuotingSteps.tsx`, `CommercialPanel.tsx`, `CustomerDecision.tsx` and the Engineering and Capacity cards (ids only, unless a section needs a heading to land on);
   - `apps/web/src/shell/nav.ts`, and a new route `apps/web/src/routes/handoff.tsx` (or similar);
   - a new API list (a route and service, following `/quotes/mine/proposals` in `apps/api/src/services/outcome.ts` ~149);
   - the Capacity tab part of `EngineeringTab.tsx` (`CapacityTab` ~273-342, `CapacitySignoffCard` ~1057);
   - `planCapacitySignoff` in `packages/domain/src/engineering/review.ts`, `signOffCapacity` in `apps/api/src/services/engineering.ts` (~764), and the capacity sign-off route;
   - the settings seeds you add; migration 0069 with its journal entry and snapshot; the route registry (append);
   - their tests, and the UAT scripts and quick-starts for Finance, Capacity and the KAM.

## What the code does today (read 2026-12-04 at `f3fde70f`; FB-39, FB-41 and FB-42 merge before you start: re-read everything)

**Notification links** (`apps/web/src/lib/notification-target.ts` ~17-57):

| Notification | Opens |
|---|---|
| rework | `/intake/new?rework=` |
| `ready_for_eng_review`, assigned, `capacity_blocked`, `part_submitted` | the Engineering tab |
| `capacity_assigned`, `capacity_ready` | the Capacity tab |
| `ready_for_quoting`, `pricing_assigned`, `ready_for_roi`, `roi_uploaded` | `?tab=quoting`, **with no anchor** |
| `ready_for_final_review` | `/quotes/:qn/review` |
| `to_qualify` | `/approvals?tab=to-qualify&quote=` |
| terms exception | `?tab=commercial#commercial` |
| `handoff_*` | `?tab=overview#handoff` |
| everything else, including `payback_request_withdrawn` | the bare quote |

Links render in `NotificationRow.tsx` ~49-120.

**Hash handling.** `useQuoteTab` (`$quoteNumber.tsx` ~139-176) scrolls (with `revealCollapsed`, `lib/collapse.ts` ~90) **only** to hashes that `tabForHash` (`lib/quote-tabs.ts` ~175-184) claims: `commercial`, `terms-*`, `capital-terms`, `capacity`, `offer-letter`, `handoff`, `closure`, `at-a-glance`. No element with id `closure` was found.

**Existing ids:**
- `#commercial`, `#terms-tooling-commitment`, `capital-term-<term>`
- `#handoff`, `#offer-letter`, `#at-a-glance`
- `#decision` (the Engineering tab handles this one itself, ~151)
- `quoting-next-step` (`PricerSubmitLine.tsx` ~15)
- The payback step (`QuotingSteps.tsx` ~61-68, `PaybackRequestPanel` ~202) has test ids and **no id**.
- Final Review's "Go to the field" logic (`ReviewScreen.tsx` ~364-435) is local to that screen.

**The KAM menu** (`shell/nav.ts` ~60-91): Command Center, New intake, My proposals (`routes/proposals.tsx`, API `/quotes/mine/proposals`, Customer Decision stage only), Pipeline. The KAM dashboard (`services/dashboards.ts` ~281-345) shows Commit & Hand Off only as one stage column. FB-36's optional hand-off list for leads was not built.

**The capacity sign-off.**
- `CapacitySignoffCard` renders on the **Capacity tab**:
  - On a multi-item quote it sits **above** the item switcher and the evidence card (`CapacityCard`) (`EngineeringTab.tsx` ~315-321).
  - On a one-item quote it sits below (~327).
- `planCapacitySignoff` (`engineering/review.ts` ~495-536) checks the permission, the stage, the status value and a note (needed to block). **It checks no evidence.** `signOffCapacity` adds the section lock only.
- G2 still needs `capacity_evidence` with at least one row per item.
- Route: `PUT /quotes/:qn/capacity-signoff` (`routes/v1/engineering.ts` ~112).
- FB-39 removes the Engineering lead's sign-off, including the in-decision approval (`canApproveCapacityInDecision`, ~550). Read what it left.

## Build

### A. Task links open the section, and focus the control (N1204-25)
1. **One mapping, shared by the app and the emails.**
   - Today there are two producers of links: the in-app `notificationTarget` (`notification-target.ts`) and the email deep links, `quoteEmailPath` (`apps/api/src/services/emailContent.ts` ~58-100). The email side also sends `ready_for_roi`, `roi_uploaded` and `payback_request_withdrawn` to the bare `?tab=quoting`.
   - Put the type → tab and anchor table in one module in `packages/domain` (no I/O), and make **both** use it.
   - Map each notification type to a tab **and an anchor**: the section where that person acts. At least:
   - `ready_for_roi`, `payback_request_withdrawn` and `roi_uploaded` → `?tab=quoting#payback`
   - `ready_for_quoting` and `pricing_assigned` → the costing upload or the pricer's next step
   - `capacity_assigned` and `capacity_ready` → `?tab=capacity#capacity-evidence`
   - the Engineering notices → the solution, or the lead's decision for a submitted part
   - the terms-exception notices → the Exception card
   - `handoff_*` → as today

   Put the mapping in one table, with a test that every notification type in `AUDIT_ACTIONS`, or the notification type list, has an entry (the bare quote is allowed only where no section fits, and is listed).
2. **Anchors.** Give each target section a stable id. Make `tabForHash` claim every new anchor. On arrival:
   - open the tab;
   - reveal a collapsed section;
   - scroll to the anchor;
   - move focus to the **first control the person can act on** in it (for Finance, the payback upload button), or to the section heading when there is none.

   Make this a shared helper, so Final Review's local "Go to the field" can use it later. Do not change Final Review in this step.
3. **The same targets elsewhere.** Dashboard task cards and queue rows that open a quote for a task (Command Center "my tasks", My assignments, the Engineering, Capacity and Quoting queues) use the same mapping, when they know the task.
4. **For a role that owns one section only:** opening the quote from a notice goes straight there. Opening it from a list goes there too, when the role's only action on the quote is in that section; Finance with an open payback request is the example. Keep it to that rule; do not add per-role page layouts.

### B. A KAM "Commit & Hand Off" list (N1204-26)
1. **The menu entry.** Add a KAM left-menu entry. Its label is the stage's name from config (`stage_definition` for `COMMIT_HANDOFF`, today "Commit & Hand Off"); do not hard-code the label.
2. **The page.** It lists the KAM's own quotes in that stage, with:
   - the quote number and customer;
   - when it was awarded;
   - the NPI engineer and CSR assigned (or "not yet");
   - the promise date (FB-39), if it is there;
   - the next-step line;
   - each row opening `?tab=overview#handoff`.

   Follow `routes/proposals.tsx` and `/quotes/mine/proposals`.
3. **The API.** A list route with its own zod schema, permission through the policy (the KAM's own quotes, as My proposals decides it), and allowed and denied tests for every role. Admin and SalesLeader get the same page over what they may read, if that is a line or two; otherwise KAM only, and list the rest as a question.
4. **The empty state** says what will appear there.

### C. Capacity: sign below the evidence, and never without it (N1204-27)
1. **Placement.** On the Capacity tab, the sign-off card moves **below** the evidence, for one-item and multi-item quotes alike. On a multi-item quote: the item switcher, then the evidence, then the quote-level sign-off.
2. **The server rule.** A setting `capacity_signoff_min_evidence_per_item`, seeded **1**, provisional (Ben and Bailey, 2026-12-04).
   - Approving (the positive sign-off status) is refused unless every item has at least that many evidence rows, with a plain reason: "Add capacity evidence for Item 2 before signing off."
   - A block with its note stays allowed without evidence.
   - **0** restores today's behaviour (a test).
   - Apply the rule wherever capacity can still be approved after FB-39 (the sign-off route and any in-decision approval).
3. **The screen.** With too little evidence, the approve control is disabled with that reason shown next to it, not silently grey. The server is the control.
4. **Existing sign-offs** are untouched.

## Out of scope
- Who is notified.
- Notification wording.
- Final Review's own jump logic (FB-41 changed its blockers).
- Hand-off lists for the NPI and CSR leads (later).
- Who may sign off capacity (FB-39).
- The Engineering tab's item switcher (FB-43).

## Tests
**Unit:**
- the notification mapping (every type has a target; each target's anchor is claimed by `tabForHash`);
- the email link and the in-app link agree for every type;
- the focus helper;
- `planCapacitySignoff` with 0, 1 and 2 evidence rows and several items, for approve and for block.

**Integration (real Postgres):**
- the KAM list route: allowed and denied for every role, own quotes only, the stage from config;
- the capacity sign-off refused without evidence and allowed with it;
- the setting at 0 behaves like `main`.

**Migration test** (`packages/db/test/fb44-migration.int.test.ts`): the setting is inserted only where absent; an Admin-edited row is left alone; re-run; an empty database.

**Playwright:**
- Finance opens the "needs a payback model" notice and lands with focus on the payback upload;
- a production scheduler opens "capacity assigned" and lands on the evidence;
- a KAM opens "Commit & Hand Off" from the menu and opens a quote's hand-off;
- the scheduler sees the approve control disabled with a reason until evidence exists for every item, then signs off below the evidence.

Check at 1366 × 768 and 390 px, light and dark, with axe.

## Questions to put to Bailey (draft them; send nothing)
1. Should sales leaders also get the "Commit & Hand Off" list for their team?
2. Should the NPI and CSR leads get their own hand-off list (FB-36 left it for later)?
3. Is one piece of capacity evidence per item enough before a sign-off, or should it be one per plant or line?

## Done when
- [ ] every task notice, in the app and in its email, opens its tab at the section where the person acts, from one shared table, with focus on the first control; Finance's payback notice opens the payback upload
- [ ] dashboard and queue task links use the same targets
- [ ] KAMs have a "Commit & Hand Off" menu entry and list, labelled from stage config, server-checked, with allowed and denied tests
- [ ] the capacity sign-off sits below the evidence; approving needs `capacity_signoff_min_evidence_per_item` rows per item on the server (seeded 1, provisional; 0 = today)
- [ ] migration 0069 passes `pnpm release:upgrade-check` and its own migration test
- [ ] `pnpm verify` passes; close-out file written (ground rules)
