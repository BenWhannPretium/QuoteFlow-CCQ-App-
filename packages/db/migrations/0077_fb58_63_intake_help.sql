-- ── FB-58 to FB-63 (bundle F, Dec 9 and Dec 10 sessions): intake and help ─────────────────────────────────
-- One migration for the bundle. Each step has its own section below, marked "-- FB-<n>: data." where its
-- config statements start, so each step's migration test runs only its own statements.
--
-- Config follows 0056 / 0059 / 0060 / 0076: a row the business approved (approved_at set) or an Admin edited
-- is left alone. On a fresh database the config tables are empty here: each config statement is a no-op and
-- the seed inserts the same rows. Every statement is safe to re-run. Synthetic data only.
--
-- ── FB-58 (N1210-21, also N1209-13; Lawrence Monroe, Bailey Schmitt; provisional, switched off): answers
-- that raise a flag. No schema change: three settings.
--   flagged_answers_enabled (false): the switch. Off = no flag is shown anywhere.
--   flagged_answers: the list (one entry, delivered pricing), waits on Bailey Schmitt.
--   intake_price_basis_default (null = no default, as before): waits on Ben Whann.
-- FB-58: data.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, CASE WHEN s.value = 'null' THEN NULL ELSE s.value::jsonb END, s.description, true
FROM (VALUES
  ('flagged_answers_enabled', 'false',
   'FB-58 (N1210-21, Lawrence Monroe, Bailey Schmitt): when on, a quote that holds one of the answers in flagged_answers shows that entry''s banner (an icon, the label and the answer) on the screens the entry names. A flag never blocks anything and sends nothing. Off = no flag is shown anywhere. Seeded off: provisional until Bailey Schmitt agrees the list of answers that flag with the stakeholders.'),
  ('flagged_answers', '[{"id":"delivered_pricing","field":"price_basis","answers":["DELIVERED"],"label":"Delivered pricing requested: check the freight before quoting","help":"The customer wants a delivered price, so the freight must be in the price.","severity":"warning","showOn":["quoting","final_review","offer_letter"]}]',
   'FB-58 (N1210-21): the answers that raise a flag. Each entry: id (a-z, 0-9, _), field (one of price_basis, freight_type, requested_payment_terms, tooling_funding_model, returnable_dunnage, stock_hold_requested, packaging_type, color_type; any other field is refused), answers (the list codes that flag, or "true" / "false" for a yes/no), label, help, severity (notice or warning) and showOn (quote_header, engineering, quoting, final_review, offer_letter). Finance never sees a flag on a commercial field (price_basis is one). Seed: one entry, delivered pricing (Lawrence Monroe, Dec 9: "we miss that a lot"). PROVISIONAL: Bailey Schmitt agrees the list (returnable dunnage, safety stock, Net terms and a shortfall clause are candidates she named; none is seeded).'),
  ('intake_price_basis_default', 'null',
   'FB-58 (N1210-21, Lawrence Monroe): the price basis a new intake starts on when the KAM has not chosen one (a price_basis code such as FOB_PLANT; used only while that entry is active). null = no default: the field starts blank and a blank is a warning at submit, as before. Seeded null (provisional): whether the intake defaults to FOB waits on Ben Whann, because a default also silences the "Delivered or FOB is blank" warning.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
--
-- ── FB-59 (N1210-20, N1210-22; Matthew Graden, Bailey Schmitt; provisional): pack-out "Customer accepts
-- several", words for Engineering's "Other", and the customer-specified resin wording. No schema change:
-- Engineering's "Other" note is the existing special_packaging_note (300 characters), so no column is added.
-- FB-59: data.
-- 1. The intake pack-out entry, after the list's last entry (the screens sort A to Z with Other last).
--    Inserted only where the list exists and the code is absent; no other entry is touched.
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT
  encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  'packaging_type', 'FLEXIBLE', 'Customer accepts several',
  (SELECT max("sort") + 10 FROM "value_list" WHERE "list_key" = 'packaging_type'),
  true, '{"freeText":true,"flexible":true}'::jsonb, true
WHERE EXISTS (SELECT 1 FROM "value_list" WHERE "list_key" = 'packaging_type')
ON CONFLICT ("list_key", "code") DO NOTHING;--> statement-breakpoint
--
-- 2. Engineering's Other pack method and pallet type ask for words (meta freeText). Only while the entry is
--    as seeded: no meta, never approved, never edited (version 1).
UPDATE "value_list"
  SET "meta" = '{"freeText":true}'::jsonb, "updated_at" = now()
  WHERE "list_key" IN ('pack_method', 'pallet_type') AND "code" = 'OTHER'
    AND "meta" = '{}'::jsonb AND "approved_at" IS NULL AND "version" = 1;--> statement-breakpoint
--
-- 3. The help: reworded only while it holds the seeded words.
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{resin_customer_specified}', to_jsonb('Tick this only when the customer names the resin itself, so Pricing costs that exact material, not just "polypropylene". A stock resin with a colour mixed in is not customer specified: answer the colour questions instead.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND "value" ->> 'resin_customer_specified' = 'Pricing needs the exact material when the customer dictates it, not just "polypropylene".';--> statement-breakpoint
UPDATE "app_setting"
  SET "value" = jsonb_set("value", '{packaging_type}', to_jsonb('How it ships (bulk, bagged, trayed) changes pack-out, labour and freight. Pick Customer accepts several when the customer will take it more than one way, and list the ways.'::text)),
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND "value" ->> 'packaging_type' = 'How it ships (bulk, bagged, trayed) changes pack-out, labour and freight.';
