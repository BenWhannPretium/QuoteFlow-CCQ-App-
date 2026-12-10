-- ── FB-48 to FB-51 (bundle B, Dec 9 sessions): intake colour, distributor, pricing view, resin blend ──────
-- One migration for the bundle. Each step has its own section below, marked "-- FB-4x: data." where its
-- config statements start, so each step's migration test runs only its own statements.
--
-- Config follows 0056 / 0059 / 0060: a row the business approved (approved_at set) or an Admin edited (it
-- no longer holds the seeded value) is left alone. On a fresh database the config tables are empty here:
-- each config statement is a no-op and the seed inserts the same rows. Every statement is safe to re-run.
-- Synthetic data only. No jsonb or array column is added; nothing is dropped or truncated.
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
-- 1. A quote or item that already holds a colorant (any colour but Natural) gets the box ticked, so a
--    rework keeps its colour and Engineering does not read "Colour added: No" beside a custom colour. The
--    colour code itself is not touched (a retired code stays as it is). Only rows still false.
UPDATE "quote" SET "color_added" = true
  WHERE "color_type" IS NOT NULL AND "color_type" <> 'NATURAL' AND NOT "color_added";--> statement-breakpoint
UPDATE "quote_item" SET "color_added" = true
  WHERE "color_type" IS NOT NULL AND "color_type" <> 'NATURAL' AND NOT "color_added";--> statement-breakpoint
--
-- 2. The colour list: In-house colour (new, needs the like item) and Custom colour. Natural, Stock white and
--    Stock black are kept inactive (old quotes keep their label; an Admin can reactivate them) and lose the
--    HDPE / PP restriction. Each entry only while unapproved and still as seeded (label and meta).
UPDATE "value_list"
  SET "label" = 'Custom colour', "sort" = 20, "version" = "version" + 1, "updated_at" = now()
  WHERE "list_key" = 'color_type' AND "code" = 'CUSTOM' AND "approved_at" IS NULL
    AND "label" = 'Custom color';--> statement-breakpoint
UPDATE "value_list" AS vl
  SET "active" = false, "meta" = vl."meta" - 'resins', "sort" = v.sort,
      "version" = vl."version" + 1, "updated_at" = now()
  FROM (VALUES
    ('NATURAL', 'Natural', '{}', 30),
    ('STOCK_WHITE', 'Stock white', '{"resins":["HDPE","PP"]}', 40),
    ('STOCK_BLACK', 'Stock black', '{"resins":["HDPE","PP"]}', 50)
  ) AS v(code, label, meta, sort)
  WHERE vl."list_key" = 'color_type' AND vl."code" = v.code AND vl."approved_at" IS NULL
    AND vl."active" AND vl."label" = v.label AND vl."meta" = v.meta::jsonb;--> statement-breakpoint
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT
  encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  'color_type', 'IN_HOUSE', 'In-house colour', 10, true, '{"likeItem":true}'::jsonb, true
WHERE EXISTS (SELECT 1 FROM "value_list" WHERE "list_key" = 'color_type')
ON CONFLICT ("list_key", "code") DO NOTHING;--> statement-breakpoint
--
-- 3. The help: color_type is reworded only while it holds the seeded words; color_added and like_item_ref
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
-- 4. The colour match form link (N1209-04): empty until Cait Catanzaro sends it. Inserted only where absent.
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
ON CONFLICT ("key") DO NOTHING;
