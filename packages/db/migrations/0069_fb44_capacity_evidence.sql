-- ── FB-44 (hand-written): capacity evidence before a capacity approval ─────────────────────────────────
-- Dec 4 feedback, N1204-27 (Ben Whann, Bailey Schmitt; provisional). No schema change: one setting only.
--
-- capacity_signoff_min_evidence_per_item: the capacity evidence rows every item of a quote needs before
-- the production scheduler may approve capacity (a block with its note never needs evidence). Seeded 1.
-- 0 restores the rule before FB-44. A sign-off already recorded is not touched: nothing here reads or
-- writes eng_review.
--
-- As 0066 and 0068: a row that exists is left alone, so an Admin's edit and the business's approval both
-- win. On a fresh database the config tables are empty here, the insert is a no-op and the config seed
-- inserts the same row. Safe to re-run.
-- FB-44: data.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('capacity_signoff_min_evidence_per_item', '1',
   'FB-44 (N1204-27): the capacity evidence rows every item of a quote needs before the production scheduler may approve capacity. Approving is refused (and the button is disabled with the reason) until each item has at least this many rows; blocking capacity with a note never needs evidence, and a sign-off already recorded is left alone. Seed: 1 (Ben Whann and Bailey Schmitt, 2026-12-04). 0 = no check (approving works as before FB-44). Provisional: whether one row per item is enough, or one per plant or line, waits on Bailey Schmitt.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
