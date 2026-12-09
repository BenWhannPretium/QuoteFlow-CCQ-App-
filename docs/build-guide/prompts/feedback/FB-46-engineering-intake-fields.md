# FB-46 · Engineering and intake fields from the Dec 8 walkthroughs: colour letdown %, MDPE, round-item depth, like item, and the redundant mold cost field

> **Bundled (2026-12-09): this step is built in bundle A · Engineering (FB-45, then FB-46), in ONE draft PR on branch `claude/fb-45-46-engineering`, ports 5481 · 3320 · 3321 · 4202, with ONE migration for the whole bundle.** Read `FB-45-to-51-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **second of three, starts after FB-45 has merged** · one draft PR · branch `claude/fb-46-engineering-intake-fields`
**Ports:** Postgres `5482` · `E2E_PORT=3330` `E2E_DEV_API_PORT=3331` `E2E_WEB_PORT=4203` · **Migration:** the next free number after `origin/main`'s last journal entry (0074 if FB-45 added 0073); journal `when` = the largest ever merged to `origin/main` plus 1 (starting point 1795150000025; recompute per the ground rules).
**Feedback items:** N1208-02 to N1208-06 (`docs/build-guide/feedback/inputs/feedback-2026-12-08.md`) · **Tracker rows it follows:** FB-02 and FB-09 (intake fields and value lists), FB-22 and FB-23 (the Engineering tab and cost lines)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-45-to-47-ground-rules.md` in full.
2. **The asks** (Dec 8 walkthroughs; paraphrased, from auto-generated transcripts):
   - **N1208-02.** Pricing and finance need the material split by percentage. Bailey agreed to add a **colour letdown ratio (%)** field in the engineering section. The real ratio is often unknown until a colour sample is run; a guess is acceptable and the "advance with risk" note covers the rest.
   - **N1208-03.** The engineering lead found a mold cost field redundant next to head tooling and freight; Ben agreed to remove it. **The transcripts do not say which field.** FB-45 removes the typed budgetary capital estimate, which is the most likely reading.
   - **N1208-04.** A 50/50 HDPE and LDPE blend ("MDPE", squeezable) fits neither the percentage fields nor the Resin dropdown: add MDPE or a blend option to the Resin list.
   - **N1208-05.** For a round item, depth is unclear: the answer is "enter the diameter".
   - **N1208-06.** A "like items reviewed" step: Pretium may already make a similar bottle. A checkbox means nothing, so an **optional like-item field**; Engineering fills it for now (KAMs lack product visibility). A session with the sales-operations lead on how KAMs find like items is still to be held, so build only the small, safe version.
3. **Scope.** The Engineering tab's solution fields, the Resin value list and its help, the intake help for depth. **Not** the cost lines (FB-23, FB-45), the other material breakdown asked for (regrind, layer structure, green and trim weight: **not agreed**, record N1208-08), a KAM-side like-item search, a Salesforce product search, or any gate rule.
4. **You own:** `packages/contracts/src/eng-review.ts`, `packages/db/src/schema/workflow.ts` (`eng_review` columns only), `apps/api/src/services/engineering.ts` and `engineering-view.ts`, `apps/web/src/components/engineering/EngineeringTab.tsx`, the engineering summary Pricing reads (`QuotingTab.tsx`, read-only line), the Resin value list and the `intake_field_help` entries (seed and guarded data migration), the migration and its test, the UAT scripts and quick-starts, their tests.

## What the code does today (read 2026-12-09 at `044a2237`, after FB-43 and the MCP steps had merged; verify before relying on it)
- **Engineering solution fields** live on `eng_review` (one row per item), written by `EngReviewBody` and shown in `EngineeringTab.tsx`; Pricing reads a read-only summary. New optional fields in FB-22 and FB-23 (`machinePlatform`, `moldLeadTime`, `packMethod` and others) show the pattern: a nullable column, a contract entry with a length or range, a form field, a read-only line for Pricing, an audit of the change.
- **Resin** is a required intake answer (`present('resin')`, `hybrid.ts` ~29; `settings.ts` ~83-92, ~283-295) with help text and an "Other" path that asks for a resin grade. The list of resins is config (a value list; **find where**, FB-09). Percentage fields for PCR and additives exist; a blend has no place today.
- **Depth** is `depth_mm` ("Depth (mm)", `apps/web/src/intake/model.ts` ~112, `Steps.tsx` ~1420) with help from `intake_field_help`.
- **No like-item field exists** anywhere in the app (a search for "like item" in `apps` and `packages` finds nothing in code).

## Build
### A. Colour letdown ratio (N1208-02)
- `eng_review.color_letdown_pct`: nullable `numeric(5,2)` (0 to 100), **optional**, never required by any gate rule. Contract `numberFrom(0, 100, '%')`, shown on the Engineering tab beside the other material or solution fields with the label "Colour letdown ratio (%)" and a hint in plain words ("Your best estimate. It is often confirmed after a colour sample."). Shown read-only on the Engineering summary Pricing reads, labelled the same, blank when empty (never 0). Audited like the other fields. A re-quote copies it (check how the other optional engineering fields are copied and do the same). FB-43's "Copy from Item N" is driven by a setting listing the copyable fields (`copy-from-item.ts`): do not add the new fields to it; list "should these be copyable?" as a question.
- Spell the label as the rest of the app does (look at how "color" is spelled in existing labels and match it).

### B. MDPE (N1208-04)
- Add **"MDPE (HDPE / LDPE blend)"** to the Resin list **as config**: the seed and a guarded data migration that adds it only where it is absent and the list is not approved or Admin-edited (the 0058/0060 pattern). **Read every place that keys on a resin value first** (process or machine routing, scoring inputs, the offer letter's specification rows, the Salesforce prefill and the Salesforce reader's resin mapping, the analytics view) and make sure a new value is not misread; list what you found in the PR. Do **not** add percentage fields for blends. (**Update 2026-12-09, N1209-06:** FB-51 adds a structured blend, rows of a percent and a resin, beside this entry. MDPE stays as written here.)

### C. Depth for round items (N1208-05)
- Change the **help text** for `depth_mm` (seed and guarded update): "For a round item, enter the diameter." Nothing else about the field.

### D. Like item (N1208-06), small and provisional
- `eng_review.like_item_note`: nullable text, **optional**, at most 300 characters (a setting, `eng_like_item_max_length`, seeded 300, provisional), on the Engineering tab as "Like item reviewed" with a hint ("The existing item number or description you compared this to, or leave blank if there is none."). Read-only on the summary Pricing and Final Review read. **No gate rule, no required marker, no checkbox.** Copied by a re-quote. Not on the KAM's intake in this step. **Update 2026-12-09 (feedback-2026-12-09.md, N1209-03):** FB-48 now adds the KAM's own like item on intake and shows it read-only above this note; this note is where Engineering records a different, closer item. Build this note as written; do not add a KAM field here.
- Waiting on Bailey and the sales-operations lead's session: who owns it, whether KAMs fill it, whether it is an item number lookup against Salesforce products. Do not build that.

### E. The redundant mold cost field (N1208-03)
1. Read the Engineering tab as shipped after FB-45 (the typed estimate is gone). Look for **any other field** whose figure is the sum or a part of what the cost lines hold: a "mold cost" or "tooling cost" input outside `eng_cost_line`, a legacy column still shown, the lines "Molds" and "Unit mold" asking for the same thing, and the offer letter's "mold charge" read from the costing workbook (FB-40, `0070_offer_letter_workbook_mold`), which is a different figure and stays.
2. If you find **exactly one** field that is clearly redundant (the same figure typed twice), remove it from the form the same way FB-45 did (deprecate the column, never drop it, show an old value read-only), and say what it was.
3. If you find **none**, record "covered by FB-45" and change nothing. If you find **more than one candidate**, change nothing and put the candidates in the PR and the close-out as a question for Ben (the cost lines are config; an Admin can retire a line without code).
4. Never remove a cost line by code: the list is `app_setting.engineering_cost_lines`.

## Out of scope
The material breakdown beyond letdown; the Salesforce mapping of any new field; a KAM-side like-item lookup; the freight and head-tooling lines.

## Tests
Unit: the letdown range; the note length from the setting. Integration (real Postgres): both new fields save, audit and read back; refused out of range or too long; allowed and denied for every role on the engineering save; a re-quote copies both; a quote with both blank advances G2 exactly as before (no new required rule); the resin list contains MDPE and nothing that keys on a resin value breaks (list the places you tested). Migration test (`packages/db/test/fb46-migration.int.test.ts`): the two columns, the setting and the resin value inserted only where absent, an approved or Admin-edited list left alone, the help update guarded, a re-run, an empty database. Playwright: an engineer enters a letdown and a like item, Pricing sees them read-only; an intake picks MDPE; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey (draft them; send nothing)
1. Is **MDPE** the right name for the blend option, or should it say "HDPE / LDPE blend"? Are there other blends to list?
2. After the session with Lawrence: who owns the like-item check (Engineering or the KAM), and should it search Salesforce products?
3. Should **colour letdown** ever be required (at Pricing, or at G2 "advance with risk")? It is optional now.
4. Which mold cost field did Jim and Ben mean (Section E)? Is anything left to remove?

## Done when
- [ ] colour letdown % and the like-item note exist, optional, audited, shown read-only to Pricing and Final Review, copied by a re-quote; no gate rule changed
- [ ] the Resin list offers MDPE through config, with nothing that keys on a resin value broken (listed); the depth help says to enter the diameter for a round item
- [ ] the redundant mold cost field is identified and removed, or recorded as covered by FB-45, or put to Ben as a question with the candidates
- [ ] migration passes `pnpm release:upgrade-check` and its own migration test; `pnpm db:dictionary` run; `pnpm verify` passes; close-out file written (ground rules)
