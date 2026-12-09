# FB-48 · Colour and a like item at intake: "colour added?", in-house or custom, the like item, the colour match form

> **Bundled (2026-12-09): this step is built in bundle B · Intake and Pricing view (FB-48, FB-49, FB-50, then FB-51), in ONE draft PR on branch `claude/fb-48-51-intake-pricing`, ports 5491 · 3430 · 3431 · 4291, with ONE migration for the whole bundle.** Read `FB-45-to-51-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **first of four; starts any time, and FB-51 starts after it merges** · one draft PR · branch `claude/fb-48-intake-colour-like-item`
**Ports:** Postgres `5491` · `E2E_PORT=3430` `E2E_DEV_API_PORT=3431` `E2E_WEB_PORT=4291` · **Migration:** the next free number after `origin/main`'s last journal entry (0076 if FB-45 to FB-47 and MCP-07 have each added one); journal `when` = the largest ever merged to `origin/main` plus 1 (starting point 1795150000027; recompute per the ground rules).
**Feedback items:** N1209-01 to N1209-04 (`docs/build-guide/feedback/inputs/feedback-2026-12-09.md`) · **Tracker rows it follows:** FB-02 (F-023, the colour list), FB-32 (the Salesforce hint), FB-46 (the engineering like-item note)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-48-to-51-ground-rules.md` in full.
2. **The asks** (Dec 9 sessions; paraphrased, from auto-generated transcripts):
   - **N1209-01.** Pricing cannot tell whether a quote that says "white" or "black" adds a colorant (a colour cost and a letdown ratio) or just uses resin that is already that colour. Add one checkbox: **colour is added to the resin**.
   - **N1209-02.** The colour choice becomes **in-house colour** or **custom colour**, and nothing else. No "Other" (people would write anything in it).
   - **N1209-03.** For an **in-house colour** the KAM gives a **like item**: an existing item that already carries that colour, so costing can read its colour cost and letdown ratio. Pricing already refuses to cost a colour change without one. The like item is "size plus colour", so the same field also answers the sales-operations ask for a "like item number, if available" that the ERF has today. It is optional when no in-house colour is involved. **Engineering may record a different, closer like item** (FB-46's note); the KAM's stays as entered.
   - **N1209-04.** For a **custom colour** the KAM fills in the colour match form that Salesforce already links, so everything pricing needs is on it. QuoteFlow shows the link. The link itself is Cait Catanzaro's to send; until then the setting is empty.
3. **Scope.** The intake item form (colour block), the `color_type` value list, two new item fields, one setting, the read-only like-item line on the Engineering tab and the Pricing summary, the re-quote copy, the MCP intake schema and field-source registry (the guard tests name them). **Not** a like-item search or recommendation (N1209-11), the standard custom-colour costs (N1209-12), the colour letdown ratio (FB-46, Engineering), "Other", any gate rule beyond the one below, or anything Salesforce writes.
4. **You own:** `packages/contracts/src/intake.ts` and `field-sources.ts`, `packages/db/src/schema/workflow.ts` (the item columns), `packages/domain/src/intake/` (rules, `product-facts.ts`, `items.ts`, field flags), `apps/api/src/services/intake-items.ts`, `apps/web/src/intake/` (the colour block in `Steps.tsx`, `model.ts`), the colour value list and help text (seed and a guarded data migration), the migration and its test, the two read-only lines (`EngineeringTab.tsx`, `QuotingTab.tsx`), `packages/mcp/src/intake-schema.ts`, UAT scripts and quick-starts, tests.

## What the code does today (read 2026-12-09 at `a37f95b2`; verify before relying on it)
- `color_type` is a value list: Natural, Stock white and Stock black (offered only for HDPE and PP), Custom colour (`freeText`, asks for `color_description`); provisional, seeded in `packages/db/seeds/config/value-lists.ts` ~309. The item carries `colorType` and `colorDescription` (`intake.ts` ~143, `workflow.ts` ~356 and ~1106: **two tables carry them, check both**). `product-facts.ts` ties `color_type` to `color_description`; `field-sources.ts` ~66 lists both as item-level fields.
- FB-32's Salesforce hint can fill `colorType` (`intake.ts` ~88). Find the mapping and what it does with a value that is no longer offered.
- There is **no like-item field** anywhere in intake. FB-46 (a prompt; check whether it has merged) adds `eng_review.like_item_note` for Engineering.
- Conditional-required intake rules exist (`pcr_level_other` is required while PCR is "Other"; `resin_grade` while the customer specifies the resin) and unticked or hidden answers are cleared by `inapplicableIntakeFields` in `intake.ts` ~700. Follow them.

## Build
### A. The checkbox and the list (N1209-01, N1209-02)
- New item boolean `color_added` (NOT NULL, default false). Label: "Colour is added to the resin" with a hint in plain words ("Tick this when a colorant is mixed in, so Pricing costs it. Leave it clear when the resin is already that colour or natural."). Shown on the colour block above the colour choice.
- `color_type` list becomes **In-house colour** (`IN_HOUSE`) and **Custom colour** (`CUSTOM`, still `freeText`). Natural, Stock white and Stock black become **inactive** (keep the rows; old quotes must still show their label: use the `INACTIVE_VALUES` pattern, as the market list did in FB-12) and lose their HDPE and PP restriction meta. Done as seed **and** a guarded data migration that touches the list only where it is not approved and not Admin-edited.
- The colour choice shows only while `color_added` is ticked; unticking clears `color_type`, `color_description` (and nothing else; **never clear `like_item_ref`**, it is useful without a colour). Old items whose `color_type` is a retired value keep it, shown read-only with its label, and are not blocked by it. **Do not** infer `color_added` for old items.
- Rule (domain, unit-tested): `color_added` with no `color_type` is a blocking issue in the same way the other conditional answers block (put it where `pcr_level_other` is checked and say where that is); `CUSTOM` keeps its description rule.

### B. The like item (N1209-03)
- New item text `like_item_ref`, up to 60 characters (the contract's `text(60)`, like `existingMoldRef`). Label "Like item" with a hint ("An item we already make that is closest to this one in size and colour. Use the item number from Salesforce, or the name if you do not have it."). Always shown and optional, **except**: `IN_HOUSE` colour makes it **required** (same mechanism as A). Where the rule bites (submit, or the qualify step) follows the other conditional answers; **say in the PR which you chose**, and put the question below to Bailey.
- Read-only on the Engineering tab as "Like item (from the KAM)" and on the line Pricing reads, blank when empty. If FB-46 has merged, put it directly above Engineering's "Like item reviewed" note and add one sentence to that field's hint: "If you used a different item, say which." If FB-46 has not merged, show the read-only line only and note the follow-up in the PR.
- Audited like the other item fields; a re-quote copies it (check `requote.ts` and do as the other item answers do). FB-43's "Copy from Item N" is driven by a setting listing copyable fields: **do not add** `like_item_ref` or `color_added` to it (the like item is specific to an item); list "should the colour answers be copyable?" as a question.

### C. The colour match form link (N1209-04)
- App setting `color_match_form_url` (provisional, **empty**, "waits on Cait Catanzaro"; description says it is the Power Portal link Salesforce already uses). An https URL only (refuse anything else on save in the Admin editor). When `CUSTOM` is chosen and the URL is set, show a link "Fill in the colour match form" that opens in a new tab (`rel="noopener noreferrer"`) and one line: "Pricing uses it to cost the custom colour." When the URL is empty show only that line. The link is never put in a notification or a PDF.
- **No** standard custom-colour cost, letdown ratio or price anywhere in this step (N1209-12 is a pricing decision).

### D. Everything that keys on a colour value
Search for every reader of `color_type` and `colorType` (the Salesforce prefill and its mapping, the offer letter's specification rows, the MCP intake schema and its field-source registry, scoring, the analytics view and its T-SQL twin, the export, the e2e fixtures, the demo seeds) and make sure none breaks on the two new codes or on a retired one. List what you found in the PR. A Salesforce hint that maps to a retired code must not be offered: map it to nothing and leave the box clear.

## Out of scope
A like-item search, lookup or recommendation (even though Salesforce can supply the data); the standard custom-colour costs; the colour letdown ratio; a colour on the quote document; the Salesforce write of any new field.

## Tests
Unit: the colour rules (ticked with no colour; in-house with no like item; custom with no description; unticked clears the colour but keeps the like item; a retired value is not blocking), the URL check. Integration (real Postgres): the new fields save, audit, read back and copy on a re-quote; the routes allowed and denied for every role in `ROLES` as the item save already is; Finance (FB-42) sees what it saw before; a quote with `color_added` false and no like item submits exactly as before. Migration test (`packages/db/test/fb48-migration.int.test.ts`): the two columns, the setting, the list change applied only where the list is not approved or edited, an old item with a retired code untouched, a re-run, an empty database. Playwright: a KAM ticks the box, picks in-house, is stopped until a like item is given; picks custom and sees the link (with the setting set) and the line (with it empty); Engineering and Pricing see the like item read-only; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey (draft them; send nothing)
1. Should a missing like item for an in-house colour stop the KAM at **submit**, or only at **qualify or Final Review** (intake is soft elsewhere)?
2. Is "Natural" ever needed as a named choice, or is "colour not added" enough?
3. Cait Catanzaro's link to the colour match form (the setting is empty until it arrives).
4. Should the colour answers be copyable with "Copy from Item N"?

## Done when
- [ ] "Colour is added to the resin" and the two-choice colour list exist; old quotes keep their labels; nothing that reads a colour value breaks (listed)
- [ ] the like item is on intake, required only for an in-house colour, shown read-only to Engineering and Pricing, audited and copied by a re-quote
- [ ] the colour match form link is a setting, shown for a custom colour when set
- [ ] migration passes `pnpm release:upgrade-check` and its own migration test; `pnpm db:dictionary` run; `pnpm verify` passes; close-out file written (ground rules)
