-- ── FB-58 to FB-63 (bundle F, Dec 9 and Dec 10 sessions): intake and help ─────────────────────────────────
-- One migration for the bundle. Each step has its own section below, marked "-- FB-<n>: data." where its
-- config statements start, so each step's migration test runs only its own statements.
--
-- Config follows 0056 / 0059 / 0060 / 0076: a row the business approved (approved_at set) or an Admin edited
-- is left alone. On a fresh database the config tables are empty here: each config statement is a no-op and
-- the seed inserts the same rows. Every statement is safe to re-run. Synthetic data only.
--
-- ── FB-58 (N1210-21, also N1209-13; provisional, waits on Bailey Schmitt, switched off): answers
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
   'FB-58 (N1210-21): when on, a quote that holds one of the answers in flagged_answers shows that entry''s banner (an icon, the label and the answer) on the screens the entry names. A flag never blocks anything and sends nothing. Off = no flag is shown anywhere. Seeded off: provisional until Bailey Schmitt agrees the list of answers that flag with the stakeholders.'),
  ('flagged_answers', '[{"id":"delivered_pricing","field":"price_basis","answers":["DELIVERED"],"label":"Delivered pricing requested: check the freight before quoting","help":"The customer wants a delivered price, so the freight must be in the price.","severity":"warning","showOn":["quoting","final_review","offer_letter"]}]',
   'FB-58 (N1210-21): the answers that raise a flag. Each entry: id (a-z, 0-9, _), field (one of price_basis, freight_type, requested_payment_terms, tooling_funding_model, returnable_dunnage, stock_hold_requested, packaging_type, color_type; any other field is refused), answers (the list codes that flag, or "true" / "false" for a yes/no), label, help, severity (notice or warning) and showOn (quote_header, engineering, quoting, final_review, offer_letter). Finance never sees a flag on a commercial field (price_basis is one). Seed: one entry, delivered pricing (often missed, per the Dec 9 and 10 sessions). PROVISIONAL: Bailey Schmitt agrees the list (returnable dunnage, safety stock, Net terms and a shortfall clause are candidates she named; none is seeded).'),
  ('intake_price_basis_default', 'null',
   'FB-58 (N1210-21): the price basis a new intake starts on when the KAM has not chosen one (a price_basis code such as FOB_PLANT; used only while that entry is active). null = no default: the field starts blank and a blank is a warning at submit, as before. Seeded null (provisional): whether the intake defaults to FOB waits on Ben Whann, because a default also silences the "Delivered or FOB is blank" warning.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
--
-- ── FB-59 (N1210-20, N1210-22; provisional, waits on Bailey Schmitt and the engineering lead): pack-out "Customer accepts
-- several", words for Engineering's "Other", and the customer-specified resin wording. No schema change:
-- Engineering's "Other" note is the existing special_packaging_note (300 characters), so no column is added.
-- FB-59: data.
-- 1. The intake pack-out entry, stored after the list's last entry (shown after the pack-outs, before Other).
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
  SET "meta" = '{"freeText":true}'::jsonb, "version" = "version" + 1, "updated_at" = now()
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
    AND "value" ->> 'packaging_type' = 'How it ships (bulk, bagged, trayed) changes pack-out, labour and freight.';--> statement-breakpoint
--
-- 4. The offer letter's Packaging row for it: letter wording, so a setting (provisional).
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, 'offer_letter_flexible_packaging_text', '"To be confirmed with Engineering"'::jsonb,
  'FB-59 (N1210-20): what the offer letter''s Packaging row prints when the KAM picked "Customer accepts several" (the KAM''s list of ways is internal and is not printed; Engineering chooses the pack method). Up to 120 characters. Provisional: the wording waits on Bailey Schmitt and the engineering lead, and Legal reviews the letter''s wording as a whole (offer_letter_wording_approved).', true
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- ── FB-63 (N1210-26; Bailey Schmitt; provisional): field definitions a user can switch off, and a
-- glossary. No schema change: the per-user switch is a user_preference row (ui.show_field_definitions,
-- a missing row means on), written by the app; the glossary is one setting.
--   glossary_terms: the terms people asked about, DRAFT wording from the build guide, waits on Bailey
--   Schmitt; "Definition to come." where the guide does not support one.
-- FB-63: data.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('glossary_terms', '[{"key":"additive","term":"Additive","plain":"Anything added to the resin, picked from the standard list of additives.","whenToUse":"Pick the additive the customer asked for. Pick Other for a specialty additive and name it in the additives note.","relatedKeys":["let_down_ratio"]},{"key":"let_down_ratio","term":"Letdown ratio (colour letdown %)","plain":"The share of colorant mixed into the resin, as a percentage. Pricing needs it to cost the colour.","whenToUse":"Engineering enters it per item when a colorant is added. For an in-house colour, Pricing reads it from the like item.","relatedKeys":["additive"]},{"key":"pcr","term":"PCR (post-consumer recycled content)","plain":"Post-consumer recycled content.","whenToUse":"Pick the level from the standard levels. Pick Other for a level that is not listed.","relatedKeys":["resin_blend"]},{"key":"mdpe","term":"MDPE","plain":"A blend of HDPE and LDPE (for example 50/50), used for squeezable containers.","whenToUse":"Pick MDPE from the Resin list when that is the material. For any other mix of resins, use Blend of resins.","relatedKeys":["resin_blend"]},{"key":"resin_blend","term":"Blend of resins","plain":"A resin made of two or more resins, each with its share in whole percents totalling 100.","whenToUse":"Use it only when the resin is a mix of resins. Enter each resin and its share. PCR is chosen separately.","relatedKeys":["mdpe","pcr"]},{"key":"oee","term":"OEE (overall equipment effectiveness)","plain":"How much of a line’s theoretical output it really makes. QuoteFlow has no default: Engineering enters it on each capacity row as \"Assumed effectiveness (OEE) %\".","whenToUse":"Enter the effectiveness you expect for that line when you size capacity.","relatedKeys":["assumed_effectiveness","utilization"]},{"key":"assumed_effectiveness","term":"Assumed effectiveness","plain":"The OEE Engineering expects for a line, entered on each capacity row as a percentage.","whenToUse":"Fill it in on every capacity row. It is an input; \"utilization after\" is calculated from it.","relatedKeys":["oee","utilization"]},{"key":"utilization","term":"Utilization before and after","plain":"How loaded a line is: before is the load today, entered by the analyst; after is calculated with this quote’s volume added.","whenToUse":"Enter the before figure on each capacity row; QuoteFlow calculates the after figure.","relatedKeys":["assumed_effectiveness"]},{"key":"neck_finish","term":"Neck finish","plain":"The neck of the container: its diameter, its finish (the thread or closure style) and any special feature.","whenToUse":"Give all three when you know them: Engineering most often has to chase the neck. Pick Custom and describe it if it is not on the list.","relatedKeys":["preform"]},{"key":"preform","term":"Preform","plain":"Definition to come.","whenToUse":"Engineering fills in the two-step (preform) details when the item is made in two steps.","relatedKeys":["neck_finish"]},{"key":"outcome_capture_rate","term":"Outcome capture rate","plain":"The share of proposals that have the customer’s outcome recorded. It counts recorded outcomes against those recorded plus proposals past their validity date with nothing recorded. The target is close to 100%.","whenToUse":"A low rate means outcomes are missing, so the win rate may mislead. Record what happened to each proposal to bring it up.","relatedKeys":[]},{"key":"contribution_margin","term":"Contribution margin","plain":"Definition to come.","whenToUse":"Read it from the costing workbook summary on the quote. Pricing figures are never edited in QuoteFlow.","relatedKeys":[]},{"key":"cer","term":"CER (capital expenditure request)","plain":"The request for capital in Apex. QuoteFlow links a quote to its CER by ID; the CER itself stays in Apex.","whenToUse":"When a quote needs capital, the hand-off records when it is ready for CER development.","relatedKeys":[]},{"key":"moq","term":"MOQ (minimum order quantity)","plain":"Definition to come.","whenToUse":"Engineering sets it with the tooling funding model under the commercial terms.","relatedKeys":[]}]',
   'FB-63 (N1210-26): the glossary at /help/glossary, opened from an "i" on a term or from the help menu. Each term has a key (the link anchor), a plain definition, when to use it, an optional example and related keys. DRAFT wording written from the build guide, waiting on Bailey Schmitt to approve it; "Definition to come." where the guide does not support one. Provisional.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
