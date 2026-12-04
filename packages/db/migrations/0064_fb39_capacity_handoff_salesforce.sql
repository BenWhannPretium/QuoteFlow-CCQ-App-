ALTER TABLE "role_permission" DROP CONSTRAINT IF EXISTS "role_permission_permission_check";--> statement-breakpoint
ALTER TABLE "gate_definition" DROP CONSTRAINT IF EXISTS "gate_definition_decider_permission_check";--> statement-breakpoint
ALTER TABLE "handoff_record" ADD COLUMN IF NOT EXISTS "promise_date" date;--> statement-breakpoint
ALTER TABLE "sf_opportunity_snapshot" ADD COLUMN IF NOT EXISTS "record_type_sf" text;--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_check" CHECK ("role_permission"."permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'handoff.promiseDate', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField'));--> statement-breakpoint
ALTER TABLE "gate_definition" ADD CONSTRAINT "gate_definition_decider_permission_check" CHECK ("gate_definition"."decider_permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'handoff.promiseDate', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField'));--> statement-breakpoint
-- ── FB-39 (hand-written): capacity, hand-off and Salesforce read ─────────────────────────────────────────
-- Dec 2 and Dec 3 feedback, N1203-12 to N1203-14 (provisional). The statements above add the permission
-- handoff.promiseDate to the two generated CHECK lists built from PERMISSIONS (role_permission.permission,
-- gate_definition.decider_permission; dropped and re-added with the full list, as 0063 did), and two
-- nullable columns: handoff_record.promise_date (date) and sf_opportunity_snapshot.record_type_sf (text).
-- Neither needs a Fabric companion (rule 10). Existing rows get nulls: no promise date, record type not
-- known yet (a full Salesforce sync fills it once the setting holds names). Every statement is safe to
-- re-run.
--
-- 1. The setting (N1203-14): which Salesforce opportunity record types the intake offers. Seeded [] (every
-- type), which changes nothing. As 0063: a row that exists is left alone, so an Admin's edit and the
-- business's approval both win. On a fresh database the config tables are empty here, the insert is a
-- no-op and the config seed inserts the same row.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('salesforce_opportunity_record_types', '[]',
   'FB-39 (N1203-14): the Salesforce Opportunity record type names (RecordType.Name, e.g. "New Product Development") the intake may link a CCQ quote to. Empty offers every type (as before FB-39). With names, the Salesforce sync and the live search also read each opportunity''s record type and the intake picker offers only those types; an opportunity already linked to a quote stays linked whatever its type. After you change this list, run a full Salesforce sync (Admin → Integrations → Full re-sync) so every opportunity gets its record type; until then an opportunity whose type is not known yet is still offered. Provisional: waits on Bailey Schmitt with Sarah Brennan''s delegate (Zachary Cairns) to name the types.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- 2. The matrix rows (policy/matrix.ts is the control; role_permission mirrors it). Provisional.
-- N1203-13: handoff.promiseDate for the KAM (own quotes), a sales leader, the NPI hand-off lead (from the
-- award on) and an Admin.
INSERT INTO "role_permission" ("id", "role", "permission", "qualifier", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.role, v.permission, v.qualifier::jsonb, true
FROM (VALUES
  ('KAM', 'handoff.promiseDate', '{"kind":"own"}'),
  ('SalesLeader', 'handoff.promiseDate', NULL),
  ('NpiLead', 'handoff.promiseDate', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('Admin', 'handoff.promiseDate', NULL)
) AS v(role, permission, qualifier)
WHERE EXISTS (SELECT 1 FROM "role_permission")
ON CONFLICT ("role", "permission") DO NOTHING;--> statement-breakpoint
-- N1203-12: the engineering lead no longer signs capacity off. The matrix no longer grants it, so the
-- mirror row goes too (the config seed only adds and refreshes rows; it never removes one). Only the
-- untouched seed row: one the business approved (approved_at set) or an Admin edited (version > 1) is left
-- for a person to look at. Sign-offs the lead already recorded stay valid and in the history (eng_review
-- and audit_event are not touched).
DELETE FROM "role_permission"
WHERE "role" = 'EngLead' AND "permission" = 'capacity.signoff'
  AND "provisional" = true AND "approved_at" IS NULL AND "version" = 1;
