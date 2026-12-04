# FB-41 · Final Review: drop the warnings that say nothing, one blocker line that opens the required terms, a Legal line that matches what you chose, and confirmed terms that stay confirmed

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 1** · one draft PR · branch `claude/fb-41-final-review-warnings-terms`

**Ports:** Postgres `5472` · `E2E_PORT=3280` `E2E_DEV_API_PORT=3281` `E2E_WEB_PORT=4198`

**Migration:** `0066_fb41_final_review_settings.sql`, journal `when` **1795150000014** (a starting point: recompute from `origin/main` per the ground rules).

**Feedback items:** N1204-04 to N1204-10 (`docs/build-guide/feedback/inputs/feedback-2026-12-04.md`).

**Tracker rows it follows:** FB-25 (required capital terms), FB-37 (Final Review and Commercial terms; merged in PR #141 and #142).

**Running beside you:**
- FB-40 (offer letter) and FB-42 (roles and Finance). FB-42 may change how the Final Review "Price approval" section shows to a role without commercial fields; it does not touch Terms and Legal.
- From the other orchestrator, FB-38. FB-38 owns the send-back part of `GateDecisionDialog.tsx` and part of `gateService.ts`. **Do not edit `GateDecisionDialog.tsx`.** In `gateService.ts`, touch only the G4 warning lines named below.

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-40-to-44-ground-rules.md` in full.
2. **The asks** (Bailey Schmitt with Ben Whann, Dec 4 QuoteFlow Sync, walking a two-item quote through Final Review; paraphrased):
   - **N1204-04.** Remove three warnings from Final Review:
     - "The commercial terms have not been checked by Sales or Pricing": Final Review is where they are being asked to do that.
     - "Capital is needed": CCQ requests always need capital.
     - "Capital is pending (normal before award)": not useful.

     They may come back later **with context** (for example a capital amount above a set level). Bailey's ideal Final Review opens with nothing in the warnings.
   - **N1204-05.** "Terms not checked" showed although Sales had just reviewed the terms.
   - **N1204-06.** With the tooling commitment set to Yes, the Commercial terms tab said no Legal trigger applies. After saving, Final Review said a Legal review is triggered but no date is recorded. Bailey also read the question the other way: a customer who has **not** committed to fund tooling is the one that needs Legal. Who is right is not settled.
   - **N1204-07.** Replace the separate "Confirm the capital terms: …" and "tooling commitment" blocker lines with one: "This offer cannot be released yet: answer the required questions on the Commercial terms tab". It opens that tab at the first unanswered required field, where the required fields are marked. Today the links go "backwards": the one-field line goes to a section and the many-field line goes to one field.
   - **N1204-08.** Make it obvious which terms Final Review needs: "put the asterisks" on them.
   - **N1204-09.** Do not show the Legal review fields unless a trigger applies.
   - **N1204-10.** On Final Review, Terms and Legal should be read-only once the terms are confirmed, like the other sections.
3. **Scope:** the Final Review screen (`ReviewScreen.tsx`), its blockers and warnings, the Commercial terms tab's Terms and Legal parts, and the settings that drive them.
   - No change to **which** checks block the release (`g4_required_checks`, `capital_terms_required` and the OFFER_READY rules stay as they are), to who may edit or confirm terms, or to section locks.
4. **You own:**
   - `apps/web/src/components/final-review/` (`ReviewScreen.tsx`, `blockers.ts` and tests);
   - `apps/web/src/components/commercial/` (`CommercialPanel.tsx`, `CapitalTerms.tsx`, `required.ts` and tests);
   - `packages/domain/src/commercial/` (`g4-checks.ts`, `terms.ts`, `derived.ts` as needed);
   - `packages/domain/src/final-review/warnings.ts`, and `quotingWarnings` in `packages/domain/src/pricing/record.ts` (only if the filter has to sit there);
   - `apps/api/src/services/final-review.ts`;
   - `apps/api/src/services/commercial.ts` (`finalReviewChecks`, `commercialView`, `canFinalize` as needed);
   - the G4 warning lines in `apps/api/src/services/gateService.ts` (~342-357 and ~850-868 only);
   - the settings seeds you add; migration 0066 with its journal entry and snapshot;
   - their tests, and the UAT scripts and quick-starts for Final Review and Commercial terms.

## What the code does today (read 2026-12-04 at `f3fde70f`, which includes FB-37; verify before relying on it)

**The three warnings.** The Final Review page builds `warnings: [...checks.warnings, ...warnings]` (`apps/api/src/services/final-review.ts` ~303-352) and shows them as "Open warnings" (`ReviewScreen.tsx` `Warnings`, ~282-363).
- **`TERMS_NOT_CHECKED`** (`packages/domain/src/commercial/g4-checks.ts` ~113-119, `g4CheckWarnings`)
  - It fires when `!termsCheckedAt` and `terms_checked` is not in `g4_required_checks` (seed: `terms_exception, terms_finalized, tooling_commitment_answered`), so today it is always a warning.
  - The API adds it in `finalReviewChecks` (`commercial.ts` ~539-548, `link: 'commercial'`).
- **`G2_CAPITAL_REQUIRED`** (`packages/domain/src/final-review/warnings.ts` ~54-62, from `capitalNeed()` in `engineering/capital-needed.ts` ~95-116)
  - Hard-coded. Only the threshold `capital_needed_above_usd` (seed 0) is config.
  - Called at `final-review.ts` ~311.
- **`CAPITAL_PENDING`** (`packages/domain/src/pricing/record.ts` ~529-535, `quotingWarnings`)
  - Fires when `pricing_record.capital_readiness === 'pending'`. Hard-coded.
  - Passed in at `final-review.ts` ~307.
- **The G4 decision re-runs the warnings** (`gateService.ts` ~342-357, `STALE_WARNINGS`) and records them (~850-868).

**"Terms checked" clears silently.**
- `quote.terms_checked_at` is set only when the "Terms checked" box sends `checked: true` (`commercial/terms.ts` ~490-512; the box is in `CommercialPanel.tsx` ~695-706).
- Any later change to a `TERM_FIELDS` value clears it (`terms.ts` ~332-340, ~488, ~513-517). The client sends `checked` only if the box changed (`CommercialPanel.tsx` ~369).
- Engineering's `/terms/engineering` saves and the approver's funding-model change (`/terms/capital`) clear it too (`final-review.int.test.ts` ~1351 asserts this).
- **Not verified:** whether a save that re-sends unchanged values also clears it. Test this first.

**The Legal trigger.**
- `legalReviewReasons` (`commercial/terms.ts` ~68-83) has three toggles in `legal_review_triggers` (all on). The tooling commitment triggers on `termsToolingCommitment === true`; No and unanswered do not trigger. The answer that triggers is **hard-coded**.
- It is derived from the **saved** quote (`commercial/derived.ts` ~65-71) for the tab (`commercialView`), for Final Review (`finalReviewChecks`), for the Overview `TermsGlance` and for the G4 rule (`hybrid.ts` ~187-193).
- The tab's "No Legal trigger applies…" line (`CommercialPanel.tsx` ~404-419) reads the saved `c.legal.required`, while the select above it shows the unsaved choice (~625-647). That is the contradiction Bailey saw.
- The Legal date and reviewer always render (~715-746).
- `LEGAL_REVIEW_NOT_RECORDED` (`g4-checks.ts` ~120-131) is a warning (`legal_review` is not in the seed list).

**The blockers.** Built on the client in `apps/web/src/components/final-review/blockers.ts`:
- `releaseBlockers` (~149-177) uses the release action's server `missing` list (`hybrid.ts` OFFER_READY ~180-216), else `REQUIRED_CHECKS` (~69-106). `finish` (~183-196) removes duplicates.
- `withCapitalTerms` (~249-264) turns the `terms-legal` line into "Confirm the capital terms: …", with `fixAt: 'capital-term'` and the first unanswered term.
- Links come from `CHECK_FIELDS` (~37-45), and `ReviewScreen.tsx` `BlockerItem` / `TermsLegalJump` (~366-442) renders them:
  - the tooling commitment goes to `?tab=commercial#terms-tooling-commitment` ("Answer it on the Commercial terms tab");
  - the capital terms focus `#capital-term-<term>` on Final Review itself.
- Text comes from `REQUIREMENT_LABELS` (`packages/domain/src/workflow/requirement-labels.ts` ~82-96).

**The markers.** Since FB-37, `required.ts` (~35-46) maps `g4_required_checks` to `RequiredLabel` asterisks (`forms.tsx` ~153-170) on the tooling commitment, the funding model and the capital terms. It is not known whether Bailey saw them; FB-37 deployed around the meeting.

**Editable after confirming.** On Final Review, Terms and Legal (`ReviewScreen.tsx` ~450-591) renders `CapitalTerms` with `mode={t.capital.canFinalize ? 'finalize' : 'readonly'}` (~572). `canFinalize` (`commercial.ts` ~368-396) ignores `finalizedAt`, so the form and its "Confirm" button stay live after confirming. The section lock (`sectionLock('commercialTerms')`) applies only after an advancing G4 decision. The other sections are always read-only `KeyValueGrid`s.

## Build

### A. Hide the three warnings by a setting (N1204-04)
1. **Add the setting** `final_review_hidden_warnings` (a list of warning codes), seeded provisional, with a description saying Bailey Schmitt asked on 2026-12-04 and that a warning may come back with a rule that gives it context:
   - seeded `["TERMS_NOT_CHECKED", "G2_CAPITAL_REQUIRED", "CAPITAL_PENDING"]`;
   - validated against the known codes;
   - an empty list behaves exactly as `main` (a test).
2. **What a hidden warning does:**
   - It is not shown on Final Review.
   - It is not re-run, recorded or acknowledged in the G4 decision.
   - It is not counted anywhere Final Review counts open warnings.
3. **Where it still shows:** a hidden warning still appears wherever else it shows today (for example the Quoting tab's capital readiness). The code, the domain rule and the threshold stay. Say in the close-out where each of the three still appears.

### B. "Terms checked" never clears without saying so (N1204-05)
1. **Write the reproduction tests first** and run them on `main`'s code:
   - re-saving unchanged terms;
   - a Sales edit with the box already ticked;
   - an Engineering save;
   - the approver's funding change.

   Say in the PR which ones cleared the check.
2. **Clear only on a real change.** The check clears only when a term's **value actually changes**; compare old and new on the server.
3. **Say when it clears.** When a save does clear it, the response says so, and the tab shows one line near the box: "Your change cleared 'Terms checked'. Tick it again once the terms are right." Do the same on Final Review when the approver's change clears it.
4. **The rule stays:** a real change still clears it.

### C. The Legal line matches the screen, and which answer triggers is config (N1204-06, N1204-09)
1. **Show the reason live.** On the Commercial terms tab, the Legal line is worked out from the **form as it stands** (saved values plus unsaved changes), with the same domain function the server uses, and says why: "A Legal review applies: the customer has committed to fund tooling." When the form has unsaved changes, add "(when you save)". After saving, the tab, Final Review and the Overview agree (a test).
2. **Make the triggering answer a setting:** `legal_review_tooling_commitment_answer`, `"yes"` or `"no"`.
   - Seeded **`"yes"`** (today's behaviour), provisional, with a description that says Bailey read it the other way and it waits on her and Sarah Brennan.
   - The server rule, the tab and Final Review all read it.
   - An unanswered question never triggers.
   - With `"yes"`, every existing Legal test passes unchanged.
3. **Hide the date and reviewer when nothing applies.** The Legal date and reviewer fields show only when a trigger applies (live, as in C.1) **or** a review is already recorded. Otherwise show only the one line "No Legal review needed: no trigger applies (new customer, non-standard terms, tooling commitment)".

### D. One blocker line for the Commercial terms tab (N1204-07)
1. **Group them.** In `releaseBlockers`, every blocker whose fix is on the Commercial terms tab becomes **one** line: the tooling commitment, the capital terms and their confirmation, the terms exception, and the Legal review when it is required.
   - The line reads: "This offer cannot be released yet: answer the required questions on the Commercial terms tab (N left)."
   - Its link opens `?tab=commercial` and moves focus to the **first unanswered required field** in screen order, with the field's id as the anchor.
   - Make sure the tab's hash handling (`useQuoteTab` / `tabForHash` in `lib/quote-tabs.ts`) claims that anchor and reveals a collapsed section.
2. **Everything else stays.** Other blockers keep their own lines. The sticky bar uses the same grouping.
3. **The decide dialog.** If its "Missing" list (in `GateDecisionDialog.tsx`, FB-38's file) still shows the separate lines, do **not** edit it. List it under CUT; the orchestrator will ask for a two-line follow-up after FB-38 merges.
4. **Text is config.** The words come from `REQUIREMENT_LABELS` or a new label there, not inline.

### E. Required terms are obvious (N1204-08)
1. **A legend.** On the Commercial terms tab, above MOQ & tooling funding, and in Final Review's Terms and Legal section, add one line: "Fields marked * are needed before Final Review can release the offer."
2. **The markers.** Keep the app's one asterisk style (`RequiredLabel`) and FB-37's config-driven set. Check that every field the D link can land on carries the marker; add any that is missing.
3. **Interpretation.** Bailey said "put the asterisks in front of terms". We read that as marking the required terms; the app's asterisk position stays the same everywhere. Say so in the PR.

### F. Confirmed terms are read-only on Final Review (N1204-10)
1. **Read-only once confirmed.** When the capital terms are confirmed (`finalizedAt` set), Final Review's Terms and Legal shows them read-only, like the other sections, with "Confirmed by X on date".
   - Add one link: "Change them on the Commercial terms tab".
   - Do **not** change what the server allows: confirming, editing and clearing work as today. This is the screen only.
2. **Until then.** Before confirming, it stays as today.
3. **Overview.** Check the quote page's Overview (`AtAGlance.tsx` `TermsGlance`) reads the same. It is already read-only.

## Out of scope
- Which checks block the release; who may edit or confirm terms; the section lock; the proposal-date block (FB-37); the send-back dialog (FB-38).
- New warnings "with context" (for example a capital threshold rule). Note them as later.

## Tests
**Unit:**
- the hidden-warnings filter (empty list = today);
- "terms checked" clears only on a real change;
- the triggering answer for both values, and unanswered;
- grouping in `releaseBlockers`: one line, the first unanswered field, the other blockers kept;
- the live Legal reason from form values.

**Integration (real Postgres):**
- the Final Review summary without the three warnings, and with them when the setting is empty;
- the G4 decision records no hidden warning;
- B's four reproduction cases;
- the Legal rule with `"no"` (triggers on No);
- the existing `final-review.int.test.ts` and `terms-fb08.int.test.ts` Legal tests pass unchanged with `"yes"`.

**Migration test** (`packages/db/test/fb41-migration.int.test.ts`): both settings are inserted only where absent; an Admin-edited row is left alone; re-run; an empty database.

**Playwright:**
- an approver opens Final Review on a quote with the three conditions true and sees no warnings;
- the one blocker line opens the Commercial terms tab with focus on the first unanswered required field;
- choosing Yes on the tooling commitment shows the Legal reason before saving;
- the Legal fields stay hidden when nothing applies;
- after confirming, Terms and Legal is read-only.

Check at 1366 × 768 and 390 px, light and dark, with axe. Update `ux-decisions.spec.ts` (UX-010 asserts `TERMS_NOT_CHECKED`) only as a listed, deliberate behaviour change.

## Questions to put to Bailey (draft them; send nothing)
1. Which tooling-commitment answer should trigger a Legal review: the customer **has** committed to fund tooling (today), or has **not**? (With Sarah Brennan if it is a policy question.)
2. Should a capital warning return with context, for example capital above a set amount? If yes, what amount?
3. After the terms are confirmed, who should be able to change them, and should a change clear the confirmation?

## Done when
- [ ] the three warnings are hidden by `final_review_hidden_warnings` (seeded with them, provisional), not recorded at G4, and an empty list restores today's behaviour
- [ ] "Terms checked" clears only on a real change and says so when it does; the reproduction results are in the PR
- [ ] the tab's Legal line follows the form and agrees with Final Review after saving; the triggering answer is a setting seeded to today's behaviour
- [ ] the Legal fields are hidden when no trigger applies and no review is recorded
- [ ] Commercial-terms blockers are one line that lands on the first unanswered required field; the required fields are marked and explained
- [ ] Terms and Legal on Final Review is read-only once confirmed, with a link to change them
- [ ] migration 0066 passes `pnpm release:upgrade-check` and its own migration test
- [ ] `pnpm verify` passes; close-out file written (ground rules)
