CREATE TABLE IF NOT EXISTS "intake_field_source" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"draft_id" uuid,
	"quote_id" uuid,
	"field_key" text NOT NULL,
	"item_key" text,
	"source_kind" text NOT NULL,
	"source_note" text NOT NULL,
	"client_app" text NOT NULL,
	"filled_by" uuid NOT NULL,
	"filled_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone,
	"cleared_by" uuid,
	"cleared_reason" text,
	CONSTRAINT "intake_field_source_note_check" CHECK (char_length("intake_field_source"."source_note") between 1 and 200),
	CONSTRAINT "intake_field_source_cleared_reason_check" CHECK ("intake_field_source"."cleared_reason" is null or "intake_field_source"."cleared_reason" in ('edited', 'replaced', 'discarded')),
	CONSTRAINT "intake_field_source_cleared_check" CHECK (("intake_field_source"."cleared_at" is null) = ("intake_field_source"."cleared_reason" is null) and ("intake_field_source"."cleared_at" is null) = ("intake_field_source"."cleared_by" is null)),
	CONSTRAINT "intake_field_source_owner_check" CHECK ("intake_field_source"."quote_id" is not null or "intake_field_source"."draft_id" is not null or "intake_field_source"."cleared_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "value_list" DROP CONSTRAINT IF EXISTS "value_list_list_key_check";--> statement-breakpoint
ALTER TABLE "intake_field_source" DROP CONSTRAINT IF EXISTS "intake_field_source_created_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "intake_field_source" ADD CONSTRAINT "intake_field_source_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_field_source" DROP CONSTRAINT IF EXISTS "intake_field_source_draft_id_quote_draft_id_fk";--> statement-breakpoint
ALTER TABLE "intake_field_source" ADD CONSTRAINT "intake_field_source_draft_id_quote_draft_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."quote_draft"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_field_source" DROP CONSTRAINT IF EXISTS "intake_field_source_quote_id_quote_id_fk";--> statement-breakpoint
ALTER TABLE "intake_field_source" ADD CONSTRAINT "intake_field_source_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_field_source" DROP CONSTRAINT IF EXISTS "intake_field_source_filled_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "intake_field_source" ADD CONSTRAINT "intake_field_source_filled_by_app_user_id_fk" FOREIGN KEY ("filled_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_field_source" DROP CONSTRAINT IF EXISTS "intake_field_source_cleared_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "intake_field_source" ADD CONSTRAINT "intake_field_source_cleared_by_app_user_id_fk" FOREIGN KEY ("cleared_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intake_field_source_draft_idx" ON "intake_field_source" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intake_field_source_quote_idx" ON "intake_field_source" USING btree ("quote_id");--> statement-breakpoint
ALTER TABLE "value_list" ADD CONSTRAINT "value_list_list_key_check" CHECK ("value_list"."list_key" in ('product_family', 'market', 'sub_market', 'resin', 'component', 'process_type', 'machine_type', 'plant', 'request_class', 'drawing_status', 'neck_finish', 'packaging_type', 'tooling_funding_model', 'neck_diameter', 'neck_finish_type', 'neck_special_feature', 'pcr_level', 'color_type', 'additive', 'labels_purchased_by', 'decoration_type', 'requested_payment_terms', 'price_basis', 'freight_type', 'tooling_payment_terms', 'mold_ownership', 'pack_method', 'pallet_type', 'intake_source_kind'));--> statement-breakpoint
-- ── MCP-04 (hand-written): where each assistant-filled intake answer came from ────────────────────────
-- 11-mcp-agents-plan.md P0-4. An assistant's draft save (actor.channel = 'agent') may say where each value
-- came from (`sources` on PATCH /quotes/drafts/:id); the wizard marks those answers until a person changes
-- them. Rows are inserted and cleared (cleared_at, cleared_by, cleared_reason), never deleted.
--
-- The statements above create intake_field_source (text, uuid and timestamptz only: nothing needs a Fabric
-- companion, rule 10) and widen the value-list keys with intake_source_kind (the generated CHECK, dropped
-- and re-added with the full list, as 0055 did). Every statement is safe to re-run.
--
-- 1. Row-level security. A row on an open draft is visible as the draft is (quote_draft RLS: its KAM, and
-- Admin); once submitted (quote_id set, draft_id kept) as the quote is (quote RLS, app_quote_visible). A
-- row whose draft was discarded has neither (its draft_id was set null by the delete, after the discard
-- cleared it): Admin reads it, nobody else. Writes: only the draft's own KAM on a draft row, and on a quote
-- row whoever may see the quote (the KAM's submit and rework). Admin may read a draft but never writes to
-- it (the intake service refuses anyone but the draft's KAM; quote_draft's policy is broader).
ALTER TABLE "intake_field_source" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "intake_field_source" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "intake_field_source_read" ON "intake_field_source";--> statement-breakpoint
CREATE POLICY "intake_field_source_read" ON "intake_field_source" FOR SELECT TO ccq_app
  USING (
    CASE
      WHEN quote_id IS NOT NULL THEN EXISTS (SELECT 1 FROM quote q WHERE q.id = "intake_field_source".quote_id)
      WHEN draft_id IS NOT NULL THEN EXISTS (SELECT 1 FROM quote_draft d WHERE d.id = "intake_field_source".draft_id)
      ELSE 'Admin' = ANY (app_roles())
    END
  );--> statement-breakpoint
DROP POLICY IF EXISTS "intake_field_source_insert" ON "intake_field_source";--> statement-breakpoint
CREATE POLICY "intake_field_source_insert" ON "intake_field_source" FOR INSERT TO ccq_app
  WITH CHECK (
    quote_id IS NULL AND draft_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM quote_draft d WHERE d.id = "intake_field_source".draft_id AND d.owner_user_id = app_user_id())
  );--> statement-breakpoint
DROP POLICY IF EXISTS "intake_field_source_update" ON "intake_field_source";--> statement-breakpoint
CREATE POLICY "intake_field_source_update" ON "intake_field_source" FOR UPDATE TO ccq_app
  USING (
    CASE
      WHEN quote_id IS NOT NULL THEN EXISTS (SELECT 1 FROM quote q WHERE q.id = "intake_field_source".quote_id)
      WHEN draft_id IS NOT NULL THEN EXISTS (SELECT 1 FROM quote_draft d WHERE d.id = "intake_field_source".draft_id AND d.owner_user_id = app_user_id())
      ELSE false
    END
  )
  WITH CHECK (
    CASE
      WHEN quote_id IS NOT NULL THEN EXISTS (SELECT 1 FROM quote q WHERE q.id = "intake_field_source".quote_id)
      WHEN draft_id IS NOT NULL THEN EXISTS (SELECT 1 FROM quote_draft d WHERE d.id = "intake_field_source".draft_id AND d.owner_user_id = app_user_id())
      ELSE false
    END
  );--> statement-breakpoint
DROP POLICY IF EXISTS "intake_field_source_migrator" ON "intake_field_source";--> statement-breakpoint
CREATE POLICY "intake_field_source_migrator" ON "intake_field_source" FOR ALL TO ccq_migrator USING (true) WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS "intake_field_source_readonly" ON "intake_field_source";--> statement-breakpoint
CREATE POLICY "intake_field_source_readonly" ON "intake_field_source" FOR SELECT TO ccq_readonly USING (true);--> statement-breakpoint
-- A source is cleared, never deleted, and the app never truncates (rule 10).
REVOKE TRUNCATE, DELETE ON "intake_field_source" FROM ccq_app;--> statement-breakpoint
--
-- 2. The source kinds (rule 4: a value list, provisional until Ben approves them). As 0055: an entry that
-- exists is left alone (an Admin's edit or an approval wins). On a fresh database value_list is empty here,
-- the insert is a no-op and the config seed inserts the same rows.
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, v.list_key, v.code, v.label, v.sort, true, '{}'::jsonb, true
FROM (VALUES
  ('intake_source_kind', 'email', 'E-mail', 10),
  ('intake_source_kind', 'drawing', 'Drawing', 20),
  ('intake_source_kind', 'bid_file', 'Bid file', 30),
  ('intake_source_kind', 'salesforce', 'Salesforce', 40),
  ('intake_source_kind', 'other', 'Other', 50)
) AS v(list_key, code, label, sort)
WHERE EXISTS (SELECT 1 FROM "value_list")
ON CONFLICT ("list_key", "code") DO NOTHING;
