# FB-42 · Roles: Finance sees only its payback upload, a Product engineer role (post-award, read-only), each CSR lead assigns from their own team, and "Pricer" on screen

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **Wave 1** · one draft PR · branch `claude/fb-42-roles-finance-csr-teams`

**Ports:** Postgres `5473` · `E2E_PORT=3290` `E2E_DEV_API_PORT=3291` `E2E_WEB_PORT=4199`

**Migration:** `0067_fb42_roles_finance.sql`, journal `when` **1795150000015** (a starting point: recompute from `origin/main` per the ground rules).

**Feedback items:** N1204-11 to N1204-15 (`docs/build-guide/feedback/inputs/feedback-2026-12-04.md`).

**Tracker rows it follows:**
- FB-07 (the Finance role and the payback model);
- FB-21 (payback request);
- FB-35 (hand-off roles);
- FB-36 (NPI and CSR assignment);
- Ben's rule 2 decision of 2026-10-30, which this step changes for Finance only.

**Running beside you:**
- **FB-40** (offer letter) adds model-summary routes. You change who may read a summary by kind; keep both sides on a rebase.
- **FB-41** (Final Review) does not touch the Price approval section.
- **From the other orchestrator, FB-39**, which edits:
  - `matrix.ts`: removes the Engineering lead from `capacity.signoff` and adds `handoff.promiseDate`;
  - the hand-off card and `outcome-view.ts`: the promise date.

  If FB-39 merges first, rebase and keep both sides.

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-40-to-44-ground-rules.md` in full. This step is **security**: authorization on the server, row-level security, and permission tests for every role.
2. **The asks** (Dec 4 QuoteFlow Sync, Bailey Schmitt and Ben Whann; Dec 1 sync-up notes; Ben's answers of 2026-12-04; paraphrased):
   - **N1204-11. Restrict the Finance role only (Ben, 2026-12-04).**
     - Bailey: Gemma approves the price; Stacy (Finance) only uploads the payback model.
     - She does not want Finance to upload the price approval, "nor do I want her to see the price approval record, or anything, honestly, outside of uploading the payback model".
     - This changes CLAUDE.md rule 2, which says every role sees the figures, **for Finance only**. Every other role keeps what it sees today.
   - **N1204-12.** Ben asked whether a pricer may save the price approval; Bailey: "Yes, I think so." Verify it.
   - **N1204-13.** With the Finance and Pricing roles, Bailey could not tell whether "Pricing" is the pricer. Show the role as **Pricer** on screen; the key `Pricing` and the Entra value `CCQ.Pricing` stay.
   - **N1204-14. A Product engineer role, post-award (Ben, 2026-12-04).** Bailey listed the product engineers among the people to set up (Dec 1). Nothing settles what they do beyond reading the awarded quote, or whether the NPI hand-off lead assigns one.
   - **N1204-15. Each CSR lead assigns from their own team.**
     - Bailey (Dec 1): the CSR leads "get first pass and then would assign it to the appropriate CSR or sales associate"; "we can just use the term CSR".
     - Ben has each lead's team list (outside the repo).
     - An Admin enters the lists after this ships.
3. **Scope.** In:
   - the permission matrix, redaction and row-level security for Finance;
   - the attachments and summaries Finance may read;
   - a new role;
   - the hand-off pickers;
   - role labels;
   - the docs that describe roles (CLAUDE.md rule 2, `01-architecture.md` §3, `06-azure-entra-setup.md`).

   **No Entra or Azure command is run.** Creating roles and assigning people is IT's work, from Ben's request.
4. **You own:**
   - **Domain:**
     - `packages/domain/src/policy/` (`matrix.ts`, `can.ts`, `sensitivity.ts`, `redact.ts` and tests);
     - `packages/domain/src/types/roles.ts`;
     - `packages/domain/src/outcome/handoff-assignment.ts` (the pickers' rules).
   - **API:**
     - `apps/api/src/services/outcome-view.ts` (the picker lists only);
     - the read checks in `apps/api/src/services/attachments.ts` and `routes/v1/attachments.ts` (list, download and model summaries: who may read which kind);
     - `apps/api/src/services/pricing-view.ts` (how a redacted price approval reads);
     - the price gating in `apps/api/src/services/offer-letter.ts`;
     - the `quote.ready_for_roi` sentence in `apps/api/src/emails/render.ts` (~330) only;
     - the Admin settings editor for the new team setting.
   - **Web:**
     - `apps/web/src/components/pricing/QuotingTab.tsx` and the Price approval section of `ReviewScreen.tsx` (the redacted view only);
     - role labels wherever they are defined (`apps/web/src/routes/admin/reports/usage.tsx`, `landing/landings.ts`, `welcome.ts`, `quickstart.ts`, `shell/nav.ts`);
     - a single role-label map if you create one.
   - **Data:**
     - `packages/db/seeds/synthetic/personas.ts` and `apps/web/e2e/personas.ts` (new persona, no real names);
     - migration 0067 with its journal entry and snapshot.
   - **Docs:**
     - `CLAUDE.md` rule 2 (the Finance exception only);
     - `docs/build-guide/01-architecture.md` §3.1 and §3.4;
     - `docs/build-guide/06-azure-entra-setup.md` (a new A4e section);
     - `docs/security/route-inventory.md` (generated);
     - the route registry (append).
   - Their tests, and the UAT scripts and quick-starts for Finance, the hand-off and Admin.

## What the code does today (read 2026-12-04 at `f3fde70f`; verify before relying on it)

### Finance
- **Permissions.** Finance holds `quote.read`, `quote.read.commercialFields`, `roi.upload` and `offer.read` (`packages/domain/src/policy/matrix.ts` ~65, ~88, ~125, ~167). It lacks `quoting.edit`, so it cannot save the price approval. It lacks `payback.request` (`{ PricingLead, Pricing: assignedPricer }`).
- **Row-level security.** Finance is in `app_sees_all_quotes()` (`0031_fb07_costing_roi_price.sql` ~35-38), and in the `pricing_history_record_app_select` role list (last recreated in `0061_fb35_handoff_roles.sql` ~67-69).
- **Redaction.**
  - `redact()` (`policy/redact.ts`) strips nothing when `canSeeCommercialFields(actor)` (`can.ts` ~156). Otherwise it removes what `sensitivity.ts` (~5-65) marks:
    - prices, margins, `est_*`, `prelim_capital_usd`, tooling markup, dunnage cost;
    - the `pricing_record(s)`, `capital_readiness`, ERF and history subtrees;
    - cost lines' amounts;
    - capacity percentages.
  - It is applied in `pricing-view.ts` ~171 (setting `commercialRedacted` ~198), `engineering-view.ts` ~466/~715, `final-review.ts` ~246, `pricing.ts` ~328 and `pricing-history.ts`; scores use `redactScore`.
- **What Finance reads today.**
  - The full pricing record. `apps/api/test/quoting-steps.int.test.ts` ~257 asserts `commercialRedacted` is false.
  - The review summary.
  - Every model summary: `GET /quotes/:qn/model-summaries` needs `commercialFields` (`attachments.ts` ~156, ~447).
  - **Every attachment**, including the costing workbook and the price table (`GET /quotes/:qn/attachments` and `/attachments/:id/download` need only `quote.read`).
  - The ERF and pricing history.
- **The payback flow.**
  - Ask: `POST /quotes/:qn/quoting/payback-request`. It notifies `ROI_OWNER_ROLES = ['Finance']` (`quote.ready_for_roi`).
  - Withdraw: `.../withdraw`.
  - Upload: `POST /quotes/:qn/roi-model` (`roi.upload`). It notifies the pricing leads and the requester.
  - In the UI it is step 2 of `QuotingSteps.tsx` (~61-68, `PaybackRequestPanel` ~202).
- **The redacted Quoting tab** already has a notice (`QuotingTab.tsx` ~113-120).
- **Tests that pin Finance:**
  - `quoting-steps.int.test.ts` ~234-280;
  - `policy/can.test.ts` (`EXPECTED`);
  - `apps/api/test/permissions/matrix.int.test.ts` (every route × every role);
  - `fb21-capital-payback.int.test.ts` ~385;
  - `apps/web/e2e/personas.ts` ~50 and `quoting-steps.spec.ts`.
- **Rule 2's own text** says how to restrict a field again: change the matrix and the `pricing_history_record` RLS policy after a business decision, and update the rule. Ben's decision is that business decision.

### Roles and the hand-off
- **`ROLES`** (`packages/domain/src/types/roles.ts`): KAM, SalesLeader, EngLead, Engineer, ProductionScheduler, Pricing, PricingLead, Finance, Approver, Leadership, Admin, PostAward, NpiLead, CsrLead, Csr.
  - `HANDOFF_ROLES` = PostAward, NpiLead, CsrLead, Csr.
  - `HANDOFF_READ_STAGE_KEYS = ['COMMIT_HANDOFF', 'AWARDED']`.
  - The four hand-off roles get `quote.read`, `offer.read` and `commercialFields` in those stages only.
  - NpiLead also gets `handoff.review`; CsrLead gets `handoff.assignCsr` (matrix ~151-152).
  - Row-level security: `app_quote_visible` has a stage branch for them (`0061` ~55-58).
- **Adding a role touches:**
  - `ROLES` (and `HANDOFF_ROLES` if stage-scoped) and `matrix.ts`;
  - the `role_permission` rows (`packages/db/seeds/config/role-permission.ts` derives from the matrix);
  - a migration for the role CHECK lists on `role_permission`, `user_role` and `stage_definition`, `app_quote_visible` and the `pricing_history_record` array (copy `0061` ~1-6 and ~55-69);
  - personas;
  - `landings.ts` (`LANDINGS`, `LANDING_PRECEDENCE`), `welcome.ts`, `quickstart.ts`;
  - the usage report labels;
  - the tests `can.test.ts`, `roles.test.ts`, `matrix.int`, `rls.int` and `seeds.test`.

  The Drizzle checks and the token mapping follow `ROLES` (`isRole`, prefix `CCQ.`).
- **No in-app role assignment exists.** Roles come from the Entra token. `/admin/users` shows roles read-only.
- **The pickers** (`apps/api/src/services/outcome-view.ts` ~385-393):
  - NPI uses `listActiveUsersWithRoles(db, ['PostAward'])`; CSR uses `['Csr']` (`packages/db/src/repos/pricing.ts` ~83).
  - Every active user with the role is offered, with no per-lead scoping.
  - Users exist only after their first sign-in.
  - Both assignment switches (`handoff_npi_assignment_enabled`, `handoff_csr_assignment_enabled`) are seeded **false** (`0062`).
  - Assign routes: `PUT /quotes/:qn/handoff/npi-engineer` and `/handoff/csr` (`routes/v1/outcome.ts` ~81-117).
- **The Entra runbook** is `docs/build-guide/06-azure-entra-setup.md`. A4d (the hand-off roles) is an IT action not yet done.

## Build

### A. Finance: the payback upload, and nothing commercial (N1204-11)

1. **Permissions.**
   - Remove `quote.read.commercialFields` from Finance in the matrix.
   - Remove Finance from the `pricing_history_record` select policy (recreate it in the migration from its **latest** definition).
   - Redaction then applies to Finance everywhere it applies today. The Quoting tab shows its redacted notice; Final Review's Price approval section shows only "Approved by X on date" and no basis or range.
   - Check every place that renders the price approval for a reader (`QuotingTab.tsx`, `ReviewScreen.tsx` ~781-815, `AtAGlance.tsx` ~375-406) and make the redacted state read cleanly.
2. **Finance keeps** `quote.read`, `roi.upload` and its notifications.
   - Add a permission **`roi.read`**: the payback request, Finance's own uploaded payback files, and the **payback model's** summary.
   - Grant it to Finance and to every role that holds `commercialFields` today, so nobody else loses anything.
   - Finance must be able to read back what it uploads (rule 2: never let a role write what it cannot read).
   - **The offer letter carries the customer's piece prices.** Today `GET /quotes/:qn/offer-letter` needs only `offer.read` and gates prices on the FB-14 summary setting, not on `commercialFields` (`apps/api/src/services/offer-letter.ts` ~419-424).
     - Find out why Finance was granted `offer.read`. If nothing Finance does needs it, remove it from Finance.
     - Otherwise, gate the offer letter's prices, and the generated `offer_letter` attachment kind, on `commercialFields`.
     - Either way, Finance must never receive an offer-letter price (a response-body test).
3. **Attachments by kind.**
   - Listing and downloading a price table, price approval file, pricing-history file or the generated **offer letter** needs `commercialFields`.
   - **The costing workbook is the exception, for now.** Since D-001 / FB-07, Finance builds the payback model from the costing model's assumptions. The `quote.ready_for_roi` email says "Build it from the costing model and upload it on the Quoting tab" (`apps/api/src/emails/render.ts` ~330).
     - Add the setting `finance_reads_costing_workbook`, seeded **`true`** (Finance keeps today's access to the costing **file**), provisional, waiting on Bailey Schmitt (question 2).
     - When it is `false`, the costing workbook needs `commercialFields` like the others. The request email and the Quoting step's words must then not tell Finance to build from it: make that sentence follow the setting (you own that line of `render.ts` and of the Quoting step).
     - Either way, Finance never sees the costing **summary's** figures on screen.
   - A payback model needs `roi.read`.
   - Every other kind keeps `quote.read`.
   - Do it in the service, through the policy, with the list of commercial kinds in config or the existing sensitivity module (not inline in a route).
   - `GET /model-summaries` returns only the kinds the actor may read.
4. **The quote list and Command Center.** Finance still sees every quote (`app_sees_all_quotes`), with redacted figures.
   - Whether Finance should see only quotes with a payback request is **a question, not built**.
   - Make sure no list, dashboard, export, score or offer letter leaks a figure to Finance. Test each route Finance can call: the matrix test, plus response bodies for the quote detail, the review summary, the Quoting view, attachments, model summaries, scores and the offer letter.
5. **Docs.**
   - Change CLAUDE.md rule 2 to say: every role that can read the quote sees the figures **except Finance**, which sees only the payback request, its own payback model and, while `finance_reads_costing_workbook` is on, the costing workbook file it builds the payback from (decided by Ben, 2026-12-04, from Bailey Schmitt's ask).
   - Update `01-architecture.md` §3.4 to match.
   - Update the tests that pinned Finance's access, listing each one in the PR as a deliberate change.

### B. The pricer and the price approval (N1204-12)
- Prove with a test that a user holding only `Pricing` can save the price approval on a quote they are assigned to, and say whether an unassigned pricer can.
- Change nothing unless it fails. If it fails, the fix goes through `quoting.edit` and is listed.

### C. "Pricer" on screen (N1204-13)
1. Wherever a role's name is shown to a person, show `Pricing` as **Pricer**: role chips, the Admin users page, the usage report, landings, quick-starts, notices, the dev role switcher.
2. Keep the role key, the Entra value and the stage `ownerRole` unchanged.
3. If labels are scattered, put them in one map (`ROLE_LABELS`) and use it everywhere.

### D. Product engineer, post-award (N1204-14)
1. **Add the role** `ProductEngineer`: label "Product engineer (post-award)", Entra value `CCQ.ProductEngineer`, provisional. Add it to `HANDOFF_ROLES` so it reads quotes in `COMMIT_HANDOFF` and `AWARDED` only. It gets the same read rights as `PostAward` and **no write permission**.
2. **Migration.**
   - Update the role CHECK lists, `app_quote_visible` (drop-and-recreate by its exact signature from its latest definition) and `role_permission` rows.
   - Add the `pricing_history_record` array only if `PostAward` is in it.
   - Read every role-listing policy in its latest definition, and record your decision for each in the PR.
3. **Who the NPI lead may assign:** a new setting `handoff_npi_assignee_roles`, seeded `["PostAward"]` (today's picker), provisional, waiting on Bailey Schmitt.
   - The NPI picker and the server check read it.
   - Validate it to post-award roles only.
   - Adding `ProductEngineer` there is Bailey's decision, not this step's.
4. **Notices.** The award notices go to whoever they go to today; the new role gets none until Bailey says.
5. **The Entra request.** Add `06-azure-entra-setup.md` **A4e**: the app role `CCQ.ProductEngineer` and the group `SG-CCQ-ProductEngineer`, written like A4d. It is an IT action, not done. No names.
6. **Persona.** A synthetic dev persona and an e2e persona.

### E. CSR teams (N1204-15)
1. **The setting** `csr_teams`: a list of `{ leadEmail, memberEmails[] }`.
   - Seeded **empty**, provisional. Validated: lower-cased emails, no duplicates.
   - Emails, because most people have not signed in yet.
   - **Never seed or commit a real name or email.**
2. **The picker.** When a CSR lead opens the CSR picker:
   - **Matching is case-insensitive on both sides** and checks the user's email and their UPN, as `apps/api/src/services/salesforce.ts` ~68 does. `app_user.email` is stored as Entra sends it (mixed case, and it may be null; `apps/api/src/auth/entra.ts` ~38). This applies to:
     - the lead lookup;
     - the member filter;
     - the server's out-of-team refusal;
     - the Admin "signed in" check.
   - if `csr_teams` has an entry for their email, the picker offers only the active `Csr` users whose emails are in it;
   - otherwise it offers every active `Csr` user, as today.
   - Admin always sees everyone.
   - The server refuses an assignment outside the lead's team when the lead has one.
   - An empty setting changes nothing (a test).
3. **The Admin page.** In Admin → Settings, a small editor for `csr_teams`: per lead, an email and a list of member emails. It is audited like other settings.
   - Show which emails have signed in and hold `Csr`, so Ben can see who still needs the role.
   - If a dedicated editor is too much, the JSON editor with validation and a clear description is acceptable; say so in the PR.
4. **The close-out** tells Ben how to enter the three teams (he holds the list) and that every member, including the sales associates and representatives, needs the `Csr` role from IT.

## Out of scope
- Entra or Azure changes of any kind.
- Restricting Finance to quotes with a payback request (a question).
- What product engineers do, or whether they are notified or assigned.
- CSR leads chosen by plant or customer.
- The roles restructure (N1203-18).
- Switching on the hand-off assignment switches (Ben does that in the test site).

## Tests
**Unit:** `can.test.ts` `EXPECTED`, updated for Finance, `roi.read` and `ProductEngineer`; the attachment-kind rule; the `csr_teams` validation and picker filter; `handoff_npi_assignee_roles` validation.

**Permission matrix:** every new or changed route, allowed and denied for every role in `ROLES`, including `ProductEngineer`.

**Integration (real Postgres):**
- **Finance, from response bodies:**
  - Finance gets a redacted pricing record;
  - no price-table or offer-letter attachment and no cost-model summary;
  - the costing workbook only while `finance_reads_costing_workbook` is `true`, and refused when it is `false`;
  - no offer-letter price;
  - its own payback upload and summary;
  - the payback request.
- Every other role's bodies are unchanged (a test that compares a commercial-field role before and after).
- **Row-level security:**
  - Finance cannot read `pricing_history_record`;
  - `ProductEngineer` reads a quote only in `COMMIT_HANDOFF` and `AWARDED`.
- **The CSR picker:** with and without a team, a refused out-of-team assignment, Admin, and a lead and member whose sign-in email is mixed case.
- **The NPI picker** follows `handoff_npi_assignee_roles`.

**Migration test** (`packages/db/test/fb42-migration.int.test.ts`): the role CHECK lists; the recreated policies; the settings inserted only where absent; an Admin-edited row left alone; re-run; an empty database.

**Playwright:**
- Finance opens the payback notice, uploads a synthetic payback model, and sees no price approval figures or costing files;
- a CSR lead with a synthetic team sees only that team in the picker (with `handoff_csr_assignment_enabled` on in the test only);
- the role chip reads "Pricer".

Check at 1366 × 768 and 390 px, light and dark, with axe.

## Questions to put to Bailey (draft them; send nothing)
1. Should Finance see only quotes where a payback model was requested, or every quote with the figures hidden (as built)?
2. Finance has built the payback model from the costing workbook. Should Finance keep that file (`finance_reads_costing_workbook`, shipped on)? Does it need any figure on screen (the capital estimate, volume, the price)?
3. What does a product engineer do in QuoteFlow after award? Should the NPI hand-off lead be able to assign one, and should they be notified of awards?
4. Should a CSR lead also see the other leads' teams, for cover when someone is away?

## Done when
- [ ] Finance sees no commercial figure, offer-letter price, price table or cost-model summary anywhere, and the costing file only while `finance_reads_costing_workbook` (seeded `true`, provisional) is on; it reads its payback request, uploads and payback summary; every other role sees exactly what it did; CLAUDE.md rule 2 and §3.4 say so
- [ ] the pricer's price approval save is proven by a test
- [ ] "Pricer" is shown wherever a role name is shown; the keys are unchanged
- [ ] `ProductEngineer` exists, post-award, read-only; the NPI picker follows `handoff_npi_assignee_roles` (seeded to today's); A4e is written
- [ ] `csr_teams` (seeded empty) limits each CSR lead's picker on the server; empty changes nothing; an Admin can edit it
- [ ] allowed and denied tests for every role on every changed route; row-level security tests
- [ ] migration 0067 passes `pnpm release:upgrade-check` and its own migration test
- [ ] `pnpm db:dictionary` run; `pnpm verify` passes; close-out file written (ground rules)
