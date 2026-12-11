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
-- ── FB-52 (N1210-01 to N1210-04; provisional) ───────────────────────────────────────────────────────────────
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
   'FB-52 (N1210-02): where the Legal review is recorded. COMMIT_HANDOFF (seed): Legal looks once the customer wants to proceed, so Final Review no longer warns about it, lists it or blocks on it (a g4_required_checks that still lists legal_review is ignored for G4), the review is recorded on the hand-off card, and Commit & Hand Off cannot close the quote Won without it when a Legal trigger (legal_review_triggers) applies to the final terms. FINAL_REVIEW: exactly the rule before FB-52 (a Final Review warning, or a blocker when g4_required_checks lists legal_review). Which opportunities need a review stays legal_review_triggers. Provisional until Bailey Schmitt signs off; the attributes that decide which opportunities need Legal wait on Bailey Schmitt.')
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
  AND "required_fields" = '[{"field":"handoff_record.cer_status","op":"oneOf","value":["approved","not_required"]},{"field":"handoff_record.completed_at","op":"present"},{"field":"cer_proof_ok","op":"equals","value":true}]'::jsonb;--> statement-breakpoint
--
-- 3. capital_terms_required's words say "proposed agreement" (N1210-01), only where they are still FB-08's.
UPDATE "app_setting"
  SET "description" = 'FB-08 (F-068, D-003 provisional): the capital terms the approver must fill before confirming them at Final Review: funding_model, mold_ownership, amortization (yes/no, and the months when yes), min_supply (minimum supply / shortfall terms), agreement (FB-52: a proposed agreement yes/no, and the duration when yes; nothing has gone to the customer at Final Review).',
      "updated_at" = now()
  WHERE "key" = 'capital_terms_required'
    AND "description" = 'FB-08 (F-068, D-003 provisional): the capital terms the approver must fill before confirming them at Final Review: funding_model, mold_ownership, amortization (yes/no, and the months when yes), min_supply (minimum supply / shortfall terms), agreement (in place yes/no, and the duration when yes).';--> statement-breakpoint
--
-- ── FB-53 (N1210-06, N1210-08; provisional) ─────────────────────────────────────────────────────────────────
-- The tooling markup: a default of 15 % that Pricing owns on the Quoting tab. Schema: one nullable column on
-- the pricing record (numeric(5,2), mirror-safe), 0 to 100.
ALTER TABLE "pricing_record" ADD COLUMN "tooling_markup_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "pricing_record" ADD CONSTRAINT "pricing_record_tooling_markup_check" CHECK ("pricing_record"."tooling_markup_pct" is null or "pricing_record"."tooling_markup_pct" between 0 and 100);--> statement-breakpoint
-- FB-53: data.
--
-- 1. tooling_markup_default_pct 0 → 15, with FB-53's words, only where it is still the FB-23 seed (0), nobody
--    approved it and no Admin edited it (version 1). This changes the customer tooling price of every quote
--    with no markup entered by 15 %, which is the intent (Dec 10). An approved or edited row,
--    and a fresh database (the seed inserts 15), are left alone.
UPDATE "app_setting"
  SET "value" = '15'::jsonb,
      "description" = 'FB-53 (N1210-06): the markup on customer-funded tooling, in %, applied when neither Pricing (the Quoting tab) nor Engineering (the item''s suggested markup) entered one. Customer tooling price = customer funded × (1 + markup / 100). The old form used about 15 %. Seed 15 (was 0 until FB-53): it changes the customer tooling price of every quote with no markup entered. Provisional until Bailey Schmitt confirms with the pricing lead''s team.',
      "updated_at" = now()
  WHERE "key" = 'tooling_markup_default_pct' AND "approved_at" IS NULL AND "version" = 1
    AND "value" = '0'::jsonb;--> statement-breakpoint
--
-- ── FB-55 (N1210-10 to N1210-14; provisional) ───────────────────────────────────────────────────────────────
-- The offer letter: a customer contact for "Attention", payment wording that follows the terms, an up-front
-- box, a terms and conditions link. Schema: one nullable text column on the quote (mirror-safe).
ALTER TABLE "quote" ADD COLUMN "customer_contact_name" text;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_customer_contact_name_check" CHECK ("quote"."customer_contact_name" is null or char_length("quote"."customer_contact_name") between 1 and 120);--> statement-breakpoint
-- FB-55: data.
--
-- 1. offer_terms_url, empty (no link) until Legal's links arrive. Inserted only where absent, and only into a
--    database that already holds settings (a fresh one gets it from the seed).
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, 'offer_terms_url', '""'::jsonb, 'FB-55 (N1210-14): the link to Pretium''s online terms and conditions, printed on the offer letter after the sentence "Pretium standard terms & conditions apply." An https address; blank = no link. The link prints only after the assumption the template marks kind "terms": a template an Admin edited or approved before FB-55 has no such mark, so a set link prints nothing there and the letter shows a warning until an Admin marks the terms sentence. Provisional and empty until Legal sends the link (waits on Danielle Leu). If there is one link per plant or region, this becomes a map.', true
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
--
-- 2. The offer letter template: the tooling payment sentences, the up-front box and the two marked
--    assumptions (tooling payment, terms). As 0051 and 0055: only where the template is still FB-23's seed and
--    nobody approved it (an Admin's edit or Legal's approval is left alone). The wording stays unapproved
--    (offer_letter_wording_approved is not touched): every letter is marked DRAFT until Legal and Sales approve.
UPDATE "app_setting"
  SET "value" = '{"templateVersion":"fb55-2026-12-11","provisional":true,"legalApproved":false,"eyebrow":"Customer offer","title":"Offer Letter","introduction":"Thank you for the opportunity to quote. We are pleased to offer {{customerName}} the pricing below for quote {{quoteNumber}}.","itemsHeading":"Items quoted","pricingHeading":"Pricing (USD)","rows":{"piecePrice":{"label":"Piece price per 1,000 pcs","required":"always"},"molds":{"label":"Molds","required":"when_customer_funds_tooling"},"changeParts":{"label":"Change parts","required":"never"}},"customerFundedToolingModels":["CUSTOMER_FUNDED","ZERO_CER","SHARED"],"specificationsHeading":"Specifications","specifications":[{"fact":"material","label":"Material (resin type)"},{"fact":"color","label":"Color"},{"fact":"cavities","label":"Number of cavities"},{"fact":"gramWeight","label":"Gram weight"},{"fact":"neckFinish","label":"Neck finish"},{"fact":"decoration","label":"Decoration"},{"fact":"packaging","label":"Packaging"},{"fact":"toolLeadTime","label":"Equipment / tool lead time"}],"assumptionsHeading":"Pricing assumptions","assumptions":[{"text":"This is a concept quote. It assumes: {{conceptAssumptions}}","points":[]},{"text":"Pricing does not include pallet costs.","points":[]},{"text":"Pricing of pallets is subject to change at the time of shipping due to market conditions.","points":[]},{"text":"This offer is valid until {{validUntil}}.","points":[]},{"text":"Price basis: {{priceBasis}}.","points":[]},{"text":"Freight: {{freight}}.","points":[]},{"text":"Payment terms: {{paymentTerms}} from date of invoice.","points":[]},{"text":"Lead time to be confirmed at time of Purchase Order.","points":[]},{"text":"Standard Pretium Quality specifications apply.","points":[]},{"text":"Pretium specified resin applies.","points":[]},{"text":"Tooling funding: {{toolingFunding}}.","points":[]},{"text":"Mold ownership: {{moldOwnership}}.","points":[]},{"text":"Tooling payment terms:","points":["If < $25,000, 50% with order, 50% upon approval of samples.","If > $25,000, 1/3 with order, 1/3 upon completion of molds, 1/3 upon approval of samples."],"kind":"tooling_payment"},{"text":"Final price is subject to change based on final specifications, mold qualification and any resulting change in process conditions.","points":[]},{"text":"All prices will be subject to resin and other raw material escalation and reduction. Pricing is based on the previous month''s CDI resin costs as of the offer date.","points":[]},{"text":"Pretium standard terms & conditions apply.","points":[],"kind":"terms"}],"toolingPaymentWording":{"byPayment":{"UPFRONT":"Tooling payment terms: 100% of the tooling charge is due with the order.","SPLIT_50_50":"Tooling payment terms: 50% of the tooling charge is due with the order and 50% at qualification.","AMORTIZED_PER_PIECE":"Tooling payment terms: the tooling charge is amortized into the piece price."},"byFunding":{"COMPANY_FUNDED":"Tooling: Pretium funds the tooling; there is no tooling charge to the customer."},"amortized":"The capital is amortized over {{amortizationMonths}} months.","milestone":"Tooling payment milestones: {{toolingMilestone}}."},"upfrontNotice":{"text":"Up-front payment required: {{upfrontAmount}} for tooling, due with the order.","minimumUsd":0,"shares":{"UPFRONT":100,"SPLIT_50_50":50}},"showValidity":true,"closing":"We appreciate the opportunity to support your packaging program and look forward to working with you.","signOff":"Yours sincerely,","signerCompany":"Pretium Packaging","footerNote":"Confidential","legalEntity":"","address":""}'::jsonb,
      "version" = "version" + 1, "updated_at" = now()
  WHERE "key" = 'offer_letter_template' AND "approved_at" IS NULL
    AND "value" = '{"templateVersion":"fb23-2026-11-19","provisional":true,"legalApproved":false,"eyebrow":"Customer offer","title":"Offer Letter","introduction":"Thank you for the opportunity to quote. We are pleased to offer {{customerName}} the pricing below for quote {{quoteNumber}}.","itemsHeading":"Items quoted","pricingHeading":"Pricing (USD)","rows":{"piecePrice":{"label":"Piece price per 1,000 pcs","required":"always"},"molds":{"label":"Molds","required":"when_customer_funds_tooling"},"changeParts":{"label":"Change parts","required":"never"}},"customerFundedToolingModels":["CUSTOMER_FUNDED","ZERO_CER","SHARED"],"specificationsHeading":"Specifications","specifications":[{"fact":"material","label":"Material (resin type)"},{"fact":"color","label":"Color"},{"fact":"cavities","label":"Number of cavities"},{"fact":"gramWeight","label":"Gram weight"},{"fact":"neckFinish","label":"Neck finish"},{"fact":"decoration","label":"Decoration"},{"fact":"packaging","label":"Packaging"},{"fact":"toolLeadTime","label":"Equipment / tool lead time"}],"assumptionsHeading":"Pricing assumptions","assumptions":[{"text":"This is a concept quote. It assumes: {{conceptAssumptions}}","points":[]},{"text":"Pricing does not include pallet costs.","points":[]},{"text":"Pricing of pallets is subject to change at the time of shipping due to market conditions.","points":[]},{"text":"This offer is valid until {{validUntil}}.","points":[]},{"text":"Price basis: {{priceBasis}}.","points":[]},{"text":"Freight: {{freight}}.","points":[]},{"text":"Payment terms: {{paymentTerms}} from date of invoice.","points":[]},{"text":"Lead time to be confirmed at time of Purchase Order.","points":[]},{"text":"Standard Pretium Quality specifications apply.","points":[]},{"text":"Pretium specified resin applies.","points":[]},{"text":"Tooling funding: {{toolingFunding}}.","points":[]},{"text":"Mold ownership: {{moldOwnership}}.","points":[]},{"text":"Tooling payment terms:","points":["If < $25,000, 50% with order, 50% upon approval of samples.","If > $25,000, 1/3 with order, 1/3 upon completion of molds, 1/3 upon approval of samples."]},{"text":"Final price is subject to change based on final specifications, mold qualification and any resulting change in process conditions.","points":[]},{"text":"All prices will be subject to resin and other raw material escalation and reduction. Pricing is based on the previous month''s CDI resin costs as of the offer date.","points":[]},{"text":"Pretium standard terms & conditions apply.","points":[]}],"showValidity":true,"closing":"We appreciate the opportunity to support your packaging program and look forward to working with you.","signOff":"Yours sincerely,","signerCompany":"Pretium Packaging","footerNote":"Confidential","legalEntity":"","address":""}'::jsonb;
