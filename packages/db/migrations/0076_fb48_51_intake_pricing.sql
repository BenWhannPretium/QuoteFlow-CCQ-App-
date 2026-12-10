-- ── FB-48 to FB-51 (bundle B, Dec 9 sessions): intake colour, distributor, pricing view, resin blend ──────
-- One migration for the bundle. Each step has its own section below, marked "-- FB-4x: data." where its
-- config statements start, so each step's migration test runs only its own statements.
--
-- Config follows 0056 / 0059 / 0060: a row the business approved (approved_at set) or an Admin edited (it
-- no longer holds the seeded value) is left alone. On a fresh database the config tables are empty here:
-- each config statement is a no-op and the seed inserts the same rows. Every statement is safe to re-run.
-- Synthetic data only. One jsonb column is added (FB-51 resin_blend, on quote and quote_item), each with its
-- resin_blend_json text companion for Fabric (rule 10); no array column; nothing is dropped or truncated.
--
-- ── FB-48 (N1209-02 to N1209-04, Bailey Schmitt; provisional): colour added, two colour choices, like item.
-- Two new item columns on quote and quote_item (quote mirrors item 1, as every product field does):
--   color_added   boolean NOT NULL DEFAULT false: "Colour is added to the resin".
--   like_item_ref text (60 characters, checked by the API): the KAM's like item.
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "color_added" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "like_item_ref" text;--> statement-breakpoint
ALTER TABLE "quote_item" ADD COLUMN IF NOT EXISTS "color_added" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_item" ADD COLUMN IF NOT EXISTS "like_item_ref" text;--> statement-breakpoint
-- FB-48: data.
-- color_added is not inferred for an old quote or item (it reads false): one that holds a colour keeps it,
-- shown read-only, and its KAM is asked on a rework.
--
-- 1. The colour list: In-house colour (new, needs the like item) and Custom colour. Natural, Stock white and
--    Stock black are kept inactive (old quotes keep their label; an Admin can reactivate them) and lose the
--    HDPE / PP restriction. Only where the list is neither approved nor Admin-edited (no entry approved,
--    none past version 1), so a list is never left half changed. The insert runs first and the updates are
--    one statement, so each reads the list as it stood before this migration; a re-run is a no-op.
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT
  encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  'color_type', 'IN_HOUSE', 'In-house colour', 10, true, '{"likeItem":true}'::jsonb, true
WHERE EXISTS (SELECT 1 FROM "value_list" WHERE "list_key" = 'color_type')
  AND NOT EXISTS (SELECT 1 FROM "value_list" WHERE "list_key" = 'color_type'
    AND ("approved_at" IS NOT NULL OR "version" > 1))
ON CONFLICT ("list_key", "code") DO NOTHING;--> statement-breakpoint
UPDATE "value_list" AS vl
  SET "label" = v.new_label, "active" = v.active, "meta" = vl."meta" - 'resins', "sort" = v.sort,
      "version" = vl."version" + 1, "updated_at" = now()
  FROM (VALUES
    ('CUSTOM', 'Custom color', 'Custom colour', '{"freeText":true}', true, 20),
    ('NATURAL', 'Natural', 'Natural', '{}', false, 30),
    ('STOCK_WHITE', 'Stock white', 'Stock white', '{"resins":["HDPE","PP"]}', false, 40),
    ('STOCK_BLACK', 'Stock black', 'Stock black', '{"resins":["HDPE","PP"]}', false, 50)
  ) AS v(code, label, new_label, meta, active, sort)
  WHERE vl."list_key" = 'color_type' AND vl."code" = v.code AND vl."active"
    AND vl."label" = v.label AND vl."meta" = v.meta::jsonb
    AND NOT EXISTS (SELECT 1 FROM "value_list" o WHERE o."list_key" = 'color_type'
      AND (o."approved_at" IS NOT NULL OR o."version" > 1));--> statement-breakpoint
--
-- 2. The help: color_type is reworded only while it holds the seeded words; color_added and like_item_ref
--    are added only where the key is absent (new entries on the left of `||`, so a key the row holds wins).
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{color_type}', to_jsonb('In-house colour: a colour Pretium already runs; give the like item so Pricing can read its colour cost. Custom colour: describe it and fill in the colour match form.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND "value" ->> 'color_type' = 'Color and additives drive material cost. Describe a custom color. A stock color is the colorant Pretium uses for its stock items at that plant.';--> statement-breakpoint
UPDATE "app_setting"
  SET "value" = jsonb_build_object(
        'color_added', 'Tick this when a colorant is mixed in, so Pricing costs it. Leave it clear when the resin is already that colour or natural.',
        'like_item_ref', 'An item we already make that is closest to this one in size and colour. Use the item number from Salesforce, or the name if you do not have it.'
      ) || "value",
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND (("value" -> 'color_added') IS NULL OR ("value" -> 'like_item_ref') IS NULL);--> statement-breakpoint
--
-- 3. The colour match form link (N1209-04): empty until Cait Catanzaro sends it. Inserted only where absent.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('color_match_form_url', '""',
   'FB-48 (N1209-04): the colour match form a KAM fills in for a custom colour: the Power Portal link Salesforce already shows when its custom-colour box is ticked. Empty or an https URL. While set, the intake shows "Fill in the colour match form" (opens in a new tab) beside a custom colour; while empty it shows only "Pricing uses it to cost the custom colour." The link is never put in a notification or a PDF. Provisional and empty: waits on Cait Catanzaro to send the link.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- ── FB-49 (N1209-05, Lawrence Monroe, agreed by Bailey Schmitt; provisional): a distributor needs the end user.
-- quote.customer_is_distributor boolean NOT NULL DEFAULT false: the KAM's "The customer is a distributor",
-- or an account on intake_distributor_account_ids (then always true). Existing quotes read false; the rule
-- bites only on an intake submitted from now on.
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "customer_is_distributor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- FB-49: data.
-- 1. The distributor account list: empty until Lawrence Monroe and Bailey Schmitt supply it. Only where absent.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('intake_distributor_account_ids', '[]',
   'FB-49 (N1209-05, Lawrence Monroe, agreed by Bailey Schmitt): the Salesforce account ids (15 or 18 characters) Pretium treats as distributors. For a listed account the intake ticks "The customer is a distributor" and the KAM cannot untick it; while a customer is a distributor the end user is required at submit, so Pretium does not quote its own direct business, or another distributor''s, through a distributor. Any other customer can be marked by the KAM. Empty = no account listed (only the KAM''s box). Provisional and empty: waits on Lawrence Monroe and Bailey Schmitt for the list; later this may come from Salesforce (an account type), if the Salesforce owner confirms one exists.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- 2. The help: end_user_name says when it is required (only while it holds 0060's words); the box's help
--    is added where the key is absent.
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{end_user_name}', to_jsonb('The brand or company the product is for, when that is not the customer (for example a retail brand). Required when the customer is a distributor.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND "value" ->> 'end_user_name' = 'The brand or company the product is for, when that is not the customer (for example a retail brand). Optional.';--> statement-breakpoint
UPDATE "app_setting"
  SET "value" = jsonb_build_object(
        'customer_is_distributor', 'Tick this when the customer resells to someone else (a distributor). The end user is then required, so we do not quote our own direct business through a distributor.'
      ) || "value",
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND ("value" -> 'customer_is_distributor') IS NULL;
--> statement-breakpoint
-- ── FB-51 (N1209-06, Bailey Schmitt, confirmed by Ben Whann; provisional): a resin blend as rows.
-- quote_item.resin_blend jsonb NOT NULL DEFAULT '[]': while the item's resin is a blend choice (value_list
-- resin meta blend, seeded BLEND), [{resin, pct}] in the KAM's order; empty for any other resin. quote
-- mirrors item 1 (FB-19). Existing items read [] (no blend). The rules are the domain's (resin-blend.ts).
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "resin_blend" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_item" ADD COLUMN IF NOT EXISTS "resin_blend" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- Fabric (rule 10): jsonb is not mirrored, so each gets a resin_blend_json text companion kept by the
-- zz_fabric_json trigger (0022), re-created with the new column, and back-filled below.
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "resin_blend_json" text;--> statement-breakpoint
COMMENT ON COLUMN "quote"."resin_blend_json" IS 'Fabric copy of resin_blend as JSON text (B-27, trigger-maintained). Not in the Drizzle schema: do not read or write it in the app.';--> statement-breakpoint
ALTER TABLE "quote_item" ADD COLUMN IF NOT EXISTS "resin_blend_json" text;--> statement-breakpoint
COMMENT ON COLUMN "quote_item"."resin_blend_json" IS 'Fabric copy of resin_blend as JSON text (B-27, trigger-maintained). Not in the Drizzle schema: do not read or write it in the app.';--> statement-breakpoint
DROP TRIGGER IF EXISTS zz_fabric_json ON "quote";--> statement-breakpoint
CREATE TRIGGER zz_fabric_json BEFORE INSERT OR UPDATE ON "quote"
  FOR EACH ROW EXECUTE FUNCTION fabric_json_companions('components', 'decoration_types', 'priority_breakdown', 'resin_blend', 'ship_to', 'ship_to_original', 'structured_description');--> statement-breakpoint
DROP TRIGGER IF EXISTS zz_fabric_json ON "quote_item";--> statement-breakpoint
CREATE TRIGGER zz_fabric_json BEFORE INSERT OR UPDATE ON "quote_item"
  FOR EACH ROW EXECUTE FUNCTION fabric_json_companions('components', 'decoration_types', 'resin_blend');--> statement-breakpoint
UPDATE "quote" SET "resin_blend_json" = to_jsonb("resin_blend")::text WHERE "resin_blend_json" IS NULL;--> statement-breakpoint
UPDATE "quote_item" SET "resin_blend_json" = to_jsonb("resin_blend")::text WHERE "resin_blend_json" IS NULL;--> statement-breakpoint
-- FB-51: data.
-- 1. "Blend of resins" (BLEND, meta blend, provisional) before Other. The resin list is owner-approved
--    (Danielle Leu, 2026-11-09, migration 0036), so the entry is added here only where no resin entry is
--    approved and none was edited by an Admin; where the list is approved the config seed adds it on the
--    next start, provisional, until the owner approves it (Ben Whann, 2026-12-10; see FB-51.md).
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT
  encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  'resin', 'BLEND', 'Blend of resins', 60, true, '{"blend":true}'::jsonb, true
WHERE EXISTS (SELECT 1 FROM "value_list" WHERE "list_key" = 'resin')
  AND NOT EXISTS (SELECT 1 FROM "value_list" WHERE "list_key" = 'resin'
    AND ("approved_at" IS NOT NULL OR "version" > 1))
ON CONFLICT ("list_key", "code") DO NOTHING;--> statement-breakpoint
-- 2. MDPE (FB-46, itself an HDPE / LDPE blend) is never a blend row: marked blendPart false (the seed
--    carries the same). Only MDPE exactly as 0074 inserts it (code, label and empty meta, unapproved,
--    never edited; its sort is not checked, as the seed may have moved it): an approved or Admin-edited
--    MDPE, or an Admin's own entry, is left alone. Runs once (the version moves to 2).
UPDATE "value_list"
  SET "meta" = "meta" || '{"blendPart":false}'::jsonb, "version" = "version" + 1, "updated_at" = now()
  WHERE "list_key" = 'resin' AND "code" = 'MDPE' AND "label" = 'MDPE (HDPE / LDPE blend)'
    AND "meta" = '{}'::jsonb AND "approved_at" IS NULL AND "version" = 1;--> statement-breakpoint
-- 3. The most resins in a blend: 4 (provisional; Bailey Schmitt confirms). Only where absent.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('intake_resin_blend_max_rows', '4',
   'FB-51 (N1209-06, Bailey Schmitt, confirmed by Ben Whann): the most rows (resins) a "Blend of resins" may have at intake. A blend needs two rows or more, each a resin from the Resin list (not a blend choice, not Other) with a whole percent, totalling 100. Whole number from 2 to 10. Provisional: Bailey Schmitt confirms four.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- 4. The help: resin is reworded only while it holds the seeded words; resin_blend is added only where absent.
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{resin}',
        to_jsonb('Resin decides the process, the machine and much of the cost. Pick Blend of resins only when the resin is a mix of resins.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND "value" ->> 'resin' = 'Resin decides the process, the machine and much of the cost.';--> statement-breakpoint
UPDATE "app_setting"
  SET "value" = jsonb_build_object(
        'resin_blend', 'Use this only when the resin is a mix of resins. Enter each resin and its share. PCR is chosen separately below.'
      ) || "value",
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND ("value" -> 'resin_blend') IS NULL;
