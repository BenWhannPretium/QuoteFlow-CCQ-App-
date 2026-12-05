-- ── FB-43 (hand-written): multi-item quotes, copy from another item ─────────────────────────────────────
-- Dec 4 QuoteFlow Sync, N1204-20 (Ben Whann, Bailey Schmitt; provisional, waits on Jim Zweifel). No schema
-- change: FB-43's other parts (one drawings area, the BOM line once per quote, item drafts kept while
-- switching, the pack-out label) are code only. Nothing is dropped or deprecated: attachment.quote_item_id,
-- quote_item_drawing and the re-keying still serve the quotes that already have per-item drawings.
--
-- The setting: which Solution fields "Copy from Item N" fills on item 2 and up. Seeded with plant, machine
-- type and machine platform. As 0063 and 0064: a row that exists is left alone, so an Admin's edit and the
-- business's approval both win. On a fresh database the config tables are empty here, the insert is a no-op
-- and the config seed inserts the same row. Safe to re-run.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('eng_copy_from_item_fields', '["plant_code","machine_type","machine_platform"]',
   'FB-43 (N1204-20): on a quote with more than one item, the Engineering tab''s Solution card offers "Copy from Item N" on item 2 and up. It fills these fields from the chosen item into the form, unsaved, for the engineer to check and save; a field that already holds something else is overwritten only when the engineer confirms. Allowed: plant_code, machine_type, machine_platform, cavitation, cycle_time_s, tooling_notes, prelim_capital_usd. The process is derived from the machine type, so it follows. An empty list hides the button. Provisional: waits on Jim Zweifel to say which fields are usually the same across items.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
