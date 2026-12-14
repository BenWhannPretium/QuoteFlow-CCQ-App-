-- ── FB-60 (N1210-23, also N1209-11 and N1209-01 to -04; Ben's brief 2026-12-14): the like-item finder ─────
-- No schema change: four settings. Config follows 0078 / 0079: inserted only where the setting is absent,
-- so a row the business approved or an Admin edited is never touched. On a fresh database app_setting is
-- empty here: the statement is a no-op and the seed inserts the same rows. Safe to re-run. Synthetic data only.
--   like_item_finder_enabled (true; provisional, Ben asked for it, Bailey Schmitt to confirm): the switch.
--     Off = no finder anywhere and the routes answer 409.
--   like_item_salesforce_search_enabled (false; waits on the Salesforce owner and IT): the product search.
--   like_item_tolerances (PLACEHOLDERS; waits on Bailey Schmitt and the engineering lead).
--   like_item_pricing_history_keys (all empty: the export has no size columns as CCQ knows it; waits on Pricing).
-- FB-60: data.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('like_item_finder_enabled', 'true',
   'FB-60 (N1210-23): when on, a finder under the like item at intake and on the Engineering tab searches by item name, item number, description or mold number, and suggests items from what the KAM entered (same resin, same neck finish when known, sizes within like_item_tolerances). A suggestion never fills anything without a click and is audited when used. Off = no finder anywhere and the route answers 409. Seeded on because Ben asked for it; provisional until Bailey Schmitt confirms.'),
  ('like_item_salesforce_search_enabled', 'false',
   'FB-60 (N1210-23): when on, the like-item finder also searches Salesforce products through the Salesforce reader. Seeded off: waits on the Salesforce owner and IT to approve a read of the product object and its field mapping (proposed in the FB-60 PR). Until that is approved the live reader answers "not enabled", so nothing queries the real org; only the fake (local dev and tests) has products.'),
  ('like_item_tolerances', '{"capacity":5,"heightMm":5,"widthOrDiameterMm":5,"depthMm":5,"gramWeightG":10}',
   'FB-60 (N1210-23): how close counts as close for a like-item suggestion, in percent of the value the KAM entered, per attribute (capacity, heightMm, widthOrDiameterMm, depthMm, gramWeightG). PLACEHOLDERS (5, 5, 5, 5, 10): waits on Bailey Schmitt and the engineering lead.'),
  ('like_item_pricing_history_keys', '{"neckFinish":[],"capacity":[],"heightMm":[],"widthOrDiameterMm":[],"depthMm":[],"gramWeightG":[],"moldNumber":[]}',
   'FB-60 (N1210-23): which pricing-history export columns (as stored in pricing_history_record.fields) hold the neck finish, capacity, height, width or diameter, depth, gram weight and mold number, each a list of column names (the first non-empty one is used). Seeded empty because the export as CCQ knows it has none of these columns, so those attributes are unknown for history rows. Waits on Pricing.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
