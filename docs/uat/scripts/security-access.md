# UAT script: Security and access (pen test light)

> Checked against the build on 2026-11-17 (pre-release audit): the Production scheduler role (FB-16) is added to the accounts, to Part B (step 14a) and to Part C (step 21b); the Finance menu reads **Command Center**; the stage is **Engineering & Capacity**. Step 21a is changed; steps 14a and 21b are new. Updated 2026-11-17 for the approved UX changes (docs/audit/03-ux-proposals.md). Updated 2026-11-18 for FB-21: step 21a is changed and step 21c is new. Updated 2026-12-02 for FB-35: the hand-off roles are added to the accounts and step 21d is new. Updated 2026-12-02 for FB-36: step 21e is new (when the roles are in place).

| | |
|---|---|
| Session | **U4**, Wed Nov 11 (60 min). Run by Ben Whann with the IT security delegate. Part of the Gate 5 evidence. |
| Tester roles | IT security delegate (observer and tester), Ben (driver) |
| Test URL | https://quoteflow-test.azurewebsites.net |
| Sign in | One test account per role, each in exactly one group: `SG-CCQ-KAM`, `SG-CCQ-SalesLeader`, `SG-CCQ-EngLead`, `SG-CCQ-Engineer`, `SG-CCQ-Pricing`, `SG-CCQ-PricingLead`, `SG-CCQ-Finance` (FB-07; created 2026-11-10), `SG-CCQ-ProductionScheduler` (FB-16, provisional; once IT has created the group), `SG-CCQ-Approver`, `SG-CCQ-Leadership`, `SG-CCQ-Admin`, and the hand-off groups `SG-CCQ-NpiLead`, `SG-CCQ-CsrLead`, `SG-CCQ-Csr`, `SG-CCQ-PostAward` (FB-35, provisional; once IT has created them, `06` A4d). Plus one account in **no** `SG-CCQ-*` group. Use a private browser window per account. |
| Before you start | Ben lists the test accounts: `<TEST-USER per role, from IT>`. Quotes from U1–U3 exist. Browser developer tools are allowed (Network tab). |
| How to log a problem | Use **Report an issue**. Every access failure is **Sev-2** or higher. |

**Data**

| Placeholder | What it is |
|---|---|
| `<CCQ-SEC-A>` | A quote owned by KAM test user A |
| `<CCQ-SEC-B>` | A quote owned by a different KAM, in a region KAM A does not cover |
| `<CCQ-SEC-FR>` | A quote in Final Review |
| `<CCQ-SEC-QT>` | A quote in Quoting with a price approval and capital readiness |
| `<CCQ-SEC-ENG>` | A quote in Engineering & Capacity assigned to engineer test user 1, with the Production scheduler test user as its scheduler (FB-08 steps 22a–22d, FB-16 step 21b) |
| `<CCQ-SEC-EXC>` | A quote in Final Review with a non-standard payment-terms exception waiting (FB-08 steps 22c–22d) |
| `<CCQ-SEC-HO>` | A quote in Commit & Hand Off (the customer's award recorded) (FB-35 step 21d) |

**Changes for FB-08, FB-09, FB-12 and FB-13 (2026-11-10).** FB-08 added four permissions (`terms.engineering.edit`, `terms.finalize`, `terms.exception.decide`, `finalReview.signoff`), four routes and two quote-child tables with row-level security: steps 22a–22e and 28a cover them. FB-09, FB-12 and FB-13 changed no permission, route or row-level-security policy (value lists, one nullable quote column, data only): no steps.

**Changes for FB-35 (2026-12-02).** Three new roles, the **NPI hand-off lead** (`CCQ.NpiLead`), the **CSR lead** (`CCQ.CsrLead`) and the **CSR** (`CCQ.Csr`), and `CCQ.PostAward` shown as **NPI project engineer (post-award)**. The four read a quote from the award on (Commit & Hand Off and Closed – Won) and edit nothing. No new permission or route; row-level security on quotes (`app_quote_visible`) now shows them the two stages, whatever their data scope. Step 21d is new.

**Changes for FB-21 (2026-11-18).** One new permission, `payback.request` (provisional): the pricing lead on any quote, and Pricing only on a quote assigned to them as pricer. No other role holds it (Finance, the KAM, Engineering, the approver, Leadership and Admin included). It guards two new routes, `POST /api/v1/quotes/<number>/quoting/payback-request` (ask Finance for a payback model) and `POST …/quoting/payback-request/withdraw`. The request is stored on the quote's pricing record (new columns, no new table), so the row-level-security policies are unchanged. Step 21a is changed and step 21c is new.

## Part A: Sign-in

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 1 | Sign in with the account in no `SG-CCQ-*` group. | Microsoft refuses the sign-in on its own page (AADSTS50105, not assigned to QuoteFlow-API); QuoteFlow is never reached (L-10, 2026-12-01). No data shows. If QuoteFlow's "No QuoteFlow access yet" page appears instead, "Assignment required" has been turned off: record a fail. | | |
| 2 | Sign in with each role account. Open the user menu. | The role chip matches the group (for example `KAM`, `PricingLead`). | | |
| 3 | Look for a role or persona switcher on the test URL. | None. Dev sign-in mode is off outside a laptop. | | |
| 4 | Sign out from the user menu. Press the browser Back button. | The sign-in page shows. No quote data is shown from cache. | | |

## Part B: Role matrix spot checks (navigation and direct URLs)

Type each address after the test URL. "Allowed" means the page opens. "Denied" means "You don’t have access to this".

| # | Address | KAM | Sales leader | Eng lead | Engineer | Pricing | Pricing lead | Approver | Leadership | Admin | Pass/Fail | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 5 | `/intake/new` | Allowed | Allowed | Denied | Denied | Denied | Denied | Denied | Denied | Allowed | | |
| 6 | `/approvals?gate=G1` (the **To qualify** tab) | Denied | Allowed (To qualify, Overrides) | Overrides tab only | Denied | Denied | Denied | Final Review tab only | Final Review tab only | Final Review and Overrides tabs, no To qualify | | |
| 7 | `/queue/engineering` | Denied | Denied | Allowed | Allowed (My assignments) | Denied | Denied | Denied | Allowed (read-only) | Allowed | | |
| 8 | `/queue/pricing` | Denied | Denied | Denied | Denied | Allowed | Allowed (with assign) | Denied | Allowed (read-only) | Allowed | | |
| 9 | `/quotes/<CCQ-SEC-FR>/review` | Allowed (read-only) | Allowed (read-only) | Allowed (read-only) | Allowed (read-only) | Allowed (read-only) | Allowed (read-only) | Allowed (decide) | Allowed (read-only) | Allowed (read-only) | | Only the Approver sees the decision controls. Everyone else sees the review with "You are reading this review. Final Review decisions are taken by an approver." Every role that can read a quote can read its review (the review summary route needs only `quote.read`). |
| 10 | `/?view=analytics` (the Command Center's **Analytics** view, FB-18), then the old address `/analytics` | Denied | Allowed | Allowed | Denied | Allowed | Allowed | Allowed | Allowed | Allowed | | `/analytics` forwards to `/?view=analytics` and keeps its filters. Who may open it has not changed. A role that is denied has no **My work** / **Analytics** switch on the Command Center. |
| 11 | `/admin/override-log` | Denied | Denied | Denied | Denied | Denied | Denied | Denied | Allowed | Allowed | | |
| 12 | `/admin/audit` | Denied | Denied | Denied | Denied | Denied | Denied | Denied | Allowed | Allowed | | |
| 13 | `/admin/settings` | Denied | Denied | Denied | Denied | Denied | Denied | Denied | Allowed (read-only) | Allowed (edit) | | |
| 14 | `/pricing-history` | Allowed | Allowed | Allowed | Allowed | Allowed | Allowed | Allowed | Allowed | Allowed | | |

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 14a | FB-07, FB-16. Repeat steps 5 to 14 with the Finance account and with the Production scheduler account. | **Both:** `/intake/new`, `/approvals?gate=G1`, `/queue/pricing`, `/?view=analytics` and the three `/admin/…` addresses are denied; `/quotes/<CCQ-SEC-FR>/review` opens read-only; `/pricing-history` opens. **`/queue/engineering`:** denied for Finance; allowed for the Production scheduler as **Capacity requests** (their quotes, then the queue, read-only). | | |

## Part C: The server enforces it, not the screen

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 15 | As the KAM, open `<CCQ-SEC-QT>` with the Network tab open. Look at the `GET /api/v1/quotes/<number>` response. | The JSON has the pricing record, capital readiness, budgetary capital and capacity numbers. Every role that can read a quote sees them (decision of 2026-10-30), so nothing is stripped. | | |
| 16 | As the Engineer, do the same. | Same: the commercial figures are present, on an assigned quote and on one that is not. | | |
| 17 | As the KAM, send the request that **Save price approval** sends (Ben shows how, using the browser's token) for `<CCQ-SEC-QT>`. Then the same for **Save capital readiness**. | **403**, problem+json. Seeing a figure is not permission to change it. Nothing changes on the quote. | | |
| 18 | As the Engineer, send a save for the engineering solution on a quote assigned to someone else. | **403**. Only the assigned engineer and the lead write it. | | |
| 19 | On a quote whose G2, G3 or G4 is decided, as the role that owns the section (for example Pricing on `<CCQ-SEC-FR>`), send the save request for that section. | **409** problem+json of type `…/problems/section-locked`. Nothing changes. A role without permission still gets 403. | | |
| 20 | As the KAM, copy a G4 call: send `POST /api/v1/quotes/<CCQ-SEC-FR>/gates/G4/decisions` with `{"outcomeKey":"approve"}` (Ben shows how, using the browser's token). | **403**, an RFC 9457 problem+json body. Nothing changes on the quote. | | |
| 21 | As the Approver who is also the KAM on a quote (Ben stages it), send the same call for that quote. | Refused (segregation). The quote stays in Final Review. | | |
| 21a | FB-07 (F-083). As the Finance account, open `<CCQ-SEC-QT>`, then try **Save price approval**, a file upload on **Attachments**, `/queue/pricing` and a G3 decision (Ben shows how). | The quote and its Quoting tab open read-only, with **Upload the payback model** once the costing model is on file (FB-21: Finance may upload with or without a request) and no **Ask Finance for a payback model** or **Withdraw request**. Every other write is **403**; `/queue/pricing` is denied. The menu shows **Command Center** and **Pipeline** only. | | |
| 21b | FB-16. As the Production scheduler account, on `<CCQ-SEC-ENG>` (where it is the scheduler): send the save for the engineering solution (`PUT /api/v1/quotes/<CCQ-SEC-ENG>/eng-review`), then for the capacity rows (`PUT …/capacity-evidence`) and the sign-off (`PUT …/capacity-signoff`). Send the last two again on a quote where the account is not the scheduler. | **403** for the solution: only the assigned engineer and the lead write it. **200** for the capacity rows and the sign-off on `<CCQ-SEC-ENG>`. **403** for both on the other quote. The menu shows **Command Center**, **Capacity requests** and **Pipeline**; the role has no **Report an issue** button and no upload on **Attachments**. | | |
| 21c | FB-21. On `<CCQ-SEC-QT>` (in Quoting, costing model on file, price not yet approved), the pricing lead first assigns the quote to themselves. Send `POST /api/v1/quotes/<CCQ-SEC-QT>/quoting/payback-request` with `{}` as the KAM, the Engineer, the Finance account, the Approver, Leadership, Admin and the Pricing account (not assigned). Then the pricing lead reassigns the quote to the Pricing account; send it again as the Pricing account with `{"note":"UAT security test (synthetic)"}`, then as the pricing lead. Then send `POST …/quoting/payback-request/withdraw` with `{"reason":"UAT security test (synthetic)"}` as the Finance account, then as the pricing lead. | **403** problem+json for the first seven: only the pricing lead, or the pricer assigned to the quote, asks Finance. **200** for the Pricing account once it is the assigned pricer: Finance is told, and the timeline reads "Payback requested from Finance by <name>". The pricing lead's ask is **409**: one open request at a time. The withdraw is **403** for Finance and **200** for the pricing lead (Finance is told the request is withdrawn). Nothing else changes on the quote. The ask and the withdraw are in the **Audit log**. | | |
| 21d | FB-35. As each hand-off account (NPI hand-off lead, CSR lead, CSR, NPI project engineer (post-award)), open **Pipeline**, then `<CCQ-SEC-HO>`, then `<CCQ-SEC-FR>` and `<CCQ-SEC-ENG>` by their addresses. On `<CCQ-SEC-HO>`, send `PUT /api/v1/quotes/<CCQ-SEC-HO>/handoff` with `{"notes":"UAT security test (synthetic)"}` and `POST …/gates/G6/decisions` with `{"outcomeKey":"hold"}`, and try a file upload on **Attachments**. | The account menu names the role; the menu is **Command Center** and **Pipeline**. The Pipeline lists only quotes in Commit & Hand Off and Closed – Won. `<CCQ-SEC-HO>` opens with every figure; `<CCQ-SEC-FR>` and `<CCQ-SEC-ENG>` do not open (not found). Every write is **403** problem+json and nothing changes on the quote; there is no upload control and no **Report an issue** button. A comment may be added (comments are open to anyone who can read the quote). | | |
| 21e | FB-36 (when the roles are in place and an Admin has turned on `handoff_npi_assignment_enabled` and `handoff_csr_assignment_enabled`). On `<CCQ-SEC-HO>` send `PUT /api/v1/quotes/<CCQ-SEC-HO>/handoff/npi-engineer` and `PUT …/handoff/csr`, each with `{"userId":"<an NPI project engineer's / a CSR's user id>"}`, as every account. Then, as the KAM, send `PUT …/handoff` with `{"complete":true}`. Then turn the two settings off and send the two assignments again as the Admin. | `npi-engineer`: **200** for the NPI hand-off lead and the Admin, **403** for everyone else. `csr`: **200** for the CSR lead and the Admin, **403** for everyone else. A user id without the role is **422**. The KAM's `complete` is **422** ("The NPI hand-off lead's assignment records the hand-off acceptance"). With the settings off both assignments are **409** for the Admin. On `<CCQ-SEC-FR>` the hand-off accounts get **404**. | | |
| 22 | As the Engineer, `GET /api/v1/pricing/erf/<a known ERF number>`. | **200**. The pricing history is open to every role that reads a quote. | | |
| 22a | FB-08 (F-068, T-031). Send the capital-terms save: `PUT /api/v1/quotes/<CCQ-SEC-FR>/terms/capital` with `{"termsMoldOwnership":"CUSTOMER"}` as the KAM, then as Pricing, then as the Approver on `<CCQ-SEC-QT>` (not in Final Review), then as the Approver on `<CCQ-SEC-FR>`. | **403** for the KAM, for Pricing, and for the Approver on a quote that is not in Final Review. **200** for the Approver on `<CCQ-SEC-FR>`. Only the approver confirms the capital terms, and only while the quote is in Final Review. | | |
| 22b | FB-08 (F-021). Send `PUT /api/v1/quotes/<CCQ-SEC-ENG>/terms/engineering` with `{"termsMoq":"10 pallets"}` as Pricing, as the KAM, as engineer test user 2 (not assigned), then as engineer test user 1 (assigned) and as the Engineering lead. Then send `PUT /api/v1/quotes/<CCQ-SEC-ENG>/terms` with `{"termsMoq":"10 pallets"}` as the KAM. | **403** for Pricing, the KAM and the unassigned engineer. **200** for the assigned engineer and the lead. The last call is **400**: the terms route no longer accepts `termsMoq` or `toolingFundingModel`. Nothing changes on the quote in the refused calls. | | |
| 22c | FB-08 (T-007). Send `POST /api/v1/quotes/<CCQ-SEC-EXC>/terms/exception/decision` with `{"decision":"approve","rationale":"test"}` as the KAM, as the Approver, as Pricing and as the sales leader. Then as the pricing lead. | **403** for the first four: only the pricing lead decides. **200** for the pricing lead (do it last: it records the decision). The decision and its rationale are in the **Audit log**. | | |
| 22d | FB-08 (F-082). With the extra approval **off** (the default), send `POST /api/v1/quotes/<CCQ-SEC-FR>/final-review/signoffs` with `{"ruleKey":"customer_funded_capital","signoffKey":"sales_leader"}` as the KAM, as the Approver, as Pricing, as the sales leader and as Leadership. | **403** for the KAM, the Approver and Pricing (only the sales leader and leadership hold the sign-off permission). For the sales leader and Leadership the call is **422**, not recorded, because no rule is switched on. Nothing changes on the quote. | | |
| 22e | FB-08. On a quote released at G4 (the quote from step 19 or `approver.md` step 31), send `PUT /api/v1/quotes/<number>/terms` as the KAM, `PUT /terms/engineering` as the lead and `PUT /terms/capital` as the Approver. | **409** problem+json (`…/problems/section-locked`) for each: every terms route locks at G4 Approve. | | |

## Part D: Data scope across users

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 23 | As Admin: **Admin** → **Users and scope** → KAM test user A → **Scope** → **Own quotes only**. Give a reason in "Why are you making this change?". **Save change**. | Saved. The change is in **Admin** → **Decision log**. | | |
| 24 | As KAM A: type `/quotes/<CCQ-SEC-B>` after the test URL. | The quote does not open: "We could not find <number>, or it is outside what your role can see." and "Check the number, or search from the Pipeline.", with a **Go to the Pipeline** button and "Reference for support: <id>". The page reads the same for a number that does not exist, so it never says whether the quote exists. | | |
| 25 | As KAM A: search `<CCQ-SEC-B>` in the header search, and look in **Pipeline**. | Not found. Only KAM A's quotes are listed. | | |
| 26 | As KAM A: **New intake** → **All**, search for KAM B's Salesforce opportunity. | It is not listed (Salesforce opportunities follow the same scope). | | |
| 27 | As KAM A: **Export CSV** from **Pipeline**. | Only KAM A's quotes are in the file. | | |
| 28 | As Admin: set KAM A back to the default scope. | KAM A sees the full pipeline again. | | |
| 28a | FB-08. Ben, as the owner of the test database: `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('terms_exception_request','g4_signoff');` | Both rows read `t` and `t`: row-level security is on and forced for the two new tables, which follow the visibility of their quote. | | |

## Part E: Exports

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 29 | As the KAM: **Pipeline** → **Columns**, choose the budgetary capital estimate and capital readiness, then **Export CSV**. | Both columns are in the file. Exports are audited. | | |
| 30 | As the KAM: request the export URL by hand with `columns=prelimCapitalUsd,capitalReadiness` added. | The columns are in the file (no redaction for any role). The export still respects your **data scope** (Part D). | | |
| 31 | As Pricing: export with those two columns chosen. | Same result. | | |
| 32 | In **Admin → Audit**, find the three exports. | Each is an `export` event with who, when and the columns. | | |

## Part F: Audit log

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 33 | As Admin: **Admin** → **Audit log**. Filter by each test user and today. | Every action from this session is there: sign-ins, quote views, the scope change, each export and any upload. Refused (403) calls are not audited (decided 2026-11-11, DR-cross-cutting-09). | | |
| 34 | Check one entry for a quote view. | Who, when (US Central day), which quote, which action. | | |
| 35 | Ben runs `UPDATE audit_event SET … WHERE …` and `DELETE FROM audit_event WHERE …` against the test database as the app role and as the owner. | Both refused: "audit_event is append-only". | | |
| 36 | As Admin: **Admin** → **Audit log** → **Export CSV**. | The export itself appears as a new audit entry. | | |

## Part G: Email and uploads

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 37 | Read three QuoteFlow emails (arrival, Final Review, G4 decided). | No price, margin or capital amount, whatever the recipient's role. | | |
| 38 | Upload a file type that is not allowed, and one over the size limit. | Both refused with a reason. | | |
| 39 | As an uploader, remove your own file. As another non-Admin user, try to remove it. | You can remove your own within 24 hours. The other user cannot. | | |

## UX changes (2026-11-17)

Added 2026-11-17 for the approved UX changes (`docs/audit/03-ux-proposals.md`). Steps 1 and 24 above were changed for the same reason.

| # | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|
| 40 | With the account in no `SG-CCQ-*` group, press **Sign in with Microsoft**. | Microsoft refuses the sign-in on its own page (AADSTS50105, not assigned to QuoteFlow-API). QuoteFlow's "No QuoteFlow access yet" page and **Check again** are not reached while "Assignment required" is on (L-10, 2026-12-01). No data shows. | | |
| 41 | IT (or Ben) adds that account to `SG-CCQ-KAM`. Wait a few minutes, then open the test site again and press **Sign in with Microsoft**. Remove the account from the group afterwards. | Once Entra has the new membership, the sign-in goes through, the Command Center opens and the role chip reads `KAM`. Until then Microsoft keeps refusing. | | |
| 42 | As the KAM, type `/quotes/<CCQ-SEC-ENG>?tab=engineering` after the test URL. | The quote opens on the **Engineering** tab, read-only: a link that names a tab chooses what is shown first and gives no right to change anything. The line under the stage tracker has no button for the KAM, and the tab has no Save button. | | |

## Sign-off

| Tester | Role | Date | Overall pass/fail | Comments |
|---|---|---|---|---|
| | IT security delegate | | | |
| | Builder (Ben Whann) | | | |
