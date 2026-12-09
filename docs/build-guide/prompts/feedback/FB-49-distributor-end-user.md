# FB-49 · A distributor customer needs an end user

> **Bundled (2026-12-09): this step is built in bundle B · Intake and Pricing view (FB-48, FB-49, FB-50, then FB-51), in ONE draft PR on branch `claude/fb-48-51-intake-pricing`, ports 5491 · 3430 · 3431 · 4291, with ONE migration for the whole bundle.** Read `FB-45-to-51-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **medium** effort · **second of four; independent, may run beside FB-48 or FB-50** · one draft PR · branch `claude/fb-49-distributor-end-user`
**Ports:** Postgres `5492` · `E2E_PORT=3440` `E2E_DEV_API_PORT=3441` `E2E_WEB_PORT=4292` · **Migration:** the next free number after `origin/main`'s last journal entry (0077 if FB-48 added one); journal `when` = the largest ever merged to `origin/main` plus 1 (starting point 1795150000028; recompute per the ground rules).
**Feedback items:** N1209-05 (`docs/build-guide/feedback/inputs/feedback-2026-12-09.md`) · **Tracker rows it follows:** FB-34 (N1201-02, the end user and distributor fields; N1201-04, the channel check, off)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-48-to-51-ground-rules.md` in full.
2. **The ask** (Dec 9, Lawrence Monroe, agreed by Bailey Schmitt; paraphrased): before a KAM quotes a distributor, the first question is **who the end user is**, so Pretium does not quote its own direct business, or another distributor's, through a distributor. So: if the customer is a distributor, **"End user" is required**. Bailey: fine, as long as it is a standard rule for every distributor. Lawrence also wants the end user known so engineering knows whose business the design targets.
3. **The open point you must settle first: how QuoteFlow knows a customer is a distributor.** Nothing in the app marks it (see below). Do the check in step A before you build anything; do not guess a Salesforce field name.
4. **Scope.** The customer block of intake: a distributor flag and the one rule. **Not** the channel-conflict check behind `intake_channel_conflict_check_enabled` (it stays off and unchanged), a check of the end user against existing customers, or any Salesforce write.
5. **You own:** `packages/contracts/src/intake.ts` and `field-sources.ts`, the quote column and the migration, `packages/domain/src/intake/` (the rule, field flags), `apps/api/src/services/intake.ts` and `intake-facts.ts`, the customer block of `apps/web/src/intake/Steps.tsx` and `model.ts`, `IntakeFacts.tsx` (read-only line), the setting and its admin entry, `packages/mcp/src/intake-schema.ts`, UAT scripts and quick-starts, tests.

## What the code does today (read 2026-12-09 at `a37f95b2`; verify before relying on it)
- `endUserName` and `distributorOrFillerName` are optional free-text fields on the intake's customer block (FB-34; `Steps.tsx` ~285), limited by `intake_end_user_distributor_max_length` (200), not read from or written to Salesforce.
- The Salesforce account read returns an id, a name and a ship-to (`SfAccount` in `packages/contracts/src/salesforce.ts`); there is no account type or channel field in `ACCOUNT_FIELDS` (`packages/integrations/src/salesforce/fieldMap.ts`). Whether the real org has one (an account type, a "distributor" record type) is **not known to this build**.
- Customers are `existing` or `not_yet_established` (rule 7); a distributor is an existing customer.

## Build
### A. Decide the source of the flag (do this first and record it in the PR)
1. Look at `fieldMap.ts`, the Salesforce fixtures and `docs/build-guide/` for any account-level indicator of a distributor. **Do not add a Salesforce field to the read** (the test site reads Pretium's production org and the connector is read-only by rule); if one might exist, put the question to Ben ("does the Salesforce account carry a distributor type, and what is its API name?") and build the setting below, which works without it.
2. **Build the setting-based flag** (this is the plan unless Ben answers otherwise before you start): app setting `intake_distributor_account_ids` (a list of Salesforce account ids, seeded **empty**, provisional, "waits on Lawrence Monroe and Bailey Schmitt to supply the list; later this may come from Salesforce"), editable in the Admin settings editor with a plain-words description. A jsonb setting is fine here if existing list settings are stored the same way; follow one (for example `salesforce_opportunity_record_types`).

### B. The flag and the rule
- New quote boolean `customer_is_distributor` (NOT NULL, default false). On the customer block, under the customer: a checkbox "The customer is a distributor". **When the chosen account's id is in `intake_distributor_account_ids` the box is ticked and cannot be unticked** (a line says "Pretium treats this customer as a distributor."); otherwise the KAM ticks it. (A listed distributor cannot be turned off by the KAM: that is the point of the rule.)
- Rule (domain, unit-tested): while `customer_is_distributor` is true, `end_user_name` is **required** (a blank or spaces-only value blocks, the same way the other required answers block at submit, `MISSING_FIELD:end_user_name`); the label gets the required marker only then. When it is false nothing changes: end user stays optional.
- The rule applies when an intake is **submitted** from now on; quotes already past intake are never blocked by it. A re-quote copies the flag and the end user.
- The read-only intake facts (`IntakeFacts.tsx`) show "Distributor: Yes" and the end user. No gate rule, no new permission.
- Everything that lists intake fields (the MCP intake schema and the field-source registry, the field flags, the export) gets the new field; the guard tests will name the ones you miss. FB-43's "Copy from Item N" does not apply (it is a quote-level field).

## Out of scope
The channel-conflict check; matching the end user against Pretium's direct customers; any Salesforce read or write; a "distributor" list that is not an account id list.

## Tests
Unit: required only while the flag is true; spaces-only blocks; a listed account forces the flag; an unlisted account leaves it to the KAM; the setting empty changes nothing. Integration (real Postgres): the flag saves, audits and copies on a re-quote; submit with the flag and no end user is refused with the problem code; every role in `ROLES` allowed and denied as the intake save already is; Finance sees what it saw. Migration test (`packages/db/test/fb49-migration.int.test.ts`): the column default false, the setting inserted empty only where absent, a re-run, an empty database. Playwright: a KAM picks a listed distributor, cannot submit without an end user, gives one and submits; an unlisted customer submits as before; 1366 × 768 and 390 px, light and dark, axe.

## Questions to put to Bailey and Ben (draft them; send nothing)
1. Lawrence Monroe and Bailey: **which accounts are distributors?** (A short list now; Tricorbraun was the example.)
2. Ben, to the Salesforce owner: does the account carry a distributor type, and may QuoteFlow read it? If yes a later step reads it and the list becomes the exception.
3. Should the end user be checked against existing direct customers later (Lawrence's second concern)? Not built here.

## Done when
- [ ] a distributor flag exists (setting-based list plus the KAM's checkbox) and a distributor customer cannot submit without an end user; everything else submits exactly as before
- [ ] the source of the flag is recorded in the PR (what was checked, what is waiting on Lawrence, Bailey and Ben)
- [ ] migration passes `pnpm release:upgrade-check` and its own migration test; `pnpm db:dictionary` run; `pnpm verify` passes; close-out file written (ground rules)
