# FB-47 · Reminders for stalled items: in-app, switched off, with the rules in config

> **Bundled (2026-12-09): this step is built in bundle C · Reminders (FB-47 alone), in ONE draft PR on branch `claude/fb-47-stalled-item-reminders`, ports 5483 · 3340 · 3341 · 4204, with ONE migration for the whole bundle.** Read `FB-45-to-51-bundles.md` after the ground rules. Where the lines below say "one draft PR", name a different branch or ports, or say "starts after another step has merged", the bundle file wins.

**Run with:** Claude Code · **Opus 5.5** · **high** effort · **third of three; independent of FB-45 and FB-46, it may run beside either (they share only the append-only files) or after them** · one draft PR · branch `claude/fb-47-stalled-item-reminders`
**Ports:** Postgres `5483` · `E2E_PORT=3340` `E2E_DEV_API_PORT=3341` `E2E_WEB_PORT=4204` · **Migration:** the next free number after `origin/main`'s last journal entry, **if you need one**. Settings and a notification type are data, but an existing environment still needs the new settings inserted, so a guarded data migration is likely (0075 if FB-45 and FB-46 each added one); journal `when` = the largest ever merged to `origin/main` plus 1 (starting point 1795150000026; recompute per the ground rules).
**Feedback items:** N1208-07 (`docs/build-guide/feedback/inputs/feedback-2026-12-08.md`) · **Tracker rows it follows:** FB-05 (notifications), FB-26 (validity expiry job), B-18 (notifications)

---

## Stop check
1. Follow `docs/build-guide/prompts/feedback/FB-45-to-47-ground-rules.md` in full.
2. **The ask** (Dec 8 walkthroughs, from KAMs, sales leaders, the engineering lead and the scheduler; paraphrased): when something has sat too long, send a re-ping so people do not have to remember. Bailey agreed. Notifications are **in-app only** today; email with per-user preferences is planned. The cadence is Bailey's and Ben's to decide offline, so nothing here may start sending until they do.
3. **Scope.** A scheduled job that finds quotes waiting on someone for longer than a configured number of days and tells **the person whose move it is**, and the settings that drive it. **Not** email delivery (the service mailbox is an IT item), user preferences, reminders to a distribution list, capacity-commit notices for a plant list (open: Faron, Lawrence; needs rules), SLA reporting, or escalation to a lead.
4. **You own:** a new job beside `apps/api/src/jobs/validityExpiry.ts` and its registration, a new module `packages/domain/src/notifications/stalled.ts` (pure: which quotes are due, who to tell, the text) with its tests, one notification type in `packages/domain/src/notifications/events.ts`, the settings seeds you add (`packages/db/seeds/config/settings.ts`, `packages/domain/src/config-admin/settings.ts`), a migration **only** if one is needed, the UAT script and quick-start lines, and the tests.

## What the code does today (read 2026-12-09 at `044a2237`, after FB-43 and the MCP steps had merged; verify before relying on it)
- Notifications: types are listed in `packages/domain/src/notifications/events.ts` (`quote.ready_for_eng_review`, `quote.assigned`, `quote.reworked`, `quote.to_qualify`, and more); delivery goes through `apps/api/src/jobs/notificationDispatch.ts`; most types are in-app, some also email (FB-36 emailed four, FB-44 made every task notice open its section). There is no reminder or aging notification.
- A scheduled job pattern exists in `apps/api/src/jobs/validityExpiry.ts` (FB-26).
- **Whose move it is** is already computed for the next-step line: `packages/domain/src/next-step/` gives a party (KAM, engineering lead, pricer, approver, NPI hand-off lead and so on) and a state per quote. Time in stage is tracked and feeds the priority score; the Engineering queue has aging buckets (`eng_queue_aging_days`, `settings.ts` ~551). SLA hours by stage exist as an unset setting (D-20, `settings.ts` ~203).

## Build
1. **Settings** (seeded provisional, waits on Bailey Schmitt): `stalled_reminders_enabled` **`false`**; `stalled_reminder_after_days` (a map from stage key to business days, seeded with a conservative first guess for every stage; **say in the description that the numbers are placeholders** (an input only, from Lawrence Monroe on 2026-12-09, N1209-16, by memory of how the ERF ran: the sales leader qualified within about a day and engineering review took under seven days, five business days; Bailey will use the launch data as the real baseline)); `stalled_reminder_repeat_days` (seed 3); `stalled_reminder_max` (how many reminders per quote and stage, seed 3). **When the switch is off, the job does nothing, writes nothing and every existing test passes unchanged.**
2. **The rule, pure and tested:** a quote is due when its time in its current stage (business days, the way the Engineering queue's aging counts them; reuse that function) is at least the stage's threshold, it is not on hold, closed or waiting on the customer, **and** its next-step party is a person or role that can act. The reminder goes to the **assigned person** for the stage (the assigned engineer, scheduler, pricer, or the KAM who owns the quote) and, where nobody is assigned, to the people who hold the stage's role (use the existing notification recipients function; do not invent a role list). One reminder per quote per stage per repeat interval; stop after the maximum; a new stage or a re-quote starts again.
3. **The notification:** one new type `quote.stalled_reminder`, **in-app only** (not emailed), opening the quote. Text in plain words: "<quote> has been with you for <n> days: <what it is waiting for>." Use the next-step sentence the app already builds (`describeNextStep`) for the second half rather than new wording. The audit event names the quote, the stage, the person and the count.
4. **The job:** runs once a day at an hour set in config (a setting, seeded early morning US Central), idempotent (running it twice in a day sends one), safe to re-run, logs a count. It never changes a quote.
5. **Admin:** the settings appear in the Admin settings editor with their descriptions; a preview of "who would be reminded today" is **not** built (list it as later).
6. **Not built:** email reminders, per-user preferences, a snooze, reminders to a plant or distribution list, escalation to a lead, a reminders report. List them under CUT as later.

## Out of scope
Capacity-commit notices, the QuoteFlow service mailbox, the Salesforce tasks idea (N1208-13), anything that changes a gate, a stage or a permission. **No new permission is needed;** if you think one is, stop and say why.

## Tests
Unit (`stalled.ts`): due and not due at the threshold; business days across a weekend; on hold, closed and waiting-on-customer quotes never due; the recipient with and without an assigned person; the repeat interval; the maximum; a new stage restarts the count; the setting off. Integration (real Postgres): the job with the switch on sends one in-app notice per due quote, none when off, none twice in a day, an audit row each; the existing notification and next-step suites pass unchanged. Migration (only if you added one): the settings inserted only where absent, an Admin-edited row left alone, a re-run, an empty database. No Playwright path needed beyond the notification appearing in the bell with the switch on (one test, 1366 × 768 and 390 px, light and dark, axe).

## Questions to put to Bailey (draft them; send nothing)
1. After how many business days should each stage send its first reminder, and how often should it repeat? (The seeds are placeholders.)
2. Should a reminder also reach the **lead** or the KAM after the third one?
3. Should the reminder be an **email** once the service mailbox exists, and may people turn it off?
4. Should reminders pause for a customer-side wait, and for a quote on hold?

## Done when
- [ ] `stalled_reminders_enabled` seeded **off**; off changes nothing (a test); every setting provisional and described
- [ ] the pure rule and the daily job work with the switch on: one in-app reminder per due quote per interval, to the person whose move it is, capped, audited, idempotent
- [ ] no email, no new permission, no gate or stage change
- [ ] `pnpm verify` passes; a migration only if needed and then it passes `pnpm release:upgrade-check` and its own test; close-out file written (ground rules)
