# UAT run 3: FB-37 to FB-44 tests, Dec 6 to 7, 2026 (test site, then local dev)

Claude acting as Ben in the browser pane, on Ben's word "Do everything that you can autonomously", then
"Are you able to test any of those with the dev personas in the dev environment?". It runs the 29 tests
in `docs/uat/fb37-44-uat-tests.tsv` (19 Must pass, 10 Nice to confirm) and skips the 8 parked tests.
Results for the tracker are in `docs/uat/fb37-44-uat-results.tsv`.

**Status:**
- **First pass (Dec 6):** on the test site.
- **Second pass (Dec 7):** in local dev with the dev personas. It covers every test the first pass left
  Blocked or Not Run. The offer letters were generated in dev on Ben's word ("Yes, generate them"); the
  files stay in the local dev file store.
- **Still open:**
  - Confirming the dev-only results on the test site, if Ben wants that before sign-off (see "Left for a
    human pair").

**What this run did not do on the test site:** no group changes, no Admin setting changes, no downloads,
no in-app "Report an issue", no GitHub issues, and no uploads. It drove the UI only, never the database or
the API.

**When it used local dev:**
- When a step needed a role, a second person, an upload or a setting change, the step ran in local dev and
  is marked **(dev)**.
- The dev settings were `AUTH_MODE=dev`, `SF_MODE=fake` and `FILESTORE_MODE=local`, with the synthetic
  seed, on ports 3055 and 5175.
- Dev quote numbers are local synthetic quotes, not test-site quotes.
- **Uploads in dev:** the browser pane has no file picker, so the file input was set from the synthetic
  files (`packages/integrations/test/synthetic-workbooks.ts`). The page's own change handler then uploads
  them through the same API a picked file uses.
- **Confirm dialogs:** the pane answers every `confirm()` dialog with Cancel. The one "OK" path (EN-21
  step 5) was simulated by stubbing `confirm` to return true for that one click.

**Test site health** at 2026-12-06 23:29Z: `3ba25372` (= `origin/main`), `"db":"up"`. Ben was signed in
silently by SSO in the browser pane (no password typed).

**Ben's roles at the start** (from the app's role list; restore to these at the end):
- Approver, Engineering lead, Pricing lead, Pricer, Finance, Production scheduler, Sales leader, Key
  account manager, Leadership, Admin.
- That is `SG-CCQ-Approver`, `-EngLead`, `-PricingLead`, `-Pricing`, `-Finance`,
  `-ProductionScheduler`, `-SalesLeader`, `-KAM`, `-Leadership` and `-Admin`. Not `SG-CCQ-Engineer`.
- **No group was changed in this run, so there is nothing to restore.**

**What holding all ten roles means for the results.**
- Permissions only add up. A check that something *shows* holds for each role Ben has.
- A check that something is *hidden* or *refused* is only valid where none of his roles grants it. Those
  "cannot" checks ran in dev with a single-role persona.
- **Separation of duties also limits the approver tests.** Ben cannot decide Final Review or confirm
  capital terms on a quote where he is the KAM, or where he approved or submitted the price ("You cannot
  decide Final Review on a quote where you are the KAM" / "…whose price you approved or submitted"). That
  covers every quote on the test site today, so approver decisions ran in dev.

## Results

Must pass first, then Nice to confirm.
- "Ben (all roles)" means Claude on the test site as Ben, with his ten roles.
- "(dev)" means local dev with the persona named.

### Must pass (19)

| Test | Result | Quote | Notes |
|---|---|---|---|
| FR-12 | Pass | CCQ-2026-00007 | Ben (all roles). Step 4: "No review recorded: add the date Legal reviewed it and who reviewed it", with "Add it on the Commercial terms tab". Step 5: the link lands at the Legal review with the focus on the date. Step 6: a name with no date gives "Add the date Legal reviewed it" and nothing saves. Step 7: 2026-12-07 is refused, "The Legal review date cannot be in the future" (the date picker also stops at today). Step 8: today saves. Steps 9–10: without a reload, Final Review shows "Reviewed 2026-12-06 by UAT Legal Reviewer (synthetic)" and the warning is gone. |
| FR-14 | Pass (dev) | dev 00020; test site 00007, 00018 | **(dev)** as the approver persona, then the pricer, steps 2–10. Step 7 message: "Funding model saved / The change cleared the terms check and the approver's confirmation of the capital terms." A separate toast followed: "Your change cleared “Terms checked”. Sales or Pricing ticks it again…". Step 10 as the pricer: the tooling funding model and MOQ show as text, with no save button. Test site (Ben, all roles): the funding model shows once, under "MOQ & tooling funding", with an asterisk, and "Capital terms" has no funding model. Ben sees an editable MOQ because he is an Engineering lead. |
| KAM-52 | Pass (dev) | dev 00151 | **(dev)** as the KAM, on a synthetic opportunity, with three items. Submit stays enabled with "Quote needed by" empty. Submitting gives "Some required answers are missing. Fix each one, then submit again." with "Quote needed by is required" and a Fix link. Fix opens step 3 with the focus on the date field, which is outlined red with `aria-invalid`. Filling the date clears the outline and message, and submit created CCQ-2026-00151. Step 8 ("Start a separate quote" on the opportunity card, box unticked): Submit is greyed out with "Tick “Start a separate quote for these items” at the top to submit."; ticking it enables Submit. That draft was left unsubmitted. Observations O-9 and O-10. |
| KAM-53 | **Fail (dev; D-04)** | dev 00081 | **(dev)** The pricing lead sent 00081 back to the KAM at G3 ("Volumes changed; please confirm the scope", synthetic). Step 4: "Did the scope change?" is at the top of step 4 with a red asterisk and "Pricing sent this back. If the scope changed (…), it is qualified and goes through Engineering again; if not, it goes straight back to Pricing." Step 5: the summary lists "Answer “Did the scope change?”" with Fix, the question reads "Answer “Did the scope change?” before you submit.", and nothing is sent. **But the question is not outlined in red (D-04).** Step 6: "No, same scope", then submit: "Quote CCQ-2026-00081 resubmitted. It is now in Quoting." To resubmit, the seeded quote also needed a future "Quote needed by" and a drawing (seed data, not the product). Observation O-14. |
| EL-19 | Pass (steps 3, 5, 6, 8, 9 in dev) | 00014; dev 00117 | **Test site** (Ben: lead, unassigned scheduler and Admin; Bailey assigned as scheduler): no "Approve capacity" or "Block capacity" (steps 6–7 together). The Engineering tab has no "Decide feasibility", and "Still needed…" lists "At least one capacity evidence row · Capacity sign-off by the production scheduler" (step 4). **(dev)** on dev 00117, after the lead saved a solution with capital $0: step 3 shows "No production scheduler is assigned. Only they sign capacity off: assign one." with "Assign production scheduler", and no sign-off buttons. Step 4 is the same as on the test site. Step 6: the dev scheduler, not yet assigned, sees no sign-off buttons and no "Add capacity row". Step 7: the admin sees no sign-off buttons. Step 5: the lead assigns the scheduler. Step 8: the scheduler adds a row, saves and approves: "Capacity approved by <scheduler> on Dec 6, 2026, 5:58 PM CST". Step 9: the lead's "Decide feasibility" dialog has no capacity box ("Nothing missing for this decision"); cancelled. Dev has only one scheduler persona, so step 6 was checked before the assignment, not with a second scheduler. |
| KAM-54 | Pass (steps 1–6; step 7 partly in dev) | 00017; dev 00007 | Ben (all roles). Steps 1–3: the first promise date (2027-03-15) saved with "Promise date saved" and no reason asked. The helper reads "The launch date first committed to the customer after the award. It stays as first set; the Salesforce close date can move." Step 4: on a change, "Why does the promise date change?" appears, and Save stays greyed out until it is filled. Step 5: changed to 2027-04-01 with a synthetic reason; the Timeline shows "Promise date changed from Mar 15, 2027 to Apr 1, 2027" with Ben and the reason. Step 6: 00016 (not awarded) has no promise date. **Step 7 (dev)** on dev 00007 (Commit & Hand Off): the pricer and the engineer each see "Promise date: Not set" as text, with no control. No dev persona is the KAM of a hand-off quote, so a date could not be set first. The server refusing a change with no reason can only be checked through the API; only the UI was checked. |
| KAM-55 | Pass (dev) | dev 00057 | **(dev)** as the KAM, on an open quote past its validity (Nov 10). Step 3: "Start a linked re-quote", reason "No customer response", then start. Toast: "CCQ-2026-00057 closed as expired; re-quote draft started / Check every value, then submit it. Update the Salesforce opportunity to match: Closed Lost." Step 4: the old quote shows "Update the Salesforce opportunity to match: Closed Lost." with Dismiss. The first two tries (dev 00069, 00099) also started re-quotes. Their toasts closed before they were read. Both drafts are left unsubmitted. |
| AD-05 | Pass (step 10 in dev) | 00016, 00003, 00011; dev 00057 | Ben (all roles). Step 3: 00016's card reads "The costing workbook was uploaded before the costing template was switched on. Read the workbook again on the Quoting tab." Step 4: "Read the workbook again" on 00016 then shows "(read again on Dec 6, 2026, 5:39 PM CST)"; the first reading is not shown in the UI, and the re-read has no Timeline entry (note). Step 5: the card no longer gives that reason; it now gives step 7's (00016's file is not the costing layout, so 00016 also served as the "other .xlsx" quote). Step 6: 00003 (complete summary after step 9) has no "Read the workbook again". Step 7: "This workbook does not match the costing template (it has no Summary sheet with Total, Revenue and CM%). Upload the costing workbook. After Pricing approval, that needs a send-back to Quoting." Step 8: closed 00011 has no button ("No summary is set up…"), unchanged after step 9. Step 9: Admin › Settings "Read uploaded workbooks again": "Workbooks read again — Read 7 of 7: 2 now have a summary, 5 still do not." **Step 10 (dev)** on dev 00057 (Customer Decision): template switched off and the workbook read again ("No summary is set up for this kind of file yet."). The card then reads "No costing template is switched on. An Admin turns one on in Admin → Settings, then reads the workbook again on the Quoting tab." With the template switched back on, the card returns to step 3's wording. Not shown: a letter that *can* be made after a re-read (no Customer Decision quote on the test site has a costing-layout workbook). |
| KAM-56 | Pass (dev; step 10 see note) | dev 00075 (C), dev 00151 (A), dev 00152 (B) | **(dev)** Step 3 (C = dev 00075, one item): the KAM's Quoting tab reads "Costing column for the item: B: … (the first column, as the quote has one item)"; the letter preview prices Item 1 at $80.00 per 1,000 (column B). Step 4: with the three confirmations ticked, "Generate Word document" gives "Offer letter 1 generated"; the .docx prices Item 1 at $80.00 per 1,000 (column B) and its header reads "DRAFT: wording not yet approved by Legal". It was generated as the sales leader, because 00075's KAM is not a dev persona. Steps 5–7 (A = dev 00151, three items, not two: the only multi-item quote Claude could stage without the mold-charge block): the pricer chose B, D and F for Items 1–3. The KAM's preview and the generated letter price them at $80.00, $90.00 and $100.00 per 1,000, matching each item's column on the Quoting tab. Step 8 (B = dev 00152, two items, Item 2's column dropped by a new costing version): "The offer letter cannot be generated yet:" with "The costing column chosen for Item 2 (column E) is not in the current costing workbook. Pricing chooses it again on the Quoting tab." It names the item and who fixes it; the wording differs from the test. Step 9: the pricing lead chose Item 2's column in Customer Decision ("Costing column saved for Item 2"). **Step 10:** the column line is gone, but 00152's letter stays blocked by "Item N has no mold charge…". Claude set 00152's funding model to customer funded (lump sum) and the synthetic workbook has no mold charge; the model locks once the approver confirms the capital terms. That is set-up, not a defect, and quote A shows the letter generating once every item has a column. Ben may want step 10 rerun on a clean quote B. |
| PL-13 | Pass (dev) | dev 00152 | **(dev)** Two items, Item 1 on column B, Item 2 cleared by costing v3 (no column E). The price approval was recorded first by the pricer, as the submit check asks. Step 3 (pricing lead): the "Decide price approval" dialog shows "The offer letter will need a costing column for Item 2." above the decision, and it does not block. Step 4: "Advance – price approved" moves the quote to Final Review. Step 5 (pricer): no column choice for either item; "After Pricing approval only the pricing lead may fill a missing costing column…". Step 6 (lead): Item 1's column shows as text, and "Costing column for Item 2" can be chosen. Step 7: chosen after Final Review, in Customer Decision, for KAM-56: "Costing column saved for Item 2", "Chosen by <pricing lead> on Dec 7, 2026, 7:47 AM CST, after Pricing approval.", with no choice afterwards. Step 8: no upload control in "1. Costing". Step 9: no "Read the workbook again". Final Review was decided by the dev approver (Advance) after the KAM and approver answered the required commercial terms. Observation O-12. |
| PR-12 | Pass (dev) | dev 00152 | **(dev)** as the pricer. Step 3: costing v1 (columns B–F) uploaded; "Costing completed" ticked itself. Step 4: "Costing columns in v1 of the workbook" lists B–F, each with variant label, price per 1,000, total cost, contribution margin % and annual volume. The summary shows no customer name. Step 5: both items show "Choose a column", with "The offer letter will need a costing column for Item 1 and Item 2." Step 6: B for Item 1 and F for Item 2, "Costing column saved for Item 2" and "Chosen by <pricer> on Dec 7, 2026, 7:44 AM CST."; the note goes. Step 7: both kept after a reload. Step 8: v2 (B–E) uploaded: Item 2 is back to "Choose a column" with "Column F was chosen for Item 2, but the new costing workbook has no column F. Choose again."; Item 1 keeps B. Step 9: E chosen. Step 10 (KAM): "Costing column for Item 1: B: …" as text, with no select. |
| FR-16 | Pass | 00007, 00018 | Ben (all roles). A on 00007: "Open warnings (1)" lists only the Legal review warning; "terms not checked" is not listed while Terms checked reads "Not checked". B on 00018 (capital pending): no capital warning (no "Open warnings" at all), and the Quoting tab still reads "Capital is pending (normal before award…)". |
| KAM-57 | Pass | 00007 | Ben (all roles). Deviation: Ben holds the KAM role but is not 00007's KAM (he priced it). Set-up: terms saved with Net 30 and tooling commitment "Not answered". Step 3: "No Legal review needed: no trigger applies (new customer, non-standard terms, tooling commitment)." with no Legal fields. Step 4: picking Yes shows "A Legal review applies: the customer has committed to fund tooling (when you save)." and the fields "Legal reviewed on", "Reviewed by (Legal)" and "Legal note". Step 5: back to Not answered removes them. Step 6: Yes and save; "(when you save)" goes. Step 7: Final Review reads "A Legal review applies: the customer has committed to fund tooling." Observation O-2. |
| PR-13 | Pass | 00003 | Ben (all roles; Ben is 00003's pricer). Step 3: "Checked by Ben Whann on Dec 6, 2026, 5:44 PM CST." Step 4: "Save terms" is greyed out when nothing has changed, so it cannot be saved again; the check stays (test correction). Step 5: changing only "Terms notes" and saving keeps it. Step 6: Tooling payment Upfront → 50/50 and save: the box is unticked with "Your change cleared “Terms checked”. Tick it again once the terms are right." Tooling payment was then set back to Upfront and saved. Step 7: ticked and saved: the message goes, "Checked by Ben Whann on Dec 6, 2026, 5:46 PM CST." |
| FIN-04 | **Fail (dev; D-03)** | dev 00075 (A), dev 00151, dev 00004 | **(dev)** as the Finance persona. Steps 3, 4, 6 and 8 pass on dev 00075. "1. Costing" offers the file and no summary. "2. Payback" shows Finance's model and its summary. "3. Price approved" gives only whether, who and when. Overview and Attachments show no price, margin, capital figure, price table or offer letter. "Why this priority?" reads "Based on a restricted commercial figure → 40 points" (dev 00004). The Timeline has no price table, offer letter or capital figure. The pricer still sees the summary, basis and capital readiness. **Step 5 fails (D-03):** on dev 00151 (a $12,000 customer-funded Molds line), Finance's Engineering tab reads "No cost lines entered." instead of showing the line with no amount. The capital figure is hidden, so nothing restricted leaks. Step 7 (dev 00075, now in Customer Decision): after the letter was generated, Finance's Attachments lists only the two drawings, the costing model and the payback model; there is no price table, no Offer letter card and no letter line in the Timeline. The sales leader's Timeline does show "Offer letter 1 generated … 1 item, draft wording (not yet approved by Legal)". Step 7 passes. |
| EN-20 | Pass (dev) | dev 00151 | **(dev)** as the engineer, three items. Step 3: plant, machine type and machine platform typed on item 1, not saved. Step 4: items 2, 3, then 1: nothing asked; item 1 shows a dot and "Unsaved"; everything typed is still there. Step 5: "Pipeline" asks "You have unsaved changes on this quote (Item 1 (Synthetic 16 oz bottle)). Leave without saving?". Step 6: Cancel keeps the quote and what was typed. Step 7: "Save solution": "Solution saved" and the mark goes. |
| KAM-58 | Pass (dev) | dev 00152, dev 00151 | **(dev)** as the KAM, on a synthetic opportunity, with two items and a drawing (dev 00152). There is no "Drawings for" pick, just one "Drawing and other files" area. The no-drawing line shows once in that area and once in the Review list, never per item. The dropped drawing names no item, and Drawing status reads "Have drawing". With the drawing on file, item 2 is not asked for its cleared height. Attachments shows one drawing naming no item. Step 7 ran on dev 00151 (three items, not two): Attachments has no item pick; after the upload every item has the drawing, and Overview › At a glance shows "Drawing: Have drawing" with a Timeline "File uploaded" entry. |
| KAM-59 | Pass (steps 2–6; 7–8 in dev) | 00017; dev | Ben (all roles). Step 2: "Commit & Hand Off" is in the menu after "My proposals". Step 3: one row for 00017 with the quote number and customer, the awarded date, "NPI project engineer: not yet", "CSR: not yet", the promise date and a next-step sentence. Step 4: the link lands on the hand-off card with the focus on "Promise date". Step 5: receiving role Commercial Activation, contact "UAT run 3 contact (synthetic)", accepted 2026-12-06, "Hand-off accepted" ticked and saved; the "Hand-off accepted" chip shows. Step 6: the row shows "Hand-off confirmed" and the promise date Apr 1, 2027. **(dev)** Step 7: the sales leader's list has dev 00067, 00007 and 00018, from two KAMs. Step 8: the engineer and the pricer have no "Commit & Hand Off" in the menu. The dev KAM persona owns no hand-off quote, so "another KAM's quote is not there" was not seen with one there. Observations O-1 and O-13. |
| PS-06 | Pass (dev) | dev 00119, 00086, 00152 | All in **(dev)** as the scheduler persona. On the test site, Ben's role mix has no "Capacity requests" entry and no quotes set up. Step 2: "Capacity requests" lists the quotes. Step 3 (A = dev 00119): the capacity evidence comes first, with "Capacity sign-off" below it. "Approve capacity" is greyed out with "Add capacity evidence before signing off.", and "Block capacity" is greyed out with no note. Step 4: a row saved; "Approve capacity" can be clicked. Step 5: "Capacity approved". **Steps 6–7 (B = dev 00152, two items):** a row on item 1 only, then item 2 opened: the sign-off sits below item 2's evidence, with "Add capacity evidence for Item 2 before signing off." beside a greyed-out "Approve capacity". A row on item 2 enables it. Step 8 (C = dev 00086, no evidence): note typed, then "Block capacity": "Capacity blocked by <scheduler>… : <note>" and "The work is back with the engineer, who has been told why." |

### Nice to confirm (10)

| Test | Result | Quote | Notes |
|---|---|---|---|
| FR-13 | Pass (steps 4–7) | 00007 | Ben (all roles). Step 3: "Answer the required questions on the Commercial terms tab (5 left)". The line beside the decision button could not be seen, because Ben cannot decide on this quote. Steps 4–6: both screens show the same key, "Fields marked * … are needed before Final Review can release the offer.", and the same asterisks. The link lands on "Customer tooling commitment" with the cursor in it. Step 7: answering it moved the count 5 → 4. "To be determined" counts as unanswered (setting the funding model to TBD moved it 4 → 5; set back to Pretium funded). |
| FR-15 | Pass (dev) | dev 00075 | **(dev)** On a quote with a Net 90 exception waiting for Leadership, the terms show "Exception: Waiting for Leadership · View"; View scrolls to the exception. The bottom reads "Terms done? Review the quote and record the Final Review decision." with "Review and decide", which opens Final Review. There, H3 "Capital terms" sits under H2 "Terms and Legal". Afterwards the payment terms were set back to Net 30, which withdrew the exception. |
| EL-18 | Pass (dev) | dev 00151 | **(dev)** `field_flags_enabled` on (dev only), then off. Step 3 (eng lead): the flag after "Market" opens "What should the KAM fix?" with "0 of 200 characters. The KAM sees this note when you send the quote back."; "Save flag" stays grey until a note is typed. Step 4: Market and Resin flagged; pointing at one shows "You: <note>". Step 5: before the engineer has submitted, the button reads "Send back, hold or stop", then "Send back to…" and "The KAM (fix the intake)". Above the note: "These flags go to the KAM with this send-back:" with both flags. Step 6 (KAM): the "Returned by…" banner lists both answers with their notes. Step 7: "What to fix:" lists "Market" and "Resin (Item 1 (…))"; Market opens step 3 with the field outlined red and "Flagged: <note>". Step 8: both fixed and resubmitted: the banner is gone and the lead sees no flags. Step 9: the flags clear on resubmit, so the sales leader (the G1 decider) flagged Color. The engineer sees "<sales leader>: <note>" and no flag button. Step 10: with the setting off, there are no flag buttons. |
| KAM-60 | Pass (dev) | dev 00057 → 00153 | **(dev)** Step 3: the old quote shows "Continue the re-quote draft". Step 4: the draft was submitted after the seed's missing "Quote needed by" and drawing were filled in: "Quote CCQ-2026-00153 created". Step 5: without a reload, "Re-quote of CCQ-2026-00057" opens the old quote, which shows "Re-quoted as CCQ-2026-00153", and "Continue the re-quote draft" is gone. |
| FIN-05 | Pass (dev) | dev 00075, dev 00078 | **(dev)** `finance_reads_costing_workbook` off (dev only): Finance's Quoting tab reads "The costing model is on file. Your role does not open it." and Attachments has no costing model. Dev 00078's new notice reads "…asked Finance for a payback model. Upload it on the Quoting tab." Setting back on: the costing model file is offered again (not downloaded). |
| PR-14 | Pass | 00003 | Ben (all roles). Step 2: the role list reads "Pricer". Step 4: a Pricing basis typed and "Save price approval": saved, and it is there after a reload. Side effect: the save also recorded "Price approved ✓ … by Ben Whann (version 4)", because "Approved by" is pre-filled with the signed-in pricer (D-02). Approved by was set back to "Not approved yet" and saved ("Price approval not recorded yet for version 4"). |
| EN-21 | Pass (dev; step 6 also on the test site) | dev 00151; 00014 | **(dev)** Step 3 on item 3: "Copy from Item 1" fills plant, machine type (the process follows: EBM) and machine platform, with "Copied plant, machine type and machine platform from Item 1 (Synthetic 16 oz bottle). Not saved yet: check, then save." Cavitation, cycle time and capital are untouched, and item 3 is marked "Unsaved". Step 4: saved. Step 5: after changing the platform, Copy asks "This item already has a different machine platform. Replace with Item 1 (…)'s?". Cancel gives "Nothing copied: kept this item's machine platform."; OK (simulated) gives "Copied machine platform from Item 1 (…)", replaced. Step 6: "Packaging item number" (dev, and on the test site on 00014). |
| EN-22 | Pass (dev) | dev 00151 | **(dev)** Step 3: budgetary capital $40,000 on item 2 and $25,000 on item 3. Step 4: "Fill these in and save" lists the equipment BOM once ("The equipment BOM uploaded on the Engineering tab (capital is needed: …)"), with no item name. Step 5: the card reads "One BOM covers every item on the quote." Step 6: after one upload the BOM line is gone and the engineer's part reads "Everything needed is filled in." Each item's "1 to do" left is its capacity row, which is the scheduler's part. |
| ALL-09 | Fail (D-01) | 00019, 00017, 00016, 00003; dev 00117 | Engineering lead: "CCQ-2026-00019 is in the engineering queue" opens the Engineering tab at "Assignment", scrolled, with the focus inside it. Pricer: "ready for pricing" (00017, Costing done) lands on the step title "1. Costing — Done"; the Pricing queue row for 00003 opens "1. Costing" with the focus on its marked control "Upload a new version" (step not done). **(dev)** Production scheduler: "capacity is assigned to you" opens Capacity at "Capacity evidence" with the focus on "Add capacity row". **KAM: "approved: issue the proposal" scrolls to the Offer letter, but the focus stays on the page (D-01).** That happens from the bell (00019), from My proposals (00016) and in dev (dev 00057). The 00017 notice (now in Commit & Hand Off, so no Offer letter card) opens Overview at the top. Not seen: the engineer solution notice, the lead "ready for your review" and the KAM terms exception (no such notices in Ben's bell). |
| FIN-06 | Pass (dev) | dev 00075 | **(dev)** as Finance. The bell notice opens the Quoting tab at "2. Payback" with the focus on "Upload the payback model". Opening from Pipeline lands there too. After Finance uploads the payback model, opening from Pipeline lands at the top of the page. |

**Tally.**
- **Must pass:** 17 passed, 2 failed (KAM-53 with D-04, FIN-04 with D-03).
  - 13 of the passes ran wholly or partly in dev: FR-14, KAM-52, EL-19, KAM-54 step 7, KAM-55, AD-05
    step 10, PL-13, PR-12, EN-20, KAM-58, KAM-59 steps 7–8, PS-06 and KAM-56.
- **Nice to confirm:** 9 passed, 1 failed (ALL-09, D-01).
  - 7 of the passes ran in dev: FR-15, EL-18, KAM-60, FIN-05, EN-21, EN-22 and FIN-06.

## Defects found

Severity per `docs/uat/README.md`.

| ID | Sev | Test | Defect |
|---|---|---|---|
| D-01 | Sev-3 | ALL-09 | **The Offer letter task link scrolls but does not move the focus.** "<quote> is approved: issue the proposal" (bell) and "Offer letter" (My proposals) open Overview scrolled to the Offer letter card. But `document.activeElement` stays `<body>`, although the card has a link to act on ("Open the Quoting tab →"). Seen on CCQ-2026-00019 and 00016, and in dev. Likely cause: the quote page runs `focusAnchor` once, on the first frame after the quote loads (`apps/web/src/routes/quotes/$quoteNumber.tsx`, the effect around line 181). The Offer letter card renders only after its own `offer-letter` query returns, so the anchor is not on the page yet, and the card's own effect (`OfferLetterCard.tsx`, line 46) only scrolls. Keyboard and screen-reader users land nowhere. |
| D-02 | Sev-2 | PR-14 | **Saving the price approval record records an approval nobody chose.** On the Quoting tab, "Approved by" is pre-filled with the signed-in pricer (`QuotingTab.tsx`, `formOf`: "the approver defaults to the caller when they are in Pricing"). In dev it is pre-filled for the pricing lead too. On 00003, typing only a Pricing basis and saving recorded "Price approval recorded" / "Price approved ✓ on Dec 6, 2026, 5:47 PM CST by Ben Whann (version 4)". At that moment "Costing completed" was unticked, and the card itself said "Tick “Costing completed” first: the costing must be done before the price is approved". The stage did not move (G3 is still the pricing lead's), but the record says the price is approved. Graded Sev-2 (wrong data) under "if unsure, pick the higher"; Ben may lower it. Not new in FB-42. |
| D-03 | Sev-3 | FIN-04 | **Finance is told there are no cost lines when there are.** On a quote with a customer-funded Molds line ($12,000, dev 00151), Finance's Engineering tab › Tooling and start-up reads "No cost lines entered." The test expects the lines with no amounts. Cause: the API sends Finance the line with no `amountUsd` and `costTotals: null` (correct redaction). Then `CostLineList` (`apps/web/src/components/engineering/EngineeringCostCards.tsx`, about line 618) keeps only lines with `(amountUsd ?? 0) > 0`, so the redacted line disappears, and `CostTotalsGrid` prints "No cost lines entered." for the null totals (line 169). Nothing restricted leaks, but Finance gets a false statement. Graded Sev-3 (misleading, read-only role); Ben may raise it. |
| D-04 | Sev-4 | KAM-53 | **The scope question is not outlined in red when it blocks a resubmit.** After "Submit to CCQ" with "Did the scope change?" unanswered, the summary and the red message "Answer “Did the scope change?” before you submit." show, but the question's box keeps its grey border. The radio group gets `aria-invalid="true"` (so screen readers hear it), but neither it nor its box (`apps/web/src/routes/intake/new.tsx`, the `scope-change` block around line 909) changes style. Other blocked fields on the same page are outlined. |

### Observations (no defect raised; Ben to decide)

- **O-1 (KAM-59, Sev-4):** after the hand-off is confirmed, the Commit & Hand Off row still reads "Waiting
  on you. Next: commit and hand off." while only the CER is left.
- **O-2 (KAM-57, Sev-4):** "(when you save)" shows on an untouched form whenever no terms have been saved
  yet (00010, 00003, and 00007 before its first save).
- **O-3 (FR-12, Sev-4):** on returning to Final Review, the old warning showed for a moment from the cache
  before the refetch.
- **O-4 (AD-05):** the first reading is not visible after "Read the workbook again" (only "read again on
  <date>"), and the re-read writes no Timeline entry. On 00003 the new 15-column summary reads "Blank in
  the workbook" for Total cost in columns C–P. The file is not synthetic, so its values were not checked.
- **O-5 (EL-19, Sev-4):** with no scheduler assigned, the two tabs read as if the engineer could sign off.
  - The Capacity tab says "Production scheduler’s part (none assigned: the engineer or the engineering
    lead fills it in)".
  - The Engineering tab says "No scheduler assigned: the engineer covers capacity.", next to "Only they
    sign capacity off: assign one."
  - The first two are about the evidence, not the sign-off.
- **O-6 (EL-19, Sev-4):** assigning only a scheduler shows the toast "Assigned to <engineer>. They have
  been notified." (dev).
- **O-7:** Ben's menu (ten roles) has "Engineering queue" but no "Capacity requests"; a scheduler-only
  account has "Capacity requests" (same page). Not a defect; PS-06 step 2 needs a scheduler-only account.
- **O-8 (EL-19):** on the test site Ben, though not the assigned scheduler, can "Add capacity row" and
  "Attach analysis" on 00014. That comes from his Engineering lead role (the lead fills in evidence). In
  dev, a scheduler who is not assigned gets neither.
- **O-9 (KAM-52, Sev-4, dev):** the message under the blocked "Quote needed by" field reads only
  `The "Quote needed by" date`, which looks cut short. The summary line also has two "Fix" buttons in the
  page for one entry.
- **O-10 (KAM-52, unconfirmed, dev):**
  - On dev 00151, item 3 (32 oz) kept the standard description "16 oz Bottle, HDPE with Container" from
    the item it was copied from.
  - The size was set by script, which may have skipped the event that updates it.
  - Ben or Bailey should check by hand: duplicate an item, change its size, and read the standard
    description.
  - It matters: dev 00151's offer letter prints item 3 as "Synthetic 32 oz bottle · 16 oz Bottle, HDPE
    with Container".
- **O-11 (D-02, dev):** the "Approved by" pre-fill also applies when the pricing lead opens the form.
- **O-12 (PL-13, Sev-4, dev):** right after "Record decision" at G3, the lead's Quoting tab still showed
  both column selects as changeable. After a reload it showed Item 1 as text, as it should. The decision
  refreshed the stage but not the costing view.
- **O-13 (KAM-59, Sev-4, dev):** the sales leader's Commit & Hand Off page lists every KAM's quotes but
  still opens with "Your awarded quotes on their way to production…".
- **O-14 (KAM-53, Sev-4, dev):** after resubmitting with "No, same scope", which goes straight back to
  Quoting, the confirmation still says "Engineering may ask about 7 items you left open."
- **O-15 (KAM-56, Sev-3?, dev):** dev 00151's funding model is "Pretium funded", but its offer letter
  prints a Molds charge of $12,000.00 on Item 1. That figure is the engineer's Molds cost line, marked
  customer funded with a $12,000 customer tooling price. Nothing flagged the clash, while 00152 (customer
  funded, no mold charge) was blocked. Ben to decide whether a Pretium-funded quote should print a mold
  charge, or whether the letter or Final Review should flag the mismatch.

## What this run changed on the test site

- **CCQ-2026-00017:**
  - Promise date set to 2027-03-15, then changed to 2027-04-01 with a synthetic reason.
  - Hand-off saved and accepted (Commercial Activation, contact "UAT run 3 contact (synthetic)", accepted
    2026-12-06).
  - Its "approved: issue the proposal" notice in Ben's bell is now read (3 unread → 2).
- **CCQ-2026-00007:**
  - Commercial terms saved (Net 30; tooling commitment Yes).
  - Legal review recorded 2026-12-06 by "UAT Legal Reviewer (synthetic)".
  - Tooling funding model briefly "To be determined", then back to "Pretium funded".
- **CCQ-2026-00016:** costing workbook read again (no summary: not the costing layout).
- **Admin › Settings › "Read uploaded workbooks again"** (an action, not a setting): 7 workbooks read, 2
  now have a summary, including 00003's.
- **CCQ-2026-00003:**
  - Commercial terms saved (Net 30; tooling payment Upfront; tooling commitment No), and "Terms checked"
    ticked.
  - Tooling payment changed to 50/50 and back to Upfront, which cleared the check. It was ticked again
    (checked by Ben, Dec 6, 5:46 PM CST).
  - Terms notes "UAT run 3 PR-13 note (synthetic)" and Pricing basis "UAT run 3 PR-14: resin index month
    (synthetic)".
  - A price approval by Ben was recorded by the PR-14 save, then cleared ("Price approval not recorded yet
    for version 4").
- **Not done on the test site:** no Admin setting changed, no group changed, nothing downloaded or
  uploaded, no "Report an issue" sent, no GitHub issue.

### Local dev only (nothing on the test site)

**Settings** (each put back straight after):
- Costing template off, then on.
- `finance_reads_costing_workbook` off, then on.
- `field_flags_enabled` on, then off.

**Quotes:**
- **Dev 00057:** workbook read again, re-quoted as 00153.
- **Dev 00117, 00119, 00086:** capacity work (as above).
- **Dev 00020:** capital terms, Pretium-funded commercial terms, funding model changed to lump sum.
- **Dev 00075:** priced through to Customer Decision (pricer, costing, payback, price table, G3, terms,
  Final Review). Offer letter 1 generated (sales leader).
- **Dev 00078:** costing v1 uploaded and a payback request sent.
- **Dev 00151:** new, three items. Engineering solution, a cost line and a BOM; sent back to the KAM with
  flags; resubmitted to G1. A Color flag is still stored on it. Then G1, capacity (one row per item),
  G2, Quoting (costing v1, columns B, D and F), G3, terms (Pretium funded), Final Review, into Customer
  Decision. Offer letter 1 generated (KAM).
- **Dev 00152:** new, two items. Through Engineering, capacity, Quoting (costing v1 to v3), G3 and Final
  Review, into Customer Decision.
- **Dev 00081:** sent back at G3 and resubmitted to Quoting.
- **Dev 00069 and 00099:** closed as expired by re-quote starts; their drafts are unsubmitted.
- **Draft:** a separate-quote draft from KAM-52.

## Not covered

- **KAM-56 step 10 on a clean quote B:** dev 00152 stays blocked by a mold-charge line from Claude's own
  set-up (see the KAM-56 row).
- **Test-site confirmation of the dev-only results.** Dev shares the code but not the test site's data,
  Entra groups or Salesforce read. Every (dev) result above is from the synthetic seed.
- **Approver decisions on the test site** (separation of duties blocks Ben on every quote).
- **KAM-54 step 7 with a promise date set:** read-only "Not set" was seen. No dev persona is the KAM of a
  hand-off quote, so no date could be set to read back.
- **KAM-59 "another KAM's quote is not there"** as a KAM who has one in the stage (the dev KAM owns none
  there).
- **API-only check:** KAM-54 "the server refuses a changed promise date with no reason" (UI only).
- **"Open in Salesforce" checks:** Ben's.
- **ALL-09 role items not in Ben's bell:** the engineer solution notice, the lead "ready for your review"
  and the KAM terms exception.
- **Extras KAM-39, KAM-40, PR-04:** not run (their text is on the tracker, not in the repo).

## Left for a human pair (Ben and Bailey)

1. **KAM-56 step 10 on a clean quote B** (no mold-charge line), and a look at O-15 (a mold charge on a
   Pretium-funded letter).
2. **If the tracker needs test-site evidence for the (dev) results,** run them there with Bailey as
   approver and narrow accounts:
   - Finance only: FIN-04, FIN-05, FIN-06.
   - Pricer or Engineer only: KAM-54 step 7.
   - KAM only: KAM-59.
   - Scheduler only: PS-06 and EL-19.
   - Engineer: EN-20 to EN-22.
   - Uploads: PR-12 → PL-13 → KAM-56, and KAM-58.
   - Staged quotes: KAM-53, KAM-55, KAM-60, FR-15.
   - Settings, with Ben's word: EL-18, FIN-05.
3. **Retest D-01 to D-04 once fixed,** and check O-10 by hand.
4. ALL-09's remaining role items, as those sessions produce the notices.

## Test corrections

- **PR-13 step 4:** "Save terms" is greyed out when nothing has changed, so it cannot be clicked. Suggest:
  "Check: 'Save terms' stays greyed out and 'Checked by <you> on <date>' stays."
- **PR-14:** "Approved by" is pre-filled with the pricer, so saving a basis also records a price approval
  (D-02). Until that changes, tell the tester to set "Approved by" to "Not approved yet" first, or to
  expect it.
- **AD-05 step 10:** the "No costing template is switched on…" wording needs a workbook that was *read*
  while the template was off (a "not configured" reading). A workbook that was never read says "No summary
  was read from this costing workbook…" whatever the template. Suggest: switch the template off, click
  "Read the workbook again", then read the card.
- **AD-05 steps 3 and 8:** a "not configured" summary shows as "No summary is set up for this kind of file
  yet."
- **KAM-56 step 3:** on a one-item quote the pricer is offered a column choice (default B). "(the first
  column, as the quote has one item)" shows only to roles that cannot choose.
- **KAM-56 step 8:** when a new costing version drops the chosen column, the card reads "The costing column
  chosen for Item 2 (column E) is not in the current costing workbook. Pricing chooses it again on the
  Quoting tab." Quote B's set-up also needs a mold charge if the customer funds tooling. Otherwise the card
  also lists "Item N has no mold charge…", and step 10 cannot pass.
- **PL-13 step 7:** the pricing lead can also fill the missing column after Final Review (in Customer
  Decision), which is how KAM-56 step 9 uses it.
- **EL-18:** step 9 has to run before step 8 (the flags clear when the KAM resubmits). In step 5, before
  the engineer has submitted, the button reads "Send back, hold or stop", then "Send back to…".
- **EN-22:** each item's switcher still reads "1 to do" after the BOM: that is the capacity row, the
  scheduler's part. Say so, or tell the tester to read only the BOM line.
- **FR-13:** say that "To be determined" counts as unanswered.
- **ALL-09:** the KAM "approved for customer" check needs a quote still in Customer Decision. A notice for
  a quote that has moved on to Commit & Hand Off opens Overview at the top (there is no Offer letter card
  any more).
- **EL-19 step 6 / PS-06 step 2:** say that the tester must hold the production scheduler role *only*. An
  Engineering lead may add capacity rows, and a mixed account sees "Engineering queue", not "Capacity
  requests".
