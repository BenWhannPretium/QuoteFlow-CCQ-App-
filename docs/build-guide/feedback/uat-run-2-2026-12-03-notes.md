# UAT run 2: paired tests, Dec 3, 2026 (test site)

Ben and Bailey Schmitt, with Claude acting as Ben in the browser and switching Entra roles (`SG-CCQ-*`
groups) per test. Picks up the "Left to test → Run together" list after EL-15, must-pass first.

## Results

| Test | Result | Quote | Notes |
|---|---|---|---|
| EN-17 | Pass | CCQ-2026-00017 | "From the expired quote CCQ-2026-00015 · Read only" box on the Engineering tab: shows plant, process & machine, cavitation, cycle time, capital, price approval, capital readiness; "nothing here is copied"; values not editable; box opens and closes. Deviation: Ben also held Eng Lead, so the menu shows "Engineering queue" instead of "My assignments"; the quote was opened from the queue. |
| KAM-46 | Pass | 00015 → 00017 | 00015 released by Bailey with Proposal issued Oct 30 (expired Nov 29). Re-quote: reason "Proposal validity lapsed"; draft pre-filled with the yellow "Re-quote of…" box; volume changed, Quote needed by set; submitted as 00017 linked both ways; 00015 closed "No response / Expired"; 00017 qualified by Bailey and reached Engineering. Observation: following the link from 00017 to 00015 first showed "Continue the re-quote draft" until a reload, then "Re-quoted as CCQ-2026-00017" (stale page, low). The toast after "Start the re-quote" was not seen (page had already navigated). |
| FR-01 | Pass | 00012 | Bailey: decision dialog opens with nothing picked; one set of choices for the whole 3-item quote. |
| FR-02 | Pass | 00011 | Ben/Bailey call. After release (Dec 3, 9:50 AM) the Commercial terms tab reads "Locked after the Final Review decision · decided by Bailey Schmitt" for the KAM too (step 21). |
| FR-03 | Pass | — | Ben/Bailey call. |
| FR-04 | Pass | 00012 | Setup: Ben unticked "Terms checked" so the warning shows (4 warnings, none blocking). Released by Bailey. |
| FR-05 | Pass | 00012 | Ben's bell: "CCQ-2026-00012 is approved: issue the proposal… valid until 2027-01-02". |
| FR-10 | Pass (lump-sum half) | 00012 | Customer funded (lump sum), no finance review. |
| FR-06 | Pass | 00011 | Bailey sent back to Quoting (reason and note required). Ben's bell: "CCQ-2026-00011 was returned to Quoting · Reason: Wrong specification. Note: Test." |
| PL-08 | Pass | 00011 | Before send-back: "Locked after the Quoting decision · … · reopens if the quote is sent back", no Save buttons. After send-back and reload: lock gone, Save price approval / Save capital readiness back. Deviation: 00011 was not in the Pricing queue (it was in Final Review); opened from search. Side effect: the send-back cleared the price approval record (basis, range) and unticked Costing completed; Ben re-entered them and approved the price (version 2). |
| FR-09 | Pass (Ben/Bailey call), partly covered | 00011, 00015 | Net 30 released with no approval (00015). Net 60 routed to Leadership with the supporting document. **Not exercised:** the Net 60 + amortized "both approvals needed" branch, because 00011 is Pretium funded (see LD-02). Net 90 and "Other" had no quotes. |
| LD-01 | Pass (steps 9–14) | 00011 | Bailey (Leadership) approved the Net 60 exception with a rationale. Ben's bell: "payment terms approved (Net 60)… Rationale: Test". Steps 4–8 (quote without a document) not covered. |
| LD-02 | **Pass** (re-run by Ben and Bailey on a "Customer funded (amortized)" quote) | — | First attempt on 00011: no "Finance review (Leadership)" appeared and the release went through. Cause: the finance review is triggered only by tooling funding model **"Customer funded (amortized)"** (`AMORTIZED`, `packages/domain/src/final-review/additional-approvals.ts`); 00011 is "Pretium funded" with the capital term "Amortized: Yes, 36 months", which does not trigger it. LD-02's setup asks for "Customer funded (amortized)". Re-run needs a quote with that funding model. **Question for Bailey / Sarah (FB-31):** should a Pretium-funded quote with "Amortized: Yes" also need the finance review? Today it does not. |
| KAM-41 | Pass | — | Ben/Bailey call (observed before). |
| KAM-44 | Pass | 00016, 00011 | In negotiation on 00016: refused without a note ("Add a note."), then recorded; stays in Customer Decision with an "In negotiation" chip. Lost on 00011: "Choose a reason." with no reason; "Add a note." with "Other (note required)"; with Price + competitor it closed as Closed Lost, card shows Reason: Price, Competitor lost to, Closure owner: Ben Whann. |
| KAM-42 | Pass (steps 6–7 by Ben in his own browser) | 00016 | Opened from Pipeline; yellow reminder "Update the Salesforce opportunity to match: Negotiating." with "Open in Salesforce ↗" pointing at the opportunity. The browser pane blocks pages from opening new tabs and Salesforce needs Ben's sign-in, so the Salesforce check was left to Ben. QuoteFlow still shows Salesforce stage "Qualifying" (nothing written). Dismiss removes the reminder and it stays gone after a reload. **Observation:** a quote closed through "Start a linked re-quote" (00015, "No response / Expired") gets no Salesforce reminder; the reminder is set only by the Record outcome dialog (`GateDecisionDialog.tsx`). The "Mismatch" chip does show. |

## What this run changed on the test site

- CCQ-2026-00015: price approved, released by Bailey with a backdated issue date (Oct 30), closed "No response / Expired", re-quoted as CCQ-2026-00017.
- CCQ-2026-00017: new re-quote, qualified by Bailey, engineer Ben Whann, in Engineering & Capacity.
- CCQ-2026-00012: "Terms checked" unticked, released by Bailey (Customer Decision, valid until Jan 2, 2027).
- CCQ-2026-00011: sent back to Quoting, re-priced as version 2, Net 60 exception approved by Bailey, released, then recorded Lost (Price, competitor "UAT Competitor Co") → Closed Lost.
- CCQ-2026-00016: outcome "In negotiation (counter within range)" recorded; still in Customer Decision.
- Entra: Ben's and Bailey's `SG-CCQ-*` memberships narrowed per test; originals recorded, to be restored at the end.
