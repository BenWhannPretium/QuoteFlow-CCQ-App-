# FB-50 · Pricing's engineering summary: every item side by side, the preform always shown, OEE and utilization named apart

> **Bundled (2026-12-09): this step is built in bundle B · Intake and Pricing view (FB-48, FB-49, FB-50, then FB-51), in ONE draft PR on branch `claude/fb-48-51-intake-pricing`, ports 5491 · 3430 · 3431 · 4291, with ONE migration for the whole bundle.** Read `FB-45-to-51-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **medium** effort · **third of four; independent, may run beside FB-48 or FB-49** · one draft PR · branch `claude/fb-50-pricing-engineering-summary`
**Ports:** Postgres `5493` · `E2E_PORT=3450` `E2E_DEV_API_PORT=3451` `E2E_WEB_PORT=4293` · **Migration:** none expected (this step reads data that exists). If you find you need one, take the next free number and a `when` of the largest ever merged to `origin/main` plus 1 (starting point 1795150000029).
**Feedback items:** N1209-07 to N1209-09 (`docs/build-guide/feedback/inputs/feedback-2026-12-09.md`) · **Tracker rows it follows:** FB-06 (the two-step process fields), FB-21 Part D (engineering by item), FB-43 (multi-item engineering)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-48-to-51-ground-rules.md` in full.
2. **The asks** (Dec 9, the pricing walkthrough; paraphrased, from auto-generated transcripts):
   - **N1209-07.** The ERF workbook's "ECE summary" tab gave Pricing one column per item (an 18, 28 and 40 ounce item side by side) with the numbers costing reads: plant, machine, cavitation, cycle time, OEE, PCR, preform. QuoteFlow has the data but spreads it over cards. Bailey: do **not** call it "ECE summary", but lay it out as people are used to. Ben: a small overview when the quote reaches quoting is no harm. Michael Ciccarelli: not the same format, and no file needed, if it is on the page.
   - **N1209-08.** Michael's first check is **whether a preform is used and which item**. QuoteFlow shows it only when the two-step box is ticked, so for a one-step item Pricing sees nothing and cannot tell "no preform" from "not entered". Ben: can add an explicit line.
   - **N1209-09.** Michael read "utilization after 84.5%" on the capacity evidence as the final OEE, and Ben agreed. In the app **OEE is each capacity row's "Assumed effectiveness (OEE) %"** (an engineering input) and "utilization after" is a calculated load: different numbers. Label both plainly so nobody costs on the wrong one.
3. **Scope.** One new read-only card on the Pricing (Quoting) tab. **No new data, no new permission, no gate rule, no migration, no export, no editing.** The existing cards stay (nothing Pricing relies on moves). **Not** a downloadable workbook or PDF (a print or export is a later question), the quote variance redesign (N1209-10), or a freight figure (N1209-20).
4. **You own:** `apps/web/src/components/pricing/QuotingTab.tsx` and a new component beside it, the per-item read shape in `packages/contracts/src/quotes.ts` only for what is missing (a line or two), UAT scripts and quick-starts, tests.

## What the code does today (read 2026-12-09 at `a37f95b2`; verify before relying on it)
- `QuotingTab.tsx` shows "Engineering by item" (`EngineeringPerItem`, ~195: plant, machine, cavitation and the budgetary capital per item) and an inputs card with cavitation, cycle time and the capacity evidence rows ("→ n% after", cycle time per row; ~472 to ~525).
- `eng_review` carries `twoStep`, `preformPlantCode`, `blowPlantCode`, `preformNumber` and `twoStepFreightNote` (FB-06; `packages/contracts/src/eng-review.ts` ~78 and ~247); Pricing does not show them.
- Capacity rows (`CapacityEvidenceRowBody`) carry the line's cycle time, "Assumed effectiveness %" (the OEE stand-in, never defaulted), "utilization before %" (entered) and "utilization after %" (calculated), with a level of ok, warn or over. **Find out whether a row belongs to an item or to the quote** (FB-43 made engineering per item) before you lay them out.
- Resin, PCR level and colour are intake answers per item (`pcrLevel`, `colorType`; FB-48 may have added `color_added` and `like_item_ref`).

## Build
### A. The "Engineering summary" card (N1209-07)
- A card at the top of the engineering part of the Quoting tab, titled **"Engineering summary"**, with **one column per item** (the item's name in the header) and these rows, each shown only when at least one item has a value, a missing value as an en dash (never 0): Plant, Machine, Cavitation, Cycle time (s), Assumed effectiveness (OEE) %, Utilization after (%), Resin, PCR, Colour (and, if FB-48 has merged, "Colour added" and the like item), Preform.
- Every value comes from data the Pricing tab already reads for that item; add to the per-item read shape only what is missing and say what in the PR. Where an item has several capacity rows, show them stacked in the cell in the order the existing card does. A single-item quote shows the same card with one column.
- Below 768 px wide the columns become one stacked block per item (no sideways page scroll at 320 px). Keyboard order, focus and labels as the other cards; a real `<table>` with header cells on wide screens.
- **Finance** (FB-42): the card goes through the same read shapes and redaction as the figures it repeats, and a permission-matrix test includes the Finance role. Every other role sees what it sees today.

### B. The preform line (N1209-08)
- Row **"Preform"**: **"Not used"** when engineering has saved the item's review and `twoStep` is false; **"Used: preform plant <plant>, blow plant <plant>, preform <number>"** when true (omit a part that is blank; show plant names the way the Pricing tab already shows plants, not codes); **"Not entered yet"** when the item has no engineering review. The freight note stays where it is (a note under the card is fine; do not add a figure).

### C. OEE and utilization named apart (N1209-09)
- In the new card and in the existing capacity lines, label the engineering input **"Assumed effectiveness (OEE) %"** and the calculated load **"Utilization after (%)"**, and add one hint under the card: "Utilization after is how full the line is once this item runs. It is not the OEE." No formula changes.

## Out of scope
A workbook, PDF or print layout; any new engineering field; changing what Engineering enters; the quote variance (N1209-10).

## Tests
Unit or component: the preform line's three states; a single-item and a three-item quote; a missing value shows an en dash; the stacked layout at narrow width; the labels. Integration (real Postgres): the per-item read shape includes what the card needs for a multi-item quote; **every role in `ROLES` allowed and denied** as the Quoting tab read already is, and Finance sees no more than it did. No migration test unless you added a migration. Playwright: an engineer completes two items (one with a preform, one without), Pricing opens the Quoting tab and sees both columns and the right preform lines; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey and Ben (draft them; send nothing)
1. Ben, to Michael: the 84.5% he looked at is the **utilization after**; the OEE is the "Assumed effectiveness" figure on the same row. Does he have what he needs?
2. Ben and Bailey, to Michael: what is the "PTF form" he listed, and is anything on it or on the ECE summary still missing from this card?
3. Is a printable or downloadable version wanted (Michael said the format need not match)?

## Done when
- [ ] the Quoting tab has an "Engineering summary" card, one column per item, read-only, from data Pricing already reads, stacked on narrow screens
- [ ] the preform shows as Not used, Used (plants, number) or Not entered yet; the OEE and the utilization after are labelled apart
- [ ] no new permission, no gate change; Finance sees no more than before (tested for every role)
- [ ] `pnpm verify` passes; a migration only if one was needed; close-out file written (ground rules)
