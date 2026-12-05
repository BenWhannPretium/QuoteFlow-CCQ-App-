ALTER TABLE "role_permission" DROP CONSTRAINT IF EXISTS "role_permission_role_check";--> statement-breakpoint
ALTER TABLE "role_permission" DROP CONSTRAINT IF EXISTS "role_permission_permission_check";--> statement-breakpoint
ALTER TABLE "user_role" DROP CONSTRAINT IF EXISTS "user_role_role_check";--> statement-breakpoint
ALTER TABLE "gate_definition" DROP CONSTRAINT IF EXISTS "gate_definition_decider_permission_check";--> statement-breakpoint
ALTER TABLE "stage_definition" DROP CONSTRAINT IF EXISTS "stage_definition_owner_role_check";--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_role_check" CHECK ("role_permission"."role" in ('KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr', 'ProductEngineer'));--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_check" CHECK ("role_permission"."permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'handoff.promiseDate', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField', 'quoting.chooseCostingColumn', 'roi.read'));--> statement-breakpoint
ALTER TABLE "user_role" ADD CONSTRAINT "user_role_role_check" CHECK ("user_role"."role" in ('KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr', 'ProductEngineer'));--> statement-breakpoint
ALTER TABLE "gate_definition" ADD CONSTRAINT "gate_definition_decider_permission_check" CHECK ("gate_definition"."decider_permission" in ('quote.create', 'quote.read', 'quote.read.commercialFields', 'gate.G1.decide', 'engQueue.read', 'queue.assign', 'engReview.edit', 'gate.G2.decide', 'pricingQueue.read', 'pricingQueue.assign', 'quoting.edit', 'gate.G3.submit', 'roi.upload', 'payback.request', 'finalReview.read', 'gate.G4.decide', 'finalReview.signoff', 'outcome.record', 'quote.requote', 'outcome.assignOwner', 'handoff.edit', 'handoff.review', 'handoff.assignCsr', 'handoff.promiseDate', 'offer.read', 'offer.generate', 'gate.G6.decide', 'terms.edit', 'terms.engineering.edit', 'terms.finalize', 'terms.exception.decide', 'terms.exception.decide.senior', 'capitalFlag.edit', 'capacity.edit', 'capacity.signoff', 'quote.escalate', 'override.request', 'override.approve', 'override.revert', 'overrideLog.read', 'audit.read', 'attachment.upload', 'attachment.removeAny', 'export.csv', 'analytics.read', 'config.read', 'config.manage', 'feedback.submit', 'feedback.triage', 'quote.flagField', 'quoting.chooseCostingColumn', 'roi.read'));--> statement-breakpoint
ALTER TABLE "stage_definition" ADD CONSTRAINT "stage_definition_owner_role_check" CHECK ("stage_definition"."owner_role" in ('KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr', 'ProductEngineer'));--> statement-breakpoint
-- ── FB-42 (hand-written): roles: Finance, the product engineer, CSR teams ──────────────────────────────
-- Dec 4 QuoteFlow Sync, N1204-11 to N1204-15 (Bailey Schmitt, Ben Whann; Ben's answers of 2026-12-04;
-- provisional). The statements above add ProductEngineer to the role CHECK lists (role_permission,
-- user_role, stage_definition) and roi.read to the permission CHECK lists built from PERMISSIONS
-- (role_permission.permission, gate_definition.decider_permission), each dropped and re-added with the
-- full list as 0061 and 0064 did. No new table, no new column, no change to quote data. Every statement
-- below is safe to re-run.
--
-- Every role-listing policy and function, in its latest definition, and what FB-42 does with it:
--   app_sees_all_quotes() (0031): unchanged. Finance still sees every quote, with every figure redacted
--     (whether it should see only quotes with a payback request is a question for Bailey, not built).
--     ProductEngineer is not added: it sees quotes by stage, as the other hand-off roles do.
--   app_quote_visible(...) (0061): recreated with ProductEngineer in the hand-off branch (Commit & Hand
--     Off and Closed – Won), every other branch as 0061 left it.
--   pricing_history_record_app_select (0061): recreated without Finance (N1204-11) and with
--     ProductEngineer (PostAward is in it).
--   app_opportunity_visible(...) (0021): unchanged. It lists KAM and Engineer only; the hand-off roles
--     read the linked opportunity through the quote, so ProductEngineer needs nothing here.
--   audit_event_app_select (0004; Admin, Leadership), notification_* (0004), quote_draft_app (0006),
--   user_preference_* (0016), feedback_* (0023), pricing_history_record insert/update (0019; Admin):
--     unchanged. None names Finance or a hand-off role.
--   The quote child tables (attachment, model_summary, offer_letter, ...) follow the quote: unchanged.
--     Which file kinds and summaries Finance may read is checked in the API, through the policy
--     (policy/attachment-access.ts), because the costing workbook depends on an app setting.
DROP POLICY IF EXISTS quote_app ON quote;--> statement-breakpoint
DROP FUNCTION IF EXISTS app_quote_visible(uuid, uuid, text, uuid, text, uuid);--> statement-breakpoint
-- Row visibility for a quote. KAM, Engineer and ProductionScheduler follow their data scope:
--   all → every quote; owner → kam_user_id (KAM), assigned_engineer_id (Engineer) or
--   assigned_scheduler_id (ProductionScheduler) is the user; region → quote.region in scope values;
--   account_list → the customer's SF account id in scope values.
-- The hand-off roles (PostAward, NpiLead, CsrLead, Csr; FB-35; ProductEngineer, FB-42) see the quotes in
-- Commit & Hand Off and Closed – Won, whatever their scope. No context → nothing.
CREATE FUNCTION app_quote_visible(
  p_kam_user_id uuid,
  p_assigned_engineer_id uuid,
  p_region text,
  p_customer_id uuid,
  p_stage_key text,
  p_assigned_scheduler_id uuid
) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT app_sees_all_quotes()
    OR (
      app_roles() && ARRAY['KAM', 'Engineer', 'ProductionScheduler']::text[]
      AND CASE app_scope_type()
        WHEN 'all' THEN true
        WHEN 'owner' THEN
          ('KAM' = ANY (app_roles()) AND p_kam_user_id = app_user_id())
          OR ('Engineer' = ANY (app_roles()) AND p_assigned_engineer_id = app_user_id())
          OR ('ProductionScheduler' = ANY (app_roles()) AND p_assigned_scheduler_id = app_user_id())
        WHEN 'region' THEN p_region = ANY (app_scope_values())
        WHEN 'account_list' THEN EXISTS (
          SELECT 1 FROM customer c
          WHERE c.id = p_customer_id AND c.sf_account_id = ANY (app_scope_values())
        )
        ELSE false
      END
    )
    OR (
      app_roles() && ARRAY['PostAward', 'NpiLead', 'CsrLead', 'Csr', 'ProductEngineer']::text[]
      AND p_stage_key IN ('COMMIT_HANDOFF', 'AWARDED')
    )
$$;--> statement-breakpoint
CREATE POLICY quote_app ON quote FOR ALL TO ccq_app
  USING (app_quote_visible(kam_user_id, assigned_engineer_id, region, customer_id, stage_key, assigned_scheduler_id))
  WITH CHECK (app_quote_visible(kam_user_id, assigned_engineer_id, region, customer_id, stage_key, assigned_scheduler_id));--> statement-breakpoint
-- Rule 2, with its FB-42 exception: every role that holds quote.read.commercialFields reads the
-- pricing-app history; Finance no longer does (N1204-11), and ProductEngineer does, as PostAward.
DROP POLICY IF EXISTS pricing_history_record_app_select ON pricing_history_record;--> statement-breakpoint
CREATE POLICY pricing_history_record_app_select ON pricing_history_record FOR SELECT TO ccq_app
  USING (app_roles() && ARRAY['KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr', 'ProductEngineer']::text[]);--> statement-breakpoint
-- The matrix rows (policy/matrix.ts is the control; role_permission mirrors it). Provisional. On a fresh
-- database role_permission is empty here and the config seed inserts the same rows.
-- N1204-14: ProductEngineer reads as PostAward. N1204-11: roi.read for Finance and every role that holds
-- quote.read.commercialFields.
INSERT INTO "role_permission" ("id", "role", "permission", "qualifier", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.role, v.permission, v.qualifier::jsonb, true
FROM (VALUES
  ('ProductEngineer', 'quote.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('ProductEngineer', 'quote.read.commercialFields', NULL),
  ('ProductEngineer', 'offer.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('KAM', 'roi.read', NULL),
  ('SalesLeader', 'roi.read', NULL),
  ('EngLead', 'roi.read', NULL),
  ('Engineer', 'roi.read', NULL),
  ('Pricing', 'roi.read', NULL),
  ('PricingLead', 'roi.read', NULL),
  ('Approver', 'roi.read', NULL),
  ('Leadership', 'roi.read', NULL),
  ('Admin', 'roi.read', NULL),
  ('Finance', 'roi.read', NULL),
  ('ProductionScheduler', 'roi.read', NULL),
  ('PostAward', 'roi.read', NULL),
  ('NpiLead', 'roi.read', NULL),
  ('CsrLead', 'roi.read', NULL),
  ('Csr', 'roi.read', NULL),
  ('ProductEngineer', 'roi.read', NULL)
) AS v(role, permission, qualifier)
WHERE EXISTS (SELECT 1 FROM "role_permission")
ON CONFLICT ("role", "permission") DO NOTHING;--> statement-breakpoint
-- N1204-11: Finance no longer holds quote.read.commercialFields or offer.read. The matrix no longer grants
-- them, so the mirror rows go too (the config seed only adds and refreshes rows; it never removes one).
-- Only the untouched seed rows: one the business approved (approved_at set) or an Admin edited
-- (version > 1) is left for a person to look at (the matrix is the control either way).
DELETE FROM "role_permission"
WHERE "role" = 'Finance' AND "permission" IN ('quote.read.commercialFields', 'offer.read')
  AND "provisional" = true AND "approved_at" IS NULL AND "version" = 1;--> statement-breakpoint
-- The three settings (provisional, waiting on Bailey Schmitt), word for word as the seed. As 0064: a row
-- that exists is left alone, so an Admin's edit and the business's approval both win. On a fresh database
-- the config tables are empty here, the insert is a no-op and the config seed inserts the same rows.
--   finance_reads_costing_workbook: true, Finance keeps the costing workbook file it builds from.
--   handoff_npi_assignee_roles: ["PostAward"], the NPI picker as it is.
--   csr_teams: [], every CSR lead offered every active CSR, as now. Never a real name or email here.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('finance_reads_costing_workbook', 'true',
   'FB-42 (N1204-11): while on, Finance may open the costing workbook on the Quoting tab to build the payback model from it (the file only: Finance never sees the costing summary''s figures, the price table, the offer letter or any other figure). When off, the costing workbook needs the figures permission like the price table, and the payback request no longer tells Finance to build from it. Provisional: seeded on (Finance keeps today''s access) until Bailey Schmitt decides.'),
  ('handoff_npi_assignee_roles', '["PostAward"]',
   'FB-42 (N1204-14): the roles the NPI hand-off lead may assign after an award: post-award roles only, PostAward (the NPI project engineer) and ProductEngineer (the product engineer, post-award). Seeded ["PostAward"], the picker as it was. Adding ProductEngineer is Bailey Schmitt''s decision. Provisional.'),
  ('csr_teams', '[]',
   'FB-42 (N1204-15): each CSR lead''s team, as a list of {"leadEmail": "...", "memberEmails": ["...", "..."]}. A CSR lead listed here is offered only the active CSRs whose email or sign-in name is in their team, and the server refuses anyone else; a CSR lead not listed, and an Admin, are offered every active CSR. Emails are matched without regard to case; each lead once, each member once per team. Every member, sales associates and representatives included, needs the Csr role from IT before they appear. Empty ([]) changes nothing. Provisional: the lists are entered by an Admin; the leads and teams come from Bailey Schmitt.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
