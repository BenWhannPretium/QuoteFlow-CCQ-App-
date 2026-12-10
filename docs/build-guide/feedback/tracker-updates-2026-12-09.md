# Tracker updates of 2026-12-09 (proposed; not yet applied to the workbook)

These rows come from the close-outs of FB-48 to FB-51 (the Dec 9 sessions; all four in PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179), not yet merged when this file was written). `QuoteFlow Feedback Tracker.xlsx` is **not** edited here and is not committed (`*.xlsx` is git-ignored). Each row is tab-separated, in the Build Backlog column order of `tracker-updates-2026-11-12.md`; the `F-___` IDs are for Ben to assign when the rows are added. The change-log rows are in `feedback-change-log.md` and `QuoteFlow Change Log.csv`.

Sources read: section 5 of the four close-out files (now deleted).

## FB-48: Intake colour and the like item (Dec 9 sessions, N1209-01 to N1209-04) (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179), built 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9	Intake	Colour is added to the resin	Build change	Item box color_added above the colour; the colour asked and required only while ticked, cleared when unticked; shown to Engineering and on the Overview; older quotes not ticked (nothing inferred), their colour kept	Michael Ciccarelli, Cait Catanzaro, Bailey Schmitt	In Progress	FB-48, PR #179
F-___	QuoteFlow sessions, Dec 9	Intake	Colour list: In-house colour and Custom colour	Build change (config)	color_type list IN_HOUSE (needs the like item) and CUSTOM (describe it); Natural, Stock white, Stock black inactive, old quotes keep their labels; provisional	Bailey Schmitt, Cait Catanzaro	In Progress	FB-48, PR #179; Natural to confirm (Bailey)
F-___	QuoteFlow sessions, Dec 9	Intake	Like item at intake	Build change	Item field like_item_ref (≤ 60), optional, required at submit for an in-house colour; read-only "Like item (from the KAM)" on Engineering and Quoting; audited; copied by a re-quote	Lawrence Monroe, Cait Catanzaro, Michael Ciccarelli, Bailey Schmitt	In Progress	FB-48, PR #179; submit vs qualify to confirm (Bailey); engineering override with FB-46
F-___	QuoteFlow sessions, Dec 9	Intake	Custom colour links to the colour match form	Build change	Setting color_match_form_url (https only, empty); with a custom colour the wizard shows the link when set and "Pricing uses it to cost the custom colour."	Cait Catanzaro, Bailey Schmitt	In Progress	FB-48, PR #179; link from Cait
```

## FB-49: A distributor customer needs an end user (Dec 9 sessions, N1209-05) (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179), built 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9	Intake	A distributor customer needs the end user	Build change	quote.customer_is_distributor (KAM box; forced true for an account on intake_distributor_account_ids, seeded empty); end_user_name required at submit while true; "Distributor: Yes" on the Overview; copied by a re-quote; migration 0076	Lawrence Monroe, Bailey Schmitt	In Progress	FB-49, PR #179; distributor list from Lawrence and Bailey; SF account type to ask
```

## FB-50: Pricing's engineering summary: every item side by side, the preform always shown, OEE and utilization named apart (Dec 9 sessions, N1209-07 to N1209-09) (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179), built 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9	Pricing	Engineering summary, every item side by side	Build change	Read-only card on the Quoting tab, one column per item (plant, machine, cavitation, cycle time, OEE, utilization after, resin, PCR, colour, colour added, like item, preform); stacked on narrow screens; hidden from Finance; old card retitled "Engineering decision"	Bailey Schmitt, Michael Ciccarelli, Ben Whann	In Progress	FB-50, PR #179
F-___	QuoteFlow sessions, Dec 9	Pricing	Preform always shown	Build change	Preform row: Not used / Used (preform plant, blow plant, preform number) / Not entered yet	Michael Ciccarelli, Ben Whann	In Progress	FB-50, PR #179
F-___	QuoteFlow sessions, Dec 9	Pricing	OEE and utilization after named apart	Build change	"Assumed effectiveness (OEE) %" and "Utilization after (%)" in the card and on the Capacity card, with a hint; no formula change	Michael Ciccarelli, Ben Whann	In Progress	FB-50, PR #179; confirm with Michael
```

## FB-51: A structured resin blend: a percent and a resin for each part (Dec 9 wrap-up, N1209-06) (PR [#179](https://github.com/BenWhannPretium/QuoteFlow-CCQ-App-/pull/179), built 2026-12-10)

Build Backlog:

```
F-___	QuoteFlow sessions, Dec 9	KAM	Resin blend as rows	Build change	"Blend of resins" with whole-percent and resin rows totalling 100 (two to four, each resin once, not Other or MDPE); PCR separate; shown as "50% HDPE, 50% LDPE" everywhere	Bailey Schmitt, Ben Whann	In Progress	FB-51, PR #179
F-___	QuoteFlow sessions, Dec 9	KAM	Blend entry on the approved Resin list	Build change (config)	Decided by Ben Whann, 2026-12-10 ("Yes, provisional"): the entry stays as Provisional in test and production until Danielle Leu approves it; an Admin can deactivate it	Danielle Leu, Bailey Schmitt	In Progress	FB-51, PR #179; waits on Danielle Leu's approval, then an Admin marks it approved
```
