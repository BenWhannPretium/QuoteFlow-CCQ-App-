# FB-40 · The offer letter reads the real costing workbook: switch the costing map on, let the pricer choose each item's costing column, read uploaded workbooks again, and say plainly what is missing

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 1** · one draft PR · branch `claude/fb-40-offer-letter-costing-workbook`

**Ports:** Postgres `5471` · `E2E_PORT=3270` `E2E_DEV_API_PORT=3271` `E2E_WEB_PORT=4197`

**Migration:** `0065_fb40_costing_variants.sql`, journal `when` **1795150000013**. This is a starting point: take the next free number and recompute the `when` from `origin/main`, as the ground rules say.

**Feedback items:** N1204-01 (must fix) and N1204-02, in `docs/build-guide/feedback/inputs/feedback-2026-12-04.md`.

**Tracker rows it follows:** FB-14 (model summaries), FB-20 (the offer letter).

**Running beside you:**
- FB-41 (Final Review warnings and terms).
- FB-42 (roles and Finance). FB-42 changes who may **read** model summaries (Finance reads the payback summary only). Keep your changes to the summary routes' permission lines minimal, and on a rebase keep both sides.
- From the other orchestrator, FB-38 and FB-39. FB-39 changes `attachments.ts` (download file names).

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-40-to-44-ground-rules.md` in full.
2. **The asks** (Ben Whann and Bailey Schmitt, Dec 4 QuoteFlow Sync; paraphrased):
   - **N1204-01 (must fix; Bailey's first priority for Monday).** With Gemma Cebolla's costing workbook uploaded, the offer letter would not generate. It said the costing workbook has no readable price summary and to ask Pricing to fix it or an Admin to set up the template. That file **is** the template. Make the offer letter work from it, ready for next week's testers.
   - **N1204-02.** Bailey thought the Quoting tab, seen from Final Review, would let the pricer upload the costing again; Ben had to send the quote back. Check what the Quoting tab offers after G3, and fix only words that promise something that cannot be done.
3. **Scope:**
   - **In:** the costing map (`model_summary_templates`); reading a costing workbook's price columns; the pricer's choice of which column prices each item; reading an uploaded workbook again; the offer letter's price and its blocker text; the Quoting tab's model summary card.
   - **Out:** no change to the payback template, the price table, gate rules, who may upload, or the offer letter's wording config.
4. **You own:**
   - `packages/domain/src/model-summary/` (`seed.ts`, `config.ts`, `extract.ts` and tests);
   - `packages/domain/src/offer-letter/` (`readiness.ts`, `model.ts`, `money.ts` as needed);
   - `packages/integrations/src/workbook/` and `packages/integrations/test/synthetic-workbooks*`;
   - `apps/api/src/services/model-summary.ts`, `apps/api/src/services/offer-letter.ts`;
   - the model-summary routes in `apps/api/src/routes/v1/attachments.ts` (new routes only, plus their registration);
   - `packages/contracts/src/model-summary.ts` and `packages/contracts/src/offer-letter.ts`;
   - `apps/web/src/components/pricing/ModelSummary.tsx`, the offer letter card (`OfferLetterCard.tsx`), and the Quoting tab's upload step in `apps/web/src/components/pricing/QuotingSteps.tsx` (N1204-02 words only);
   - the new table in `packages/db/src/schema/` with its row-level-security policy in the migration; migration 0065 with its journal entry and snapshot;
   - `packages/domain/src/policy/matrix.ts` (the new permission entries only); the route registry (append);
   - `docs/build-guide/feedback/inputs/costing-template-structure.md` (append what you confirm);
   - their tests, and the UAT scripts and quick-starts for Quoting and the offer letter.

## What the code does today (read 2026-12-04 at `f3fde70f`; verify before relying on it)

**The costing map is off.**
- `ERF_COSTING_TEMPLATE_SEED` (`templateId: 'erf_costing_pre_makeover'`, `kind: 'cost_model'`) is seeded **`active: false`** (`packages/domain/src/model-summary/seed.ts`).
- `activeTemplates` filters on `active` (`extract.ts` ~109), and the first matching template wins (`templateMatches` ~154-163, ~272-300).
- With no active `cost_model` template, `runModelSummary` (`apps/api/src/services/model-summary.ts` ~120-140) stores `status: 'not_configured'` without reading the bytes ("No summary is set up for this kind of file yet").
- The offer letter blocks with `summary_not_complete` (`packages/domain/src/offer-letter/readiness.ts` ~376-404) whenever the costing summary is not `complete`. That is the message Ben saw.
- `price_table` has no template.
- An Admin can change `model_summary_templates` only as raw JSON in Admin → Settings (`apps/web/src/admin/SettingEditor.tsx`). There is no activate toggle.
- Migration `0048_fb20_offer_letter.sql` (~147-158) shows the guard used for this setting: `approved_at IS NULL AND version = 1`.

**What the map reads.** It recognises a workbook by `Summary!A13` "Total", `A15` "Revenue" and `A18` "CM%", and by an `ECE SUMMARY` sheet (`ECE SUMMARY!C2`). Its fields are all column B:
- B13 unit cost, B15 revenue, B16 target price, B18 CM%, B22 volume and B27 CM$;
- the capital block: V22 project total and V24 net cost;
- the offer letter's `ERF_OFFER_PIECE_PRICE_FIELD`: `offer_piece_price`, `Summary!B16`, `itemNo: 1`, `unit: 'usd_per_unit'`, marked as a guess to confirm with Gemma Cebolla.

The config already supports `itemNo` per field (`config.ts` ~112), and units `usd_per_unit` and `usd_per_1000` (`offer-letter/money.ts` ~64).

**The real workbook (read once on 2026-12-04; the file is NOT in the repo and must never be).**
- It has 38 sheets, the first hidden, and 146 defined names, none starting `QF_`.
- `Summary` columns **B to P are 15 variants**: 3 sizes × 5 resin mixes. Row 3 holds grams, as formulas pointing at each variant's sheet. **Row 4 holds the variant labels.** **Row 5 holds the customer's name: never read or store it.**
- The capital block is U14 to X24 (V22 project total; V23 customer-funded; V24 net cost).
- A streaming read (`readWorkbookCells`, `packages/integrations/src/workbook/cellReader.ts`) returns numbers for B13, B15, B16, B18, B22, B27, V22 and V24, well inside the limits (`model_summary_limits`: 15 MB, 5 s, 200,000 cells).
- The Revenue formula suggests row 16 is a price **per 1,000 pieces**. Unconfirmed.
- `docs/build-guide/feedback/inputs/costing-template-structure.md` (2026-11-11) describes the same layout. Read it.

**No re-read.** A summary is read once, at upload; nothing reads an existing upload again. `model_summary.attachment_id` is unique, and fields live in `model_summary_field` (with `itemNo`).

**Synthetic workbooks** for tests already exist in `@ccq/integrations/test/synthetic-workbooks` (used by `apps/api/test/fb14-model-summary.int.test.ts`).

## Build

**Commit A first, then B.** A alone makes a one-item quote's offer letter work. If B blocks you, open the PR with A and list B under CUT.

### A. Switch the costing map on, read again, say what is missing (N1204-01)
1. **Seed:** `ERF_COSTING_TEMPLATE_SEED.active` becomes `true` (still `provisional: true`). Change the offer price's unit to **`usd_per_1000`**, provisional, with a note that it waits on Gemma Cebolla. First prove the unit from the formula in the synthetic copy and in the structure document; if the evidence says per piece, keep per piece and say why.
2. **Migration (data):** in existing environments, set the template's `active` to `true`, and apply B's template change, **only** where the `model_summary_templates` row is unapproved and not Admin-edited (the `0048` guard). Re-run safe. Where the guard leaves the row alone, the close-out tells Ben what to change in Admin → Settings.
3. **Read again:** a route `POST /api/v1/quotes/:qn/attachments/:id/model-summary/read-again`.
   - It reads the attachment's **current** version against today's templates and stores a **new** summary for that version.
   - **Summaries are write-once; keep it that way.**
     - `0042_fb14_model_summary.sql` (~81) revokes UPDATE, DELETE and TRUNCATE on `model_summary` and `model_summary_field` from `ccq_app`.
     - `model_summary_attachment_id_unique` allows one summary per version.
     - So do **not** update or delete. Add a `read_no` integer (1 for existing rows, backfilled in the migration) and replace the one-per-version unique constraint with a unique `(attachment_id, read_no)`.
     - A re-read inserts the next `read_no`. Every reader (the Quoting card, the offer letter, Final Review, the views) takes the highest `read_no` for a version; put that in one repository function and test it.
     - Do not grant the app role UPDATE or DELETE.
   - Permission: whoever may upload that kind (decided through `packages/domain/src/policy`, from the same facts the upload uses), plus Admin.
   - It is audited (`model_summary.read_again`, with the old and new status).
   - On the card, a "Read the workbook again" button shows when the status is not `complete`.
   - Also an Admin route, `POST /api/v1/admin/model-summaries/read-again`, which re-reads the current versions whose status is `not_configured` or `unavailable/not_recognised`. Cap it at 50 per call, report the counts, and audit it. Ben runs this once on the test site after the deploy.
4. **Plain words:** replace the `summary_not_complete` text with what is actually wrong and who fixes it, for example:
   - "No costing template is switched on. An Admin turns one on in Admin → Settings."
   - "This workbook does not match the costing template (it has no Summary sheet with Total, Revenue and CM%). Upload the costing workbook."
   - "The price for Item 2 is not chosen. Pricing chooses it on the Quoting tab."

   Keep each sentence short. Keep the `quoting` link.

### B. Each item's costing column (N1204-01, multi-item)
1. **Variants in the template:** extend the template config, with a zod schema and validation, to describe variant columns.
   - A first column (`B`), a last column (`P`), and stop at the first empty label.
   - A **label row** (`4`).
   - The per-variant fields: the piece price, unit cost, CM% and volume rows.

   `fields` with `itemNo` keep working as today. An Admin-edited template without variants behaves exactly as now (a test).
2. **Reading:** store each variant's fields with the variant's column letter and its row-4 label, so new `model_summary_field` columns: `variant_col text`, `variant_label text`, both null for non-variant fields. Fabric-safe. **Never read rows 1 to 3 or 5 of `Summary`** beyond what the map names: row 5 holds the customer's name.
3. **The choice:** a new table `quote_item_costing_variant`.
   - Columns: a UUID v7 id, `quote_id`, `quote_item_id`, `attachment_id` (the costing version it was chosen on), `variant_col`, `chosen_by`, `chosen_at`.
   - Row-level security like the quote's other child tables (copy the newest such policy). Audited.
   - On the Quoting tab's costing summary, each quote item gets a select, "Costing column for Item N", listing the variants by label and showing each one's piece price.
   - **Defaults:** a workbook with one variant, or a one-item quote, takes column B, as today. A quote with two or more items and a multi-variant workbook needs a choice for every item.
   - A new costing version keeps a choice whose column still exists, and asks again otherwise (shown, not silent).
4. **Who chooses, and when:** a new permission `quoting.chooseCostingColumn`.
   - The pricer (as `quoting.edit` allows), the pricing lead and Admin may choose while the quote is in Quoting.
   - **After G3, only a missing choice may be filled, and only by the pricing lead.**
     - The pricing lead may fill a **first** choice for an item that has none, until the offer letter is released, so a missed choice never forces a send-back.
     - Changing a choice that G3 approved is refused after G3: it would change the price the approvers signed off. That needs a send-back to Quoting, as today.
     - Admin may choose only while the quote is in Quoting.
   - **The late window is config:** the setting `costing_column_first_choice_after_g3`, seeded `true`, provisional, waiting on Bailey Schmitt (question 3).
     - `false` means no choice after G3.
     - A late first choice is audited and named on the offer letter's audit trail.
   - Allowed and denied tests for every role.
5. **The offer letter** takes each item's price from its chosen column, and converts the unit with `toPer1000`. A missing choice blocks with "The costing column for Item N is not chosen", linked to the Quoting tab.
6. **The pricer is told before G3:** the pricer's submit line and the G3 decide dialog show a **warning** (not a blocker; gate rules are unchanged) when an item has no column: "The offer letter will need a costing column for Item N."

### C. After G3 (N1204-02)
Open the Quoting tab as a pricer, a pricing lead and a KAM on a quote at Final Review.
- If the tab offers an upload control or words that suggest re-uploading when the section is locked, change the words to say what to do instead ("To change the costing after Pricing approval, the quote must be sent back to Quoting").
- If nothing misleading is there, say so in the close-out and change nothing.

## Out of scope
- The payback template, the price table template, mold and change-part prices (no cell is known), the offer letter's wording and approvals, gate rules, Salesforce.
- Demo materials (N1204-03): a separate session after this merges.
- Do not commit any real workbook, or any value, label or name from it.

## Tests
**Synthetic fixture.** Extend `synthetic-workbooks` with a costing workbook built the same way as the real one: the same sheet names pattern, `Summary` labels at A13, A15 and A18, an `ECE SUMMARY` sheet, 15 variant columns with made-up labels in row 4, a made-up customer name in row 5, and a Revenue formula with cached values. All values are invented.

**Unit:**
- the template schema with variants;
- variant extraction (stopping at an empty label, never reading row 5);
- the unit conversion;
- the readiness texts;
- the default and required choice.

**Integration (real Postgres):**
- upload → `complete` with variants;
- read again turns a `not_configured` summary `complete` after activation, by inserting `read_no` 2 (the first row is still there, and `ccq_app` still cannot update or delete it);
- the Admin bulk read again (cap, counts, audit);
- the choice route, allowed and denied for every role:
  - after G3 the pricing lead fills a missing choice;
  - changing an approved choice is refused, and so is Admin;
  - with the setting `false`, nothing is accepted after G3;
  - refused after release;
- the offer letter generates for a two-item quote with two chosen columns, and blocks with the new text when one is missing.

**Migration test** (`packages/db/test/fb40-migration.int.test.ts`):
- the template is activated on an unedited row;
- an Admin-edited or approved row is left alone;
- re-run; an empty database;
- the new columns and table;
- `read_no` backfilled to 1;
- the unique constraint replaced.

**Playwright:** a pricer uploads the synthetic costing workbook on a two-item quote, chooses a column per item, and the quote reaches Customer Decision with a generated offer letter showing both prices. Check at 1366 × 768 and 390 px, light and dark, with axe.

## Questions to put to Gemma Cebolla and Bailey (draft them; send nothing)
1. Gemma: is the Summary's price row (16) a price per piece or per 1,000 pieces?
2. Gemma: is row 4 always the variant label, and do the price columns always run from B? When does the new costing template arrive, and will it carry `QF_` named cells?
3. Bailey: should choosing each item's costing column be required before the pricer submits (a gate rule), or stay a warning? Should the pricing lead be allowed to fill a missed choice after G3 (`costing_column_first_choice_after_g3`, shipped on)?

## Done when
- [ ] the offer letter generates from a workbook built like Gemma's (one item, and two items with chosen columns)
- [ ] the costing map is active in the seed and, guarded, in existing environments
- [ ] "Read the workbook again" (per file) and the Admin bulk read work, audited
- [ ] the blocker texts say what is wrong and who fixes it
- [ ] the costing column choice is per item, server-checked, with allowed and denied tests; after G3 the pricing lead can only fill a missing choice (behind `costing_column_first_choice_after_g3`), never change an approved one
- [ ] re-reads insert a new `read_no`; nothing updates or deletes a summary; every reader takes the newest
- [ ] N1204-02 is checked and fixed or explained
- [ ] migration 0065 passes `pnpm release:upgrade-check` and its own migration test
- [ ] `pnpm db:dictionary` run; `pnpm verify` passes; close-out file written (ground rules)
