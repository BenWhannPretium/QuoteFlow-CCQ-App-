-- ── FB-41 (hand-written): Final Review warnings and the Legal trigger ──────────────────────────────────
-- Dec 4 feedback, N1204-04 and N1204-06 (provisional). No schema change: two settings only.
--
-- 1. final_review_hidden_warnings (N1204-04): the warning codes Final Review does not show, re-run, record
--    or count. Seeded with the three dropped at the Dec 4 sync (TERMS_NOT_CHECKED, G2_CAPITAL_REQUIRED,
--    CAPITAL_PENDING), provisional until Bailey Schmitt confirms. Empty restores the screen as it was
--    before FB-41.
-- 2. legal_review_tooling_commitment_answer (N1204-06): which tooling-commitment answer triggers the Legal
--    review. Seeded "yes", the rule before FB-41, so nothing changes until the business decides.
--
-- As 0064: a row that exists is left alone, so an Admin's edit and the business's approval both win. On a
-- fresh database the config tables are empty here, the insert is a no-op and the config seed inserts the
-- same rows. Safe to re-run.
-- FB-41: data.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('final_review_hidden_warnings', '["TERMS_NOT_CHECKED", "G2_CAPITAL_REQUIRED", "CAPITAL_PENDING"]',
   'FB-41 (N1204-04): warnings Final Review does not show. A hidden warning is not shown on the review screen, not re-run, recorded or acknowledged in the G4 decision, and not counted; it still shows wherever else it shows (the Quoting tab, the G3 decision). Codes: TERMS_NOT_CHECKED, LEGAL_REVIEW_NOT_RECORDED, TERMS_EXCEPTION_OPEN, CAPITAL_TERMS_NOT_FINALIZED, TOOLING_COMMITMENT_NOT_ANSWERED, PRICE_NOT_APPROVED, G2_CAPITAL_REQUIRED, G2_PROCEED_WITH_RISK, CAPACITY_EVIDENCE_MISSING, TIER_APPROVER_REQUIRED, CAPITAL_PENDING, CAPITAL_NOT_APPROVED, COSTING_NOT_ATTESTED, NO_COST_MODEL_ON_FILE, BELOW_PLATFORM_MINIMUM, VOLUME_PLACEHOLDER. Empty = every warning shows (as before FB-41). Seed: TERMS_NOT_CHECKED, G2_CAPITAL_REQUIRED, CAPITAL_PENDING, dropped at the 2026-12-04 sync (the terms are checked at Final Review; a CCQ request always needs capital; pending capital is normal before award). A warning may come back with a rule that gives it context (for example capital above a set amount). Provisional until Bailey Schmitt confirms.'),
  ('legal_review_tooling_commitment_answer', '"yes"',
   'FB-41 (N1204-06): which answer to "Does the customer commit to fund or pay for tooling?" triggers the Legal review, while legal_review_triggers.toolingCommitment is on. yes = the customer has committed to fund tooling (the rule before FB-41); no = the customer has not committed. An unanswered question never triggers. The Commercial terms tab, Final Review and the G4 rule all read it. Seed: yes. Provisional: the question was read the other way on 2026-12-04; waits on Bailey Schmitt and Sarah Brennan.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
