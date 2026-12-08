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
-- 1b. Inserted and cleared, never rewritten. The UPDATE policy says which rows a role may change; this
-- guard says what may change, for every role (the ON DELETE SET NULL cascade included):
--   - what the source says (field, kind, note, client, who and when it was filled) never changes;
--   - an open row is cleared once (cleared_at, cleared_by, cleared_reason; the CHECK sets all three);
--     a cleared row stays as it is: no un-clearing, no second clear;
--   - quote_id goes only from null to the quote its open draft row was submitted as
--     (quote_draft.submitted_quote_id), with the item key re-keyed in the same update; item_key never
--     changes otherwise;
--   - draft_id only becomes null, and only on a cleared row with no quote: the delete of a discarded
--     draft, after the discard cleared its rows. An open row orphaned that way is refused here (23514).
-- Refusals are check_violation (23514), like the table's CHECKs.
CREATE OR REPLACE FUNCTION "intake_field_source_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.field_key IS DISTINCT FROM OLD.field_key
     OR NEW.source_kind IS DISTINCT FROM OLD.source_kind
     OR NEW.source_note IS DISTINCT FROM OLD.source_note
     OR NEW.client_app IS DISTINCT FROM OLD.client_app
     OR NEW.filled_by IS DISTINCT FROM OLD.filled_by
     OR NEW.filled_at IS DISTINCT FROM OLD.filled_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'intake_field_source % : what a source says is never rewritten', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.cleared_at IS NOT NULL
     AND (NEW.cleared_at IS DISTINCT FROM OLD.cleared_at
          OR NEW.cleared_by IS DISTINCT FROM OLD.cleared_by
          OR NEW.cleared_reason IS DISTINCT FROM OLD.cleared_reason) THEN
    RAISE EXCEPTION 'intake_field_source % : a cleared source stays cleared', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
    IF OLD.quote_id IS NOT NULL OR OLD.cleared_at IS NOT NULL OR OLD.draft_id IS NULL
       OR NEW.draft_id IS DISTINCT FROM OLD.draft_id
       OR NOT EXISTS (
         SELECT 1 FROM quote_draft d
         WHERE d.id = OLD.draft_id AND d.submitted_quote_id = NEW.quote_id
       ) THEN
      RAISE EXCEPTION 'intake_field_source % : an open source moves only to the quote its draft was submitted as', OLD.id
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.item_key IS DISTINCT FROM OLD.item_key THEN
    RAISE EXCEPTION 'intake_field_source % : the item key changes only with the move to the quote', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.draft_id IS DISTINCT FROM OLD.draft_id
     AND NOT (NEW.draft_id IS NULL AND OLD.quote_id IS NULL AND OLD.cleared_at IS NOT NULL) THEN
    RAISE EXCEPTION 'intake_field_source % : only a discarded draft''s cleared sources lose their draft', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "intake_field_source_guard" ON "intake_field_source";--> statement-breakpoint
CREATE TRIGGER "intake_field_source_guard" BEFORE UPDATE ON "intake_field_source"
  FOR EACH ROW EXECUTE FUNCTION "intake_field_source_guard"();--> statement-breakpoint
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
