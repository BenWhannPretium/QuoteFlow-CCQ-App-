# FB-37 · Final Review and Commercial terms: the Legal review that will not clear, required markers, one funding model, one capital-terms line, and a few findability fixes

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **first of three, run one at a time** · one draft PR · branch `claude/fb-37-final-review-commercial-terms`
**Ports:** Postgres `5461` · `E2E_PORT=3240` `E2E_DEV_API_PORT=3241` `E2E_WEB_PORT=4194` · **Migration:** none expected. If you find you need one, take the next free number after `origin/main`'s journal and the floor plus 1 (ground rules).
**Feedback items:** N1203-01 to N1203-07 (`docs/build-guide/feedback/inputs/feedback-2026-12-03.md`) · **Tracker rows it follows:** FB-01 (G4 checks as warnings), FB-08 and FB-31 (terms and exception), FB-25 (Final Review screen and its required markers)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-37-to-39-ground-rules.md` in full.
2. **The asks** (paraphrased; the record says how far to trust it):
   - **N1203-01 (must fix).** Ben, 2026-12-03: at Final Review, with the Legal review filled in on the Commercial terms tab, he still could not move the quote forward; QuoteFlow said the Legal review was not done. This is not in any transcript.
   - **N1203-02.** Bailey: mark the fields Final Review needs as required on the Commercial terms tab.
   - **N1203-03.** Bailey and Ben: "Funding model" appears twice; keep it under **MOQ & tooling funding** only.
   - **N1203-04.** Ben: "Confirmation of the capital terms" shows twice on Final Review.
   - **N1203-05.** Bailey: the decide button should be where the reader ends up after scrolling.
   - **N1203-06.** Bailey: a future "Proposal issued" date is refused only after Record decision.
   - **N1203-07.** Bailey could not find Capital terms on Final Review or the Exception card on the Commercial terms tab.
3. **Scope.** The Commercial terms tab, the Final Review screen, the decide dialog's proposal-date input and the quote page's decide link. **Nothing becomes newly required**: every marker you add follows a rule that already exists (`g4_required_checks`, the Legal triggers, the tooling-commitment check). No gate rule, setting or permission changes. No roles work (N1203-18 waits on a decision).
4. **You own:** `apps/web/src/components/commercial/` (`CommercialPanel.tsx`, `CapitalTerms.tsx`, the exception card), `apps/web/src/components/final-review/` (`ReviewScreen.tsx`, `blockers.ts`, `keys.ts`), the shared hook that applies a saved quote (`useApplyQuote`, wherever it lives), the proposal-date block of `apps/web/src/components/GateDecisionDialog.tsx` (~148, ~254-292, ~686-695 only), the decide link in `apps/web/src/routes/quotes/$quoteNumber.tsx` (~266-326 and the Commercial terms tab's footer only), `packages/domain/src/workflow/requirement-labels.ts` and `packages/domain/src/commercial/g4-checks.ts` (**wording only**), the Final Review summary the API returns if the Commercial terms tab needs its required-check list (`apps/api/src/services/commercial.ts` ~530-680, adding fields only), the Legal error field names in `packages/domain/src/commercial/terms.ts` (~543-547) or the matching in `apps/api/src/services/problem.ts` (choose one, below), their tests, the e2e specs for Final Review and Commercial terms, and the UAT scripts and quick-starts that describe these screens. FB-38 (send-back) runs after you and edits other parts of `GateDecisionDialog.tsx`; keep your change there to the proposal-date block.

## What the code does today (read 2026-12-03 at `de47f577`; verify before relying on it)
- **The G4 rule.** G4 approve's `OFFER_READY` (`hybrid.ts` ~187-193) passes the Legal check when any of: `legal_review_required` is false, `g4_legal_review_check_required` is false, `legal_reviewed_on` is present. Both flags are derived on the server (`packages/domain/src/commercial/derived.ts` ~45-139: the triggers are a not-yet-established customer, non-standard terms and a tooling commitment; the second flag comes from `g4_required_checks`). The decision re-reads the row inside its transaction (`gateService.ts` ~181-191). **Only the date counts**, not the reviewer name or note. `legal_review` is **not** in the `g4_required_checks` seed (`g4-checks.ts` ~40-44), so by default the Legal review is a warning, not a blocker; the test site's value may have been changed in Admin → Settings (unknown).
- **What the user sees.** Blocker (when `legal_review` is required): "The Legal review (a Legal trigger applies)" (`requirement-labels.ts` ~93-95; fallback "The Legal review" in `blockers.ts` ~76-78). Warning (default): "A Legal review is triggered but no review date is recorded" (`g4-checks.ts` ~120-130). Review screen: "Legal review (required when triggered)" or "(optional)" and "No review recorded." (`ReviewScreen.tsx` ~534-551). The word "incomplete" appears nowhere.
- **Defect (a): stale Final Review after a terms save.** The Commercial terms save goes through `useApplyQuote` (`CommercialPanel.tsx` ~109-115): it sets the quote query data and invalidates the timeline only. `reviewSummaryKey` (`final-review/keys.ts` ~3) is invalidated only by the decide dialog and the review screen's own refresh. With the global `staleTime: 30_000` (`lib/query-client.ts` ~38), Final Review shows the cached summary, including its blockers and the server-computed `availableActions[].missing`, while the decide dialog reads the fresh quote. The screen and the dialog can disagree.
- **Defect (b): Legal save errors land in the wrong place.** Domain Legal errors use fields `legal.reviewerName` / `legal.reviewedOn` (`terms.ts` ~543, ~547). `problemErrors` turns them into the paths `/legal.reviewerName` and `/legal.reviewedOn` (`problem.ts` ~20-21). The form looks for `/legal/reviewerName` and `/legal/reviewedOn` (`CommercialPanel.tsx` ~178-179, ~618, ~631). So the message drops to the list under the form, not under the field, and a refused save can look like a saved one.
- **Required markers.** `Field` (`apps/web/src/components/forms.tsx` ~47-99) takes `required`, which draws `RequiredLabel` (a red `*` plus a screen-reader " (required)"); `RequiredKey` is the line "* Required to submit". `CommercialPanel.tsx` passes `required` to **no** field and renders `CapitalTerms` (~363-369) without `markRequired`. The markers exist only on the Final Review screen (`ReviewScreen.tsx` ~469, ~491, ~574; FB-25 commit `865ca29f`). Nothing removed them; the Commercial terms tab never had them.
- **Funding model, three times.** In `CommercialPanel.tsx`: `EngineeringTerms` (~680-776) shows "MOQ and tooling funding (Engineering)" with the "Tooling funding model" select when the user can edit Engineering's terms, or a read-only row otherwise (~720); `CapitalTerms` (`CapitalTerms.tsx`) shows "Funding model" as the first read-only row (~84) and as an editable field in `finalize` mode (~290-311; `prefill` mode has none); and a footnote "Funding model: …" (~666-671) shows when the user can edit neither. Final Review shows it in its key-value grid (`ReviewScreen.tsx` ~473-486) and again inside `CapitalTerms` (~568-575). Capital terms also holds mold ownership, amortization, agreement and minimum supply, and the approver's confirmation, so the section stays.
- **"Confirmation of the capital terms", several times.** One blocker, `REQUIREMENT_LABELS['g4_terms_finalized_check_required,terms_finalized_at']` (`requirement-labels.ts` ~88-89), is shown in the red "What blocks the release" list (`ReviewScreen.tsx` ~339-360), the sticky bar's "The offer cannot be released yet: <first blocker>" (~987-1005), the dialog's "Missing before it can move on" (`GateDecisionDialog.tsx` ~507-519), and the Terms section's own line "Confirm the capital terms before you release the offer." (~565-567) next to "Not confirmed by the approver yet." (`CapitalTerms.tsx` ~440). `withCapitalTerms` (`blockers.ts` ~207-221) adds one more blocker per unanswered term, e.g. "Mold ownership (needed to confirm the capital terms)".
- **Decide buttons.** The Final Review screen has "Decide final review" in the sticky bottom bar (`ReviewScreen.tsx` ~1012) and below Terms and Legal (~196). The quote page has "Review and decide" (or "Open Final Review") in its header only (`$quoteNumber.tsx` ~315-326).
- **Proposal issued.** `GateDecisionDialog.tsx`: `issuedInFuture` (~254-255, five minutes of skew), message (~290-292), the `datetime-local` input (~686-695) with **no `max`** (the acceptance date has one, ~716); `aria-invalid` and the message appear only after submit. The server check is `planProposalRelease` (`packages/domain/src/final-review/release.ts` ~88-120).

## Build

### A. The Legal review that will not clear (N1203-01): reproduce, then fix
1. **Reproduce before you fix.** Write a Playwright test (local, synthetic data) for each of these, run it on `main`'s code first, and record in the PR which ones fail:
   - a quote at Final Review with a Legal trigger (for example a not-yet-established customer), `g4_required_checks` **including** `legal_review`. As a user who can edit the terms, open the Commercial terms tab, enter the Legal reviewed on date and reviewer, save, go to the Final Review screen **without a reload**, and decide. Expected: no Legal blocker; the release goes through;
   - the same with the default `g4_required_checks` (Legal is a warning): after the save, the warning is gone;
   - the reviewer name and note filled but **no date**: what the user sees, and whether they can tell the date is what is missing;
   - a refused Legal save (for example a date with no reviewer name): where the message appears.
   Also check, by reading the policy and `TermsEditor`, **which roles can edit the Legal review at Final Review** (the Approver? Sales? Pricing?). If the person deciding at Final Review cannot record the Legal review, say so in the PR as a finding; do **not** change any permission here.
2. **Fix what the reproduction shows.** At least:
   - **every** save on the Commercial terms tab (the terms, the capital terms, the exception, the Legal review) invalidates the Final Review summary (`reviewSummaryKey`) and the Final Review queue as well as the quote, in one place (the shared apply hook), so the screen and the dialog cannot disagree;
   - the Legal field errors appear **under their fields**. Fix it at one end and keep it consistent: either the domain reports `legal/reviewerName` and `legal/reviewedOn`, or the form also matches the dotted path. Search for other dotted domain field names that the web matches with a slash (same defect elsewhere) and list them; fix only the Commercial terms ones here;
   - the Final Review's Legal line and the blocker say exactly what is missing ("Add the date Legal reviewed it" when the name is there but the date is not), with the existing "Go to the field" jump.
3. If the reproduction passes on `main` (nothing fails), do not invent a fix: keep the tests, fix only defects (a) and (b), and write in the close-out exactly what you tried, so Ben can check the test site's `g4_required_checks` and the quote's data (a question below).

### B. Required markers on the Commercial terms tab (N1203-02)
1. Mark as required, with the same `RequiredLabel` and one `RequiredKey` line as Final Review, **exactly** the fields Final Review needs before the offer can be released, worked out from the same config the server uses (the `g4_required_checks` list the summary already returns, the derived Legal trigger, the tooling-commitment check). If a check is not in `g4_required_checks`, its field is **not** marked (it is a warning). No new list, no new setting.
2. That includes `CapitalTerms` in every mode where its fields are shown (`markRequired` from the same rule), the Legal review's date (and reviewer, if the domain requires the reviewer with the date) when a trigger applies and `legal_review` is required, and the tooling commitment when `tooling_commitment_answered` is required. Read the summary or quote fields the tab already has; if it lacks the list, add it to the existing response, not a new route.
3. Nothing is blocked earlier than today: a marker is information. The save rules do not change.

### C. One funding model (N1203-03)
1. On the Commercial terms tab, the tooling funding model appears **once**, under **MOQ & tooling funding**. Remove it from `CapitalTerms` (its read-only row and its `finalize`-mode field) and remove the footnote.
2. **Do not lose who can change it.** Today Engineering edits it there and the approver can change it when finalizing the capital terms. Keep both: the one field under MOQ & tooling funding is editable when the user can edit Engineering's terms **or** can finalize the capital terms, and each saves through the route and permission that allows it today (read both routes; if the approver's change rides on the capital-terms save, keep that write path). A test shows the approver can still change it at Final Review and Engineering still can before.
3. On the Final Review screen, show it once too (the key-value grid or the capital-terms block, not both).

### D. One capital-terms line (N1203-04)
1. On the Final Review screen each blocker appears once in the "What blocks the release" list. The Terms section shows the state ("Not confirmed by the approver yet.") but not the same sentence again. The sticky bar and the dialog may keep their summary of the first blocker.
2. The per-term blockers from `withCapitalTerms` become **one** line that names what is unanswered ("Confirm the capital terms: mold ownership, minimum supply"), not one line per term repeating the phrase. Keep the per-field "Go to the field" behaviour (the first unanswered term).

### E. The decide link at the end (N1203-05)
On the quote page, when the quote is at Final Review and the user can decide, add the same "Review and decide" link at the **bottom of the Commercial terms tab** (the tab Bailey was most likely on). The Final Review screen already has a sticky bar and a button below Terms and Legal; change nothing there. Ask which page she meant (below).

### F. The proposal date says so as you type (N1203-06)
Give the "Proposal issued" input a `max` of the current local time and show the existing message, with `aria-invalid`, as soon as the value is in the future (on change), not only after submit. The server check is unchanged.

### G. Finding Capital terms and the Exception card (N1203-07)
1. On the Final Review screen, give the capital terms a visible sub-heading "Capital terms" inside Terms and Legal, so a reader scanning for it finds it.
2. On the Commercial terms tab, show the payment-terms Exception card **directly under the payment terms** it belongs to (or, if the layout makes that wrong, a one-line link there: "Exception: <status> · View"). Do not change the card's content or rules.

## Out of scope
Any permission or role change (including who may record the Legal review: report it, do not change it); the LD-02 finance-review rule (N1203-23); the roles restructure (N1203-18); new required fields; anything about send-back (FB-38).

## Tests
Playwright: the four Legal cases in A.1 (fixed), the required markers on Commercial terms with `legal_review` in and out of `g4_required_checks`, the single funding model (as Engineering, Sales and the approver), one capital-terms line on Final Review, the decide link at the bottom of Commercial terms, the inline future-date message. Unit: the blocker list (one capital-terms line naming the unanswered terms; no duplicates), the required-field set for the tab derived from config, the Legal error path. Integration: the Legal save errors come back on the path the form reads; the approver can still change the funding model when finalizing. 1366 × 768 and 390 px, light and dark, axe. Update the UAT scripts that mention two funding models or the old wording.

## Questions to put to Ben (draft them; send nothing)
1. On the test site, what is Admin → Settings → `g4_required_checks`, and on the quote where you were blocked, was "Legal reviewed on" filled (the date, not only the name)?
2. Which role were you in when you could not release it, and who should be able to record the Legal review at Final Review?
3. For Bailey: on Dec 2, which page were you on when you expected the decide button at the bottom: the quote's Commercial terms tab or the Final Review screen?

## Done when
- [ ] the four Legal cases are tests; the failing ones on `main` are fixed; every Commercial terms save refreshes Final Review; Legal errors show under their fields; the Legal line says exactly what is missing
- [ ] the Commercial terms tab marks as required exactly what Final Review requires, from config; nothing new is required
- [ ] the funding model appears once on the Commercial terms tab and once on Final Review, and Engineering and the approver can still change it
- [ ] each Final Review blocker appears once in the list; the capital terms are one line naming what is unanswered
- [ ] "Review and decide" at the bottom of the Commercial terms tab; the future proposal date is flagged as you type; Capital terms has a heading on Final Review and the Exception card sits by the payment terms
- [ ] `pnpm verify` passes; close-out file written (ground rules)
