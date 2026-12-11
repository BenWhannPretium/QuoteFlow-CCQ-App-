-- ── Bundle E: FB-56, FB-57, FB-61, FB-62 (Dec 10 feedback) ───────────────────────────────────────────
-- FB-57 (time budgets) was cut from this bundle: no statement here. FB-61 needs no schema change.
-- FB-56 (N1210-17, N1210-18): which notices email (email_default_modes, seeded empty = every type as built)
-- and "have you sent the offer?" (seeded OFF). Schema: five nullable columns on quote for the sent record
-- (offer_sent_at, offer_sent_note up to 300 characters, offer_sent_by, offer_sent_recorded_at) and the
-- "Not yet" snooze (offer_prompt_snoozed_until). No existing row changes: every new column starts null.
ALTER TABLE "quote" ADD COLUMN "offer_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "offer_sent_note" text;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "offer_sent_by" uuid;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "offer_sent_recorded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "offer_prompt_snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_offer_sent_by_app_user_id_fk" FOREIGN KEY ("offer_sent_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_offer_sent_note_length_check" CHECK ("quote"."offer_sent_note" is null or char_length("quote"."offer_sent_note") <= 300);
--> statement-breakpoint
-- FB-56: data. Four settings, provisional, word for word as the seed. As 0075: a row that exists is left
-- alone (an Admin's edit and the business's approval both win); on a fresh database the config tables are
-- empty here, the insert is a no-op and the config seed inserts the same rows. Safe to re-run.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('email_default_modes', '{}',
   'FB-56 (N1210-17): which notice types are emailed, overriding the built-in choice for the types named here: a map from notice type to "immediate" (an email as it happens) or "none" (in the app only). Empty = every type exactly as built. A morning-digest type and the system notices (integration, delivery and write-back failures) cannot be changed. Each person can still switch email off per type on their own preferences page. Seeded empty: provisional until Bailey Schmitt approves which notices email at launch ("everything a KAM submits reaches the sales leader"; mentions too).'),
  ('offer_sent_prompt_enabled', 'false',
   'FB-56 (N1210-18): when on, the KAM sees "Offers to send" on My quotes (quotes whose offer letter was generated and not recorded as sent, with "Sent on <date>" and "Not yet"), the offer letter card shows "Sent on <date>", and a daily job reminds the KAM in-app (quote.offer_not_sent) offer_sent_prompt_after_days business days after the letter. Nothing is sent to the customer. Off = no block, no card line, no reminder. Seeded off: provisional until Bailey Schmitt agrees the cadence.'),
  ('offer_sent_prompt_after_days', '2',
   'FB-56 (N1210-18): business days (weekdays, US Central) after an offer letter is generated before the KAM is reminded that it is not recorded as sent; also the wait between reminders and how long "Not yet" holds the prompt back. Placeholder (2); provisional, waits on Bailey Schmitt.'),
  ('offer_sent_prompt_max', '2',
   'FB-56 (N1210-18): the most "have you sent the offer?" reminders for one offer letter. Placeholder (2); provisional, waits on Bailey Schmitt.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
-- FB-62 (N1210-25): the "nothing has changed" re-quote. Schema: quote.requote_mode and
-- quote_draft.requote_mode (null = the re-quote as before), and copied_from_quote_id on eng_review,
-- eng_cost_line and capacity_evidence (the expired quote a row was copied from). No existing row changes.
ALTER TABLE "capacity_evidence" ADD COLUMN "copied_from_quote_id" uuid;--> statement-breakpoint
ALTER TABLE "eng_cost_line" ADD COLUMN "copied_from_quote_id" uuid;--> statement-breakpoint
ALTER TABLE "eng_review" ADD COLUMN "copied_from_quote_id" uuid;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "requote_mode" text;--> statement-breakpoint
ALTER TABLE "quote_draft" ADD COLUMN "requote_mode" text;--> statement-breakpoint
ALTER TABLE "capacity_evidence" ADD CONSTRAINT "capacity_evidence_copied_from_quote_id_quote_id_fk" FOREIGN KEY ("copied_from_quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eng_cost_line" ADD CONSTRAINT "eng_cost_line_copied_from_quote_id_quote_id_fk" FOREIGN KEY ("copied_from_quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eng_review" ADD CONSTRAINT "eng_review_copied_from_quote_id_quote_id_fk" FOREIGN KEY ("copied_from_quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_requote_mode_check" CHECK ("quote"."requote_mode" is null or "quote"."requote_mode" in ('full', 'unchanged'));--> statement-breakpoint
ALTER TABLE "quote_draft" ADD CONSTRAINT "quote_draft_requote_mode_check" CHECK ("quote_draft"."requote_mode" is null or ("quote_draft"."requote_of_quote_id" is not null and "quote_draft"."requote_mode" in ('full', 'unchanged')));
--> statement-breakpoint
-- FB-62: data. The two settings (the choice seeded on, the G1 skip seeded off; provisional) and the "Expired" send-back reason (rework, sort 490 as
-- the seed). As FB-56 above: a row that exists is left alone; a no-op on a fresh database. Safe to re-run.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('requote_unchanged_enabled', 'true',
   'FB-62 (N1210-25): when on, starting a linked re-quote of an expired quote asks "Has anything changed for the customer?". "No" copies the expired quote''s engineering inputs, cost lines and capacity inputs (never the calculated utilization, the capacity sign-off, pricing, terms, decisions or the offer letter) for Engineering to re-confirm. G1 Qualify still runs unless requote_unchanged_skip_g1 is on; every later gate runs as usual, and the capacity is re-calculated and signed off again. Read again when the KAM submits: switched off by then, the re-quote is submitted as a full one with nothing copied. Off = the re-quote exactly as before (a new intake, every stage). Seeded on: provisional until Bailey Schmitt approves.'),
  ('requote_unchanged_skip_g1', 'false',
   'FB-62 (N1210-25): when on (with requote_unchanged_enabled on), a "nothing has changed" re-quote skips G1 Qualify: the KAM''s submit sends it straight to Engineering review, because the expired quote was qualified. Off = the sales leader qualifies it like any re-quote. Seeded off: provisional and not approved; waits on Ben Whann and Bailey Schmitt.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "reason_code" ("id", "context", "code", "label", "active", "requires_note", "sort", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, 'rework', 'expired', 'Expired', true, false, 490, true
WHERE EXISTS (SELECT 1 FROM "reason_code")
ON CONFLICT ("context", "code") DO NOTHING;
