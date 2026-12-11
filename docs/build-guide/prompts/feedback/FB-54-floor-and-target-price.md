# FB-54 · A floor and a target price at Final Review (read from the costing workbook; entering a price waits on Ben)

> **Bundled (2026-12-10): this step is built in bundle D · Final Review and offer letter (FB-52, FB-53, FB-54, FB-55, in that order), in ONE draft PR on branch `claude/fb-52-55-final-review-offer`, ports 5501 · 3450 · 3451 · 4311, with ONE migration for the whole bundle.** Read `FB-52-to-63-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **third of four in bundle D; the first step to cut if the bundle runs long (it needs Ben's answer, below)** · branch `claude/fb-52-55-final-review-offer`
**Ports:** Postgres `5501` · `E2E_PORT=3450` `E2E_DEV_API_PORT=3451` `E2E_WEB_PORT=4311` · **Migration:** part A needs none; part B (only if Ben says yes) adds statements to the bundle's one migration.
**Feedback items:** N1210-05 (`docs/build-guide/feedback/inputs/feedback-2026-12-10.md`) · **Tracker rows it follows:** FB-17 (gate decisions), D-016 (Pricing approval), FB-38 (price approval on a send-back)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-52-to-63-ground-rules.md` in full.
2. **The ask** (Dec 10 Final Review walkthrough; paraphrased): the price Pricing approves today is the figure the quote goes out at. A sales director wants it treated as a **floor**: the Final Review approver may quote **at or above** it and never below; to go lower the quote goes back to Pricing; and Pricing should record **both a floor and a recommended target**. A second sales leader agreed. It is a negotiation, so the approver wants room to give a concession. Bailey liked it.
3. **The conflict you must know about.** **QuoteFlow holds no price figure on purpose** (`packages/contracts/src/pricing.ts` says so; CLAUDE.md rule 5: "no editing of pricing figures in CCQ. Costing stays in Excel and the pricing app"). Prices live in the costing workbook (`Summary` row 16, "Target Price", per 1,000 pieces) and an optional price-table attachment; the offer letter reads the piece price from the workbook. So a floor and a target **entered** in QuoteFlow, or a release price the approver types, would change a rule in CLAUDE.md. **That is Ben's decision, not yours.**
   - **Part A (build now, no rule change):** read a **floor price** and a **target price** from the costing workbook through the costing map (two new optional cells), show them read-only next to the approved price on the Quoting tab and Final Review, and show the price the **offer letter will print** beside them, with a warning when that figure is **below the floor**.
   - **Part B (only if Ben answers "yes, QuoteFlow may hold a release price" in writing to the orchestrator; otherwise do not start it):** the approver records a **release price** (per 1,000 pieces) at or above the floor, which the offer letter uses in place of the workbook figure; below the floor is refused and the only way is a send-back to Pricing. This changes rule 5: when Part B is built, update CLAUDE.md rule 5, `01-architecture.md` §6 and `04-decisions-and-risks.md` in the close-out file as a **proposal for Ben to apply**, not by editing those files yourself.
4. **Scope.** Part A in full; Part B only on Ben's yes. **Not** margins, a price entered by Pricing, negotiation history, a discount approval flow, a new permission without Ben's yes, or any change to the costing workbook's layout.
5. **You own:** `packages/domain/src/model-summary/` (the seed map and its tests), `packages/contracts/src/pricing.ts` (read shapes), `apps/web/src/components/pricing/ModelSummary.tsx` and `QuotingTab.tsx` (one block), `apps/web/src/components/final-review/ReviewScreen.tsx` (one block), `packages/domain/src/final-review/warnings.ts` (one warning), the settings seeds you add, the offer-letter service only to **read** the figure it already prints, the UAT script and quick-start lines, and the tests. Part B adds: a pricing-record column, a route and its permission, the offer-letter read.

## What the code does today (read 2026-12-10 at `ea0a6bd9`; verify before relying on it)
- The model-summary map (`app_setting.model_summary_templates`, seed `packages/domain/src/model-summary/seed.ts`, template `erf_costing_pre_makeover`) reads named cells from the uploaded costing workbook: "Target Price" per 1,000 from `Summary` row 16, contribution margin % from `Summary!B18` (headline), contribution margin $ on volume from B27, and per-variant columns. Each entry may be headline or not, and the Quoting tab renders them (`ModelSummary.tsx`). **There is no floor cell and no floor price anywhere.** (The actual workbook may or may not have one: **unverified**; ask in question 1.)
- The pricing record: `priceApprovedBy`, `priceApprovedAt`, `pricingBasisNote`, `approvedRangeNote` (words only), ERF refs, `costingCompleted`, capital readiness. A send-back at G4 (`return`) starts a new quote version and carries only the ERF and CER references forward, so Pricing's price approval is **cleared** (FB-38 explained this; Bailey's question about keeping it for re-confirmation is still open).
- The Final Review approver holds `gate.G4.decide` and `finalReview.read`, not `quoting.edit`; the Final Review screen shows price approval, basis and range read-only (`ReviewScreen.tsx` ~830 to 866). The pricing section locks when G3 advances. G4 `return` sends to Quoting or Engineering only.
- The offer letter reads the piece price per item from the workbook (`offer-letter.ts`).
- Prices are commercial figures: they go through the sensitivity registry and read shapes (Finance sees no other commercial figure, FB-42).

## Build (Part A)
1. **Two cells in the costing map.** Add optional `floor_price` and `target_price` entries to the map schema and the seed (`erf_costing_pre_makeover`), each pointing at a cell **left empty and marked unverified** until Pricing names it (a map entry with no cell reference is skipped; the screen shows "Not in the workbook"). Keep the existing "Target Price" row as it is: **do not rename it**. If the existing "Target Price" (row 16) is the same figure Pricing now calls the floor, that is a question for the pricing lead (question 1), not a decision here; the seed leaves both entries unmapped and the PR says so. A setting `final_review_price_check_enabled`, seeded **`false`**, provisional, waits on Bailey Schmitt and the pricing lead; **when it is off nothing about the screens or the warnings changes from `main`** (a test shows it).
2. **Show them.** When the switch is on and the workbook gave at least a floor: the Quoting tab and Final Review show **Floor**, **Target** and **Price the offer letter will use** (the existing workbook figure) per variant, per 1,000 pieces, in one small read-only block, labelled as read from the costing workbook (with its version and upload date). Plain words; no colour as the only signal.
3. **One warning.** New Final Review warning code `PRICE_BELOW_FLOOR` (in `warnings.ts`, shown, not blocking): "The price in the costing workbook is below Pricing's floor. Send it back to Pricing, or ask Pricing to update the workbook." Never a blocker in Part A. Add it to the warning-codes list the Admin editor and the MCP schema read, if they enumerate it.
4. **Finance** sees neither figure (sensitivity registry and read shapes; tests include Finance); every other role that can read the quote sees what it can already read.

## Build (Part B: only on Ben's written yes)
5. A nullable `release_price_per_1000` (numeric(38,6), Fabric-safe) per quote item version on the pricing record side, written only by the Final Review approver (`gate.G4.decide` holder, assigned to the quote's Final Review) while Final Review is open; refused below the floor (server rule, not the UI), refused without a floor, audited with the old and new value, cleared by a send-back. The offer letter prints it when set, else the workbook figure; the letter's readiness check warns if it differs from the workbook. A "send back to Pricing" outcome reason "Price below floor" is a value-list entry, not a new outcome. Update the docs as in the Stop check, as a proposal.

## Out of scope
Margins, negotiating history, discount approvals, a floor entered by Pricing in QuoteFlow, any new role.

## Tests
Unit: the map reads and skips the new entries; the switch off changes nothing; `PRICE_BELOW_FLOOR` at, above and below the floor, with no floor, with several variants. Integration: the Quoting and Final Review reads for the allowed roles and none for Finance; the offer letter figure unchanged. Permission matrix: every role in `ROLES`. Part B only: below-floor refusal on the server, the audit, the send-back clearing it, the letter. Playwright: Final Review with the switch on shows the block and the warning at 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey and Ben (draft them; send nothing)
1. **Ben:** may QuoteFlow hold a release price (rule 5), or must the figure stay in the workbook? (Part B waits on this.)
2. **Pricing lead:** in the costing workbook, which cell is the floor and which the target? Is today's "Target Price" row the floor?
3. **Bailey:** may Final Review ever go below the floor, and who may approve that? (The sales director said no.)
4. **Bailey:** should a send-back to Pricing keep the earlier price approval so Pricing only re-confirms it (the FB-38 question)?

## Done when
- [ ] `final_review_price_check_enabled` seeded **off**; off changes nothing (a test)
- [ ] floor and target are read from the costing workbook through the map (cells unmapped until Pricing names them) and shown read-only with the figure the offer letter will use; `PRICE_BELOW_FLOOR` warns; Finance sees none
- [ ] Part B is built only with Ben's written yes, and then rule 5's change is proposed in the close-out file, not applied; otherwise the PR says Part B was not built and why
- [ ] no new permission in Part A; `pnpm verify` passes; close-out file written (ground rules)
