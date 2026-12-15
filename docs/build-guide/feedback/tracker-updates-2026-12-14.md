# Tracker updates of 2026-12-14 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-54 Part A, FB-60 and FB-57, the three Dec 10 steps cut from bundles D, E and F on 2026-12-11 and built on their own on 2026-12-14: FB-54 Part A in PR [#186](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/186) and FB-60 in PR [#187](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/187), both merged; FB-57 in PR [#188](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/188), not yet merged when this file was written. FB-54 Part B was not built (it waits on Ben, rule 5). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The rows of 2026-12-10 for these three steps ("cut") are in `tracker-updates-2026-12-10.md`. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the three close-out files (now deleted).

## FB-54: Floor and target price, Part A (PR [#186](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/186), built 2026-12-14; Part B cut)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Final Review	Floor and target price beside the offer letter's price (Part A), switched off	Build change	Per item: Pricing's floor and recommended target read from the costing workbook (costing map keys floor_price, recommended_target_price; unmapped until Pricing names the cells) beside the price the offer letter will use; PRICE_BELOW_FLOOR warns at Final Review, never blocks; Finance sees none; final_review_price_check_enabled seeded off. Part B (a release price entered in QuoteFlow) not built: waits on Ben (rule 5)	Matthew Graden, Michael Petrous, Bailey Schmitt	In Progress	FB-54, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/186
```

## FB-60: A like-item finder (PR [#187](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/187), built 2026-12-14)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Intake / Engineering	Like-item finder: search and suggestions under the like item	Build change	Search by name, item number, description or mold number (every word, starts-with first, up to 10, differences labelled); suggestions need the same resin and neck, sizes within like_item_tolerances (placeholders); Use this item copies it in, audited with its source; disclaimer always shown; Finance excluded; like_item_finder_enabled on (provisional)	Lawrence Monroe, Ben Whann, Bailey Schmitt, Cait Catanzaro	In Progress	FB-60, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/187
F-___	QuoteFlow sessions, Dec 9 and 10	Integrations	Salesforce product search for the like-item finder (fake only)	Build change	SalesforceReader.searchProducts with synthetic products in the fake; the live reader refuses ("not enabled") and never queries; like_item_salesforce_search_enabled off until IT and the Salesforce owner approve the Product2 read and mapping (proposal in the PR)	Ben Whann, Bailey Schmitt	In Progress	FB-60, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/187
```

## FB-57: Time budgets from the needed-by date (PR [#188](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/188), built 2026-12-14)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9 and 10	Notifications	Time budgets from the needed-by date and "I need more time"	Build change	Per-stage budgets from quote_needed_by shared by each stage's usual length (history once 20 closed stays, else a placeholder baseline); read-only line on the quote header; quote.time_budget_over in-app to whoever has the move, with the knock-on, repeat 2 business days, at most 2 per stay; "I need more time" (reason list time_extension_reason, note ≤ 300, optional date) stored in quote_time_note, tells the KAM, pauses the notice, never moves the date or the stage; all behind time_budget_enabled (seeded off), provisional	Bailey Schmitt, Ben Whann	In Progress	FB-57, PR https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/188
```
