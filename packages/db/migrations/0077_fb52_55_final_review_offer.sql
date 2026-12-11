-- ── FB-52 to FB-55 (bundle D, Dec 10 Final Review walkthrough): Final Review and the offer letter ─────────
-- One migration for the bundle. Each step has its own section below, marked "-- FB-5x: data." where its
-- config statements start, so each step's part of the migration test runs only its own statements.
--
-- Config follows 0056 / 0059 / 0060 / 0076: a row the business approved (approved_at set) or an Admin edited
-- (it no longer holds the seeded value) is left alone. On a fresh database the config tables are empty here:
-- each config statement is a no-op and the seed inserts the same rows. Every statement is safe to re-run.
-- Synthetic data only. No jsonb or array column is added; every numeric has a precision of 38 or less;
-- nothing is dropped or truncated.
--
-- ── FB-52 (N1210-01 to N1210-04; Matthew Graden, Bailey Schmitt, Ben Whann; provisional) ─────────────────
-- The Legal review moves to Commit & Hand Off behind `legal_review_stage` (COMMIT_HANDOFF; FINAL_REVIEW is the
-- rule before FB-52). No schema change: "Proposed agreement" is a label on the same column.
-- FB-52: data.
--
-- 1. The setting, inserted only where absent.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('legal_review_stage', '"COMMIT_HANDOFF"',
   'FB-52 (N1210-02): where the Legal review is recorded. COMMIT_HANDOFF (seed): Legal looks once the customer wants to proceed, so Final Review no longer warns about it, lists it or blocks on it (a g4_required_checks that still lists legal_review is ignored for G4), the review is recorded on the hand-off card, and Commit & Hand Off cannot close the quote Won without it when a Legal trigger (legal_review_triggers) applies to the final terms. FINAL_REVIEW: exactly the rule before FB-52 (a Final Review warning, or a blocker when g4_required_checks lists legal_review). Which opportunities need a review stays legal_review_triggers. Provisional until Bailey Schmitt signs off; the attributes that decide which opportunities need Legal wait on Bailey (asking Oleg Yarovinski and the sales directors).')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- 2. G6 Advance (close Won) also reads handoff_legal_review_required (server-derived: a Legal trigger applies
--    and legal_review_stage is COMMIT_HANDOFF; always false with FINAL_REVIEW). Only where the rule is still
--    the FB-26 seed and nobody approved it. A quote already past Final Review that needs a review shows it at
--    hand-off like any other missing item; Final Review is never reopened.
UPDATE "gate_outcome_definition"
SET "required_fields" = "required_fields" || '[{"anyOf":[{"field":"handoff_legal_review_required","op":"equals","value":false},{"field":"legal_reviewed_on","op":"present"}]}]'::jsonb,
  "updated_at" = now()
WHERE "gate_key" = 'G6' AND "key" = 'advance' AND "approved_at" IS NULL
  AND "required_fields" = '[{"field":"handoff_record.cer_status","op":"oneOf","value":["approved","not_required"]},{"field":"handoff_record.completed_at","op":"present"},{"field":"cer_proof_ok","op":"equals","value":true}]'::jsonb;
