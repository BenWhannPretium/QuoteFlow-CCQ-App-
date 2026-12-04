CREATE TABLE IF NOT EXISTS "quote_field_flag" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"quote_id" uuid NOT NULL,
	"field_key" text NOT NULL,
	"item_key" text,
	"note" text NOT NULL,
	"flagged_by" uuid NOT NULL,
	"flagged_at" timestamp with time zone NOT NULL,
	"gate_decision_id" uuid,
	"cleared_at" timestamp with time zone,
	"cleared_by" uuid,
	CONSTRAINT "quote_field_flag_note_check" CHECK (char_length("quote_field_flag"."note") between 1 and 500),
	CONSTRAINT "quote_field_flag_cleared_check" CHECK ("quote_field_flag"."cleared_by" is null or "quote_field_flag"."cleared_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "role_permission" DROP CONSTRAINT IF EXISTS "role_permission_permission_check";--> statement-breakpoint
ALTER TABLE "gate_definition" DROP CONSTRAINT IF EXISTS "gate_definition_decider_permission_check";--> statement-breakpoint
ALTER TABLE "quote_field_flag" DROP CONSTRAINT IF EXISTS "quote_field_flag_created_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "quote_field_flag" ADD CONSTRAINT "quote_field_flag_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_field_flag" DROP CONSTRAINT IF EXISTS "quote_field_flag_quote_id_quote_id_fk";--> statement-breakpoint
ALTER TABLE "quote_field_flag" ADD CONSTRAINT "quote_field_flag_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_field_flag" DROP CONSTRAINT IF EXISTS "quote_field_flag_flagged_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "quote_field_flag" ADD CONSTRAINT "quote_field_flag_flagged_by_app_user_id_fk" FOREIGN KEY ("flagged_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_field_flag" DROP CONSTRAINT IF EXISTS "quote_field_flag_gate_decision_id_gate_decision_id_fk";--> statement-breakpoint
ALTER TABLE "quote_field_flag" ADD CONSTRAINT "quote_field_flag_gate_decision_id_gate_decision_id_fk" FOREIGN KEY ("gate_decision_id") REFERENCES "public"."gate_decision"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_field_flag" DROP CONSTRAINT IF EXISTS "quote_field_flag_cleared_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "quote_field_flag" ADD CONSTRAINT "quote_field_flag_cleared_by_app_user_id_fk" FOREIGN KEY ("cleared_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quote_field_flag_quote_idx" ON "quote_field_flag" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quote_field_flag_decision_idx" ON "quote_field_flag" USING btree ("gate_decision_id");--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_check" CHECK ("role_permission"."permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField'));--> statement-breakpoint
ALTER TABLE "gate_definition" ADD CONSTRAINT "gate_definition_decider_permission_check" CHECK ("gate_definition"."decider_permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField'));--> statement-breakpoint
-- ── FB-38 (hand-written): flag a field ──────────────────────────────────────────────────────────────────
-- Dec 2 wrap-up, N1203-10 (Ben Whann, Bailey Schmitt; provisional). Whoever may send a quote back to the KAM
-- flags intake answers with a short note; the send-back attaches them (gate_decision_id); the KAM's
-- resubmit clears them. A prototype for Bailey Schmitt to try, so `field_flags_enabled` is seeded OFF: with
-- it off nothing is shown and no flag is accepted, so nothing changes for anyone.
--
-- The statements above create quote_field_flag (text, uuid and timestamptz only: nothing needs a Fabric
-- companion, rule 10) and add the permission quote.flagField to the two generated CHECK lists built from
-- PERMISSIONS (role_permission.permission, gate_definition.decider_permission; dropped and re-added with
-- the full list, as 0062 did). Every statement is safe to re-run.
--
-- 1. Row-level security: a quote child, visible when the parent quote is (as 0055's eng_cost_line).
ALTER TABLE "quote_field_flag" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_field_flag" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "quote_field_flag_app" ON "quote_field_flag";--> statement-breakpoint
CREATE POLICY "quote_field_flag_app" ON "quote_field_flag" FOR ALL TO ccq_app
  USING (EXISTS (SELECT 1 FROM quote q WHERE q.id = "quote_field_flag".quote_id))
  WITH CHECK (EXISTS (SELECT 1 FROM quote q WHERE q.id = "quote_field_flag".quote_id));--> statement-breakpoint
DROP POLICY IF EXISTS "quote_field_flag_migrator" ON "quote_field_flag";--> statement-breakpoint
CREATE POLICY "quote_field_flag_migrator" ON "quote_field_flag" FOR ALL TO ccq_migrator USING (true) WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS "quote_field_flag_readonly" ON "quote_field_flag";--> statement-breakpoint
CREATE POLICY "quote_field_flag_readonly" ON "quote_field_flag" FOR SELECT TO ccq_readonly USING (true);--> statement-breakpoint
-- A flag is cleared, never deleted, and the app never truncates (rule 10).
REVOKE TRUNCATE, DELETE ON "quote_field_flag" FROM ccq_app;--> statement-breakpoint
--
-- 2. The settings (provisional). As 0062: a row that exists is left alone, so an Admin's edit and the
-- business's approval both win. On a fresh database the config tables are empty here, the insert is a no-op
-- and the config seed inserts the same rows.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('field_flags_enabled', 'false',
   'FB-38 (N1203-10, Ben Whann and Bailey Schmitt): when on, whoever may send a quote back to the KAM (the gate''s decider: the sales leader at Qualify, the engineering lead at Feasibility, the pricing lead at Quoting in the seed) can flag the KAM''s intake answers, each with a short note, from the quote''s intake summary. The send-back lists the open flags and sends them to the KAM, whose rework lists them under "What to fix" and outlines each field; resubmitting clears them. When off, nothing about flags is shown and no flag is accepted. Provisional and off until Bailey Schmitt has tried the prototype on the test site.'),
  ('field_flag_note_max_length', '200',
   'FB-38 (N1203-10): the longest note on a flagged field, in characters (20 to 500). Seed 200, Bailey Schmitt''s "about 120 to 200 characters". Provisional.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- 3. The matrix rows (policy/matrix.ts is the control; role_permission mirrors it). Provisional. The outer
-- bound only: the roles holding a gate decider permission. Who may flag a quote is the current gate's
-- configured decider (packages/domain/src/field-flags).
INSERT INTO "role_permission" ("id", "role", "permission", "qualifier", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.role, 'quote.flagField', NULL, true
FROM (VALUES ('KAM'), ('SalesLeader'), ('EngLead'), ('PricingLead'), ('Approver')) AS v(role)
WHERE EXISTS (SELECT 1 FROM "role_permission")
ON CONFLICT ("role", "permission") DO NOTHING;
