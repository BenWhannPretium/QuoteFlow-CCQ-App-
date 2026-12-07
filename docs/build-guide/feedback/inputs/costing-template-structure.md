# ERF costing workbook (pre-makeover layout): structure (FB-14)

**Source:** Gemma Cebolla (Pricing), email "QuoteFlow: three templates still needed for costing and ROI", received 2026-11-11: a populated ERF costing workbook (3.9 MB) for a real quote. Gemma: the costing templates are being remade, and this is the existing template "prior to the makeover". Tracker A-031 (partly received), D-013, F-031.

**What this file is.** Structure only. **No customer, product, ERF number, plant, person, rate or figure from the workbook is recorded here or anywhere in the repo** (CLAUDE.md rules 5 and 8). It is a real quote and is kept outside the repo; it was read once, read-only, from a scratch script (ExcelJS streaming reader), never opened in Excel or saved. This layout is being retired, so nothing here is "the standard costing template": the new one has not arrived.

## Sheets (37)

| Sheet(s) | Visible | What it is (structure) |
|---|---|---|
| One costing sheet per variant (30 of them, named by size and resin mix, half of them a "+10%" copy) | yes | "COST ANALYSIS": description, plant, process, material, mold and capital information, cost build-up per unit, per thousand and per machine hour. Each also carries a plant rate table (fixed and variable overhead, labor rates, yields, box and pallet costs by plant) |
| One preform costing sheet | yes | Same layout for the preform |
| A legacy costing sheet from an earlier ERF | **hidden** | Same layout |
| `Summary` | yes | One column per variant (B to P): the cost and margin summary, plus a capital block (U–X). The candidate one-page source |
| `ERF` | yes | The ERF request form: commercial, plant and market, customer information. Also embeds lookup lists of staff names, emails and phone numbers |
| `ECE SUMMARY` | yes | Engineering cost estimate: project information, cost items per size, cycle, cavitation, OEE, labor, packaging |
| `PTF FORM` | yes | The offer letter, with a plant contact lookup |
| Two empty sheets | yes | No content |

**Defined names:** several, pointing at **other workbooks** (external links `[1]`, `[2]`), plus broken ones (`#REF!`) and a print area. None on the summary cells. **Size:** each costing sheet spans 16,384 columns and thousands of merged ranges, which makes a full (non-streaming) read slow and memory-heavy; the streaming reader skips those sheets.

## `Summary` sheet: candidate cells (first variant = column B; one column per variant)

| Row label (column A) | Cell (first variant) | Formula? | Number format |
|---|---|---|---|
| Grams (A3) | B3 | formula | number |
| Item (A4) | B4 | formula (text) | — |
| Customer (A5) | B5 | typed text | — |
| Resin Cost/lb, Mat, FOH, VOH, Labor, preform markup (A7–A12) | B7–B12 | formula | currency |
| **Total** (A13) — unit cost | **B13** | formula | `$#,##0.00` |
| **Revenue** (A15) | **B15** | formula | `$#,##0` |
| **Target Price** (A16) — price | **B16** | typed input | `$#,##0.00` |
| GM % (A17) | B17 | formula | `0.0%` |
| **CM%** (A18) — contribution margin % | **B18** | formula | `0.0%` |
| MM% (A19) | B19 | formula | `0.0%` |
| **Volume** (A22) — annual volume | **B22** | typed input | `#,##0` |
| GM$ Vol, GM$/M (A24–A25) | B24–B25 | formula | currency |
| **CM$ Vol** (A27) — contribution margin $ | **B27** | formula | `$#,##0` |
| CM$/M (A28) | B28 | formula | currency |
| GM / CM / MM per machine hour (A31–A33) | B31–B33 | formula | currency |

Capital block (columns U–X, one column per size, the first size in V):

| Label (column U) | Cell (first size) | Formula? |
|---|---|---|
| Annual Volume (U11) | V11 | typed input |
| Blow Molders, Molds, Freight, … Misc. Equipment (U14–U21) | V14–V21 | typed input |
| **Project Total** (U22) — capital / tooling | **V22** | formula |
| Customer Funded (U23) | V23 | formula |
| **Net Cost to Pretium** (U24) | **V24** | formula |

## The QuoteFlow map (seeded **inactive**, provisional, every field proposed)

`app_setting.model_summary_templates`, template `erf_costing_pre_makeover`, kind `cost_model`, **`active: false`**. Recognised by `Summary` with A13 "Total", A15 "Revenue", A18 "CM%" and `ECE SUMMARY`!C2 "ECE SUMMARY". Eight fields from the first variant's column: total cost (B13), target price (B16), revenue (B15), CM % (B18), CM $ on volume (B27), annual volume (B22), capital project total (V22), net capital cost (V24). While it is inactive a costing upload shows "No summary is set up for this kind of file yet" (quiet). The map reads one variant only; a multi-variant quote would need one field per variant, or the new template's own summary.

Checked 2026-11-12 through the FB-14 reader on Linux (scratch, read-only, the map forced active for the check only): recognised, `complete`, 8 fields, about 0.2 s and 16 MB.

## To confirm with Gemma

- Is this the layout Pricing keeps using until the makeover, and when does the new template land?
- On the new template: which cells hold unit cost, price and contribution margin ($ and %), and is there one column per variant?

## FB-40 (2026-12-04): the map is switched on, with its variant columns

Per the step file (N1204-01), the `Summary` sheet prices one variant per column: 3 sizes × 5 resin mixes in the workbook Pricing showed on 2026-12-04, columns B to P, each labelled in row 4. The workbook itself is not in the repo and nothing from it was copied: the synthetic stand-in is `buildErfCostingWorkbook` in `packages/integrations/test/synthetic-workbooks.ts` (made-up labels, a made-up row-5 name, cached formula values).

- **Switched on.** `erf_costing_pre_makeover` is seeded `active: true`, still `provisional: true`. Migration 0067 switches it on in an existing environment only where the setting is unapproved and unedited (`approved_at IS NULL AND version = 1`); an Admin-added map is kept.
- **Variant columns** (`variants` on the map): from B, at most to P, stopping at the first column whose row-4 label is empty. For each column: the label (row 4), `offer_piece_price` (row 16, unit `usd_per_1000`, proposed), total cost (row 13), CM % (row 18) and annual volume (row 22). They are stored as `model_summary_field` rows with `variant_col` and `variant_label`.
- **Never read**: rows 1 to 3 and row 5 of `Summary` (row 5 holds the customer's name). The reader's cell list cannot name them (`cellsToKeep` and a unit test check this).
- **Formulas**: Revenue (row 15), CM % (row 18) and CM $ (row 27) are formulas; QuoteFlow reads the value Excel cached when the file was saved, as for every map.
- **The offer letter** takes each item's price from the column Pricing chose for it (`quote_item_costing_variant`); a one-item quote takes the first column.

### Still to confirm with Gemma

- Is row 16 the price **per 1,000 pieces** (seeded `usd_per_1000`, provisional), or per piece? The only basis for per 1,000 is the FB-40 step file's note, marked "Unconfirmed"; `target_price` (`Summary!B16`) takes the same unit.
- Is row 4 always the variant label, and does every variant always sit in its own column from B, with no gap?

## 2026-12-07: the offer letter Molds from Customer Funded

The map reads `offer_mold_charge` from the capital block's **Customer Funded** row (U23 label), one column per size: `V23` for item 1, `W23` for item 2, `X23` for item 3 (unit `usd`, proposed). The old PTF offer form built its mold cost from this figure; under D5 the letter applies no markup unless one is noted. A blank or zero cell is no charge, and the letter falls back to Engineering's customer tooling price (`offer_mold_charge_source`). Migration 0070 adds the cells where the setting is unapproved and unedited. A workbook already read is read again from the Quoting card; after Pricing approval that read is accepted only if every figure the earlier read held is unchanged (`readOnlyAdds`).

### Still to confirm with Gemma

- Is Customer Funded the figure the letter should print as Molds (it includes freight and start-up when those are customer funded)?
- Does item n always match the n-th size column (V, W, X)? A quote with more than three items gets no workbook Molds for item 4 and up.
