# UAT run 3: FB-37 to FB-44 tests, Dec 6, 2026 (test site)

Claude acting as Ben in the browser pane, on Ben's word "Do everything that you can autonomously".
Runs the 29 tests in `docs/uat/fb37-44-uat-tests.tsv` (19 Must pass, 10 Nice to confirm); the 8 parked
tests are skipped. Results for the tracker are in `docs/uat/fb37-44-uat-results.tsv`.

**Status:** first pass done; the rest needs Ben and Bailey (see "Left for a human pair"). This pass made
**no group changes, no Admin setting changes on the test site, no downloads, no in-app "Report an issue",
no GitHub issues and no uploads** (the browser pane has no file-upload tool). It drove the UI only, never
the database or the API. Where a step needed a role, a second person or a setting change that only local
dev can give, it ran in local dev (`AUTH_MODE=dev`, `SF_MODE=fake`, `FILESTORE_MODE=local`, synthetic
seed) and is marked **(dev)**. Dev quote numbers are local synthetic quotes, not test-site quotes.

Test site health at 2026-12-06 23:29Z: `3ba25372` (= `origin/main`), `"db":"up"`. Ben was signed in
silently by SSO in the browser pane (no password typed).

**Ben's roles at the start (from the app's role list; restore to these at the end):** Approver,
Engineering lead, Pricing lead, Pricer, Finance, Production scheduler, Sales leader, Key account manager,
Leadership, Admin, i.e. `SG-CCQ-Approver`, `-EngLead`, `-PricingLead`, `-Pricing`, `-Finance`,
`-ProductionScheduler`, `-SalesLeader`, `-KAM`, `-Leadership`, `-Admin`. Not `SG-CCQ-Engineer`.
**No group was changed in this run, so there is nothing to restore.**

**What holding all ten roles means for the results.** Permissions only add up, so a check that something
*shows* holds for each role Ben has, but a check that something is *hidden* or *refused* is only valid
where none of his roles grants it. Those "cannot" checks are left for a narrower account or ran in dev.
**Separation of duties also limits the approver tests:** Ben cannot decide Final Review or confirm capital
terms on a quote where he is the KAM or approved/submitted the price ("You cannot decide Final Review on a
quote where you are the KAM" / "…whose price you approved or submitted"). That covers every quote on the
test site today, so approver decisions need Bailey (or a quote Ben has no part in).

## Results

Must pass first, then Nice to confirm. "Ben (all roles)" means Claude on the test site as Ben with his
ten roles.

### Must pass (19)

| Test | Result | Quote | Notes |
|---|---|---|---|
| FR-12 | Pass | CCQ-2026-00007 | Ben (all roles). Step 4: "No review recorded: add the date Legal reviewed it and who reviewed it", with "Add it on the Commercial terms tab". Step 5: the link lands at the Legal review with the focus on the date. Step 6: a name with no date gives "Add the date Legal reviewed it" and nothing saves. Step 7: 2026-12-07 is refused, "The Legal review date cannot be in the future" (the date picker also stops at today). Step 8: today saves. Steps 9–10: without a reload Final Review shows "Reviewed 2026-12-06 by UAT Legal Reviewer (synthetic)" and the warning is gone. |
| FR-14 | Blocked (approver) | 00007, 00018 | Needs an approver who is not the KAM or pricer, on a quote with capital terms to confirm. Read-only part (Ben, all roles): the funding model shows once, under "MOQ & tooling funding", marked with an asterisk; "Capital terms" has no funding model. Ben sees an editable MOQ with "Save MOQ and funding" because he is an Engineering lead, so the read-only check for the approver is not valid as Ben. |
| KAM-52 | Not Run | — | Needs a new intake on a Salesforce opportunity Ben picks ("ask me which one to use"). |
| KAM-53 | Blocked (staging) | — | Needs a quote of Ben's sent back from G3 to him as KAM. |
| EL-19 | Pass (steps 3, 5, 6, 8, 9 in dev) | 00014; dev 00117 | **Test site** (Ben: lead + unassigned scheduler + Admin, scheduler Bailey assigned): no "Approve capacity" or "Block capacity" (steps 6–7 together); the Engineering tab has no "Decide feasibility" and "Still needed…" lists "At least one capacity evidence row · Capacity sign-off by the production scheduler" (step 4). **(dev)** on dev 00117, after saving a solution with capital $0 as the lead: step 3 "No production scheduler is assigned. Only they sign capacity off: assign one." with "Assign production scheduler", and no sign-off buttons. Step 4 the same as on the test site. Step 6: the dev scheduler, not yet assigned, sees no sign-off buttons (and no "Add capacity row"). Step 7: the admin sees no sign-off buttons. Step 5: the lead assigns the scheduler. Step 8: the scheduler adds a row, saves and approves: "Capacity approved by <scheduler> on Dec 6, 2026, 5:58 PM CST". Step 9: the lead's "Decide feasibility" dialog has no capacity box ("Nothing missing for this decision"); cancelled. Dev has only one scheduler persona, so step 6 was checked before the assignment, not with a second scheduler. |
| KAM-54 | Pass (steps 1–6) | 00017 | Ben (all roles). Steps 1–3: the first promise date (2027-03-15) saved with "Promise date saved", no reason asked; the helper reads "The launch date first committed to the customer after the award. It stays as first set; the Salesforce close date can move." Step 4: on a change, "Why does the promise date change?" appears and Save stays greyed out until it is filled. Step 5: changed to 2027-04-01 with a synthetic reason; the Timeline shows "Promise date changed from Mar 15, 2027 to Apr 1, 2027" with Ben and the reason. Step 6: 00016 (not awarded) has no promise date. **Step 7** (pricer or engineer sees it read-only) needs a narrower account. The server refusing a change with no reason can only be checked through the API; only the UI was checked. |
| KAM-55 | Blocked (staging) | — | Needs an open quote past its validity, and the release needs an approver who is not the KAM. |
| AD-05 | Pass (step 10 in dev) | 00016, 00003, 00011; dev 00057 | Ben (all roles). Step 3: 00016's card reads "The costing workbook was uploaded before the costing template was switched on. Read the workbook again on the Quoting tab." Step 4: "Read the workbook again" on 00016 then shows "(read again on Dec 6, 2026, 5:39 PM CST)"; the first reading is not shown in the UI and the re-read has no Timeline entry (note). Step 5: the card no longer gives that reason; it now gives step 7's (00016's file is not the costing layout, so 00016 also served as the "other .xlsx" quote). Step 6: 00003 (complete summary after step 9) has no "Read the workbook again". Step 7: "This workbook does not match the costing template (it has no Summary sheet with Total, Revenue and CM%). Upload the costing workbook. After Pricing approval, that needs a send-back to Quoting." Step 8: closed 00011 has no button ("No summary is set up…"), unchanged after step 9. Step 9: Admin › Settings "Read uploaded workbooks again": "Workbooks read again — Read 7 of 7: 2 now have a summary, 5 still do not." **Step 10 (dev)** on dev 00057 (Customer Decision): template switched off, workbook read again ("No summary is set up for this kind of file yet."), card: "No costing template is switched on. An Admin turns one on in Admin → Settings, then reads the workbook again on the Quoting tab." Template switched back on: the card returns to step 3's wording. Not shown: a letter that *can* be made after a re-read (no Customer Decision quote on the test site has a costing-layout workbook). |
| KAM-56 | Blocked (upload, staging) | — | Needs uploads of synthetic costing workbooks and the PL-13 quote. |
| PL-13 | Blocked (upload, staging) | — | Needs PR-12's quote (costing versions uploaded and submitted to the lead). |
| PR-12 | Blocked (upload) | — | Needs costing workbook uploads; the browser pane cannot upload. The synthetic workbooks are ready (see "Left for a human pair"). |
| FR-16 | Pass | 00007, 00018 | Ben (all roles). A on 00007: "Open warnings (1)" lists only the Legal review warning; "terms not checked" is not listed while Terms checked reads "Not checked". B on 00018 (capital pending): no capital warning (no "Open warnings" at all), and the Quoting tab still reads "Capital is pending (normal before award…)". |
| KAM-57 | Pass | 00007 | Ben (all roles). Deviation: Ben holds the KAM role but is not 00007's KAM (he priced it). Set-up: terms saved with Net 30 and tooling commitment "Not answered". Step 3: "No Legal review needed: no trigger applies (new customer, non-standard terms, tooling commitment)." with no Legal fields. Step 4: picking Yes shows "A Legal review applies: the customer has committed to fund tooling (when you save)." and the fields "Legal reviewed on", "Reviewed by (Legal)", "Legal note". Step 5: back to Not answered removes them. Step 6: Yes and save; "(when you save)" goes. Step 7: Final Review reads "A Legal review applies: the customer has committed to fund tooling." Observation O-2. |
| PR-13 | Pass | 00003 | Ben (all roles; Ben is 00003's pricer). Step 3: "Checked by Ben Whann on Dec 6, 2026, 5:44 PM CST." Step 4: "Save terms" is greyed out when nothing has changed, so it cannot be saved again; the check stays (test correction). Step 5: changing only "Terms notes" and saving keeps it. Step 6: Tooling payment Upfront → 50/50 and save: the box is unticked with "Your change cleared “Terms checked”. Tick it again once the terms are right." Then Tooling payment back to Upfront and saved. Step 7: ticked and saved: the message goes, "Checked by Ben Whann on Dec 6, 2026, 5:46 PM CST." |
| FIN-04 | Blocked (Finance only, staging) | — | The "no price, margin or capital" checks need a Finance-only account (Ben's other roles see the figures), and quotes with an open payback request. |
| EN-20 | Blocked (staging) | — | Needs a three-item quote in Engineering assigned to Ben as engineer (Ben is not in `SG-CCQ-Engineer`; none on the test site). |
| KAM-58 | Not Run | — | Needs a new intake on an opportunity Ben picks, and a drawing upload. |
| KAM-59 | Pass (steps 2–6) | 00017 | Ben (all roles). Step 2: "Commit & Hand Off" is in the menu after "My proposals". Step 3: one row for 00017 with the quote number and customer, the awarded date, "NPI project engineer: not yet", "CSR: not yet", the promise date and a next-step sentence. Step 4: the link lands on the hand-off card with the focus on "Promise date". Step 5: receiving role Commercial Activation, contact "UAT run 3 contact (synthetic)", accepted 2026-12-06, "Hand-off accepted" ticked and saved; the "Hand-off accepted" chip shows. Step 6: the row shows "Hand-off confirmed" and the promise date Apr 1, 2027. "Another KAM's quote is not there" cannot be checked as Ben (no other KAM's quote in the stage, and Ben is also Sales leader). Steps 7–8 need narrower accounts. Observation O-1. |
| PS-06 | Pass (dev; steps 6–7 not run) | dev 00119, dev 00086 | All in **(dev)** as the scheduler persona (on the test site Ben's role mix has no "Capacity requests" entry and no quotes set up). Step 2: "Capacity requests" lists the quotes. Step 3 (A = dev 00119): capacity evidence comes first, "Capacity sign-off" below; "Approve capacity" greyed out with "Add capacity evidence before signing off."; "Block capacity" greyed out with no note. Step 4: a row saved; "Approve capacity" can be clicked. Step 5: "Capacity approved". Step 8 (C = dev 00086, no evidence): note typed, "Block capacity": "Capacity blocked by <scheduler>… : <note>" and "The work is back with the engineer, who has been told why." **Steps 6–7** need a two-item quote; the dev seed has none in Engineering, so they are left for the test site. |

### Nice to confirm (10)

| Test | Result | Quote | Notes |
|---|---|---|---|
| FR-13 | Pass (steps 4–7) | 00007 | Ben (all roles). Step 3: "Answer the required questions on the Commercial terms tab (5 left)"; the line beside the decision button could not be seen because Ben cannot decide on this quote. Steps 4–6: the same key "Fields marked * … are needed before Final Review can release the offer." and the same asterisks on both screens; the link lands on "Customer tooling commitment" with the cursor in it. Step 7: answering it moved the count 5 → 4. "To be determined" counts as unanswered (funding model set to TBD moved it 4 → 5; set back to Pretium funded). |
| FR-15 | Blocked (staging) | — | Needs a quote with a payment-terms exception. |
| EL-18 | Not Run | — | Needs `field_flags_enabled` switched on (an Admin setting on the shared site: Ben's word first). |
| KAM-60 | Blocked (staging) | — | Needs an expired open quote. |
| FIN-05 | Not Run | — | Needs `finance_reads_costing_workbook` switched off, and a Finance-only account. |
| PR-14 | Pass | 00003 | Ben (all roles). Step 2: the role list reads "Pricer". Step 4: a Pricing basis typed and "Save price approval": saved, and it is there after a reload. Side effect: the save also recorded "Price approved ✓ … by Ben Whann (version 4)", because "Approved by" is pre-filled with the signed-in pricer (D-02). Approved by was set back to "Not approved yet" and saved ("Price approval not recorded yet for version 4"). |
| EN-21 | Blocked (staging), step 6 Pass | 00014 | Steps 3–5 need the EN-20 three-item quote. Step 6: the pack-out field reads "Packaging item number". |
| EN-22 | Blocked (staging) | — | Needs the EN-20 quote. |
| ALL-09 | Fail (D-01) | 00019, 00017, 00016, 00003; dev 00117 | Engineering lead: "CCQ-2026-00019 is in the engineering queue" opens the Engineering tab at "Assignment", scrolled, with the focus inside it. Pricer: "ready for pricing" (00017, Costing done) lands on the step title "1. Costing — Done"; the Pricing queue row for 00003 opens "1. Costing" with the focus on its marked control "Upload a new version" (step not done). **(dev)** production scheduler: "capacity is assigned to you" opens Capacity at "Capacity evidence" with the focus on "Add capacity row". **KAM: "approved: issue the proposal" scrolls to the Offer letter but the focus stays on the page (D-01)**, from the bell (00019) and from My proposals (00016), and in dev (dev 00057). The 00017 notice (now in Commit & Hand Off, so no Offer letter card) opens Overview at the top. Not seen: engineer solution notice, lead "ready for your review", KAM terms exception (no such notices in Ben's bell). |
| FIN-06 | Blocked (Finance only, staging) | — | Needs a Finance-only account and a quote with an open payback request. |

**Tally.** Must pass: 9 passed (3 of them partly or wholly in dev: EL-19, AD-05 step 10, PS-06), 0 failed,
8 blocked, 2 not run. Nice to confirm: 2 passed, 1 failed (ALL-09, D-01), 5 blocked (1 with a step
passed), 2 not run.

## Defects found

Severity per `docs/uat/README.md`.

| ID | Sev | Test | Defect |
|---|---|---|---|
| D-01 | Sev-3 | ALL-09 | **The Offer letter task link scrolls but does not move the focus.** "<quote> is approved: issue the proposal" (bell) and "Offer letter" (My proposals) open Overview scrolled to the Offer letter card, but `document.activeElement` stays `<body>`, although the card has a link to act on ("Open the Quoting tab →"). Seen on CCQ-2026-00019 and 00016, and in dev. Likely cause: the quote page runs `focusAnchor` once, on the first frame after the quote loads (`apps/web/src/routes/quotes/$quoteNumber.tsx`, the effect around line 181); the Offer letter card renders only after its own `offer-letter` query returns, so the anchor is not on the page yet, and the card's own effect (`OfferLetterCard.tsx`, line 46) only scrolls. Keyboard and screen-reader users land nowhere. |
| D-02 | Sev-2 | PR-14 | **Saving the price approval record records an approval nobody chose.** On the Quoting tab, "Approved by" is pre-filled with the signed-in pricer (`QuotingTab.tsx`, `formOf`: "the approver defaults to the caller when they are in Pricing"). Typing only a Pricing basis and saving recorded "Price approval recorded" / "Price approved ✓ on Dec 6, 2026, 5:47 PM CST by Ben Whann (version 4)" on 00003, while "Costing completed" was unticked and the card itself said "Tick “Costing completed” first: the costing must be done before the price is approved". The stage did not move (G3 is still the pricing lead's), but the record says the price is approved. Graded Sev-2 (wrong data) under "if unsure, pick the higher"; Ben may lower it. Not new in FB-42. |

### Observations (no defect raised; Ben to decide)

- **O-1 (KAM-59, Sev-4):** after the hand-off is confirmed, the Commit & Hand Off row still reads "Waiting on you. Next: commit and hand off." while only the CER is left.
- **O-2 (KAM-57, Sev-4):** "(when you save)" shows on an untouched form whenever no terms have been saved yet (00010, 00003, and 00007 before its first save).
- **O-3 (FR-12, Sev-4):** on returning to Final Review, the old warning showed for a moment from the cache before the refetch.
- **O-4 (AD-05):** the first reading is not visible after "Read the workbook again" (only "read again on <date>"), and the re-read writes no Timeline entry. On 00003 the new 15-column summary reads "Blank in the workbook" for Total cost in columns C–P (the file is not synthetic, so its values were not checked).
- **O-5 (EL-19, Sev-4):** with no scheduler assigned, the Capacity tab says "Production scheduler’s part (none assigned: the engineer or the engineering lead fills it in)" and the Engineering tab "No scheduler assigned: the engineer covers capacity.", next to "Only they sign capacity off: assign one." The first two are about the evidence, but read as if the engineer could sign off.
- **O-6 (EL-19, Sev-4):** assigning only a scheduler shows the toast "Assigned to <engineer>. They have been notified." (dev).
- **O-7:** Ben's menu (ten roles) has "Engineering queue" but no "Capacity requests"; a scheduler-only account has "Capacity requests" (same page). Not a defect; PS-06 step 2 needs a scheduler-only account.
- **O-8 (EL-19):** on the test site Ben, though not the assigned scheduler, can "Add capacity row" and "Attach analysis" on 00014; that comes from his Engineering lead role (the lead fills in evidence). In dev a scheduler who is not assigned gets neither.

## What this run changed on the test site

- **CCQ-2026-00017:** promise date set to 2027-03-15, then changed to 2027-04-01 with a synthetic reason; hand-off saved and accepted (Commercial Activation, contact "UAT run 3 contact (synthetic)", accepted 2026-12-06). Its "approved: issue the proposal" notice in Ben's bell is now read (3 unread → 2).
- **CCQ-2026-00007:** commercial terms saved (Net 30; tooling commitment Yes); Legal review recorded 2026-12-06 by "UAT Legal Reviewer (synthetic)"; tooling funding model briefly "To be determined", then back to "Pretium funded".
- **CCQ-2026-00016:** costing workbook read again (no summary: not the costing layout).
- **Admin › Settings › "Read uploaded workbooks again"** (an action, not a setting): 7 workbooks read, 2 now have a summary, including 00003's.
- **CCQ-2026-00003:** commercial terms saved (Net 30; tooling payment Upfront; tooling commitment No) and "Terms checked" ticked; tooling payment changed to 50/50 and back to Upfront (which cleared the check), then ticked again (checked by Ben, Dec 6, 5:46 PM CST); Terms notes "UAT run 3 PR-13 note (synthetic)"; Pricing basis "UAT run 3 PR-14: resin index month (synthetic)"; a price approval by Ben recorded by the PR-14 save, then cleared ("Price approval not recorded yet for version 4").
- **No Admin setting changed, no group changed, nothing downloaded or uploaded, no "Report an issue" sent, no GitHub issue.**

Local dev only (nothing on the test site): costing template switched off and on again; dev 00057 workbook read again; dev 00117 solution saved, scheduler assigned, capacity row added and approved; dev 00119 and 00086 scheduler assigned; dev 00119 capacity approved; dev 00086 capacity blocked.

## Not covered

- **Uploads** (the browser pane has no file upload): PR-12, PL-13, KAM-56, KAM-58, FIN-06 step 4. Synthetic files are ready on Claude's machine (costing v1 B–F, v2 B–E, v3 B–D, a 15-column costing workbook, a payback workbook, a non-costing .xlsx, a drawing PDF and an equipment BOM PDF, all generated from `packages/integrations/test/synthetic-workbooks.ts`); Ben uploads them himself or they are made again from that file.
- **New intakes on a Salesforce opportunity** (Ben picks the opportunity): KAM-52, KAM-58.
- **Approver decisions** (separation of duties blocks Ben on every quote): FR-14, KAM-55's release, PL-13 step 5, releasing the PL-13 quote.
- **Narrow-role "cannot" checks:** KAM-54 step 7, KAM-59 steps 7–8 and "another KAM's quote", FIN-04, FIN-05, FIN-06, and the test-site run of EL-19 steps 3, 5, 6, 8, 9 and PS-06 (done in dev only).
- **Admin settings on the shared site** (Ben's word first): EL-18 (`field_flags_enabled`), FIN-05 (`finance_reads_costing_workbook`). AD-05 step 10 ran in dev instead.
- **Staging Ben does:** KAM-53 (G3 send-back to the KAM), KAM-55 and KAM-60 (expired open quote), FR-15 (payment-terms exception), EN-20/EN-21/EN-22 (three-item Engineering quote assigned to an engineer), PS-06 steps 6–7 (two-item quote), FIN-04 (payback request open).
- **API-only check:** KAM-54 "the server refuses a changed promise date with no reason" (UI only).
- **"Open in Salesforce" checks:** Ben's.
- **ALL-09 role items not in Ben's bell:** engineer solution notice, lead "ready for your review", KAM terms exception; Finance is FIN-06.
- **Extras KAM-39, KAM-40, PR-04:** not run (their text is on the tracker, not in the repo).

## Left for a human pair (Ben and Bailey)

Every step marked (dev) or Blocked above, in this order:

1. **Ben stages:** a three-item Engineering quote with Ben as engineer (EN-20 → EN-21 → EN-22); a two-item Engineering quote with Ben as scheduler and no evidence (PS-06 steps 6–7); one-item Engineering quotes with Ben as scheduler and no evidence (PS-06 A and C on the test site); an Engineering quote with no scheduler (EL-19 steps 3, 5, 8, 9 on the test site); an expired open quote (KAM-55, KAM-60); a G3 send-back to Ben as KAM (KAM-53); a payment-terms exception (FR-15); a payback request for Finance (FIN-04, FIN-06).
2. **Ben uploads** the synthetic costing versions on a Quoting quote of his (PR-12 → PL-13 → KAM-56) and the drawing (KAM-58).
3. **Ben picks the opportunities** for KAM-52 and KAM-58.
4. **Bailey as approver:** FR-14, PL-13 step 5, KAM-55's release, releasing the PL-13 quote.
5. **Narrow accounts** (Ben's groups cut down, or Bailey): Finance only (FIN-04, FIN-05, FIN-06); Pricer or Engineer only (KAM-54 step 7); KAM only (KAM-59 "another KAM's quote", steps 7–8); a second scheduler not assigned (EL-19 step 6).
6. **Ben's word on settings:** `field_flags_enabled` on for EL-18; `finance_reads_costing_workbook` off for FIN-05; each put back straight after.
7. ALL-09's remaining role items as those sessions produce the notices; re-check D-01 once fixed.

## Test corrections

- **PR-13 step 4:** "Save terms" is greyed out when nothing has changed, so it cannot be clicked. Suggest: "Check: 'Save terms' stays greyed out and 'Checked by <you> on <date>' stays."
- **PR-14:** "Approved by" is pre-filled with the pricer, so saving a basis also records a price approval (D-02). Until that changes, tell the tester to set "Approved by" to "Not approved yet" first, or to expect it.
- **AD-05 step 10:** the "No costing template is switched on…" wording needs a workbook that was *read* while the template was off (a "not configured" reading). A workbook that was never read says "No summary was read from this costing workbook…" whatever the template. Suggest: switch the template off, click "Read the workbook again", then read the card.
- **AD-05 steps 3 and 8:** a "not configured" summary shows as "No summary is set up for this kind of file yet."
- **KAM-56 step 3:** on a one-item quote the pricer is offered a column choice (default B); "(the first column, as the quote has one item)" shows only to roles that cannot choose.
- **EL-18:** step 9 has to run before step 8.
- **FR-13:** say that "To be determined" counts as unanswered.
- **ALL-09:** the KAM "approved for customer" check needs a quote still in Customer Decision; a notice for a quote that has moved on to Commit & Hand Off opens Overview at the top (there is no Offer letter card any more).
- **EL-19 step 6 / PS-06 step 2:** say that the tester must hold the production scheduler role *only*: an Engineering lead may add capacity rows, and a mixed account sees "Engineering queue", not "Capacity requests".
