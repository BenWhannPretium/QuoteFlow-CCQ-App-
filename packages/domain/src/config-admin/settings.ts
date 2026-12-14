import { z } from 'zod';

import { attachmentKindsByPlaceSchema } from '../attachments/places';
import { parseAttachmentSettings } from '../attachments/rules';
import {
  LEGAL_REVIEW_STAGES,
  LEGAL_TOOLING_COMMITMENT_ANSWERS,
  parseCapitalNotice,
  parseCapitalTermsRequired,
  parseEscalationRoutes,
  parseG4RequiredChecks,
  parseLegalReviewTriggers,
  parseLegalReviewStage,
  parseLegalToolingCommitmentAnswer,
  parseMarketDevNotice,
  parsePassThrough,
  parseProcessOwner,
  parseTermsExceptionRoutes,
} from '../commercial';
import { parseAssignmentRules } from '../engineering/assignment-rules';
import { parseBudgetaryCapitalBasis } from '../engineering/budgetary-capital';
import { parseCapacityBasis } from '../engineering/capacity';
import { parseCapacitySignoffMinEvidence } from '../engineering/capacity-evidence-rule';
import { parseCapitalNeededAboveUsd } from '../engineering/capital-needed';
import { engCopyFromItemFieldsSchema } from '../engineering/copy-from-item';
import {
  parseEngineeringCostDefaults,
  parseEngineeringCostLines,
  parseToolingMarkupDefaultPct,
} from '../engineering/cost-estimate';
import {
  OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING,
  offerFlexiblePackagingTextSchema,
} from '../engineering/flexible-pack-out';
import { parseLikeItemMaxLength } from '../engineering/intake-fields';
import { parsePackOutRule } from '../engineering/pack-out';
import {
  parseMachineTypeProcessMap,
  parseTwoStepPlantMachineTypes,
} from '../engineering/process-machine';
import { engQueueSettingsSchema } from '../engineering/queue';
import { DomainError } from '../errors';
import {
  FIELD_FLAG_NOTE_MAX_HARD,
  FIELD_FLAG_NOTE_MAX_MIN,
  FIELD_FLAG_NOTE_MAX_SETTING,
  FIELD_FLAGS_SETTING,
} from '../field-flags';
import { parseAdditionalApprovals } from '../final-review/additional-approvals';
import { parseValidityDays } from '../final-review/release';
import { parseApproverTierRules } from '../final-review/tiers';
import { parseFinalReviewHiddenWarnings } from '../final-review/warnings';
import {
  FLAGGED_ANSWERS_ENABLED_SETTING,
  FLAGGED_ANSWERS_SETTING,
  INTAKE_PRICE_BASIS_DEFAULT_SETTING,
  flaggedAnswersSchema,
  intakePriceBasisDefaultSchema,
} from '../flags';
import { GLOSSARY_TERMS_SETTING, glossaryTermsSchema } from '../help';
import { COLOR_MATCH_FORM_URL_SETTING, parseColorMatchFormUrl } from '../intake/colour';
import {
  INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SETTING,
  intakeDistributorAccountIdsSchema,
} from '../intake/distributor';
import { intakeGuardrailsSchema } from '../intake/guardrails';
import { intakeConfigSchema } from '../intake/intake';
import {
  OPPORTUNITY_ACTIVE_QUOTES_MODES,
  parseOpportunityActiveQuoteMessage,
  parseOpportunityActiveQuotes,
  parseQuoteItemsMax,
} from '../intake/items';
import { MIN_SPEC_KEYS } from '../intake/product-facts';
import {
  INTAKE_RESIN_BLEND_MAX_ROWS_SETTING,
  intakeResinBlendMaxRowsSchema,
} from '../intake/resin-blend';
import { sfOpportunityRecordTypesSchema } from '../intake/sf-record-types';
import { shipToSourcesSchema } from '../intake/ship-to';
import { ENG_LEAD_NOTIFY_WHEN } from '../lead-review/parts';
import {
  LIKE_ITEM_FINDER_ENABLED_SETTING,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING,
  LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING,
  LIKE_ITEM_TOLERANCES_SETTING,
  parseLikeItemPricingHistoryKeys,
  parseLikeItemTolerances,
} from '../like-item/settings';
import {
  FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING,
  parseCostingColumnFirstChoiceAfterG3,
  parseFinalReviewPriceCheckEnabled,
  parseModelSummaryLimits,
  parseModelSummaryTemplates,
  parseModelSummaryVisible,
} from '../model-summary';
import {
  COMMENT_EMAIL_COLLAPSE_MINUTES_MAX,
  EMAIL_DEFAULT_MODES_SETTING,
  parseEmailDefaultModes,
} from '../notifications/events';
import {
  OFFER_SENT_PROMPT_AFTER_DAYS_SETTING,
  OFFER_SENT_PROMPT_ENABLED_SETTING,
  OFFER_SENT_PROMPT_MAX_SETTING,
  parseOfferSentPromptAfterDays,
  parseOfferSentPromptEnabled,
  parseOfferSentPromptMax,
} from '../notifications/offer-sent';
import {
  STALLED_REMINDER_AFTER_DAYS_SETTING,
  STALLED_REMINDER_HOUR_SETTING,
  STALLED_REMINDER_MAX_SETTING,
  STALLED_REMINDER_REPEAT_DAYS_SETTING,
  STALLED_REMINDERS_ENABLED_SETTING,
  parseStalledReminderAfterDays,
  parseStalledReminderHour,
  parseStalledReminderMax,
  parseStalledReminderRepeatDays,
  parseStalledRemindersEnabled,
} from '../notifications/stalled';
import {
  OFFER_MOLD_CHARGE_SOURCES,
  parseOfferMoldChargeSource,
  parseOfferLetterBlockIfCostingChanged,
  parseOfferLetterTemplate,
  parseOfferLetterWordingApproved,
  parseOfferTermsUrl,
} from '../offer-letter';
import { parseReceivingRoles } from '../outcome/handoff';
import { parseCsrTeams, parseNpiAssigneeRoles } from '../outcome/handoff-assignment';
import {
  parseCerLinkUrl,
  parseLinkedRequoteAllowedFrom,
  parseValidityNoticeRecipients,
} from '../outcome/requote';
import {
  REQUOTE_UNCHANGED_ENABLED_SETTING,
  REQUOTE_UNCHANGED_SKIP_G1_SETTING,
  parseRequoteUnchangedEnabled,
  parseRequoteUnchangedSkipG1,
} from '../outcome/requote-unchanged';
import { parseSalesforceInstanceUrl, parseSfOutcomeStageNames } from '../outcome/sf-stage';
import { parseValidityWarningDays } from '../outcome/validity';
import { overridableFieldSchema, parseOverrideSettings } from '../overrides/config';
import { parseFinanceReadsCostingWorkbook } from '../policy/attachment-access';
import {
  CAPITAL_READINESS_VALUES,
  parseCapitalReadinessDefault,
  parsePricingRefFormats,
} from '../pricing/record';
import { parseRoiRequiredWhen } from '../quoting-steps';
import {
  SF_WRITEBACK_MODES,
  SF_WRITEBACK_REGRESSION_MODES,
  parseSfWritebackEnabled,
  parseSfWritebackMap,
  parseSfWritebackMaxAttempts,
  parseSfWritebackMode,
  parseSfWritebackRegression,
  parseSfWritebackRetryMinutes,
} from '../salesforce-writeback/config';
import { volumeRoutingSchema } from '../scoring/volume-routing';
import {
  TIME_BUDGET_BASELINE_DAYS_SETTING,
  TIME_BUDGET_ENABLED_SETTING,
  TIME_BUDGET_MAX_SETTING,
  TIME_BUDGET_MIN_HISTORY_SETTING,
  TIME_BUDGET_NOTIFY_AT_PCT_SETTING,
  TIME_BUDGET_REPEAT_DAYS_SETTING,
  parseTimeBudgetBaselineDays,
  parseTimeBudgetEnabled,
  parseTimeBudgetMax,
  parseTimeBudgetMinHistory,
  parseTimeBudgetNotifyAtPct,
  parseTimeBudgetRepeatDays,
} from '../time-budget';
import { requiredRuleSchema } from '../types/workflow-config';
import { HOLD_OWNER_DEFAULTS, parseHoldOwnerDefault } from '../workflow/hold-owner';

/**
 * The admin console's app settings (B-19, CR-51). Each `app_setting` key the console knows has a
 * spec: which screen group it sits in, which editor renders it, and the parser that validates a new
 * value before it is saved. The parsers are the same ones the features use when they read the
 * setting, so a value the console accepts is a value the feature can run on.
 *
 * A key with no spec still shows (as JSON) and saves any well-formed JSON: that only happens for a
 * setting added after B-19 without a spec here, and adding one is the fix.
 */

export const SETTING_GROUPS = [
  'workflow',
  'proposal',
  'qualification',
  'intake',
  'engineering',
  // B-26
  'pricing',
  'final_review',
  'escalation',
  'overrides',
  'scoring',
  'notifications',
  'integrations',
  'other',
] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

/**
 * How the console renders a value. Structured editors for the CR-51 items; `json` for the rest.
 * - integer / number: a number input; `nullableNumber` adds "not set" (JSON null = off).
 * - numberMap: code → number rows (e.g. minimum volume by process type).
 * - agingDays: the two engineering-queue bucket edges.
 * - userIds: a user picker (app_user ids).
 * - rules: the guided required-field rule editor (domain DSL).
 * - overridableFields: per field, who requests / approves / reverts.
 * - select: one of `options`.
 */
export const SETTING_EDITORS = [
  'integer',
  'number',
  'nullableNumber',
  'boolean',
  'text',
  'select',
  'numberMap',
  'agingDays',
  'userIds',
  'rules',
  'overridableFields',
  'json',
] as const;
export type SettingEditor = (typeof SETTING_EDITORS)[number];

export interface SettingSpec {
  key: string;
  group: SettingGroup;
  label: string;
  editor: SettingEditor;
  /** `select` choices. */
  options?: readonly string[];
  /** Whether JSON null ("not set") is a valid value. */
  nullable?: boolean;
  /** Validates and normalises a proposed value. Throws INVALID_CONFIG. */
  parse(value: unknown): unknown;
}

function zodParser<T extends z.ZodType>(key: string, schema: T) {
  return (value: unknown): z.infer<T> => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => `${i.path.join('.') || '(value)'}: ${i.message}`)
        .join('; ');
      throw new DomainError('INVALID_CONFIG', `${key}: ${detail}`);
    }
    return parsed.data;
  };
}

/** A parser that rejects null for settings whose feature parser treats null as "use the seed". */
function notNull(key: string, parse: (v: unknown) => unknown) {
  return (value: unknown) => {
    if (value === null || value === undefined) {
      throw new DomainError('INVALID_CONFIG', `${key} needs a value`);
    }
    return parse(value);
  };
}

const nonNegative = z.number().finite().nonnegative();
const gateOutcomePair = z.string().regex(/^[A-Z0-9_]+:[a-z0-9_]+$/, 'use GATE:outcome');

const spec = (
  key: string,
  group: SettingGroup,
  label: string,
  editor: SettingEditor,
  parse: (value: unknown) => unknown,
  extra: Partial<Pick<SettingSpec, 'options' | 'nullable'>> = {},
): SettingSpec => ({ key, group, label, editor, parse, ...extra });

const z_ = zodParser;

export const SETTING_SPECS: readonly SettingSpec[] = [
  // Workflow
  spec(
    'g1_enabled',
    'workflow',
    'Use the G1 qualify gate',
    'boolean',
    z_('g1_enabled', z.boolean()),
  ),
  spec(
    'sla_hours_by_stage',
    'workflow',
    'SLA hours by stage (D-20; not set = aging buckets only)',
    'numberMap',
    z_('sla_hours_by_stage', z.record(z.string().min(1), z.number().positive()).nullable()),
    { nullable: true },
  ),
  // FB-17 (W13-25, provisional): who the hold-owner picker starts on.
  spec(
    'hold_owner_default',
    'workflow',
    'Hold owner the decision dialog starts on: the person working the stage (when there is exactly one) or the decider',
    'select',
    notNull('hold_owner_default', parseHoldOwnerDefault),
    { options: HOLD_OWNER_DEFAULTS },
  ),
  // Proposal validity (D-12)
  spec(
    'validity_days_default',
    'proposal',
    'Default proposal validity (days)',
    'integer',
    notNull('validity_days_default', parseValidityDays),
  ),
  spec(
    'validity_warning_days',
    'proposal',
    'Validity countdown turns amber at (days left)',
    'integer',
    notNull('validity_warning_days', parseValidityWarningDays),
  ),
  spec(
    'handoff_receiving_roles',
    'proposal',
    'Hand-off receiving roles',
    'json',
    notNull('handoff_receiving_roles', parseReceivingRoles),
  ),
  // FB-26 (N17-30, N17-31, N17-32; all provisional).
  spec(
    'linked_requote_allowed_from',
    'proposal',
    'A linked re-quote may start from (closed_expired, open_lapsed)',
    'json',
    notNull('linked_requote_allowed_from', parseLinkedRequoteAllowedFrom),
  ),
  spec(
    'validity_notice_recipients',
    'proposal',
    'Who is told a proposal is expiring or has expired (kam, g1_decider)',
    'json',
    notNull('validity_notice_recipients', parseValidityNoticeRecipients),
  ),
  spec(
    'cer_tool_url',
    'proposal',
    'CER tool link on the hand-off card (blank = not shown)',
    'text',
    (v) => parseCerLinkUrl(v, 'cer_tool_url'),
  ),
  spec(
    'cer_template_url',
    'proposal',
    'CER template link on the hand-off card (blank = not shown)',
    'text',
    (v) => parseCerLinkUrl(v, 'cer_template_url'),
  ),
  spec(
    'handoff_cer_proof_required',
    'proposal',
    'An approved CER needs a CER proof file before Commit & Hand Off can advance',
    'boolean',
    z_('handoff_cer_proof_required', z.boolean()),
  ),
  // FB-36 (N1201-11, N1201-12; provisional, seeded off): who receives an award.
  spec(
    'handoff_npi_assignment_enabled',
    'proposal',
    'The NPI hand-off lead assigns an NPI project engineer (post-award) after the award, and that assignment accepts the hand-off (off = the KAM records the acceptance)',
    'boolean',
    z_('handoff_npi_assignment_enabled', z.boolean()),
  ),
  spec(
    'handoff_csr_assignment_enabled',
    'proposal',
    'A CSR lead assigns a CSR after the award (never holds up closing the quote; off = no CSR shown or sent)',
    'boolean',
    z_('handoff_csr_assignment_enabled', z.boolean()),
  ),
  spec(
    'handoff_npi_help_text',
    'proposal',
    'Help line above "NPI project engineer (post-award)" on the hand-off card',
    'text',
    z_('handoff_npi_help_text', z.string().trim().min(1).max(500)),
  ),
  spec(
    'handoff_csr_help_text',
    'proposal',
    'Help line above "CSR" on the hand-off card',
    'text',
    z_('handoff_csr_help_text', z.string().trim().min(1).max(500)),
  ),
  spec(
    'sf_outcome_stage_names',
    'proposal',
    'Salesforce stage named in the reminder after a customer outcome',
    'json',
    notNull('sf_outcome_stage_names', parseSfOutcomeStageNames),
  ),
  // Qualification warnings (D-06)
  spec(
    'min_opportunity_value_warning_usd',
    'qualification',
    'Warn below this opportunity value (USD)',
    'nullableNumber',
    z_('min_opportunity_value_warning_usd', nonNegative.nullable()),
    { nullable: true },
  ),
  spec(
    'min_volume_warning_by_process',
    'qualification',
    'Warn below this annual volume, by process type (* = process not known yet)',
    'numberMap',
    z_('min_volume_warning_by_process', z.record(z.string().min(1), nonNegative)),
  ),
  spec(
    'qualification_exception_note_outcomes',
    'qualification',
    'Decisions that need a strategic exception note when a warning is raised',
    'json',
    z_('qualification_exception_note_outcomes', z.array(gateOutcomePair)),
  ),
  // FB-10 (T-011, D-004 open): volume-band routing at intake, seeded OFF.
  spec(
    'g1_volume_routing',
    'qualification',
    'Volume-band routing at intake: outside the band goes to the sales leader (G1), in the band straight to Engineering. Off until D-004 sets the band',
    'json',
    z_('g1_volume_routing', volumeRoutingSchema),
  ),
  // Scoring visibility
  spec(
    'kam_can_see_peer_scores',
    'scoring',
    "KAMs see peers' priority scores",
    'boolean',
    z_('kam_can_see_peer_scores', z.boolean()),
  ),
  // Intake (D-05, CR-08)
  spec(
    'intake_required_fields',
    'intake',
    'Intake fields that block a submit',
    'rules',
    z_('intake_required_fields', z.array(requiredRuleSchema)),
  ),
  spec(
    'intake_volume_placeholder',
    'intake',
    'Volume placeholder guard',
    'json',
    z_('intake_volume_placeholder', intakeConfigSchema.shape.volumePlaceholder),
  ),
  spec(
    'intake_default_request_class',
    'intake',
    'Default request class code',
    'text',
    z_('intake_default_request_class', z.string().trim().min(1)),
  ),
  // FB-02 (F-067): only these request classes are submitted to CCQ; the message points elsewhere (D-030).
  spec(
    'intake_allowed_request_classes',
    'intake',
    'Request classes that can be submitted to CCQ',
    'json',
    z_('intake_allowed_request_classes', intakeConfigSchema.shape.allowedRequestClasses),
  ),
  // FB-24 (N17-03): the concept classes the no-drawing minimum spec does not block (provisional).
  spec(
    'intake_min_spec_exempt_classes',
    'intake',
    'Request classes exempt from the no-drawing minimum spec (they need a render, photo or drawing and their assumptions)',
    'json',
    z_('intake_min_spec_exempt_classes', intakeConfigSchema.shape.minSpecExemptClasses),
  ),
  spec(
    'intake_variants_note_max_length',
    'intake',
    'Longest "Quote variants requested" note (characters)',
    'integer',
    z_('intake_variants_note_max_length', intakeConfigSchema.shape.variantsNoteMaxLength),
  ),
  // Without a spec a key takes any JSON. 0, a negative or a fraction here was saved, and the intake config
  // (a positive whole number) then failed to parse on every draft, submit and engineering-queue request.
  spec(
    'intake_other_description_max_length',
    'intake',
    'Longest description of an "Other" choice (characters)',
    'integer',
    z_('intake_other_description_max_length', intakeConfigSchema.shape.otherDescriptionMaxLength),
  ), // FB-15 (W13-10): wording shown on Commit & Hand Off for a customer with no ERP account. Empty = none.
  spec(
    'customer_master_data_notice',
    'intake',
    'Notice shown when the customer is not yet a Pretium customer (empty = no notice)',
    'text',
    z_('customer_master_data_notice', z.string().trim().max(1000)),
    // Not set = no notice: the text editor cannot send an empty value, so "off" has to be null.
    { nullable: true },
  ),
  // FB-19 (W13-32, W13-33; provisional): multi-item quotes and more than one quote per opportunity.
  spec(
    'quote_items_max',
    'intake',
    'Most items one quote may hold',
    'integer',
    notNull('quote_items_max', parseQuoteItemsMax),
  ),
  spec(
    'opportunity_active_quotes',
    'intake',
    'More than one active quote per opportunity: one = refused; warn = allowed after the KAM confirms the warning',
    'select',
    notNull('opportunity_active_quotes', parseOpportunityActiveQuotes),
    { options: OPPORTUNITY_ACTIVE_QUOTES_MODES },
  ),
  spec(
    'opportunity_active_quote_message',
    'intake',
    'Warning when the opportunity already has an active quote ({quoteNumber}, {kamName})',
    'text',
    notNull('opportunity_active_quote_message', parseOpportunityActiveQuoteMessage),
  ),
  // FB-24 (N17-01, D-18; provisional): where the intake pre-fills the ship-to from, in order.
  spec(
    'ship_to_sources',
    'intake',
    'Where the ship-to is pre-filled from, in order (product_spec, account); the first with a city and a state wins',
    'json',
    z_('ship_to_sources', shipToSourcesSchema),
  ),
  // FB-32 (N19-04; provisional, seeded off): the "Salesforce says X, Use this" hints under questions whose
  // Salesforce field has no confirmed meaning (the Color field of the product specification).
  spec(
    'intake_sf_suggestions_enabled',
    'intake',
    'Offer "Salesforce says X, Use this" hints for fields whose meaning Zachary Cairns has not confirmed (off = no hints)',
    'boolean',
    z_('intake_sf_suggestions_enabled', z.boolean()),
  ),
  // FB-34 (N1201-02; provisional): the one limit on "End user" and "Distributor or filler".
  spec(
    'intake_end_user_distributor_max_length',
    'intake',
    'Longest "End user" and "Distributor or filler" (characters)',
    'integer',
    z_(
      'intake_end_user_distributor_max_length',
      intakeConfigSchema.shape.endUserDistributorMaxLength,
    ),
  ),
  // FB-38 (N1203-10; provisional, seeded off): flag a field, a prototype for Bailey Schmitt to try.
  spec(
    FIELD_FLAGS_SETTING,
    'intake',
    'Reviewers who may send a quote back to the KAM can flag intake answers with a short note; the flags go with the send-back and the KAM sees each field outlined (off = no flags shown or accepted)',
    'boolean',
    z_(FIELD_FLAGS_SETTING, z.boolean()),
  ),
  spec(
    FIELD_FLAG_NOTE_MAX_SETTING,
    'intake',
    'Longest note on a flagged field (characters)',
    'integer',
    z_(
      FIELD_FLAG_NOTE_MAX_SETTING,
      z.number().int().min(FIELD_FLAG_NOTE_MAX_MIN).max(FIELD_FLAG_NOTE_MAX_HARD),
    ),
  ),
  // FB-58 (N1210-21; provisional, seeded off): answers that raise a flag on the quote's screens.
  spec(
    FLAGGED_ANSWERS_ENABLED_SETTING,
    'intake',
    'Show a flag on the quote when it holds one of the answers listed in "Answers that raise a flag" (off = no flag shown anywhere)',
    'boolean',
    z_(FLAGGED_ANSWERS_ENABLED_SETTING, z.boolean()),
  ),
  spec(
    FLAGGED_ANSWERS_SETTING,
    'intake',
    'Answers that raise a flag: the field, the answers, the label and help, notice or warning, and where it shows (quote_header, engineering, quoting, final_review, offer_letter)',
    'json',
    z_(FLAGGED_ANSWERS_SETTING, flaggedAnswersSchema),
  ),
  spec(
    INTAKE_PRICE_BASIS_DEFAULT_SETTING,
    'intake',
    'Price basis a new intake starts on when the KAM has not chosen (a Delivered or FOB code; not set = blank, as before)',
    'text',
    z_(INTAKE_PRICE_BASIS_DEFAULT_SETTING, intakePriceBasisDefaultSchema),
    { nullable: true },
  ),
  // FB-63 (N1210-26; provisional, waits on Bailey Schmitt): the glossary at /help/glossary.
  spec(
    GLOSSARY_TERMS_SETTING,
    'other',
    'Glossary: each term with its key (the link anchor), a plain definition, when to use it, an optional example and related keys',
    'json',
    z_(GLOSSARY_TERMS_SETTING, glossaryTermsSchema),
  ),
  // FB-34 (N1201-04; provisional, seeded off): the per-item "no channel conflict" check box.
  spec(
    'intake_channel_conflict_check_enabled',
    'intake',
    'Ask the KAM to confirm, per item, that there is no conflict with existing sales channels or distribution agreements (optional box, never pre-ticked; off = not shown, nothing stored)',
    'boolean',
    z_('intake_channel_conflict_check_enabled', z.boolean()),
  ),
  // FB-48 (N1209-04; provisional, empty): the colour match form a custom colour links to.
  spec(
    COLOR_MATCH_FORM_URL_SETTING,
    'intake',
    'Colour match form link shown beside a custom colour (blank = not shown; https only)',
    'text',
    parseColorMatchFormUrl,
  ),
  // FB-49 (N1209-05; provisional, seeded []): the accounts treated as distributors (end user required).
  spec(
    INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SETTING,
    'intake',
    'Salesforce account ids Pretium treats as distributors: the intake then requires the end user, and the KAM cannot untick "The customer is a distributor" (empty = none listed)',
    'json',
    z_(INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SETTING, intakeDistributorAccountIdsSchema),
  ),
  // FB-51 (N1209-06; provisional, seeded 4): the most resins in a "Blend of resins".
  spec(
    INTAKE_RESIN_BLEND_MAX_ROWS_SETTING,
    'intake',
    'Most resins in a "Blend of resins" at intake (2 to 10; a blend needs at least two)',
    'integer',
    z_(INTAKE_RESIN_BLEND_MAX_ROWS_SETTING, intakeResinBlendMaxRowsSchema),
  ),
  // FB-09 (F-019, D-016 default, provisional): cap for new edits of the packaging note.
  spec(
    'intake_free_text_max_length',
    'intake',
    'Longest packaging note (characters) for a new edit',
    'integer',
    z_('intake_free_text_max_length', intakeConfigSchema.shape.freeTextMaxLength),
  ),
  // FB-09 (F-012, D-016 default, provisional): the plant standard pack-out Engineering has published.
  spec(
    'plant_packaging_standards',
    'intake',
    'Plant standard pack-out configurations (plant code → configuration text); "Plant specified" is offered only for a plant listed here',
    'json',
    z_('plant_packaging_standards', z.record(z.string().min(1), z.string().trim().min(1).max(500))),
  ),
  spec(
    'intake_min_spec_fields',
    'intake',
    'Minimum spec required when no drawing is attached',
    'json',
    z_('intake_min_spec_fields', z.array(z.enum(MIN_SPEC_KEYS))),
  ),
  // FB-11 (F-080): the standard payment terms (value-list codes); anything else is flagged non-standard.
  spec(
    'standard_payment_terms',
    'intake',
    'Payment terms that count as standard (requested_payment_terms codes)',
    'json',
    z_('standard_payment_terms', intakeConfigSchema.shape.standardPaymentTerms),
  ),
  // FB-31 (N19-07, provisional): who approves which non-standard payment terms. The Admin console also
  // refuses a code that is not on requested_payment_terms (adminConfig.ts).
  spec(
    'terms_exception_routes',
    'pricing',
    'Who approves non-standard payment terms, by code, in order (a code no tier lists goes to the first tier). Provisional: thresholds not yet set by Sarah Brennan and Oleg Yarovinski',
    'json',
    notNull('terms_exception_routes', parseTermsExceptionRoutes),
  ),
  // FB-08 (F-021): the payment terms the Commercial panel offers when the customer asked for none.
  spec(
    'default_payment_terms',
    'pricing',
    'Payment terms pre-selected on the quote when the customer requested none (a requested_payment_terms code)',
    'text',
    z_('default_payment_terms', z.string().trim().min(1).max(40)),
  ),
  spec(
    'intake_redirect_message',
    'intake',
    'Message shown for a request class that is not submitted to CCQ',
    'text',
    z_('intake_redirect_message', z.string().trim().min(1).max(500)),
  ),
  spec(
    'intake_description_template',
    'intake',
    'Standard description template',
    'text',
    z_('intake_description_template', z.string().trim().min(1)),
  ),
  spec(
    'intake_field_help',
    'intake',
    '"Why we ask" help per intake field',
    'json',
    z_('intake_field_help', z.record(z.string().min(1), z.string())),
  ),
  // FB-10 (F-066, D-004 open): the platform-minimum warning, seeded OFF.
  spec(
    'intake_guardrails',
    'intake',
    'Platform-minimum warning (non-blocking): minimum annual volume per process type (Danielle Leu’s platform table, 2026-11-09). Off until D-004',
    'json',
    z_('intake_guardrails', intakeGuardrailsSchema),
  ),
  // Engineering queue (DEC-26, R-04)
  spec(
    'eng_queue_aging_days',
    'engineering',
    'Engineering queue aging buckets (business days)',
    'agingDays',
    z_('eng_queue_aging_days', engQueueSettingsSchema.shape.agingDays),
  ),
  spec(
    'eng_queue_backup_assigner_user_ids',
    'engineering',
    'Backup assigners when the engineering lead is out',
    'userIds',
    z_('eng_queue_backup_assigner_user_ids', z.array(z.uuid()).refine(unique, 'duplicate user')),
  ),
  // FB-06 (F-062, D-008 open): the engineer suggested in the assign dialog, by process type and resin.
  spec(
    'engineering_assignment_rules',
    'engineering',
    'Suggested engineer by process type and resin (the lead still assigns)',
    'json',
    notNull('engineering_assignment_rules', parseAssignmentRules),
  ),
  // FB-16 (W13-12, W13-13, W13-14; provisional). The Admin API also checks the codes against the active
  // machine-type and process-type lists before saving (the parsers cannot know the lists).
  spec(
    'machine_type_process_map',
    'engineering',
    'Process type behind each machine type (the engineer picks the machine type; the process is derived)',
    'json',
    notNull('machine_type_process_map', parseMachineTypeProcessMap),
  ),
  // FB-43 (N1204-20; provisional, waits on Jim Zweifel): which Solution fields "Copy from Item N" fills.
  spec(
    'eng_copy_from_item_fields',
    'engineering',
    'Multi-item quotes: the Solution fields "Copy from Item N" fills on item 2 and up (plant_code, machine_type, machine_platform, cavitation, cycle_time_s, tooling_notes; the process follows the machine type; empty = no button)',
    'json',
    z_('eng_copy_from_item_fields', engCopyFromItemFieldsSchema),
  ),
  spec(
    'two_step_plant_machine_types',
    'engineering',
    'Two-step process: the machine types a plant must run to be offered as the preform plant or the blow plant',
    'json',
    notNull('two_step_plant_machine_types', parseTwoStepPlantMachineTypes),
  ),
  spec(
    'pack_out_rule',
    'engineering',
    'Pack-out: which counts cannot be filled in together, and whether one of bag / tray / case is required to advance (off until Engineering confirms)',
    'json',
    notNull('pack_out_rule', parsePackOutRule),
  ),
  // FB-23 (N18-04 to N18-07, N18-14, D4, D5; provisional): the engineering cost estimate.
  spec(
    'engineering_cost_lines',
    'engineering',
    'Engineering cost lines (tooling and new-line equipment): label, which processes show each, and which are customer funded',
    'json',
    notNull('engineering_cost_lines', parseEngineeringCostLines),
  ),
  spec(
    'engineering_cost_defaults',
    'engineering',
    'Standard figures the cost lines pre-fill: freight for a complete mold, freight per lower blow mold, start-up assistance (3 days)',
    'json',
    notNull('engineering_cost_defaults', parseEngineeringCostDefaults),
  ),
  spec(
    'tooling_markup_default_pct',
    'engineering',
    'Markup on customer-funded tooling when none is noted on the item (%; 0 = no markup unless noted)',
    'number',
    notNull('tooling_markup_default_pct', parseToolingMarkupDefaultPct),
  ),
  // FB-45 (N1208-01, open decision 18; provisional): which cost-line total is the budgetary capital estimate.
  spec(
    'budgetary_capital_basis',
    'engineering',
    "Which total of the cost lines is the budgetary capital estimate: project_total (every line, customer-funded included) or net_cost (net cost to Pretium). Applies the next time an item's cost estimate is saved",
    'text',
    notNull('budgetary_capital_basis', parseBudgetaryCapitalBasis),
  ),
  // FB-46 (N1208-06; provisional): the like-item note's limit (the column allows 2000).
  spec(
    'eng_like_item_max_length',
    'engineering',
    'Longest "Like item reviewed" note on the Engineering tab (characters, 20 to 2000)',
    'integer',
    notNull('eng_like_item_max_length', parseLikeItemMaxLength),
  ),
  spec(
    'capital_readiness_on_outcome',
    'engineering',
    'Capital readiness written by a gate decision (GATE:outcome → readiness)',
    'json',
    z_('capital_readiness_on_outcome', z.record(gateOutcomePair, z.enum(CAPITAL_READINESS_VALUES))),
  ),
  // FB-21 (N17-19, provisional): the readiness a quote entering Quoting with none starts on.
  spec(
    'capital_readiness_default',
    'pricing',
    'Capital readiness a quote starts on when it enters Quoting: whenNeeded (Engineering says capital is needed) and whenNotNeeded',
    'json',
    notNull('capital_readiness_default', parseCapitalReadinessDefault),
  ),
  // FB-22 (N17-14, provisional): when the engineering lead is told about the two parts.
  spec(
    'eng_lead_notify_when',
    'engineering',
    'When the engineering lead is told a quote is ready for review: both_parts (once the engineer and the production scheduler have both submitted) or each_part',
    'text',
    z_('eng_lead_notify_when', z.enum(ENG_LEAD_NOTIFY_WHEN)),
  ),
  // FB-17 (W13-22, provisional): capital is needed when the preliminary capital is above this.
  spec(
    'capital_needed_above_usd',
    'engineering',
    'Capital is needed when the preliminary capital is above this amount (USD); 0 = any amount above $0',
    'number',
    notNull('capital_needed_above_usd', parseCapitalNeededAboveUsd),
  ),
  // The basis of practical capacity (provisional, D-021). Validated here as it is where it is read.
  spec(
    'capacity_basis',
    'engineering',
    'Capacity basis: scheduled run days a year (1-366), the utilization % that raises a warning (1-100) and the label shown beside it',
    'json',
    notNull('capacity_basis', parseCapacityBasis),
  ),
  // Pricing (B-26, D-24)
  spec(
    'pricing_pass_through',
    'pricing',
    'Price proceeds without formal approval below this annual revenue (not set = every price is approved)',
    'json',
    notNull('pricing_pass_through', parsePassThrough),
  ),
  // FB-07 (D-001): when Quoting's ROI step applies (Finance uploads the ROI model before G3).
  spec(
    'roi_required_when',
    'pricing',
    "When a quote needs Finance's payback model before the price is approved (G2 outcomes, capital likely, funding models)",
    'json',
    notNull('roi_required_when', parseRoiRequiredWhen),
  ),
  // FB-14 (F-031 summary half, D-013, A-031): the one-page summary read from an uploaded model.
  spec(
    'model_summary_templates',
    'pricing',
    'Model summary maps: per template, the attachment kind, how to recognise it (sheet + label cells) and the cells to read (a defined name, else an A1 address). Inactive maps are not used. Variants: one column per variant (a label row and named rows), for the offer letter price of each item',
    'json',
    notNull('model_summary_templates', parseModelSummaryTemplates),
  ),
  spec(
    'model_summary_visible',
    'pricing',
    'Show the figures read from uploaded models (costing, payback) on the Quoting tab and at Final Review',
    'boolean',
    notNull('model_summary_visible', parseModelSummaryVisible),
  ),
  spec(
    'model_summary_limits',
    'pricing',
    'Model summary work cap: largest file read (bytes), time limit (ms), most cells kept',
    'json',
    notNull('model_summary_limits', parseModelSummaryLimits),
  ),
  // FB-40 (N1204-01; provisional, seeded on): after G3 the pricing lead may fill a missing costing column.
  spec(
    'costing_column_first_choice_after_g3',
    'pricing',
    'After Pricing approval, the pricing lead may fill a missing costing column for an item (until the offer letter is generated)',
    'boolean',
    notNull('costing_column_first_choice_after_g3', parseCostingColumnFirstChoiceAfterG3),
  ),
  // FB-20 (F-070): the offer letter. Provisional; the wording waits on Legal.
  spec(
    'offer_letter_template',
    'pricing',
    'Offer letter wording and layout: title, introduction, closing, the pricing-assumptions list, the price row labels and which are required, the Specifications rows, the footer. Tokens allowed: {{quoteNumber}}, {{customerName}}, {{validUntil}}, {{paymentTerms}}, {{priceBasis}}, {{freight}}, {{toolingFunding}}, {{moldOwnership}}',
    'json',
    notNull('offer_letter_template', parseOfferLetterTemplate),
  ),
  spec(
    'offer_letter_wording_approved',
    'pricing',
    'Legal has approved the offer letter\'s wording (off: every letter carries "DRAFT: wording not yet approved by Legal")',
    'boolean',
    notNull('offer_letter_wording_approved', parseOfferLetterWordingApproved),
  ),
  // FB-23 (N18-14, D5; provisional): the Molds row's source.
  spec(
    'offer_mold_charge_source',
    'pricing',
    "Offer letter Molds row: the costing workbook's mold charge, else the item's customer tooling price from Engineering (workbook_then_engineering), or the workbook only (workbook_only)",
    'select',
    notNull('offer_mold_charge_source', parseOfferMoldChargeSource),
    { options: [...OFFER_MOLD_CHARGE_SOURCES] },
  ),
  // FB-59 (N1210-20; provisional): the Packaging row for "Customer accepts several".
  spec(
    OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING,
    'pricing',
    "Offer letter Packaging row when the customer accepts several pack-outs (the KAM's list is not printed)",
    'text',
    z_(OFFER_FLEXIBLE_PACKAGING_TEXT_SETTING, offerFlexiblePackagingTextSchema),
  ),
  spec(
    'offer_letter_block_if_costing_changed',
    'pricing',
    'Refuse an offer letter when the costing workbook was replaced after Final Review approved the quote',
    'boolean',
    notNull('offer_letter_block_if_costing_changed', parseOfferLetterBlockIfCostingChanged),
  ),
  // FB-55 (N1210-14): the terms and conditions link on the offer letter.
  spec(
    'offer_terms_url',
    'pricing',
    "Offer letter: link to Pretium's online terms and conditions, printed after the terms sentence (an https address; blank = no link)",
    'text',
    (v) => parseOfferTermsUrl(v) ?? '',
  ),
  // Capital and Market Development notices (B-26, D-27)
  spec(
    'capital_management_notice',
    'notifications',
    'Capital Management early notice: who hears when a quote is flagged "capital likely"',
    'json',
    notNull('capital_management_notice', parseCapitalNotice),
  ),
  spec(
    'market_development_notice',
    'notifications',
    'Market Development notice: value threshold and who hears',
    'json',
    notNull('market_development_notice', parseMarketDevNotice),
  ),
  // Escalations and the Process Owner (B-26, D-28)
  spec(
    'process_owner',
    'escalation',
    'CCQ Process Owner (owns the process, not the work)',
    'json',
    notNull('process_owner', parseProcessOwner),
  ),
  spec(
    'escalation_routes',
    'escalation',
    'Escalation types and who receives each',
    'json',
    notNull('escalation_routes', parseEscalationRoutes),
  ),
  // Final Review (D-10)
  spec(
    'legal_review_triggers',
    'final_review',
    'Legal review triggers before G4 releases the offer (D-25)',
    'json',
    notNull('legal_review_triggers', parseLegalReviewTriggers),
  ),
  // FB-01 (F-069): which of the terms check and the Legal review block G4 Advance (D-003).
  spec(
    'g4_required_checks',
    'final_review',
    'Checks that block G4 Advance: terms_checked, legal_review, terms_exception, terms_finalized (the rest are warnings, D-003). legal_review is ignored while legal_review_stage is COMMIT_HANDOFF',
    'json',
    notNull('g4_required_checks', parseG4RequiredChecks),
  ),
  // FB-08 (F-068): which capital terms the approver must fill before confirming them.
  spec(
    'capital_terms_required',
    'final_review',
    'Capital terms required before the approver confirms them: funding_model, mold_ownership, amortization, min_supply, agreement',
    'json',
    notNull('capital_terms_required', parseCapitalTermsRequired),
  ),
  // FB-08 (F-082, D-002, A-035 open): extra Final Review sign-offs, seeded off.
  spec(
    'g4_additional_approvals',
    'final_review',
    'Extra Final Review sign-offs by funding model (e.g. sales leader, then leadership). Rules with active: false do nothing',
    'json',
    notNull('g4_additional_approvals', parseAdditionalApprovals),
  ),
  spec(
    'g4_tier_rules',
    'final_review',
    'Final Review approver tiers (not set = any Approver)',
    'json',
    (v) => parseApproverTierRules(v),
    { nullable: true },
  ),
  // Overrides (R1)
  spec(
    'overridable_fields',
    'overrides',
    'Override approvers per field',
    'overridableFields',
    (v) =>
      parseOverrideSettings({
        fields: z_('overridable_fields', z.array(overridableFieldSchema))(v),
        justificationMinLength: 1,
      }).fields,
  ),
  spec(
    'override_justification_min_length',
    'overrides',
    'Minimum override justification length (characters)',
    'integer',
    z_('override_justification_min_length', z.number().int().min(1).max(500)),
  ),
  // Notifications
  spec(
    'email_notifications_enabled',
    'notifications',
    'Send notification emails',
    'boolean',
    z_('email_notifications_enabled', z.boolean()),
  ),
  spec(
    'comment_email_collapse_minutes',
    'notifications',
    'Minutes comment emails wait so several go out as one (0 = send each at once)',
    'number',
    z_(
      'comment_email_collapse_minutes',
      z.number().int().min(0).max(COMMENT_EMAIL_COLLAPSE_MINUTES_MAX),
    ),
  ),
  // Integrations and data
  spec(
    'salesforce_instance_url',
    'integrations',
    'Salesforce Lightning URL (blank = show the plain opportunity ID)',
    'text',
    parseSalesforceInstanceUrl,
  ),
  spec(
    'pricing_ref_formats',
    'integrations',
    'Legacy ERF number format (transition only)',
    'json',
    notNull('pricing_ref_formats', parsePricingRefFormats),
  ),
  // FB-39 (N1203-14; provisional, seeded [] = every type): which opportunity record types the intake offers.
  spec(
    'salesforce_opportunity_record_types',
    'integrations',
    'Salesforce opportunity record types the intake offers (empty = every type; after a change, run Admin → Integrations → Full re-sync)',
    'json',
    z_('salesforce_opportunity_record_types', sfOpportunityRecordTypesSchema),
  ),
  spec(
    'salesforce_new_opportunity_url',
    'integrations',
    'Salesforce "new opportunity" link',
    'text',
    z_('salesforce_new_opportunity_url', z.url({ protocol: /^https$/ })),
  ),
  spec(
    'role_change_request_url',
    'other',
    'IT ticket form for role changes (not set = "contact the IT help desk")',
    'text',
    z_('role_change_request_url', z.url({ protocol: /^https$/ }).nullable()),
    { nullable: true },
  ),
  spec(
    'sf_amount_suspect_below_usd',
    'integrations',
    'Flag Salesforce amounts below (USD) as placeholders',
    'number',
    z_('sf_amount_suspect_below_usd', nonNegative),
  ),
  spec(
    'attachment_settings',
    'integrations',
    'Attachment folders and removal window',
    'json',
    notNull('attachment_settings', parseAttachmentSettings),
  ),
  // FB-24 (N17-06, N17-07; provisional): the file types the intake and the quote's Attachments tab offer.
  spec(
    'attachment_kinds_by_place',
    'integrations',
    'File types offered at intake and on the quote (the server refuses other types at intake)',
    'json',
    z_('attachment_kinds_by_place', attachmentKindsByPlaceSchema),
  ),
  spec(
    'default_scope_type',
    'other',
    'Data scope for users with no scope row',
    'select',
    z_('default_scope_type', z.enum(['all', 'owner'])),
    { options: ['all', 'owner'] },
  ),
  // FB-29 (N19-01, D-16w): the Salesforce write-back, switched off and provisional. Switching the mode to
  // live is also refused by the API unless this environment has a write connection (SF_WRITE_MODE).
  spec(
    'sf_writeback_enabled',
    'integrations',
    'Salesforce write-back: on',
    'boolean',
    notNull('sf_writeback_enabled', parseSfWritebackEnabled),
  ),
  spec(
    'sf_writeback_mode',
    'integrations',
    'Salesforce write-back: dry run (records only) or live (sends)',
    'select',
    notNull('sf_writeback_mode', parseSfWritebackMode),
    { options: [...SF_WRITEBACK_MODES] },
  ),
  spec(
    'sf_writeback_map',
    'integrations',
    'Salesforce write-back: what is written, and where',
    'json',
    notNull('sf_writeback_map', (v) => parseSfWritebackMap(v)),
  ),
  spec(
    'sf_writeback_stage_regression',
    'integrations',
    'Salesforce write-back: never move an opportunity to an earlier stage',
    'select',
    notNull('sf_writeback_stage_regression', parseSfWritebackRegression),
    { options: [...SF_WRITEBACK_REGRESSION_MODES] },
  ),
  spec(
    'sf_writeback_max_attempts',
    'integrations',
    'Salesforce write-back: tries before a write fails',
    'integer',
    notNull('sf_writeback_max_attempts', parseSfWritebackMaxAttempts),
  ),
  spec(
    'sf_writeback_retry_minutes',
    'integrations',
    'Salesforce write-back: minutes to wait between tries',
    'json',
    notNull('sf_writeback_retry_minutes', parseSfWritebackRetryMinutes),
  ),
  // FB-41 (N1204-04; provisional): the warnings Final Review does not show (or record at G4).
  spec(
    'final_review_hidden_warnings',
    'final_review',
    'Warnings Final Review does not show or record (warning codes; empty = show every warning)',
    'json',
    notNull('final_review_hidden_warnings', parseFinalReviewHiddenWarnings),
  ),
  // FB-41 (N1204-06; provisional, seeded yes as before): which tooling-commitment answer needs Legal.
  spec(
    'legal_review_tooling_commitment_answer',
    'final_review',
    'The customer tooling-commitment answer that triggers a Legal review (yes or no; unanswered never does)',
    'select',
    notNull('legal_review_tooling_commitment_answer', parseLegalToolingCommitmentAnswer),
    { options: [...LEGAL_TOOLING_COMMITMENT_ANSWERS] },
  ),
  // FB-42 (N1204-11, N1204-14, N1204-15; provisional): Finance and the costing workbook, who the NPI
  // hand-off lead may assign, and each CSR lead's team.
  spec(
    'finance_reads_costing_workbook',
    'pricing',
    'Finance may open the costing workbook to build the payback model (off = only roles that see the figures)',
    'boolean',
    (v) => {
      if (typeof v !== 'boolean') {
        throw new DomainError(
          'INVALID_CONFIG',
          'finance_reads_costing_workbook must be true or false',
        );
      }
      return parseFinanceReadsCostingWorkbook(v);
    },
  ),
  spec(
    'handoff_npi_assignee_roles',
    'proposal',
    'Roles the NPI hand-off lead may assign (post-award roles only: PostAward, ProductEngineer)',
    'json',
    parseNpiAssigneeRoles,
  ),
  spec(
    'csr_teams',
    'proposal',
    'CSR teams: each CSR lead assigns only from their own team ([] = every CSR lead sees every CSR)',
    'json',
    parseCsrTeams,
  ),
  // FB-44 (N1204-27; provisional): capacity is never approved with no capacity evidence.
  spec(
    'capacity_signoff_min_evidence_per_item',
    'engineering',
    'Capacity evidence rows each item needs before capacity can be approved (0 = no check)',
    'integer',
    notNull('capacity_signoff_min_evidence_per_item', parseCapacitySignoffMinEvidence),
  ),
  // FB-47 (N1208-07; provisional, seeded off): reminders for stalled items, in-app only.
  spec(
    STALLED_REMINDERS_ENABLED_SETTING,
    'notifications',
    'Remind whoever has the move when a quote has sat in its stage too long (in-app only; off = no reminders)',
    'boolean',
    notNull(STALLED_REMINDERS_ENABLED_SETTING, parseStalledRemindersEnabled),
  ),
  spec(
    STALLED_REMINDER_AFTER_DAYS_SETTING,
    'notifications',
    'Business days in a stage before the first reminder, by stage key (a stage not listed is never reminded)',
    'numberMap',
    notNull(STALLED_REMINDER_AFTER_DAYS_SETTING, parseStalledReminderAfterDays),
  ),
  spec(
    STALLED_REMINDER_REPEAT_DAYS_SETTING,
    'notifications',
    'Business days between reminders for the same quote and stage',
    'integer',
    notNull(STALLED_REMINDER_REPEAT_DAYS_SETTING, parseStalledReminderRepeatDays),
  ),
  spec(
    STALLED_REMINDER_MAX_SETTING,
    'notifications',
    'Most reminders for one quote in one stage',
    'integer',
    notNull(STALLED_REMINDER_MAX_SETTING, parseStalledReminderMax),
  ),
  spec(
    STALLED_REMINDER_HOUR_SETTING,
    'notifications',
    'Hour of the day (US Central, 0 to 23) the daily reminder run starts',
    'integer',
    notNull(STALLED_REMINDER_HOUR_SETTING, parseStalledReminderHour),
  ),
  // FB-52 (N1210-02; provisional, seeded COMMIT_HANDOFF): where the Legal review is recorded.
  spec(
    'legal_review_stage',
    'final_review',
    'Where the Legal review is recorded: COMMIT_HANDOFF (on the hand-off card; needed to close Won when a trigger applies) or FINAL_REVIEW (as before: a Final Review warning, or a blocker when g4_required_checks lists legal_review)',
    'select',
    notNull('legal_review_stage', parseLegalReviewStage),
    { options: [...LEGAL_REVIEW_STAGES] },
  ),
  // FB-56 (N1210-17, N1210-18; provisional): which notices email, and "have you sent the offer?".
  spec(
    EMAIL_DEFAULT_MODES_SETTING,
    'notifications',
    'Email for these notice types, overriding the built-in choice ({} = every type as built; "immediate" or "none")',
    'json',
    notNull(EMAIL_DEFAULT_MODES_SETTING, parseEmailDefaultModes),
  ),
  spec(
    OFFER_SENT_PROMPT_ENABLED_SETTING,
    'notifications',
    'Ask the KAM whether a generated offer letter was sent ("Offers to send" and a reminder; off = neither)',
    'boolean',
    notNull(OFFER_SENT_PROMPT_ENABLED_SETTING, parseOfferSentPromptEnabled),
  ),
  spec(
    OFFER_SENT_PROMPT_AFTER_DAYS_SETTING,
    'notifications',
    'Business days after an offer letter before the KAM is reminded it is not marked sent (also how long "Not yet" waits)',
    'integer',
    notNull(OFFER_SENT_PROMPT_AFTER_DAYS_SETTING, parseOfferSentPromptAfterDays),
  ),
  spec(
    OFFER_SENT_PROMPT_MAX_SETTING,
    'notifications',
    'Most "have you sent the offer?" reminders for one letter',
    'integer',
    notNull(OFFER_SENT_PROMPT_MAX_SETTING, parseOfferSentPromptMax),
  ),
  // FB-62 (N1210-25, provisional).
  spec(
    REQUOTE_UNCHANGED_ENABLED_SETTING,
    'proposal',
    'Offer "nothing has changed" when a linked re-quote starts (copies engineering and capacity; off = the re-quote as before)',
    'boolean',
    notNull(REQUOTE_UNCHANGED_ENABLED_SETTING, parseRequoteUnchangedEnabled),
  ),
  spec(
    REQUOTE_UNCHANGED_SKIP_G1_SETTING,
    'proposal',
    'Let a "nothing has changed" re-quote skip G1 Qualify and go straight to Engineering (off = the sales leader qualifies it)',
    'boolean',
    notNull(REQUOTE_UNCHANGED_SKIP_G1_SETTING, parseRequoteUnchangedSkipG1),
  ),
  // FB-54 (N1210-05, provisional, seeded off): the Final Review price check (floor, target, offer price).
  spec(
    FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING,
    'pricing',
    "Show Pricing's floor and target (read from the costing workbook) beside the offer letter's price on the Quoting tab and Final Review, and warn at Final Review when the price is below the floor",
    'boolean',
    notNull(FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING, parseFinalReviewPriceCheckEnabled),
  ),
  // FB-60 (N1210-23; provisional): the like-item finder at intake and on the Engineering tab.
  spec(
    LIKE_ITEM_FINDER_ENABLED_SETTING,
    'intake',
    'Show the like-item finder (search and suggestions) under the like item at intake and on the Engineering tab (off = no finder anywhere)',
    'boolean',
    z_(LIKE_ITEM_FINDER_ENABLED_SETTING, z.boolean()),
  ),
  spec(
    LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING,
    'intake',
    'Also search Salesforce products in the like-item finder (needs the Salesforce owner and IT to approve the product read; the live search is not built yet)',
    'boolean',
    z_(LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING, z.boolean()),
  ),
  spec(
    LIKE_ITEM_TOLERANCES_SETTING,
    'intake',
    'Like-item suggestions: how close counts as close, in percent of the entered value (capacity, heightMm, widthOrDiameterMm, depthMm, gramWeightG). Placeholders',
    'json',
    notNull(LIKE_ITEM_TOLERANCES_SETTING, parseLikeItemTolerances),
  ),
  spec(
    LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING,
    'intake',
    'Like-item finder: the pricing-history export columns that hold the neck finish, capacity, sizes, gram weight and mold number (empty = not in the export)',
    'json',
    notNull(LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING, parseLikeItemPricingHistoryKeys),
  ),
  // FB-57 (N1210-19; provisional, seeded off): time budgets from the KAM's needed-by date.
  spec(
    TIME_BUDGET_ENABLED_SETTING,
    'notifications',
    'Share the days to the needed-by date across the stages, show the line on the quote, and tell whoever has the move when their stage runs over (off = none of it)',
    'boolean',
    notNull(TIME_BUDGET_ENABLED_SETTING, parseTimeBudgetEnabled),
  ),
  spec(
    TIME_BUDGET_BASELINE_DAYS_SETTING,
    'notifications',
    'Usual business days per stage until a stage has enough history (placeholders; only the stages listed are budgeted)',
    'numberMap',
    notNull(TIME_BUDGET_BASELINE_DAYS_SETTING, parseTimeBudgetBaselineDays),
  ),
  spec(
    TIME_BUDGET_MIN_HISTORY_SETTING,
    'notifications',
    'Closed stays a stage needs before its own average replaces the baseline',
    'integer',
    notNull(TIME_BUDGET_MIN_HISTORY_SETTING, parseTimeBudgetMinHistory),
  ),
  spec(
    TIME_BUDGET_NOTIFY_AT_PCT_SETTING,
    'notifications',
    'Tell whoever has the move once their stage has used this share of its budget (per cent, 50 to 300)',
    'integer',
    notNull(TIME_BUDGET_NOTIFY_AT_PCT_SETTING, parseTimeBudgetNotifyAtPct),
  ),
  spec(
    TIME_BUDGET_REPEAT_DAYS_SETTING,
    'notifications',
    'Business days between time-budget notices for the same stage (also how long "I need more time" holds them)',
    'integer',
    notNull(TIME_BUDGET_REPEAT_DAYS_SETTING, parseTimeBudgetRepeatDays),
  ),
  spec(
    TIME_BUDGET_MAX_SETTING,
    'notifications',
    'Most time-budget notices for one quote in one stage',
    'integer',
    notNull(TIME_BUDGET_MAX_SETTING, parseTimeBudgetMax),
  ),
];

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

const SPECS = new Map(SETTING_SPECS.map((s) => [s.key, s]));

/** The spec for a key; a generic JSON spec for keys the console has no editor for. */
export function settingSpec(key: string): SettingSpec {
  return (
    SPECS.get(key) ?? {
      key,
      group: 'other',
      label: key,
      editor: 'json',
      nullable: true,
      parse: zodParser(key, z.json()),
    }
  );
}

/**
 * Validates a proposed value for `key` and returns what to store (normalised: trimmed, defaults
 * applied). Throws INVALID_CONFIG. JSON null means "not set" and is only valid where the spec says so,
 * so `g4_tier_rules: null` (disabled) is stored as null rather than replaced by a fallback.
 */
export function parseSettingValue(key: string, value: unknown): unknown {
  const s = settingSpec(key);
  if (value === null || value === undefined) {
    if (!s.nullable) throw new DomainError('INVALID_CONFIG', `${s.label} needs a value`);
    return null;
  }
  try {
    return s.parse(value);
  } catch (err) {
    // DR-approver-leadership-admin-10: the Admin reads the setting's label, never its key
    // ("validity_days_default must be …" → "Proposal validity (days) must be …").
    if (err instanceof DomainError && s.label !== key) {
      throw new DomainError(err.code, err.message.split(key).join(s.label), err.field);
    }
    throw err;
  }
}
