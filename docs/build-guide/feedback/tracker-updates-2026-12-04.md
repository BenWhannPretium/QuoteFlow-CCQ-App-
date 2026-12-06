# Tracker updates of 2026-12-04 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-40 to FB-44 (all merged to `main` on 2026-12-05 and 2026-12-06). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the five close-out files (now deleted).

## FB-40: The offer letter reads the costing workbook (PR [#151](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/151), merged 2026-12-05)

Build Backlog:

```
F-___	QuoteFlow Sync, Dec 4	Offer letter	The offer letter reads the ERF costing workbook, a costing column per item	Build change	erf_costing_pre_makeover switched on (provisional, guarded migration 0067); variants B to P labelled in row 4, price row 16 per 1,000 (provisional); quote_item_costing_variant (insert-only) and the "Costing column for Item N" select; quoting.chooseCostingColumn; costing_column_first_choice_after_g3 (on, provisional); read again per file and Admin bulk (50 a call), model_summary.read_no; plain blocker texts	Ben Whann, Bailey Schmitt	In Progress	FB-40, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/151; unit and layout to confirm with Gemma Cebolla, the late choice with Bailey Schmitt
F-___	QuoteFlow Sync, Dec 4	Quoting	No re-upload promised after Pricing approval	Verify	No upload control after G3; the summary texts and the offer letter blocker now say the quote must be sent back to Quoting	Bailey Schmitt	In Progress	FB-40, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/151
```

## FB-41: Final Review warnings and Commercial terms (PR [#149](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149), merged 2026-12-05)

Build Backlog:

```
F-___	QuoteFlow Sync, Dec 4	Final Review	Hide the three warnings that tell the approver nothing	Build change	final_review_hidden_warnings (seeded TERMS_NOT_CHECKED, G2_CAPITAL_REQUIRED, CAPITAL_PENDING; provisional): not shown, re-run, recorded or acknowledged at G4, not counted; empty = as before; still shown on Terms and Legal, the Quoting tab and the G3 record	Bailey Schmitt, Ben Whann	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149
F-___	QuoteFlow Sync, Dec 4	Commercial terms	"Terms checked" clears only on a real change, and says so	Build change	Four reproduction tests (re-save, Sales edit, Engineering save, approver's funding change); clears only when a value changes; the response sets checkClearedBySave and the tab and Final Review say "Your change cleared “Terms checked”…"; the approver's first funding choice at confirmation clears an earlier check	Ben Whann, Bailey Schmitt	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149
F-___	QuoteFlow Sync, Dec 4	Commercial terms	Live Legal line; which tooling answer triggers Legal is a setting	Build change	Legal line from the form with the server's function, "(when you save)" while unsaved, the same words on Final Review; legal_review_tooling_commitment_answer seeded "yes" (provisional; Bailey read it the other way); unanswered never triggers	Ben Whann, Bailey Schmitt	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149; answer waits on Bailey and Sarah Brennan
F-___	QuoteFlow Sync, Dec 4	Final Review	One blocker line for the Commercial terms tab, to the first field	Build change	"Answer the required questions on the Commercial terms tab (N left)" replaces each terms, Legal, exception, tooling and capital-term line; opens ?tab=commercial at the first unanswered field, focused; the sticky bar groups the same way; the decision dialog's list unchanged (follow-up)	Bailey Schmitt	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149
F-___	QuoteFlow Sync, Dec 4	Commercial terms	Required terms marked and explained	Build change	Key "Fields marked * are needed before Final Review can release the offer." on the tab and on Final Review; every field the release needs marked (from g4_required_checks)	Bailey Schmitt	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149
F-___	QuoteFlow Sync, Dec 4	Commercial terms	Hide the Legal fields unless a trigger applies	Build change	Date and reviewer shown only when a trigger applies (live) or a review is recorded; otherwise "No Legal review needed: no trigger applies (new customer, non-standard terms, tooling commitment)."	Bailey Schmitt, Ben Whann	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149
F-___	QuoteFlow Sync, Dec 4	Final Review	Terms and Legal read-only once the capital terms are confirmed	Build change	"Confirmed by X on date" with "Change them on the Commercial terms tab"; server unchanged (a change on the tab clears the confirmation)	Bailey Schmitt, Ben Whann	In Progress	FB-41, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/149
```

## FB-42: Roles, Finance and CSR teams (PR [#152](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/152), merged 2026-12-05)

Build Backlog:

```
F-___	QuoteFlow Sync, Dec 4	Roles and access	Finance sees only the payback request, its payback model and the costing workbook	Build change	No price, margin or capital figure, price approval details, price table, offer letter, costing summary or pricing-app history for Finance; roi.read for the payback request and summary; the costing workbook file follows finance_reads_costing_workbook (seeded on); CLAUDE.md rule 2 has a Finance exception; every other role unchanged	Bailey Schmitt, Ben Whann	In Progress	FB-42, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/152; four questions to Bailey
F-___	QuoteFlow Sync, Dec 4	Pricing	The pricer saves the price approval	Verify	Already allowed (quoting.edit); integration test added; any pricer may save, not only the assigned one	Bailey Schmitt, Ben Whann	In Progress	FB-42, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/152
F-___	QuoteFlow Sync, Dec 4	Roles and access	"Pricing" reads "Pricer" on screen	Build change	Display label only; key Pricing and Entra value CCQ.Pricing unchanged	Bailey Schmitt	In Progress	FB-42, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/152
F-___	QuoteFlow Sync, Dec 4	Roles and access	Product engineer (post-award) role	Build change	ProductEngineer reads a quote from Commit & Hand Off on, edits nothing; NPI picker follows handoff_npi_assignee_roles (seeded ["PostAward"]); Entra role CCQ.ProductEngineer for IT (06 A4e)	Bailey Schmitt, Ben Whann	In Progress	FB-42, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/152; IT to create the role; what they do is a question
F-___	QuoteFlow Sync, Dec 4	Commit & Hand Off	Each CSR lead assigns from their own team	Build change	csr_teams (seeded empty) limits a CSR lead's picker on the server, case-insensitive on email and sign-in name; Admin JSON editor with a "Who has signed in" check; empty changes nothing	Bailey Schmitt, Ben Whann	In Progress	FB-42, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/152; Ben enters the three teams; members need the Csr role from IT
```

## FB-43: Multi-item engineering (PR [#150](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150), merged 2026-12-05)

Build Backlog:

```
F-___	QuoteFlow Sync, Dec 4	Intake	One place to upload drawings on a multi-item quote	Build change	No "Drawings for" pick; drawings upload to the quote with no item; one drawing counts for every item; an item needs its minimum spec only when the quote has no drawing; "no drawing" warned once; per-item drawings from before still show with their item; nothing deprecated	Bailey Schmitt, Ben Whann	In Progress	FB-43, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150
F-___	QuoteFlow Sync, Dec 4	Engineering	Equipment BOM asked for once per quote	Build change	The BOM rule is checked on each item but reported once, unprefixed, in submit-missing, gate actions and Still needed; not in an item's to-do count; the BOM card says one BOM covers every item	Bailey Schmitt	In Progress	FB-43, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150
F-___	QuoteFlow Sync, Dec 4	Engineering	Switching items keeps what was typed	Build change	Per-item draft store in the Engineering tab's item context; no question on a switch; the switcher marks unsaved items (dot and "Unsaved"); leaving names the items; each card saves on its own; Capacity tab rows unchanged (FB-44)	Bailey Schmitt, Ben Whann	In Progress	FB-43, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150
F-___	QuoteFlow Sync, Dec 4	Engineering	Copy from another item	Build change	"Copy from Item N" on item 2 and up fills the fields in eng_copy_from_item_fields (provisional: plant, machine type, machine platform) into the form, unsaved; overwrites only after a confirm; an empty setting hides it	Ben Whann, Bailey Schmitt	In Progress	FB-43, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150; fields wait on Jim Zweifel
F-___	QuoteFlow Sync, Dec 4	Engineering	Pack-out "Item number" says what it is	Build change	Label "Packaging item number", hint "The item number of the bag, box or pallet the parts are packed in or on"; no other change	Bailey Schmitt, Ben Whann	In Progress	FB-43, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/150; meaning to confirm with Jim Zweifel
```

## FB-44: Finding your work (PR [#154](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/154), merged 2026-12-06)

Build Backlog:

```
F-___	QuoteFlow Sync, Dec 4	Notifications	A task notice opens the exact section	Build change	One domain table (NOTIFICATION_TASK_TARGETS) maps every notification type to a tab and section; bell and email agree (tested for every type); the quote page opens the tab, reveals, scrolls and focuses the first control; dashboard and queue task rows use the same targets; Finance lands on the payback upload from a list when that is its only action	Bailey Schmitt, Ben Whann	In Progress	FB-44, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/154
F-___	QuoteFlow Sync, Dec 4	Outcome	KAM's Commit & Hand Off list	Build change	Menu entry named from the stage config; GET /quotes/mine/handoffs (handoff.edit: KAM own, sales leader and Admin all); rows show award time, NPI engineer and CSR or "not yet", promise date, next step; each opens ?tab=overview#handoff	Ben Whann	In Progress	FB-44, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/154; sales leader access and NPI/CSR lead lists are questions for Bailey
F-___	QuoteFlow Sync, Dec 4	Engineering	Capacity sign-off below the evidence, and never with none	Build change	Sign-off after the evidence (and the item switcher); capacity_signoff_min_evidence_per_item (provisional, 1; 0 = off) refuses an approval until every item has that many rows, on the sign-off route and an in-decision approval; the button is disabled with the reason; a block with a note is allowed; existing sign-offs untouched	Ben Whann, Bailey Schmitt	In Progress	FB-44, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/154; minimum waits on Bailey and the engineering lead
```
