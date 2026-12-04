# Tracker updates of 2026-12-03 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-37 to FB-39 (all merged to `main` on 2026-12-04). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the three close-out files (now deleted).

## FB-37: Final Review and Commercial terms (PR [#141](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141), built 2026-12-04)

Build Backlog:

```
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Final Review	A saved Legal review clears Final Review at once; a refused one says what is missing under its field	Defect	Every Commercial terms save refreshes the Final Review summary and queue; Legal errors on /legal/reviewedOn and /legal/reviewerName; only the date counts and the words say so; the approver role alone cannot record the Legal review (reported, not changed)	Ben Whann	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Commercial terms	Required markers on the Commercial terms tab, from the Final Review settings	Build change	Markers and one key from g4_required_checks, the Legal triggers and capital_terms_required; nothing newly required	Bailey Schmitt	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Commercial terms	The funding model once: under MOQ & tooling funding, and once on Final Review	Build change	Removed from Capital terms on the tab and the footnote; Engineering and the approver change it under MOQ & tooling funding (approver through the existing capital-terms route); no permission change	Bailey Schmitt, Ben Whann	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Final Review	Each blocker once; the capital terms as one line naming what is unanswered	Build change	"Confirm the capital terms: …" with Go to the field for the first; duplicates dropped; the Terms section's own reminder removed	Ben Whann	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Commercial terms	Review and decide at the bottom of the Commercial terms tab	Build change	For the Final Review approver while the quote is in Final Review; which page Bailey meant is to confirm	Bailey Schmitt	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Final Review	A future proposal date is flagged as it is typed	Build change	max on the input and the message inline as soon as the date is in the future	Bailey Schmitt	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Final Review	Capital terms heading; the Exception card by the payment terms	Build change	Capital terms sub-heading on both screens; exception state and View link by the payment terms; the card follows the terms form	Bailey Schmitt	In Progress	FB-37, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/141
```

## FB-38: Send-back rework (PR [#143](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/143), built 2026-12-04)

Build Backlog:

```
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Intake	Submit to CCQ lists what is missing instead of sitting grey	Build change	Submit disabled only while pending or an open quote holds the opportunity (with its message); pressing it shows the summary with Fix links, outlines each missing field with its message and focuses the summary; the list is the evaluation the server uses; Next says why it is disabled	Bailey Schmitt, Ben Whann	In Progress	FB-38, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/143
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Intake	The scope question first on a Pricing send-back, with the asterisk, explained, in the summary	Build change	"Did the scope change?" at the top of the review step after a G3 send-back to the KAM; RequiredLabel, aria-required, aria-invalid and its message after a refused Submit; first line of the summary; server check unchanged	Bailey Schmitt	In Progress	FB-38, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/143
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Send-backs	Flag a field for the KAM (prototype, switched off)	Build change	field_flags_enabled false and field_flag_note_max_length 200 (provisional); quote.flagField narrowed to whoever may send back to Intake at the current gate; on the at-a-glance intake card; attached to the send-back, listed and outlined for the KAM, cleared on resubmit or when the quote moves on; audited; later: Final Review, Engineering and Pricing tabs, notifications, reporting, item 2+	Ben Whann, Bailey Schmitt	In Progress	FB-38, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/143
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Quoting	Why a Final Review return clears the price approval	Verify	Explained, no change: G4 return bumps the version and the new pricing record carries only the ERF and CER references (carryForwardPricingRecord; CR-38, B-11); question to Bailey on keeping it for re-confirmation	Ben Whann	In Progress	FB-38, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/143
```

## FB-39: Capacity, hand-off, Salesforce record types and file names (PR [#146](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/146), built 2026-12-04)

Build Backlog:

```
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Engineering & Capacity	Only the assigned production scheduler signs off capacity	Build change	capacity.signoff is ProductionScheduler (assigned) only; no tick in the G2 decision; the lead is asked to assign a scheduler; the G2 missing line names the scheduler; earlier sign-offs stand; migration 0064 removes the seeded EngLead row unless approved or edited	Bailey Schmitt, Ben Whann	In Progress	FB-39, PR #146; who signs with no scheduler is a question
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Commit & Hand Off	Promise date on the hand-off card	Build change	handoff_record.promise_date; handoff.promiseDate (KAM own, SalesLeader, NpiLead from the award, Admin; provisional); a change or clear needs a reason; audited; timeline; analytics view and Fabric twin; cleared by a new award	Danielle Leu, Bailey Schmitt	In Progress	FB-39, PR #146; who sets it to confirm
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Salesforce	Record-type filter for the intake opportunity picker (offering every type)	Build change	salesforce_opportunity_record_types seeded [] (no change; SOQL pinned); a list filters the live and snapshot searches, untyped opportunities still offered; sync reads RecordType.Name into record_type_sf, full re-sync only; tested against the fake connector only	Bailey Schmitt, Danielle Leu, Oleg Yarovinski	In Progress	FB-39, PR #146; record types to name
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Attachments	File names with special characters upload and open	Build change	RFC 5987 filename* beside the ASCII fallback; round trips tested for six names; a real PDF downloads under its name; CSV exports and SharePoint unchanged	Bailey Schmitt	In Progress	FB-39, PR #146; SharePoint's _ for # to confirm
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Customer outcome	Salesforce reminder when a re-quote closes the quote	Build change	Start a linked re-quote sets the same reminder as Record outcome; the toast says so	Ben Whann	In Progress	FB-39, PR #146
F-___	QuoteFlow testing sessions (Nov 30 to Dec 3)	Customer outcome	Old quote refreshed after the re-quote is submitted	Build change	The intake removes the old quote's cached page on submit; "Re-quoted as" shows without a reload	Ben Whann	In Progress	FB-39, PR #146
```
