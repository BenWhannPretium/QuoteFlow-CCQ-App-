-- ── FB-57 (N1210-19; Dec 10 Notifications call): time budgets from the KAM's needed-by date ───────────
-- Provisional and switched off (time_budget_enabled seeded false). Schema: the new table quote_time_note
-- ("I need more time, because …": uuid, text, date and timestamptz only, so Fabric-safe with no
-- companion) and the value-list key time_extension_reason in the generated CHECK list built from
-- VALUE_LIST_KEYS. No existing row changes. Every statement is safe to re-run.
CREATE TABLE IF NOT EXISTS "quote_time_note" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"quote_id" uuid NOT NULL,
	"stage_key" text NOT NULL,
	"reason_code" text NOT NULL,
	"note" text,
	"new_date" date,
	CONSTRAINT "quote_time_note_note_check" CHECK ("quote_time_note"."note" is null or char_length("quote_time_note"."note") between 1 and 300)
);
--> statement-breakpoint
ALTER TABLE "value_list" DROP CONSTRAINT IF EXISTS "value_list_list_key_check";--> statement-breakpoint
ALTER TABLE "quote_time_note" DROP CONSTRAINT IF EXISTS "quote_time_note_created_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "quote_time_note" ADD CONSTRAINT "quote_time_note_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_time_note" DROP CONSTRAINT IF EXISTS "quote_time_note_quote_id_quote_id_fk";--> statement-breakpoint
ALTER TABLE "quote_time_note" ADD CONSTRAINT "quote_time_note_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quote_time_note_quote_idx" ON "quote_time_note" USING btree ("quote_id","created_at");--> statement-breakpoint
ALTER TABLE "value_list" ADD CONSTRAINT "value_list_list_key_check" CHECK ("value_list"."list_key" in ('product_family', 'market', 'sub_market', 'resin', 'component', 'process_type', 'machine_type', 'plant', 'request_class', 'drawing_status', 'neck_finish', 'packaging_type', 'tooling_funding_model', 'neck_diameter', 'neck_finish_type', 'neck_special_feature', 'pcr_level', 'color_type', 'additive', 'labels_purchased_by', 'decoration_type', 'requested_payment_terms', 'price_basis', 'freight_type', 'tooling_payment_terms', 'mold_ownership', 'pack_method', 'pallet_type', 'intake_source_kind', 'time_extension_reason'));
--> statement-breakpoint
-- FB-57: row-level security. A quote child, visible when the parent quote is (as 0067's
-- quote_item_costing_variant). Insert-only for the app: a note is never changed or removed.
ALTER TABLE "quote_time_note" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_time_note" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "quote_time_note_app" ON "quote_time_note";--> statement-breakpoint
CREATE POLICY "quote_time_note_app" ON "quote_time_note" FOR ALL TO ccq_app
  USING (EXISTS (SELECT 1 FROM quote q WHERE q.id = "quote_time_note".quote_id))
  WITH CHECK (EXISTS (SELECT 1 FROM quote q WHERE q.id = "quote_time_note".quote_id));--> statement-breakpoint
DROP POLICY IF EXISTS "quote_time_note_migrator" ON "quote_time_note";--> statement-breakpoint
CREATE POLICY "quote_time_note_migrator" ON "quote_time_note" FOR ALL TO ccq_migrator USING (true) WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS "quote_time_note_readonly" ON "quote_time_note";--> statement-breakpoint
CREATE POLICY "quote_time_note_readonly" ON "quote_time_note" FOR SELECT TO ccq_readonly USING (true);--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "quote_time_note" FROM ccq_app;
--> statement-breakpoint
-- FB-57: data. Six settings, provisional, word for word as the seed (the switch off, the baseline days
-- placeholders), and the six "I need more time" reasons (value list time_extension_reason, provisional;
-- Other asks for words). As 0079: a row that exists is left alone (an Admin's edit and the business's
-- approval both win); on a fresh database the config tables are empty here, the inserts are no-ops and
-- the config seed inserts the same rows. Safe to re-run.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('time_budget_enabled', 'false',
   'FB-57 (N1210-19): when on, the business days from today to the KAM''s quote needed-by date are shared across the stages from Intake to Final Review in proportion to how long each usually takes; the quote shows one read-only line ("Needed by <date> · <stage>: 3 of 5 days used · Quoting has 3 days after this", or "short by n days"); a daily job tells whoever has the move, in-app (quote.time_budget_over), when their stage has used time_budget_notify_at_pct of its share, with what that leaves the stages after it; and they may answer "I need more time" with a reason. Never changes the needed-by date, a stage, a gate or the priority score. Off = no line, no notice, no "I need more time". Seeded off: provisional until Bailey Schmitt agrees it (not for the first rollout).'),
  ('time_budget_baseline_days', '{"INTAKE":1,"ENG_REVIEW":5,"QUOTING":3,"FINAL_REVIEW":1}',
   'FB-57 (N1210-19): the usual business days (weekdays, US Central; no holiday calendar) each stage takes, by stage key, used until the stage has time_budget_min_history closed stays of its own. Only the stages listed are budgeted. PLACEHOLDERS: Intake 1, Engineering review 5, Quoting 3, Final Review 1 (ten business days, two weeks), from how the ERF ran (N1209-16, Lawrence Monroe: the sales leader within about a day, engineering review in under seven days, about five business days, the whole ERF about a week) and Bailey Schmitt''s goal of one to two weeks. Lower than stalled_reminder_after_days, which are reminder thresholds set on the slow side. Provisional: Bailey Schmitt sets the real numbers.'),
  ('time_budget_min_history', '20',
   'FB-57 (N1210-19): how many closed stays a stage needs (over every quote, the most recent 200 counted) before its own average replaces its baseline day count. Placeholder (20); provisional, waits on Bailey Schmitt.'),
  ('time_budget_notify_at_pct', '100',
   'FB-57 (N1210-19): tell whoever has the move once their stage has used this share of its budget, in per cent (50 to 300; 100 = when it has used all of it). Placeholder (100); provisional, waits on Bailey Schmitt.'),
  ('time_budget_repeat_days', '2',
   'FB-57 (N1210-19): business days between time-budget notices for the same quote and stage, and how long "I need more time" holds them back. Placeholder (2); provisional, waits on Bailey Schmitt.'),
  ('time_budget_max', '2',
   'FB-57 (N1210-19): the most time-budget notices for one quote in one stay in a stage. Placeholder (2); provisional, waits on Bailey Schmitt.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, 'time_extension_reason', v.code, v.label, v.sort, true, v.meta::jsonb, true
FROM (VALUES
  ('WAITING_CUSTOMER', 'Waiting on the customer', 10, '{}'),
  ('WAITING_OTHER_TEAM', 'Waiting on another team', 20, '{}'),
  ('MISSING_INFO', 'Missing information', 30, '{}'),
  ('CAPACITY', 'Capacity', 40, '{}'),
  ('WORKLOAD', 'Workload', 50, '{}'),
  ('OTHER', 'Other', 60, '{"freeText":true}')
) AS v(code, label, sort, meta)
WHERE EXISTS (SELECT 1 FROM "value_list")
ON CONFLICT ("list_key", "code") DO NOTHING;
