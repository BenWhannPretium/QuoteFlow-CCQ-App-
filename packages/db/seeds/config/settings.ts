import {
  EMAIL_DEFAULT_MODES_SETTING,
  TIME_BUDGET_BASELINE_DAYS_SEED,
  TIME_BUDGET_BASELINE_DAYS_SETTING,
  TIME_BUDGET_ENABLED_SETTING,
  TIME_BUDGET_MAX_SEED,
  TIME_BUDGET_MAX_SETTING,
  TIME_BUDGET_MIN_HISTORY_SEED,
  TIME_BUDGET_MIN_HISTORY_SETTING,
  TIME_BUDGET_NOTIFY_AT_PCT_SEED,
  TIME_BUDGET_NOTIFY_AT_PCT_SETTING,
  TIME_BUDGET_REPEAT_DAYS_SEED,
  TIME_BUDGET_REPEAT_DAYS_SETTING,
  OFFER_SENT_PROMPT_AFTER_DAYS_SEED,
  OFFER_SENT_PROMPT_AFTER_DAYS_SETTING,
  OFFER_SENT_PROMPT_ENABLED_SETTING,
  OFFER_SENT_PROMPT_MAX_SEED,
  OFFER_SENT_PROMPT_MAX_SETTING,
  REQUOTE_UNCHANGED_ENABLED_SEED,
  REQUOTE_UNCHANGED_ENABLED_SETTING,
  REQUOTE_UNCHANGED_SKIP_G1_SEED,
  REQUOTE_UNCHANGED_SKIP_G1_SETTING,
  ENGINEERING_COST_DEFAULTS_SEED,
  ENGINEERING_COST_LINES_SEED,
  OFFER_MOLD_CHARGE_SOURCE_SEED,
  TOOLING_MARKUP_DEFAULT_PCT_SEED,
  ENG_LEAD_NOTIFY_WHEN_SEED,
  OPPORTUNITY_ACTIVE_QUOTE_MESSAGE_SEED,
  OPPORTUNITY_ACTIVE_QUOTES_SEED,
  QUOTE_ITEMS_MAX_SEED,
  CAPITAL_NEEDED_ABOVE_USD_SEED,
  CAPITAL_READINESS_DEFAULT_SEED,
  CAPITAL_NOTICE_SEED,
  ESCALATION_ROUTES_SEED,
  G4_REQUIRED_CHECKS_SEED,
  HOLD_OWNER_DEFAULT_SEED,
  G4_ADDITIONAL_APPROVALS_SEED,
  CAPITAL_TERMS_REQUIRED_SEED,
  TERMS_EXCEPTION_ROUTES_SEED,
  LEGAL_REVIEW_TRIGGERS_SEED,
  MARKET_DEV_NOTICE_SEED,
  PASS_THROUGH_SEED,
  PROCESS_OWNER_SEED,
  ATTACHMENT_SETTINGS_SEED,
  CAPACITY_BASIS_SEED,
  ASSIGNMENT_RULES_SEED,
  MACHINE_TYPE_PROCESS_MAP_SEED,
  PACK_OUT_RULE_SEED,
  TWO_STEP_PLANT_MACHINE_TYPES_SEED,
  ENG_QUEUE_SETTINGS_SEED,
  HANDOFF_RECEIVING_ROLES_SEED,
  HANDOFF_CSR_ASSIGNMENT_ENABLED_SEED,
  HANDOFF_CSR_ASSIGNMENT_SETTING,
  HANDOFF_CSR_HELP_SEED,
  HANDOFF_CSR_HELP_SETTING,
  HANDOFF_NPI_ASSIGNMENT_ENABLED_SEED,
  HANDOFF_NPI_ASSIGNMENT_SETTING,
  HANDOFF_NPI_HELP_SEED,
  HANDOFF_NPI_HELP_SETTING,
  VALIDITY_WARNING_DAYS_SEED,
  SF_OUTCOME_STAGE_NAMES_SEED,
  OVERRIDE_SETTINGS_SEED,
  PRICING_REF_FORMATS_SEED,
  SCORING_MODEL_V1_INPUT,
  SCORING_MODEL_V2_INPUT,
  COMMENT_EMAIL_COLLAPSE_MINUTES_SEED,
  ROI_REQUIRED_WHEN_SEED,
  MODEL_SUMMARY_LIMITS_SEED,
  MODEL_SUMMARY_TEMPLATES_SEED,
  COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_SEED,
  MODEL_SUMMARY_VISIBLE_SEED,
  OFFER_LETTER_BLOCK_IF_COSTING_CHANGED_SEED,
  OFFER_LETTER_TEMPLATE_SEED,
  OFFER_LETTER_WORDING_APPROVED_SEED,
  SCORING_DRAFT_V3_CHANGE_REASON,
  SCORING_MODEL_V3_INPUT,
  INTAKE_GUARDRAILS_SEED,
  VOLUME_ROUTING_SEED,
  SF_WRITEBACK_MAP_SEED,
  SF_WRITEBACK_MAX_ATTEMPTS_SEED,
  SF_WRITEBACK_RETRY_MINUTES_SEED,
  FIELD_FLAGS_ENABLED_SEED,
  SF_OPPORTUNITY_RECORD_TYPES_SEED,
  SF_OPPORTUNITY_RECORD_TYPES_SETTING,
  ENG_COPY_FROM_ITEM_SEED,
  ENG_COPY_FROM_ITEM_SETTING,
  FIELD_FLAGS_SETTING,
  FIELD_FLAG_NOTE_MAX_SEED,
  FIELD_FLAG_NOTE_MAX_SETTING,
  FINAL_REVIEW_HIDDEN_WARNINGS_SEED,
  LEGAL_TOOLING_COMMITMENT_ANSWER_SEED,
  LEGAL_REVIEW_STAGE_SEED,
  OFFER_TERMS_URL_SEED,
  CSR_TEAMS_SEED,
  CSR_TEAMS_SETTING,
  FINANCE_READS_COSTING_WORKBOOK_SEED,
  FINANCE_READS_COSTING_WORKBOOK_SETTING,
  HANDOFF_NPI_ASSIGNEE_ROLES_SEED,
  HANDOFF_NPI_ASSIGNEE_ROLES_SETTING,
  CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED,
  CAPACITY_SIGNOFF_MIN_EVIDENCE_SETTING,
  BUDGETARY_CAPITAL_BASIS_SEED,
  BUDGETARY_CAPITAL_BASIS_SETTING,
  ENG_LIKE_ITEM_MAX_LENGTH_SEED,
  ENG_LIKE_ITEM_MAX_LENGTH_SETTING,
  STALLED_REMINDER_AFTER_DAYS_SEED,
  STALLED_REMINDER_AFTER_DAYS_SETTING,
  STALLED_REMINDER_HOUR_SEED,
  STALLED_REMINDER_HOUR_SETTING,
  STALLED_REMINDER_MAX_SEED,
  STALLED_REMINDER_MAX_SETTING,
  STALLED_REMINDER_REPEAT_DAYS_SEED,
  STALLED_REMINDER_REPEAT_DAYS_SETTING,
  STALLED_REMINDERS_ENABLED_SETTING,
  COLOR_MATCH_FORM_URL_SEED,
  INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SEED,
  INTAKE_RESIN_BLEND_MAX_ROWS_SEED,
  INTAKE_RESIN_BLEND_MAX_ROWS_SETTING,
  INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SETTING,
  COLOR_MATCH_FORM_URL_SETTING,
  FLAGGED_ANSWERS_ENABLED_SEED,
  FLAGGED_ANSWERS_ENABLED_SETTING,
  FLAGGED_ANSWERS_SEED,
  GLOSSARY_TERMS_SEED,
  GLOSSARY_TERMS_SETTING,
  FLAGGED_ANSWERS_SETTING,
  INTAKE_PRICE_BASIS_DEFAULT_SEED,
  INTAKE_PRICE_BASIS_DEFAULT_SETTING,
  OFFER_FLEXIBLE_PACKAGING_TEXT_SEED,
  OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING,
  FINAL_REVIEW_PRICE_CHECK_ENABLED_SEED,
  FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING,
  LIKE_ITEM_FINDER_ENABLED_SEED,
  LIKE_ITEM_FINDER_ENABLED_SETTING,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SEED,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING,
  LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SEED,
  LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING,
  LIKE_ITEM_TOLERANCES_SEED,
  LIKE_ITEM_TOLERANCES_SETTING,
} from '@ccq/domain';

import { upsertConfig } from './_upsert';
import type { DbOrTx } from '../../src/client';
import { scoringModelRow } from '../../src/repos/config';
import { appSetting, scoringModel, sfStageMap } from '../../src/schema/index';

const present = (field: string) => ({ field, op: 'present' });

/** FB-23: the four settings' descriptions (migration 0055 inserts the same text). */
export const FB23_SETTING_DESCRIPTIONS = {
  engineering_cost_lines:
    'FB-23 (N18-04, N18-06, N18-07, D4): the engineering cost estimate lines (Jim Zweifel\'s ECE Summary), in order. Each: key (stored on eng_cost_line), label, group (tooling: Engineering; new_line: new-line capital equipment, Operations), processes (process-type codes that show the line, or "all"), customerFunded (counted in "customer funded"), needsDescription (Other), prefill (freight or start_up, from engineering_cost_defaults). Seed: Molds, Unit mold, Perso parts (RHB), Head tooling (EBM), Freight, Start-up assistance (3 days), Tariffs / duties (D4), Other; Blow molders, Resin handling, Packaging & inspection, Support, Misc. equipment. Customer funded: Molds, Freight, Start-up (as the sheet) and Tariffs / duties (D4). A line that holds a value always shows. Provisional until Jim confirms the process mapping and Operations the new-line split.',
  engineering_cost_defaults:
    'FB-23 (N18-05): the standard figures the cost lines pre-fill (then editable): freightCompleteMoldUsd (1500), freightLowerBlowMoldUsd (750 per lower blow mold), startUpAssistanceUsd (5500 for 3 days). Freight stays editable (air freight from Japan was about $40,000). Provisional.',
  tooling_markup_default_pct:
    'FB-23 (N18-14, D5): the markup on customer-funded tooling when none is noted on the item, in %. Customer tooling price = customer funded × (1 + markup / 100). Seed 0: no markup unless one is noted on the quote (Ben, 2026-11-18). Provisional until Bailey Schmitt confirms.',
  offer_mold_charge_source:
    "FB-23 (N18-14, D5): where the offer letter's Molds row comes from. workbook_then_engineering (seed): the costing workbook's mold charge for the item when it has one, otherwise the item's customer tooling price from Engineering's cost lines, otherwise nothing. workbook_only: the workbook alone (FB-20). The source is recorded on each letter. Provisional until Gemma Cebolla confirms.",
} as const;

/**
 * Seed blocking set (D-05 recommended direction): SF opportunity, customer, ship/fill destination city
 * and state (FB-02, F-017), product family, resin, volume, and the two need-by dates (FB-02, F-009).
 * Existing environments get the FB-02 changes from migration 0028, FB-15's market and sub-market from 0044.
 */
export const INTAKE_REQUIRED_FIELDS = [
  present('sf_opportunity_id'),
  present('customer.name'),
  present('ship_to.city'),
  present('ship_to.state'),
  present('product_family'),
  present('resin'),
  present('est_annual_volume'),
  present('quote_needed_by'),
  present('product_needed_by'),
  // FB-15 (W13-02, D-006 owner Bailey Schmitt, 2026-11-13): Market and Sub-market are required. Provisional.
  // Every active market has sub-markets today; see `subMarketIssues` if one without is ever added.
  present('market'),
  present('sub_market'),
];

/** FB-21 (N17-21): `roi_required_when` is a hint now; migration 0050 rewrites the description. */
export const ROI_REQUIRED_WHEN_DESCRIPTION =
  'FB-21 (N17-21, N17-22): a hint only. A payback model is needed for G3 only while the pricer or the pricing lead has asked Finance for one. When any of these holds, the payback step says "Finance\'s payback model may be useful here" beside the request button: Engineering\'s latest G2 outcome is in g2Outcomes, the quote is flagged capital likely (capitalLikely), or the tooling funding model is in fundingModels. Seed: capital required, $0 CER included. Provisional.';

/** FB-21 (N17-19): migration 0049 inserts the same description. */
export const CAPITAL_READINESS_DEFAULT_DESCRIPTION =
  'FB-21 (N17-19): the capital readiness a quote starts on when it enters Quoting with none. whenNeeded: Engineering says capital is needed (a preliminary capital figure is above capital_needed_above_usd or blank). whenNotNeeded: every figure is entered and none is above it. whenNeeded cannot be not_required. The pricer can change it. Seed: pending / not_required. Provisional.';

/** FB-22 (N17-14): migration 0052 inserts the same description. */
export const ENG_LEAD_NOTIFY_WHEN_DESCRIPTION =
  'FB-22 (N17-14): when the engineering lead is told a quote is ready for review. both_parts: once the engineer and the production scheduler have both submitted their parts (or the engineer alone, when no scheduler is assigned; or the scheduler alone, when the engineer is an engineering lead). each_part: on each submission. Either way the quote reads "Ready for lead review" only once every part is in, and the lead may decide at any time. Seed: both_parts. Provisional.';

/** FB-15 (W13-10): the master-data reminder for a customer with no ERP account (provisional wording). */
export const CUSTOMER_MASTER_DATA_NOTICE =
  'This customer has no ERP account yet. Request master-data setup (help-desk ticket) as part of commercial activation.';

/**
 * FB-02 (F-067): only CCQ is submitted here for MVP (provisional). FB-24 (N17-03): a concept / innovation
 * request is CCQ work too (provisional; migration 0051 adds it in existing environments).
 */
export const INTAKE_ALLOWED_REQUEST_CLASSES = ['CCQ', 'CONCEPT'];

/**
 * FB-24 (N17-03, Bailey Schmitt, Jordan): request classes for which the no-drawing minimum spec does not
 * block (the fields stay on screen, optional). Such a request needs a drawing or a sample photo / render
 * on file, and its assumptions. Provisional.
 */
export const INTAKE_MIN_SPEC_EXEMPT_CLASSES = ['CONCEPT'];

/** FB-32 (N19-04): the Salesforce "Use this" hints, provisional and OFF. Existing environments get the row from migration 0058. */
export const INTAKE_SF_SUGGESTIONS_ENABLED = false;
export const INTAKE_SF_SUGGESTIONS_DESCRIPTION =
  'FB-32 (N19-04, Sarah Brennan): when on, the intake shows a one-line hint, "Salesforce says X" with a Use this button, under a question whose Salesforce field has no confirmed meaning (today the Color field of the opportunity product specification, under Color). The hint appears only when the Salesforce text equals an entry of the question list exactly (ignoring case and spaces); nothing is filled automatically and nothing is written to Salesforce. Provisional, off, until Zachary Cairns confirms what the field means.';

/**
 * FB-34 (N1201-02, N1201-04): the end user / distributor-or-filler limit and the channel-conflict check
 * (provisional; the check is OFF). Existing environments get the same rows and words from migration 0060.
 */
export const INTAKE_END_USER_DISTRIBUTOR_MAX_LENGTH = 200;
export const INTAKE_END_USER_DISTRIBUTOR_DESCRIPTION =
  'FB-34 (N1201-02, Bailey Schmitt): the longest "End user" and "Distributor or filler" (characters) the intake accepts. Both are optional free text on the request, not scored, not in any gate rule, and not read from or written to Salesforce. Provisional until Bailey Schmitt says whether they are names or kinds.';
export const INTAKE_CHANNEL_CONFLICT_CHECK_ENABLED = false;
export const INTAKE_CHANNEL_CONFLICT_CHECK_DESCRIPTION =
  'FB-34 (N1201-04, Bailey Schmitt): when on, each item of the intake shows one optional, unchecked box: "No conflict with existing sales channels or distribution agreements for this product" (Salesforce\'s "No channel conflict confirmed"). It is never ticked for the KAM and never required. When off, nothing is shown or stored. Provisional and off until Bailey Schmitt hears from the Market Leaders whether a KAM should take this step. Nothing is written to Salesforce.';

/**
 * FB-36 (N1201-11, N1201-12): who receives an award. Both switches are provisional and OFF until IT
 * creates the Entra roles (06 A4d) and Bailey Schmitt confirms. Existing environments get the same rows
 * and words from migration 0062.
 */
export const HANDOFF_NPI_ASSIGNMENT_DESCRIPTION =
  'FB-36 (N1201-11, Bailey Schmitt): when on, the customer\'s award tells the NPI hand-off lead(s) to review the hand-off and assign an NPI project engineer (post-award); the assignment is the hand-off acceptance (the accepted-by date), the engineer and the KAM are told, and the KAM no longer ticks "Hand-off accepted by the receiving team". When off, the hand-off works as before FB-36: the KAM records the acceptance. Provisional and off until IT creates the NPI hand-off lead role (06 A4d) and Bailey Schmitt confirms the design.';
export const HANDOFF_CSR_ASSIGNMENT_DESCRIPTION =
  "FB-36 (N1201-12, Bailey Schmitt): when on, the customer's award tells the CSR leads to assign a CSR, and the hand-off card shows the CSR. It never holds up closing the quote. When off, nothing about CSRs is shown or sent. Provisional and off until IT creates the CSR lead and CSR roles (06 A4d), Bailey Schmitt confirms, and the question of how a CSR is chosen for a plant is answered.";
export const HANDOFF_NPI_HELP_DESCRIPTION =
  'FB-36 (N1201-11): the help line above "NPI project engineer (post-award)" on the hand-off card, shown only while handoff_npi_assignment_enabled is on. Provisional wording (Bailey Schmitt).';
export const HANDOFF_CSR_HELP_DESCRIPTION =
  'FB-36 (N1201-12): the help line above "CSR" on the hand-off card, shown only while handoff_csr_assignment_enabled is on. Provisional wording (Bailey Schmitt).';

/**
 * FB-24 (N17-01, D-18): where the ship-to is pre-filled from, in order; the first with a city and a state
 * wins. product_spec = Ship_To_City__c / Ship_To_State__c / Shipping_Country__c on the opportunity's first
 * product specification (item 1); account = the Account's shipping address. Field names confirmed by a
 * read-only describe on 2026-11-19. Provisional (Zachary Cairns confirms which wins).
 */
export const SHIP_TO_SOURCES = ['product_spec', 'account'];

/**
 * FB-24 (N17-06, N17-07, Bailey Schmitt): the file types each place offers, in order. "intake" is enforced
 * by the server; "quote" is the quote's Attachments tab (the same list: capacity analysis lives on
 * Engineering's capacity rows, the equipment BOM in Engineering, the models in Quoting, the offer letter is
 * generated). Specification is offered nowhere for now (old files keep their label). Provisional.
 */
export const ATTACHMENT_KINDS_BY_PLACE = {
  intake: [
    'bottle_drawing',
    'sample_photo',
    'bid_file',
    'project_brief',
    'competitor_drawing',
    'other',
  ],
  quote: [
    'bottle_drawing',
    'sample_photo',
    'bid_file',
    'project_brief',
    'competitor_drawing',
    'other',
  ],
  // FB-26 (N17-32): the hand-off card's files.
  handoff: ['cer_proof'],
};
/** FB-33 (N19-21): migration 0059 replaces the earlier wording in existing environments only where it is unedited. */
export const INTAKE_REDIRECT_MESSAGE =
  'Stock and stock-plus requests are handled in Salesforce. Price inquiries and pack-out evaluations stay in the pricing application for now. Submit each one where it is handled.';

/**
 * FB-02 (F-016): the minimum spec without a drawing (D-018 decided; the list is provisional).
 * TODO(A-024): Jim Zweifel / Danielle Leu may add 'layerStructure' and a container photo; add the
 * fields first, then the keys (MIN_SPEC_KEYS in the domain).
 */
export const INTAKE_MIN_SPEC_FIELDS = [
  'height',
  'widthOrDiameter',
  'depth',
  'gramWeight',
  'neck',
  'resin',
  'color',
];

/** FB-11 (F-080): the payment terms that are standard (value-list codes; A-012 decided Nov 9). */
export const STANDARD_PAYMENT_TERMS = ['NET_15', 'NET_30'];

/** FB-08 (F-021): pre-selected on the quote when the customer requested no payment terms. Provisional. */
export const DEFAULT_PAYMENT_TERMS = 'NET_30';

/** The setting descriptions FB-08 changes (migration 0038 writes the same text). */
export const G4_REQUIRED_CHECKS_DESCRIPTION =
  'FB-01 (F-069) and FB-08 (D-003 provisional): which checks block G4 Advance (release the offer). terms_checked: the Sales / Pricing terms check. legal_review: the Legal review, when a legal_review_triggers trigger applies. terms_exception: non-standard payment terms need the pricing lead to approve the exception (a pending or rejected one blocks). terms_finalized: the approver confirmed the capital terms. tooling_commitment_answered (FB-25, N17-26): the customer tooling commitment is answered yes or no (the KAM may answer it at intake). A check not listed shows to the approver as a warning, and the G4 decision records that they saw it. Seed: terms_exception, terms_finalized and tooling_commitment_answered.';
/** FB-08's words (migration 0038); FB-52's replace them where unedited (migration 0077). */
export const CAPITAL_TERMS_REQUIRED_DESCRIPTION_FB08 =
  'FB-08 (F-068, D-003 provisional): the capital terms the approver must fill before confirming them at Final Review: funding_model, mold_ownership, amortization (yes/no, and the months when yes), min_supply (minimum supply / shortfall terms), agreement (in place yes/no, and the duration when yes).';
export const CAPITAL_TERMS_REQUIRED_DESCRIPTION =
  'FB-08 (F-068, D-003 provisional): the capital terms the approver must fill before confirming them at Final Review: funding_model, mold_ownership, amortization (yes/no, and the months when yes), min_supply (minimum supply / shortfall terms), agreement (FB-52: a proposed agreement yes/no, and the duration when yes; nothing has gone to the customer at Final Review).';
export const G4_ADDITIONAL_APPROVALS_DESCRIPTION =
  'FB-08 (F-082, D-002, A-035 open): extra Final Review sign-offs before the approver may release the offer, by funding model, in order. Seeded with the Nov 9 proposal (customer-funded or $0 CER: the sales leader, then leadership) switched OFF (active: false). Set active: true only once Oleg and Sarah confirm it (A-035). Signers need finalReview.signoff (SalesLeader, Leadership).';
export const DEFAULT_PAYMENT_TERMS_DESCRIPTION =
  'FB-08 (F-021, D-003 provisional): the payment terms the Commercial panel pre-selects when the customer requested none at intake (a requested_payment_terms code; the customer request wins when there is one). Nothing is saved until someone saves the terms.';

/**
 * FB-31 (N19-07, N19-08, N19-10): the texts FB-31 changes. The constants above keep the earlier text,
 * which migration 0056 replaces only where it is still unedited (older migration tests read them).
 */
export const STANDARD_PAYMENT_TERMS_DESCRIPTION_FB31 =
  'FB-11 (F-080, D-032, A-012 decided Nov 9): the requested_payment_terms codes that count as standard. Any other request is flagged non-standard on the intake and the quote, with who must approve it (terms_exception_routes, FB-31). Net 15 and Net 30 are both standard (Gemma Cebolla, Nov 9); still marked provisional until an Admin approves it.';
export const G4_REQUIRED_CHECKS_DESCRIPTION_FB31 = G4_REQUIRED_CHECKS_DESCRIPTION.replace(
  'terms_exception: non-standard payment terms need the pricing lead to approve the exception',
  'terms_exception: non-standard payment terms need the approver their tier of terms_exception_routes names (FB-31) to approve the exception',
);
export const G4_ADDITIONAL_APPROVALS_DESCRIPTION_FB31 =
  'FB-08 (F-082, D-002, A-035 open): extra Final Review sign-offs before the approver may release the offer, by funding model, in order. Seeded with the Nov 9 proposal (customer-funded or $0 CER: the sales leader, then leadership) switched OFF (active: false); set it active only once Oleg and Sarah confirm it (A-035). FB-31 (N19-08, provisional): amortized tooling ("Customer funded (amortized)") needs a finance review, switched ON: Leadership signs off, standing in until Finance holds an approval permission. Signers need finalReview.signoff (SalesLeader, Leadership).';
export const TERMS_EXCEPTION_ROUTES_DESCRIPTION =
  'FB-31 (N19-07): who approves non-standard payment terms. An ordered list of tiers: codes (requested_payment_terms codes), approverPermission (terms.exception.decide: the pricing lead; terms.exception.decide.senior: Leadership, standing in for the CFO until a CFO role exists), approverLabel (what the screens call them) and documentRequired (approving also needs a Payment-terms approval document on the quote). A non-standard code no tier lists goes to the first tier. A request keeps the tier it opened with. PROVISIONAL GUESS, NOT POLICY: Sarah Brennan and Oleg Yarovinski have not set the thresholds or approvers yet; this seed (Net 45: the pricing lead; Net 60, Net 90, Net 120 and Other: Leadership with a document) exists so the mechanism can be shown.';
/** FB-24's help text for stock_hold_requested (0051); FB-31 replaces it where unedited. */
export const STOCK_HOLD_HELP_FB24 =
  'Holding bottles for a customer for a long time costs Pretium money, so Pricing needs to know. Say for how long if you know.';

/** "Why we ask", one line per intake field (keys are the snake_case intake field names). */
/** FB-46 (N1208-05, Dec 8 walkthroughs): depth is unclear for a round item. */
export const DEPTH_HELP_FB46 = 'For a round item, enter the diameter.';

export const INTAKE_FIELD_HELP: Record<string, string> = {
  sf_opportunity_id:
    'Every Commercial Capital Quote (CCQ) starts from a Salesforce opportunity, so pipeline and outcomes stay linked.',
  customer:
    'The customer is the Salesforce Account on the opportunity. Tick "Not yet a Pretium customer" when it has no ERP account yet.',
  ship_to:
    'Where the product ships or is filled (city and state). Engineering uses it to choose the plant and freight.',
  ship_to_override_reason:
    'A ship-to that differs from the account default changes the quote, so we record why.',
  request_class:
    'Commercial Capital Quote (CCQ) is new business that needs engineering or capital. Concept / innovation is CCQ work that starts from a render or a photo instead of a drawing. Stock and stock-plus are handled in Salesforce. Price inquiries and pack-out evaluations stay in the pricing application.',
  // FB-24 (N17-03): the concept's assumptions (provisional wording).
  concept_assumptions:
    'What the quote assumes about a product that is not designed yet (size, weight, resin, decoration). Engineering, Pricing and Final Review see it, and the offer letter states it.',
  // FB-24 (N17-02): several decoration types at once.
  decoration_types: 'Tick every decoration the item has. Other asks what it is.',
  // FB-24 (N18-02): the KAM's answer; Final Review sees it. "Yes" asks for a Legal review.
  tooling_commitment:
    'Whether the customer will commit to paying for the tooling. Final Review sees your answer. Yes asks for a Legal review before the offer goes out.',
  // FB-24 (Ben's decision D4, Faron Ipox): holding stock is an extra cost Pricing needs to know.
  // FB-31 (N19-10, Sarah Brennan): in the contract's words, inventory and safety stock requirements.
  stock_hold_requested:
    'Inventory and safety stock requirements in the customer’s contract cost Pretium money to hold, so Pricing needs to know. Say for how long if you know.',
  product_family: 'Tells Engineering which product line and tooling family to look at.',
  // FB-15 (W13-03): what an "Other" product family, component or decoration is.
  product_family_other: 'Required when the product family is Other: say what the product is.',
  components: 'Closures, liners and labels change tooling, sourcing and the price build.',
  component_other: 'Required when a component is Other: say what it is.',
  decoration_type_other: 'Required when the decoration is Other: say how it is decorated.',
  market: 'Market drives material, regulatory and cleanliness requirements.',
  // FB-12 (F-073): the sub-market sets the strategic-fit score once the draft model is active.
  // FB-15 (W13-11, Bailey Schmitt): the Midas name for Spirits & Mixers.
  sub_market:
    'Pick the closest sub-market. It sets the strategic-fit score. Beverage › Spirits & Mixers covers alcoholic drinks (Midas calls it Alcoholic).',
  // FB-51 (N1209-06): the blend choice and its rows.
  resin:
    'Resin decides the process, the machine and much of the cost. Pick Blend of resins only when the resin is a mix of resins.',
  resin_blend:
    'Use this only when the resin is a mix of resins. Enter each resin and its share. PCR is chosen separately below.',
  neck_finish: 'The neck finish is one of the details Engineering most often has to chase.',
  neck_diameter:
    'Neck diameter in mm. Pick Custom and describe it if it is not on the list. Engineering most often has to chase the neck.',
  neck_finish_type: 'The finish (thread or closure style). Pick Custom and describe it if needed.',
  neck_special_feature: 'Optional: continuous thread, multi lead, tamper evident, vented.',
  // FB-59 (N1210-22, Bailey Schmitt): the resin only; a stock resin with a colour in it is not this.
  resin_customer_specified:
    'Tick this only when the customer names the resin itself, so Pricing costs that exact material, not just "polypropylene". A stock resin with a colour mixed in is not customer specified: answer the colour questions instead.',
  pcr_level:
    'Post-consumer recycled content, from the standard levels. Pick Other for a level that is not listed.',
  // FB-09 (Danielle Leu, 2026-11-09): the detail fields for an "Other" resin, PCR level or additive.
  resin_grade:
    'Required when the resin is Other: the customer-specified resin and grade, e.g. "LyondellBasell Pro-fax 6331". Also used when the customer specifies the resin.',
  pcr_level_other: 'Required when PCR is Other: the PCR level the customer asked for.',
  additive:
    'Anything added to the resin, from the standard list. Pick Other for a specialty additive.',
  // FB-48 (N1209-01 to N1209-03): the colour box, the two choices and the like item.
  color_type:
    'In-house colour: a colour Pretium already runs; give the like item so Pricing can read its colour cost. Custom colour: describe it and fill in the colour match form.',
  color_added:
    'Tick this when a colorant is mixed in, so Pricing costs it. Leave it clear when the resin is already that colour or natural.',
  like_item_ref:
    'An item we already make that is closest to this one in size and colour. Use the item number from Salesforce, or the name if you do not have it.',
  additives:
    'Optional note on additives. Required, as the customer-specified additive, when the additive is Other.',
  quote_variants_note: 'Variants the customer wants priced, e.g. "0, 25 and 50% PCR". Optional.',
  // FB-34 (N1201-02, provisional): migration 0060 adds these where the key is absent.
  // FB-49 (N1209-05): "Optional." became "Required when the customer is a distributor." (migration 0076).
  end_user_name:
    'The brand or company the product is for, when that is not the customer (for example a retail brand). Required when the customer is a distributor.',
  distributor_or_filler_name:
    'Who the customer buys through, or who fills the product, when that applies. Optional.',
  // FB-49 (N1209-05, provisional): migration 0076 adds it where the key is absent.
  customer_is_distributor:
    'Tick this when the customer resells to someone else (a distributor). The end user is then required, so we do not quote our own direct business through a distributor.',
  // FB-59 (N1210-20): "Customer accepts several" when the customer will take it more than one way.
  packaging_type:
    'How it ships (bulk, bagged, trayed) changes pack-out, labour and freight. Pick Customer accepts several when the customer will take it more than one way, and list the ways.',
  packaging_notes: 'Pallet, case and labelling rules are a common reason quotes come back.',
  est_annual_volume:
    "Volume sizes the machine, cavitation and capacity. Please use the customer's real number.",
  est_annual_revenue: 'Revenue helps rank the request; it starts from the Salesforce amount.',
  quote_needed_by:
    'When the customer needs the quote. It sets the timing part of the priority score, so be realistic.',
  product_needed_by:
    'Your best estimate of when the customer needs product (launch). On or after Quote needed by.',
  container_size: 'Size, with the container type and resin, makes up the standard description.',
  standard_description: 'A consistent description makes requests easy to compare and search.',
  description: 'Anything else about the request, in your own words.',
  drawing_status:
    'A drawing is the fastest way to an accurate quote. Without a bottle or competitor drawing attached, the minimum spec is required.',
  // FB-46 (N1208-05): the help under Depth. Migration 0074 adds it where the key is absent.
  depth_mm: DEPTH_HELP_FB46,
  dimensions:
    'Height, width or diameter, depth and gram weight. Required (with neck, resin and color) when no drawing is attached; the red asterisks go away once a drawing is attached.',
  modify_existing_mold:
    'Changing a mold we already run (e.g. a finish change). Attach the reference drawing or a photo of the part.',
  rfp_link: 'The customer’s RFP or bid portal page, if there is one (https link).',
  // FB-11 (D-032, F-080, F-063, F-085). Provisional wording; Pretium has no standard dunnage wording yet (A-033).
  requested_payment_terms:
    'The payment terms the customer asks for. The standard is Net 15 or Net 30; a longer request is a negotiation point because Pretium carries the cost, so Pricing needs to know. It does not change the costing.',
  requested_payment_terms_other: 'Describe the terms the customer asked for.',
  tooling_funding_model:
    'Only whether the customer pays for any of the tooling or capital. The amount and how it is paid belong to the terms later.',
  tooling_funding_tax_hint:
    'If the customer owns the tool it is not Pretium capital, and sales tax and contract terms apply. Tax will want to know.',
  returnable_dunnage:
    '"Multi-trip" dunnage comes back to Pretium; "single-trip" ships out and the customer is charged for it. Leave unticked for single-trip.',
  price_basis:
    'Delivered or FOB Pretium plant. A delivered price carries freight, which was missed in costing before.',
  freight_type:
    'How it ships when the price is delivered. Drop trailers and T-bars add real cost: say so below.',
  freight_special_arrangements:
    'Anything unusual about the freight. A drop trailer sits for about two weeks and T-bars are very expensive, so name them here if the customer expects them. Required when the freight type is Other.',
  // FB-15 (W13-09): the customer's share when funding is Shared.
  customer_share_pct: 'Pretium covers the rest.',
  // FB-15 (W13-06, Bailey Schmitt, Zachary Cairns): customers rarely send their own reference.
  bid_reference: "Most customers don't send one. Leave it blank if not.",
  comments_for_engineering: 'Context only you know: the customer, competitors, history, deadlines.',
};

/**
 * FB-29 (N19-01, N19-02; D-16w): the Salesforce write-back settings, switched off and provisional. Migration
 * 0057 inserts the same values and words in existing environments (only where the key is absent).
 */
export const FB29_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: 'sf_writeback_enabled',
    value: false,
    description:
      'FB-29 (N19-01): the master switch for writing to Salesforce. Off: nothing is queued or written, and the KAM is reminded to update the opportunity by hand. Stays off until IT grants a write identity and the Salesforce owner approves sf_writeback_map (docs/build-guide/10-salesforce-writeback.md). Provisional.',
  },
  {
    key: 'sf_writeback_mode',
    value: 'dry_run',
    description:
      'FB-29: dry_run records in the outbox what would be sent and sends nothing; live sends through the write connection. Live is refused unless this environment has one (SF_WRITE_MODE, with its guards). Provisional.',
  },
  {
    key: 'sf_writeback_map',
    value: SF_WRITEBACK_MAP_SEED,
    description:
      'FB-29 (F-035): what is written, and where. entries: one per event (outcome_recorded: the stage for the G5 outcome from sf_outcome_stage_names, closing for lost and expired; requote_started: reopens to the requote stage, only over a close QuoteFlow wrote; stage_changed: through stageMap, empty so off; quote_link: no field named, so off). Each field must be on the writer allow-list (writeMap.ts); figures are never written. stageRank orders Salesforce stages for the regression check. Provisional until the Salesforce owner approves the fields and stages.',
  },
  {
    key: 'sf_writeback_stage_regression',
    value: 'skip',
    description:
      'FB-29: skip = never move an opportunity to an earlier stage (by stageRank) than the one Salesforce holds, since a sales person may have moved it further; allow = write anyway. A reopen after a re-quote is exempt. Provisional.',
  },
  {
    key: 'sf_writeback_max_attempts',
    value: SF_WRITEBACK_MAX_ATTEMPTS_SEED,
    description:
      'FB-29: tries before a write is marked failed and every Admin is told once. Provisional.',
  },
  {
    key: 'sf_writeback_retry_minutes',
    value: [...SF_WRITEBACK_RETRY_MINUTES_SEED],
    description:
      'FB-29: minutes to wait after the 1st, 2nd, ... failed try (the last repeats): 1, 5, 30, 120, 360. Provisional.',
  },
];

/** Settings for open decisions. Values are provisional seeds; the descriptions name the decision. */
/**
 * FB-38 (N1203-10; Ben Whann, Bailey Schmitt, Dec 2 wrap-up): "flag a field", a prototype Bailey wants to
 * see in practice first, so it is seeded OFF; Ben switches it on in the test site for her. The note limit is
 * Bailey's "about 120 to 200 characters". Existing environments get the same rows and words from 0063.
 */
export const FIELD_FLAGS_DESCRIPTION =
  "FB-38 (N1203-10, Ben Whann and Bailey Schmitt): when on, whoever may send a quote back to the KAM (the gate's decider: the sales leader at Qualify, the engineering lead at Feasibility, the pricing lead at Quoting in the seed) can flag the KAM's intake answers, each with a short note, from the quote's intake summary. The send-back lists the open flags and sends them to the KAM, whose rework lists them under \"What to fix\" and outlines each field; resubmitting clears them. When off, nothing about flags is shown and no flag is accepted. Provisional and off until Bailey Schmitt has tried the prototype on the test site.";
export const FIELD_FLAG_NOTE_MAX_DESCRIPTION =
  'FB-38 (N1203-10): the longest note on a flagged field, in characters (20 to 500). Seed 200, Bailey Schmitt\'s "about 120 to 200 characters". Provisional.';
export const FB38_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: FIELD_FLAGS_SETTING,
    value: FIELD_FLAGS_ENABLED_SEED,
    description: FIELD_FLAGS_DESCRIPTION,
  },
  {
    key: FIELD_FLAG_NOTE_MAX_SETTING,
    value: FIELD_FLAG_NOTE_MAX_SEED,
    description: FIELD_FLAG_NOTE_MAX_DESCRIPTION,
  },
];

/**
 * FB-39 (N1203-14; Bailey Schmitt, Danielle Leu; Oleg Yarovinski asked to limit the types): which
 * Salesforce opportunity record types the intake offers. Seeded `[]`, which offers every type and changes
 * nothing. Existing environments get the same row and words from 0064.
 */
export const SF_OPPORTUNITY_RECORD_TYPES_DESCRIPTION =
  'FB-39 (N1203-14): the Salesforce Opportunity record type names (RecordType.Name, e.g. "New Product Development") the intake may link a CCQ quote to. Empty offers every type (as before FB-39). With names, the Salesforce sync and the live search also read each opportunity\'s record type and the intake picker offers only those types; an opportunity already linked to a quote stays linked whatever its type. After you change this list, run a full Salesforce sync (Admin → Integrations → Full re-sync) so every opportunity gets its record type; until then an opportunity whose type is not known yet is still offered. Provisional: waits on Bailey Schmitt with Sarah Brennan\'s delegate (Zachary Cairns) to name the types.';
export const FB39_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: SF_OPPORTUNITY_RECORD_TYPES_SETTING,
    value: [...SF_OPPORTUNITY_RECORD_TYPES_SEED],
    description: SF_OPPORTUNITY_RECORD_TYPES_DESCRIPTION,
  },
];

/**
 * FB-43 (N1204-20): which Solution fields "Copy from Item N" fills on a
 * multi-item quote. Provisional: waits on Jim Zweifel. Existing environments get the same row and words
 * from the FB-43 migration.
 */
/** The FB-43 wording, as migration 0065 inserted it (before FB-45 took the budgetary capital estimate out). */
export const ENG_COPY_FROM_ITEM_DESCRIPTION_FB43 = `FB-43 (N1204-20): on a quote with more than one item, the Engineering tab's Solution card offers "Copy from Item N" on item 2 and up. It fills these fields from the chosen item into the form, unsaved, for the engineer to check and save; a field that already holds something else is overwritten only when the engineer confirms. Allowed: plant_code, machine_type, machine_platform, cavitation, cycle_time_s, tooling_notes, prelim_capital_usd. The process is derived from the machine type, so it follows. An empty list hides the button. Provisional: waits on Jim Zweifel to say which fields are usually the same across items.`;
/** FB-45: migration 0074 writes the same words on a row nobody has edited. */
export const ENG_COPY_FROM_ITEM_DESCRIPTION = `FB-43 (N1204-20): on a quote with more than one item, the Engineering tab's Solution card offers "Copy from Item N" on item 2 and up. It fills these fields from the chosen item into the form, unsaved, for the engineer to check and save; a field that already holds something else is overwritten only when the engineer confirms. Allowed: plant_code, machine_type, machine_platform, cavitation, cycle_time_s, tooling_notes. The process is derived from the machine type, so it follows. An empty list hides the button. FB-45: the budgetary capital estimate is no longer copied (it is calculated from each item's own cost lines). Provisional: waits on Jim Zweifel to say which fields are usually the same across items.`;
export const FB43_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: ENG_COPY_FROM_ITEM_SETTING,
    value: [...ENG_COPY_FROM_ITEM_SEED],
    description: ENG_COPY_FROM_ITEM_DESCRIPTION,
  },
];

/** FB-41 (N1204-04): migration 0066 inserts the same description. */
export const FINAL_REVIEW_HIDDEN_WARNINGS_DESCRIPTION =
  'FB-41 (N1204-04): warnings Final Review does not show. A hidden warning is not shown on the review screen, not re-run, recorded or acknowledged in the G4 decision, and not counted; it still shows wherever else it shows (the Quoting tab, the G3 decision). Codes: TERMS_NOT_CHECKED, LEGAL_REVIEW_NOT_RECORDED, TERMS_EXCEPTION_OPEN, CAPITAL_TERMS_NOT_FINALIZED, TOOLING_COMMITMENT_NOT_ANSWERED, PRICE_NOT_APPROVED, G2_CAPITAL_REQUIRED, G2_PROCEED_WITH_RISK, CAPACITY_EVIDENCE_MISSING, TIER_APPROVER_REQUIRED, CAPITAL_PENDING, CAPITAL_NOT_APPROVED, COSTING_NOT_ATTESTED, NO_COST_MODEL_ON_FILE, BELOW_PLATFORM_MINIMUM, VOLUME_PLACEHOLDER. Empty = every warning shows (as before FB-41). Seed: TERMS_NOT_CHECKED, G2_CAPITAL_REQUIRED, CAPITAL_PENDING, dropped at the 2026-12-04 sync (the terms are checked at Final Review; a CCQ request always needs capital; pending capital is normal before award). A warning may come back with a rule that gives it context (for example capital above a set amount). Provisional until Bailey Schmitt confirms.';

/** FB-41 (N1204-06): migration 0066 inserts the same description. */
export const LEGAL_REVIEW_TOOLING_COMMITMENT_ANSWER_DESCRIPTION =
  'FB-41 (N1204-06): which answer to "Does the customer commit to fund or pay for tooling?" triggers the Legal review, while legal_review_triggers.toolingCommitment is on. yes = the customer has committed to fund tooling (the rule before FB-41); no = the customer has not committed. An unanswered question never triggers. The Commercial terms tab, Final Review and the G4 rule all read it. Seed: yes. Provisional: the question was read the other way on 2026-12-04; waits on Bailey Schmitt and Sarah Brennan.';

/** FB-41 (N1204-04, N1204-06): provisional; existing environments get them from migration 0066. */
export const FB41_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: 'final_review_hidden_warnings',
    value: [...FINAL_REVIEW_HIDDEN_WARNINGS_SEED],
    description: FINAL_REVIEW_HIDDEN_WARNINGS_DESCRIPTION,
  },
  {
    key: 'legal_review_tooling_commitment_answer',
    value: LEGAL_TOOLING_COMMITMENT_ANSWER_SEED,
    description: LEGAL_REVIEW_TOOLING_COMMITMENT_ANSWER_DESCRIPTION,
  },
];

/**
 * FB-40 (N1204-01; Ben Whann, Bailey Schmitt, Dec 4 QuoteFlow Sync): after Pricing approval the pricing
 * lead may fill a missing costing column, so a missed choice never forces a send-back. Existing
 * environments get the same row and words from 0067.
 */
export const COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_DESCRIPTION =
  "FB-40 (N1204-01): after Pricing approval (G3), may the pricing lead fill a first costing column for an item that has none, until the offer letter is generated? On, so a missed choice never forces a send-back to Quoting. A column G3 approved can never be changed after G3 (that needs a send-back). Off: no choice is accepted after G3. Each late choice is audited and named in the offer letter's audit row. Provisional until Bailey Schmitt decides.";
export const FB40_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: 'costing_column_first_choice_after_g3',
    value: COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_SEED,
    description: COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_DESCRIPTION,
  },
];

/**
 * FB-42 (N1204-11, N1204-14, N1204-15; Bailey Schmitt, Ben Whann, Dec 4): Finance keeps the costing
 * workbook it builds the payback model from (seeded on, today's access), who the NPI hand-off lead may
 * assign (seeded with today's picker) and each CSR lead's team (seeded empty: today's picker). All three
 * wait on Bailey Schmitt. Existing environments get the same rows and words from FB-42's migration.
 */
export const FINANCE_READS_COSTING_WORKBOOK_DESCRIPTION =
  "FB-42 (N1204-11): while on, Finance may open the costing workbook on the Quoting tab to build the payback model from it (the file only: Finance never sees the costing summary's figures, the price table, the offer letter or any other figure). When off, the costing workbook needs the figures permission like the price table, and the payback request no longer tells Finance to build from it. Provisional: seeded on (Finance keeps today's access) until Bailey Schmitt decides.";
export const HANDOFF_NPI_ASSIGNEE_ROLES_DESCRIPTION =
  'FB-42 (N1204-14): the roles the NPI hand-off lead may assign after an award: post-award roles only, PostAward (the NPI project engineer) and ProductEngineer (the product engineer, post-award). Seeded ["PostAward"], the picker as it was. Adding ProductEngineer is Bailey Schmitt\'s decision. Provisional.';
export const CSR_TEAMS_DESCRIPTION =
  'FB-42 (N1204-15): each CSR lead\'s team, as a list of {"leadEmail": "...", "memberEmails": ["...", "..."]}. A CSR lead listed here is offered only the active CSRs whose email or sign-in name is in their team, and the server refuses anyone else; a CSR lead not listed, and an Admin, are offered every active CSR. Emails are matched without regard to case; each lead once, each member once per team. Every member, sales associates and representatives included, needs the Csr role from IT before they appear. Empty ([]) changes nothing. Provisional: the lists are entered by an Admin; the leads and teams come from Bailey Schmitt.';
export const FB42_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: FINANCE_READS_COSTING_WORKBOOK_SETTING,
    value: FINANCE_READS_COSTING_WORKBOOK_SEED,
    description: FINANCE_READS_COSTING_WORKBOOK_DESCRIPTION,
  },
  {
    key: HANDOFF_NPI_ASSIGNEE_ROLES_SETTING,
    value: [...HANDOFF_NPI_ASSIGNEE_ROLES_SEED],
    description: HANDOFF_NPI_ASSIGNEE_ROLES_DESCRIPTION,
  },
  {
    key: CSR_TEAMS_SETTING,
    value: [...CSR_TEAMS_SEED],
    description: CSR_TEAMS_DESCRIPTION,
  },
];

/**
 * FB-44 (N1204-27; Ben Whann, Bailey Schmitt, Dec 4 QuoteFlow Sync): capacity is never approved with no
 * capacity evidence. Existing environments get the same row and words from FB-44's migration.
 */
export const CAPACITY_SIGNOFF_MIN_EVIDENCE_DESCRIPTION =
  'FB-44 (N1204-27): the capacity evidence rows every item of a quote needs before the production scheduler may approve capacity. Approving is refused (and the button is disabled with the reason) until each item has at least this many rows; blocking capacity with a note never needs evidence, and a sign-off already recorded is left alone. Seed: 1 (Ben Whann and Bailey Schmitt, 2026-12-04). 0 = no check (approving works as before FB-44). Provisional: whether one row per item is enough, or one per plant or line, waits on Bailey Schmitt.';
export const FB44_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: CAPACITY_SIGNOFF_MIN_EVIDENCE_SETTING,
    value: CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED,
    description: CAPACITY_SIGNOFF_MIN_EVIDENCE_DESCRIPTION,
  },
];

/** FB-45 (N1208-01, decision 18): migration 0074 inserts the same row. */
export const BUDGETARY_CAPITAL_BASIS_DESCRIPTION =
  'FB-45 (N1208-01, open decision 18): which total of an item\'s cost lines is its budgetary capital estimate. The estimate is no longer typed: the server writes it every time the item\'s cost estimate is saved (a save with every line blank writes $0, "no capital or tooling needed"), and capital needed, capital readiness, the approver tier, the priority score and the quote list read it as before. project_total (seed): every cost line, customer-funded lines (molds, freight, start-up, tariffs) included. net_cost: the net cost to Pretium, customer-funded lines left out. A change applies to an item the next time its cost estimate is saved. Provisional: waits on Bailey Schmitt and Gemma Cebolla.';
export const FB45_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: BUDGETARY_CAPITAL_BASIS_SETTING,
    value: BUDGETARY_CAPITAL_BASIS_SEED,
    description: BUDGETARY_CAPITAL_BASIS_DESCRIPTION,
  },
];

export const ENG_LIKE_ITEM_MAX_LENGTH_DESCRIPTION =
  'FB-46 (N1208-06): the longest "Like item reviewed" note on the Engineering tab (characters, 20 to 2000). Optional field, no gate rule. Provisional: who owns the like-item check, and whether it becomes a lookup of Salesforce products, waits on Bailey Schmitt and a session with the sales-operations lead.';
export const FB46_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: ENG_LIKE_ITEM_MAX_LENGTH_SETTING,
    value: ENG_LIKE_ITEM_MAX_LENGTH_SEED,
    description: ENG_LIKE_ITEM_MAX_LENGTH_DESCRIPTION,
  },
];

/**
 * FB-47 (N1208-07; Dec 8 walkthroughs, provisional, seeded off): reminders for stalled items, in-app only.
 * The cadence is Bailey Schmitt's and Ben Whann's to set; the day counts are placeholders. Existing
 * environments get the same rows and words from FB-47's migration.
 */
export const STALLED_REMINDERS_ENABLED_DESCRIPTION =
  'FB-47 (N1208-07): when on, a daily job reminds whoever has the move on a quote (the assigned engineer, production scheduler or pricer, the KAM, or where nobody is assigned the people who hold the role that assigns or decides) once the quote has been in its stage longer than stalled_reminder_after_days. In-app only, never emailed. Quotes on hold, closed or waiting on the customer are never reminded about. Off = nothing is sent or written. Seeded off: provisional until Bailey Schmitt and Ben Whann set the cadence.';
export const STALLED_REMINDER_AFTER_DAYS_DESCRIPTION =
  'FB-47 (N1208-07): business days (weekdays, US Central) a quote may sit in each stage, by stage key, before its first reminder. A stage not listed is never reminded about. PLACEHOLDERS, set on the slow side: the only input is how the ERF ran (N1209-16: the sales leader qualified within about a day; engineering review in under seven days, about five business days). Bailey Schmitt will set the real numbers from the launch data. Provisional.';
export const STALLED_REMINDER_REPEAT_DAYS_DESCRIPTION =
  'FB-47 (N1208-07): business days between reminders for the same quote in the same stage. A new stage starts the count again. Placeholder (3); provisional, waits on Bailey Schmitt.';
export const STALLED_REMINDER_MAX_DESCRIPTION =
  'FB-47 (N1208-07): the most reminders for one quote in one stage; after that the job stops reminding until the quote moves. Placeholder (3); provisional, waits on Bailey Schmitt.';
export const STALLED_REMINDER_HOUR_DESCRIPTION =
  'FB-47 (N1208-07): the hour of the day (US Central, 0 to 23) the daily reminder run starts. It runs once a day from this hour. Placeholder (6, before the 7:00 to-qualify digest); provisional.';
export const FB47_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: STALLED_REMINDERS_ENABLED_SETTING,
    value: false,
    description: STALLED_REMINDERS_ENABLED_DESCRIPTION,
  },
  {
    key: STALLED_REMINDER_AFTER_DAYS_SETTING,
    value: { ...STALLED_REMINDER_AFTER_DAYS_SEED },
    description: STALLED_REMINDER_AFTER_DAYS_DESCRIPTION,
  },
  {
    key: STALLED_REMINDER_REPEAT_DAYS_SETTING,
    value: STALLED_REMINDER_REPEAT_DAYS_SEED,
    description: STALLED_REMINDER_REPEAT_DAYS_DESCRIPTION,
  },
  {
    key: STALLED_REMINDER_MAX_SETTING,
    value: STALLED_REMINDER_MAX_SEED,
    description: STALLED_REMINDER_MAX_DESCRIPTION,
  },
  {
    key: STALLED_REMINDER_HOUR_SETTING,
    value: STALLED_REMINDER_HOUR_SEED,
    description: STALLED_REMINDER_HOUR_DESCRIPTION,
  },
];

/**
 * FB-56 (N1210-17, N1210-18; Dec 10 Final Review walkthrough and Notifications call, provisional): which
 * notices email (seeded empty: every type as built) and "have you sent the offer?" (seeded off). Existing
 * environments get the same rows and words from the bundle E migration.
 */
export const EMAIL_DEFAULT_MODES_DESCRIPTION =
  'FB-56 (N1210-17): which notice types are emailed, overriding the built-in choice for the types named here: a map from notice type to "immediate" (an email as it happens) or "none" (in the app only). Empty = every type exactly as built. A morning-digest type and the system notices (integration, delivery and write-back failures) cannot be changed. Each person can still switch email off per type on their own preferences page. Seeded empty: provisional until Bailey Schmitt approves which notices email at launch ("everything a KAM submits reaches the sales leader"; mentions too).';
export const OFFER_SENT_PROMPT_ENABLED_DESCRIPTION =
  'FB-56 (N1210-18): when on, the KAM sees "Offers to send" on My quotes (quotes whose offer letter was generated and not recorded as sent, with "Sent on <date>" and "Not yet"), the offer letter card shows "Sent on <date>", and a daily job reminds the KAM in-app (quote.offer_not_sent) offer_sent_prompt_after_days business days after the letter. Nothing is sent to the customer. Off = no block, no card line, no reminder. Seeded off: provisional until Bailey Schmitt agrees the cadence.';
export const OFFER_SENT_PROMPT_AFTER_DAYS_DESCRIPTION =
  'FB-56 (N1210-18): business days (weekdays, US Central) after an offer letter is generated before the KAM is reminded that it is not recorded as sent; also the wait between reminders and how long "Not yet" holds the prompt back. Placeholder (2); provisional, waits on Bailey Schmitt.';
export const OFFER_SENT_PROMPT_MAX_DESCRIPTION =
  'FB-56 (N1210-18): the most "have you sent the offer?" reminders for one offer letter. Placeholder (2); provisional, waits on Bailey Schmitt.';
export const FB56_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  { key: EMAIL_DEFAULT_MODES_SETTING, value: {}, description: EMAIL_DEFAULT_MODES_DESCRIPTION },
  {
    key: OFFER_SENT_PROMPT_ENABLED_SETTING,
    value: false,
    description: OFFER_SENT_PROMPT_ENABLED_DESCRIPTION,
  },
  {
    key: OFFER_SENT_PROMPT_AFTER_DAYS_SETTING,
    value: OFFER_SENT_PROMPT_AFTER_DAYS_SEED,
    description: OFFER_SENT_PROMPT_AFTER_DAYS_DESCRIPTION,
  },
  {
    key: OFFER_SENT_PROMPT_MAX_SETTING,
    value: OFFER_SENT_PROMPT_MAX_SEED,
    description: OFFER_SENT_PROMPT_MAX_DESCRIPTION,
  },
];

/**
 * FB-62 (N1210-25; Dec 10 Final Review walkthrough, provisional): the "nothing has changed" re-quote,
 * seeded on. Existing environments get the same row and words from the bundle E migration.
 */
export const REQUOTE_UNCHANGED_ENABLED_DESCRIPTION =
  'FB-62 (N1210-25): when on, starting a linked re-quote of an expired quote asks "Has anything changed for the customer?". "No" copies the expired quote\'s engineering inputs, cost lines and capacity inputs (never the calculated utilization, the capacity sign-off, pricing, terms, decisions or the offer letter) for Engineering to re-confirm. G1 Qualify still runs unless requote_unchanged_skip_g1 is on; every later gate runs as usual, and the capacity is re-calculated and signed off again. Read again when the KAM submits: switched off by then, the re-quote is submitted as a full one with nothing copied. Off = the re-quote exactly as before (a new intake, every stage). Seeded on: provisional until Bailey Schmitt approves.';
export const REQUOTE_UNCHANGED_SKIP_G1_DESCRIPTION =
  'FB-62 (N1210-25): when on (with requote_unchanged_enabled on), a "nothing has changed" re-quote skips G1 Qualify: the KAM\'s submit sends it straight to Engineering review, because the expired quote was qualified. Off = the sales leader qualifies it like any re-quote. Seeded off: provisional and not approved; waits on Ben Whann and Bailey Schmitt.';
export const FB62_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: REQUOTE_UNCHANGED_ENABLED_SETTING,
    value: REQUOTE_UNCHANGED_ENABLED_SEED,
    description: REQUOTE_UNCHANGED_ENABLED_DESCRIPTION,
  },
  {
    key: REQUOTE_UNCHANGED_SKIP_G1_SETTING,
    value: REQUOTE_UNCHANGED_SKIP_G1_SEED,
    description: REQUOTE_UNCHANGED_SKIP_G1_DESCRIPTION,
  },
];

/** FB-54 Part A (N1210-05): migration 0080 inserts the same description. */
export const FINAL_REVIEW_PRICE_CHECK_ENABLED_DESCRIPTION =
  "FB-54 (N1210-05): when on, the Quoting tab and Final Review show, per item, Pricing's floor and recommended target price read from the costing workbook (the costing map's floor_price and recommended_target_price cells) beside the price the offer letter will print, and Final Review warns (PRICE_BELOW_FLOOR, never a block) when that price is below the floor. QuoteFlow holds no price: every figure is read from the workbook. The seeded costing map names no floor or target cell, so the check shows nothing until Pricing names the cells and an Admin adds them to the map. Off = every screen and warning as before FB-54. Seeded off: provisional, waits on Bailey Schmitt and the pricing lead.";
export const FB54_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING,
    value: FINAL_REVIEW_PRICE_CHECK_ENABLED_SEED,
    description: FINAL_REVIEW_PRICE_CHECK_ENABLED_DESCRIPTION,
  },
];

/**
 * FB-57 (N1210-19; Dec 10 Notifications call, provisional, seeded off): time budgets from the KAM's
 * needed-by date. Every value waits on Bailey Schmitt; the baseline days are placeholders. Existing
 * environments get the same rows and words from FB-57's migration.
 */
export const TIME_BUDGET_ENABLED_DESCRIPTION =
  'FB-57 (N1210-19): when on, the business days from today to the KAM\'s quote needed-by date are shared across the stages from Intake to Final Review in proportion to how long each usually takes; the quote shows one read-only line ("Needed by <date> · <stage>: 3 of 5 days used · Quoting has 3 days after this", or "short by n days"); a daily job tells whoever has the move, in-app (quote.time_budget_over), when their stage has used time_budget_notify_at_pct of its share, with what that leaves the stages after it; and they may answer "I need more time" with a reason. Never changes the needed-by date, a stage, a gate or the priority score. Off = no line, no notice, no "I need more time". Seeded off: provisional until Bailey Schmitt agrees it (not for the first rollout).';
export const TIME_BUDGET_BASELINE_DAYS_DESCRIPTION =
  "FB-57 (N1210-19): the usual business days (weekdays, US Central; no holiday calendar) each stage takes, by stage key, used until the stage has time_budget_min_history closed stays of its own. Only the stages listed are budgeted. PLACEHOLDERS: Intake 1, Engineering review 5, Quoting 3, Final Review 1 (ten business days, two weeks), from how the ERF ran (N1209-16, Lawrence Monroe: the sales leader within about a day, engineering review in under seven days, about five business days, the whole ERF about a week) and Bailey Schmitt's goal of one to two weeks. Lower than stalled_reminder_after_days, which are reminder thresholds set on the slow side. Provisional: Bailey Schmitt sets the real numbers.";
export const TIME_BUDGET_MIN_HISTORY_DESCRIPTION =
  'FB-57 (N1210-19): how many closed stays a stage needs (over every quote, the most recent 200 counted) before its own average replaces its baseline day count. Placeholder (20); provisional, waits on Bailey Schmitt.';
export const TIME_BUDGET_NOTIFY_AT_PCT_DESCRIPTION =
  'FB-57 (N1210-19): tell whoever has the move once their stage has used this share of its budget, in per cent (50 to 300; 100 = when it has used all of it). Placeholder (100); provisional, waits on Bailey Schmitt.';
export const TIME_BUDGET_REPEAT_DAYS_DESCRIPTION =
  'FB-57 (N1210-19): business days between time-budget notices for the same quote and stage, and how long "I need more time" holds them back. Placeholder (2); provisional, waits on Bailey Schmitt.';
export const TIME_BUDGET_MAX_DESCRIPTION =
  'FB-57 (N1210-19): the most time-budget notices for one quote in one stay in a stage. Placeholder (2); provisional, waits on Bailey Schmitt.';
export const FB57_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  { key: TIME_BUDGET_ENABLED_SETTING, value: false, description: TIME_BUDGET_ENABLED_DESCRIPTION },
  {
    key: TIME_BUDGET_BASELINE_DAYS_SETTING,
    value: { ...TIME_BUDGET_BASELINE_DAYS_SEED },
    description: TIME_BUDGET_BASELINE_DAYS_DESCRIPTION,
  },
  {
    key: TIME_BUDGET_MIN_HISTORY_SETTING,
    value: TIME_BUDGET_MIN_HISTORY_SEED,
    description: TIME_BUDGET_MIN_HISTORY_DESCRIPTION,
  },
  {
    key: TIME_BUDGET_NOTIFY_AT_PCT_SETTING,
    value: TIME_BUDGET_NOTIFY_AT_PCT_SEED,
    description: TIME_BUDGET_NOTIFY_AT_PCT_DESCRIPTION,
  },
  {
    key: TIME_BUDGET_REPEAT_DAYS_SETTING,
    value: TIME_BUDGET_REPEAT_DAYS_SEED,
    description: TIME_BUDGET_REPEAT_DAYS_DESCRIPTION,
  },
  {
    key: TIME_BUDGET_MAX_SETTING,
    value: TIME_BUDGET_MAX_SEED,
    description: TIME_BUDGET_MAX_DESCRIPTION,
  },
];

/**
 * FB-48 (N1209-04; Cait Catanzaro, Bailey Schmitt, Dec 9 pricing walkthrough): the colour match form link.
 * Existing environments get the same row and words from the bundle's migration.
 */
export const COLOR_MATCH_FORM_URL_DESCRIPTION =
  'FB-48 (N1209-04): the colour match form a KAM fills in for a custom colour: the Power Portal link Salesforce already shows when its custom-colour box is ticked. Empty or an https URL. While set, the intake shows "Fill in the colour match form" (opens in a new tab) beside a custom colour; while empty it shows only "Pricing uses it to cost the custom colour." The link is never put in a notification or a PDF. Provisional and empty: waits on Cait Catanzaro to send the link.';
export const FB48_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: COLOR_MATCH_FORM_URL_SETTING,
    value: COLOR_MATCH_FORM_URL_SEED,
    description: COLOR_MATCH_FORM_URL_DESCRIPTION,
  },
];

export const INTAKE_DISTRIBUTOR_ACCOUNT_IDS_DESCRIPTION =
  'FB-49 (N1209-05, Lawrence Monroe, agreed by Bailey Schmitt): the Salesforce account ids (15 or 18 characters) Pretium treats as distributors. For a listed account the intake ticks "The customer is a distributor" and the KAM cannot untick it; while a customer is a distributor the end user is required at submit, so Pretium does not quote its own direct business, or another distributor\'s, through a distributor. Any other customer can be marked by the KAM. Empty = no account listed (only the KAM\'s box). Provisional and empty: waits on Lawrence Monroe and Bailey Schmitt for the list; later this may come from Salesforce (an account type), if the Salesforce owner confirms one exists.';
export const FB49_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SETTING,
    value: [...INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SEED],
    description: INTAKE_DISTRIBUTOR_ACCOUNT_IDS_DESCRIPTION,
  },
];

/**
 * FB-52 to FB-55 (bundle D, Dec 10 Final Review walkthrough; provisional). Existing environments get the same
 * rows and words from the bundle's migration (0077), inserted only where absent.
 */
export const LEGAL_REVIEW_STAGE_DESCRIPTION =
  'FB-52 (N1210-02): where the Legal review is recorded. COMMIT_HANDOFF (seed): Legal looks once the customer wants to proceed, so Final Review no longer warns about it, lists it or blocks on it (a g4_required_checks that still lists legal_review is ignored for G4), the review is recorded on the hand-off card, and Commit & Hand Off cannot close the quote Won without it when a Legal trigger (legal_review_triggers) applies to the final terms. FINAL_REVIEW: exactly the rule before FB-52 (a Final Review warning, or a blocker when g4_required_checks lists legal_review). Which opportunities need a review stays legal_review_triggers. Provisional until Bailey Schmitt signs off; the attributes that decide which opportunities need Legal wait on Bailey Schmitt.';
/**
 * FB-53 (N1210-06): the tooling markup default's words from FB-53 on (FB-23's are kept for its migration).
 * Migration 0077 moves an unedited, unapproved 0 to 15 with these words.
 */
export const TOOLING_MARKUP_DEFAULT_PCT_DESCRIPTION =
  "FB-53 (N1210-06): the markup on customer-funded tooling, in %, applied when neither Pricing (the Quoting tab) nor Engineering (the item's suggested markup) entered one. Customer tooling price = customer funded × (1 + markup / 100). The old form used about 15 %. Seed 15 (was 0 until FB-53): it changes the customer tooling price of every quote with no markup entered. Provisional until Bailey Schmitt confirms with the pricing lead's team.";
/** FB-55 (N1210-14): the terms and conditions link on the offer letter. */
export const OFFER_TERMS_URL_DESCRIPTION =
  'FB-55 (N1210-14): the link to Pretium\'s online terms and conditions, printed on the offer letter after the sentence "Pretium standard terms & conditions apply." An https address; blank = no link. The link prints only after the assumption the template marks kind "terms": a template an Admin edited or approved before FB-55 has no such mark, so a set link prints nothing there and the letter shows a warning until an Admin marks the terms sentence. Provisional and empty until Legal sends the link (waits on Danielle Leu). If there is one link per plant or region, this becomes a map.';
export const FB52_55_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: 'legal_review_stage',
    value: LEGAL_REVIEW_STAGE_SEED,
    description: LEGAL_REVIEW_STAGE_DESCRIPTION,
  },
  {
    key: 'offer_terms_url',
    value: OFFER_TERMS_URL_SEED,
    description: OFFER_TERMS_URL_DESCRIPTION,
  },
];

/** FB-51 (N1209-06): the most resins in a blend. */
export const INTAKE_RESIN_BLEND_MAX_ROWS_DESCRIPTION =
  'FB-51 (N1209-06, Bailey Schmitt, confirmed by Ben Whann): the most rows (resins) a "Blend of resins" may have at intake. A blend needs two rows or more, each a resin from the Resin list (not a blend choice, not Other) with a whole percent, totalling 100. Whole number from 2 to 10. Provisional: Bailey Schmitt confirms four.';
export const FB51_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: INTAKE_RESIN_BLEND_MAX_ROWS_SETTING,
    value: INTAKE_RESIN_BLEND_MAX_ROWS_SEED,
    description: INTAKE_RESIN_BLEND_MAX_ROWS_DESCRIPTION,
  },
];

/** FB-58 (N1210-21, also N1209-13): answers that raise a flag. Existing environments get them from the bundle F migration. */
export const FLAGGED_ANSWERS_ENABLED_DESCRIPTION =
  "FB-58 (N1210-21): when on, a quote that holds one of the answers in flagged_answers shows that entry's banner (an icon, the label and the answer) on the screens the entry names. A flag never blocks anything and sends nothing. Off = no flag is shown anywhere. Seeded off: provisional until Bailey Schmitt agrees the list of answers that flag with the stakeholders.";
export const FLAGGED_ANSWERS_DESCRIPTION =
  'FB-58 (N1210-21): the answers that raise a flag. Each entry: id (a-z, 0-9, _), field (one of price_basis, freight_type, requested_payment_terms, tooling_funding_model, returnable_dunnage, stock_hold_requested, packaging_type, color_type; any other field is refused), answers (the list codes that flag, or "true" / "false" for a yes/no), label, help, severity (notice or warning) and showOn (quote_header, engineering, quoting, final_review, offer_letter). Finance never sees a flag on a commercial field (price_basis is one). Seed: one entry, delivered pricing (often missed, per the Dec 9 and 10 sessions). PROVISIONAL: Bailey Schmitt agrees the list (returnable dunnage, safety stock, Net terms and a shortfall clause are candidates she named; none is seeded).';
export const INTAKE_PRICE_BASIS_DEFAULT_DESCRIPTION =
  'FB-58 (N1210-21): the price basis a new intake starts on when the KAM has not chosen one (a price_basis code such as FOB_PLANT; used only while that entry is active). null = no default: the field starts blank and a blank is a warning at submit, as before. Seeded null (provisional): whether the intake defaults to FOB waits on Ben Whann, because a default also silences the "Delivered or FOB is blank" warning.';
export const FB58_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: FLAGGED_ANSWERS_ENABLED_SETTING,
    value: FLAGGED_ANSWERS_ENABLED_SEED,
    description: FLAGGED_ANSWERS_ENABLED_DESCRIPTION,
  },
  {
    key: FLAGGED_ANSWERS_SETTING,
    value: FLAGGED_ANSWERS_SEED.map((r) => ({
      ...r,
      answers: [...r.answers],
      showOn: [...r.showOn],
    })),
    description: FLAGGED_ANSWERS_DESCRIPTION,
  },
  {
    key: INTAKE_PRICE_BASIS_DEFAULT_SETTING,
    value: INTAKE_PRICE_BASIS_DEFAULT_SEED,
    description: INTAKE_PRICE_BASIS_DEFAULT_DESCRIPTION,
  },
];

/** FB-59 (N1210-20): the offer letter's Packaging row for "Customer accepts several". */
export const OFFER_FLEXIBLE_PACKAGING_TEXT_DESCRIPTION =
  "FB-59 (N1210-20): what the offer letter's Packaging row prints when the KAM picked \"Customer accepts several\" (the KAM's list of ways is internal and is not printed; Engineering chooses the pack method). Up to 120 characters. Provisional: the wording waits on Bailey Schmitt and the engineering lead, and Legal reviews the letter's wording as a whole (offer_letter_wording_approved).";

export const FB59_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING,
    value: OFFER_FLEXIBLE_PACKAGING_TEXT_SEED,
    description: OFFER_FLEXIBLE_PACKAGING_TEXT_DESCRIPTION,
  },
];

/**
 * FB-63 (N1210-26; provisional, waits on Bailey Schmitt): the glossary at /help/glossary. Every definition
 * is a draft written from the build guide; "Definition to come." where it does not support one.
 */
export const GLOSSARY_TERMS_DESCRIPTION =
  'FB-63 (N1210-26): the glossary at /help/glossary, opened from an "i" on a term or from the help menu. Each term has a key (the link anchor), a plain definition, when to use it, an optional example and related keys. DRAFT wording written from the build guide, waiting on Bailey Schmitt to approve it; "Definition to come." where the guide does not support one. Provisional.';

export const FB63_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: GLOSSARY_TERMS_SETTING,
    value: GLOSSARY_TERMS_SEED.map((t) => ({ ...t, relatedKeys: [...t.relatedKeys] })),
    description: GLOSSARY_TERMS_DESCRIPTION,
  },
];

/**
 * FB-60 (N1210-23, also N1209-11 and N1209-01 to -04): the like-item finder. Provisional. Existing
 * environments get them from the FB-60 migration.
 */
export const LIKE_ITEM_FINDER_ENABLED_DESCRIPTION =
  'FB-60 (N1210-23): when on, a finder under the like item at intake and on the Engineering tab searches by item name, item number, description or mold number, and suggests items from what the KAM entered (same resin, same neck finish when known, sizes within like_item_tolerances). A suggestion never fills anything without a click and is audited when used. Off = no finder anywhere and the route answers 409. Seeded on because Ben asked for it; provisional until Bailey Schmitt confirms.';
export const LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_DESCRIPTION =
  'FB-60 (N1210-23): when on, the like-item finder also searches Salesforce products through the Salesforce reader. Seeded off: waits on the Salesforce owner and IT to approve a read of the product object and its field mapping (proposed in the FB-60 PR). Until that is approved the live reader answers "not enabled", so nothing queries the real org; only the fake (local dev and tests) has products.';
export const LIKE_ITEM_TOLERANCES_DESCRIPTION =
  'FB-60 (N1210-23): how close counts as close for a like-item suggestion, in percent of the value the KAM entered, per attribute (capacity, heightMm, widthOrDiameterMm, depthMm, gramWeightG). PLACEHOLDERS (5, 5, 5, 5, 10): waits on Bailey Schmitt and the engineering lead.';
export const LIKE_ITEM_PRICING_HISTORY_KEYS_DESCRIPTION =
  'FB-60 (N1210-23): which pricing-history export columns (as stored in pricing_history_record.fields) hold the neck finish, capacity, height, width or diameter, depth, gram weight and mold number, each a list of column names (the first non-empty one is used). Seeded empty because the export as CCQ knows it has none of these columns, so those attributes are unknown for history rows. Waits on Pricing.';

export const FB60_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: LIKE_ITEM_FINDER_ENABLED_SETTING,
    value: LIKE_ITEM_FINDER_ENABLED_SEED,
    description: LIKE_ITEM_FINDER_ENABLED_DESCRIPTION,
  },
  {
    key: LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING,
    value: LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SEED,
    description: LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_DESCRIPTION,
  },
  {
    key: LIKE_ITEM_TOLERANCES_SETTING,
    value: { ...LIKE_ITEM_TOLERANCES_SEED },
    description: LIKE_ITEM_TOLERANCES_DESCRIPTION,
  },
  {
    key: LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING,
    value: structuredClone(LIKE_ITEM_PRICING_HISTORY_KEYS_SEED),
    description: LIKE_ITEM_PRICING_HISTORY_KEYS_DESCRIPTION,
  },
];

export const APP_SETTINGS: { key: string; value: unknown; description: string }[] = [
  {
    key: 'validity_days_default',
    value: 30,
    description: 'Default proposal validity in days. PTF says 30; D-12 open.',
  },
  // ── B-18 notifications. Provisional.
  {
    key: 'email_notifications_enabled',
    value: true,
    description:
      'Send notification emails (B-18). false = in-app notifications only (the documented fallback if the shared mailbox is not ready). Turning it off stops new email rows and drops the ones still queued (the dispatcher skips them; they are not sent later).',
  },
  {
    key: 'comment_email_collapse_minutes',
    value: COMMENT_EMAIL_COLLAPSE_MINUTES_SEED,
    description:
      'FB-05 (F-034): comment emails wait this many minutes so several comments on a quote go out as one email to each person ("3 new comments on CCQ-…"). 0 sends each comment at once. The in-app notification is never delayed. Provisional.',
  },
  // ── B-13 customer decision (D-12, D-15, R3). All provisional.
  {
    key: 'validity_warning_days',
    value: VALIDITY_WARNING_DAYS_SEED,
    description:
      'The proposal validity countdown turns amber at this many days left or fewer (red once expired). The daily expiry job flags lapsed quotes and tells the KAM; nothing auto-closes (D-12 open).',
  },
  // ── FB-26 (N17-30 to N17-32). All provisional; existing environments get them from the FB-26 migration.
  {
    key: 'linked_requote_allowed_from',
    value: ['closed_expired', 'open_lapsed'],
    description:
      'FB-26 (N17-30, Bailey Schmitt, Ben Whann): where a linked re-quote (a new quote linked to the old one, pre-filled from its intake, reviewed again by Engineering, Pricing and Final Review) may start. closed_expired: a quote closed as "No response / Expired". open_lapsed: a quote still open at Customer Decision whose validity date has passed (the same action first records G5 "No response / Expired"). Empty: switched off. The KAM (own quotes) or a SalesLeader starts it (quote.requote). Provisional; whether a Lost quote may also be re-quoted waits on Bailey.',
  },
  {
    key: 'validity_notice_recipients',
    value: ['kam', 'g1_decider'],
    description:
      "FB-26 (N17-31, Bailey Schmitt): who the daily job tells that a proposal validity is running out (validity_warning_days) or has passed. kam: the quote's KAM. g1_decider: the sales leader who qualified it (the latest G1 Advance, by a person; no one when G1 was skipped). Provisional: which sales leader when several exist waits on Bailey.",
  },
  {
    key: 'cer_tool_url',
    value: '',
    description:
      'FB-26 (N17-32): the CER tool (Apex) link on the hand-off card ("Open the CER tool"). Empty or an https URL. Empty: Admins see "Set the CER links in Admin → Settings", others see nothing. Waits on Oleg Yarovinski.',
  },
  {
    key: 'cer_template_url',
    value: '',
    description:
      'FB-26 (N17-32): the CER template link on the hand-off card ("CER template"). Empty or an https URL. Waits on Oleg Yarovinski.',
  },
  {
    key: 'handoff_cer_proof_required',
    value: false,
    description:
      'FB-26 (N17-32, Bailey Schmitt): when true, a CER marked Approved needs a CER proof file (a screenshot or PDF of the CER tool, uploaded on the hand-off card) before Commit & Hand Off can advance (G6). The CER ID stays required for Approved either way. Seeded false (proof optional). Provisional.',
  },
  // ── FB-04 (F-076): the Salesforce link and the reminder after a G5 outcome. Provisional.
  {
    key: 'salesforce_instance_url',
    value: '',
    description:
      'FB-04 (F-076): the Salesforce Lightning base URL, e.g. https://pretium.lightning.force.com (not a secret). Empty: the quote header shows the plain opportunity ID. Set by an Admin; the Salesforce connection itself only knows a login URL.',
  },
  {
    key: 'sf_outcome_stage_names',
    value: SF_OUTCOME_STAGE_NAMES_SEED,
    description:
      'FB-04 (F-076): the Salesforce stage named in the reminder shown after a G5 outcome is saved (CCQ outcome key to a name in sf_stage_map). Nothing is written to Salesforce. Provisional until the KAMs confirm which stage they use.',
  },
  {
    key: 'handoff_receiving_roles',
    value: HANDOFF_RECEIVING_ROLES_SEED,
    description:
      'Who an awarded quote is handed to (the minimal hand-off record, B-13): [{code, label}]. "other" asks for the team. Provisional: confirm with Amanda Cronkhite (Commercial Activation) at R3.',
  },
  {
    key: 'g4_tier_rules',
    value: null,
    description:
      'Final Review approver tiers (B-12, D-10). Null = disabled: any Approver may decide. When set: { outcomeKeys: ["approve"], tiers: [{ key, label, minCapitalUsd?, minAnnualRevenueUsd?, approverRoles[], approverUserIds[] }] }, lowest to highest tier; the highest tier a quote falls in decides who may approve it.',
  },
  {
    key: 'g1_enabled',
    value: true,
    description:
      'Whether the G1 qualify gate is used (D-06). When false, SUBMIT goes straight to Engineering.',
  },
  // ── FB-17 (W13-25): who the hold-owner picker starts on. Provisional.
  // Existing environments get the same row from migration 0046.
  {
    key: 'hold_owner_default',
    value: HOLD_OWNER_DEFAULT_SEED,
    description:
      'FB-17 (W13-25): who the hold-owner picker in the decision dialog starts on. stage_assignee: the person working the stage (the assigned engineer or production scheduler in Engineering, the assigned pricer in Quoting) when there is exactly one, otherwise the decider. decider: always the decider ("Me"), as before FB-17. The picker offers the same people either way, and the owner is told unless they are the decider. Provisional.',
  },
  {
    key: 'min_opportunity_value_warning_usd',
    value: null,
    description: 'Warn (never block) below this opportunity value. Null = no warning until D-06.',
  },
  {
    key: 'min_volume_warning_by_process',
    value: {},
    description:
      'Warn (never block) below these annual volumes, keyed by process_type code. D-06 open.',
  },
  // ── FB-10 (T-011, F-066, D-004 open). Both seeded OFF, provisional.
  {
    key: 'g1_volume_routing',
    value: VOLUME_ROUTING_SEED,
    description:
      'FB-10 (T-011, D-004 open): volume-band routing at intake, seeded OFF. When enabled, a submitted quote whose metric (est_annual_volume or est_annual_revenue) is outside [min, max) goes to the sales leader to qualify (G1); one inside the band goes straight to Engineering (SUBMIT). A missing value goes to the sales leader. It replaces g1_enabled for the submit, so G1 must be on to switch it on. The tracker words T-011 as revenue bands; the platform guide gives volumes, so the metric is a setting. Seed: min 1,000,000 units (the lowest platform minimum), no maximum. Provisional until D-004 sets the band.',
  },
  {
    key: 'intake_guardrails',
    value: INTAKE_GUARDRAILS_SEED,
    description:
      'FB-10 (F-066, T-025, D-004 open): non-blocking platform-minimum warning at intake, seeded OFF. minAnnualVolumeByProcess = new-mold planning minimum (units/yr) by process_type, from Danielle Leu’s corrected Machine Platforms table (2026-11-09): ISBM 1M, RHB 1M, Injection (IMM) 3M, IBM 3M, EBM 1M. While the platform is not known the lowest minimum applies. The warning is shown on the intake and kept on the quote for G1; it never blocks a submit. An Admin switches it on once D-004 agrees to warn at these volumes.',
  },
  {
    key: 'qualification_exception_note_outcomes',
    value: ['G1:advance'],
    description:
      'gate:outcome pairs that need a strategic exception note when a qualification warning is raised (D-06). Warnings never block otherwise.',
  },
  {
    key: 'sla_hours_by_stage',
    value: null,
    description: 'SLA hours per stage key. Null until D-20; aging buckets only.',
  },
  {
    key: 'kam_can_see_peer_scores',
    value: true,
    description: "KAMs see peers' priority scores (D-K1, PRD lean).",
  },
  {
    key: 'sf_amount_suspect_below_usd',
    value: 100,
    description:
      'Salesforce opportunity amounts below this (USD) are flagged as suspect placeholders (B-06 discovery: e.g. $0.31).',
  },
  {
    key: 'default_scope_type',
    value: 'all',
    description: 'Data scope for users with no user_scope row (PRD lean: full pipeline).',
  },
  // ── B-07 intake. All provisional: Danielle Leu and Jim Zweifel finalise "stop vs enrich" at M4 (D-05, CR-08).
  {
    key: 'intake_required_fields',
    value: INTAKE_REQUIRED_FIELDS,
    description:
      'Intake fields that BLOCK a submit (required-field DSL). Every other missing field is an amber "Engineering may ask about this". D-05 / CR-08.',
  },
  {
    key: 'intake_volume_placeholder',
    value: { values: [1_000_000], roundMultiple: 1_000_000 },
    description:
      'Soft confirm when the annual volume looks like a default ("almost always entered as one million"): exact values, or any whole multiple of roundMultiple (null = off).',
  },
  {
    key: 'intake_default_request_class',
    value: 'CCQ',
    description: 'The request_class code a new intake starts with.',
  },
  // ── FB-02 intake overhaul (Nov 2–3 walkthroughs). All provisional.
  {
    key: 'intake_allowed_request_classes',
    value: INTAKE_ALLOWED_REQUEST_CLASSES,
    description:
      'FB-02 (F-067): the request_class codes that can be submitted to CCQ. Any other class shows intake_redirect_message and Submit is disabled; the API answers 422 REQUEST_CLASS_NOT_ALLOWED. FB-24 (N17-03): CONCEPT added. Provisional (Matthew Graden, Tania Nazario).',
  },
  // ── FB-24 (N17-03, N17-01, N17-06/07). All provisional; existing environments get them from migration 0051.
  {
    key: 'intake_min_spec_exempt_classes',
    value: INTAKE_MIN_SPEC_EXEMPT_CLASSES,
    description:
      'FB-24 (N17-03, Bailey Schmitt): request_class codes for which the no-drawing minimum spec (intake_min_spec_fields) does not block; the fields stay on screen, optional. Such a request needs a drawing or a sample photo / render on file and "Assumptions for this concept", which the offer letter states. Seed: CONCEPT. Provisional.',
  },
  {
    key: 'ship_to_sources',
    value: SHIP_TO_SOURCES,
    description:
      "FB-24 (N17-01, D-18): where the intake pre-fills the ship-to from, in order; the first source with a city and a state wins and the screen says which. product_spec: the opportunity's first product specification (Ship_To_City__c, Ship_To_State__c, Shipping_Country__c); account: the Account's shipping address. The opportunity's free-text Ship_to_Locations__c is shown to the KAM, never parsed. Provisional until Zachary Cairns confirms which wins.",
  },
  // ── FB-32 (N19-04). Provisional; existing environments get it from migration 0058.
  {
    key: 'intake_sf_suggestions_enabled',
    value: INTAKE_SF_SUGGESTIONS_ENABLED,
    description: INTAKE_SF_SUGGESTIONS_DESCRIPTION,
  },
  // ── FB-34 (N1201-02, N1201-04). Provisional; existing environments get them from migration 0060.
  {
    key: 'intake_end_user_distributor_max_length',
    value: INTAKE_END_USER_DISTRIBUTOR_MAX_LENGTH,
    description: INTAKE_END_USER_DISTRIBUTOR_DESCRIPTION,
  },
  {
    key: 'intake_channel_conflict_check_enabled',
    value: INTAKE_CHANNEL_CONFLICT_CHECK_ENABLED,
    description: INTAKE_CHANNEL_CONFLICT_CHECK_DESCRIPTION,
  },
  // ── FB-36 (N1201-11, N1201-12). Provisional, OFF; existing environments get them from migration 0062.
  {
    key: HANDOFF_NPI_ASSIGNMENT_SETTING,
    value: HANDOFF_NPI_ASSIGNMENT_ENABLED_SEED,
    description: HANDOFF_NPI_ASSIGNMENT_DESCRIPTION,
  },
  {
    key: HANDOFF_CSR_ASSIGNMENT_SETTING,
    value: HANDOFF_CSR_ASSIGNMENT_ENABLED_SEED,
    description: HANDOFF_CSR_ASSIGNMENT_DESCRIPTION,
  },
  {
    key: HANDOFF_NPI_HELP_SETTING,
    value: HANDOFF_NPI_HELP_SEED,
    description: HANDOFF_NPI_HELP_DESCRIPTION,
  },
  {
    key: HANDOFF_CSR_HELP_SETTING,
    value: HANDOFF_CSR_HELP_SEED,
    description: HANDOFF_CSR_HELP_DESCRIPTION,
  },
  {
    key: 'attachment_kinds_by_place',
    value: ATTACHMENT_KINDS_BY_PLACE,
    description:
      "FB-24 (N17-06, N17-07, Bailey Schmitt): the file types each place offers, in order. intake: the intake's files (the server refuses any other type on a draft, 422). quote: the quote's Attachments tab. Capacity analysis is uploaded on Engineering's capacity rows, the equipment BOM in Engineering, the models in Quoting; the offer letter is generated. Specification is offered nowhere until Bailey says where it belongs (old files keep their label). Provisional.",
  },
  {
    key: 'intake_variants_note_max_length',
    value: 300,
    description:
      'FB-02 (F-075): longest "Quote variants requested" note (characters). The note is the interim answer to D-017 (option B); structured scenarios are F-056 (P1).',
  },
  {
    key: 'intake_free_text_max_length',
    value: 500,
    description:
      'FB-09 (F-019, D-016 default; the tracker recommends A + B, Bailey Schmitt to confirm): the longest packaging note (characters) the intake accepts on a new edit. An older, longer note stays readable and shows a warning. Provisional.',
  },
  {
    key: 'plant_packaging_standards',
    value: {},
    description:
      'FB-09 (F-012, D-016 default; A-028 not received): plant code → the standard pack-out configuration Engineering has published for that plant. "Plant specified" packaging is offered only for a plant listed here, and "Pretium / plant preferred" is never offered (Paul Slomkowski). Empty until Engineering sends plant-packaging-standards.csv. Provisional.',
  },
  {
    key: 'intake_other_description_max_length',
    value: 200,
    description:
      'FB-15 (W13-03): the longest description (characters) of an "Other" product family, component or decoration. Provisional.',
  },
  {
    key: 'customer_master_data_notice',
    value: CUSTOMER_MASTER_DATA_NOTICE,
    description:
      'FB-15 (W13-10, Bailey Schmitt): shown on the Commit & Hand Off view and the closed-won quote when the customer is "not yet a Pretium customer" (no ERP account). Empty = no notice. Provisional wording.',
  },
  {
    key: 'intake_min_spec_fields',
    value: INTAKE_MIN_SPEC_FIELDS,
    description:
      'FB-02 (F-016, D-018 decided: Paul Slomkowski, Jim Zweifel, Matthew Graden, Tania Nazario): without a bottle or competitor drawing attached, every one of these must be filled to submit (422 DRAWING_OR_MIN_SPEC_REQUIRED). Keys: height, widthOrDiameter, depth, gramWeight, neck (diameter + finish), resin, color. Provisional: A-024 may add layer structure and a container photo.',
  },
  // ── FB-11 intake commercial inputs (D-032, 2026-11-06). Provisional.
  {
    key: 'standard_payment_terms',
    value: STANDARD_PAYMENT_TERMS,
    description: STANDARD_PAYMENT_TERMS_DESCRIPTION_FB31,
  },
  {
    // FB-08 (F-021): the default the Commercial panel pre-selects (the customer's request wins).
    key: 'default_payment_terms',
    value: DEFAULT_PAYMENT_TERMS,
    description: DEFAULT_PAYMENT_TERMS_DESCRIPTION,
  },
  {
    key: 'intake_redirect_message',
    value: INTAKE_REDIRECT_MESSAGE,
    description:
      'FB-02 (F-067): shown when a non-CCQ request class is chosen. D-030 (open) may change where pack-out changes go.',
  },
  {
    key: 'intake_description_template',
    value: '{container_size} {product_family}[, {resin}][ with {components}]',
    description:
      'Suggested standard description (Sarah Brennan). {field} is replaced by its label; a [ … ] segment is dropped when a field in it is empty. Format provisional.',
  },
  {
    key: 'intake_field_help',
    value: INTAKE_FIELD_HELP,
    description:
      'One-line "why we ask" helper text per intake field (feeds the P1 F-19 per-field explanations).',
  },
  // ── B-09 governed overrides. Who approves is a blueprint gap: interim SalesLeader / EngLead, confirm in R1.
  {
    key: 'overridable_fields',
    value: OVERRIDE_SETTINGS_SEED.fields,
    description:
      'Fields that may be overridden, with who requests, approves (approval: approver | self) and reverts each. Who approves overrides is a blueprint gap to confirm in R1.',
  },
  {
    key: 'override_justification_min_length',
    value: OVERRIDE_SETTINGS_SEED.justificationMinLength,
    description: 'Minimum length (characters, trimmed) of an override justification.',
  },
  // ── B-10 engineering queue (DEC-26: manual prioritized queue to the upfront engineering lead).
  {
    key: 'eng_queue_aging_days',
    value: ENG_QUEUE_SETTINGS_SEED.agingDays,
    description:
      "Engineering queue aging buckets in business days (US Central): < aging, aging–old, > old. 3 is Jim Zweifel's unwritten target. Buckets only, NOT an SLA (D-20).",
  },
  {
    key: 'eng_queue_backup_assigner_user_ids',
    value: ENG_QUEUE_SETTINGS_SEED.backupAssignerUserIds,
    description:
      'app_user ids who may assign / reassign engineering reviews when the EngLead is out (Op Model R-04). They also get the queue-arrival alert and need a role that can open the queue (engQueue.read).',
  },
  // ── FB-03 (F-059, D-021 open): the basis for utilization after the new business. Provisional.
  {
    key: 'capacity_basis',
    value: CAPACITY_BASIS_SEED,
    description:
      'FB-03 / D-021 (open): the basis for utilization after the new business. scheduledRunDaysPerYear defaults each capacity row; warnAbovePct turns the after-utilization amber (over 100 is always red); basisLabel is shown under the capacity table and in the CSV. Provisional until Faron Ipox and leadership confirm the basis (A-023).',
  },
  // ── FB-06 (F-062, D-008 open, A-006): the suggested engineer in the assign dialog. Provisional.
  {
    key: 'engineering_assignment_rules',
    value: ASSIGNMENT_RULES_SEED,
    description:
      'FB-06 (F-062, D-008 open): routing suggestions for the engineering assignment. A rule lists process types and / or resins (value-list codes; an empty list means any) and the engineer by surname or full name; the first matching rule wins and the assign dialog shows "Suggested: <name>". It never assigns: the lead still does. Seeded from the Nov 4 email from Paul Slomkowski (ISBM, RHB, IMM, IMM Preform → Neiberger; EBM, IBM → Pasillas); the resin rules are a fallback while the process type is not yet chosen. Provisional until D-008 is decided.',
  },
  // ── FB-16 (W13-12 to W13-14): the merged process & machine pick and the pack-out rule. Provisional.
  // Existing environments get the same three rows from migration 0045.
  {
    key: 'machine_type_process_map',
    value: MACHINE_TYPE_PROCESS_MAP_SEED,
    description:
      'FB-16 (W13-12): the process type behind each machine type. The engineer picks one "Process & machine type" (a machine type the chosen plant runs) and the server stores the process type from this map, so the G2 rule, the routing suggestion and the volume guardrails keep reading process_type. Every key must be an active machine type and every value an active process type. The non-forming machine types (DECO, PAD PRINTING, PRINTING, LAMINATION, DIE CUTTING, STAMPING, 12B) are OTHER until Engineering (Jim Zweifel) names their process (W13-W11). Provisional.',
  },
  {
    key: 'two_step_plant_machine_types',
    value: TWO_STEP_PLANT_MACHINE_TYPES_SEED,
    description:
      'FB-16 (W13-13): for a two-step process, the machine types a plant must run to be offered as the Preform plant (preform) or the Blow plant (blow). Machine-type codes. Seed: preform INJ-PREFORM; blow RHB or ISBM. Provisional.',
  },
  {
    key: 'pack_out_rule',
    value: PACK_OUT_RULE_SEED,
    description:
      'FB-16 (W13-14): pack-out. notTogether lists groups of counts of which only one may be filled (seed: units per bag and units per case). requireOneOf: when true, G2 cannot advance until one of units per bag, tray or case is filled; seeded false until Engineering confirms they know pack-out at quote time (W13-W7). Provisional.',
  },
  {
    key: 'capital_readiness_on_outcome',
    value: { 'G2:capital_required': 'pending' },
    description:
      'gate:outcome → the capital_readiness the decision writes on the pricing record (B-10: "Capital required" at G2 starts Pricing on pending).',
  },
  // ── FB-21 (N17-19): the readiness a quote starts on in Quoting. Provisional. Existing environments
  // get the same row from migration 0049.
  {
    key: 'capital_readiness_default',
    value: CAPITAL_READINESS_DEFAULT_SEED,
    description: CAPITAL_READINESS_DEFAULT_DESCRIPTION,
  },
  // ── FB-22 (N17-14): when the engineering lead is told about the two parts. Provisional. Existing
  // environments get the same row from migration 0052.
  {
    key: 'eng_lead_notify_when',
    value: ENG_LEAD_NOTIFY_WHEN_SEED,
    description: ENG_LEAD_NOTIFY_WHEN_DESCRIPTION,
  },
  // ── FB-23 (N18-04 to N18-07, N18-14, D4, D5): the engineering cost estimate. Provisional. Existing
  // environments get the same rows from migration 0055.
  {
    key: 'engineering_cost_lines',
    value: ENGINEERING_COST_LINES_SEED,
    description: FB23_SETTING_DESCRIPTIONS.engineering_cost_lines,
  },
  {
    key: 'engineering_cost_defaults',
    value: ENGINEERING_COST_DEFAULTS_SEED,
    description: FB23_SETTING_DESCRIPTIONS.engineering_cost_defaults,
  },
  {
    key: 'tooling_markup_default_pct',
    value: TOOLING_MARKUP_DEFAULT_PCT_SEED,
    // FB-53: 15 and new words (FB-23's words stay in FB23_SETTING_DESCRIPTIONS for migration 0055).
    description: TOOLING_MARKUP_DEFAULT_PCT_DESCRIPTION,
  },
  {
    key: 'offer_mold_charge_source',
    value: OFFER_MOLD_CHARGE_SOURCE_SEED,
    description: FB23_SETTING_DESCRIPTIONS.offer_mold_charge_source,
  },
  // ── FB-17 (W13-22): capital needed follows the preliminary capital figure. Provisional.
  // Existing environments get the same row from migration 0046.
  {
    key: 'capital_needed_above_usd',
    value: CAPITAL_NEEDED_ABOVE_USD_SEED,
    description:
      'FB-17 (W13-22): capital is needed when the preliminary capital on the engineering review is above this amount (USD). Seed 0: any amount above $0 needs capital, and the engineer enters $0 to say none is needed. When capital is needed a G2 Advance needs the equipment BOM, sets "capital likely" on the quote and starts capital readiness on pending. It replaces the G2 outcome "Advance – capital required", which is switched off. Provisional.',
  },
  {
    key: 'pricing_ref_formats',
    value: PRICING_REF_FORMATS_SEED,
    description:
      'B-11: format-only check for the legacy ERF numbers on the Quoting tab ({erf: {label, pattern, example}}). B-26: ERF is a transition-only reference and BPR is outside CCQ (a stored bpr entry is ignored). B-15 (2026-10-22): the format of the pricing-app export, ERF<yy>-<n> or EP<yy>-<n>.',
  },
  // ── B-26 demo feedback and the future-state deck. All provisional.
  {
    key: 'pricing_pass_through',
    value: PASS_THROUGH_SEED,
    description:
      'D-24: below this estimated annual revenue (USD) a price proceeds without formal Pricing approval, so the pricing gate does not become a bottleneck. null = off (Pricing has not set the amount): every price needs its approval.',
  },
  {
    key: 'legal_review_triggers',
    value: LEGAL_REVIEW_TRIGGERS_SEED,
    description:
      'D-25: when any switched-on trigger applies (new customer, nonstandard terms, tooling commitment), a Legal review is due before the offer is released. Whether it blocks G4 Advance is g4_required_checks.',
  },
  {
    // FB-01 (F-069): the approver is no longer blocked by fields other roles own.
    key: 'g4_required_checks',
    value: G4_REQUIRED_CHECKS_SEED,
    description: G4_REQUIRED_CHECKS_DESCRIPTION_FB31,
  },
  {
    // FB-08 (F-068, T-031): what the approver must fill before confirming the capital terms.
    key: 'capital_terms_required',
    value: CAPITAL_TERMS_REQUIRED_SEED,
    description: CAPITAL_TERMS_REQUIRED_DESCRIPTION,
  },
  {
    // FB-08 (F-082, D-002, A-035 open): the extra sign-off proposal, switched off.
    key: 'g4_additional_approvals',
    value: G4_ADDITIONAL_APPROVALS_SEED,
    description: G4_ADDITIONAL_APPROVALS_DESCRIPTION_FB31,
  },
  {
    // FB-07 (D-001): Quoting's ROI step (Finance) applies when capital is required, $0 CER included.
    key: 'roi_required_when',
    value: ROI_REQUIRED_WHEN_SEED,
    description: ROI_REQUIRED_WHEN_DESCRIPTION,
  },
  // ── FB-14 (F-031 summary half, D-013, A-031 partly received): the model summary. Provisional.
  {
    key: 'model_summary_templates',
    value: MODEL_SUMMARY_TEMPLATES_SEED,
    description:
      'FB-14 (F-031 summary half, D-013, A-031 partly received): the one-page summary maps. One entry per template: the attachment kind, how to recognise it (a sheet plus label cells) and the fields to read (a defined name when the workbook has one, else an A1 address; fallbackRef is used until the name exists). Inactive maps are not used. Seeded: the payback calculator (Finance, draft #3: cells proposed, Finance to confirm and add the QF_ names) and the pre-makeover ERF costing layout (FB-40: switched on, with its variant columns B to P for the per-item offer letter price). Provisional.',
  },
  {
    key: 'model_summary_visible',
    value: MODEL_SUMMARY_VISIBLE_SEED,
    description:
      'FB-14 (04 §2a, open): may QuoteFlow show the figures read from uploaded models (costing, payback) to the roles that read the quote? Seeded on (CLAUDE.md rule 2: every role that reads a quote sees its commercial figures). Off hides the figures everywhere; the files and their versions still show. Provisional until Gemma Cebolla decides.',
  },
  {
    key: 'model_summary_limits',
    value: MODEL_SUMMARY_LIMITS_SEED,
    description:
      'FB-14: the work cap for reading a model summary at upload: maxBytes (a larger file is stored and shows "too large"), timeoutMs (well inside the upload request), maxCells. Provisional.',
  },
  // ── FB-20 (F-070): the offer letter. Provisional; the wording waits on Legal.
  {
    key: 'offer_letter_template',
    value: OFFER_LETTER_TEMPLATE_SEED,
    description:
      "FB-20 (F-070): the offer letter's wording and layout. Every business sentence on the letter (title, introduction, pricing assumptions, closing, sign-off, footer), the price row labels and when each is required (piece price always; molds when the quote's tooling funding is one of customerFundedToolingModels; change parts never), and the Specifications rows. Tokens: {{quoteNumber}}, {{customerName}}, {{validUntil}}, {{paymentTerms}}, {{priceBasis}}, {{freight}}, {{toolingFunding}}, {{moldOwnership}}, {{conceptAssumptions}} (FB-24: a concept quote's assumptions, blank on any other quote); a sentence whose token has no value on the quote is left out. Seeded from the old Standard Quote Template (feedback/inputs/offer-letter-template-structure.md). Provisional, not approved by Legal; legalEntity and address are blank until Legal gives them.",
  },
  {
    key: 'offer_letter_wording_approved',
    value: OFFER_LETTER_WORDING_APPROVED_SEED,
    description:
      'FB-20: Legal has approved the offer letter wording. While false, every generated letter carries "DRAFT: wording not yet approved by Legal" in its header and the generate screen warns. Each letter records the value it was made with. Seeded false (Ben, 2026-11-16: no approved wording known).',
  },
  {
    key: 'offer_letter_block_if_costing_changed',
    value: OFFER_LETTER_BLOCK_IF_COSTING_CHANGED_SEED,
    description:
      'FB-20: refuse an offer letter when the costing workbook was uploaded after Final Review approved the quote (the price may have changed since G4). Seeded on. Provisional.',
  },
  {
    key: 'capital_management_notice',
    value: CAPITAL_NOTICE_SEED,
    description:
      'D-27: app_user ids told (awareness, not approval) the first time a quote is flagged "capital likely". Capital Management is not a CCQ role, so name the people. Empty = nobody yet.',
  },
  {
    key: 'market_development_notice',
    value: MARKET_DEV_NOTICE_SEED,
    description:
      'D-27: Market Development is told when a quote at or above minAnnualRevenueUsd enters Engineering Review (once per quote). null threshold = off; recipientUserIds = app_user ids.',
  },
  {
    key: 'process_owner',
    value: PROCESS_OWNER_SEED,
    description:
      'D-28: the CCQ Process Owner (net-new Commercial role, TBD; Oleg Yarovinski is interim). Set userId to the CCQ user; escalation routes with processOwner=true go to them.',
  },
  {
    key: 'escalation_routes',
    value: ESCALATION_ROUTES_SEED,
    description:
      'D-28: escalation types (the paths on the future-state stage maps) and who receives each: CCQ roles, named app_user ids (Operations / Supply Chain leadership, Market Development) and/or the Process Owner.',
  },
  // ── B-19 admin console.
  {
    key: 'role_change_request_url',
    value: null,
    description:
      'Where Admin > Users sends someone who needs a different CCQ role: the IT ticket form for Entra group membership (roles come from Entra groups; CCQ never edits them). Null = "contact the IT help desk" until IT confirms the link.',
  },
  {
    key: 'salesforce_new_opportunity_url',
    value: 'https://pretiumpkg.lightning.force.com/lightning/o/Opportunity/new',
    description:
      'Where the intake sends a KAM whose opportunity is not in Salesforce yet (DEC-12).',
  },
  {
    key: 'attachment_settings',
    value: ATTACHMENT_SETTINGS_SEED,
    description:
      'B-16 (D-SP): folders relative to the document library root ({quoteFolder} with {quote_number}, {draftFolder} with {draft_id}, {removedFolder} for soft deletes) and how many hours an uploader may remove their own file (Admin always may). Folder convention agreed at M7 with Bailey (ERF restructure for Ranger); /CCQ/{quote_number}/ until then.',
  },
  // ── FB-19 multi-item quotes (W13-32, W13-33, D-005 open). Provisional; the same values and words as
  // migration 0047.
  {
    key: 'quote_items_max',
    value: QUOTE_ITEMS_MAX_SEED,
    description:
      'FB-19 (W13-32, D-005 open): the most items one quote may hold. Checked on every draft save and at submit. Provisional.',
  },
  {
    key: 'opportunity_active_quotes',
    value: OPPORTUNITY_ACTIVE_QUOTES_SEED,
    description:
      'FB-19 (W13-33, D-005 open): may an opportunity have more than one active quote? one = no (409, as before FB-19); warn = yes, after the KAM confirms the warning that names the open quote (a KAM may put hot items in a separate quote). Provisional.',
  },
  {
    key: 'opportunity_active_quote_message',
    value: OPPORTUNITY_ACTIVE_QUOTE_MESSAGE_SEED,
    description:
      'FB-19 (W13-33): the warning a KAM sees when starting an intake on an opportunity that already has an active quote ({quoteNumber} and {kamName} are filled in; several open quotes are listed). Provisional wording.',
  },
  // ── FB-31 (N19-07): who approves non-standard payment terms. Provisional guess; migration 0056.
  {
    key: 'terms_exception_routes',
    value: TERMS_EXCEPTION_ROUTES_SEED,
    description: TERMS_EXCEPTION_ROUTES_DESCRIPTION,
  },
  // FB-29: the Salesforce write-back (see FB29_SETTINGS).
  ...FB29_SETTINGS,
  // ── FB-38 (N1203-10): flag a field. Provisional, OFF; existing environments get them from migration 0063.
  ...FB38_SETTINGS,
  // ── FB-39 (N1203-14): the opportunity record types the intake offers. Provisional, [] (every type); 0064.
  ...FB39_SETTINGS,
  ...FB43_SETTINGS,
  // ── FB-41 (N1204-04, N1204-06): Final Review warnings and the Legal trigger. Provisional; 0066.
  ...FB41_SETTINGS,
  // ── FB-40 (N1204-01): the late costing-column window after G3. Provisional, on; migration 0067.
  ...FB40_SETTINGS,
  // ── FB-42 (N1204-11, N1204-14, N1204-15): Finance's costing file, NPI assignees, CSR teams. Provisional.
  ...FB42_SETTINGS,
  // ── FB-44 (N1204-27): capacity evidence before a capacity approval. Provisional, 1; migration 0069.
  ...FB44_SETTINGS,
  // ── FB-45 (N1208-01): which cost-line total is the budgetary capital estimate. Provisional; 0074.
  ...FB45_SETTINGS,
  ...FB46_SETTINGS,
  // ── FB-47 (N1208-07): reminders for stalled items. Provisional, OFF; existing environments get them from 0075.
  ...FB47_SETTINGS,
  // ── FB-48 (N1209-04): the colour match form link. Provisional, empty; the FB-48 to FB-51 migration.
  ...FB48_SETTINGS,
  ...FB49_SETTINGS,
  ...FB51_SETTINGS,
  // ── FB-52, FB-53, FB-55 (Dec 10; FB-54 cut): Legal review stage, markup, offer letter. Provisional; 0077.
  ...FB52_55_SETTINGS,
  // ── FB-58 (N1210-21): answers that raise a flag, and the intake price-basis default. Provisional, OFF.
  ...FB58_SETTINGS,
  ...FB59_SETTINGS,
  ...FB63_SETTINGS,
  // ── FB-56 (N1210-17, N1210-18): email modes (empty) and the offer-sent prompt (OFF). Bundle E migration.
  ...FB56_SETTINGS,
  ...FB62_SETTINGS,
  // ── FB-54 Part A (N1210-05): the Final Review price check. Provisional, OFF; migration 0080.
  ...FB54_SETTINGS,
  // ── FB-60 (N1210-23): the like-item finder (on), its Salesforce search (OFF), tolerances, history keys.
  ...FB60_SETTINGS,
  // ── FB-57 (N1210-19): time budgets from the needed-by date. Provisional, OFF; FB-57's migration.
  ...FB57_SETTINGS,
];

export const seedAppSettings = (db: DbOrTx) =>
  upsertConfig(
    db,
    appSetting,
    APP_SETTINGS.map((s) => ({ ...s, provisional: true })),
    ['key'],
  );

/** Scoring model v1 as a row, derived from the domain seed (`packages/domain/src/scoring/seeds.ts`), the single source. */
export const SCORING_MODEL_V1 = scoringModelRow(SCORING_MODEL_V1_INPUT, {
  effectiveFrom: new Date('2026-10-01T00:00:00Z'),
  changeReason:
    'Seed v1: the PRD F-05 attribute set with provisional weights and bands, pending D-19 (M4).',
});

/**
 * FB-02 (F-009): v2 scores timing on the KAM's "Quote needed by" date. Same weights and bands as v1
 * (D-004 open). In a new database it is in effect from the same date as v1, so every score uses it
 * (intake no longer stores the close date v1 reads). Existing environments get it from migration 0028
 * (as max version + 1, copied from the model in effect, effective at the migration); here it is only
 * inserted when no model reads the need-by date yet, so a re-seed never rewrites a version an admin made.
 */
export const SCORING_MODEL_V2 = scoringModelRow(SCORING_MODEL_V2_INPUT, {
  effectiveFrom: new Date('2026-10-01T00:00:00Z'),
  changeReason:
    "FB-02 (F-009): timing reads the KAM's Quote needed by date instead of the Salesforce close date. Weights and bands unchanged (D-004 open).",
});

export async function seedScoringModel(db: DbOrTx): Promise<void> {
  await upsertConfig(
    db,
    scoringModel,
    [{ ...SCORING_MODEL_V1, provisional: true }],
    ['modelVersion'],
  );
  // Only when no model already reads the need-by date (migration 0028 may have made it as another version).
  const models = await db
    .select({ version: scoringModel.modelVersion, attributes: scoringModel.attributes })
    .from(scoringModel);
  const readsNeedBy = models.some(
    (m) =>
      m.version === SCORING_MODEL_V2.modelVersion ||
      (m.attributes as { key?: string; input?: string }[]).some(
        (a) => a.key === 'timing' && a.input === 'days_to_quote_needed',
      ),
  );
  if (!readsNeedBy) {
    await db
      .insert(scoringModel)
      .values({ ...SCORING_MODEL_V2, provisional: true })
      .onConflictDoNothing();
  }
  await seedScoringDraftV3(db);
}

/**
 * FB-10 (F-073, D-004 open): v3, an INACTIVE draft (no effective_from) with strategic-fit points by market
 * from the 9-box. The live model is not touched. Inserted once: not when a draft already exists, nor when an
 * FB-10 version was made before (an Admin who discarded or activated it is not given another). Existing
 * environments get the same draft, copied from the model in effect, from migration 0034.
 */
async function seedScoringDraftV3(db: DbOrTx): Promise<void> {
  const rows = await db
    .select({
      version: scoringModel.modelVersion,
      effectiveFrom: scoringModel.effectiveFrom,
      changeReason: scoringModel.changeReason,
    })
    .from(scoringModel);
  if (
    rows.some(
      (r) =>
        r.effectiveFrom === null ||
        r.changeReason.startsWith('FB-10') ||
        r.changeReason.startsWith('FB-12'),
    )
  )
    return;
  const version = Math.max(0, ...rows.map((r) => r.version)) + 1;
  await db.insert(scoringModel).values({
    ...scoringModelRow(
      { ...SCORING_MODEL_V3_INPUT, version },
      { effectiveFrom: new Date(), changeReason: SCORING_DRAFT_V3_CHANGE_REASON },
    ),
    effectiveFrom: null,
    provisional: true,
  });
}

/**
 * Salesforce stages (architecture §4.2) with the CCQ stage they usually line up with. The names and
 * order are the org's active OpportunityStage rows (read 2026-10-24): both the older and the newer
 * stage sets are active. Won = "Closed Won - Product Shipping" (a hyphen), lost = "Closed Lost". The
 * hints are provisional.
 */
export const SF_STAGES: [sfStage: string, hint: string | null][] = [
  ['Prospecting', 'INTAKE'],
  ['Qualification / Needs Analysis', 'INTAKE'],
  ['Qualifying', 'INTAKE'],
  ['RFP / Quote Entry - In Process', 'QUOTING'],
  ['Quoted', 'CUSTOMER_DECISION'],
  ['Quoting', 'QUOTING'],
  ['Negotiating', 'CUSTOMER_DECISION'],
  ['Negotiation / Customer Testing', 'CUSTOMER_DECISION'],
  ['Final Review', 'FINAL_REVIEW'],
  // B-26: an award waits in Commit & Hand Off until the CER and hand-off close it Won.
  ['Verbal Award', 'COMMIT_HANDOFF'],
  ['Verbal Award / Tool PO in Hand', 'COMMIT_HANDOFF'],
  ['PO(s) in hand', 'COMMIT_HANDOFF'],
  ['Closed Won - Product Shipping', 'AWARDED'],
  ['Closed Lost', 'CLOSED_LOST'],
];

export const seedSfStageMap = (db: DbOrTx) =>
  upsertConfig(
    db,
    sfStageMap,
    SF_STAGES.map(([sfStage, ccqStageHint], i) => ({
      sfStage,
      ccqStageHint,
      sort: (i + 1) * 10,
      provisional: true,
    })),
    ['sfStage'],
  );
