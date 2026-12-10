# QuoteFlow quick-start: Engineer

> Checked against the build on 2026-11-17 (pre-release audit): the button reads **Start review**, submit to lead appears once nothing is missing, and on a quote with several items the equipment BOM and the capacity sign-off are once for the quote. Updated 2026-11-17 for the approved UX changes (docs/audit/03-ux-proposals.md).

**What QuoteFlow is for you.** The engineering reviews assigned to you, with the intake, the drawing and the KAM's notes in one place. You record the solution. The capacity evidence is yours too unless a production scheduler is assigned to the quote: each card says whose part it is (**Your part**, **Production scheduler's part**). Your lead decides G2.

**Your Command Center: My assignments.** Your reviews are listed first, then the whole queue (read-only). You get a notification and an email when work is assigned to you. Your menu: **Command Center**, **My assignments**, **Pipeline**.

## What you'll do

1. **Start the review.** Open the quote. While it is in Engineering & Capacity it opens on the **Engineering** tab, which starts with **Engineering recommendation**: your solution as it stands, and whether you have submitted it. Click **Start review**. The line under the stage tracker says whose move it is.
2. **Record the solution.** Pick the **Plant / site** first, then **Process & machine type**: the list shows only what that plant runs, and the process fills in by itself. Fill **Machine platform** (the machine you are quoting on: its model or line), **Cavitation**, **Cycle time (s)** and **Tooling notes** (say whether the mold has a hot runner). Click **Save solution**: **Progress saved** appears beside the button, as it does beside every Save. The product facts from intake are shown at the top: you don't retype them. Upload the **equipment BOM** (the one-page CSR BOM) in its own card; a new upload keeps the earlier versions. The **budgetary capital estimate** is not typed: it is calculated from the cost lines each time you save them. When there is no capital or tooling, click **No capital or tooling needed** on **Tooling and start-up**. When the estimate is above $0, the equipment BOM is needed before the quote can advance. If the part is made in two steps, tick **Two-step process** and fill the plants and preform number; then fill Jim's cost estimate per item: **Tooling and start-up** (mold lead time, the tooling lines for the process, freight and start-up pre-fill, an optional markup % only when one is noted; the totals and the customer tooling price show as you type), **New-line equipment** (only when a new line is needed), **Direct labor** (packers and operators per line) and **Pack-out** (method, what the parts are packed in, per layer, layers, pallet, pallets per trailer; pieces per pallet and per trailer are calculated). Leave a line blank if it is not used. The budgetary capital estimate shows under the totals. Pricing reads all of it. Enter the **Tooling funding model** and **MOQ** on the quote's **Commercial terms** tab: they are Engineering's to fill.
3. **Add capacity evidence.** Capacity has its own **Capacity** tab, beside **Engineering**. **Add capacity row**: site, line, utilization before, allocated annual volume, run days, assumed effectiveness, cycle time, analysis date, analyst. Click **Save capacity evidence**. Utilization after is calculated for you: green up to the target, amber above it, red above 100%. A number out of range is flagged as you type and cannot be saved. **Download CSV** exports the rows; **Attach analysis** adds your own file.
4. **Attach files.** **Attachments** tab: drag CAD files, PDFs or photos onto the drop area.
5. **A quote with several items.** The **Engineering** and **Capacity** tabs each show an item switcher (**Item 1**, **Item 2** …) with what each still needs; picking an item on one tab picks it on the other. Each item has its own solution, two-step, pack-out and capacity rows; the equipment BOM and the capacity sign-off are once for the quote (one BOM covers every item), and you start and submit once. Switching items keeps what you typed: an item with typed values not saved yet is marked **Unsaved** in the switcher, and each card still saves on its own. On item 2 and up, **Copy from Item 1** fills the plant, machine type and machine platform from another item (pick which with more than two items); nothing is saved until you save. Your lead cannot advance it until every item is done.
6. **Submit to your lead.** When your part is ready, click **Submit to engineering lead** at the end of your part on the **Engineering** tab (the button appears once nothing is missing; until then it lists what to fill in). With a production scheduler on the quote, capacity is their part: the lead is told once you have both submitted, and each of you gets a bell notice when the other submits. Save first: while a card has unsaved changes the button is off and says "Save your changes first." It is locked for you until they decide or send it back. **If capacity is blocked**, the work comes back to you at once with the blocker's note at the top of the tab: rework the solution and submit again.

## What changed from the ERF

- Work comes to you by assignment, with an alert, not by email.
- Capacity evidence is recorded with the quote, not in a separate file.
- You can read back every figure you enter, and the pricing on the quote. Only Pricing changes pricing.

## Who to ask

- Your engineering lead: what to work on next.
- **Bailey Schmitt**, product owner: rules and definitions.
- **Tre Curry**, coordination: access. **Ben Whann**, builder: anything broken.
- Found a problem? Click **Report an issue** in your user menu or at the bottom of any page.
