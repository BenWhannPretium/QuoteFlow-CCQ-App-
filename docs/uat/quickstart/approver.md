# QuoteFlow quick-start: Final Review approver

> Checked against the build on 2026-11-17 (pre-release audit): the Command Center block reads **Waiting for Final Review**, and a hold needs a reason as well as a note and a review date. Updated 2026-11-17 for the approved UX changes (docs/audit/03-ux-proposals.md). Updated 2026-11-18 for FB-21: capital pending is a warning, never a block.

**What QuoteFlow is for you.** A one-page review of each quote Pricing submits, and a recorded decision to release the offer (gate G4, **Release proposition**). Approving is internal. It does not award the quote: only the customer's answer does.

**Your Command Center: Approvals.** It shows **Waiting for Final Review** and **Decided recently**; a quote on hold is listed first, with an orange **On hold** chip. At the top are two views: **My work** and **Analytics**. You get an email when a quote needs you. Your menu: **Command Center**, **Pipeline**, **Approvals**. It works on a phone.

## What you'll do

1. **Open the queue.** **Approvals** → **Final Review**. Each card shows price approval, capital readiness, the engineering decision, the KAM and the pricing approver.
2. **Review.** Click **Review & decide**: the request, the priority, the engineering solution and capacity evidence, the price approval, capital readiness, files and decisions so far.
3. **Decide.** Tap **Decide final review** (in the bar at the bottom, or again under **Terms and Legal**) and choose **Advance (release the offer)**, **Send back to…**, **Hold** or **Stop (withdraw)**. Beside the bar it says what still blocks the release; a red asterisk marks what Final Review needs (the customer tooling commitment and the capital terms). Stop needs a reason and a note. A send-back needs a reason, a note and where it goes (**Send to**). Hold needs a reason, a note and a review date. A quote that is already on hold is not offered **Hold** again: any other decision ends the hold. Above the warnings, **Steps to a decision** shows where you are: terms entered, capital terms confirmed, sign-offs, decide, with a link to the next one. After **Record decision** you stay on the quote: a line says what happened and what comes next, with **Back to the Final Review queue**.
4. **Check the validity.** Advance sets the proposal issue date (now by default) and the valid-until date.

## What changed from the ERF

- Final Review is separate from the customer outcome. Advance releases the offer; the KAM records Awarded or Lost later.
- An open terms check shows as a warning with a link. It does not stop you. The Legal review is no longer recorded in Final Review (provisional): Legal looks once the customer wants to proceed, so the KAM records it at Commit & Hand Off. An extra sign-off (for example **Finance review (Leadership)** on amortized tooling) says who signs it and has **Go to the sign-off**; the capital terms ask for the **Proposed agreement** (nothing has gone to the customer yet). You edit and confirm the **Capital terms** on the review screen (**Confirm capital terms**). You cannot release the offer until you do, or while a non-standard payment-terms exception is waiting for the pricing lead or was rejected. When something blocks the release, the bottom of **Open warnings** says "The offer cannot be released yet. This blocks it:" and lists each item with a link to where it is fixed.
- Capital readiness **pending** is normal before award (no CER is raised until the customer awards the business): it shows as a warning, never a block. A quote whose capital is **not approved** does not reach you.
- When an Admin has switched it on (off for now, provisional), **Floor and target price** under **Price approval** shows, per item, Pricing's floor and target read from the costing workbook beside the price the offer letter will use. A price below the floor is a warning (send it back to Pricing, or ask Pricing to update the workbook), never a block. QuoteFlow holds no price: you cannot type one.
- After you release the offer, the terms and the capital flag are locked.
- You cannot decide a quote where you are the KAM, or whose price you approved.

## Who to ask

- **Bailey Schmitt**, product owner: rules and approver tiers.
- **Tre Curry**, coordination. **Ben Whann**, builder.
- Found a problem? Click **Report an issue** in your user menu or at the bottom of any page.
- **Not sure what a term means?** Click the **i** beside a field, or open **Glossary** in your user menu. Once you know the forms, untick **Show field definitions** in the same menu (or on the **Email preferences** page): the help under each field then sits behind its **i**. The setting follows you to any device.
