CREATE TABLE IF NOT EXISTS "quote_item_costing_variant" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"quote_id" uuid NOT NULL,
	"quote_item_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"variant_col" text NOT NULL,
	"chosen_by" uuid NOT NULL,
	"chosen_at" timestamp with time zone NOT NULL,
	"after_g3" boolean DEFAULT false NOT NULL,
	CONSTRAINT "quote_item_costing_variant_col_check" CHECK ("quote_item_costing_variant"."variant_col" ~ '^[A-Z]{1,3}$')
);--> statement-breakpoint
ALTER TABLE "model_summary" DROP CONSTRAINT IF EXISTS "model_summary_attachment_id_unique";--> statement-breakpoint
ALTER TABLE "role_permission" DROP CONSTRAINT IF EXISTS "role_permission_permission_check";--> statement-breakpoint
ALTER TABLE "gate_definition" DROP CONSTRAINT IF EXISTS "gate_definition_decider_permission_check";--> statement-breakpoint
ALTER TABLE "model_summary" ADD COLUMN IF NOT EXISTS "read_no" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "model_summary" ADD COLUMN IF NOT EXISTS "maps_key" text;--> statement-breakpoint
ALTER TABLE "model_summary_field" ADD COLUMN IF NOT EXISTS "variant_col" text;--> statement-breakpoint
ALTER TABLE "model_summary_field" ADD COLUMN IF NOT EXISTS "variant_label" text;--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" DROP CONSTRAINT IF EXISTS "quote_item_costing_variant_created_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" ADD CONSTRAINT "quote_item_costing_variant_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" DROP CONSTRAINT IF EXISTS "quote_item_costing_variant_quote_id_quote_id_fk";--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" ADD CONSTRAINT "quote_item_costing_variant_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" DROP CONSTRAINT IF EXISTS "quote_item_costing_variant_quote_item_id_quote_item_id_fk";--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" ADD CONSTRAINT "quote_item_costing_variant_quote_item_id_quote_item_id_fk" FOREIGN KEY ("quote_item_id") REFERENCES "public"."quote_item"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" DROP CONSTRAINT IF EXISTS "quote_item_costing_variant_attachment_id_attachment_id_fk";--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" ADD CONSTRAINT "quote_item_costing_variant_attachment_id_attachment_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."attachment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" DROP CONSTRAINT IF EXISTS "quote_item_costing_variant_chosen_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" ADD CONSTRAINT "quote_item_costing_variant_chosen_by_app_user_id_fk" FOREIGN KEY ("chosen_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quote_item_costing_variant_item_idx" ON "quote_item_costing_variant" USING btree ("quote_item_id","chosen_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quote_item_costing_variant_quote_idx" ON "quote_item_costing_variant" USING btree ("quote_id");--> statement-breakpoint
ALTER TABLE "model_summary" DROP CONSTRAINT IF EXISTS "model_summary_attachment_read_no_unique";--> statement-breakpoint
ALTER TABLE "model_summary" ADD CONSTRAINT "model_summary_attachment_read_no_unique" UNIQUE("attachment_id","read_no");--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_check" CHECK ("role_permission"."permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'handoff.promiseDate', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField', 'quoting.chooseCostingColumn'));--> statement-breakpoint
ALTER TABLE "gate_definition" ADD CONSTRAINT "gate_definition_decider_permission_check" CHECK ("gate_definition"."decider_permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'handoff.promiseDate', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField', 'quoting.chooseCostingColumn'));--> statement-breakpoint
ALTER TABLE "model_summary" DROP CONSTRAINT IF EXISTS "model_summary_read_no_check";--> statement-breakpoint
ALTER TABLE "model_summary" ADD CONSTRAINT "model_summary_read_no_check" CHECK ("model_summary"."read_no" >= 1);
--> statement-breakpoint
-- ── FB-40 (hand-written): the offer letter reads the real costing workbook ──────────────────────────────
-- Dec 4 QuoteFlow Sync, N1204-01 (Ben Whann, Bailey Schmitt). The statements above, generated and made safe
-- to re-run:
--   - model_summary.read_no (1 for every existing row: the column default backfills them) and the unique
--     (attachment_id, read_no) in place of one summary per version, so "Read the workbook again" inserts
--     the next read. Summaries stay write-once: ccq_app still holds no UPDATE or DELETE (0042).
--   - model_summary.maps_key (text): a fingerprint of the active maps a read was made with, null for older
--     reads, so the Admin bulk read takes a version again only when the maps have changed since.
--   - model_summary_field.variant_col and variant_label (text: Fabric-safe, rule 10).
--   - quote_item_costing_variant (uuid, text, boolean, timestamptz only: no companion needed).
--   - the permission quoting.chooseCostingColumn in the two generated CHECK lists built from PERMISSIONS.
--
-- 1. Row-level security: a quote child, visible when the parent quote is (as 0063's quote_field_flag).
--    Insert-only for the app: a new choice is a new row, the newest per item counts.
ALTER TABLE "quote_item_costing_variant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_item_costing_variant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "quote_item_costing_variant_app" ON "quote_item_costing_variant";--> statement-breakpoint
CREATE POLICY "quote_item_costing_variant_app" ON "quote_item_costing_variant" FOR ALL TO ccq_app
  USING (EXISTS (SELECT 1 FROM quote q WHERE q.id = "quote_item_costing_variant".quote_id))
  WITH CHECK (EXISTS (SELECT 1 FROM quote q WHERE q.id = "quote_item_costing_variant".quote_id));--> statement-breakpoint
DROP POLICY IF EXISTS "quote_item_costing_variant_migrator" ON "quote_item_costing_variant";--> statement-breakpoint
CREATE POLICY "quote_item_costing_variant_migrator" ON "quote_item_costing_variant" FOR ALL TO ccq_migrator USING (true) WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS "quote_item_costing_variant_readonly" ON "quote_item_costing_variant";--> statement-breakpoint
CREATE POLICY "quote_item_costing_variant_readonly" ON "quote_item_costing_variant" FOR SELECT TO ccq_readonly USING (true);--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "quote_item_costing_variant" FROM ccq_app;--> statement-breakpoint
--
-- 2. The setting (provisional, waits on Bailey Schmitt). As 0063: a row that exists is left alone; on a
--    fresh database the config tables are empty here and the config seed inserts the same row.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('costing_column_first_choice_after_g3', 'true',
   'FB-40 (N1204-01): after Pricing approval (G3), may the pricing lead fill a first costing column for an item that has none, until the offer letter is generated? On, so a missed choice never forces a send-back to Quoting. A column G3 approved can never be changed after G3 (that needs a send-back). Off: no choice is accepted after G3. Each late choice is audited and named in the offer letter''s audit row. Provisional until Bailey Schmitt decides.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- 3. The matrix rows (policy/matrix.ts is the control; role_permission mirrors it). Provisional.
INSERT INTO "role_permission" ("id", "role", "permission", "qualifier", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.role, 'quoting.chooseCostingColumn', NULL, true
FROM (VALUES ('Pricing'), ('PricingLead'), ('Admin')) AS v(role)
WHERE EXISTS (SELECT 1 FROM "role_permission")
ON CONFLICT ("role", "permission") DO NOTHING;--> statement-breakpoint
--
-- 4. The costing map switched on, with its variant columns and the offer price per 1,000 pieces
--    (provisional; Gemma Cebolla to confirm). As 0048: only a model_summary_templates row the business has
--    not approved (approved_at null) and no Admin has edited (version 1); a row the guard leaves alone is
--    named in the FB-40 close-out (what to change in Admin → Settings). The erf_costing_pre_makeover entry
--    is replaced by the seed's; every other entry is kept as it is. Re-running writes the same value.
UPDATE "app_setting" s SET "value" = (
    SELECT jsonb_agg(
      CASE WHEN e->>'templateId' = 'erf_costing_pre_makeover'
        THEN '{"templateId":"erf_costing_pre_makeover","label":"ERF costing workbook, pre-makeover layout","kind":"cost_model","active":true,"provisional":true,"note":"FB-14: for the ERF costing layout in use before the costing-template makeover. FB-40 (N1204-01): switched on; fields read the first variant column of the Summary sheet and the capital block; variants read row 4 (the label) and rows 16 (offer_piece_price, per 1,000 pieces proposed), 13, 18 and 22 of each column from B to P, stopping at the first empty label. Gemma Cebolla to confirm the unit and the layout.","recognise":{"sheet":"Summary","labels":[{"ref":"A13","contains":"Total"},{"ref":"A15","contains":"Revenue"},{"ref":"A18","contains":"CM%"},{"sheet":"ECE SUMMARY","ref":"C2","contains":"ECE SUMMARY"}]},"fields":[{"key":"unit_cost","label":"Total cost (first variant)","unit":"usd","type":"number","sheet":"Summary","ref":"B13","headline":true,"proposed":true},{"key":"target_price","label":"Target price (first variant)","unit":"usd_per_1000","type":"number","sheet":"Summary","ref":"B16","headline":true,"proposed":true},{"key":"revenue","label":"Revenue (first variant)","unit":"usd","type":"number","sheet":"Summary","ref":"B15","headline":false,"proposed":true},{"key":"contribution_margin_pct","label":"Contribution margin % (first variant)","unit":"percent","type":"number","sheet":"Summary","ref":"B18","headline":true,"proposed":true},{"key":"contribution_margin_usd","label":"Contribution margin $ on volume (first variant)","unit":"usd","type":"number","sheet":"Summary","ref":"B27","headline":false,"proposed":true},{"key":"annual_volume","label":"Annual volume (first variant)","unit":"units","type":"number","sheet":"Summary","ref":"B22","headline":true,"proposed":true},{"key":"capital_project_total","label":"Capital project total (first size)","unit":"usd","type":"number","sheet":"Summary","ref":"V22","headline":false,"proposed":true},{"key":"capital_net_cost","label":"Net capital cost to Pretium (first size)","unit":"usd","type":"number","sheet":"Summary","ref":"V24","headline":false,"proposed":true}],"variants":{"sheet":"Summary","firstCol":"B","lastCol":"P","labelRow":4,"fields":[{"key":"offer_piece_price","label":"Piece price","unit":"usd_per_1000","type":"number","row":16,"headline":true,"proposed":true},{"key":"unit_cost","label":"Total cost","unit":"usd","type":"number","row":13,"headline":false,"proposed":true},{"key":"contribution_margin_pct","label":"Contribution margin %","unit":"percent","type":"number","row":18,"headline":false,"proposed":true},{"key":"annual_volume","label":"Annual volume","unit":"units","type":"number","row":22,"headline":false,"proposed":true}]},"warnings":{"nonPositive":[],"hurdle":null}}'::jsonb
        ELSE e END
      ORDER BY t.ord)
    FROM jsonb_array_elements(s."value") WITH ORDINALITY AS t(e, ord)
  ), "updated_at" = now()
WHERE s."key" = 'model_summary_templates' AND s."approved_at" IS NULL AND s."version" = 1
  AND jsonb_typeof(s."value") = 'array'
  AND s."value" @> '[{"templateId":"erf_costing_pre_makeover"}]'::jsonb;--> statement-breakpoint
UPDATE "app_setting" SET "description" = replace("description", 'and the pre-makeover ERF costing layout (inactive).', 'and the pre-makeover ERF costing layout (FB-40: switched on, with its variant columns B to P for the per-item offer letter price).'), "updated_at" = now()
WHERE "key" = 'model_summary_templates' AND "approved_at" IS NULL AND "version" = 1
  AND "description" LIKE '%and the pre-makeover ERF costing layout (inactive).%';
