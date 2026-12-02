ALTER TABLE "role_permission" DROP CONSTRAINT "role_permission_role_check";--> statement-breakpoint
ALTER TABLE "user_role" DROP CONSTRAINT "user_role_role_check";--> statement-breakpoint
ALTER TABLE "stage_definition" DROP CONSTRAINT "stage_definition_owner_role_check";--> statement-breakpoint
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_role_check" CHECK ("role_permission"."role" in ('KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr'));--> statement-breakpoint
ALTER TABLE "user_role" ADD CONSTRAINT "user_role_role_check" CHECK ("user_role"."role" in ('KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr'));--> statement-breakpoint
ALTER TABLE "stage_definition" ADD CONSTRAINT "stage_definition_owner_role_check" CHECK ("stage_definition"."owner_role" in ('KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr'));--> statement-breakpoint
-- ── FB-35 (hand-written): the hand-off roles ─────────────────────────────────────────────────────────
-- Dec 1 QuoteFlow Sync up, N1201-13 (Bailey Schmitt; provisional). Three new roles, NpiLead (the NPI
-- hand-off lead), CsrLead (a CSR lead) and Csr (a CSR), and PostAward, which is the NPI project engineer
-- (post-award). The four read a quote from the award on, Commit & Hand Off (COMMIT_HANDOFF) and
-- Closed – Won (AWARDED), not earlier, see every figure on it (rule 2) and edit nothing. Assigning them
-- is FB-36. PostAward read Closed – Won only until now.
--
-- The statements above add the three roles to the role CHECK lists (role_permission, user_role,
-- stage_definition). No new table, no new column, no change to quote data.
--
-- Row visibility: app_quote_visible has a fixed argument list used only by the quote_app policy; it is
-- dropped by its exact signature (0045) with the policy and both are recreated, every other branch as
-- 0045 left it. The hand-off roles are not in app_sees_all_quotes (0031): they see the quotes in the two
-- stages whatever their data scope, as PostAward saw Closed – Won. Quote child tables, the offer letters
-- (0048) and the linked Salesforce opportunities (0021) follow the quote, so they need no change.
DROP POLICY IF EXISTS quote_app ON quote;--> statement-breakpoint
DROP FUNCTION IF EXISTS app_quote_visible(uuid, uuid, text, uuid, text, uuid);--> statement-breakpoint
-- Row visibility for a quote. KAM, Engineer and ProductionScheduler follow their data scope:
--   all → every quote; owner → kam_user_id (KAM), assigned_engineer_id (Engineer) or
--   assigned_scheduler_id (ProductionScheduler) is the user; region → quote.region in scope values;
--   account_list → the customer's SF account id in scope values.
-- The hand-off roles (PostAward, NpiLead, CsrLead, Csr; FB-35) see the quotes in Commit & Hand Off and
-- Closed – Won, whatever their scope. No context → nothing.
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
      app_roles() && ARRAY['PostAward', 'NpiLead', 'CsrLead', 'Csr']::text[]
      AND p_stage_key IN ('COMMIT_HANDOFF', 'AWARDED')
    )
$$;--> statement-breakpoint
CREATE POLICY quote_app ON quote FOR ALL TO ccq_app
  USING (app_quote_visible(kam_user_id, assigned_engineer_id, region, customer_id, stage_key, assigned_scheduler_id))
  WITH CHECK (app_quote_visible(kam_user_id, assigned_engineer_id, region, customer_id, stage_key, assigned_scheduler_id));--> statement-breakpoint
-- Rule 2: every role that reads a quote sees its figures, so the three new roles read the pricing-app
-- history like every other role that holds quote.read.commercialFields (0024, 0031, 0045; PostAward
-- already does).
DROP POLICY IF EXISTS pricing_history_record_app_select ON pricing_history_record;--> statement-breakpoint
CREATE POLICY pricing_history_record_app_select ON pricing_history_record FOR SELECT TO ccq_app
  USING (app_roles() && ARRAY['KAM', 'SalesLeader', 'EngLead', 'Engineer', 'ProductionScheduler', 'Pricing', 'PricingLead', 'Finance', 'Approver', 'Leadership', 'Admin', 'PostAward', 'NpiLead', 'CsrLead', 'Csr']::text[]);--> statement-breakpoint
-- The matrix rows (policy/matrix.ts is the control; role_permission mirrors it). Provisional. On a fresh
-- database role_permission is empty here and the config seed inserts the same rows.
INSERT INTO "role_permission" ("id", "role", "permission", "qualifier", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.role, v.permission, v.qualifier::jsonb, true
FROM (VALUES
  ('NpiLead', 'quote.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('NpiLead', 'quote.read.commercialFields', NULL),
  ('NpiLead', 'offer.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('CsrLead', 'quote.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('CsrLead', 'quote.read.commercialFields', NULL),
  ('CsrLead', 'offer.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('Csr', 'quote.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'),
  ('Csr', 'quote.read.commercialFields', NULL),
  ('Csr', 'offer.read', '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}')
) AS v(role, permission, qualifier)
WHERE EXISTS (SELECT 1 FROM "role_permission")
ON CONFLICT ("role", "permission") DO NOTHING;--> statement-breakpoint
-- PostAward's two stage-qualified rows move from Closed – Won to the two stages. The config seed would
-- refresh them at start-up too, but only while untouched (upsertConfig: provisional, unapproved,
-- version 1); this carries the change without the seed. A row the business approved (approved_at set),
-- one an Admin edited (version > 1) or one that no longer holds the previous qualifier is left alone.
UPDATE "role_permission"
SET "qualifier" = '{"kind":"stages","stageKeys":["COMMIT_HANDOFF","AWARDED"]}'::jsonb, "updated_at" = now()
WHERE "role" = 'PostAward' AND "permission" IN ('quote.read', 'offer.read')
  AND "provisional" = true AND "approved_at" IS NULL AND "version" = 1
  AND "qualifier" = '{"kind":"stages","stageKeys":["AWARDED"]}'::jsonb;
