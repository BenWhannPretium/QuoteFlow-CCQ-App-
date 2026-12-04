# FB-43 · Multi-item quotes: one place for drawings, one equipment BOM line, item switching that keeps what was typed, "copy from another item", and a pack-out field that says what it is

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 2**: it starts after FB-38 and FB-39, from the other orchestrator, have merged · one draft PR · branch `claude/fb-43-multi-item-engineering`

**Ports:** Postgres `5474` · `E2E_PORT=3300` `E2E_DEV_API_PORT=3301` `E2E_WEB_PORT=4200`

**Migration:** `0068_fb43_copy_from_item.sql`, journal `when` **1795150000016** (a starting point: recompute from `origin/main` per the ground rules).

**Feedback items:** N1204-17 to N1204-21, in `docs/build-guide/feedback/inputs/feedback-2026-12-04.md`. N1204-22 to N1204-24 wait on Jim Zweifel and are **not** built.

**Tracker rows it follows:** FB-06 (equipment BOM), FB-19 (multi-item quotes), FB-23 (engineering cost lines and pack-out), FB-38 (the intake's review step).

**Running beside you:**
- FB-44 (finding your work), which moves the capacity sign-off on the Capacity tab. You do not touch the Capacity tab.
- Any wave 1 step still open.

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-40-to-44-ground-rules.md` in full.
2. **The asks** (Dec 4 QuoteFlow Sync, Ben Whann and Bailey Schmitt, filling in a two-item quote; paraphrased):
   - **N1204-17.** At intake, take away the "Drawings for" item dropdown: **one place to upload drawings**, with no link to an item. KAMs would miss the dropdown and put everything on item 1, and nothing reads the files anyway. A KAM who sends three items and one drawing is a training matter, not a rule.
   - **N1204-18.** **One equipment BOM per quote**; it covers every item. After one upload Bailey still saw the BOM warning **once per item**. Show it once, for the quote.
   - **N1204-19.** Switching between items on the Engineering tab loses what was typed unless "Save" is pressed first. Switch "without progress being lost, even if we don't click the save button."
   - **N1204-20.** "Copy from another item" for what is usually the same: "for sure plant, most likely process, machine type … machine platform". Ben wants to ask Engineering which fields.
   - **N1204-21.** The pack-out field labelled "Item number", with the hint "What the parts are packed in or on", is an odd way to describe it. Do not remove it; say what it is.
3. **Not built (Wait, Jim Zweifel):**
   - **N1204-22:** a quote-level, calculated budgetary capital, and a KAM estimate at intake.
   - **N1204-23:** which engineering fields are per item and which per project.
   - **N1204-24:** what each cost line means.

   Draft the questions only.
4. **You own:**
   - **Intake:** the drawings part of `ReviewStep` in `apps/web/src/intake/Steps.tsx` (~2686-2740) and the drawings part of `apps/web/src/components/attachments/Attachments.tsx`; the drawing check in `apps/api/src/services/intake-items.ts` (`drawingCheck` ~72-97); the drawing rules in `packages/domain/src/intake/intake.ts` (~899, ~966).
   - **Equipment BOM:** the BOM rule's evaluation in `packages/domain/src/workflow/item-rules.ts`, `requirement-labels.ts` (`requirementLines`) and `packages/domain/src/commercial/derived.ts` (only as the BOM rule needs).
   - **Engineering tab:** the item switcher and per-item draft state in `apps/web/src/components/engineering/EngineeringTab.tsx` (the Engineering tab's item part, not the Capacity tab), `item-context.tsx`, `apps/web/src/lib/unsaved-changes.ts` and `apps/web/src/lib/synced-form.ts`.
   - **Pack-out:** the pack-out labels in `EngineeringCostCards.tsx` (~1028-1045).
   - **Settings and migration:** the settings seeds you add; migration 0068 with its journal entry and snapshot.
   - Their tests, and the UAT scripts and quick-starts for intake and Engineering.

## What the code does today (read 2026-12-04 at `f3fde70f`; FB-38 and FB-39 merge before you start: re-read everything)

**Drawings at intake.**
- On a quote with more than one item, `ReviewStep` shows a "Drawings for" select (`data-testid="drawing-item-picker"`) that sets the item key passed to `AttachmentsPanel`.
- `Attachments.tsx` (~107-175) sends `itemKey` only for drawing kinds (`DRAWING_ATTACHMENT_KINDS`: `bottle_drawing`, `competitor_drawing`, `packages/domain/src/attachments/file-types.ts` ~113), and the list shows "for <item>" (~453).
- The item is stored in `attachment.quote_item_id`. It is a uuid without a foreign key; on a draft it holds the draft item key, re-keyed at submit (`rekeyItemAttachments`, `intake-items.ts` ~521-526). **Null means item 1.**
- A duplicated item gets drawing links in `quote_item_drawing`.
- The server refuses an unknown item (`attachments.ts` ~650-700).
- `drawingCheck` feeds the **per-item** rules `DRAWING_OR_MIN_SPEC_REQUIRED` and `DRAWING_MISSING` (`intake.ts` ~899, ~966; called at `intake.ts` ~290 and ~741).
- So today, with one drawing on item 1, items 2 and up need a drawing or the minimum specification.

**Equipment BOM.**
- The BOM is per quote: `equipment_bom_on_file` comes from the quote's current `equipment_bom` attachment (`packages/db/src/repos/transitions.ts` ~172).
- `EquipmentBomCard` sits above the item switcher (`EngineeringTab.tsx` ~170-176).
- G2's rule (`seeds/hybrid.ts` ~60-100) is `anyOf[eng_capital_needed == false, equipment_bom_on_file == true]`.
- **Why it repeats:** `withDerivedFields` (`commercial/derived.ts` ~121-139) gives every item its own `eng_capital_needed` (a blank figure counts as needed, `capital-needed.ts` ~53). That makes `evaluateQuoteRules` (`workflow/item-rules.ts` ~59-88) emit "Item N (label): …" per item.
- `requirementLines` (`requirement-labels.ts` ~164-168) de-duplicates only by full text, prefix included. Its comment says the BOM line stays quote-level, which the code does not do. `item-rules.test.ts` ~89 asserts the per-item behaviour.
- The lists are built in `withSubmitMissing` and `gateActionsFor` (`apps/api/src/services/quotes.ts` ~208-283) and rendered by `StillNeeded` / `requirementLines` (`LeadReviewPanel.tsx` ~205-243, ~323-351).

**The item switcher.**
- `ItemSwitcher` (`EngineeringTab.tsx` ~420) and `useItemView` (~101); the shared index is in `useEngineeringItem` (`item-context.tsx` ~37-58).
- Every card is keyed by item (`solution-${itemKey}` and so on, ~188-217), so a switch unmounts the card and its typed values.
- `select` first asks `window.confirm(SWITCH_ITEM_UNSAVED_TEXT)` when the item has unsaved changes (`lib/unsaved-changes.ts` ~20, ~73).
- Cards use `useSyncedForm` (`lib/synced-form.ts` ~34), not react-hook-form, and report changes with `useReportUnsaved` (ids like `solution:<itemId>`).
- Each card saves on its own through `PUT /api/v1/quotes/:qn/eng-review` with `itemId` (`updateReview`, `engineering.ts` ~1029).

**The per-item fields.**
- One `eng_review` row per item.
- The Solution card (`EngineeringTab.tsx` ~698-1020) holds:
  - plant (`plant_code`, value list `plant`);
  - machine type (`machine_type`); the process (`process_type`) is derived from it through `machine_type_process_map`;
  - machine platform (`machine_platform`);
  - cavitation, cycle time and tooling notes;
  - the budgetary capital estimate (`prelim_capital_usd`).
- **Nothing copies engineering fields between items.** Intake's item duplication copies product fields and drawing links only.

**The pack-out field.**
- `pack_container_item_no` (`workflow.ts` ~1561, max 40) has the label "Item number" and the hint "What the parts are packed in or on" (`EngineeringCostCards.tsx` ~1028-1041).
- It is paired with "Description" (`pack_container_description`, ~1042).
- Labels are in the component; value lists hold option labels only.

## Build

### A. One drawings area at intake (N1204-17)
1. **The upload.** Remove the "Drawings for" select. Drawings upload to the quote with `quote_item_id` null, and the list no longer says "for <item>" for new uploads. A quote that already has per-item drawings still shows them, with their item.
2. **The rules.**
   - Change `drawingCheck` and the two per-item rules so that **a drawing on the quote counts for every item**.
   - An item still needs a drawing **or** the minimum specification only when the quote has no drawing at all.
   - The "drawing missing" wording becomes quote-level ("Add a drawing or the minimum specification") instead of per item.
   - This is the decision Bailey made, not a switch.
3. **Keep the rest.** Do not drop the `quote_item_id` column, the `quote_item_drawing` table or the re-keying. Deprecate nothing; they still serve existing quotes.
4. **Where drawings show.** Check everywhere drawings are shown per item (the Engineering tab, `IntakeFacts`, Final Review). A quote-level drawing shows once, for the quote, not under item 1 only.

### B. The BOM line once, for the quote (N1204-18)
1. **Evaluate it once.** Evaluate the equipment BOM rule **once per quote**:
   - it is needed when **any** item needs capital and no BOM is on file;
   - it gives one unprefixed line, "Upload the equipment BOM (capital is needed)", in the existing label's words.
   - Do it where `evaluateQuoteRules` splits rules per item, so every list (submit missing, gate actions, Still needed, the switcher's "to do" count) gets it once.
2. **Fix the comment** in `requirementLines` to say what the code now does.
3. **The test.** Update `item-rules.test.ts` ~89 as a listed, deliberate behaviour change.
4. **The card.** Check that `EquipmentBomCard` says plainly that one BOM covers every item.

### C. Switch items without losing what was typed (N1204-19)
1. **Keep drafts per item.** Keep each card's unsaved values per item while the Engineering tab is open: lift the draft state into the item context, keyed by item and card, or keep the cards mounted and hidden. Choose one and say why.
   - Switching items no longer asks to confirm and loses nothing.
   - Coming back shows the typed values, still unsaved.
2. **Show what is unsaved.** The switcher marks an item with unsaved changes (a dot and "Unsaved", readable by a screen reader).
3. **Leaving the tab or page** still warns, as today, and names the items with unsaved changes.
4. **Saving is unchanged:** each card saves its own item.

### D. Copy from another item (N1204-20)
1. **The setting** `eng_copy_from_item_fields`, seeded `["plant_code", "machine_type", "machine_platform"]`, provisional, waiting on Jim Zweifel.
   - The process is derived from the machine type, so it follows.
   - Validate it against the Solution card's field keys.
2. **The button.** On item 2 and up, the Solution card shows "Copy from Item N" (pick the item when there are more than two).
   - It fills the listed fields **into the form, unsaved**, for the engineer to check and save.
   - It never saves by itself.
   - It overwrites only blank fields unless the engineer confirms overwriting.
3. **An empty setting hides the button** (a test).

### E. The pack-out field says what it is (N1204-21)
1. **The words.** Label "Packaging item number", with the hint "The item number of the bag, box or pallet the parts are packed in or on". The Description field's hint becomes "What the parts are packed in or on" if it has none.
2. **Nothing else changes:** no column, value or rule. Put a question to Jim in the close-out.

## Out of scope
- **N1204-22 to N1204-24:** budgetary capital at the quote level or calculated, a KAM capital estimate at intake, per-project fields, cost-line hints. They wait on Jim Zweifel.
- The Capacity tab and the capacity sign-off (FB-44).
- Gate rules other than how the BOM rule is split.

## Tests
**Unit:**
- the drawing rules: one quote drawing satisfies every item; no drawing at all needs one per item or the minimum specification;
- the BOM rule once per quote, and `requirementLines`;
- the copy-from-item field list and the overwrite rule;
- the per-item draft store.

**Integration (real Postgres):**
- a two-item intake with one drawing submits;
- existing per-item drawings still show with their item;
- a two-item quote with capital needed on both lists the BOM once in `submitMissing` and `availableActions[].missing`;
- `fb19-multi-item.int.test.ts` and `fb06-engineering.int.test.ts` pass, with any changed assertion listed.

**Migration test** (`packages/db/test/fb43-migration.int.test.ts`): the setting is inserted only where absent; an Admin-edited row is left alone; re-run; an empty database.

**Playwright:**
- a KAM submits a two-item intake with one drawing and no item picker;
- an engineer types on item 1, switches to item 2 and back, and finds the values still there and marked unsaved;
- the engineer copies from item 1 on item 2, and saves;
- one BOM upload clears the single BOM line.

Update `fb19.spec.ts`'s drawing-per-item steps as a listed change. Check at 1366 × 768 and 390 px, light and dark, with axe.

## Questions to put to Jim Zweifel (draft them; send nothing)
1. Which Solution fields are usually the same across items of one quote: plant, machine type, platform, anything else?
2. Should the budgetary capital estimate be one figure for the quote? Can it be calculated from what Engineering enters (cost lines, BOM)? Would a KAM's early estimate at intake help?
3. Are mold lead time, markup and the cost lines per item or per project?
4. In one line each, what do the cost lines mean (Molds, Unit mold, Perso parts, Head tooling, and the rest)? These become the screen hints.
5. Is the pack-out "item number" the item number of the packaging (bag, box, pallet)? If not, what is it?

## Done when
- [ ] intake has one drawings area; one drawing satisfies every item's drawing rule; existing per-item drawings still show
- [ ] the equipment BOM line appears once per quote in every list
- [ ] switching items keeps unsaved values and shows which items are unsaved
- [ ] "Copy from Item N" fills the fields in `eng_copy_from_item_fields` (provisional) without saving
- [ ] the pack-out field reads "Packaging item number", with a clear hint
- [ ] migration 0068 passes `pnpm release:upgrade-check` and its own migration test
- [ ] `pnpm verify` passes; close-out file written (ground rules)
