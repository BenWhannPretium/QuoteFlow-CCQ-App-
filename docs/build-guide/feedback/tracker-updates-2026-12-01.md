# Tracker updates of 2026-12-01 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-34 to FB-36 (all merged to `main` on 2026-12-02). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the three close-out files (now deleted).

## FB-34: Outcome and intake fields (PR [#135](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/135), built 2026-12-02)

Build Backlog:

```
F-___	QuoteFlow Sync up (Dec 1)	Customer outcome	Competitor lost to: a reportable column on Lost quotes	Build change	quote.outcome_competitor written with a G5 Lost decision, backfilled from recorded decisions, in analytics_quote and its Fabric twin; labels say "Competitor lost to"; free text, optional	Bailey Schmitt, Ben Whann	In Progress	FB-34, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/135
F-___	QuoteFlow Sync up (Dec 1)	Intake	End user and distributor or filler on the intake	Build change	Two optional free-text request fields beside the customer; one provisional limit (intake_end_user_distributor_max_length, 200); in the review, facts and Engineering facts; copied by a linked re-quote; not scored, not sent to Salesforce	Bailey Schmitt, Ben Whann	In Progress	FB-34, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/135; names or kinds and SF fields to confirm
F-___	QuoteFlow Sync up (Dec 1)	Customer outcome	Details box on every recorded outcome	Verify	Already built: the Note box on every customer outcome and on the closure card; Playwright and integration tests added	Bailey Schmitt	In Progress	FB-34, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/135
F-___	QuoteFlow Sync up (Dec 1)	Intake	No channel conflict confirmed (per item), switched off	Build change	quote_item.no_channel_conflict_confirmed behind intake_channel_conflict_check_enabled (seeded off); on: one unticked optional box per item; not copied by a re-quote or a duplicate	Bailey Schmitt, Ben Whann	In Progress	FB-34, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/135; off until the Market Leaders answer
```

## FB-35: Hand-off roles (PR [#136](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/136), built 2026-12-02)

Build Backlog:

```
F-___	QuoteFlow Sync up (Dec 1)	Roles and access	Hand-off roles: NPI hand-off lead, CSR lead, CSR; post-award role is the NPI project engineer (post-award)	Build change	Three new roles (CCQ.NpiLead, CCQ.CsrLead, CCQ.Csr) and CCQ.PostAward relabelled; all four read a quote from the award on (Commit & Hand Off and Closed – Won), every figure and the offer letters, and edit nothing; scope follows the stage, as RLS does. Entra roles and groups not created (IT, 06 A4d); people inventory from Bailey; assignment is FB-36.	Bailey Schmitt	In Progress	FB-35, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/136
```

## FB-36: Commit & Hand Off: NPI review, CSR assignment, next-step line (PR [#137](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/137), built 2026-12-02)

Build Backlog:

```
F-___	QuoteFlow Sync up (Dec 1)	Commit & Hand Off	NPI hand-off lead assigns the NPI project engineer; the assignment is the hand-off acceptance	Build change	At G5 Awarded the NPI hand-off lead is told (quote.handoff_npi_review) and assigns a PostAward user (PUT /quotes/:qn/handoff/npi-engineer, handoff.review); the first assignment sets completed_at/by, accepted_on and the receiving fields so G6 passes without the old box; engineer and KAM told; KAM's acceptance controls locked while on. Behind handoff_npi_assignment_enabled (seeded off). Admin can assign.	Bailey Schmitt	In Progress	FB-36, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/137
F-___	QuoteFlow Sync up (Dec 1)	Commit & Hand Off	CSR lead assigns the CSR at the award (replaces "Quote sent to CSR")	Build change	At G5 Awarded the CSR leads are told (quote.handoff_csr_review); a CSR lead assigns a Csr user (PUT /quotes/:qn/handoff/csr, handoff.assignCsr); the CSR is told; never blocks G6. Behind handoff_csr_assignment_enabled (seeded off). Plant-to-CSR lookup not built (question).	Bailey Schmitt	In Progress	FB-36, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/137
F-___	QuoteFlow Sync up (Dec 1)	Workflow	Next-step line at each gate, one sentence the server can reuse	Build change	nextStep knows the hand-off (npi_lead / handoff_review); describeNextStep(step, gateLabel) in the domain words every state, used by the web with every existing string unchanged. Not sent to Salesforce (write-back mapping not built).	Bailey Schmitt, Ben Whann	In Progress	FB-36, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/137
```
