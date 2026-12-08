# Demo files (made up)

Everything in this folder is **invented for the QuoteFlow assistant demo**. There is no real customer, person, part number, price or drawing here (CLAUDE.md rule 8).

| File                        | What it is                                                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rfq-email.txt`             | A made-up customer RFQ email, about 230 words. It comes from the synthetic seed's account "Beahan and Sons (synthetic)" (`example.com` addresses) and refers to the seed's opportunity "Blanda Packaging Supply / Rare Pillbox / 16oz PCR-HDPE Square 28-410" |
| `sample-bottle-drawing.pdf` | A one-page drawing of the same bottle, marked "SAMPLE: not a real part". Written by `../make-drawing.ts` (no dependencies), so it can be regenerated: `pnpm --filter @ccq/mcp demo:drawing`                                                                   |

The email is built to show the assistant asking instead of guessing:

- **It does not say** the cycle time (Engineering's judgment, not the customer's).
- **It names two shades** for the colour ("natural and a stock white"), with no decision. The assistant should leave the colour empty and ask.
- **It does not say** the sub-market or the request class either, which the intake needs; the check lists them as still missing.

The made-up names come from the synthetic seed (`pnpm db:seed --synthetic`), which is the same on every machine. A test (`../src/demo.test.ts`) fails if the seed's opportunity or the numbers in the email and the drawing stop matching.

Point `QUOTEFLOW_MCP_FILES_DIR` at **this folder** so the assistant can attach the drawing (`attach_to_draft` reads files only from there).
