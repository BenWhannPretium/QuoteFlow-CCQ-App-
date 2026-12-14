-- ── FB-54 Part A (N1210-05, Dec 10 feedback): the Final Review price check ───────────────────────────
-- No schema change. QuoteFlow holds no price (CLAUDE.md rule 5): the floor and the target are read from the
-- costing workbook through the costing map (keys floor_price and recommended_target_price), which this
-- migration does not touch: the seeded map names neither cell until Pricing does. Part B (a release price
-- held in QuoteFlow) is not built.
-- Data: one setting, OFF and provisional, word for word as the seed. As 0079: a row that exists is left
-- alone (an Admin's edit and the business's approval both win); on a fresh database the config tables are
-- empty here, the insert is a no-op and the config seed inserts the same row. Safe to re-run.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('final_review_price_check_enabled', 'false',
   'FB-54 (N1210-05): when on, the Quoting tab and Final Review show, per item, Pricing''s floor and recommended target price read from the costing workbook (the costing map''s floor_price and recommended_target_price cells) beside the price the offer letter will print, and Final Review warns (PRICE_BELOW_FLOOR, never a block) when that price is below the floor. QuoteFlow holds no price: every figure is read from the workbook. The seeded costing map names no floor or target cell, so the check shows nothing until Pricing names the cells and an Admin adds them to the map. Off = every screen and warning as before FB-54. Seeded off: provisional, waits on Bailey Schmitt and the pricing lead.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
