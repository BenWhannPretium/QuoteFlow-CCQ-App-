# UAT run 3: FB-37 to FB-44 tests, Dec 6, 2026 (test site)

Ben, with Claude acting as Ben in the browser pane and Ben switching his Entra roles (`SG-CCQ-*`
groups) per block. Runs the 29 tests in `docs/uat/fb37-44-uat-tests.tsv` (19 Must pass, 10 Nice to
confirm); the 8 parked tests are skipped. Results for the tracker are in
`docs/uat/fb37-44-uat-results.tsv`.

**Status:** waiting for Ben's go. Test site health at 2026-12-06 23:07Z: `8e76e9bc`, `"db":"up"`;
`origin/main` is `3ba25372` (docs-only PR #157); CI and Deploy (test) for it still running.

## Run order

Must pass first, then Nice to confirm, grouped by role set. In some blocks Ben holds several groups at
once; a "cannot" check is done under a role set only when no group in it grants the thing.

| Block | Groups | Tests |
|---|---|---|
| M1 | Engineer + Pricing | EN-20; PR-12 1–9 (then v3 + submit to lead, for PL-13); PR-13; FIN-04 step 8; KAM-59 step 8 |
| M2 | KAM | PR-12 step 10; FR-14 step 10; KAM-52; KAM-58; KAM-53; KAM-57 → FR-12; KAM-55; KAM-54 1–6; KAM-59 1–6 |
| M3 | Finance | FIN-04 1–7 |
| M4 | PricingLead + EngLead + ProductionScheduler | PL-13 1–4; EL-19 1–5; PS-06 |
| M5 | Approver + Pricing | PL-13 step 5; FR-14 1–9 → FR-16 A; FR-16 B; KAM-54 step 7; release the PL-13 quote |
| M6 | Admin | EL-19 step 7; AD-05 1–9 (10 only on Ben's word) |
| M7 | KAM + PricingLead + SalesLeader + EngLead + ProductionScheduler | EL-19 6, 8, 9; KAM-56 (B = PL-13 quote; PL-13 6–9 = KAM-56 step 9); KAM-59 step 7 |
| N1 | Admin + EngLead | `field_flags_enabled` on; `finance_reads_costing_workbook` off; EL-18 3–5 |
| N2 | Approver + Pricing + Engineer | FR-13; FR-15; PR-14; EN-21 → EN-22; EL-18 step 9; payback request for FIN-05 step 5 |
| N3 | Admin + KAM + EngLead | EL-18 6–8, 10 (flags off); KAM-60 |
| N4 | Finance | FIN-05 3–5; FIN-06 |
| N5 | Admin + Finance | `finance_reads_costing_workbook` back on; FIN-05 step 6 |

ALL-09 is checked along the way from each role's bell and queue.

## Results

| Test | Result | Quote | Notes |
|---|---|---|---|

## Defects found

None yet.

## What this run changed on the test site

- Nothing yet.

## Not covered

- To be filled in.

## Test corrections

- To be filled in.
