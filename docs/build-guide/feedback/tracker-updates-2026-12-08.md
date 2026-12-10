# Tracker updates of 2026-12-08 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-45 to FB-47 (the Dec 8 walkthroughs; FB-45 and FB-46 in PR [#178](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178), FB-47 in PR [#180](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/180), both merged to `main` on 2026-12-10). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the three close-out files (now deleted).

## FB-45: The budgetary capital estimate comes from the cost lines (N1208-01, N1208-21) (PR [#178](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178), merged 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow walkthroughs, Dec 8	Engineering	The budgetary capital estimate is calculated from the cost lines	Build change	Typed field removed; saving the cost estimate writes eng_review.prelim_capital_usd (audited, rescored); budgetary_capital_basis seeded project_total (provisional, decision 18); "No capital or tooling needed" saves $0; G2 needs the saved cost estimate; migration 0074 backfills items with lines	Ben Whann, Jim Zweifel	In Progress	FB-45, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178; basis to confirm with Bailey Schmitt and Gemma Cebolla
F-___	QuoteFlow walkthroughs, Dec 8	Engineering	Freight, head tooling and mold cost go only in the cost lines	Build change	Answered by FB-45: no typed capital figure remains	Jim Zweifel	In Progress	FB-45, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178
```

## FB-46: Engineering and intake fields from the Dec 8 walkthroughs (N1208-02 to N1208-06) (PR [#178](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178), merged 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow walkthroughs, Dec 8	Engineering	Color letdown ratio (%) on the engineering solution	Build change	eng_review.color_letdown_pct numeric(5,2), 0 to 100, optional, audited; read-only on Quoting, Final Review and the re-quote panel; no gate rule	Paul (engineering), Bailey Schmitt, Faron Ipox, Jim Zweifel	In Progress	FB-46, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178; whether it is ever required, with Bailey Schmitt
F-___	QuoteFlow walkthroughs, Dec 8	Engineering	The redundant mold cost field	Verify	Covered by FB-45 (the typed estimate is gone); Molds and Unit mold are different lines; nothing removed	Jim Zweifel, Ben Whann	In Progress	FB-46, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178; Jim to confirm nothing else is redundant
F-___	QuoteFlow walkthroughs, Dec 8	Intake	MDPE (HDPE / LDPE blend) on the Resin list	Build change	value_list resin MDPE, provisional, guarded migration 0074; the polyolefin engineer suggestion covers it; stock colors not offered for it (question)	Jordan Albin, Bailey Schmitt, Jim Zweifel, John Kraus	In Progress	FB-46, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178; name and other blends with Bailey Schmitt
F-___	QuoteFlow walkthroughs, Dec 8	Intake	Depth help for round items	Build change	intake_field_help.depth_mm "For a round item, enter the diameter." (guarded)	Jordan Albin, Jim Zweifel	In Progress	FB-46, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178
F-___	QuoteFlow walkthroughs, Dec 8	Engineering	Like item reviewed (optional note)	Build change	eng_review.like_item_note, limit eng_like_item_max_length (300, provisional); read-only on Quoting, Final Review and the re-quote panel; no gate rule, no checkbox, not on intake	Faron Ipox, Danielle Leu, Jim Zweifel, Lawrence Monroe, Bailey Schmitt	In Progress	FB-46, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/178; owner and Salesforce lookup after the sales-operations session
```

## FB-47: Reminders for stalled items (PR [#180](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/180), merged 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow walkthroughs, Dec 8	Notifications	Reminders for stalled items, switched off	Build change	A daily job reminds whoever a quote waits on (assignee, lead, gate decider, KAM on a rework, Finance on a payback request) once it has sat in a stage past that stage's business-day limit, then every 3 business days, at most 3 times; in-app only, audited, never changes the quote. Five provisional settings, stalled_reminders_enabled seeded off; days per stage are placeholders (N1209-16)	Lawrence Monroe, Jim Zweifel, Kali Martin, Jordan Albin, Jennifer Wulf, Matthew Palumbo; Bailey Schmitt	In Progress	FB-47, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/180; off until Bailey sets the cadence
```
