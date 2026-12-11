# Tracker updates of 2026-12-10 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-52 to FB-63 (the Dec 10 feedback; bundle D in PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184) and bundle F in PR [#185](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185), both merged; bundle E in PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183), not yet merged when this file was written; FB-54, FB-57 and FB-60 were cut). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the twelve close-out files (now deleted).

## FB-52: Final Review and Legal review (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review	"Proposed agreement" instead of "agreement in place"	Build change	Label and help only; terms_agreement_in_place unchanged	Matthew Graden, Bailey Schmitt	In Progress	FB-52, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review / Hand-off	Legal review at Commit & Hand Off	Build change	legal_review_stage (provisional, COMMIT_HANDOFF); recorded on the hand-off card; G6 Advance needs it when an FB-41 trigger applies	Matthew Graden, Bailey Schmitt, Ben Whann	In Progress	FB-52, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review	Finance review wait: say who signs and where	Verify	Reproduced as designed (amortized rule, Leadership sign-off); the line now names the role and links to Sign off	Matthew Graden, Linda Vinegar, Bailey Schmitt, Ben Whann	In Progress	FB-52, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review	Steps to a decision, and what happens after one	Build change	Checklist on Final Review; the screen stays on the quote after a decision; locked sections say why	Matthew Graden, Bailey Schmitt	In Progress	FB-52, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
```

## FB-53: Tooling markup and the Quoting layout (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Pricing	Tooling markup: 15 % default, Pricing sets the final one	Build change	tooling_markup_default_pct 15 (provisional); pricing_record.tooling_markup_pct; precedence Pricing, Engineering, default; source shown with each customer tooling price	Jennifer Wulf, Matthew Graden, Bailey Schmitt	In Progress	FB-53, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Pricing	Quoting steps stacked	Build change	One step per row at every width	Bailey Schmitt	In Progress	FB-53, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
```

## FB-54: Floor and target price (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184), cut 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review	Floor and target price at Final Review	Build change	Not built in bundle D (cut); Part A waits on Pricing naming the floor and target cells; Part B waits on Ben (rule 5)	Matthew Graden, Michael Petrous, Bailey Schmitt	Open	FB-54 (cut from PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184)
```

## FB-55: The offer letter (PR [#184](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Offer letter	Customer contact fills Attention	Build change	quote.customer_contact_name (intake, Commercial terms, re-quote); prefills Attention, else the last letter's; blank Attention prints no line	Tania Nazario, Jennifer Wulf, Matthew Graden, Bailey Schmitt, Ben Whann	In Progress	FB-55, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Offer letter	Customer part number harder to miss	Verify	Part # box existed; labelled "printed on the letter" and prefilled from the last letter	Matthew Graden	In Progress	FB-55, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Offer letter	Tooling payment wording follows the terms	Build change	Template toolingPaymentWording (provisional); unmapped option warns; unset prints the old split	Matthew Graden, Danielle Leu	In Progress	FB-55, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Offer letter	Up-front capital boxed near the top	Build change	Template upfrontNotice (provisional): share of the Molds total for customer-funded models	Matthew Graden, Bailey Schmitt	In Progress	FB-55, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
F-___	QuoteFlow sessions, Dec 9 and 10	Offer letter	Terms and conditions link	Build change	offer_terms_url (provisional, empty until Legal's link)	Danielle Leu, Bailey Schmitt, Ben Whann	In Progress	FB-55, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/184
```

## FB-56: KAM notices, email and the offer-sent prompt (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Notifications	KAM progress notices say what is next	Build change	quote.progress to the KAM ends with the quote header's next-step sentence (in-app and email); verified at G1, G2, G3 and G4	Matthew Graden, Jennifer Wulf, Bailey Schmitt	In Progress	FB-56, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183
F-___	QuoteFlow sessions, Dec 9 and 10	Notifications	Which notices email, in one place	Build change	Admin → Notifications (read-only: mail status, every type, recipients, built-in and effective mode); email_default_modes (seeded {}, provisional) overrides a type's email; "Email is on for N of M" with Turn all on/off on /me/preferences	Matthew Graden, Jennifer Wulf, Bailey Schmitt	In Progress	FB-56, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183; the list waits on Bailey, the mailbox on IT
F-___	QuoteFlow sessions, Dec 9 and 10	Proposal	"Have you sent the offer?" prompt and record, switched off	Build change	quote.offer_sent_* record (Sent on <date> / Not yet / same-day undo, audited, terms.edit); Offers to send on My quotes; Sent on the letter card; quote.offer_not_sent in-app reminder (2 business days, at most 2, placeholders); offer_sent_prompt_enabled seeded off	Bailey Schmitt, Jennifer Wulf	In Progress	FB-56, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183
```

## FB-57: Time budgets from the needed-by date (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183), cut 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Notifications	Time budgets from the "quote needed by" date, and "I need more time"	Build change	Cut from bundle E (FB-57): per-stage budgets from the needed-by date and average stay, quote.time_budget_over to the person whose move it is, "I need more time" with a reason; all off by default when built	Bailey Schmitt, Ben Whann	Not Started	FB-57 cut from bundle E (PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183); to be scheduled on its own
```

## FB-58: Flagged answers (PR [#185](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Intake	Answers that raise a flag for everyone (delivered pricing first)	Build change	flagged_answers list (field allowlist, answers, label, help, warning or notice, places) behind flagged_answers_enabled (seeded off); one banner on the quote header, Engineering, Quoting, Final Review and the offer letter card; never blocks; no flag on a commercial field for Finance; intake_price_basis_default seeded null	Lawrence Monroe, Bailey Schmitt	In Progress	FB-58, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185
```

## FB-59: Pack-out flexibility and plain questions (PR [#185](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Intake	Customer accepts several pack-outs; Engineering chooses	Build change	packaging_type FLEXIBLE (provisional) with a required note; Engineering fact and note; submit to lead and G2 forward refused until a pack method is chosen; offer letter "To be confirmed with Engineering"; pack_method and pallet_type Other need words in Special packaging	Matthew Graden, Bailey Schmitt	In Progress	FB-59, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185
F-___	QuoteFlow sessions, Dec 9 and 10	Intake	Plain wording: customer-specified resin means the material, not its colour	Build change	Label and help only; no new field	Bailey Schmitt	In Progress	FB-59, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185
```

## FB-60: A like-item finder (PR [#185](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185), cut 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Intake	Like-item finder (pricing-history export, then a Salesforce product search)	Build change	Cut from bundle F (PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185); not built; needs its own step; tolerances and the Salesforce product object wait on Bailey, the engineering lead, Pricing and IT	Lawrence Monroe, Ben Whann, Bailey Schmitt, Cait Catanzaro	Open	FB-60 cut
```

## FB-61: Capacity by line (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review	The production line at Final Review	Build change	Each capacity row at Final Review reads "Runs on <site> · <line> · <machine type> · utilization a% to b%", or "No line entered"	Matthew Graden, Bailey Schmitt	In Progress	FB-61, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183
F-___	QuoteFlow sessions, Dec 9 and 10	Engineering	Capacity by line (read-only)	Build change	GET /capacity/load and .csv (engQueue.read): capacity rows on open quotes grouped by site and normalised line, quote count and total allocated volume, filters (site, line, my sign-offs), paged, CSV audited; on the Engineering queue page. Delegation verified via the lead's Assign dialog; bulk reassign of schedulers not built	Tania Nazario, Bailey Schmitt, Lawrence Monroe	In Progress	FB-61, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183
```

## FB-62: A quick re-quote of an expired quote (PR [#183](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Customer outcome	Quick re-quote of an expired quote when nothing has changed	Build change	POST /requote mode unchanged (requote_unchanged_enabled, seeded on, provisional): engineering review, cost lines and capacity inputs copied by allow-list (copied_from_quote_id), never the utilization after, sign-off, pricing, terms or decisions; qualified at G1 (requote_unchanged_skip_g1, seeded off, lets it go straight to Engineering); confirm only by the lead or the assigned engineer; banner and "Confirm nothing changed" (POST /requote-confirm, engReview.edit) then the usual G2 with a new capacity sign-off; expiry shown on header, timeline, Quoting and Final Review; "Expired" send-back reason	Amanda Cronkhite, Ben Whann, Bailey Schmitt	In Progress	FB-62, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/183
```

## FB-63: Field definitions and a glossary (PR [#185](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185), built 2026-12-11)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Help	Show field definitions (per user) and a glossary	Build change	user_preference ui.show_field_definitions (default on) via GET/PUT /me/preferences and GET /me; off collapses help to an accessible "i"; glossary_terms (provisional) at /help/glossary with anchors and a filter; glossary links on the asked-about fields and tiles; quick starts updated	Amanda Cronkhite, Linda Vinegar, Bailey Schmitt, Matthew Graden	In Progress	FB-63, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/185
```
