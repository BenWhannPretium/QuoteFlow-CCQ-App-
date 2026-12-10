-- ── FB-45 and FB-46 (hand-written): bundle A, the Engineering tab after the Dec 8 walkthroughs ─────────
-- One migration for the bundle (FB-45-to-51-bundles.md), each step's statements in step order. Every
-- statement is safe to re-run and leaves a row the business has approved (approved_at set) or an Admin has
-- edited (version above 1) alone. On a fresh database the config tables are empty here: the config
-- statements change nothing and the config seed writes the same rows.
--
-- ── FB-45 (N1208-01, N1208-21): the budgetary capital estimate comes from the cost lines ─────────────
-- No schema change: eng_review.prelim_capital_usd stays (deprecated for typing; the server is its only
-- writer), so scoring, the analytics view and its T-SQL twin, Fabric, RLS, the approver tier and the quote
-- list keep reading it.
--
-- 1. The setting: which cost-line total is the estimate (open decision 18). Seed project_total, what
--    "Use the project total" filled in before. Inserted only where absent.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('budgetary_capital_basis', '"project_total"',
   'FB-45 (N1208-01, open decision 18): which total of an item''s cost lines is its budgetary capital estimate. The estimate is no longer typed: the server writes it every time the item''s cost estimate is saved (a save with every line blank writes $0, "no capital or tooling needed"), and capital needed, capital readiness, the approver tier, the priority score and the quote list read it as before. project_total (seed): every cost line, customer-funded lines (molds, freight, start-up, tariffs) included. net_cost: the net cost to Pretium, customer-funded lines left out. A change applies to an item the next time its cost estimate is saved. Provisional: waits on Bailey Schmitt and Gemma Cebolla.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- 2. "Copy from Item N" (FB-43) no longer offers the typed figure: it is taken out of the list and the
--    description on a row nobody has edited or approved. An Admin-edited row is left alone (the Solution
--    card ignores the name, since the field is gone).
UPDATE "app_setting"
  SET "value" = CASE WHEN jsonb_typeof("value") = 'array' THEN "value" - 'prelim_capital_usd' ELSE "value" END,
      "description" = 'FB-43 (N1204-20): on a quote with more than one item, the Engineering tab''s Solution card offers "Copy from Item N" on item 2 and up. It fills these fields from the chosen item into the form, unsaved, for the engineer to check and save; a field that already holds something else is overwritten only when the engineer confirms. Allowed: plant_code, machine_type, machine_platform, cavitation, cycle_time_s, tooling_notes. The process is derived from the machine type, so it follows. An empty list hides the button. FB-45: the budgetary capital estimate is no longer copied (it is calculated from each item''s own cost lines). Provisional: waits on Jim Zweifel to say which fields are usually the same across items.',
      "updated_at" = now()
  WHERE "key" = 'eng_copy_from_item_fields' AND "approved_at" IS NULL AND "version" = 1
    AND "description" LIKE 'FB-43 (N1204-20):%prelim_capital_usd.%';--> statement-breakpoint
-- 3. The G2 Advance help (admin-editable outcome help) no longer says to enter $0; it says to save the
--    cost estimate. Only while unapproved and still the seed's words.
UPDATE "gate_outcome_definition"
  SET "help_text" = 'The solution is feasible: the quote goes to Quoting. Needs the solution fields, capacity evidence, the capacity sign-off and the saved cost estimate (use "No capital or tooling needed" if there is none). When capital is needed, upload the equipment BOM first; Pricing then confirms capital readiness.',
      "updated_at" = now()
  WHERE "gate_key" = 'G2' AND "key" = 'proceed' AND "approved_at" IS NULL
    AND "help_text" = 'The solution is feasible: the quote goes to Quoting. Needs the solution fields, capacity evidence, the capacity sign-off and the preliminary capital figure (enter $0 when no capital is needed). When capital is needed, upload the equipment BOM first; Pricing then confirms capital readiness.';--> statement-breakpoint
-- 4. Backfill: every item that has cost lines gets the figure the basis gives (the configured cost lines
--    say which are customer funded; the seed's when unset). An item with no cost lines keeps what it holds
--    (null, or a figure typed before FB-45, shown read-only as an earlier estimate). Only a figure that
--    differs is written, so a re-run changes nothing. Each change writes an audit row by the system (no
--    actor), old and new figure, in the same statement (as 0049 and 0052 do; the Fabric side table is filled
--    by its trigger). The priority score is recalculated by the app on the item's next change, as for any
--    figure the app did not write.
WITH "basis" AS (
  SELECT COALESCE(
    (SELECT "value" #>> '{}' FROM "app_setting"
      WHERE "key" = 'budgetary_capital_basis' AND jsonb_typeof("value") = 'string'),
    'project_total') AS "b"
), "funded" AS (
  SELECT e ->> 'key' AS "k"
    FROM "app_setting" s, jsonb_array_elements(s."value") e
   WHERE s."key" = 'engineering_cost_lines' AND jsonb_typeof(s."value") = 'array'
     AND e -> 'customerFunded' = 'true'::jsonb
  UNION ALL
  SELECT v."k" FROM (VALUES ('molds'), ('freight'), ('start_up'), ('tariffs')) AS v("k")
   WHERE NOT EXISTS (SELECT 1 FROM "app_setting"
                      WHERE "key" = 'engineering_cost_lines' AND jsonb_typeof("value") = 'array')
), "totals" AS (
  SELECT l."quote_item_id",
         sum(l."amount_usd") AS "total",
         coalesce(sum(l."amount_usd") FILTER (WHERE l."line_key" IN (SELECT "k" FROM "funded")), 0) AS "funded"
    FROM "eng_cost_line" l
   GROUP BY l."quote_item_id"
), "figure" AS (
  SELECT t."quote_item_id",
         CASE WHEN (SELECT "b" FROM "basis") = 'net_cost' THEN t."total" - t."funded" ELSE t."total" END AS "usd"
    FROM "totals" t
), "before" AS (
  SELECT er."id", er."prelim_capital_usd" AS "usd"
    FROM "eng_review" er JOIN "figure" f ON f."quote_item_id" = er."quote_item_id"
   WHERE er."prelim_capital_usd" IS DISTINCT FROM f."usd"
), "updated" AS (
  UPDATE "eng_review" er
    SET "prelim_capital_usd" = f."usd", "updated_at" = now()
    FROM "figure" f
    WHERE er."quote_item_id" = f."quote_item_id" AND er."prelim_capital_usd" IS DISTINCT FROM f."usd"
    RETURNING er."id", er."quote_id", er."quote_item_id", er."prelim_capital_usd"
)
INSERT INTO "audit_event" (
  "id", "at", "actor_id", "action", "entity", "entity_id", "quote_id", "before", "after",
  "change_reason")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, now(), NULL, 'update', 'eng_review', u."id"::text, u."quote_id",
  jsonb_build_object('prelimCapitalUsd', b."usd"),
  jsonb_build_object(
    'prelimCapitalUsd', u."prelim_capital_usd",
    'source', 'migration:0073_fb45_46_engineering',
    'basis', (SELECT "b" FROM "basis"),
    'quoteItemId', u."quote_item_id"),
  'FB-45 (N1208-01): the budgetary capital estimate is calculated from the saved cost lines'
FROM "updated" u JOIN "before" b ON b."id" = u."id";
--> statement-breakpoint
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- FB-46 (N1208-02 to N1208-06): engineering and intake fields from the Dec 8 walkthroughs.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. N1208-02, N1208-06: two optional solution fields per item. numeric(5,2) and text are Fabric-safe.
ALTER TABLE "eng_review" ADD COLUMN IF NOT EXISTS "color_letdown_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "eng_review" ADD COLUMN IF NOT EXISTS "like_item_note" text;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'eng_review_fb46_check') THEN
    ALTER TABLE "eng_review" ADD CONSTRAINT "eng_review_fb46_check" CHECK (("eng_review"."color_letdown_pct" is null or "eng_review"."color_letdown_pct" between 0 and 100) and ("eng_review"."like_item_note" is null or char_length("eng_review"."like_item_note") <= 2000));
  END IF;
END $$;--> statement-breakpoint

-- 2. N1208-06: the like-item note's limit, a provisional setting, added only where absent (the seed adds it
--    to an empty database). Word for word as the seed.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('eng_like_item_max_length', '300',
   'FB-46 (N1208-06): the longest "Like item reviewed" note on the Engineering tab (characters, 20 to 2000). Optional field, no gate rule. Provisional: who owns the like-item check, and whether it becomes a lookup of Salesforce products, waits on Bailey Schmitt and a session with the sales-operations lead.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint

-- 3. N1208-04: MDPE (an HDPE / LDPE blend) on the Resin list, provisional (the rest of the list is
--    owner-approved row by row, so the new row carries no approval and needs its own sign-off). Added only
--    where the code is absent and no other resin row already names MDPE (an Admin's own entry wins); an
--    Admin can deactivate it in Admin -> Value lists. Nothing keys on a resin code except the engineer
--    suggestion fallback (statement 4).
INSERT INTO "value_list" ("id", "list_key", "code", "label", "sort", "active", "meta", "provisional")
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid,
  v.list_key, v.code, v.label, v.sort, true, v.meta::jsonb, true
FROM (VALUES ('resin', 'MDPE', 'MDPE (HDPE / LDPE blend)', 55, '{}')) AS v(list_key, code, label, sort, meta)
WHERE EXISTS (SELECT 1 FROM "value_list" vl WHERE vl."list_key" = v.list_key)
  AND NOT EXISTS (
    SELECT 1 FROM "value_list" vl
    WHERE vl."list_key" = v.list_key AND (vl."code" ILIKE '%MDPE%' OR vl."label" ILIKE '%MDPE%'))
ON CONFLICT ("list_key", "code") DO NOTHING;--> statement-breakpoint

-- 4. The engineer suggestion's fallback (while the process type is not chosen): MDPE joins the polyolefin
--    resins. Only the rule as seeded (HDPE, PP, LDPE for the polyolefin engineer) of a setting nobody
--    approved or edited; an Admin's own rules are left alone. Idempotent.
UPDATE "app_setting"
SET "value" = jsonb_set("value", '{rules,3,resins}', '["HDPE","PP","LDPE","MDPE"]'::jsonb),
    "updated_at" = now()
WHERE "key" = 'engineering_assignment_rules' AND "approved_at" IS NULL AND "version" = 1
  AND "value" #> '{rules,3,resins}' = '["HDPE","PP","LDPE"]'::jsonb
  AND "value" #>> '{rules,3,engineerName}' = 'Pasillas';--> statement-breakpoint

-- 5. N1208-05: the help under Depth, added only where the key is absent and the help is unapproved (an
--    Admin's own words win; the new entry is on the left of `||`, so a key the row already holds is kept).
UPDATE "app_setting"
  SET "value" = jsonb_build_object('depth_mm', 'For a round item, enter the diameter.') || "value",
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'intake_field_help' AND "approved_at" IS NULL AND jsonb_typeof("value") = 'object'
    AND ("value" -> 'depth_mm') IS NULL;
