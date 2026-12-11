# FB-58 · Answers that flash: a configurable list of intake answers that raise a visible flag (delivered pricing first)

> **Bundled (2026-12-10): this step is built in bundle F · Intake and help (FB-58, FB-59, FB-60, FB-63, in that order), in ONE draft PR on branch `claude/fb-58-63-intake-help`, ports 5521 · 3470 · 3471 · 4331, with ONE migration for the whole bundle.** Read `FB-52-to-63-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **medium** effort · **first of four in bundle F** · branch `claude/fb-58-63-intake-help`
**Ports:** Postgres `5521` · `E2E_PORT=3470` `E2E_DEV_API_PORT=3471` `E2E_WEB_PORT=4331` · **Migration:** the bundle's one migration, the next free number after `origin/main`'s last journal entry (0079 if bundles D and E have taken 0077 and 0078; recompute); journal `when` = the largest ever merged plus 1 (starting point 1795150000030).
**Feedback items:** N1210-21 (also N1209-13) (`docs/build-guide/feedback/inputs/feedback-2026-12-10.md`) · **Tracker rows it follows:** FB-34 (outcome and intake fields), FB-15 (intake)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-52-to-63-ground-rules.md` in full.
2. **The ask** (Dec 9 call with a sales leader, and Bailey; paraphrased): when a customer wants **delivered** pricing, the quote should default to FOB and, if delivered is requested, raise a **big flag**, "because we miss that a lot". Bailey does not want to decide one field alone: she wants to agree **a set of answers that flag** with all the stakeholders (she has added returnable dunnage and safety stock after a customer incident) and did not commit to this one.
3. **Scope.** The **mechanism**: a list in config of (field, answer, label, who sees it) that makes the quote show a visible flag wherever people review it, with delivered pricing as the one seeded entry (provisional, switched off until Bailey agrees the list). **Not** deciding which answers flag, hard stops (intake stays soft until Final Review), a new field, a change to any gate, notices by email, or the price.
4. **You own:** a new `packages/domain/src/flags/` (pure: which flags apply to a quote, with tests), the settings seeds you add (`packages/db/seeds/config/settings.ts`, `packages/domain/src/config-admin/settings.ts`), one flag component and its use on the quote header, the Final Review screen, the Engineering and Quoting tab headers and the offer-letter card, `packages/contracts/src/` (a read shape), the bundle migration (your statements), the UAT script and quick-start lines, and the tests.

## What the code does today (read 2026-12-10 at `ea0a6bd9`; verify before relying on it)
- The intake item form holds the fields people discussed: a price basis on the quote (`price basis` is read by the offer letter), returnable dunnage (`returnableDunnageDescription` on the Engineering tab), terms (payment terms, "Net 15"?), safety stock. **Which of them is an answer a KAM chooses and which is free text is unverified**: read `packages/contracts/src/intake.ts`, `eng-review.ts` and the value lists (`packages/db/seeds/config/value-lists.ts`) and say in the PR what each candidate is (a value-list code, a boolean, free text).
- Final Review shows **warnings** (`packages/domain/src/final-review/warnings.ts`) and blockers; the quote page has a header with the next-step line. There is **no flag mechanism** for an answer. FB-48's like-item and colour block and FB-49's distributor flag merged on 2026-12-10 (bundle B); the distributor flag is a rule at submit, a different thing from this one.
- **Delivered pricing / FOB:** the quote carries a price basis (a value-list code read by the offer letter). Whether "FOB" and "Delivered" are its values is **unverified**; read the value list.
- Settings are `app_setting` rows with a Zod-validated shape in `settings.ts` and an Admin editor; a workflow rule is config.

## Build
1. **The setting.** `flagged_answers_enabled` **`false`** and `flagged_answers` (a list of `{ id, field, answers[], label, help, severity: "notice" | "warning", showOn[] }`), seeded provisional, waits on Bailey Schmitt, with **one** entry: the price basis answered "delivered" (the real code from the value list), label "Delivered pricing requested: check the freight before quoting", severity `warning`, shown on the Quoting tab, Final Review and the offer-letter card. **`field` must name a stored quote or item field from an allowlist in code** (a typed list of the fields the pure function can read, each with a getter), so an Admin cannot point it at an unreadable or restricted one; an unknown field is rejected on save with a clear message. **When the switch is off nothing is shown and every existing test passes unchanged.**
2. **Default FOB.** The price-basis field **defaults to FOB** on a new intake when the list has an FOB entry and the KAM has not chosen; a KAM who selects delivered is the trigger for the flag. If the field already defaults to something else, **do not change it**: ask Ben (question 2) and say so. A default is a data setting (`intake_defaults`, if the app already has one; else a new provisional setting), never code.
3. **The pure rule.** `flags/` returns, for a quote, the list of applicable flags with their labels and where to show them. It reads only what the caller passes in; no I/O; a field with no answer raises no flag.
4. **The component.** A visible, accessible banner (not colour alone; an icon, the label and the field's answer), the same wording everywhere, shown on the places in `showOn`. It never blocks an action. **Finance** sees a flag only for a field Finance may read (the read shape and the sensitivity registry decide; tests include Finance).
5. **Admin.** The list appears in the Admin settings editor with its description; a "preview which open quotes would be flagged today" is **not** built (later).
6. **Audit.** Changing the setting is audited as every setting is; viewing a flag writes nothing.

## Out of scope
Deciding the list, hard stops, email, a flag-count report, new intake fields, FB-49's distributor flag (that is a rule at submit, not this).

## Tests
Unit (`flags/`): a matching answer, no answer, several answers, a field not on the allowlist, the setting off, the flags for each `showOn`. Integration (real Postgres): the quote read includes the flags for an allowed role and none for Finance where the field is restricted; the setting rejects an unknown field; the existing quote, final-review and offer-letter suites pass unchanged with the switch off. Permission matrix: any changed route for every role in `ROLES`. Migration (in the bundle test): the settings inserted only where absent, an Admin-edited row left alone, a re-run, an empty database. Playwright: choose delivered at intake with the switch on and see the flag on the quote, Final Review and the offer-letter card; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey and Ben (draft them; send nothing)
1. **Bailey:** which answers flag? (Delivered pricing, returnable dunnage, safety stock, Net terms, a shortfall clause?) Each needs a label.
2. **Ben:** may the price basis default to FOB? What is its default today?
3. **Bailey:** should a flag ever need acknowledging (a tick by the approver at Final Review) before the decision?

## Done when
- [ ] `flagged_answers_enabled` seeded **off**; off changes nothing (a test); one provisional entry (delivered pricing), every setting described
- [ ] the pure rule and one banner show the flag on the named screens; the field allowlist rejects an unreadable field; Finance sees a flag only where it may read the field
- [ ] no new permission, no gate change, no hard stop; `pnpm verify` passes; the bundle migration passes `pnpm release:upgrade-check` and its test; close-out file written (ground rules)
