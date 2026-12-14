# 05: Path to MVP: Connect, Validate, Sign Off

**The short version of what's left.** The app is built on synthetic data (B-01 to B-19). What remains is mostly *other people's* work: access grants, real data, business decisions and user feedback. This page lists that work in the order to do it, who to meet, and what each meeting must produce.

- No dates here on purpose. Put them in your own calendar.
- The detail lives in the other files: build steps in `03-build-steps.md`, open decisions in `04-decisions-and-risks.md`, people in `02-schedule-and-meetings.md` §1. Keep updating those; update this page when a step is done (tick its box) or the order changes.

---

## 1. Where we stand

| Area | Status | What it's waiting on |
|---|---|---|
| Core app: intake, G1, engineering queue and review, quoting, Final Review, outcome, hand-off, board/lists, dashboards, notifications, admin console | ✅ **Built and tested on synthetic data** | User feedback and business decisions (all open rules ship as provisional config) |
| Sign-in (Microsoft Entra) | ✅ **Live on test** since 2026-10-21 (two app registrations, `CCQ.*` roles, `SG-CCQ-*` groups) | Confirm `CCQ.PricingLead` (B-26, the ninth role) exists in Entra with its group; real UAT users added to groups (B-22) |
| Azure hosting (test + prod) | 🟡 **Test live** at `https://quoteflow-test.azurewebsites.net` since 2026-10-21, deployed from `main` on every merge. Bicep for both envs in `infra/` (2026-10-27), **not yet applied; no what-if is on record** (the test parameter file still has `<confirm: …>` placeholders). Test is already on General Purpose Postgres (D-FB3 done 2026-11-03) | Ben, from his PC with `az`: fill the placeholders, run and record the test what-if, apply (`03` B-20 "Azure steps"). IT: prod resource group, names and approvals (B-22) |
| Salesforce read | ✅ **Live on the production org** since 2026-10-24 (client credentials, read-only integration user; real field names; every opportunity kept, L-7; scoped per user, L-6) | Zac / Graham to confirm field meanings (`TODO(M3)` in `fieldMap.ts`) and D-18; prod sync reconciled to the SF report at B-22 |
| Pricing history | 🟡 **Import built** (B-15, revised 2026-10-22): no live connection; Cory's export is imported by an Admin | Import the export in test, then prod (B-22); Gemma's sensitivity confirmation |
| SharePoint attachments | 🟡 Built; Blob or local store until M7 | Site, library and `Sites.Selected` permission |
| Email notifications | 🟡 Built; in-app works, email goes to a fake | Shared mailbox + `Mail.Send` permission |
| Fabric data landing (L-8: all new QuoteFlow data stored in the Fabric tenant; B-27) | 🟡 Mirroring plan **accepted by Brennan Paul (2026-10-26)**. Code side built: mirror-safe schema + CI guards, analytics T-SQL twins, deploy stop/start, hourly health check. **Test mirror proven to work** (Ben, 2026-11-06; test Postgres on General Purpose since 2026-11-03) | Record the tie-out (row counts, latency, IDs); test column security both ways; exercise the deploy stop/start once; set `FABRIC_*` IDs. Then D-FB2, D-FB4, D-FB5 and the prod gateway with Brennan Paul + IT (B-22) |
| Security hardening (B-21) | 🟡 Route × role matrix over all 115 routes, RLS, redaction, axe and 390 px tests, CSP, upload limits and a per-user rate limit in place; health alerts in the Bicep (not yet applied); k6 load test built (local p95 298 ms) | Load test against test (re-run: FB-01 to FB-05 changed the read paths); M8 security review |
| Prod data load (B-22) | 🔴 Not started | Prod environment from IT; written prod-data approval (D-23) |
| UAT pack (B-23) | 🟡 **Built** 2026-10-26: "Report an issue", Admin → Feedback, `pnpm uat:defects`, 8 role scripts and quick-starts in `docs/uat/` | Bailey's review by Fri Nov 6; real opportunities in the scripts |
| User feedback updates (FB-01 to FB-12, tracker Nov 5) | 🟡 **In progress** 2026-11-05: **Wave 1 built (FB-01, FB-02, FB-03; merged in that order)**. **FB-01**: section locks after G2 / G3 / G4 (F-001), Pricing → KAM send-back (F-029) with the KAM's fix going straight back to Quoting unless the scope changed (F-030), the Final Review approver no longer blocked by terms / Legal (F-069, `g4_required_checks = []` provisional), notes on every exception decision (F-027); F-003 / F-004 / F-028 verified by tests (T-014–T-016). **FB-02** (intake overhaul: Salesforce front door, product facts, drawings and mold changes, F-007…F-075, T-003) and **FB-03** (engineering review and capacity: utilization before / after, capacity export, budgetary capital). **FB-04** (qualification, funding wording, Salesforce link: F-065 sales-leader-only priority override, F-005 golden score test with no defect found, F-073 strategic-fit mechanism with no points, F-022 / V-055, F-076) merged. **FB-05** (notifications for hand-offs, returns, holds, closures and comments: F-079, F-034; T-010, T-014, T-037) merged 2026-11-06. **2026-11-09:** D-001 decided (costing, then ROI, then price confirmation) and Pricing's intake asks recorded (D-031 to D-033), so **FB-07** and the new **FB-11** (intake commercial inputs) are ready, and **F-058** of FB-06. **FB-07 built 2026-11-09 (in PR):** costing, then ROI, then price approved as steps inside Quoting (F-032); versioned costing / ROI / price-table uploads (F-031, F-074; the one-page summary waits for A-031); the Finance role (F-083; Entra role and group outstanding, A-032); the gate renamed "Price approved" (F-081); migration 0031 grandfathers open quotes with costing attested (dry-run report `fb07:dry-run`). **FB-11 built 2026-11-09 (in PR):** intake commercial inputs (D-032): requested payment terms with a non-standard flag (Net 15 and Net 30 standard), whether the customer funds any tooling ("Not discussed" default, sales-tax hint), returnable dunnage, delivered or FOB with freight, and a searchable bid / program reference; all optional, shown on the Quoting tab ("From intake") and at Final Review; migration 0032. **FB-06 built 2026-11-09 (in PR):** the equipment BOM as a versioned upload, required for G2 "Capital required" (F-058, no extraction); routing suggestions for the engineer from Paul Slomkowski's email, one assignee per quote (F-062, D-008 open); an optional two-step process and pack-out counts for Pricing (F-024, F-025, provisional); F-026 waits for the estimate workbook (questions for Bailey in `feedback/engineering-estimate-mapping.md`); migration 0033. **FB-10 built 2026-11-09 (in PR), inactive until D-004:** a draft scoring model with the 9-box strategic-fit points by market (weights and tiers equal the live model), an Admin preview of the draft against the live model on the open quotes (old tier, new tier, points moved) with a separate, audited Activate that asks whether to rescore open quotes (F-073, F-005; T-036), volume-band routing at intake seeded OFF (T-011), and the platform-minimum warning seeded OFF (F-066, T-025); migration 0034. **FB-09 built 2026-11-10 (in PR):** Danielle Leu's product family and resin lists (approved), PCR and additive (provisional) and the "Other" rule (a required customer-specified resin / grade, PCR level or additive at submit), retired resins kept and labelled, the D-016 defaults (packaging "Other" note, 500-character packaging note, empty plant pack-out standards), a mandatory-fields proposal for Bailey (D-006, not applied); plants and machine types still wait for Jim Zweifel; migration 0036. **FB-12 built 2026-11-10 (in PR #67):** Melanie Rasche's 8 markets (approved; the 5 old codes no longer offered, old quotes keep them, a report lists them), an optional Sub-market at intake filtered by Market and checked on the server, and the inactive draft scoring model re-keyed to sub-market at 80 / 50 / 20 (neutral 50 for an unscored or missing sub-market; live scoring unchanged); migration 0037. **FB-08 built 2026-11-10 (in PR):** payment terms as a list with non-standard terms routed to the pricing lead as an exception (approve / reject with a rationale; blocks G4 while pending or rejected; T-007), MOQ and tooling funding edited by Engineering, the D-029 tooling payment options, and the capital terms pre-filled by Sales and confirmed by the approver at Final Review, required and locked at G4 (F-068, T-031); the extra customer-funded approval (F-082) and the D-002 tiers built switched off; all provisional (D-003, D-029); migration 0038. FB-10 is built and waits on D-004 to be switched on. **FB-14 built 2026-11-12 (in PR):** the one-page summary of the uploaded payback model (Stacy Slocum's draft #3, received 2026-11-11), read at upload from config maps and shown read-only on the Quoting tab and at Final Review with advisory warnings (F-031 summary half, D-013, T-017); "ROI" becomes "Payback" in the UI (Stacy's request, provisional); a read-only capacity-at-a-glance in Engineering Review (her Capacity Exhibit); the old ERF costing layout mapped but **inactive**; A-031 partly received (the new costing template and the one-page summary template did not come); migration 0042. **2026-11-13 (walkthrough continuation):** 34 feedback items recorded (`feedback/inputs/walkthrough-2026-11-13.md`) and five steps planned in `03` → "Walkthrough updates": **FB-15** intake fixes and **FB-16** engineering and capacity (Production Scheduler role) now, then **FB-17** gate decisions and holds and **FB-18** Command Center, then **FB-19** multi-item quotes (F-084, moved into the MVP by Bailey); aim: FB-15 to FB-18 merged before Bailey's role-by-role round-table on Tue Nov 17. **FB-15 built 2026-11-13 (in PR):** the intake submits when the wizard says it is ready (one config builder for the wizard and the API, a failed autosave stops the submit, a refused submit lists every field with a Fix link), red asterisks on every required field (Market and Sub-market now required, provisional), "Other" asks what it is, a send-back opens the rework at the field to fix, and small field changes (bid reference wording, stock colors, Fluorination, Customer share %, the master-data notice, the Spirits & Mixers note); migration 0044. **FB-16 built 2026-11-14 (in PR; `pnpm verify` still to run, see `03`):** Engineering picks the plant, then one "Process & machine type" limited to what that plant runs (the process type is derived); numeric inputs are checked as typed and utilization shows green / amber / red; pack-out reads as "fill in one"; a provisional **Production Scheduler** role works the capacity part as a second assignee; a capacity block goes straight back to the engineer and tells the KAM; the engineering lead approves capacity inside "Decide feasibility" and can send work back to either person; the stage is "Engineering & Capacity"; migration 0045. **FB-17 built 2026-11-15 (in PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/100)**: the decision dialog offers Advance, Send back to…, Hold and Stop (send-backs named by where the quote goes, each with a reason and a note), "Advance – capital required" is switched off and capital needed follows from the preliminary capital ($0 when none), a hold is owned by the person working the stage and reads in full on the timeline, Stop no longer asks for a closure owner, and the "Why?" score popover stays on a laptop screen; migration 0046. **FB-18 built 2026-11-15 (in PR [#101](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/101); `pnpm verify` still to run, see `03`):** Home is the **Command Center** with two views, "My work" and "Analytics" (Analytics left the menu; `/analytics` redirects there with its filters; who may read analytics is unchanged), a quote on hold shows an orange "On hold" chip on the Command Center lists and comes first in its stage, every explicit Save says "Progress saved" beside its button, and the Salesforce opportunity is a link wherever it is shown (Admins are told where to set the URL while it is empty); no migration. **FB-19 built 2026-11-16 (in PR):** one quote number can hold several items quoted together (F-084, W13-32): the intake asks the request once, then lists the items (add, add from the opportunity's Salesforce products, duplicate with the drawings as links, remove, reorder), each item with its own product fields, drawings, volume and need-by; Engineering works each item (its own solution and capacity rows) under one engineer, one lead review and one capacity sign-off, and G2 passes only when every item does; Pricing prices every item in one set of models; the quote keeps item 1's facts and the summed volume so scoring, lists and analytics carry on; an opportunity may hold a separate quote after the KAM confirms a warning (provisional); migration 0047. **FB-21 built 2026-11-18 (in PR):** capital readiness starts on "pending" when Engineering's capital is above $0 and "not required" at $0, pending never blocks the price approval and needs no note, "not approved" stops it; a payback model is needed only when the pricer or the pricing lead asks Finance for one (Finance told on the request, the requester and the leads on the upload); the pricer's "Submit to pricing lead" is also at the top of the Quoting tab, a pricing lead may approve their own work, Engineering's facts come first on the tab and the model uploads say "Excel workbook (.xlsx), up to 100 MB"; migrations 0049 and 0050. **FB-24 built 2026-11-19 (in PR [#111](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/111)):** the intake shows the open item's fields first and the Items box after them ("Duplicate this item", "Add another item"); a provisional **Concept / innovation** request class needs a render, photo or drawing and its assumptions instead of the minimum spec, and the offer letter states them; the ship-to fills from the opportunity's product specification, then the account, with the opportunity's own ship-to note shown; several decoration types, Soldier pack, 120-character item names, the tooling commitment and a stocking agreement at intake; dropdowns A to Z; one "Add file" control with the intake's file types enforced on the server; red for what blocks, yellow for warnings, with a key; migration 0051. **FB-22 built 2026-11-19 (in PR [#110](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/110)):** the engineer and the production scheduler each submit their part to the engineering lead, who is told once both are in (provisional setting), with per-part locks and send-backs; "Go to the decision" jumps to the lead's decision; Technical concept and Supply chain are no longer asked (old values read-only), a free-text Machine platform is, and Tooling notes asks about the hot runner; "New" and "New to me" in the engineering queue; an engineering lead who is the engineer decides G2 on their own work (D2); migration 0052. **FB-25 built 2026-11-19 (in PR [#112](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/112)):** a "waiting to qualify" notice opens To qualify on that quote's card, and the cards expand to show what the KAM entered (Expand all / Collapse all); Commercial terms has its own tab and the Overview is a read-only "At a glance" summary under a sticky, easier-to-see tab bar; Final Review has one "Decide final review" (in the bar and under the terms) with required markers and per-field blockers; the customer tooling commitment is required to release the offer; standard payment terms never count as non-standard; the funding help fits the screen; migration 0053. **FB-26 built 2026-11-19 (in PR [#113](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/113)):** once an offer has expired, the KAM or a sales leader starts a **linked re-quote**: a new quote on the same opportunity, pre-filled from the old intake (items and drawings included) and reviewed again by Engineering, Pricing and Final Review, with each quote linking to the other; the sales leader who qualified a quote is told when its validity is running out or has passed and sees it under **Expiring soon**; the hand-off card links to the CER tool and template (empty until Oleg Yarovinski gives them) and takes a CER proof file (optional, provisional); migration 0054. **FB-27 built 2026-11-19 (in PR [#115](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/115)):** the pipeline has a Plant column and a Plant filter (any item at the plant), columns that move up and down, and saved views that keep the columns; timeline file names open the file and every score change is on the timeline ("Priority score up 53 → 61 (Standard)"); the hand cursor on everything clickable; the accepted formats beside every upload; Report an issue clears itself and says why Send waits; the analytics tile reads "Awarded, hand-off not done"; red and yellow with the key on the gate, lead-review and Final Review panels; the header's Decide feasibility lands on the decision; no migration. **FB-23 built 2026-11-19 (in PR [#114](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/114)):** Jim's engineering cost estimate per item on the Engineering tab: mold lead time, tooling and start-up lines for the process (freight and start-up pre-filled, Tariffs / duties), new-line equipment, direct labor and the pack-out with its calculation; customer funded, net cost to Pretium, project total and the customer tooling price (no markup unless noted, D5); shown to Pricing on the Quoting tab and on the offer letter (lead time, and Molds when the workbook has none); the budgetary estimate never changes on its own ("Use the project total"); migration 0055. **Built 2026-11-19 (in PR [#120](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/120)):** FB-28 (N19-27) adds a migration upgrade check to every pull request, which applies `main`'s migrations and then the PR's to a fresh database and starts the API, and a `wait-for-deploy.sh` script that says when a merge is healthy on the test site, so the 2026-11-19 outage cannot recur unseen. **Built 2026-11-19 (in PR [#123](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/123)):** FB-29 built the Salesforce write-back (N19-01) as a governed, audited outbox with its own write identity and a dry run, switched off until IT grants the write user and the Salesforce owner approves the mapping (runbook `10-salesforce-writeback.md`). **Built 2026-11-19 (in PR [#121](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/121)):** FB-30 (N19-28): engineering and capacity are shown apart, on their own Engineering and Capacity tabs with an engineering recommendation and a capacity recommendation, and as two blocks on the Overview, the Quoting tab and Final Review; one G2 decision still covers both. **Built 2026-11-19 (in PR [#122](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/122)):** FB-31 (Nov 19 feedback): non-standard payment terms now route by a provisional config (Net 45 to the pricing lead; Net 60 and above to Leadership, standing in for the CFO, with a supporting document), tooling funding is four plain choices with amortization needing a Leadership finance-review sign-off, and the stock question uses the contract's words (inventory and safety stock requirements). **Built 2026-11-19 (in PR [#125](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/125)):** FB-32 (N19-04): the intake now fills item 1's name from Salesforce beside resin, neck, volume and container size, a data map says which Salesforce field feeds which question, a Color hint is built and switched off, and `salesforce-prefill-candidates.md` lists every question with the field that might feed it for Zachary Cairns to confirm. **Built 2026-11-19 (in PR [#124](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/124)):** FB-33 (2026-11-19): Commercial Capital Quote is spelled out where users meet it, Stock and Stock-Plus requests say they are handled in Salesforce, and the quote-variants example no longer suggests a site choice; nothing on screen implied a credit check, so none was added. **Built 2026-12-02 (in PR [#135](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/135)):** FB-34 (Dec 1 feedback) makes "Competitor lost to" a reportable column on Lost quotes (backfilled, in the analytics view), adds optional End user and Distributor or filler fields to the intake, and builds the per-item "no channel conflict" check behind a setting that stays off until Bailey Schmitt hears from the Market Leaders. **Built 2026-12-02 (in PR [#136](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/136)):** FB-35 (Dec 1, N1201-13) added the NPI hand-off lead, CSR lead and CSR roles and made the existing post-award role the NPI project engineer (post-award): all four read a quote from the moment the customer's award is recorded and change nothing, waiting on IT for the Entra roles and groups and on Bailey for who holds them; assigning them is FB-36. **Built 2026-12-02 (in PR [#137](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/137)):** FB-36 (Dec 1, N1201-05, N1201-11, N1201-12) lets the NPI hand-off lead assign an NPI project engineer at the award, which now counts as the hand-off acceptance, and a CSR lead assign the CSR, each switched off until IT creates the roles and Bailey confirms; the next-step line knows the hand-off and its sentence now lives in one place the server can reuse. FB-37 (N1203-01 to 07): a saved Legal review now clears Final Review straight away and a refused one says what is missing under its field, the Commercial terms tab marks what Final Review needs, the funding model and the capital-terms blocker each appear once, and the tab ends with "Review and decide" (PR [#141](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141)). FB-38 (N1203-08 to 11): "Submit to CCQ" no longer sits grey but lists what is missing, outlines each field and jumps to it; the "Did the scope change?" question opens the review step with its asterisk; flag-a-field is built for Bailey to try, switched off; and a Final Review return records the price approval again by design (PR [#143](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/143)). FB-39 (N1203-12 to 17): only the production scheduler assigned to a quote signs capacity off (the lead is asked to assign one); the hand-off card has a promise date whose changes need a reason; an Admin setting can limit the opportunities intake offers by record type (empty, so every type for now); file names with special characters download under their own name; and a quote closed by a linked re-quote gets the Salesforce reminder and refreshes once the re-quote is submitted. FB-40 (PR [#151](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/151)): the offer letter now reads Pricing's ERF costing workbook (the costing map is switched on, provisional), takes each item's price from the costing column Pricing chooses for it on the Quoting tab, can read already-uploaded workbooks again, and says in plain words what is missing and who fixes it. FB-41 (Dec 4 sync): Final Review no longer shows the three warnings Bailey asked to drop (a provisional setting), says when a change clears "Terms checked", works the Legal line out live with the Legal fields shown only when a trigger applies (which tooling answer triggers is a provisional setting), lists everything the Commercial terms tab still needs as one counted line that opens the first field, and shows confirmed capital terms read-only. FB-42 (Dec 4): Finance now sees only the payback request, its payback model and summary, and (while a provisional setting is on) the costing workbook, with no price, margin or capital figure; "Pricing" reads "Pricer" on screen; a read-only product engineer (post-award) role is added; and each CSR lead's picker can be limited to their own team through `csr_teams` (seeded empty), all provisional and waiting on Bailey Schmitt and IT. FB-43 (N1204-17 to N1204-21) puts a multi-item quote's drawings in one place at intake, where one drawing counts for every item. The equipment BOM is asked for once per quote. Switching items on the Engineering tab keeps what was typed and marks it Unsaved. **Copy from Item 1** fills plant, machine type and platform (provisional, waits on Jim Zweifel). The pack-out field reads "Packaging item number" (PR [#150](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150)). FB-44 (N1204-25 to N1204-27) makes every task notice and task list open the exact section where the reader acts, with the focus on its first control (Finance lands on the payback upload; the scheduler on the capacity evidence). It gives the KAM a **Commit & Hand Off** list in the menu, named from the stage config. It moves the capacity sign-off below the evidence and refuses an approval until every item has capacity evidence (`capacity_signoff_min_evidence_per_item`, seeded 1, provisional) (PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/154). FB-45 (N1208-01, N1208-21): the typed budgetary capital estimate is gone; saving the cost lines writes it (project total, provisional, decision 18), "No capital or tooling needed" saves $0, and G2 still needs a saved cost estimate on every item (PR [#178](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178)). FB-46 (N1208-02 to N1208-06): Engineering records an optional color letdown % and the like item it reviewed (read-only for Pricing and Final Review, no gate rule), the Resin list offers MDPE (provisional), Depth tells KAMs to enter the diameter for a round item, and the "redundant mold cost field" was the typed estimate FB-45 removed (PR [#178](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178)). FB-47 (N1208-07) adds a daily in-app reminder to whoever a quote has waited on too long in a stage, with the days per stage, the repeat and the cap in provisional settings, switched off until Bailey sets the cadence (PR [#180](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/180)). FB-48 (Dec 9): the intake asks whether colour is added to the resin, offers In-house colour or Custom colour only, requires a like item for an in-house colour (shown to Engineering and Pricing) and links a custom colour to the colour match form once Cait sends it (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179)). FB-49 (Dec 9): a KAM marks a distributor customer (an account Pretium lists is marked for them and cannot be unmarked), and a distributor's intake cannot be submitted without the end user (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179)). FB-50 (Dec 9): Pricing's Quoting tab opens with an Engineering summary that lays every item side by side (plant, machine, cavitation, cycle time, OEE, utilization after, resin, PCR, colour, preform), always says whether a preform is used, and names the OEE and the utilization after apart (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179)). FB-51 (Dec 9): a KAM can enter a resin blend as rows of a whole percent and a listed resin that must add up to 100 (PCR stays separate), shown everywhere as "50% HDPE, 50% LDPE"; the Blend entry shows on the approved Resin list as Provisional until Danielle Leu approves it, and an Admin can deactivate it meanwhile (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179)). FB-52 (Dec 10 Final Review walkthrough): the Legal review moves to Commit & Hand Off (provisional setting), "Proposed agreement" replaces "agreement in place", extra sign-offs say who signs, and Final Review lists the steps to a decision and says what happens after one (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184)). FB-53 (Dec 10): customer tooling gets a 15 % markup by default (provisional), Pricing sets the final markup on the Quoting tab and every tooling price says where its markup came from; the Quoting steps are stacked (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184)). FB-54 (floor and target price at Final Review) was not built in bundle D: it waits on Pricing naming the two workbook cells and on Ben's decision about rule 5 (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184)). FB-55 (Dec 10): the offer letter is addressed to the customer contact the KAM gives at intake, its tooling payment sentence follows the terms entered, capital due up front is boxed near the top, and a terms and conditions link prints once Legal sends it (all wording provisional, still marked DRAFT) (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184)). FB-56 (N1210-16 to N1210-18) makes the KAM's progress notices say what comes next, gives Admins one read-only page of every notice and whether email is live (with per-type overrides and a one-click "all email on/off" for each person), and adds a switched-off "have you sent the offer?" prompt and record (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183)). FB-57 (N1210-19, time budgets from the "quote needed by" date) was cut from bundle E as the step allowed and waits to be scheduled on its own after launch (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183)). FB-58 (https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185): answers that raise a flag for everyone on the quote, switched off and seeded with delivered pricing until Bailey agrees the list. FB-59 (https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185): a KAM can say the customer accepts several pack-outs and Engineering chooses the one it quotes; Engineering's Other asks for words, and the customer-specified resin question now says it means the material. FB-60 (like-item finder) was cut from bundle F and needs its own build; its tolerances and the Salesforce product read wait on Bailey, the engineering lead, Pricing and IT (PR [#185](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185)). FB-61 (N1210-09, N1210-24) adds a read-only "Capacity by line" table under the Engineering queue (open quotes grouped by plant and line with their total volume, exportable) and shows at Final Review which line each capacity row runs on (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183)). FB-62 (N1210-25) lets a KAM re-quote an expired quote "with nothing changed": the new quote is qualified at G1 as usual, reaches Engineering with the engineering and capacity inputs copied, Engineering confirms them and capacity is re-calculated and signed off again, then Pricing and Final Review run as usual (skipping G1 is a separate switch, off until approved) (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183)). FB-63 (https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185): each user can hide the field definitions behind an "i", and a glossary page explains the terms new KAMs trip over (draft wording, awaiting Bailey). **Built 2026-12-14:** FB-54 Part A (N1210-05): Final Review and the Quoting tab can show Pricing's floor and target, read from the costing workbook, beside the price the offer letter will use, and warn (never block) below the floor. It is switched off and inert until Pricing names the cells. Entering a release price in QuoteFlow (Part B) waits on Ben's decision on rule 5 (PR [#186](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/186)). FB-60 (N1210-23, provisional): a like-item finder under the intake like item and Engineering's note. It searches the pricing-history export by name or item number, suggests close items from the KAM's specs (the same resin and neck, the sizes within placeholder tolerances), and a click copies one in. It is advice only, audited, and Finance does not get it; the Salesforce product search is built against a fake and stays off until IT and the Salesforce owner approve it (PR [#187](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/187)). FB-57 (N1210-19, switched off): the KAM's needed-by date is shared across the stages by their usual length, shown read-only on the quote header, the person with the move is told in-app when their stage has used its share (with what that leaves the next stage) and can say "I need more time, because …", which tells the KAM and never moves the date (PR [#188](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/188)). See §8 **Nov 19 (CCQ MVP Demo):** Salesforce write-back moved to P0 (built switched off, FB-29); FB-28 to FB-33 planned: release guard, write-back, Engineering and Capacity apart, commercial terms governance, less double entry, words on screen (`03` "Nov 19 feedback"). | Ben to review and merge FB-08 (D-003 / D-029 sign-off of its provisional values; A-035 before switching on F-082); Ben to merge FB-10 (FB-06 and FB-11 are merged) and FB-09 (builds on the Nov 10 docs branch); Kal's blank template (A-030), the costing and ROI templates (A-031), a Finance role in Entra (A-032: steps in `06` A4b); the decision session with Oleg for D-004, D-006 and D-002 |
| Gate package (B-24) | 🟡 Drafts in `docs/gate/` (runbook, traceability, release notes, backlog, test results) | Update at sign-off; Bailey reconciles traceability against PRD v1 |

**Operations status (as of 2026-12-14):**

- **Production:** Deploy (production) run 49318573070, approved by Ben, deployed `f0c20c89` (`main` before the Dec 14 batch). Prod's health reported ok, db up, on `f0c20c89`, with migrations applied and no `MigrationsNotAppliedError`. Then `az webapp stop`; the state is Stopped. Ben's decision: a stopped prod refuses every MCP client, and it stays stopped (`12` §0 gives the way back). FB-54, FB-57 and FB-60 are not on prod.
- **MCP `12` §5 on test:** `QuoteFlow-MCP-Local` was created (client id `2d105b42-5a87-48f5-bd0e-6b585181a51e`): a single-tenant public client with redirect `http://localhost` and no secret, Assignment required, Ben only. It is pre-authorized on QuoteFlow-API, whose list now holds the SPA and this client. `ENTRA_MCP_CLIENT_IDS` is set on quoteflow-test only. Sign-in check: Entra issued Ben a sign-in code for the client, but `pnpm mcp:signin-check` has not completed (Ben was away from the desktop), so §5 is not yet passed. §6 has not started.
- **Pricing history:** the full export (`Pricing_Application_Exports.xlsx`, the same data as October's) was imported on test on 2026-12-14: ERF 8,535, BPR 26,560, SPR 12,189 (47,284 rows, none dropped). A re-import changed nothing. The export has no neck, size or weight columns.
- **Email on test: not ready.** The `ccq-noreply@pretiumpkg.com` mailbox does not exist, quoteflow-test's managed identity has no `Mail.Send`, and dispatch is off (interval 0). The outbox holds 477 waiting, 0 sent; rows older than 24 h are skipped, not sent. To go: IT creates the shared mailbox; IT scopes `Mail.Send` to that mailbox for quoteflow-test with RBAC for Applications (no Entra `Mail.Send` grant); then set `MAIL_ALLOWLIST`, `APP_ENVIRONMENT=test` and a 60 s interval; then one test @mention to Ben.

**Offer letter (FB-20, 2026-11-16, in PR):** after Final Review approves a quote, the KAM, a sales leader or Pricing generates the customer offer letter as a Word document in the Pretium brand, with a price row per item read from the costing workbook (never typed); the wording is provisional and every letter says DRAFT until Legal approves it, and it needs a costing template that maps the prices (waits on Gemma Cebolla).

**Bottom line (updated 2026-10-27):** nothing a user sees is blocked on code. Test runs live on Azure with Entra sign-in and production Salesforce data. Every remaining item is blocked on a person, an access grant or a decision. That's why the order below is driven by **lead time**, not by how the app flows.

---

## 2. The order and why

```
1. Unlock the platform      →  2. Connect real data       →  4. Harden + go-live readiness  →  5. UAT + sign-off
   (approval, Azure, Entra)     (SF, pricing, SharePoint,      (security, support, prod data)
                                 mail, data dictionary)
                            ↘  3. User feedback, in workflow order (intake → engineering → pricing/approval/outcome)
                                 + the business decision package
```

**Why this order:**

1. **Platform first.** Azure and Entra have the longest IT lead time, and without them there is no test URL for anyone to try and no real sign-in. Every day this slips moves UAT by a day. There's no fallback.
2. **Ask for every integration's access at the same time, early.** Each one waits on a different person (Rachel, Cory, the M365 admin). Asking in parallel means the waits overlap. The app works without them, so nothing else stalls while you wait.
3. **Feedback runs alongside step 2, not after it.** Reviewers can react to the app on synthetic data. Run the sessions in the order a quote moves (intake first), because changes upstream (e.g. intake fields) ripple into later stages. Real Salesforce data makes the sessions better, so if it arrives in time, use it.
4. **Hardening after feedback.** Feedback changes screens and rules. Security tests, the prod load and the UAT pack should be built on the version people have agreed to.
5. **UAT last, on approved data.** UAT only counts for MVP if it runs in Azure with real (approved) data and real sign-in.

---

## 3. Step by step

Each step: **who**, **what the meeting must produce** (your checklist for the meeting), and **what Ben does after**.

### Phase 1: Unlock the platform

#### Step 1. Hosting and data approval (Gate 2) · *M1*
- **Who:** Darren Miller, Oliver Kade (VP IT), Brennan Paul (D&A). Optional: Chris O'Brien, Tre Curry.
- **Why first:** IT won't provision without approval, and production data can't load without D&A sign-off. Both have the longest lead time.
- **Leave the meeting with:**
  - [x] Azure hosting approved (App Service + PostgreSQL + Key Vault + App Insights, test and prod resource groups). Oliver Kade.
  - [x] a named IT person who provisions it, and a date. Vincent Brown; test environment provisioned at M2, first deploy 2026-10-21.
  - [ ] the path to production-data approval, including what to do with the **~205 live Salesforce records in Bailey's prototype** (purge or approve). 2026-10-23: Ben reports IT and D&A approved production data, and test has run on the production Salesforce org since 2026-10-24 (D-23). Still open: the written approval (approvers and date) and the prototype's copy.
  - [x] support: **EI supports** (Ben, 2026-10-21). This replaces the proposed "EI builds, IT hosts and supports".
  - [x] the access pattern for **test**: the public `*.azurewebsites.net` URL with Entra sign-in is fine (Ben, 2026-10-21). The production pattern is decided at M8.
- **Bring:** the 1-page hosting proposal (`01-architecture.md` §1, §7, §8) and a cost estimate.
- **After:** file or update the IT tickets (`02` §4).

#### Step 2. Entra and Azure working session · *M2*
- **Runbook:** [`06-azure-entra-setup.md`](06-azure-entra-setup.md) has every command, labelled IT / Dev.
- **Who:** Vincent Brown (Entra / app permissions), Tim Webb (IT infra), Alicia Avellaneda-Cruz (IT PM). Optional: Tre.
- **Why now:** sign-in, roles and the test environment all hang off this. It also creates the Graph permissions SharePoint and email need later.
- **Leave the meeting with:**
  - [x] two app registrations (SPA + API) with the settings in `03` B-04 notes (v2 tokens, `access_as_user` scope, redirect URIs)
  - [x] the 8 `CCQ.*` app roles and the `SG-CCQ-*` security groups (B-26 later added a ninth, `CCQ.PricingLead`: confirm IT created it and its group)
  - [x] the test resource group, and Ben's access to it
  - [x] GitHub → Azure OIDC trust for deployments (plus a second credential for GitHub's immutable subject format, `06` B8)
  - [ ] the Graph permissions requested (`Sites.Selected`, `Mail.Send` limited to the CCQ mailbox). **Not done at M2** (checked 2026-10-21: QuoteFlow-SPA has only the sign-in permissions, QuoteFlow-API has none). Moved to **M7**. Not blocking: attachments go to Blob and email is off until then.
- **After (build):** **B-20** (Bicep + deploy pipeline, first deploy to test), then switch sign-in to Entra. From here on, every review uses the test URL.
- **Done 2026-10-21:** first deploy to `https://quoteflow-test.azurewebsites.net` with Entra sign-in. Bicep is still open (`03` B-20).

### Phase 2: Connect real data

Request all four of these as soon as Step 1 is done. They can run in any order; the order below is by importance.

#### Step 3. Salesforce · *M3*
- **Who:** Rachel Dew (Salesforce admin), Zac Cairns (knows the SF objects), Graham Parle (Sales Ops). Optional: Cory McGahan.
- **Why first of the integrations:** every quote starts from a Salesforce opportunity. It's on the "never cut" list, and real opportunities make every later review more convincing.
- **Leave the meeting with:**
  - [x] a **read-only** integration user. Done differently: an **External Client App** with the client credentials flow, straight on the **production org** (production data approved, D-23), live since 2026-10-24
  - [x] the real API names for every custom field: read with `describe()` (`fieldMap.ts`, 2026-10-24). Zac / Graham still confirm what some fields *mean* (`TODO(M3)` in the file)
  - [x] which field holds the ERF number: `ERF_Number__c` (free text; the ERF linkage report shows how reliable it is)
  - [ ] the source of truth for customer and ship-to: SF Account or ERP (D-18). MVP default: SF Account
  - [x] which SF stages count as "won" / "lost": all 14 stages mapped in `sf_stage_map` (migration 0020)
- **After (build):** done 2026-10-24: `fieldMap.ts` filled in, `SF_MODE=live` on test. Still to do: reconcile the prod sync against the SF report (B-22).

#### Step 4. Pricing history · *done differently (2026-10-22)*
- **Who:** Cory McGahan (the export), Gemma Cebolla (Sr Dir Pricing).
- **What changed:** no live connection. The pricing app is unsupported and being retired as QuoteFlow takes over its job, so its history is Cory's export (approved), imported by an Admin (Admin → Integrations → Pricing history). The route question (A/B), the view names and the formats are settled by the export itself.
- **Still to do:**
  - [x] the real ERF format (ERF<yy>-<n>, EP<yy>-<n> for older ERFs): in `pricing_ref_formats`
  - [ ] import the export in test (Admin), then in prod at B-22
  - [ ] Gemma's confirmation of **who may see pricing history, pricing, margin and capital** (today: Pricing, PricingLead, Eng leads, Approver, Leadership, Admin) and the B-15 open points (net capital 0, BPRs on the history page only)
  - [ ] whether Cory takes a final export when the old app is switched off, and what happens to in-flight ERFs (D-30)

#### Step 5. SharePoint and email · *M7*
- **Who:** the IT SharePoint / M365 admin, Bailey (folder structure), Tre.
- **Why:** attachments and email alerts. Both have fallbacks (Azure Blob storage; in-app alerts only), so this is last of the access requests.
- **Leave the meeting with:**
  - [ ] the SharePoint site and library, with `Sites.Selected` (write) granted on that site only, plus a test site
  - [ ] the folder convention agreed with Bailey (`CCQ/{quote_number}` today, or whatever the ERF restructure for Ranger needs)
  - [ ] confirmation that malware scanning (Defender) is on for that site, and a retention rule for removed files
  - [ ] the shared mailbox (`ccq-noreply@`) and the `Mail.Send` access policy limited to it
- **After (build):** set the site/library and mail settings, send one real email, run the live SharePoint test.

#### Step 6. Data dictionary and metric definitions · *M6*
- **Who:** Brennan Paul (or a D&A analyst), Zac Cairns, Graham Parle.
- **Why:** leadership will judge the dashboards. Agree the definitions before they see numbers, so the conversation is about the business, not the math.
- **Leave the meeting with:**
  - [ ] each MVP field's owner, source and allowed values agreed
  - [ ] the dashboard definitions accepted, or changes listed: win rate (Expired is not a loss), capture rate, cycle time minus holds, time windows
  - [ ] agreement that MVP dashboards are labelled "operational, not certified"
  - [ ] ~~the post-MVP plan to copy CCQ data into Fabric~~ superseded by L-8: the copy is now MVP work (Step 6a)
- **After (build):** small SQL edits in `packages/db/sql/analytics/`.

#### Step 6a. Fabric data landing · *MF* (added 2026-10-24)
- **Who:** Brennan Paul + the D&A engineer who'll own the workspace; Oliver Kade or Tim Webb (IT); Oleg Yarovinski optional.
- **Why:** L-8 (Oleg + Brennan): all new data QuoteFlow creates is stored in Pretium's Fabric tenant. The plan is Fabric mirroring of the CCQ Postgres database (`01-architecture.md` §6.1). It's mostly Azure and Fabric setup with long-ish lead times (capacity, tenant settings, a server restart; prod needs no VNet data gateway, because it uses public access like test, decided 2026-11-12), so ask early.
- **Leave the meeting with:**
  - [x] D-FB1: a continuous mirror is enough; Postgres stays the app's store (Brennan Paul accepted the mirroring plan, 2026-10-26)
  - [ ] D-FB2: the table list (SF snapshot and pricing history in or out)
  - [ ] D-FB3: test Postgres moves off Burstable (cost approved)
  - [ ] D-FB4: workspace per env, capacity, item owner (service principal), tenant settings on, who reads commercial columns, latency target
  - [ ] D-FB5: whether a running prod mirror is part of the Nov 13 bar
  - [ ] IT: a restart window for the mirroring parameters; the prod gateway subnet
- **After (build):** B-27. Built 2026-10-26: `_json` companions + CI guards, deploy-time stop/start, the status check and the T-SQL twins. Still to do: Bicep changes, set `FABRIC_WORKSPACE_ID` / `FABRIC_MIRRORED_DB_ID` (GitHub `test` environment variables + App Service settings), the test mirror tie-out; prod with B-22.
- **Bring to MF:** D&A must mirror `audit_event_fabric` (audit JSON copies) and `sf_opportunity_snapshot` (the analytics twins read it). The deploy identity needs **Contributor** on the workspace; the app's managed identity needs **read** on the mirrored item.

### Phase 3: User feedback (run alongside Phase 2)

Run these in the order a quote moves. Each session: a short live demo, then the questions. Record what you hear in the matching step of `03-build-steps.md` and fix within days, not at the end. **See §4 for exactly what to show and ask in each.**

#### Step 7. Intake and qualification rules · *M4*
- **Who:** Jim Zweifel (upfront engineering lead), Danielle Leu (Product Commercialization), a sales leader (Matt Graden or Jack Gordon's delegate), Jordan Albin (KAM). Run with Bailey.
- **Why first:** intake quality is engineering's #1 complaint, and every later stage uses what intake captures.
- **Leave the meeting with:** the final intake field list and which fields block submit; who decides G1; the scoring attributes (advisory only); whether value/volume screens are warnings and at what numbers.

#### Step 8. KAM usability review · *R1*
- **Who:** Jordan Albin plus 1 to 2 KAMs (e.g. Linda Vinegar, Josh Edmonson), a sales leader, Danielle Leu. Run with Bailey.
- **Why:** if KAMs see this as "a second tool", adoption fails. They are the people who must use it every day.
- **Leave the meeting with:** a list of usability fixes; who approves priority and ship-to overrides (D-OA); whether KAMs may see peers' priority scores.

#### Step 9. Engineering review · *R2*
- **Who:** Jim Zweifel, Faron Ipox (capacity), Jeffrey Pitrak (supply chain / capacity), Danielle Leu. Optional: Paul Slomkowski.
- **Why:** the engineering queue is the core of the MVP and the main bottleneck the app is meant to fix.
- **Leave the meeting with:** the G2 fields and capacity evidence confirmed; who backs up Jim as assigner; whether engineers see capital figures on their own quotes.

#### Step 10. Pricing, Final Review, outcome and hand-off · *R3*
- **Who:** Gemma Cebolla + a pricing analyst, Jennifer Solomon (Finance cost-to-serve), the Final Review approver candidate(s), Matt Graden. Optional: Amanda Cronkhite (hand-off), Nicole Donnelly / Anne DeSmet.
- **Why last:** these are the last stages a quote reaches, and they depend on the approver and outcome decisions in Step 11.
- **Leave the meeting with:** the G3 submit rules; the G4 approval rules; the outcome reason codes; validity; the hand-off fields.

#### Step 11. Business decision package (async)
- **Who:** Bailey prepares; Sarah Brennan decides; Darren and Oleg Yarovinski consulted.
- **Why now:** these decisions are already built as provisional settings, so the app won't wait. But UAT should test the **real** rules, so they need to land before Phase 4.
- **Decisions needed:**
  - [ ] **D-10** who approves at Final Review (names for `SG-CCQ-Approver`), and any approval tiers
  - [ ] **D-15** outcome categories, reason codes and who closes the quote
  - [ ] **D-12** quote validity default (30 days today), and whether "revalidate without re-quote" is needed
  - [ ] **D-11** what "capital ready" means before Final Review (add to `04`)
  - [ ] **D-K1** can KAMs see peers' priority scores
  - [ ] **D-02** Process Owner and Knowledge Steward (who approves config changes after go-live)
  - [ ] **Gate owners:** confirm who decides each gate. Today that's in code; making it editable in the admin console is a security change (see B-19 note).
- **After (build):** Admin enters each decision in the admin console and marks it approved. No code change.

### Phase 4: Harden and get ready to go live

#### Step 12. Security hardening (build) · *B-21*
- **Who:** Ben.
- **Why now:** on the version stakeholders have agreed, so the tests cover the final screens and rules.
- **Work:** permission tests for every route and role, RLS and redaction tests, rate/upload limits, dependency and secret scans, accessibility and 390 px mobile pass, a 50-user load test, the runbook draft.
- **Status (2026-10-27):** most of this is built; see `03-build-steps.md` B-21. Left: the load test against test, then M8. The runbook draft is `docs/gate/runbook.md`.

#### Step 13. Security review · *M8*
- **Who:** Oliver Kade (or an IT security delegate), Chris O'Brien. Optional: Tre.
- **Why:** this is the input to the Gate 3 design sign-off, and IT won't host it in production without it.
- **Leave the meeting with:**
  - [ ] the threat model, permission matrix, RLS and audit approach accepted, or a list of fixes
  - [ ] the plan for the light pen test during UAT (U4)
  - [ ] the production access pattern confirmed

#### Step 14. Support model and production data · *M9*
- **Who:** Oliver Kade, Chris O'Brien, Tim Webb, Alicia Avellaneda-Cruz, Darren. Then a short follow-up with Bailey for the UAT cohort.
- **Why:** production data and a support owner are the last two things that decide whether MVP counts.
- **Leave the meeting with:**
  - [ ] **production-data approval confirmed** (if not: UAT runs on the SF UAT org and is "UAT-ready on masked data")
  - [ ] who's on call, the runbook accepted, prod deploy approvals, backup/restore, the hypercare window
  - [ ] Rachel Dew asked to switch the integration user to production
  - [ ] the UAT cohort named by role, and their group membership requested from IT

#### Step 15. Production load and UAT pack (build) · *B-22, B-23*
- **Who:** Ben (+ Bailey for the UAT pack).
- **Work:** deploy prod, run and reconcile the Salesforce prod sync, purge synthetic data, check UAT users sign in with the right roles; write the UAT scripts and a 1-page quick-start per role; add the in-app **"Report an issue"** button; set up the defect board.

### Phase 5: UAT and sign-off

#### Step 16. UAT sessions · *U0–U5*
- **Who / what:**
  - **U0** all testers: how to test and report issues
  - **U1** KAMs + sales leader: intake, G1, outcome
  - **U2** Jim's team + Faron: queue, Engineering Review, capacity, G2
  - **U3** Pricing, approver, leadership: quoting, Final Review, dashboards, override log
  - **U4** IT security: access test (pen test light)
  - **U5** Zac, Graham, D&A: tie-out, spot-checking CCQ against Salesforce and the pricing app
- **Goal:** every P0 feature passes with the real gate-owner candidates; all severity 1 and 2 defects fixed.

#### Step 17. Sign-off · *U6, B-24*
- **Who:** Darren, Bailey, Tre, Ben, gate-owner candidates (Jim, Gemma, the approver), Oliver / IT.
- **Leave the meeting with:** signed UAT and the Gate 4/5 package accepted (design, traceability, test results, defect log, runbook, release notes, P1/P2 backlog). **That's MVP.**

---

## 4. Feedback to collect, by part of the app

Use this as the agenda for Steps 7 to 10. "Today" is what the app does now (provisional, all changeable in the admin console unless marked *code*).

| Part of the app | Session | Questions to ask | Today |
|---|---|---|---|
| **Intake wizard** (4 steps) | M4, R1 | Is this the right field list? Which fields must block submit? Is neck finish and packaging right? Is it faster than the ERF? Does it work on a phone? | Blocks on: SF opportunity, customer, ship-to, product family, resin, volume. Everything else is a warning |
| **Priority score** | M4, R1 | Right 7 attributes? Do the tiers look right on real examples? Can KAMs see each other's scores? | PRD attributes, neutral weights, advisory only; peers' scores visible |
| **G1 qualify** | M4 | Who decides? Should value/volume minimums warn, and at what numbers? Can a sales leader qualify their own deal? | Sales leader decides, not on their own deals; no minimums set |
| **Overrides** (priority, ship-to, queue position) | R1 | Who approves each? Is the justification rule right? | Priority: sales leader or eng lead. Ship-to: KAM, logged. Queue: eng lead |
| **KAM home page** | R1 | Is this what a KAM needs on Monday morning? | Drafts, returned work, open quotes, expiring proposals, capture rate |
| **Engineering queue** | R2 | Is the sort order right? Are 3 / 10 business days the right aging buckets? Who backs up Jim? Should accept be lead-only? | Tier, then score, then age; no backup named |
| **Engineering Review + capacity evidence** | R2 | Right fields per process (e.g. assembly has no cavitation)? Does "Capital required" need capacity evidence? Should engineers see capital figures on their own quotes? | Process, machine, plant, cavitation, cycle time + 1 capacity row; engineers can't see numbers |
| **Pricing record (G3)** | R3 | Should "costing completed" be required? Should "capital not approved" block? Does Pricing want its own queue aging? Should Pricing be able to correct the ERF number? | Warns, doesn't block; borrows engineering's buckets |
| **Final Review (G4)** | R3, D-pack | Who approves? Tiers by capital or revenue? | Any member of the Approver group; not the KAM or the price approver |
| **Outcome + validity** | R3, D-pack | Right reason codes? Allow "Expired" before the validity date? Is the SF stage-mismatch flag too noisy? 30-day validity? | Provisional codes; expired early needs a note; flag only on outcomes |
| **Hand-off record** | R3 (Amanda) | Are these the fields Commercial Activation needs? | Evidence, CER/BPR IDs, receiving role/contact, date |
| **Notifications** | R2, R3 | Right people alerted for each event? Should the 7 AM digest skip weekends? | Arrival, assign, return, approval and G4 alerts; digest every day |
| **Dashboards + analytics** | M6, R3 | Are the definitions right? Is 50% the right "low capture" line? Who sees the adoption report? | Labelled "operational, not certified" |
| **Pipeline board, list, export** | R1, R3 | Should "age" mean the same thing everywhere (calendar vs business days)? Is a region filter needed on the list? | Calendar days on the board, business days in the queue |
| **Admin console** | Bailey | Who owns config after go-live (Knowledge Steward)? | Bailey approves as interim Admin |

---

## 5. Integrations checklist

| Integration | Who grants access | What we need from them | Fallback if it slips | Done when |
|---|---|---|---|---|
| **Azure hosting** | Oliver Kade, Tim Webb | Resource groups, OIDC trust | **None.** UAT moves day for day | [x] app deployed to the test URL (2026-10-21) · [ ] prod (B-22) |
| **Entra sign-in** | Vincent Brown | 2 app registrations, 9 roles (B-26 added `CCQ.PricingLead`), groups | Dev mode (not valid for UAT) | [x] real users sign in on test (2026-10-21) · [ ] UAT cohort in the right groups (B-22) |
| **Salesforce** | Rachel Dew (access), Zac / Graham (fields) | Read-only integration user, field API names | **None for MVP** (never cut) | [x] live on the production org (2026-10-24) · [ ] prod sync reconciles to the SF report (B-22) |
| **Pricing history** (B-15: import, no live connection) | Cory McGahan (export), Gemma Cebolla | The export; who may see it | Typed-in Legacy ERF # | [ ] export imported in test, then prod |
| **SharePoint** | IT M365 admin | Site, library, `Sites.Selected` | Azure Blob storage | [ ] live test passes; folder convention agreed |
| **Email** | IT M365 admin | Shared mailbox, `Mail.Send` policy | In-app alerts only | [ ] one real email sent from the mailbox |

---

## 6. Who you need, at a glance

| Person / function | Steps | What you need from them, in one line |
|---|---|---|
| **Darren Miller** (sponsor) | 1, 11, 14, 17 | Approvals, escalation, scope calls |
| **Bailey Schmitt** (product owner) | 5, 7–11, 15–17 | Runs reviews and UAT, decision package, interim config approver |
| **Tre Curry** (coordination) | throughout | Unblocking, tickets, Asana |
| **Oliver Kade** (VP IT) | 1, 13, 14, 17 | Hosting, security, support, prod-data approval |
| **IT: Vincent Brown, Tim Webb, Alicia Avellaneda-Cruz, Chris O'Brien** | 2, 13, 14 | Entra, Azure, tickets, support |
| **IT M365 / SharePoint admin** | 5 | SharePoint site permission, mailbox |
| **Brennan Paul** (D&A) | 1, 4, 6, 6a, 14 | Prod-data approval, data definitions, Fabric data landing (L-8) |
| **Rachel Dew, Zac Cairns, Graham Parle** (Salesforce) | 3, 6, 14, 16 | SF access, field names, tie-out |
| **Cory McGahan** (IT, pricing data) | 4 | The pricing-app export (done; a final one at switch-off?) |
| **Gemma Cebolla** (Pricing) + pricing analyst | 4, 10, 16, 17 | Who sees pricing, G3 rules, pricing UAT |
| **Jim Zweifel** (upfront engineering lead) | 7, 9, 16, 17 | Intake fields, queue, G2, engineering UAT |
| **Danielle Leu** (Product Commercialization) | 7, 8, 9 | Intake and stage definitions |
| **Faron Ipox, Jeffrey Pitrak** (capacity) | 9, 16 | Capacity evidence fields |
| **Sales leader** (Matt Graden / Jack Gordon) | 7, 8, 10, 16 | G1, overrides, outcome ownership |
| **KAMs** (Jordan Albin + 1–2) | 7, 8, 16 | Intake usability, KAM UAT |
| **Final Review approver candidates** | 10, 16, 17 | G4 rules and UAT |
| **Sarah Brennan** (CCO), **Oleg Yarovinski** | 11 (async via Bailey) | Approver, outcome taxonomy, stage model |
| **Jennifer Solomon** (Finance), **Amanda Cronkhite** (hand-off) | 10 | Costing checkpoint; hand-off fields |

---

## 7. If time runs short

The original cut list (`02` §3) is mostly built already, so cutting now means **not connecting** something live. Cut in this order, agreed in advance with Darren:

1. Pricing app: KAMs and Pricing type ERF/BPR numbers by hand.
2. SharePoint: store attachments in Azure Blob instead.
3. Email: in-app alerts only.
4. Analytics: show only time-in-stage and pipeline by stage until D&A agrees the rest.

**Never cut:** sign-in and roles, audit, the stage engine, intake, the engineering queue, gate decision records, outcome + reason codes, Salesforce read.

---

## 8. Remaining steps to MVP (updated 2026-11-09, Ben's plan: every FB step built this week)

> **Pilot-group UAT: Nov 13 to Nov 20, 2026** (Ben, 2026-11-10). The Nov 9 to 13 sessions (U0 to U6) come first. An AI dry run of every UAT script against a local copy of the app runs before the pilot: prompts in `prompts/uat-dry-run/`, reports in `docs/uat/dry-run/`. It finds defects early and does not replace business UAT or sign-off.

**Where we are.** The core app and FB-01 to FB-05 are built and merged. The test site runs on Azure with Entra sign-in and production Salesforce, and the test Fabric mirror works. UAT started today (U0 and U1). Open: FB-06 to FB-11, prod, the rest of UAT and the gate package.

**How every FB step can land this week.** CLAUDE.md rule 4 lets an open decision ship as provisional config that an Admin changes later. So no step waits for a decision: each prompt carries explicit provisional defaults, and a value a person has not supplied ships provisional or inactive and is listed in the config snapshot. The Nov 13 gate then counts these features as built and tested, with their values still provisional where the business has not signed off.

### The schedule

| # | When | Step | Who | What has to be done | Done when |
|---|---|---|---|---|---|
| 1 | Mon Nov 9 | Tracker, then **Wave 4a** | Ben; four Claude Code sessions | Paste the tracker rows (`feedback/tracker-updates-2026-11-09.md`). Start **FB-11** (Sonnet), **FB-06** (Sonnet), **FB-07** (Opus) and **FB-10** (Sonnet) at the same time: they touch intake, engineering, Quoting and G3, and scoring. Every migration is renumbered on rebase (the prompts say how) | Four draft PRs, `pnpm verify` green |
| 2 | Mon Nov 9 | Ask the people, in one message each | Ben, Bailey | See "What only people can supply" below. Send today: the answer to the Finance role (IT), lists (Jim, Danielle), the workbook and template (Kal, Gemma, Stacy), Paul's engineer pairs | Each has a name and a date |
| 3 | Mon Nov 9 | Azure: test what-if, then apply; load test; IT batch | Ben (PC with `az`) | `03` B-20 and B-21; ask IT for `rg-ccq-prod`, the written prod-data approval, the UAT cohort, the M7 grants and an alert email | What-if and p95 recorded; IT items owned |
| 4 | Mon Nov 9 to Tue Nov 10 | UAT staging; **U2** engineering UAT | Ben, Bailey, Jim's team | Stage the quotes (`docs/uat/README.md`). Run `scripts/engineering.md` on today's build. Record the Fabric tie-out (B-27) | U1 and U2 signed |
| 5 | Tue Nov 10 | **Merge Wave 4a**; start **Wave 4b** | Ben | Merge in this order as each is green: FB-11, FB-06, FB-10, FB-07. Start **FB-09** (Sonnet) when FB-11 merges and **FB-08** (Opus) when FB-07 and FB-11 merge | 4a on `main`; 4b started |
| 6 | Tue Nov 10 to Wed Nov 11 | Prod infrastructure (independent of the app code) | Ben + IT | Bicep apply to prod (what-if first), Key Vault secrets, Postgres restart, Salesforce prod sync and reconciliation, UAT users, alert email and a test alert (`03` B-22) | Prod runs on approved data |
| 7 | Wed Nov 11 | **Merge Wave 4b**; deploy to test | Ben | Merge FB-09 then FB-08. Deploy `main` to test. Run `pnpm verify` and the Playwright suite on the merged build | One green `main` on test |
| 8 | Wed Nov 11 | UAT scripts for FB-06 to FB-11 (**FB-06 and FB-10 done 2026-11-10**: `engineering.md` Part E, `pricing.md` Part F, `approver.md` Part D, new `priority-calibration.md`); **U4** security | Claude Code, Bailey, IT security | Update `docs/uat` (scripts, quick-starts, `print.html` and `public/help/quickstart.html` together) for the new screens. Run `security-access.md` | Scripts match the build |
| 9 | Thu Nov 12 | **U3** (pricing, approver, leadership) and **U5** tie-out; defects | Bailey, testers, Zac, Graham, D&A, Ben | Run `pricing.md`, `approver.md`, `leadership.md` and `tie-out.md` on the merged test build. Fix Sev-1 and Sev-2 same day | Sev-1 and Sev-2 clear |
| 10 | Thu Nov 12 (evening) | Deploy to prod; tag and freeze | Ben | Deploy to prod, purge synthetic data, config approval pass (every provisional value listed in `docs/uat/config-snapshot.md`), tag `v0.9.0-uat`, re-run the load test | Prod live on the frozen build |
| 11 | Fri Nov 13 | Gate package; **U6** sign-off | Ben, Bailey | Refresh `docs/gate/` and tick B-24 | Signed UAT: MVP |

**The fallback rule.** If a step's PR is not green by **Wed Nov 11, 2 PM**, it does not go in the freeze: it moves to pilot readiness and its UAT script step is struck. Drop in this order, least to most important: FB-12 and FB-10 (inactive anyway; FB-10 is merged and ships as it is without FB-12), FB-09, FB-08, the rest of FB-06. FB-11 and FB-07 are the ones Pricing is waiting for.

### What only people can supply, and what ships if they don't

| Step | Needed from | By | If it does not arrive, this ships |
|---|---|---|---|
| FB-06 | **In (inbox, Nov 4):** Paul's engineer pairs (seeded as provisional suggestions) and the link to Kal's blank *Pretium Project Workbook Template.xlsx* (A-030: **2026-11-10:** the one-page tab is named **CER BOM**; Kal says the same file is also the estimate workbook). **Still needed:** Kal's minimum fields; Engineering: pack-out and two-step confirmation (A-014); ~~the estimate workbook (F-026)~~ (identified and mapped 2026-11-10; Kal's answers recorded; three open points for Paul and Pricing) | Tue | BOM upload (no extraction); a single assignee with the seeded suggestions; two-step and pack-out as optional fields; the F-026 mapping is written and no fields were added |
| FB-07 | ~~IT: the Finance app role and group (A-032)~~ (**closed 2026-11-10**: `CCQ.Finance` and `SG-CCQ-Finance` exist; Ben adds the Finance testers to the group); Gemma and Stacy: the costing and ROI templates (A-031) | Tue (role), Thu (templates) | Uploads and versions without the one-page summary. The pricing lead can still upload the ROI model for Finance (fallback in the matrix) until a Finance tester is in the group |
| FB-14 | Stacy: confirm the payback headline cells and add the `QF_` defined names; draft → final date; 360 vs 365 days in the Capacity Exhibit. Gemma: the new costing template and its cells; whether every role may see the extracted figures. Both: is `0. Financial Summary` the one-pager (A-031, partly received 2026-11-11) | Before the pilot | The payback summary works on today's draft layout (addresses fall back until the names exist); a moved cell shows "not found" (never blocks); costing uploads show "No summary is set up" until the new template's map is added in Admin; `model_summary_visible` can switch the figures off without a deploy |
| FB-08 | Gemma: the exception approver (A-012 closed Nov 9: Net 15 and Net 30 are both standard); Bailey with Oleg and Sarah: the extra approval for customer-funded quotes (A-035); D-002 tiers | Wed | Net 15 and Net 30 standard, the PricingLead approving exceptions, funding to Engineering, the extra approval and tiers present but off |
| FB-09, FB-13 | ~~Jim: active plants and machine types~~ (**received 2026-11-10**, `feedback/inputs/plants-machine-types.md`); ~~Danielle: resin, market and product family lists~~ (**received 2026-11-09** with PCR, additive and the "Other" rule, `feedback/inputs/value-lists-danielle.md`; the market list moved to FB-12); Bailey: D-016 and D-006; plant pack-out standards (A-028) | Tue | **Built 2026-11-10.** The "Other" rule, Danielle's lists (product family and resin approved), the packaging-note cap and the sign-off flow; a mandatory-fields proposal for Bailey. **Plants and machine types: received 2026-11-10 and loaded by FB-13** (Jim Zweifel's 22 locations and 14 machine types, approved; nothing left for Jim) |
| FB-10 | Sales and Marketing leadership: D-004 (weights, points, bands); ~~Danielle: the platform-guide column mapping~~ (received 2026-11-09; minimums corrected, migration 0035) | Thu | An inactive draft scoring model and the preview; live scoring unchanged; guardrail warnings present but off |
| FB-11 | Nothing. Dunnage wording is provisional (A-033) | | Ships as built |
| FB-12 | **In (Nov 9):** Melanie Rasche's market and sub-market list and points by sub-market, 80 / 50 / 20 (`feedback/inputs/markets.md`). **Still needed:** her answers on Sun Care and Home Care › Non-Core; D-004 weights and tiers | Wed 2 PM | **If not green by Wed 2 PM, FB-10 ships as it is** (inactive draft keyed by market, old market list) and FB-12 merges after UAT |

**Risks to watch.**
1. Six PRs changing migrations, the permission matrix and intake in two days. The merge order above exists to keep conflicts small; each session renumbers its migration on rebase.
2. UAT time for six new features is short (Thu). Expect Sev-2 findings; the fallback rule protects the freeze.
3. IT: the prod resource group and the written prod-data approval are on the critical path for step 6, and (Finance role done 2026-11-10) the Finance testers still need adding to `SG-CCQ-Finance`.
4. Provisional values in live use: a person has to sign off each one before the pilot (they are listed in `04` §2a and the config snapshot), but not before Nov 13.
