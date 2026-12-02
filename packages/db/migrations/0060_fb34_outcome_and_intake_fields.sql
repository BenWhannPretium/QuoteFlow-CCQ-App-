-- FB-34 (N1201-01, N1201-02, N1201-04): outcome and intake fields. Schema: three nullable text columns on
-- quote and one nullable boolean on quote_item (no jsonb, no array, no numeric: Fabric-safe, rule 10), and a
-- length check on the competitor. Nothing is dropped or truncated. Every statement is safe to re-run.
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "end_user_name" text;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "distributor_or_filler_name" text;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "outcome_competitor" text;--> statement-breakpoint
ALTER TABLE "quote_item" ADD COLUMN IF NOT EXISTS "no_channel_conflict_confirmed" boolean;--> statement-breakpoint
ALTER TABLE "quote" DROP CONSTRAINT IF EXISTS "quote_outcome_competitor_length_check";--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_outcome_competitor_length_check" CHECK ("quote"."outcome_competitor" is null or char_length("quote"."outcome_competitor") <= 200);--> statement-breakpoint
--
-- FB-34: data. Config follows 0044 / 0051 / 0058 / 0059: a row the business approved (approved_at set) or an
-- Admin edited is left alone. On a fresh database the config tables are empty here: each config statement
-- is a no-op and the seed inserts the same values. Synthetic data only.
--
-- 1. N1201-01: "Competitor lost to" for quotes already closed Lost, from the closing decision's payload
--    (trimmed, at most 200 characters, a blank skipped). The closing decision is found exactly as
--    apps/api/src/services/outcome-view.ts finds it: the quote's newest decision (decided_at, then id,
--    descending) whose target stage is the quote's stage. The payload copy is not touched. A quote that
--    already has a value keeps it, so a re-run changes nothing.
UPDATE "quote" q
  SET "outcome_competitor" = c."competitor"
  FROM (
    SELECT q2."id" AS "quote_id",
      (SELECT CASE
                WHEN jsonb_typeof(d."payload" -> 'competitor') = 'string'
                THEN left(regexp_replace(d."payload" ->> 'competitor', '^\s+|\s+$', '', 'g'), 200)
              END
         FROM "gate_decision" d
        WHERE d."quote_id" = q2."id" AND d."target_stage_key" = q2."stage_key"
        ORDER BY d."decided_at" DESC, d."id" DESC
        LIMIT 1) AS "competitor"
    FROM "quote" q2
    WHERE q2."status" = 'closed' AND q2."outcome" = 'lost' AND q2."outcome_competitor" IS NULL
  ) c
  WHERE q."id" = c."quote_id" AND c."competitor" IS NOT NULL AND c."competitor" <> '';--> statement-breakpoint
--
-- 2. Settings (provisional). ON CONFLICT: an existing row is left alone.
--    intake_end_user_distributor_max_length (N1201-02): the one limit on "End user" and "Distributor or
--    filler" (the columns have no database length check, so an Admin who raises it never breaks a save).
--    intake_channel_conflict_check_enabled (N1201-04): OFF. While off nothing is shown or stored.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('intake_end_user_distributor_max_length', '200',
   'FB-34 (N1201-02, Bailey Schmitt): the longest "End user" and "Distributor or filler" (characters) the intake accepts. Both are optional free text on the request, not scored, not in any gate rule, and not read from or written to Salesforce. Provisional until Bailey Schmitt says whether they are names or kinds.'),
  ('intake_channel_conflict_check_enabled', 'false',
   'FB-34 (N1201-04, Bailey Schmitt): when on, each item of the intake shows one optional, unchecked box: "No conflict with existing sales channels or distribution agreements for this product" (Salesforce''s "No channel conflict confirmed"). It is never ticked for the KAM and never required. When off, nothing is shown or stored. Provisional and off until Bailey Schmitt hears from the Market Leaders whether a KAM should take this step. Nothing is written to Salesforce.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- 3. N1201-02: the help under the two new intake fields, added only where the key is absent (an Admin's
--    own words for it, or an approved help row, are left alone).
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{end_user_name}', to_jsonb('The brand or company the product is for, when that is not the customer (for example a retail brand). Optional.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND ("value" -> 'end_user_name') IS NULL;--> statement-breakpoint
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{distributor_or_filler_name}', to_jsonb('Who the customer buys through, or who fills the product, when that applies. Optional.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND ("value" -> 'distributor_or_filler_name') IS NULL;
