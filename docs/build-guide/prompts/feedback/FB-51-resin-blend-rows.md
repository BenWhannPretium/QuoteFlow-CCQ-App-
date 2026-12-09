# FB-51 · A structured resin blend: a percent and a resin for each part

> **Bundled (2026-12-09): this step is built in bundle B · Intake and Pricing view (FB-48, FB-49, FB-50, then FB-51), in ONE draft PR on branch `claude/fb-48-51-intake-pricing`, ports 5491 · 3430 · 3431 · 4291, with ONE migration for the whole bundle.** Read `FB-45-to-51-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **fourth of four; starts after FB-48 has merged (same item form, same contract file); the lowest priority, drop it first if time runs out** · one draft PR · branch `claude/fb-51-resin-blend-rows`
**Ports:** Postgres `5494` · `E2E_PORT=3460` `E2E_DEV_API_PORT=3461` `E2E_WEB_PORT=4294` · **Migration:** the next free number after `origin/main`'s last journal entry (0078 if FB-48 and FB-49 have each added one); journal `when` = the largest ever merged to `origin/main` plus 1 (starting point 1795150000029; recompute per the ground rules).
**Feedback items:** N1209-06 (`docs/build-guide/feedback/inputs/feedback-2026-12-09.md`; also N1208-04 for the earlier MDPE answer) · **Tracker rows it follows:** FB-09 (resin and PCR lists), FB-46 (MDPE as a resin entry)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-48-to-51-ground-rules.md` in full.
2. **The ask** (Dec 9 wrap-up, Bailey Schmitt, confirmed by Ben Whann; paraphrased). A KAM asked for an item in 50% HDPE and 50% LDPE with 30% PCR and typed it into the wrong field. Add a **blend** choice to Resin. When it is chosen the KAM fills in rows: a **whole-number percent** in one box and a **resin picked from the resin list** in another, one row for each resin. "It forces them to do it." **Pricing says blends are very rare** (Cait Catanzaro and Michael Ciccarelli have seldom or never seen a split); engineering confirmed they are real. **PCR is its own list and stays separate** (Bailey: "I think of it as separate").
3. **How this sits with FB-46.** FB-46 (a prompt; check whether it has merged) adds **"MDPE (HDPE / LDPE blend)"** as a single Resin entry, the Dec 8 answer. **Keep it.** The rows here are for a blend of any listed resins and must **not** offer MDPE (it is itself a blend), the blend choice or "Other" as a row's resin. Whether MDPE should then go is a question for Bailey, not a decision for this step.
4. **Scope.** The Resin choice and its rows on the intake item, their storage, their read-only display. **Not** PCR changes, additive or letdown percentages, a blend on the engineering side, a cost for a blend, or any Salesforce write.
5. **You own:** `packages/contracts/src/intake.ts` and `field-sources.ts`, `packages/db/src/schema/` for the storage, `packages/domain/src/intake/` (rules), `apps/api/src/services/intake-items.ts`, the resin block of `apps/web/src/intake/Steps.tsx`, the resin value list and its help (seed and a guarded data migration), one setting, the migration and its test, `packages/mcp/src/intake-schema.ts`, the read-only displays, UAT scripts and quick-starts, tests.

## What the code does today (read 2026-12-09 at `a37f95b2`; verify before relying on it)
- `resin` is a value list (PET, HDPE, PP, LDPE, PS, Other with `freeText`), required at intake, with `resinCustomerSpecified` and `resinGrade`; `pcrLevel` is its own list (`packages/db/seeds/config/value-lists.ts` ~119; `intake.ts` ~121 to ~129).
- Items are saved through `intake-items.ts`; every item field is mirrored in the contract, the field-source registry and the MCP intake schema, and the guard tests name any you forget.
- **A blend has no place today:** MDPE (FB-46) is one list entry, and percent fields exist only for PCR.

## Build
### A. The blend choice and its rows
- Add **"Blend of resins"** (`BLEND`) to the Resin list (seed plus a guarded data migration, only where the list is not approved or Admin-edited; meta `blend: true`). Choosing it shows the rows; choosing anything else hides and **clears** them. It does not ask for a grade by itself.
- Rows: a **percent** (whole number 1 to 99) and a **resin** (the Resin list **without** `BLEND`, `OTHER` and `MDPE`, so "only those options"). At least **two** rows; at most **`intake_resin_blend_max_rows`** (a setting, seeded 4, provisional); the same resin twice is refused; the percents must total **exactly 100** (the row editor shows the running total; the message says what is missing, e.g. "The blend adds up to 80%. Add 20%."). Rule in the domain package, unit-tested; it blocks submit while the blend is incomplete, the way other conditional answers block.
- Help on the Resin field and on the blend (plain words, config): "Use this only when the resin is a mix of resins. Enter each resin and its share. PCR is chosen separately below."

### B. Storage (rule 10)
Choose the simplest design that is **Fabric-safe**: no `jsonb` or array column without its `<column>_json text` companion, `smallint` for the percent, no new `numeric`. The expected design is a small child table keyed to the item (item id, position, resin code, percent) with the contract carrying a `resinBlend` array of `{ resin, pct }`. If a few columns on the item are clearly less work and cleaner for the audit, take them and say why. Either way: audited like the item's other fields (a before and after of the whole blend), copied by a re-quote, **not** added to FB-43's copyable fields (list "should the blend be copyable?" as a question), and described in the data dictionary (`pnpm db:dictionary`).

### C. Everything that reads the resin
Like FB-46, **read every place that keys on a resin value first** (machine or process routing, scoring inputs, the offer letter's specification rows, the Salesforce prefill and the reader's resin mapping, the analytics view and its T-SQL twin, the export, the Pricing summary from FB-50 if it has merged, the e2e fixtures and demo seeds) and make sure `BLEND` is never misread as a real resin. Rules: no scoring, routing or gate rule may treat `BLEND` as a particular resin; the offer letter and the Pricing summary show the readable blend ("50% HDPE, 50% LDPE"); the Salesforce prefill never maps to `BLEND`. List what you found in the PR.

## Out of scope
PCR, additives or colour letdown on a blend; a blend on the Engineering tab; a price or cost for a blend; the quote variance redesign (N1209-10); any Salesforce write.

## Tests
Unit: the row rules (at least two, no duplicates, total exactly 100, maximum from the setting, the excluded resins refused); unticking the blend clears the rows. Integration (real Postgres): the blend saves, audits (before and after), reads back and copies on a re-quote; refused when it does not total 100; every role in `ROLES` allowed and denied as the item save already is; Finance sees what it saw; an item without a blend saves exactly as before. Migration test (`packages/db/test/fb51-migration.int.test.ts`): the storage, the setting, the list entry only where absent and the list not approved or edited, a re-run, an empty database. Playwright: a KAM picks the blend, adds two rows, sees the running total, is stopped at 80%, fixes it and submits; the readable blend shows on the quote; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey (draft them; send nothing)
1. With the blend rows built, does **MDPE** stay as its own Resin entry (FB-46)?
2. Is a maximum of four resins right?
3. Should PCR be allowed as a share of the blend, or stay a separate list (the build keeps it separate)?
4. Given how rare blends are (pricing), is this worth building before launch, or after?

## Done when
- [ ] the Resin list has a blend choice with percent-and-resin rows that must total 100, stored Fabric-safely, audited and copied by a re-quote
- [ ] nothing that reads a resin value treats the blend as a real resin (listed); MDPE is unchanged
- [ ] migration passes `pnpm release:upgrade-check` and its own migration test; `pnpm db:dictionary` run; `pnpm verify` passes; close-out file written (ground rules)
