ALTER TABLE "role_permission" DROP CONSTRAINT IF EXISTS "role_permission_permission_check";--> statement-breakpoint
ALTER TABLE "gate_definition" DROP CONSTRAINT IF EXISTS "gate_definition_decider_permission_check";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "npi_engineer_id" uuid;--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "npi_assigned_by" uuid;--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "npi_assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "csr_user_id" uuid;--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "csr_assigned_by" uuid;--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "csr_assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "handoff_record" DROP CONSTRAINT IF EXISTS "handoff_record_npi_engineer_id_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD CONSTRAINT "handoff_record_npi_engineer_id_app_user_id_fk" FOREIGN KEY ("npi_engineer_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_record" DROP CONSTRAINT IF EXISTS "handoff_record_npi_assigned_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD CONSTRAINT "handoff_record_npi_assigned_by_app_user_id_fk" FOREIGN KEY ("npi_assigned_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_record" DROP CONSTRAINT IF EXISTS "handoff_record_csr_user_id_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD CONSTRAINT "handoff_record_csr_user_id_app_user_id_fk" FOREIGN KEY ("csr_user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_record" DROP CONSTRAINT IF EXISTS "handoff_record_csr_assigned_by_app_user_id_fk";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD CONSTRAINT "handoff_record_csr_assigned_by_app_user_id_fk" FOREIGN KEY ("csr_assigned_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_check" CHECK ("role_permission"."permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage'));--> statement-breakpoint
ALTER TABLE "gate_definition" ADD CONSTRAINT "gate_definition_decider_permission_check" CHECK ("gate_definition"."decider_permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage'));--> statement-breakpoint
ALTER TABLE "handoff_record" DROP CONSTRAINT IF EXISTS "handoff_record_npi_assignment_check";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD CONSTRAINT "handoff_record_npi_assignment_check" CHECK (("handoff_record"."npi_engineer_id" is null) = ("handoff_record"."npi_assigned_at" is null) and ("handoff_record"."npi_assigned_by" is null) = ("handoff_record"."npi_assigned_at" is null));--> statement-breakpoint
ALTER TABLE "handoff_record" DROP CONSTRAINT IF EXISTS "handoff_record_csr_assignment_check";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD CONSTRAINT "handoff_record_csr_assignment_check" CHECK (("handoff_record"."csr_user_id" is null) = ("handoff_record"."csr_assigned_at" is null) and ("handoff_record"."csr_assigned_by" is null) = ("handoff_record"."csr_assigned_at" is null));--> statement-breakpoint
-- ── FB-36 (hand-written): who receives an award ──────────────────────────────────────────────────────
-- Dec 1 QuoteFlow Sync up, N1201-11 and N1201-12 (Bailey Schmitt; provisional). The NPI hand-off lead
-- reviews an award and assigns an NPI project engineer (post-award), and that assignment is the hand-off
-- acceptance; a CSR lead assigns the CSR. Each half is behind its own app setting, seeded OFF, so with
-- both off nothing changes for anyone.
--
-- The statements above add the two permissions (handoff.review, handoff.assignCsr) to the two generated
-- CHECK lists built from PERMISSIONS (role_permission.permission, gate_definition.decider_permission;
-- dropped and re-added with the full list, as 0045 did), and six nullable columns on handoff_record:
-- npi_engineer_id / npi_assigned_by / npi_assigned_at and csr_user_id / csr_assigned_by /
-- csr_assigned_at, uuid and timestamptz only (nothing for the Fabric companions, rule 10). Existing rows
-- get nulls: nobody is assigned. Every statement is safe to re-run.
--
-- Config follows 0058 (settings) and 0061 (role_permission): a row that exists is left alone, so an
-- Admin's edit and the business's approval both win. On a fresh database the config tables are empty
-- here, each insert is a no-op and the config seed inserts the same rows.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('handoff_npi_assignment_enabled', 'false',
   'FB-36 (N1201-11, Bailey Schmitt): when on, the customer''s award tells the NPI hand-off lead(s) to review the hand-off and assign an NPI project engineer (post-award); the assignment is the hand-off acceptance (the accepted-by date), the engineer and the KAM are told, and the KAM no longer ticks "Hand-off accepted by the receiving team". When off, the hand-off works as before FB-36: the KAM records the acceptance. Provisional and off until IT creates the NPI hand-off lead role (06 A4d) and Bailey Schmitt confirms the design.'),
  ('handoff_csr_assignment_enabled', 'false',
   'FB-36 (N1201-12, Bailey Schmitt): when on, the customer''s award tells the CSR leads to assign a CSR, and the hand-off card shows the CSR. It never holds up closing the quote. When off, nothing about CSRs is shown or sent. Provisional and off until IT creates the CSR lead and CSR roles (06 A4d), Bailey Schmitt confirms, and the question of how a CSR is chosen for a plant is answered.'),
  ('handoff_npi_help_text', '"The NPI hand-off lead reviews the award and assigns an NPI project engineer (post-award). The assignment is the hand-off acceptance."',
   'FB-36 (N1201-11): the help line above "NPI project engineer (post-award)" on the hand-off card, shown only while handoff_npi_assignment_enabled is on. Provisional wording (Bailey Schmitt).'),
  ('handoff_csr_help_text', '"A CSR lead assigns the CSR who looks after the customer after the award. It does not hold up closing the quote."',
   'FB-36 (N1201-12): the help line above "CSR" on the hand-off card, shown only while handoff_csr_assignment_enabled is on. Provisional wording (Bailey Schmitt).')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- The matrix rows (policy/matrix.ts is the control; role_permission mirrors it). Provisional. Admin holds
-- both, unrestricted, so a quote is never stuck while nobody holds the new roles.
INSERT INTO "role_permission" ("id", "role", "permission", "qualifier", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.role, v.permission, v.qualifier::jsonb, true
FROM (VALUES
  ('NpiLead', 'handoff.review', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('Admin', 'handoff.review', NULL),
  ('CsrLead', 'handoff.assignCsr', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('Admin', 'handoff.assignCsr', NULL)
) AS v(role, permission, qualifier)
WHERE EXISTS (SELECT 1 FROM "role_permission")
ON CONFLICT ("role", "permission") DO NOTHING;
