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
