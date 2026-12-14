import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { c, documented, inList } from './_doc';
import { stageDefinition } from './config';
import {
  ACCEPTANCE_EVIDENCE,
  ATTACHMENT_KINDS,
  ATTACHMENT_STORAGES,
  CAPACITY_SIGNOFF_STATUSES,
  CAPITAL_READINESS,
  CER_STATUSES,
  COST_MODEL_REQUIREMENTS,
  CUSTOMER_STATUSES,
  INTAKE_SOURCE_CLEARED_REASONS,
  OVERRIDE_APPROVAL_MODES,
  OVERRIDE_STATUSES,
  QUOTE_STATUSES,
  QUOTE_TERMS_EXCEPTION_STATUSES,
  RESUME_AT,
  SF_STATUS_FLAGS,
  TERMS_EXCEPTION_APPROVER_PERMISSIONS,
  TERMS_EXCEPTION_STATUSES,
  VERSIONED_ATTACHMENT_KINDS,
  MODEL_SUMMARY_FIELD_STATES,
  MODEL_SUMMARY_FIELD_TYPES,
  MODEL_SUMMARY_KINDS,
  MODEL_SUMMARY_REASONS,
  MODEL_SUMMARY_STATUSES,
  MODEL_SUMMARY_UNITS,
} from './enums';
import { appUser, baseColumns, timestamptz } from './identity';

const SF = 'Salesforce (read-only)';
const KAM = 'KAM';
const ENG = 'Engineering (EngLead / Engineer)';
const PRICING = 'Pricing';
const SYSTEM = 'CCQ (system)';
const COMMERCIAL =
  ' Commercial tag: stripped for roles without quote.read.commercialFields (every role holds it since 2026-10-30).';

const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: 'number' });
const userRef = (name: string) => uuid(name).references(() => appUser.id, { onDelete: 'restrict' });
const quoteRef = () =>
  uuid('quote_id')
    .notNull()
    .references(() => quote.id, { onDelete: 'restrict' });

export const customer = documented(
  pgTable(
    'customer',
    {
      ...baseColumns(),
      sfAccountId: c(
        text('sf_account_id').unique(),
        'Salesforce Account id. Every customer from intake has one since FB-02 (F-007, D-011: new accounts start in Salesforce); null only on rows typed at intake before FB-02.',
        SF,
      ),
      name: c(text('name').notNull(), 'Customer name.', SF),
      status: c(
        text('status').notNull(),
        'existing | not_yet_established (DEC-27: no account creation at intake). FB-02: not_yet_established = "Not yet a Pretium customer (no ERP account)", the KAM\'s answer at intake; it drives the new_customer Legal review trigger.',
        KAM,
      ),
      defaultShipTo: c(
        jsonb('default_ship_to'),
        'Default ship-to address {line1, city, state, postal, country}.',
        SF,
      ),
      source: c(
        text('source').notNull().default('salesforce'),
        'Where the row came from: salesforce | intake | synthetic.',
        SYSTEM,
      ),
      lastSyncedAt: c(timestamptz('last_synced_at'), 'Last refresh from Salesforce.', SYSTEM),
      location: c(
        text('location'),
        'Deprecated (FB-02, F-007): where a not-yet-established customer is, as typed at intake before FB-02. Kept for history; no longer written.',
        KAM,
      ),
      contact: c(
        jsonb('contact'),
        "Deprecated (FB-02, F-007): a not-yet-established customer's contact {name, email, phone} typed at intake before FB-02. Kept for history; no longer written.",
        KAM,
      ),
    },
    (t) => [
      check('customer_status_check', inList(t.status, CUSTOMER_STATUSES)),
      // FB-02 (F-007): an existing customer has an SF account; a not-yet-established one (no ERP account)
      // now has one too, except rows typed at intake before FB-02.
      check(
        'customer_existing_has_sf_account_check',
        sql`${t.status} <> 'existing' or ${t.sfAccountId} is not null`,
      ),
      index('customer_name_idx').on(t.name),
      // B-14 pipeline search (`q`: ILIKE '%…%' on the account name).
      index('customer_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    ],
  ),
  {
    area: 'workflow',
    owner: SF,
    description: 'Customer an opportunity is for. Existing (SF account) or not yet established.',
  },
);

export const sfOpportunitySnapshot = documented(
  pgTable(
    'sf_opportunity_snapshot',
    {
      ...baseColumns(),
      sfOpportunityId: c(
        text('sf_opportunity_id').notNull().unique(),
        'Salesforce Opportunity id.',
      ),
      name: c(text('name').notNull(), 'Opportunity name.'),
      accountId: c(text('account_id'), 'Salesforce Account id.'),
      accountName: c(text('account_name'), 'Account name as shown in SF.'),
      ownerAlias: c(text('owner_alias'), 'Opportunity owner alias.'),
      ownerEmail: c(text('owner_email'), 'Opportunity owner email (maps to the KAM).'),
      amount: c(money('amount'), 'Opportunity amount (USD).'),
      closeDate: c(date('close_date', { mode: 'string' }), 'Expected close date.'),
      sfStage: c(text('sf_stage'), 'Salesforce StageName (see sf_stage_map).'),
      erfNumberSf: c(text('erf_number_sf'), 'ERF number recorded on the opportunity, if any.'),
      quoteSourceSf: c(text('quote_source_sf'), 'Quote source field from SF.'),
      ownerName: c(text('owner_name'), 'Opportunity owner display name.'),
      isClosed: c(
        boolean('is_closed').notNull().default(false),
        'SF IsClosed (Closed Won or Closed Lost).',
      ),
      isWon: c(boolean('is_won').notNull().default(false), 'SF IsWon.'),
      systemModstamp: c(
        timestamptz('system_modstamp'),
        'SF SystemModstamp of the copy; the delta sync reads records changed after the last run.',
      ),
      deletedInSfAt: c(
        timestamptz('deleted_in_sf_at'),
        'When SF reported the opportunity deleted. The snapshot is kept, never deleted.',
        SYSTEM,
      ),
      dataQuality: c(
        text('data_quality').array().notNull().default([]),
        'Mapper flags: amount_missing | amount_suspect | account_missing | owner_missing | close_date_missing.',
        SYSTEM,
      ),
      raw: c(
        jsonb('raw').notNull().default({}),
        'Full SF payload as received, for troubleshooting.',
      ),
      syncedAt: c(timestamptz('synced_at').notNull(), 'When the snapshot was taken.', SYSTEM),
      recordTypeSf: c(
        text('record_type_sf'),
        'FB-39 (N1203-14): the opportunity record type name (RecordType.Name), read only while app_setting salesforce_opportunity_record_types holds names. Null until then, and on a row the delta sync has not rewritten since the list was set (a full sync fills it). A null row is offered by the intake picker.',
        SYSTEM,
      ),
    },
    (t) => [
      index('sf_opportunity_snapshot_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
      index('sf_opportunity_snapshot_account_name_trgm_idx').using(
        'gin',
        t.accountName.op('gin_trgm_ops'),
      ),
      index('sf_opportunity_snapshot_owner_email_idx').on(t.ownerEmail),
    ],
  ),
  {
    area: 'workflow',
    owner: SF,
    description: 'Read-only copy of a Salesforce opportunity. Every quote links to one (DEC-12).',
  },
);

export const quote = documented(
  pgTable(
    'quote',
    {
      ...baseColumns(),
      // Identity and status
      quoteNumber: c(
        text('quote_number').notNull().unique(),
        'CCQ-YYYY-NNNNN from next_quote_number().',
        SYSTEM,
      ),
      sfOpportunityId: c(
        text('sf_opportunity_id')
          .notNull()
          .references(() => sfOpportunitySnapshot.sfOpportunityId, { onDelete: 'restrict' }),
        'Salesforce opportunity the quote belongs to (required, DEC-12).',
        KAM,
      ),
      customerId: c(
        uuid('customer_id').references(() => customer.id, { onDelete: 'restrict' }),
        'Customer.',
        KAM,
      ),
      kamUserId: c(
        userRef('kam_user_id').notNull(),
        'Owning KAM. Drives owner-scoped access.',
        KAM,
      ),
      region: c(
        text('region'),
        'Sales region of the opportunity; drives region-scoped access.',
        KAM,
      ),
      stageKey: c(
        text('stage_key')
          .notNull()
          .references(() => stageDefinition.key, { onDelete: 'restrict', onUpdate: 'cascade' }),
        'Current workflow stage.',
        SYSTEM,
      ),
      status: c(text('status').notNull().default('active'), 'active | on_hold | closed.', SYSTEM),
      version: c(
        integer('version').notNull().default(1),
        'Bumped on return / rework / re-quote. Prior decisions are kept.',
        SYSTEM,
      ),
      // Intake
      description: c(text('description'), 'Free-text description of the request.', KAM),
      structuredDescription: c(
        jsonb('structured_description'),
        'Structured description, e.g. {size, shape, finish, decoration}. FB-19: size and standard mirror item 1 (quote_item.container_size, standard_description).',
        KAM,
      ),
      productFamily: c(
        text('product_family'),
        'value_list product_family code. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      market: c(text('market'), 'value_list market code.', KAM),
      subMarket: c(
        text('sub_market'),
        "value_list sub_market code (FB-12); belongs to the quote's market. Optional. Sets the strategic-fit score.",
        KAM,
      ),
      resin: c(
        text('resin'),
        'value_list resin code. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      components: c(
        text('components').array().notNull().default([]),
        'value_list component codes. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      estAnnualVolume: c(
        bigint('est_annual_volume', { mode: 'number' }),
        "Estimated annual volume (units). FB-19: the sum of the items' volumes (quote_item.est_annual_volume), written by the server at submit.",
        KAM,
      ),
      estAnnualRevenue: c(money('est_annual_revenue'), 'Estimated annual revenue (USD).', KAM),
      estAnnualRevenueSf: c(
        money('est_annual_revenue_sf'),
        'The SF opportunity amount the revenue was pre-filled from (kept when the KAM edits it).',
        SF,
      ),
      estAnnualVolumeConfirmed: c(
        boolean('est_annual_volume_confirmed').notNull().default(false),
        "The KAM confirmed a round, placeholder-looking volume (e.g. 1,000,000) is real. FB-19: true only when every item's volume is confirmed.",
        KAM,
      ),
      expectedCloseDate: c(
        date('expected_close_date', { mode: 'string' }),
        'Deprecated (FB-02, F-008 / T-009): the close date the KAM edited at intake before FB-02. Kept for history and analytics; no longer written. The live value is sf_opportunity_snapshot.close_date.',
        KAM,
      ),
      quoteNeededBy: c(
        date('quote_needed_by', { mode: 'string' }),
        'FB-02 (F-009): when the customer needs the quote (after the submit date). Feeds the timing attribute of the priority score.',
        KAM,
      ),
      productNeededBy: c(
        date('product_needed_by', { mode: 'string' }),
        "FB-02 (F-009): the KAM's best estimate of the customer's launch need; on or after quote_needed_by. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.",
        KAM,
      ),
      drawingStatus: c(
        text('drawing_status'),
        'value_list drawing_status code. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      neckFinish: c(
        text('neck_finish'),
        'Deprecated (FB-02, F-010): the old single neck_finish code, or free text when "Other". Kept for history; no longer written. Migration 0028 split it into neck_diameter / neck_finish_type.',
        KAM,
      ),
      // FB-02 (F-010): the neck as three pick-lists (Jim Zweifel's lists, provisional).
      neckDiameter: c(
        text('neck_diameter'),
        'FB-02: value_list neck_diameter code (mm, or 409 / 605D snap; CUSTOM). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      neckDiameterCustom: c(
        text('neck_diameter_custom'),
        'FB-02: short description (≤ 120) when neck_diameter is Custom; null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      neckFinishType: c(
        text('neck_finish_type'),
        'FB-02: value_list neck_finish_type code (400, 410, CRC, Snap…; CUSTOM). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      neckFinishTypeCustom: c(
        text('neck_finish_type_custom'),
        'FB-02: short description (≤ 120) when neck_finish_type is Custom; null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      neckSpecialFeature: c(
        text('neck_special_feature'),
        'FB-02: optional value_list neck_special_feature code (CT, Multi Lead, Tamper Evident, Vented; CUSTOM). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      neckSpecialFeatureCustom: c(
        text('neck_special_feature_custom'),
        'FB-02: short description (≤ 120) when neck_special_feature is Custom; null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-02 (F-011, F-055, F-023, F-075): resin grade, PCR, color, additives, variants.
      resinCustomerSpecified: c(
        boolean('resin_customer_specified').notNull().default(false),
        'FB-02 (F-011): the customer specifies the resin; resin_grade names it. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      resinGrade: c(
        text('resin_grade'),
        'FB-02 (F-011): supplier / grade of a customer-specified resin (≤ 120), e.g. "LyondellBasell Pro-fax 6331". FB-09: also required when resin is Other. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      resinBlend: c(
        jsonb('resin_blend').$type<{ resin: string; pct: number }[]>().notNull().default([]),
        'FB-51 (N1209-06, provisional): while resin is a blend choice (value_list resin meta blend, seeded BLEND), the blend as [{resin, pct}]: a value_list resin code and a whole percent 1 to 99, two rows or more, totalling 100. Empty otherwise. Mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item. Fabric reads resin_blend_json.',
        KAM,
      ),
      pcrLevel: c(
        text('pcr_level'),
        'FB-02 (F-055): value_list pcr_level code (0% / Virgin, 25, 30, 50, 100 %, Other). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      colorType: c(
        text('color_type'),
        'FB-02 (F-023): value_list color_type code (NATURAL / CUSTOM). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      colorDescription: c(
        text('color_description'),
        'FB-02 (F-023): the custom color (≤ 120); null for Natural. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-48 (N1209-01, N1209-03): whether a colorant is added, and the like item. Mirror item 1.
      colorAdded: c(
        boolean('color_added').notNull().default(false),
        'FB-48 (N1209-01): "Colour is added to the resin": a colorant is mixed in, so Pricing costs it (false: the resin is already that colour, or natural). The colour choice applies only while true. Not inferred for quotes from before FB-48 (false). Mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      likeItemRef: c(
        text('like_item_ref'),
        'FB-48 (N1209-03): the like item, an item Pretium already makes that is closest in size and colour (its Salesforce item number or a name, ≤ 60). Optional; required at submit for an in-house colour (color_type meta likeItem). Mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      pcrLevelOther: c(
        text('pcr_level_other'),
        'FB-09 (Danielle Leu): the customer-specified PCR level (≤ 120) when pcr_level is Other; null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      additive: c(
        text('additive'),
        'FB-09: value_list additive code (None / UV / Barrier / Antistat / Impact Modifier / Other). Not backfilled: older quotes keep their additives text only. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      additives: c(
        text('additives'),
        'FB-02 (F-023): additives note (≤ 200). FB-09: required, as the customer-specified additive, when additive is Other. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-02 (F-013): component follow-ups (written only while the component is picked).
      linerSpec: c(
        text('liner_spec'),
        'FB-02 (F-013): liner spec (≤ 120) when a Liner is picked. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      labelsPurchasedBy: c(
        text('labels_purchased_by'),
        'FB-02 (F-013): value_list labels_purchased_by code (CUSTOMER / PRETIUM) when a Label is picked. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      decorationType: c(
        text('decoration_type'),
        'Deprecated by FB-24 (N17-02): use decoration_types. Kept, no longer written (the last single code before FB-24). Was: value_list decoration_type code when Decoration is picked; mirrored item 1.',
        KAM,
      ),
      decorationTypes: c(
        text('decoration_types').array().notNull().default([]),
        'FB-24 (N17-02): value_list decoration_type codes when Decoration is picked (several at once). Mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item. Back-filled from decoration_type.',
        KAM,
      ),
      decorationPrintColors: c(
        integer('decoration_print_colors'),
        'FB-02 (F-013): number of print colors (1–12) when Decoration is picked. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-15 (W13-03): what an "Other" product family, component or decoration is. Product facts:
      // FB-19 moves them to quote_item with the other per-item fields.
      productFamilyOther: c(
        text('product_family_other'),
        'FB-15 (W13-03): what the product family is when product_family is Other (≤ intake_other_description_max_length, seed 200); null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      componentOther: c(
        text('component_other'),
        'FB-15 (W13-03): what the "Other" component is when components include Other (≤ intake_other_description_max_length); null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      decorationTypeOther: c(
        text('decoration_type_other'),
        'FB-15 (W13-03): what the decoration is when decoration_type is Other and Decoration is picked (≤ intake_other_description_max_length); null otherwise. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-02 (F-016, D-018): dimensions for the drawing-or-minimum-spec rule.
      heightMm: c(
        numeric('height_mm', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): product height (mm). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      widthOrDiameterMm: c(
        numeric('width_or_diameter_mm', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): product width or diameter (mm). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      depthMm: c(
        numeric('depth_mm', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): product depth (mm). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      gramWeightG: c(
        numeric('gram_weight_g', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): gram weight (g). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-02 (F-015): modify an existing mold.
      modifyExistingMold: c(
        boolean('modify_existing_mold').notNull().default(false),
        'FB-02 (F-015): the request modifies an existing mold (Engineering queue chip). FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      existingMoldRef: c(
        text('existing_mold_ref'),
        'FB-02 (F-015): the existing mold / part number (≤ 60) when modify_existing_mold. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      moldChangeDescription: c(
        text('mold_change_description'),
        'FB-02 (F-015): what changes (≤ 500), e.g. "finish change 28-410 → 28-400". FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      // FB-02 (F-014)
      rfpLink: c(
        text('rfp_link'),
        'FB-02 (F-014): customer RFP / portal link (https only, ≤ 500).',
        KAM,
      ),
      quoteVariantsNote: c(
        text('quote_variants_note'),
        'FB-02 (F-075, D-017 option B): variants the customer wants priced (limit: intake_variants_note_max_length). No data-model branching; structured scenarios are F-056.',
        KAM,
      ),
      // FB-34 (N1201-02, provisional): who the product is for and who the customer buys through or who
      // fills it. Optional free text, request level; not scored, not in any gate rule, not read from or
      // written to Salesforce. No database length check: intake_end_user_distributor_max_length is the limit.
      endUserName: c(
        text('end_user_name'),
        'FB-34 (N1201-02, provisional): the end user, the brand the product is for when that is not the customer. Optional free text (limit: intake_end_user_distributor_max_length). Not read from or written to Salesforce.',
        KAM,
      ),
      distributorOrFillerName: c(
        text('distributor_or_filler_name'),
        'FB-34 (N1201-02, provisional): the distributor the customer buys through, or the filler who fills the product, when that applies. Optional free text (limit: intake_end_user_distributor_max_length). Not read from or written to Salesforce.',
        KAM,
      ),
      customerIsDistributor: c(
        boolean('customer_is_distributor').notNull().default(false),
        'FB-49 (N1209-05, provisional): the customer is a distributor: the KAM ticked "The customer is a distributor", or its Salesforce account is on app_setting intake_distributor_account_ids (then always true). While true the end user is required at submit. Copied by a re-quote. Not read from or written to Salesforce.',
        KAM,
      ),
      // FB-11 (D-032, F-080, F-063 dunnage only, F-085): commercial inputs at intake. All optional.
      // The customer-funding answer is the existing tooling_funding_model column (the Commercial panel edits it too).
      requestedPaymentTerms: c(
        text('requested_payment_terms'),
        'FB-11 (F-080): value_list requested_payment_terms code the customer asks for. Non-standard when not in app_setting standard_payment_terms (derived, not stored). FB-08 reconciles it with the terms record.',
        KAM,
      ),
      requestedPaymentTermsOther: c(
        text('requested_payment_terms_other'),
        'FB-11 (F-080): short description (≤ 120) when requested_payment_terms is Other; null otherwise.',
        KAM,
      ),
      returnableDunnage: c(
        boolean('returnable_dunnage').notNull().default(false),
        'FB-11 (F-063, A-033): the customer wants returnable (multi-trip) dunnage; false = single-trip. Safety stock and stocking programs are not captured (not confirmed).',
        KAM,
      ),
      priceBasis: c(
        text('price_basis'),
        'FB-11 (F-080): value_list price_basis code (FOB Pretium plant / Delivered).',
        KAM,
      ),
      freightType: c(
        text('freight_type'),
        'FB-11 (F-080): value_list freight_type code (flatbed, van, drop trailer, T-bar, other) when the price basis is delivered; cleared otherwise.',
        KAM,
      ),
      freightSpecialArrangements: c(
        text('freight_special_arrangements'),
        'FB-11 (F-080): special freight arrangements (≤ 200), e.g. a drop trailer or T-bars; cleared when the price basis is not delivered.',
        KAM,
      ),
      customerSharePct: c(
        numeric('customer_share_pct', { precision: 5, scale: 2, mode: 'number' }),
        "FB-15 (W13-09, provisional): the customer's share of the tooling in percent (0–100, a whole number or one decimal) when tooling_funding_model is Shared (value_list meta customerShare); Pretium covers the rest. Optional; null for any other funding.",
        KAM,
      ),
      bidReference: c(
        text('bid_reference'),
        'FB-11 (F-085): optional bid / program reference (≤ 60). A plain reference: it does not link quotes or relax one active quote per opportunity (F-084 is P1).',
        KAM,
      ),
      guardrailWarning: c(
        text('guardrail_warning'),
        'FB-10 (F-066): the platform-minimum warning shown to the KAM at the last submit ("Below the platform minimum for …"), kept for G1. Null when none. A warning only: it never blocked the submit.',
        KAM,
      ),
      packagingType: c(
        text('packaging_type'),
        'value_list packaging_type code. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      packagingNotes: c(
        text('packaging_notes'),
        'Packaging requirements. FB-19: mirrors item 1 (quote_item), written by the server at submit; new code reads quote_item.',
        KAM,
      ),
      requestClass: c(text('request_class'), 'value_list request_class code.', KAM),
      conceptAssumptions: c(
        text('concept_assumptions'),
        "FB-24 (N17-03): the KAM's assumptions for a concept / innovation request (a class in intake_min_spec_exempt_classes; ≤ 1,000, required then). Shown to Engineering, Pricing and Final Review, and in the offer letter ({{conceptAssumptions}}). Null for any other class.",
        KAM,
      ),
      customerContactName: c(
        text('customer_contact_name'),
        "FB-55 (N1210-10): who the offer is addressed to at the customer (≤ 120), entered by the KAM at intake and on the Commercial terms tab until Final Review advances; prefills the offer letter's Attention line. Never read from Salesforce. Copied by a re-quote.",
        KAM,
      ),
      // FB-24 (Ben's decision D4, provisional placement): the customer asks Pretium to hold stock for it.
      stockHoldRequested: c(
        boolean('stock_hold_requested'),
        'FB-24 (D4, Faron Ipox): the customer wants Pretium to hold stock for it (an extra cost Pricing needs to know). true = yes, false = no, null = not known yet. Optional.',
        KAM,
      ),
      stockHoldWeeks: c(
        integer('stock_hold_weeks'),
        'FB-24 (D4): for how long (weeks, whole number 1-520) the customer wants stock held; only when stock_hold_requested is true.',
        KAM,
      ),
      stockHoldNote: c(
        text('stock_hold_note'),
        'FB-24 (D4): a note on the stocking agreement (≤ 300).',
        KAM,
      ),
      commentsForEngineering: c(
        text('comments_for_engineering'),
        'Notes from the KAM to Engineering.',
        KAM,
      ),
      submittedAt: c(
        timestamptz('submitted_at'),
        'When the KAM submitted the intake (the quote was created).',
        SYSTEM,
      ),
      // Ship-to
      shipTo: c(
        jsonb('ship_to'),
        'Ship / fill destination used for the quote {line1, city, state, postal, country}; city and state required at intake (FB-02, F-017).',
        KAM,
      ),
      shipToOverridden: c(
        boolean('ship_to_overridden').notNull().default(false),
        'True when it differs from the customer default.',
        KAM,
      ),
      shipToOriginal: c(
        jsonb('ship_to_original'),
        'The customer default ship-to the intake was pre-filled with (kept when overridden).',
        KAM,
      ),
      shipToOverrideReason: c(
        text('ship_to_override_reason'),
        'Why the ship-to differs: the justification of the applied ship_to override (the override row is the record).',
        KAM,
      ),
      // Priority
      priorityScore: c(
        numeric('priority_score', { precision: 5, scale: 2, mode: 'number' }),
        'Advisory priority score 0–100.',
        SYSTEM,
      ),
      priorityTier: c(
        text('priority_tier'),
        'Critical | High | Standard | Low (scoring_model tiers).',
        SYSTEM,
      ),
      priorityTierOverridden: c(
        boolean('priority_tier_overridden').notNull().default(false),
        'True when an approved override set the tier.',
        SYSTEM,
      ),
      scoringModelVersion: c(
        integer('scoring_model_version'),
        'scoring_model.model_version used for the score.',
        SYSTEM,
      ),
      priorityBreakdown: c(
        jsonb('priority_breakdown'),
        'The score explanation as computed: {breakdown: [{key, label, weight, raw, points, contribution, explanation, unknown, sensitive}], unknowns, computedTier}. Raw commercial inputs are stripped on read for roles without commercial access.',
        SYSTEM,
      ),
      priorityScoredAt: c(
        timestamptz('priority_scored_at'),
        'When the score was last computed (submit, an input change, or a gate decision such as the G2 capital estimate).',
        SYSTEM,
      ),
      queuePosition: c(
        integer('queue_position'),
        'Manual position in the engineering queue (DEC-26).',
        ENG,
      ),
      queuePositionOverridden: c(
        boolean('queue_position_overridden').notNull().default(false),
        'True when an applied override (EngLead pin) set the queue position.',
        ENG,
      ),
      // Engineering
      assignedEngineerId: c(
        userRef('assigned_engineer_id'),
        'Engineer assigned in Engineering Review.',
        ENG,
      ),
      assignedAt: c(
        timestamptz('assigned_at'),
        'When the current engineer was assigned (B-10 "time since assignment"); reset on reassign.',
        ENG,
      ),
      // FB-16 (W13-15, D-008 open, provisional): the second assignee in Engineering, the production
      // scheduler who works the capacity rows and the capacity sign-off alongside the engineer.
      assignedSchedulerId: c(
        userRef('assigned_scheduler_id'),
        'FB-16: the production scheduler the engineering lead assigned to the capacity part of the quote (optional).',
        ENG,
      ),
      assignedSchedulerAt: c(
        timestamptz('assigned_scheduler_at'),
        'FB-16: when the current production scheduler was assigned; reset on reassign.',
        ENG,
      ),
      // B-26: Quoting assignment (the pricing lead triages the pricing queue)
      assignedPricerId: c(
        userRef('assigned_pricer_id'),
        'B-26: the pricer the pricing lead assigned the Quoting work to.',
        PRICING,
      ),
      pricerAssignedAt: c(
        timestamptz('pricer_assigned_at'),
        'B-26: when the current pricer was assigned; reset on reassign.',
        PRICING,
      ),
      // Lead review (2026-10-30): the assigned engineer submits their part to the lead; the lead may send
      // it back. The latest round only (the timeline and audit keep every one); cleared on a new stay
      // in the stage and on reassignment.
      engSubmittedAt: c(
        timestamptz('eng_submitted_at'),
        'Lead review: when the engineer submitted their part to the lead (null: not waiting on the lead).',
        ENG,
      ),
      engSubmittedBy: c(userRef('eng_submitted_by'), 'Lead review: who submitted it.', ENG),
      engReturnedAt: c(
        timestamptz('eng_returned_at'),
        'Lead review: when the lead last sent it back to the engineer.',
        ENG,
      ),
      engReturnedBy: c(userRef('eng_returned_by'), 'Lead review: the lead who sent it back.', ENG),
      engReturnNote: c(
        text('eng_return_note'),
        'Lead review: what the lead asked the engineer to change.',
        ENG,
      ),
      engReturnedTo: c(
        userRef('eng_returned_to'),
        'FB-16: who the latest send-back went to: the engineer, or the production scheduler (W13-19). A capacity block returns the work to the engineer the same way. Null before FB-16.',
        ENG,
      ),
      // FB-22 (N17-14, provisional): the production scheduler's part (the capacity rows) is submitted to
      // the engineering lead on its own. The latest round only; cleared with the engineer's round (a new
      // stay, a capacity block) and by a send-back to the scheduler.
      capacitySubmittedAt: c(
        timestamptz('capacity_submitted_at'),
        'FB-22: when the production scheduler submitted the capacity part to the engineering lead (null: not submitted). The lead is told once both parts are in (app_setting eng_lead_notify_when).',
        ENG,
      ),
      capacitySubmittedBy: c(
        userRef('capacity_submitted_by'),
        'FB-22: who submitted the capacity part (null on rounds carried over by migration 0052).',
        ENG,
      ),
      // Lead review (2026-10-30): the assigned pricer submits their part to the lead; the lead may send
      // it back. The latest round only (the timeline and audit keep every one); cleared on a new stay
      // in the stage and on reassignment.
      pricingSubmittedAt: c(
        timestamptz('pricing_submitted_at'),
        'Lead review: when the pricer submitted their part to the lead (null: not waiting on the lead).',
        PRICING,
      ),
      pricingSubmittedBy: c(
        userRef('pricing_submitted_by'),
        'Lead review: who submitted it.',
        PRICING,
      ),
      pricingReturnedAt: c(
        timestamptz('pricing_returned_at'),
        'Lead review: when the lead last sent it back to the pricer.',
        PRICING,
      ),
      pricingReturnedBy: c(
        userRef('pricing_returned_by'),
        'Lead review: the lead who sent it back.',
        PRICING,
      ),
      pricingReturnNote: c(
        text('pricing_return_note'),
        'Lead review: what the lead asked the pricer to change.',
        PRICING,
      ),
      // FB-01 (F-030): where a rework came from and where the KAM's resubmission resumes.
      reworkOriginStageKey: c(
        text('rework_origin_stage_key'),
        'FB-01 (F-030): the stage a gate decision sent the quote back to the KAM from (e.g. QUOTING for G3 "Rework (back to KAM)"). Set on rework, cleared on resubmit.',
        SYSTEM,
      ),
      reworkResumeAt: c(
        text('rework_resume_at'),
        "FB-01 (F-030): origin | intake, from the outcome's resume_at. origin: the KAM's resubmission goes straight back to the origin stage unless they say the scope changed. Cleared on resubmit.",
        SYSTEM,
      ),
      // B-26: capital awareness (deck slide 9, "Aware")
      capitalLikely: c(
        boolean('capital_likely').notNull().default(false),
        'B-26: significant capital is likely (set at Stage 1 by Sales or upfront Engineering, or by the capital_likely_notice threshold). When set, G3 needs capital readiness confirmed.',
        KAM,
      ),
      capitalLikelySetBy: c(
        userRef('capital_likely_set_by'),
        'B-26: who last set or cleared capital_likely (null when set by the threshold).',
        KAM,
      ),
      capitalLikelySetAt: c(
        timestamptz('capital_likely_set_at'),
        'B-26: when capital_likely last changed.',
        KAM,
      ),
      capitalNoticeSentAt: c(
        timestamptz('capital_notice_sent_at'),
        'B-26: when Capital Management was given early notice (awareness, not approval). Once per quote.',
        SYSTEM,
      ),
      marketDevNoticeSentAt: c(
        timestamptz('market_dev_notice_sent_at'),
        'B-26: when Market Development was told the quote is above the value threshold. Once per quote.',
        SYSTEM,
      ),
      // B-26: commercial terms (deck slides 12-13)
      toolingFundingModel: c(
        text('tooling_funding_model'),
        'B-26: value_list tooling_funding_model code (company-funded, customer-funded, $0 CER, amortized).',
        KAM,
      ),
      termsToolingCommitment: c(
        boolean('terms_tooling_commitment'),
        'B-26: the offer carries a tooling commitment (a Legal review trigger). FB-24 (N18-02): the KAM may answer it at intake ("Will the customer commit to the tooling?"; null = not known yet); the Commercial terms panel edits the same column.',
        KAM,
      ),
      termsMoq: c(text('terms_moq'), 'B-26: minimum order quantity terms.', KAM),
      termsPaymentTerms: c(text('terms_payment_terms'), 'B-26: payment terms.', KAM),
      termsNonstandard: c(
        boolean('terms_nonstandard').notNull().default(false),
        'B-26: the terms are nonstandard (a Legal review trigger).',
        KAM,
      ),
      termsNotes: c(text('terms_notes'), 'B-26: notes on the terms check.', KAM),
      termsCheckedAt: c(
        timestamptz('terms_checked_at'),
        'B-26: when the terms check was recorded (G4 Advance needs it). Cleared when the terms change.',
        KAM,
      ),
      termsCheckedBy: c(userRef('terms_checked_by'), 'B-26: who recorded the terms check.', KAM),
      legalReviewedOn: c(
        date('legal_reviewed_on', { mode: 'string' }),
        'B-26: the date Legal reviewed the offer (needed at G4 when a legal_review_triggers trigger applies).',
        KAM,
      ),
      legalReviewerName: c(
        text('legal_reviewer_name'),
        'B-26: who in Legal reviewed it (Legal is not a CCQ role).',
        KAM,
      ),
      legalReviewNote: c(text('legal_review_note'), 'B-26: Legal review notes.', KAM),
      legalRecordedBy: c(
        userRef('legal_recorded_by'),
        'B-26: the CCQ user who recorded the Legal review.',
        KAM,
      ),
      // FB-08 (F-021, D-029, D-003 provisional): payment terms as a list, the tooling payment milestones.
      termsPaymentTermsCode: c(
        text('terms_payment_terms_code'),
        'FB-08 (F-021): value_list requested_payment_terms code of the agreed payment terms. Not in app_setting standard_payment_terms = non-standard (sets terms_nonstandard and opens a terms_exception_request). terms_payment_terms holds the detail for "Other" (and legacy free text from before FB-08).',
        KAM,
      ),
      termsToolingPayment: c(
        text('terms_tooling_payment'),
        'FB-08 (D-029): value_list tooling_payment_terms code: upfront, 50/50 (at the order and at qualification) or amortized into the per-piece price. No quarterly.',
        KAM,
      ),
      termsMilestoneNote: c(
        text('terms_milestone_note'),
        'FB-08 (D-029): short milestone note (≤ 300).',
        KAM,
      ),
      termsExceptionStatus: c(
        text('terms_exception_status'),
        'FB-08 (T-007): the current payment-terms exception request: pending | approved | rejected; null when the terms are standard. Pending or rejected blocks G4 Advance when g4_required_checks names terms_exception.',
        SYSTEM,
      ),
      // FB-08 (F-068, V-054): the capital terms the approver confirms at Final Review.
      termsMoldOwnership: c(
        text('terms_mold_ownership'),
        'FB-08 (F-068): value_list mold_ownership code (Pretium, customer, shared).',
        KAM,
      ),
      termsAmortized: c(
        boolean('terms_amortized'),
        'FB-08 (F-068): the capital is amortized (yes / no; null = not answered).',
        KAM,
      ),
      termsAmortizationMonths: c(
        integer('terms_amortization_months'),
        'FB-08 (F-068): amortization period in months (1–120) when terms_amortized.',
        KAM,
      ),
      termsMinSupply: c(
        text('terms_min_supply'),
        'FB-08 (F-068): minimum supply / shortfall terms (≤ 300).',
        KAM,
      ),
      termsAgreementInPlace: c(
        boolean('terms_agreement_in_place'),
        'FB-08 (F-068): a supply agreement is in place (yes / no; null = not answered).',
        KAM,
      ),
      termsAgreementMonths: c(
        integer('terms_agreement_months'),
        'FB-08 (F-068): agreement duration in months (1–240) when terms_agreement_in_place.',
        KAM,
      ),
      termsFinalizedAt: c(
        timestamptz('terms_finalized_at'),
        'FB-08 (F-068, T-031): when the approver confirmed the capital terms (terms.finalize). Cleared when a capital term changes; G4 Advance needs it when g4_required_checks names terms_finalized. Locked with the terms after G4 Approve.',
        SYSTEM,
      ),
      termsFinalizedBy: c(
        userRef('terms_finalized_by'),
        'FB-08 (F-068): the approver who confirmed the capital terms.',
        SYSTEM,
      ),
      // Links and dates
      erfNumber: c(
        text('erf_number'),
        'B-26: legacy ERF number, a transition-only field for requests that started in the ERF application. ERFs are being retired; nothing new is created there.',
        PRICING,
      ),
      cerId: c(text('cer_id'), 'Capital expenditure request id (Apex).', PRICING),
      bprId: c(
        text('bpr_id'),
        'Deprecated (B-26): BPR is outside CCQ. Kept for history; no longer written.',
        PRICING,
      ),
      proposalIssuedAt: c(
        timestamptz('proposal_issued_at'),
        'When the proposal went to the customer.',
        KAM,
      ),
      // FB-56 (N1210-18): "Have you sent the offer?" (provisional; the prompt is switched off by default).
      offerSentAt: c(
        timestamptz('offer_sent_at'),
        'FB-56 (N1210-18): the day the KAM (or a role that may edit the commercial terms) recorded the offer letter as sent to the customer (noon US Central of the date given; today or earlier, never in the future). Null = not recorded. A re-quote does not copy it. Audited.',
        KAM,
      ),
      offerSentNote: c(
        text('offer_sent_note'),
        'FB-56 (N1210-18): an optional line on how the offer was sent (at most 300 characters).',
        KAM,
      ),
      offerSentBy: c(
        userRef('offer_sent_by'),
        'FB-56: who recorded offer_sent_at (they may undo it the same day).',
        SYSTEM,
      ),
      offerSentRecordedAt: c(
        timestamptz('offer_sent_recorded_at'),
        'FB-56: when offer_sent_at was recorded (the undo is allowed the same US Central day).',
        SYSTEM,
      ),
      offerPromptSnoozedUntil: c(
        timestamptz('offer_prompt_snoozed_until'),
        'FB-56: "Not yet" was answered; the offer-sent prompt and its reminder wait until this time (offer_sent_prompt_after_days business days later).',
        SYSTEM,
      ),
      validityUntil: c(
        date('validity_until', { mode: 'string' }),
        'Proposal validity date (default from validity_days_default).',
        KAM,
      ),
      reviewDate: c(
        date('review_date', { mode: 'string' }),
        'Date to revisit a quote on customer hold.',
        KAM,
      ),
      holdOwnerId: c(
        userRef('hold_owner_id'),
        'B-26: who owns the current hold (deck slide 16: reason, owner and review date).',
        SYSTEM,
      ),
      validityExpiredFlaggedAt: c(
        timestamptz('validity_expired_flagged_at'),
        'B-13: when the daily expiry job flagged that validity_until had passed (the KAM is told to revalidate or record the outcome; nothing auto-closes, D-12). Cleared when a new validity date is set.',
        SYSTEM,
      ),
      // Close-out
      outcome: c(
        text('outcome'),
        'Closure type (transition_rule.close_as): awarded | lost | expired (customer outcomes, G5) | declined | redirected (internal no-go).',
        KAM,
      ),
      outcomeReasonCode: c(
        text('outcome_reason_code'),
        'reason_code.code for the closure (for awarded: the acceptance evidence). Mandatory to close (CR-39).',
        KAM,
      ),
      closureOwnerId: c(
        userRef('closure_owner_id'),
        'Who owns the closure (CR-39): the KAM for a customer outcome unless a SalesLeader names someone else; the decider for an internal no-go. Mandatory to close.',
        KAM,
      ),
      closedAt: c(timestamptz('closed_at'), 'When the quote closed.', SYSTEM),
      outcomeCompetitor: c(
        text('outcome_competitor'),
        'FB-34 (N1201-01): "Competitor lost to", the free text named on the G5 Lost decision (trimmed, at most 200 characters), written in the closing transaction; null for any other closure. The closing decision keeps its own copy in gate_decision.payload.competitor. Migration 0060 backfilled quotes closed Lost before FB-34.',
        KAM,
      ),
      // Salesforce status (set by the SF sync; nothing is deleted)
      sfStatusFlag: c(
        text('sf_status_flag'),
        'closed_won | closed_lost | deleted when the linked SF opportunity was closed or deleted in SF; null while open.',
        SYSTEM,
      ),
      sfStatusFlaggedAt: c(
        timestamptz('sf_status_flagged_at'),
        'When the SF sync set sf_status_flag.',
        SYSTEM,
      ),
      // FB-26 (N17-30): the linked re-quote.
      requotedFromQuoteId: c(
        uuid('requoted_from_quote_id').references((): AnyPgColumn => quote.id, {
          onDelete: 'restrict',
        }),
        'FB-26 (N17-30): set on a linked re-quote: the expired quote it re-quotes (a new quote with its own record, pre-filled from the old intake, reviewed again). Set when the new quote is created (intake submit). Unique: one linked re-quote per quote. The old quote keeps what was quoted.',
        SYSTEM,
      ),
      // FB-62 (N1210-25): the "nothing has changed" re-quote.
      requoteMode: c(
        text('requote_mode'),
        'FB-62 (N1210-25, provisional): how a linked re-quote was started: unchanged (nothing changed for the customer: the engineering inputs and capacity rows were copied and it went straight to Engineering review) or full; null (and full) = FB-26 as before.',
        SYSTEM,
      ),
    },
    (t) => [
      // FB-26 (N17-30): one linked re-quote per quote.
      uniqueIndex('quote_requoted_from_quote_id_uidx').on(t.requotedFromQuoteId),
      check(
        'quote_requote_mode_check',
        sql`${t.requoteMode} is null or ${t.requoteMode} in ('full', 'unchanged')`,
      ),
      check('quote_status_check', inList(t.status, QUOTE_STATUSES)),
      // FB-56 (N1210-18): the note is one short line.
      check(
        'quote_offer_sent_note_length_check',
        sql`${t.offerSentNote} is null or char_length(${t.offerSentNote}) <= 300`,
      ),
      check('quote_quote_number_format_check', sql`${t.quoteNumber} ~ '^CCQ-[0-9]{4}-[0-9]{5}$'`),
      check('quote_version_check', sql`${t.version} >= 1`),
      check('quote_priority_score_check', sql`${t.priorityScore} between 0 and 100`),
      check(
        'quote_dimensions_positive_check',
        sql`(${t.heightMm} is null or ${t.heightMm} > 0) and (${t.widthOrDiameterMm} is null or ${t.widthOrDiameterMm} > 0) and (${t.depthMm} is null or ${t.depthMm} > 0) and (${t.gramWeightG} is null or ${t.gramWeightG} > 0)`,
      ),
      check('quote_rfp_link_https_check', sql`${t.rfpLink} is null or ${t.rfpLink} ~* '^https://'`),
      check(
        'quote_customer_contact_name_check',
        sql`${t.customerContactName} is null or char_length(${t.customerContactName}) between 1 and 120`,
      ),
      check(
        'quote_terms_exception_status_check',
        sql`${t.termsExceptionStatus} is null or ${inList(t.termsExceptionStatus, QUOTE_TERMS_EXCEPTION_STATUSES)}`,
      ),
      check(
        'quote_terms_months_check',
        sql`(${t.termsAmortizationMonths} is null or (${t.termsAmortized} and ${t.termsAmortizationMonths} between 1 and 120)) and (${t.termsAgreementMonths} is null or (${t.termsAgreementInPlace} and ${t.termsAgreementMonths} between 1 and 240))`,
      ),
      check(
        'quote_terms_finalized_consistency_check',
        sql`(${t.termsFinalizedAt} is null) = (${t.termsFinalizedBy} is null)`,
      ),
      check(
        'quote_decoration_print_colors_check',
        sql`${t.decorationPrintColors} is null or ${t.decorationPrintColors} between 1 and 12`,
      ),
      // FB-24 (D4): weeks of stock held, a whole number; only with a yes. The domain checks it first.
      check(
        'quote_stock_hold_weeks_check',
        sql`${t.stockHoldWeeks} is null or (${t.stockHoldWeeks} between 1 and 520 and ${t.stockHoldRequested} is true)`,
      ),
      // FB-02 (F-009): the product is needed on or after the quote. The domain checks it first.
      check(
        'quote_need_by_order_check',
        sql`${t.productNeededBy} is null or ${t.quoteNeededBy} is null or ${t.productNeededBy} >= ${t.quoteNeededBy}`,
      ),
      check(
        'quote_closed_consistency_check',
        sql`(${t.status} = 'closed') = (${t.closedAt} is not null)`,
      ),
      // B-13 (CR-39): the closure rule, repeated in the database. The domain enforces it first.
      check(
        'quote_closure_complete_check',
        sql`${t.status} <> 'closed' or (${t.outcome} is not null and ${t.outcomeReasonCode} is not null and ${t.closureOwnerId} is not null)`,
      ),
      // FB-34 (N1201-01): as the decision contract's competitor (max 200).
      check(
        'quote_outcome_competitor_length_check',
        sql`${t.outcomeCompetitor} is null or char_length(${t.outcomeCompetitor}) <= 200`,
      ),
      check(
        'quote_sf_status_flag_check',
        sql`${t.sfStatusFlag} is null or ${inList(t.sfStatusFlag, SF_STATUS_FLAGS)}`,
      ),
      check(
        'quote_rework_resume_at_check',
        sql`${t.reworkResumeAt} is null or ${inList(t.reworkResumeAt, RESUME_AT)}`,
      ),
      index('quote_stage_priority_idx').on(t.stageKey, t.priorityScore.desc()),
      index('quote_kam_user_id_idx').on(t.kamUserId),
      index('quote_sf_opportunity_id_idx').on(t.sfOpportunityId),
      // B-07's unique "one active quote per opportunity" index was dropped by FB-19 (W13-33): the rule is
      // the setting opportunity_active_quotes, checked at submit under a transaction advisory lock.
      index('quote_assigned_engineer_id_idx').on(t.assignedEngineerId),
      index('quote_assigned_scheduler_id_idx').on(t.assignedSchedulerId),
      index('quote_region_idx').on(t.region),
      // B-14 pipeline views: search by quote number / description, and the default "last updated" sort.
      index('quote_quote_number_trgm_idx').using('gin', t.quoteNumber.op('gin_trgm_ops')),
      index('quote_description_trgm_idx').using('gin', t.description.op('gin_trgm_ops')),
      index('quote_updated_at_idx').on(t.updatedAt.desc()),
    ],
  ),
  { area: 'workflow', owner: SYSTEM, description: 'The CCQ quote: the workflow record CCQ owns.' },
);

/**
 * FB-19 (W13-32, F-084, D-005 provisional): the items of a quote. One quote number, one KAM, one
 * opportunity and one workflow; each item carries its own product facts (decision 3) and, in
 * Engineering, its own `eng_review` and `capacity_evidence` rows. Item 1 is the primary item: the
 * product columns on `quote` mirror it (and `quote.est_annual_volume` is the sum of every item's), so
 * readers of the quote keep working. Items change only when the KAM submits or resubmits the intake.
 */
export const quoteItem = documented(
  pgTable(
    'quote_item',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote the item belongs to.', SYSTEM),
      itemNo: c(
        smallint('item_no').notNull(),
        'FB-19: 1…n within the quote, no gaps (renumbered after a removal or a reorder). Item 1 is the primary item the quote columns mirror.',
        KAM,
      ),
      label: c(
        text('label'),
        'FB-19: the KAM\'s short name for the item, e.g. "16 oz bottle" (≤ 120 since FB-24, N17-05; was 60).',
        KAM,
      ),
      productFamily: c(text('product_family'), 'value_list product_family code.', KAM),
      productFamilyOther: c(
        text('product_family_other'),
        'FB-15 (W13-03): what the product family is when product_family is Other; null otherwise.',
        KAM,
      ),
      components: c(
        text('components').array().notNull().default([]),
        'value_list component codes.',
        KAM,
      ),
      componentOther: c(
        text('component_other'),
        'FB-15 (W13-03): what the "Other" component is; null otherwise.',
        KAM,
      ),
      linerSpec: c(text('liner_spec'), 'FB-02 (F-013): liner spec when a Liner is picked.', KAM),
      labelsPurchasedBy: c(
        text('labels_purchased_by'),
        'FB-02 (F-013): value_list labels_purchased_by code when a Label is picked.',
        KAM,
      ),
      decorationType: c(
        text('decoration_type'),
        'Deprecated by FB-24 (N17-02): use decoration_types. Kept, no longer written. Was: value_list decoration_type code when Decoration is picked.',
        KAM,
      ),
      decorationTypes: c(
        text('decoration_types').array().notNull().default([]),
        'FB-24 (N17-02): value_list decoration_type codes when Decoration is picked (several at once; "Other" has one description). Back-filled from decoration_type.',
        KAM,
      ),
      decorationTypeOther: c(
        text('decoration_type_other'),
        'FB-15 (W13-03): what the decoration is when decoration_type is Other; null otherwise.',
        KAM,
      ),
      decorationPrintColors: c(
        integer('decoration_print_colors'),
        'FB-02 (F-013): number of print colors (1–12) when Decoration is picked.',
        KAM,
      ),
      resin: c(text('resin'), 'value_list resin code.', KAM),
      resinCustomerSpecified: c(
        boolean('resin_customer_specified').notNull().default(false),
        'FB-02 (F-011): the customer specifies the resin; resin_grade names it.',
        KAM,
      ),
      resinGrade: c(text('resin_grade'), 'FB-02 (F-011): supplier / grade of the resin.', KAM),
      resinBlend: c(
        jsonb('resin_blend').$type<{ resin: string; pct: number }[]>().notNull().default([]),
        "FB-51 (N1209-06, provisional): while resin is a blend choice (value_list resin meta blend, seeded BLEND), the blend as [{resin, pct}] in the KAM's order: a value_list resin code (not a blend, not Other) and a whole percent 1 to 99, two rows or more, totalling 100. Empty for any other resin. Audited with the item. Fabric reads resin_blend_json.",
        KAM,
      ),
      pcrLevel: c(text('pcr_level'), 'FB-02 (F-055): value_list pcr_level code.', KAM),
      pcrLevelOther: c(
        text('pcr_level_other'),
        'FB-09: the customer-specified PCR level when pcr_level is Other.',
        KAM,
      ),
      colorType: c(text('color_type'), 'FB-02 (F-023): value_list color_type code.', KAM),
      colorDescription: c(
        text('color_description'),
        'FB-02 (F-023): the custom color; null for Natural.',
        KAM,
      ),
      colorAdded: c(
        boolean('color_added').notNull().default(false),
        'FB-48 (N1209-01): "Colour is added to the resin" (a colorant is mixed in, so Pricing costs it). The colour choice applies only while true; unticking clears color_type and color_description, never like_item_ref. Not inferred for items from before FB-48 (false, their colour kept).',
        KAM,
      ),
      likeItemRef: c(
        text('like_item_ref'),
        'FB-48 (N1209-03): the like item, an item Pretium already makes that is closest in size and colour (Salesforce item number or a name, ≤ 60). Optional; required at submit for an in-house colour (color_type meta likeItem). Engineering may record a closer one; this stays as the KAM entered it. Copied by a re-quote; not by "Copy from Item N".',
        KAM,
      ),
      additive: c(text('additive'), 'FB-09: value_list additive code.', KAM),
      additives: c(text('additives'), 'FB-02 (F-023): additives note.', KAM),
      neckDiameter: c(text('neck_diameter'), 'FB-02: value_list neck_diameter code.', KAM),
      neckDiameterCustom: c(
        text('neck_diameter_custom'),
        'FB-02: description when neck_diameter is Custom.',
        KAM,
      ),
      neckFinishType: c(text('neck_finish_type'), 'FB-02: value_list neck_finish_type code.', KAM),
      neckFinishTypeCustom: c(
        text('neck_finish_type_custom'),
        'FB-02: description when neck_finish_type is Custom.',
        KAM,
      ),
      neckSpecialFeature: c(
        text('neck_special_feature'),
        'FB-02: optional value_list neck_special_feature code.',
        KAM,
      ),
      neckSpecialFeatureCustom: c(
        text('neck_special_feature_custom'),
        'FB-02: description when neck_special_feature is Custom.',
        KAM,
      ),
      containerSize: c(
        text('container_size'),
        'FB-19: container size as Sales describes it (e.g. "16 oz"). On quote it is structured_description.size.',
        KAM,
      ),
      heightMm: c(
        numeric('height_mm', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): product height (mm).',
        KAM,
      ),
      widthOrDiameterMm: c(
        numeric('width_or_diameter_mm', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): product width or diameter (mm).',
        KAM,
      ),
      depthMm: c(
        numeric('depth_mm', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): product depth (mm).',
        KAM,
      ),
      gramWeightG: c(
        numeric('gram_weight_g', { precision: 10, scale: 2, mode: 'number' }),
        'FB-02 (F-016): gram weight (g).',
        KAM,
      ),
      modifyExistingMold: c(
        boolean('modify_existing_mold').notNull().default(false),
        'FB-02 (F-015): the item modifies an existing mold.',
        KAM,
      ),
      existingMoldRef: c(
        text('existing_mold_ref'),
        'FB-02 (F-015): the existing mold / part number when modify_existing_mold.',
        KAM,
      ),
      moldChangeDescription: c(
        text('mold_change_description'),
        'FB-02 (F-015): what changes on the existing mold.',
        KAM,
      ),
      packagingType: c(text('packaging_type'), 'value_list packaging_type code.', KAM),
      packagingNotes: c(text('packaging_notes'), 'Packaging requirements.', KAM),
      drawingStatus: c(text('drawing_status'), 'value_list drawing_status code.', KAM),
      estAnnualVolume: c(
        bigint('est_annual_volume', { mode: 'number' }),
        "Estimated annual volume of this item (units). quote.est_annual_volume is the sum of the quote's items.",
        KAM,
      ),
      estAnnualVolumeConfirmed: c(
        boolean('est_annual_volume_confirmed').notNull().default(false),
        'The KAM confirmed a round, placeholder-looking volume is real.',
        KAM,
      ),
      productNeededBy: c(
        date('product_needed_by', { mode: 'string' }),
        "FB-19 (Zachary Cairns): this item's launch need; on or after quote.quote_needed_by.",
        KAM,
      ),
      standardDescription: c(
        text('standard_description'),
        'Standard description of the item (suggested from intake_description_template, editable). On quote it is structured_description.standard.',
        KAM,
      ),
      sfProductSpecId: c(
        text('sf_product_spec_id'),
        'FB-19: the Salesforce Opportunity_Product_Specifications__c row the item was added from; null when typed.',
        SF,
      ),
      noChannelConflictConfirmed: c(
        boolean('no_channel_conflict_confirmed'),
        'FB-34 (N1201-04, provisional): the KAM confirmed there is no conflict with existing sales channels or distribution agreements for this item. Asked only while intake_channel_conflict_check_enabled is on (seeded off): null = not asked or not answered, true = ticked, false = shown and left unticked at submit. Optional; never defaulted to checked; not copied by a re-quote or a duplicated item; not written to Salesforce.',
        KAM,
      ),
    },
    (t) => [
      uniqueIndex('quote_item_quote_item_no_uidx').on(t.quoteId, t.itemNo),
      check('quote_item_item_no_check', sql`${t.itemNo} >= 1`),
      check(
        'quote_item_label_length_check',
        sql`${t.label} is null or char_length(${t.label}) <= 120`,
      ),
      check(
        'quote_item_dimensions_positive_check',
        sql`(${t.heightMm} is null or ${t.heightMm} > 0) and (${t.widthOrDiameterMm} is null or ${t.widthOrDiameterMm} > 0) and (${t.depthMm} is null or ${t.depthMm} > 0) and (${t.gramWeightG} is null or ${t.gramWeightG} > 0)`,
      ),
      check(
        'quote_item_decoration_print_colors_check',
        sql`${t.decorationPrintColors} is null or ${t.decorationPrintColors} between 1 and 12`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      'FB-19: the items of a quote (one quote number, several items quoted together). Item 1 is mirrored onto quote.',
  },
);

export const quoteDraft = documented(
  pgTable(
    'quote_draft',
    {
      ...baseColumns(),
      ownerUserId: c(
        uuid('owner_user_id')
          .notNull()
          .references(() => appUser.id, { onDelete: 'restrict' }),
        'The KAM writing the intake. Only they (and Admin) can see the draft.',
        KAM,
      ),
      sfOpportunityId: c(
        text('sf_opportunity_id'),
        'SF opportunity picked in step 1 (no FK: it may come from a live SF search).',
        KAM,
      ),
      step: c(integer('step').notNull().default(1), 'Wizard step to resume at (1–4).', KAM),
      data: c(
        jsonb('data').notNull().default({}),
        'Intake fields as entered (contracts IntakeDraftData). Autosaved every 5 s.',
        KAM,
      ),
      submittedQuoteId: c(
        uuid('submitted_quote_id').references(() => quote.id, { onDelete: 'restrict' }),
        'Quote created from this draft; set on submit, after which the draft is read-only.',
        SYSTEM,
      ),
      submittedAt: c(timestamptz('submitted_at'), 'When the draft was submitted.', SYSTEM),
      reworkOfQuoteId: c(
        uuid('rework_of_quote_id').references(() => quote.id, { onDelete: 'restrict' }),
        'Set when the draft reworks a quote returned to the KAM (G1/G2 Rework, B-08): submit updates that quote instead of creating one.',
        SYSTEM,
      ),
      requoteOfQuoteId: c(
        uuid('requote_of_quote_id').references(() => quote.id, { onDelete: 'restrict' }),
        'FB-26 (N17-30): set when the draft is a linked re-quote of an expired quote: submit creates a NEW quote with requoted_from_quote_id = this id. One open re-quote draft per quote.',
        SYSTEM,
      ),
      requoteMode: c(
        text('requote_mode'),
        "FB-62 (N1210-25, provisional): the re-quote's mode as chosen at the start (full or unchanged), copied to quote.requote_mode on submit; null on other drafts.",
        SYSTEM,
      ),
    },
    (t) => [
      index('quote_draft_owner_idx').on(t.ownerUserId, t.updatedAt),
      uniqueIndex('quote_draft_one_open_rework_uidx')
        .on(t.reworkOfQuoteId)
        .where(sql`${t.reworkOfQuoteId} is not null and ${t.submittedQuoteId} is null`),
      // FB-26 (N17-30): one open linked re-quote draft per quote.
      uniqueIndex('quote_draft_one_open_requote_uidx')
        .on(t.requoteOfQuoteId)
        .where(sql`${t.requoteOfQuoteId} is not null and ${t.submittedQuoteId} is null`),
      check(
        'quote_draft_rework_or_requote_check',
        sql`${t.reworkOfQuoteId} is null or ${t.requoteOfQuoteId} is null`,
      ),
      check('quote_draft_step_check', sql`${t.step} between 1 and 4`),
      check(
        'quote_draft_requote_mode_check',
        sql`${t.requoteMode} is null or (${t.requoteOfQuoteId} is not null and ${t.requoteMode} in ('full', 'unchanged'))`,
      ),
      check(
        'quote_draft_submitted_consistency_check',
        sql`(${t.submittedQuoteId} is null) = (${t.submittedAt} is null)`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      'Intake drafts (B-07). Visible to the creator and Admin only; becomes a quote on submit.',
  },
);

export const quoteNumberCounter = documented(
  pgTable(
    'quote_number_counter',
    {
      ...baseColumns(),
      year: c(integer('year').notNull().unique(), 'Calendar year (US Central) of the counter.'),
      lastValue: c(
        integer('last_value').notNull().default(0),
        'Last sequence number issued for the year.',
      ),
    },
    (t) => [
      check('quote_number_counter_last_value_check', sql`${t.lastValue} between 0 and 99999`),
    ],
  ),
  {
    area: 'workflow',
    owner: SYSTEM,
    description: 'Per-year counter behind next_quote_number(). Not accessed directly by the app.',
  },
);

export const stageHistory = documented(
  pgTable(
    'stage_history',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      stageKey: c(text('stage_key').notNull(), 'Stage entered.'),
      quoteVersion: c(
        integer('quote_version').notNull().default(1),
        'Quote version while in the stage.',
      ),
      enteredAt: c(timestamptz('entered_at').notNull(), 'When the quote entered the stage.'),
      exitedAt: c(timestamptz('exited_at'), 'When it left; null while still in the stage.'),
      enteredBy: c(userRef('entered_by'), 'Who moved the quote into the stage.'),
      onHoldMs: c(
        bigint('on_hold_ms', { mode: 'number' }).notNull().default(0),
        'Time on hold during this stay, excluded from cycle time (CR-57).',
      ),
    },
    (t) => [
      index('stage_history_quote_entered_idx').on(t.quoteId, t.enteredAt),
      // B-14: the open stay ("time in stage", the aged-over filter and sort).
      index('stage_history_open_stay_idx')
        .on(t.quoteId, t.enteredAt)
        .where(sql`${t.exitedAt} is null`),
      check(
        'stage_history_exit_after_enter_check',
        sql`${t.exitedAt} is null or ${t.exitedAt} >= ${t.enteredAt}`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: SYSTEM,
    description: 'One row per stay in a stage. Powers time-in-stage (CR-55).',
  },
);

export const quoteHold = documented(
  pgTable(
    'quote_hold',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      stageKey: c(text('stage_key').notNull(), 'Stage the quote was in when held.'),
      startedAt: c(timestamptz('started_at').notNull(), 'Hold start.'),
      endedAt: c(timestamptz('ended_at'), 'Hold end; null while on hold.'),
      reasonCode: c(text('reason_code'), 'reason_code (context hold).', KAM),
      ownerId: c(userRef('owner_id'), 'B-26: who owns the hold (follows up by the review date).'),
    },
    (t) => [
      index('quote_hold_quote_idx').on(t.quoteId, t.startedAt),
      check(
        'quote_hold_end_after_start_check',
        sql`${t.endedAt} is null or ${t.endedAt} >= ${t.startedAt}`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: SYSTEM,
    description: 'Hold intervals, tracked separately so cycle time can exclude holds (CR-57).',
  },
);

export const gateDecision = documented(
  pgTable(
    'gate_decision',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      gateKey: c(text('gate_key').notNull(), 'Gate decided.'),
      outcomeKey: c(text('outcome_key').notNull(), 'Outcome chosen.'),
      decidedBy: c(userRef('decided_by').notNull(), 'Decider.'),
      decidedAt: c(timestamptz('decided_at').notNull(), 'Decision time.'),
      note: c(text('note'), 'Decider note.'),
      reasonCode: c(text('reason_code'), 'reason_code.code, when given.'),
      targetStageKey: c(text('target_stage_key'), 'Stage the quote moved to; null when it stayed.'),
      quoteVersion: c(
        integer('quote_version').notNull(),
        'Quote version the decision was taken against.',
      ),
      evidence: c(
        jsonb('evidence').notNull().default({}),
        'Snapshot of the fields the rules checked.',
      ),
      conditions: c(
        text('conditions'),
        'Conditions attached to the decision (e.g. proceed with risk).',
      ),
      payload: c(jsonb('payload'), 'Values supplied with the decision (e.g. review_date).'),
    },
    (t) => [index('gate_decision_quote_idx').on(t.quoteId, t.decidedAt)],
  ),
  {
    area: 'workflow',
    owner: 'Gate decider',
    description: 'Immutable record of each gate decision.',
  },
);

export const engReview = documented(
  pgTable(
    'eng_review',
    {
      ...baseColumns(),
      quoteId: c(
        uuid('quote_id')
          .notNull()
          .references(() => quote.id, { onDelete: 'restrict' }),
        'Quote. FB-19: one review row per quote item (quote_item_id), so a quote has one row per item.',
      ),
      quoteItemId: c(
        uuid('quote_item_id')
          .notNull()
          .unique()
          .references(() => quoteItem.id, { onDelete: 'restrict' }),
        "FB-19: the item this engineering solution is for (one row per item). The quote-level columns (accepted_*, capacity_signoff_*, capacity_ready_at) are kept on the primary item's row (item_no 1) only.",
      ),
      acceptedAt: c(
        timestamptz('accepted_at'),
        "When Engineering accepted the request. FB-19: quote level, on item 1's row.",
      ),
      acceptedBy: c(
        userRef('accepted_by'),
        "Who accepted it (EngLead or the assigned engineer). FB-19: quote level, on item 1's row.",
      ),
      returnedReason: c(text('returned_reason'), 'Why Engineering returned the request.'),
      processType: c(text('process_type'), 'value_list process_type code.'),
      machineType: c(text('machine_type'), 'value_list machine_type code.'),
      plantCode: c(
        text('plant_code'),
        'value_list plant code. Decided by Engineering + Ops + Supply Chain, never the KAM (DF-10).',
      ),
      cavitation: c(integer('cavitation'), 'Mould cavitation: a whole number, 1 to 99 (FB-03).'),
      cycleTimeS: c(
        numeric('cycle_time_s', { precision: 8, scale: 2, mode: 'number' }),
        'Cycle time (seconds).',
      ),
      toolingNotes: c(
        text('tooling_notes'),
        'Tooling notes. FB-22 (N17-13): the form asks whether the mold has a hot runner here (no field of its own). Charter / Scope text from the estimate workbook goes here too.',
      ),
      // FB-22 (N17-13, provisional): the machine platform the item is quoted on. Free text, not a list:
      // platforms differ by plant and machines move (Jim Zweifel, Nov 17).
      machinePlatform: c(
        text('machine_platform'),
        'FB-22 (N17-13): the machine platform the item is quoted on (its model or line), free text, up to 80 characters. Optional.',
      ),
      prelimCapitalUsd: c(
        money('prelim_capital_usd'),
        "Budgetary capital estimate (USD): preliminary; refined after award, before any CER (FB-03, F-064). FB-45 (N1208-01): system-written, never typed: the server writes it from the item's cost lines (eng_cost_line) and app_setting.budgetary_capital_basis each time the cost estimate is saved ($0 when every line is blank). Null until the cost estimate is first saved; an item saved before FB-45 with no cost lines keeps its typed figure." +
          COMMERCIAL,
      ),
      downstreamEquipmentNotes: c(
        text('downstream_equipment_notes'),
        'Deprecated (FB-06, F-058): replaced by the equipment BOM upload (attachment kind equipment_bom). Kept for history and Fabric; no longer written. Shown read-only as "Legacy notes". Downstream equipment: air, water, electric, inspection / leak detection (DF-37).',
      ),
      technicalConceptNotes: c(
        text('technical_concept_notes'),
        'Deprecated (FB-22, N17-12): no longer asked or written; old values are shown read-only under "Legacy notes" and the G2 evidence snapshot still copies it. Technical concept: how Engineering proposes to make it.',
      ),
      // B-26 (deck slide 11): joint validation inputs and the capacity owner's sign-off
      equipmentBomNotes: c(
        text('equipment_bom_notes'),
        'Deprecated (FB-06, F-058): replaced by the equipment BOM upload (attachment kind equipment_bom). Kept for history and Fabric; no longer written. Shown read-only as "Legacy notes". B-26: Operations Engineering equipment BOM (air, water, electrical, inspection / leak detection).',
      ),
      supplyChainNotes: c(
        text('supply_chain_notes'),
        'Deprecated (FB-22, N17-12): no longer asked or written; old values are shown read-only under "Legacy notes". B-26: Supply Chain network and freight view.',
      ),
      capacitySignoffStatus: c(
        text('capacity_signoff_status'),
        "B-26: approved | blocked. The capacity owner signs off at G2 and can block (G2 Advance needs approved). FB-19: one sign-off per quote covering every item, on item 1's row (capacity_signoff_by / _at / _note too).",
      ),
      capacitySignoffBy: c(userRef('capacity_signoff_by'), 'B-26: who signed off capacity.'),
      capacitySignoffAt: c(
        timestamptz('capacity_signoff_at'),
        'B-26: when capacity was signed off.',
      ),
      capacitySignoffNote: c(
        text('capacity_signoff_note'),
        "B-26: the capacity owner's note (required to block).",
      ),
      capacityReadyAt: c(
        timestamptz('capacity_ready_at'),
        "FB-16 (W13-15): when the production scheduler was told capacity can start in this stay (the plant and the machine type are saved). Cleared on a new stay, so they are told once per stay. FB-19: quote level, on item 1's row.",
      ),
      // FB-06 (F-024, D-007 open, provisional): the two-step (preform) process. The four details are
      // cleared when the box is unticked.
      twoStep: c(
        boolean('two_step').notNull().default(false),
        'FB-06 (F-024): the part is made in two steps (a preform, then blown). Pricing reads it (T-008).',
      ),
      preformPlantCode: c(
        text('preform_plant_code'),
        'FB-06 (F-024): value_list plant code where the preform is made. Only when two_step.',
      ),
      blowPlantCode: c(
        text('blow_plant_code'),
        'FB-06 (F-024): value_list plant code where the preform is blown. Only when two_step.',
      ),
      preformNumber: c(
        text('preform_number'),
        'FB-06 (F-024): the preform number, up to 40 characters. Only when two_step.',
      ),
      twoStepFreightNote: c(
        text('two_step_freight_note'),
        'FB-06 (F-024): freight between the preform and blow plants, up to 300 characters. Only when two_step.',
      ),
      // FB-06 (F-025, A-014 not yet confirmed by Engineering, provisional): pack-out quantities.
      unitsPerBag: c(
        integer('units_per_bag'),
        'FB-06 (F-025): units per bag (whole number, optional). Entered by Engineering, shown to Pricing.',
      ),
      unitsPerTray: c(
        integer('units_per_tray'),
        'FB-06 (F-025): units per tray (whole number, optional).',
      ),
      unitsPerCase: c(
        integer('units_per_case'),
        'FB-06 (F-025): units per case (whole number, optional).',
      ),
      unitsPerPallet: c(
        integer('units_per_pallet'),
        'FB-06 (F-025): units per pallet (whole number, optional). FB-23: pieces per pallet; written by the server from the pack-out calculation (pieces per container × per layer × layers) when per layer and layers are both given, otherwise as typed.',
      ),
      // FB-23 (N18-03 to N18-10, D4, D5; Jim Zweifel's ECE Summary, one column per item; provisional).
      moldLeadTime: c(
        text('mold_lead_time'),
        'FB-23 (N18-03): estimated mold lead time, free text up to 40 ("16-18 weeks"). Printed on the offer letter as Equipment / tool lead time.',
      ),
      packersPerLine: c(
        numeric('packers_per_line', { precision: 6, scale: 2, mode: 'number' }),
        'FB-23 (N18-09): direct labor, packers per line (0 to 99.99; fractional: 0.68 means one packer covers more than one line).',
      ),
      operatorsPerLine: c(
        numeric('operators_per_line', { precision: 6, scale: 2, mode: 'number' }),
        'FB-23 (N18-09): direct labor, operators per line (0 to 99.99).',
      ),
      packMethod: c(
        text('pack_method'),
        'FB-23 (N18-10): value_list pack_method code (Bagged, Carton, Tray, Bulk, Other). Its meta.countField names the count it uses: Bagged units_per_bag, Carton units_per_case, Tray units_per_tray; the others none.',
      ),
      packContainerItemNo: c(
        text('pack_container_item_no'),
        'FB-23 (N18-10, D6): item number of what the parts are packed in or on (bag, carton, tray, slip sheet), free text up to 40.',
      ),
      packContainerDescription: c(
        text('pack_container_description'),
        'FB-23 (N18-10): description of what the parts are packed in or on, up to 120 (a carton has a liner).',
      ),
      containersPerLayer: c(
        integer('containers_per_layer'),
        'FB-23 (N18-10): bags, cartons or trays per layer (1 to 9,999).',
      ),
      layersPerPallet: c(
        integer('layers_per_pallet'),
        'FB-23 (N18-10): layers per pallet (1 to 999).',
      ),
      palletBuildHeight: c(
        text('pallet_build_height'),
        'FB-23 (N18-10): pallet build height as typed, with its unit ("96 in"), up to 20. The worksheet\'s unit is unconfirmed.',
      ),
      palletType: c(
        text('pallet_type'),
        'FB-23 (N18-10): value_list pallet_type code (40×48 pallet, Floor loaded (no pallet), Other). Floor loaded = no pallet cost.',
      ),
      palletsPerTrailer: c(
        integer('pallets_per_trailer'),
        'FB-23 (N18-10): pallets per 53-ft trailer (1 to 999).',
      ),
      specialPackagingNote: c(
        text('special_packaging_note'),
        'FB-23 (D4): special packaging (for example needing floor loading), up to 300.',
      ),
      returnableDunnageDescription: c(
        text('returnable_dunnage_description'),
        'FB-23 (D4): the returnable dunnage, up to 200. Asked when the KAM ticked returnable dunnage at intake.',
      ),
      returnableDunnageCostUsd: c(
        numeric('returnable_dunnage_cost_usd', { precision: 18, scale: 2, mode: 'number' }),
        'FB-23 (D4): estimated dunnage cost (USD). Whether it is per trip or one-time is unconfirmed (Gemma Cebolla).' +
          COMMERCIAL,
      ),
      toolingMarkupPct: c(
        numeric('tooling_markup_pct', { precision: 5, scale: 2, mode: 'number' }),
        'FB-23 (N18-14, D5): markup on customer-funded tooling noted for this item, 0 to 100 %. Blank = tooling_markup_default_pct (0: no markup unless noted). Customer tooling price = customer funded × (1 + markup / 100).' +
          COMMERCIAL,
      ),
      // ── FB-46 (N1208-02, N1208-06; provisional): two optional solution fields ──
      colorLetdownPct: c(
        numeric('color_letdown_pct', { precision: 5, scale: 2, mode: 'number' }),
        'FB-46 (N1208-02): the color letdown ratio, 0 to 100 %, optional. Often an estimate until a color sample is run. Never required by a gate rule.',
      ),
      likeItemNote: c(
        text('like_item_note'),
        'FB-46 (N1208-06, provisional): the existing item Engineering compared this one to (item number or description), optional. Its length limit is app_setting.eng_like_item_max_length (seed 300); the column allows up to 2000. Never required by a gate rule.',
      ),
      // FB-62 (N1210-25): where an "unchanged" re-quote copied the row from.
      copiedFromQuoteId: c(
        uuid('copied_from_quote_id').references((): AnyPgColumn => quote.id, {
          onDelete: 'restrict',
        }),
        'FB-62 (N1210-25, provisional): set when an "unchanged" linked re-quote copied this row from the expired quote (that quote\'s id); null for a row entered on this quote.',
        SYSTEM,
      ),
    },
    (t) => [
      index('eng_review_quote_idx').on(t.quoteId),
      check(
        'eng_review_pack_out_check',
        sql`(${t.unitsPerBag} is null or ${t.unitsPerBag} between 1 and 9999999) and (${t.unitsPerTray} is null or ${t.unitsPerTray} between 1 and 9999999) and (${t.unitsPerCase} is null or ${t.unitsPerCase} between 1 and 9999999) and (${t.unitsPerPallet} is null or ${t.unitsPerPallet} between 1 and 9999999)`,
      ),
      // FB-03 (F-057): whole numbers 1-99. Added NOT VALID in migration 0027 so existing rows over 99
      // are not rejected (new writes are still checked).
      check('eng_review_cavitation_check', sql`${t.cavitation} between 1 and 99`),
      // FB-22 (N17-13): a short free-text field.
      check(
        'eng_review_machine_platform_check',
        sql`${t.machinePlatform} is null or char_length(${t.machinePlatform}) <= 80`,
      ),
      check(
        'eng_review_capacity_signoff_status_check',
        sql`${t.capacitySignoffStatus} is null or ${inList(t.capacitySignoffStatus, CAPACITY_SIGNOFF_STATUSES)}`,
      ),
      // FB-23: the cost estimate and pack-out fields (the domain's cost-estimate limits).
      check(
        'eng_review_cost_estimate_check',
        sql`(${t.moldLeadTime} is null or char_length(${t.moldLeadTime}) <= 40) and (${t.packersPerLine} is null or ${t.packersPerLine} between 0 and 99.99) and (${t.operatorsPerLine} is null or ${t.operatorsPerLine} between 0 and 99.99) and (${t.toolingMarkupPct} is null or ${t.toolingMarkupPct} between 0 and 100) and (${t.returnableDunnageCostUsd} is null or ${t.returnableDunnageCostUsd} between 0 and 999999999.99)`,
      ),
      check(
        'eng_review_pack_out_detail_check',
        sql`(${t.packContainerItemNo} is null or char_length(${t.packContainerItemNo}) <= 40) and (${t.packContainerDescription} is null or char_length(${t.packContainerDescription}) <= 120) and (${t.containersPerLayer} is null or ${t.containersPerLayer} between 1 and 9999) and (${t.layersPerPallet} is null or ${t.layersPerPallet} between 1 and 999) and (${t.palletBuildHeight} is null or char_length(${t.palletBuildHeight}) <= 20) and (${t.palletsPerTrailer} is null or ${t.palletsPerTrailer} between 1 and 999) and (${t.specialPackagingNote} is null or char_length(${t.specialPackagingNote}) <= 300) and (${t.returnableDunnageDescription} is null or char_length(${t.returnableDunnageDescription}) <= 200)`,
      ),
      // FB-46: the color letdown (0 to 100 %) and the like-item note (the setting limits it; 2000 at most).
      check(
        'eng_review_fb46_check',
        sql`(${t.colorLetdownPct} is null or ${t.colorLetdownPct} between 0 and 100) and (${t.likeItemNote} is null or char_length(${t.likeItemNote}) <= 2000)`,
      ),
    ],
  ),
  { area: 'workflow', owner: ENG, description: 'Engineering Review fields (stage 2).' },
);

/**
 * FB-23 (N18-04 to N18-07, D4): one engineering cost line of a quote item (Jim Zweifel's ECE Summary):
 * tooling, start-up and new-line equipment. Which lines exist, their labels and which are customer funded
 * are config (`app_setting.engineering_cost_lines`). Blank = no row.
 */
export const engCostLine = documented(
  pgTable(
    'eng_cost_line',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote (for row-level security).'),
      quoteItemId: c(
        uuid('quote_item_id')
          .notNull()
          .references(() => quoteItem.id, { onDelete: 'restrict' }),
        'The item the line is for (one column per size on the ECE Summary).',
      ),
      lineKey: c(
        text('line_key').notNull(),
        'The line (a key in app_setting.engineering_cost_lines: molds, unit_mold, perso_parts, head_tooling, freight, start_up, tariffs, other, blow_molders, resin_handling, packaging_inspection, support_equipment, misc_equipment in the seed).',
      ),
      amountUsd: c(
        numeric('amount_usd', { precision: 18, scale: 2, mode: 'number' }).notNull(),
        'The amount (USD, 0 to 999,999,999.99). $0 = not used.' + COMMERCIAL,
      ),
      description: c(
        text('description'),
        'What the cost is for, up to 120 (required for a line with needsDescription, "Other").',
      ),
      quantity: c(
        smallint('quantity'),
        'Freight only: the number of lower blow molds the freight was pre-filled for (1 to 99); null = a complete mold or typed.',
      ),
      updatedBy: c(userRef('updated_by'), 'Who last changed the line.'),
      // FB-62 (N1210-25): where an "unchanged" re-quote copied the row from.
      copiedFromQuoteId: c(
        uuid('copied_from_quote_id').references((): AnyPgColumn => quote.id, {
          onDelete: 'restrict',
        }),
        'FB-62 (N1210-25, provisional): set when an "unchanged" linked re-quote copied this row from the expired quote (that quote\'s id); null for a row entered on this quote.',
        SYSTEM,
      ),
    },
    (t) => [
      uniqueIndex('eng_cost_line_item_key_uq').on(t.quoteItemId, t.lineKey),
      index('eng_cost_line_quote_idx').on(t.quoteId),
      check('eng_cost_line_amount_check', sql`${t.amountUsd} between 0 and 999999999.99`),
      check(
        'eng_cost_line_description_check',
        sql`${t.description} is null or char_length(${t.description}) <= 120`,
      ),
      check(
        'eng_cost_line_quantity_check',
        sql`${t.quantity} is null or ${t.quantity} between 1 and 99`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: ENG,
    description:
      'FB-23: engineering cost estimate lines per quote item (tooling, start-up, new-line equipment). Totals (project total, customer funded, net cost to Pretium, customer tooling price) are calculated, not stored.',
  },
);

export const capacityEvidence = documented(
  pgTable(
    'capacity_evidence',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      quoteItemId: c(
        uuid('quote_item_id')
          .notNull()
          .references(() => quoteItem.id, { onDelete: 'restrict' }),
        "FB-19: the item this capacity row is for (W13-34: a variant at another plant is another item). allocated_annual_volume is compared with that item's volume.",
      ),
      site: c(text('site').notNull(), 'Plant / site code.'),
      lineAsset: c(text('line_asset'), 'Line or machine asset.'),
      assumedEffectivenessPct: c(
        numeric('assumed_effectiveness_pct', { precision: 5, scale: 2, mode: 'number' }).notNull(),
        'Assumed effectiveness (OEE) %. Always entered, no default (D-08).' + COMMERCIAL,
      ),
      cycleTimeS: c(
        numeric('cycle_time_s', { precision: 8, scale: 2, mode: 'number' }).notNull(),
        'Cycle time (s).' + COMMERCIAL,
      ),
      utilizationPct: c(
        numeric('utilization_pct', { precision: 5, scale: 2, mode: 'number' }),
        'Deprecated (FB-03): replaced by utilization_before_pct. Kept for history and Fabric; no longer written.' +
          COMMERCIAL,
      ),
      bufferPct: c(
        numeric('buffer_pct', { precision: 5, scale: 2, mode: 'number' }),
        'Deprecated (FB-03, F-059): "buffer" was defined three ways by Engineering. Kept for history and Fabric; no longer written.' +
          COMMERCIAL,
      ),
      utilizationBeforePct: c(
        numeric('utilization_before_pct', { precision: 7, scale: 2, mode: 'number' }).notNull(),
        "Utilization before the new business, %: the line's current load, entered (0-100). Replaces utilization_pct (FB-03, F-059)." +
          COMMERCIAL,
      ),
      allocatedAnnualVolume: c(
        bigint('allocated_annual_volume', { mode: 'number' }),
        "Annual volume (units) of this quote allocated to this line. Defaults to the quote's estimated annual volume; the engineer sets each row's share when the business is split across lines or plants (FB-03, T-030).",
      ),
      scheduledRunDaysPerYear: c(
        integer('scheduled_run_days_per_year'),
        'Scheduled run days per year for this line. Defaults from app_setting capacity_basis (provisional, D-021).',
      ),
      utilizationAfterPct: c(
        numeric('utilization_after_pct', { precision: 7, scale: 2, mode: 'number' }),
        'Utilization after the new business, %. CALCULATED by the server (domain capacity.ts) from cavitation, cycle time, effectiveness, run days and allocated volume; stored for reporting, never typed. Null until every input is present (FB-03).' +
          COMMERCIAL,
      ),
      analysisDate: c(date('analysis_date', { mode: 'string' }).notNull(), 'Date of the analysis.'),
      analystId: c(userRef('analyst_id').notNull(), 'Analyst who did it.'),
      notes: c(text('notes'), 'Assumptions and notes.'),
      // FB-62 (N1210-25): where an "unchanged" re-quote copied the row from.
      copiedFromQuoteId: c(
        uuid('copied_from_quote_id').references((): AnyPgColumn => quote.id, {
          onDelete: 'restrict',
        }),
        'FB-62 (N1210-25, provisional): set when an "unchanged" linked re-quote copied this row from the expired quote (that quote\'s id); null for a row entered on this quote.',
        SYSTEM,
      ),
    },
    (t) => [
      index('capacity_evidence_quote_idx').on(t.quoteId),
      index('capacity_evidence_quote_item_idx').on(t.quoteItemId),
      check(
        'capacity_evidence_pct_check',
        sql`${t.assumedEffectivenessPct} between 0 and 100 and (${t.utilizationPct} is null or ${t.utilizationPct} between 0 and 100) and (${t.bufferPct} is null or ${t.bufferPct} between 0 and 100)`,
      ),
      check(
        'capacity_evidence_utilization_check',
        sql`${t.utilizationBeforePct} between 0 and 100 and (${t.allocatedAnnualVolume} is null or ${t.allocatedAnnualVolume} >= 0) and (${t.scheduledRunDaysPerYear} is null or ${t.scheduledRunDaysPerYear} between 1 and 366) and (${t.utilizationAfterPct} is null or ${t.utilizationAfterPct} >= 0)`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: ENG,
    description: 'Capacity evidence with stated assumptions (CR-19).',
  },
);

export const pricingRecord = documented(
  pgTable(
    'pricing_record',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      quoteVersion: c(
        integer('quote_version').notNull(),
        'Quote version the record belongs to. A Rework / Return bumps the version and starts a new record; prior versions are kept as history (CR-38).',
      ),
      priceApprovedBy: c(userRef('price_approved_by'), 'Pricing approver.' + COMMERCIAL),
      priceApprovedAt: c(timestamptz('price_approved_at'), 'Price approval time.' + COMMERCIAL),
      pricingBasisNote: c(
        text('pricing_basis_note'),
        'Basis of the approved price (e.g. resin index month, FOB terms). No figures are edited in CCQ.' +
          COMMERCIAL,
      ),
      pricingRefs: c(
        jsonb('pricing_refs').notNull().default({}),
        'Pricing-app references {erf: string[], bpr: string[]}, format-checked (app_setting pricing_ref_formats).' +
          COMMERCIAL,
      ),
      noPricingAppRecordNote: c(
        text('no_pricing_app_record_note'),
        'Why there is no pricing-app record yet (stands in for a reference at G3).' + COMMERCIAL,
      ),
      approvedRangeNote: c(
        text('approved_range_note'),
        'Approved negotiation range, as a note (guardrails are D-10, open). No figures are edited in CCQ.' +
          COMMERCIAL,
      ),
      costingCompleted: c(
        boolean('costing_completed').notNull().default(false),
        'CR-25 costing-before-pricing checkpoint: attestation only (costing stays in Excel).' +
          COMMERCIAL,
      ),
      costingAttestedBy: c(userRef('costing_attested_by'), 'Who ticked "Costing completed".'),
      costingAttestedAt: c(timestamptz('costing_attested_at'), 'When it was ticked.'),
      capitalReadiness: c(
        text('capital_readiness'),
        'not_required | pending | pre_approved | not_approved.' + COMMERCIAL,
      ),
      cerReference: c(
        text('cer_reference'),
        'Capital expenditure request (CER) id, optional.' + COMMERCIAL,
      ),
      capitalNotes: c(text('capital_notes'), 'Capital notes.' + COMMERCIAL),
      capitalPendingJustification: c(
        text('capital_pending_justification'),
        'Why G3 is submitted with capital still pending (D-11 open: a warning, not a block).' +
          COMMERCIAL,
      ),
      costModelRequirement: c(
        text('cost_model_requirement').notNull().default('required'),
        'FB-07 (F-032): required | grandfathered. The costing attestation and G3 need a current cost_model attachment unless grandfathered: quotes in Quoting with costing attested and no model when FB-07 shipped (migration 0031). Every new version starts required.',
        SYSTEM,
      ),
      // FB-21 (N17-21, N17-22; Ben, 2026-11-18): a payback model only when someone asks Finance for one.
      paybackRequestedBy: c(
        userRef('payback_requested_by'),
        'FB-21: who asked Finance for a payback model on this version (the assigned pricer or a pricing lead). A new request replaces a withdrawn or fulfilled one; the history is on the timeline and in audit_event.',
      ),
      paybackRequestedAt: c(
        timestamptz('payback_requested_at'),
        'FB-21: when Finance was asked. G3 needs a payback model uploaded at or after this time while the request is not withdrawn.',
      ),
      paybackRequestNote: c(
        text('payback_request_note'),
        'FB-21: optional note to Finance (500 characters at most).' + COMMERCIAL,
      ),
      paybackRequestWithdrawnAt: c(
        timestamptz('payback_request_withdrawn_at'),
        'FB-21: when the open request was withdrawn (Finance is told to stop).',
      ),
      paybackRequestWithdrawnBy: c(
        userRef('payback_request_withdrawn_by'),
        'FB-21: who withdrew the request.',
      ),
      paybackRequestWithdrawReason: c(
        text('payback_request_withdraw_reason'),
        'FB-21: why the request was withdrawn (200 characters at most).',
      ),
      toolingMarkupPct: c(
        numeric('tooling_markup_pct', { precision: 5, scale: 2, mode: 'number' }),
        "FB-53 (N1210-06): Pricing's markup on customer-funded tooling for this version, 0 to 100 %. Blank = Engineering's noted markup (eng_review.tooling_markup_pct), else tooling_markup_default_pct (15). A percentage that drives the derived customer tooling price, not a price. Carried to the next version on a send-back." +
          COMMERCIAL,
      ),
    },
    (t) => [
      uniqueIndex('pricing_record_quote_version_uniq').on(t.quoteId, t.quoteVersion),
      check(
        'pricing_record_payback_request_check',
        sql`(${t.paybackRequestedAt} is null) = (${t.paybackRequestedBy} is null)
          and (${t.paybackRequestWithdrawnAt} is null) = (${t.paybackRequestWithdrawnBy} is null)
          and (${t.paybackRequestWithdrawnAt} is null or ${t.paybackRequestedAt} is not null)
          and (${t.paybackRequestNote} is null or char_length(${t.paybackRequestNote}) <= 500)
          and (${t.paybackRequestWithdrawReason} is null or char_length(${t.paybackRequestWithdrawReason}) <= 200)`,
      ),
      check(
        'pricing_record_tooling_markup_check',
        sql`${t.toolingMarkupPct} is null or ${t.toolingMarkupPct} between 0 and 100`,
      ),
      check(
        'pricing_record_capital_readiness_check',
        inList(t.capitalReadiness, CAPITAL_READINESS),
      ),
      check(
        'pricing_record_cost_model_requirement_check',
        inList(t.costModelRequirement, COST_MODEL_REQUIREMENTS),
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: PRICING,
    description:
      'Price approval and capital readiness record (CR-25/26), one row per quote version. Records the approval as a decision, never a price figure. Commercial.',
  },
);

export const override = documented(
  pgTable(
    'override',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      field: c(
        text('field').notNull(),
        'Field being overridden: priority_tier | ship_to | queue_position | …',
      ),
      originalValue: c(jsonb('original_value'), 'Value before the override.'),
      requestedValue: c(jsonb('requested_value').notNull(), 'Value requested.'),
      justification: c(text('justification').notNull(), 'Why (required).'),
      reasonCode: c(text('reason_code'), 'reason_code (context override).'),
      requestedBy: c(userRef('requested_by').notNull(), 'Requester.'),
      status: c(
        text('status').notNull().default('requested'),
        'requested | approved | rejected | applied | reverted.',
      ),
      decidedBy: c(userRef('decided_by'), 'Approver or rejecter.'),
      decidedAt: c(timestamptz('decided_at'), 'Decision time.'),
      decisionNote: c(text('decision_note'), 'Approver note.'),
      revertedBy: c(userRef('reverted_by'), 'Who reverted it.'),
      revertedAt: c(timestamptz('reverted_at'), 'When it was reverted.'),
      approvalMode: c(
        text('approval_mode').notNull().default('approver'),
        'approver (waits for a configured approver) | self (applied by the requester, logged). From overridable_fields at request time.',
      ),
      appliedAt: c(timestamptz('applied_at'), 'When the value was written to the quote.'),
    },
    (t) => [
      check('override_status_check', inList(t.status, OVERRIDE_STATUSES)),
      check('override_approval_mode_check', inList(t.approvalMode, OVERRIDE_APPROVAL_MODES)),
      check('override_justification_check', sql`length(trim(${t.justification})) > 0`),
      index('override_quote_idx').on(t.quoteId),
      index('override_status_idx').on(t.status, t.createdAt),
      uniqueIndex('override_one_open_per_field_uidx')
        .on(t.quoteId, t.field)
        .where(sql`${t.status} = 'requested'`),
    ],
  ),
  {
    area: 'workflow',
    owner: 'Override requester / approver',
    description: 'Governed overrides (F-06). Log readable by Leadership and Admin only.',
  },
);

export const attachment = documented(
  pgTable(
    'attachment',
    {
      ...baseColumns(),
      quoteId: c(
        uuid('quote_id').references(() => quote.id, { onDelete: 'restrict' }),
        'Quote. Null while the file sits on an intake draft (set on submit).',
      ),
      draftId: c(
        uuid('draft_id').references(() => quoteDraft.id, { onDelete: 'set null' }),
        'Intake draft the file was uploaded to (B-16); kept after submit for provenance. Null once a deleted draft took its (removed) files with it.',
        KAM,
      ),
      quoteItemId: c(
        uuid('quote_item_id'),
        "FB-19: the item a drawing (bottle_drawing, spec, competitor_drawing) belongs to; null for every other kind. On a draft it holds the draft item's key, replaced by the quote_item id at submit, so there is no foreign key. A drawing with no item (uploaded before FB-19) counts for item 1.",
        KAM,
      ),
      kind: c(
        text('kind').notNull(),
        'bottle_drawing | spec | sample_photo | capacity_analysis | other | bid_file | project_brief | competitor_drawing | cost_model | roi_model | price_table (capacity_analysis: FB-03; bid_file, project_brief, competitor_drawing: FB-02; cost_model, roi_model, price_table: FB-07, versioned, uploaded on the Quoting tab).',
      ),
      fileName: c(
        text('file_name').notNull(),
        'Original file name (metadata; the stored name is sanitized).',
      ),
      storedName: c(
        text('stored_name'),
        'Sanitized name in storage (after any conflict rename).',
        SYSTEM,
      ),
      size: c(bigint('size', { mode: 'number' }).notNull(), 'Size in bytes.'),
      mime: c(
        text('mime').notNull(),
        'Canonical MIME type for the verified file type (never the browser claim).',
      ),
      note: c(text('note'), 'Optional note from the uploader.'),
      sha256: c(text('sha256'), 'SHA-256 of the bytes as streamed (hex).', SYSTEM),
      storage: c(
        text('storage'),
        'sharepoint | blob | local (FILESTORE_MODE at upload). Null: metadata only, no bytes (synthetic seed).',
        SYSTEM,
      ),
      storageItemId: c(
        text('storage_item_id'),
        "The store's id for the file: Graph driveItem id, blob name or local path.",
        SYSTEM,
      ),
      storagePath: c(
        text('storage_path'),
        'Current folder path in the store (quote folder, draft folder, or the removed folder).',
        SYSTEM,
      ),
      spDriveId: c(text('sp_drive_id'), 'SharePoint drive id.', 'SharePoint'),
      spItemId: c(text('sp_item_id'), 'SharePoint item id.', 'SharePoint'),
      spWebUrl: c(text('sp_web_url'), 'SharePoint web URL.', 'SharePoint'),
      uploadedBy: c(userRef('uploaded_by').notNull(), 'Uploader.'),
      removedAt: c(
        timestamptz('removed_at'),
        'Soft delete: when the file was removed (moved to the removed folder).',
        SYSTEM,
      ),
      removedBy: c(userRef('removed_by'), 'Who removed it.', SYSTEM),
      version: c(
        integer('version'),
        'FB-07 (F-074): version number per quote and kind, from 1, for the versioned kinds (cost_model, roi_model, price_table). Null for every other kind.',
        SYSTEM,
      ),
      supersededBy: c(
        uuid('superseded_by').references((): AnyPgColumn => attachment.id, {
          onDelete: 'restrict',
        }),
        'FB-07 (F-074): the newer version that replaced this one. Null on the current version (the latest is the one with no superseded_at that is not removed). Earlier versions stay downloadable.',
        SYSTEM,
      ),
      supersededAt: c(
        timestamptz('superseded_at'),
        'FB-07 (F-074): when a newer version replaced this one.',
        SYSTEM,
      ),
    },
    (t) => [
      check('attachment_kind_check', inList(t.kind, ATTACHMENT_KINDS)),
      check(
        'attachment_version_check',
        sql`(${t.version} is null) = (${t.kind} not in (${sql.raw(
          VERSIONED_ATTACHMENT_KINDS.map((k) => `'${k}'`).join(', '),
        )})) and (${t.version} is null or ${t.version} >= 1)`,
      ),
      // A version is superseded (superseded_at) in the same transaction that inserts its successor, and
      // then names it (superseded_by): the successor can't exist first, one current version per kind.
      check(
        'attachment_superseded_consistency_check',
        sql`${t.supersededBy} is null or ${t.supersededAt} is not null`,
      ),
      // One current version per quote and kind; version numbers never repeat.
      uniqueIndex('attachment_current_version_uidx')
        .on(t.quoteId, t.kind)
        .where(
          sql`${t.version} is not null and ${t.supersededAt} is null and ${t.removedAt} is null`,
        ),
      uniqueIndex('attachment_version_uidx')
        .on(t.quoteId, t.kind, t.version)
        .where(sql`${t.version} is not null`),
      check('attachment_size_check', sql`${t.size} >= 0`),
      check('attachment_storage_check', inList(t.storage, ATTACHMENT_STORAGES)),
      check(
        'attachment_owner_check',
        sql`${t.quoteId} is not null or ${t.draftId} is not null or ${t.removedAt} is not null`,
      ),
      check(
        'attachment_removed_consistency_check',
        sql`(${t.removedAt} is null) = (${t.removedBy} is null)`,
      ),
      index('attachment_quote_idx').on(t.quoteId),
      index('attachment_draft_idx').on(t.draftId),
    ],
  ),
  {
    area: 'workflow',
    owner: 'Uploader',
    description:
      'Attachment metadata (F-13, B-16). Bytes live in SharePoint (attachment_settings.quoteFolder, /CCQ/{quote_number}/), or Blob/local by FILESTORE_MODE. Removal is soft.',
  },
);

/**
 * FB-19 (F-084 "duplicate and change only the container fields"): a drawing an item uses that another
 * item holds. Duplicate copies the item's drawing links; the file stays one attachment (its own item is
 * `attachment.quote_item_id`). The drawing-or-minimum-spec rule counts an item's own drawings and its
 * links to drawings that are not removed.
 */
export const quoteItemDrawing = documented(
  pgTable(
    'quote_item_drawing',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.', SYSTEM),
      quoteItemId: c(
        uuid('quote_item_id')
          .notNull()
          .references(() => quoteItem.id, { onDelete: 'restrict' }),
        'The item that uses the drawing.',
        KAM,
      ),
      attachmentId: c(
        uuid('attachment_id')
          .notNull()
          .references(() => attachment.id, { onDelete: 'restrict' }),
        'The drawing (an attachment of kind bottle_drawing, spec or competitor_drawing).',
        KAM,
      ),
    },
    (t) => [
      uniqueIndex('quote_item_drawing_item_attachment_uidx').on(t.quoteItemId, t.attachmentId),
      index('quote_item_drawing_quote_idx').on(t.quoteId),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      "FB-19: an item's links to drawings another item holds (Duplicate copies them). One row per item and drawing.",
  },
);

/**
 * FB-14 (F-031 summary half, D-013): the one-page summary read from one version of a Quoting model
 * (cost_model, roi_model, price_table) when it was uploaded. One row per attachment version, written
 * once and never changed (insert-only for the app): a superseded version keeps its own summary, and
 * removing the current version makes the previous version's summary current again with it. The cells
 * read are config (`app_setting.model_summary_templates`); the values are in `model_summary_field`.
 */
export const modelSummary = documented(
  pgTable(
    'model_summary',
    {
      ...baseColumns(),
      attachmentId: c(
        uuid('attachment_id')
          .notNull()
          .references(() => attachment.id, { onDelete: 'restrict' }),
        'The attachment version the summary was read from.',
      ),
      readNo: c(
        integer('read_no').notNull().default(1),
        'FB-40: which read of that version this is: 1 at upload, then 2, 3, ... for each "Read the workbook again". The highest read_no is the summary of the version; earlier reads are kept.',
        SYSTEM,
      ),
      quoteId: c(quoteRef(), "Quote (the attachment's)."),
      kind: c(text('kind').notNull(), 'Attachment kind: cost_model | roi_model | price_table.'),
      status: c(
        text('status').notNull(),
        'complete | partial (some fields not found or not calculated) | unavailable (see reason) | not_configured (no active map for the kind).',
      ),
      reason: c(
        text('reason'),
        'Why it is unavailable: not_xlsx | too_large | unreadable | timed_out | not_recognised | not_calculated | fields_not_found. Never cell contents.',
      ),
      templateId: c(
        text('template_id'),
        'The model_summary_templates map used (null when none matched).',
      ),
      mapsKey: c(
        text('maps_key'),
        'FB-40: a fingerprint (SHA-256) of the active maps for the kind when this read was made; null for reads before FB-40. The Admin bulk read takes a version again only when the current maps differ from those it was read with.',
        SYSTEM,
      ),
      mapProvisional: c(
        boolean('map_provisional'),
        'Whether that map was provisional when the summary was read.',
      ),
      fieldCount: c(integer('field_count').notNull(), 'Fields stored in model_summary_field.'),
      extractedAt: c(timestamptz('extracted_at').notNull(), 'When the workbook was read (UTC).'),
      durationMs: c(integer('duration_ms'), 'How long the read took (ms).', SYSTEM),
    },
    (t) => [
      unique('model_summary_attachment_read_no_unique').on(t.attachmentId, t.readNo),
      index('model_summary_quote_idx').on(t.quoteId),
      check('model_summary_kind_check', inList(t.kind, MODEL_SUMMARY_KINDS)),
      check('model_summary_status_check', inList(t.status, MODEL_SUMMARY_STATUSES)),
      check('model_summary_reason_check', inList(t.reason, MODEL_SUMMARY_REASONS)),
      check('model_summary_field_count_check', sql`${t.fieldCount} >= 0`),
      check('model_summary_read_no_check', sql`${t.readNo} >= 1`),
    ],
  ),
  {
    area: 'workflow',
    owner: 'Uploader (read from the workbook)',
    description:
      'FB-14 (D-013): the one-page summary read from an uploaded costing or payback model version (cached cell values only; QuoteFlow never recomputes them). Insert-only. FB-40: a version may be read again (read_no 2, 3, ...); the highest read_no counts.',
  },
);

/** FB-14: one figure of a model summary, as the workbook holds it. Insert-only. */
export const modelSummaryField = documented(
  pgTable(
    'model_summary_field',
    {
      ...baseColumns(),
      summaryId: c(
        uuid('summary_id')
          .notNull()
          .references(() => modelSummary.id, { onDelete: 'restrict' }),
        'The summary.',
      ),
      quoteId: c(quoteRef(), 'Quote (for row-level security).'),
      sort: c(integer('sort').notNull(), 'Order in the map.'),
      fieldKey: c(text('field_key').notNull(), "The map's field key (payback_years, irr, ...)."),
      label: c(text('label').notNull(), 'Label shown, as the map said at the time.'),
      unit: c(
        text('unit').notNull(),
        'usd | units | years | percent (a fraction) | count | text | usd_per_unit | usd_per_1000 (FB-20: a price per piece or per 1,000 pieces).',
      ),
      itemNo: c(
        smallint('item_no'),
        "FB-20: the quote item the figure belongs to (1 = the first item); null = the whole quote. From the map's itemNo.",
      ),
      variantCol: c(
        text('variant_col'),
        "FB-40: the variant column the figure was read from (B, C, ...: the map's variants); null for a field of the map's own fields.",
      ),
      variantLabel: c(
        text('variant_label'),
        "FB-40: that column's label (the map's label row), as the workbook holds it; null with variant_col.",
      ),
      valueType: c(text('value_type').notNull(), 'number | text | date.'),
      sheet: c(text('sheet').notNull(), 'Sheet the value was read from.'),
      cellRef: c(text('cell_ref').notNull(), 'A1 address read (or the defined name not found).'),
      definedName: c(text('defined_name'), 'The defined name used, when there was one.'),
      state: c(
        text('state').notNull(),
        'ok | blank | error (an Excel error: value_text holds the code) | not_calculated | not_found | wrong_type (value_text holds the text) | out_of_range (value_text holds the number).',
      ),
      valueNumber: c(
        numeric('value_number', { precision: 24, scale: 10, mode: 'number' }),
        'The number as cached in the workbook (numeric(24,10): Fabric-safe; FB-20 widened it from 18,4 so a per-piece price keeps its decimals).',
        'Uploader (workbook)',
      ),
      valueText: c(text('value_text'), 'Text, an error code, or what a number field held instead.'),
      valueDate: c(timestamptz('value_date'), 'A date value (UTC midnight).'),
      headline: c(boolean('headline').notNull().default(false), 'A headline figure.'),
      proposed: c(
        boolean('proposed').notNull().default(true),
        'The cell mapping was a proposal awaiting the template owner when read.',
      ),
    },
    (t) => [
      index('model_summary_field_summary_idx').on(t.summaryId, t.sort),
      check('model_summary_field_state_check', inList(t.state, MODEL_SUMMARY_FIELD_STATES)),
      check('model_summary_field_type_check', inList(t.valueType, MODEL_SUMMARY_FIELD_TYPES)),
      check('model_summary_field_unit_check', inList(t.unit, MODEL_SUMMARY_UNITS)),
      check('model_summary_field_item_no_check', sql`${t.itemNo} is null or ${t.itemNo} >= 1`),
    ],
  ),
  {
    area: 'workflow',
    owner: 'Uploader (read from the workbook)',
    description:
      'FB-14: the figures of a model summary, one row per mapped field, as the workbook holds them (errors, blanks and negatives kept). Insert-only.',
  },
);

/**
 * FB-20 (F-070): a customer offer letter generated from an approved quote (Customer Decision). One row
 * per generation; the Word file is an `offer_letter` attachment. Insert-only: a letter is what was
 * sent. The prices are snapshotted in `offer_letter_item`, so a later costing upload never changes it.
 */
export const offerLetter = documented(
  pgTable(
    'offer_letter',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      quoteVersion: c(
        integer('quote_version').notNull(),
        'quote.version when generated: a re-quote (higher version) makes the letter Superseded.',
        SYSTEM,
      ),
      letterNo: c(smallint('letter_no').notNull(), '1…n within the quote.', SYSTEM),
      attachmentId: c(
        uuid('attachment_id')
          .notNull()
          .unique()
          .references(() => attachment.id, { onDelete: 'restrict' }),
        'The stored Word document (attachment kind offer_letter).',
        SYSTEM,
      ),
      templateVersion: c(
        text('template_version').notNull(),
        'offer_letter_template.templateVersion used.',
        SYSTEM,
      ),
      wordingApproved: c(
        boolean('wording_approved').notNull(),
        'offer_letter_wording_approved when generated (false: the letter carries the DRAFT line).',
        SYSTEM,
      ),
      letterDate: c(
        date('letter_date', { mode: 'string' }).notNull(),
        'The date on the letter: the proposal-issued date (US Central).',
        SYSTEM,
      ),
      attention: c(text('attention'), 'Attention line, typed by the generator (≤ 120).', KAM),
      validUntil: c(
        date('valid_until', { mode: 'string' }).notNull(),
        'quote.validity_until when generated.',
        SYSTEM,
      ),
      costModelAttachmentId: c(
        uuid('cost_model_attachment_id')
          .notNull()
          .references(() => attachment.id, { onDelete: 'restrict' }),
        'The costing workbook version the prices were read from.',
        SYSTEM,
      ),
      costModelVersion: c(
        integer('cost_model_version').notNull(),
        'That workbook version.',
        SYSTEM,
      ),
      generatedBy: c(userRef('generated_by').notNull(), 'Who generated it.', SYSTEM),
      generatedAt: c(timestamptz('generated_at').notNull(), 'When (UTC).', SYSTEM),
    },
    (t) => [
      uniqueIndex('offer_letter_quote_letter_no_uidx').on(t.quoteId, t.letterNo),
      check('offer_letter_letter_no_check', sql`${t.letterNo} >= 1`),
      check(
        'offer_letter_attention_check',
        sql`${t.attention} is null or char_length(${t.attention}) <= 120`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: 'KAM / SalesLeader / Pricing (generated)',
    description:
      'FB-20 (F-070): one row per customer offer letter generated after Final Review, with the Word file, the template version, whether the wording was Legal-approved and which costing workbook the prices came from. Insert-only.',
  },
);

/** FB-20: one item line of an offer letter, with its snapshotted prices. Insert-only. */
export const offerLetterItem = documented(
  pgTable(
    'offer_letter_item',
    {
      ...baseColumns(),
      offerLetterId: c(
        uuid('offer_letter_id')
          .notNull()
          .references(() => offerLetter.id, { onDelete: 'restrict' }),
        'The letter.',
      ),
      quoteId: c(quoteRef(), 'Quote (for row-level security).'),
      quoteItemId: c(
        uuid('quote_item_id').references(() => quoteItem.id, { onDelete: 'restrict' }),
        'The quote item; null for a quote with no item rows (listed from its own columns).',
      ),
      itemNo: c(smallint('item_no').notNull(), 'Item number as printed.', SYSTEM),
      partDescription: c(
        text('part_description').notNull(),
        'Part description as printed.',
        SYSTEM,
      ),
      partNumber: c(text('part_number'), 'Part # typed by the generator (≤ 60).', KAM),
      placeOfManufacture: c(
        text('place_of_manufacture').notNull(),
        'The plant label as printed.',
        SYSTEM,
      ),
      annualVolume: c(integer('annual_volume'), 'Estimated annual volume as printed.', SYSTEM),
      piecePricePer1000: c(
        numeric('piece_price_per_1000', { precision: 18, scale: 4, mode: 'string' }),
        'Piece price per 1,000 pcs (USD), snapshotted from the costing summary.' + COMMERCIAL,
        'Costing workbook',
      ),
      moldCharge: c(
        numeric('mold_charge', { precision: 18, scale: 4, mode: 'string' }),
        'Molds (USD), snapshotted; null when not on the letter.' + COMMERCIAL,
        'Costing workbook',
      ),
      // FB-23 (N18-14, D5): where the Molds figure came from.
      moldChargeSource: c(
        text('mold_charge_source'),
        "FB-23: where mold_charge came from: workbook (the costing workbook's mold charge) or engineering (the item's customer tooling price from Engineering's cost lines: customer funded × (1 + noted markup)). Null when no Molds row.",
        SYSTEM,
      ),
      changePartsCharge: c(
        numeric('change_parts_charge', { precision: 18, scale: 4, mode: 'string' }),
        'Change parts (USD), snapshotted; null when not on the letter.' + COMMERCIAL,
        'Costing workbook',
      ),
    },
    (t) => [
      uniqueIndex('offer_letter_item_letter_item_no_uidx').on(t.offerLetterId, t.itemNo),
      index('offer_letter_item_quote_idx').on(t.quoteId),
      check('offer_letter_item_item_no_check', sql`${t.itemNo} >= 1`),
      check(
        'offer_letter_item_part_number_check',
        sql`${t.partNumber} is null or char_length(${t.partNumber}) <= 60`,
      ),
      check(
        'offer_letter_item_mold_charge_source_check',
        sql`${t.moldChargeSource} is null or ${t.moldChargeSource} in ('workbook', 'engineering')`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: 'KAM / SalesLeader / Pricing (generated)',
    description:
      'FB-20: the item lines of an offer letter, with the prices snapshotted from the costing summary (piece price per 1,000, molds, change parts). Insert-only.',
  },
);

export const comment = documented(
  pgTable(
    'comment',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      authorId: c(userRef('author_id').notNull(), 'Author.'),
      body: c(text('body').notNull(), 'Comment text.'),
      mentions: c(uuid('mentions').array().notNull().default([]), 'Mentioned user ids.'),
    },
    (t) => [index('comment_quote_idx').on(t.quoteId, t.createdAt)],
  ),
  { area: 'workflow', owner: 'Author', description: 'Discussion on a quote.' },
);

export const handoffRecord = documented(
  pgTable(
    'handoff_record',
    {
      ...baseColumns(),
      quoteId: c(
        uuid('quote_id')
          .notNull()
          .unique()
          .references(() => quote.id, { onDelete: 'restrict' }),
        'Quote (one hand-off per awarded quote).',
      ),
      acceptanceEvidence: c(
        text('acceptance_evidence').notNull(),
        'verbal | po | loi | contract (the G5 Awarded reason code).',
      ),
      acceptanceDate: c(
        date('acceptance_date', { mode: 'string' }),
        'B-13: when the customer accepted (from the Awarded decision).',
      ),
      acceptanceDocumentUrl: c(
        text('acceptance_document_url'),
        'B-13: optional link to the PO / LOI / contract (http(s) only).',
      ),
      receivingRole: c(
        text('receiving_role'),
        'Team receiving the hand-off: a code from app_setting handoff_receiving_roles (commercial_activation | npi_post_award_pm | other).',
      ),
      receivingRoleOther: c(
        text('receiving_role_other'),
        'B-13: the receiving team when receiving_role = other.',
      ),
      receivingContactName: c(
        text('receiving_contact_name'),
        'B-13: the person on the receiving team who takes the hand-off.',
      ),
      acceptedOn: c(
        date('accepted_on', { mode: 'string' }),
        'B-13: the date the receiving team accepted the hand-off (accepted-by date).',
      ),
      acceptedByName: c(
        text('accepted_by_name'),
        'Customer contact who accepted (business contact only). Unused by the B-13 form.',
      ),
      cerId: c(text('cer_id'), 'CER id (Apex). A reference only, no integration.'),
      cerStatus: c(
        text('cer_status').notNull().default('pending'),
        'B-26 (G6a): pending | approved | not_approved | not_required, per the official CER matrix (TBD).',
      ),
      cerApprovedOn: c(
        date('cer_approved_on', { mode: 'string' }),
        'B-26: the date the CER was approved (required when cer_status = approved).',
      ),
      bprId: c(
        text('bpr_id'),
        'Deprecated (B-26): BPR is outside CCQ. Kept for history; no longer written.',
      ),
      notes: c(text('notes'), 'Notes.'),
      completedAt: c(
        timestamptz('completed_at'),
        'B-13: when someone ticked "Hand-off complete" (B-26: "Hand-off accepted", G6b); null while open.',
      ),
      completedBy: c(userRef('completed_by'), 'B-13: who confirmed the hand-off complete.'),
      cerReadyAt: c(
        timestamptz('cer_ready_at'),
        'FB-03 (F-064): when someone ticked "Ready for CER development" (only after G5 Awarded); null while not ready.',
      ),
      cerReadyBy: c(
        userRef('cer_ready_by'),
        'FB-03 (F-064): who ticked "Ready for CER development".',
      ),
      updatedBy: c(userRef('updated_by'), 'B-13: who last edited the record.'),
      // FB-36 (N1201-11, N1201-12; provisional, behind handoff_npi_assignment_enabled and
      // handoff_csr_assignment_enabled). Reset to null when a new award reopens the record; the audit
      // trail keeps earlier assignments.
      npiEngineerId: c(
        userRef('npi_engineer_id'),
        'FB-36 (N1201-11): the NPI project engineer (post-award, role PostAward) the NPI hand-off lead assigned. The first assignment is the hand-off acceptance. Null until assigned.',
      ),
      npiAssignedBy: c(
        userRef('npi_assigned_by'),
        'FB-36: who assigned the NPI project engineer (the NPI hand-off lead, or an Admin).',
      ),
      npiAssignedAt: c(
        timestamptz('npi_assigned_at'),
        'FB-36: when the NPI project engineer was last assigned (a change updates it; the accepted-by date stays the first).',
      ),
      csrUserId: c(
        userRef('csr_user_id'),
        'FB-36 (N1201-12): the CSR (role Csr) a CSR lead assigned. Never needed to close the quote. Null until assigned.',
      ),
      csrAssignedBy: c(
        userRef('csr_assigned_by'),
        'FB-36: who assigned the CSR (a CSR lead, or an Admin).',
      ),
      csrAssignedAt: c(timestamptz('csr_assigned_at'), 'FB-36: when the CSR was last assigned.'),
      // FB-39 (N1203-13; provisional: who enters it is not settled).
      promiseDate: c(
        date('promise_date', { mode: 'string' }),
        'FB-39 (N1203-13): the promise date, the launch date first committed to the customer after the award, kept apart from the Salesforce close date (which moves). Optional, in no gate rule. A change to a date already set needs a reason; both dates and the reason are in audit_event. Reset when a new award reopens the record. Null until set.',
      ),
    },
    (t) => [
      check(
        'handoff_record_npi_assignment_check',
        sql`(${t.npiEngineerId} is null) = (${t.npiAssignedAt} is null) and (${t.npiAssignedBy} is null) = (${t.npiAssignedAt} is null)`,
      ),
      check(
        'handoff_record_csr_assignment_check',
        sql`(${t.csrUserId} is null) = (${t.csrAssignedAt} is null) and (${t.csrAssignedBy} is null) = (${t.csrAssignedAt} is null)`,
      ),
      check(
        'handoff_record_cer_ready_consistency_check',
        sql`(${t.cerReadyAt} is null) = (${t.cerReadyBy} is null)`,
      ),
      check(
        'handoff_record_acceptance_evidence_check',
        inList(t.acceptanceEvidence, ACCEPTANCE_EVIDENCE),
      ),
      check('handoff_record_cer_status_check', inList(t.cerStatus, CER_STATUSES)),
      check(
        'handoff_record_completed_consistency_check',
        sql`(${t.completedAt} is null) = (${t.completedBy} is null)`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      'Hand-off record (CR-41/42, B-13): opened by an award, completed in Commit & Hand Off (B-26 Stage 6).',
  },
);

/**
 * FB-08 (F-021, T-007, D-003 provisional): every payment-terms exception request. A non-standard
 * payment term opens one (pending) and tells the pricing lead, who approves or rejects it with a
 * rationale. A later change to the terms supersedes it (a new request) or withdraws it (back to
 * standard). `quote.terms_exception_status` mirrors the current request. Never deleted.
 */
export const termsExceptionRequest = documented(
  pgTable(
    'terms_exception_request',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      quoteVersion: c(integer('quote_version').notNull(), 'Quote version when it was requested.'),
      paymentTermsCode: c(
        text('payment_terms_code').notNull(),
        'value_list requested_payment_terms code that was non-standard.',
      ),
      paymentTermsDetail: c(text('payment_terms_detail'), 'The terms as described (for "Other").'),
      status: c(
        text('status').notNull().default('pending'),
        'pending | approved | rejected | withdrawn (back to standard) | superseded (the terms changed again).',
      ),
      requestedBy: c(
        userRef('requested_by').notNull(),
        'Who entered the non-standard terms (told of the decision).',
      ),
      requestedAt: c(timestamptz('requested_at').notNull(), 'When it was requested.'),
      decidedBy: c(
        userRef('decided_by'),
        'Who decided: a holder of approver_permission (before FB-31, the pricing lead).',
      ),
      decidedAt: c(timestamptz('decided_at'), 'When it was decided.'),
      rationale: c(text('rationale'), 'The decision rationale (required, ≤ 1000).'),
      closedAt: c(
        timestamptz('closed_at'),
        'When it was withdrawn or superseded without a decision.',
      ),
      // FB-31 (N19-07): the tier of app_setting terms_exception_routes the request was routed to, recorded
      // when it opens so a later config change does not reroute it silently.
      approverPermission: c(
        text('approver_permission'),
        'FB-31: the permission whose holders decide it (terms.exception.decide | terms.exception.decide.senior), from terms_exception_routes when it opened. Null = opened before FB-31 (the pricing lead).',
      ),
      documentRequired: c(
        boolean('document_required'),
        'FB-31: approving needs a current payment_terms_approval document on the quote (the tier said so when it opened). Null = before FB-31 (no).',
      ),
    },
    (t) => [
      index('terms_exception_request_quote_idx').on(t.quoteId, t.requestedAt),
      check(
        'terms_exception_request_approver_permission_check',
        sql`${t.approverPermission} is null or ${inList(t.approverPermission, TERMS_EXCEPTION_APPROVER_PERMISSIONS)}`,
      ),
      check('terms_exception_request_status_check', inList(t.status, TERMS_EXCEPTION_STATUSES)),
      check(
        'terms_exception_request_decision_check',
        sql`(${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.decidedAt} is null or ${t.rationale} is not null)`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: PRICING,
    description:
      'FB-08 (T-007): payment-terms exception requests: non-standard terms need approving or rejecting with a rationale. FB-31 (N19-07): by the tier of terms_exception_routes recorded on the request (the pricing lead, or Leadership for the senior tier).',
  },
);

/**
 * FB-08 (F-082, D-002, A-035 open): extra Final Review sign-offs (app_setting g4_additional_approvals,
 * seeded off). One row per sign-off on a quote version; a rework asks again. Never deleted.
 */
export const g4Signoff = documented(
  pgTable(
    'g4_signoff',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote.'),
      quoteVersion: c(integer('quote_version').notNull(), 'Quote version the sign-off is for.'),
      ruleKey: c(text('rule_key').notNull(), 'g4_additional_approvals rule key.'),
      signoffKey: c(text('signoff_key').notNull(), 'The sign-off within the rule.'),
      signedBy: c(userRef('signed_by').notNull(), 'Who signed off (finalReview.signoff).'),
      signedAt: c(timestamptz('signed_at').notNull(), 'When they signed off.'),
      note: c(text('note'), 'Optional note (≤ 1000).'),
    },
    (t) => [
      uniqueIndex('g4_signoff_once_uniq').on(t.quoteId, t.quoteVersion, t.ruleKey, t.signoffKey),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      'FB-08 (F-082): extra Final Review sign-offs (e.g. sales leader, then leadership when the customer funds capital). Off until A-035.',
  },
);

/**
 * FB-38 (N1203-10; Ben Whann, Bailey Schmitt, 2026-12-02; provisional, behind `field_flags_enabled`, seeded
 * off): "flag a field". A reviewer who may send the quote back to the KAM flags an intake answer with a short
 * note; the send-back attaches the open flags (`gate_decision_id`); the KAM's resubmit clears the attached
 * ones (`cleared_at`, `cleared_by` null = the system). A person clears their own open flag
 * (`cleared_by` = them). Never deleted. Fabric (rule 10): text, uuid and timestamptz only.
 */
export const quoteFieldFlag = documented(
  pgTable(
    'quote_field_flag',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote (for row-level security).'),
      fieldKey: c(
        text('field_key').notNull(),
        'The intake field flagged: the wizard field key (snake_case, e.g. market, resin, est_annual_volume; FLAGGABLE_INTAKE_FIELDS in packages/domain/src/field-flags).',
      ),
      itemKey: c(
        text('item_key'),
        "For an item's field, the item (its quote_item id); null for a request-level field.",
      ),
      note: c(
        text('note').notNull(),
        "What to fix, in the flagger's words (1 to 500 characters; the limit in use is app_setting field_flag_note_max_length).",
      ),
      flaggedBy: c(userRef('flagged_by').notNull(), 'Who flagged it.'),
      flaggedAt: c(
        timestamptz('flagged_at').notNull(),
        'When it was flagged (or its note last changed).',
      ),
      gateDecisionId: c(
        uuid('gate_decision_id').references(() => gateDecision.id, { onDelete: 'restrict' }),
        'The send-back to the KAM it went with; null while it is not sent.',
      ),
      clearedAt: c(timestamptz('cleared_at'), 'When it was cleared; null while open.'),
      clearedBy: c(
        userRef('cleared_by'),
        "Who cleared it (the flagger); null with cleared_at set = cleared by the system on the KAM's resubmit.",
      ),
    },
    (t) => [
      index('quote_field_flag_quote_idx').on(t.quoteId),
      index('quote_field_flag_decision_idx').on(t.gateDecisionId),
      check('quote_field_flag_note_check', sql`char_length(${t.note}) between 1 and 500`),
      check(
        'quote_field_flag_cleared_check',
        sql`${t.clearedBy} is null or ${t.clearedAt} is not null`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      'FB-38 (N1203-10, provisional, off until Bailey Schmitt has tried it): intake answers flagged for the KAM before a send-back, each with a note. Attached to the send-back decision, shown to the KAM on the rework, cleared on resubmit.',
  },
);

/**
 * FB-40 (N1204-01): which costing column prices each quote item. The costing workbook prices several
 * variants side by side (one column each); a quote with two or more items on a multi-variant workbook
 * needs a column per item for its offer letter. Insert-only: every choice is a row, and the newest per
 * item counts (a new costing version keeps a choice whose column is still in the workbook).
 */
export const quoteItemCostingVariant = documented(
  pgTable(
    'quote_item_costing_variant',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote (for row-level security).', SYSTEM),
      quoteItemId: c(
        uuid('quote_item_id')
          .notNull()
          .references(() => quoteItem.id, { onDelete: 'restrict' }),
        'The item priced.',
        PRICING,
      ),
      attachmentId: c(
        uuid('attachment_id')
          .notNull()
          .references(() => attachment.id, { onDelete: 'restrict' }),
        'The costing workbook version (cost_model attachment) the column was chosen on.',
        PRICING,
      ),
      variantCol: c(
        text('variant_col').notNull(),
        "The column chosen (B, C, ...), one of that version's variant columns.",
        PRICING,
      ),
      chosenBy: c(userRef('chosen_by').notNull(), 'Who chose it.', PRICING),
      chosenAt: c(timestamptz('chosen_at').notNull(), 'When it was chosen (UTC).', PRICING),
      afterG3: c(
        boolean('after_g3').notNull().default(false),
        'Chosen after Pricing approval (G3): a first choice the pricing lead filled for an item that had none (app_setting costing_column_first_choice_after_g3).',
        PRICING,
      ),
    },
    (t) => [
      index('quote_item_costing_variant_item_idx').on(t.quoteItemId, t.chosenAt),
      index('quote_item_costing_variant_quote_idx').on(t.quoteId),
      check('quote_item_costing_variant_col_check', sql`${t.variantCol} ~ '^[A-Z]{1,3}$'`),
    ],
  ),
  {
    area: 'workflow',
    owner: PRICING,
    description:
      'FB-40 (N1204-01): the costing column chosen for each quote item (the offer letter prices the item from it). Insert-only; the newest row per item counts.',
  },
);

/**
 * MCP-04 (P0-4, `11-mcp-agents-plan.md`): where an assistant took an intake answer from. Written only by an
 * agent request's draft save (`sources` on the PATCH), one row per answer, keyed like `quote_field_flag`
 * (the wizard field key, and the item's key for an item field). Cleared, never deleted: when a person
 * changes the value (`edited`), when an assistant sets it again (`replaced`), or when the draft is
 * discarded (`discarded`). On submit the open rows move to the quote (`quote_id` set, item keys mapped to
 * the quote's items) and keep their `draft_id`. Fabric (rule 10): text, uuid and timestamptz only.
 */
export const intakeFieldSource = documented(
  pgTable(
    'intake_field_source',
    {
      ...baseColumns(),
      draftId: c(
        uuid('draft_id').references(() => quoteDraft.id, { onDelete: 'set null' }),
        'The intake draft the answer was filled on; kept after submit (the draft stays as the intake record). Null only once the draft was discarded (its rows were cleared first).',
        SYSTEM,
      ),
      quoteId: c(
        uuid('quote_id').references(() => quote.id, { onDelete: 'restrict' }),
        'The quote the draft became; set on submit. Null while the answer is on an open draft.',
        SYSTEM,
      ),
      fieldKey: c(
        text('field_key').notNull(),
        'The intake field: the wizard field key (snake_case, as quote_field_flag; INTAKE_SOURCE_FIELDS in packages/contracts/src/field-sources.ts).',
      ),
      itemKey: c(
        text('item_key'),
        "For an item's field, the item: the draft item's key, replaced by its quote_item id on submit. Null for a request-level field.",
      ),
      sourceKind: c(
        text('source_kind').notNull(),
        'Where the answer came from: an intake_source_kind value-list code (seed: email, drawing, bid_file, salesforce, other; provisional).',
      ),
      sourceNote: c(
        text('source_note').notNull(),
        'The assistant\'s short note on the source, e.g. "RFQ email from the customer, 3 Nov" (1 to 200 characters).',
      ),
      clientApp: c(
        text('client_app').notNull(),
        "The client that filled it (the actor's clientApp: mcp-local, or an MCP client id). Always an assistant.",
        SYSTEM,
      ),
      filledBy: c(
        userRef('filled_by').notNull(),
        "The person the assistant acted for (the draft's KAM).",
        SYSTEM,
      ),
      filledAt: c(
        timestamptz('filled_at').notNull(),
        'When the assistant filled it (UTC).',
        SYSTEM,
      ),
      clearedAt: c(timestamptz('cleared_at'), 'When it was cleared; null while open.', SYSTEM),
      clearedBy: c(
        userRef('cleared_by'),
        'Who cleared it: the person who changed the value or discarded the draft, or the person an assistant acted for when it set the value again.',
        SYSTEM,
      ),
      clearedReason: c(
        text('cleared_reason'),
        'edited (a person changed the value) | replaced (an assistant set it again) | discarded (the draft was discarded). Set with cleared_at.',
        SYSTEM,
      ),
    },
    (t) => [
      index('intake_field_source_draft_idx').on(t.draftId),
      index('intake_field_source_quote_idx').on(t.quoteId),
      check('intake_field_source_note_check', sql`char_length(${t.sourceNote}) between 1 and 200`),
      check(
        'intake_field_source_cleared_reason_check',
        sql`${t.clearedReason} is null or ${inList(t.clearedReason, INTAKE_SOURCE_CLEARED_REASONS)}`,
      ),
      check(
        'intake_field_source_cleared_check',
        sql`(${t.clearedAt} is null) = (${t.clearedReason} is null) and (${t.clearedAt} is null) = (${t.clearedBy} is null)`,
      ),
      // As attachment_owner_check: a row orphaned by a discard is always a cleared one.
      check(
        'intake_field_source_owner_check',
        sql`${t.quoteId} is not null or ${t.draftId} is not null or ${t.clearedAt} is not null`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: KAM,
    description:
      'MCP-04 (P0-4): where an assistant took each intake answer it filled (e-mail, drawing, bid file, ...), shown in the wizard until a person changes the answer. Agent requests only; cleared, never deleted; carried to the quote on submit.',
  },
);

/**
 * FB-57 (N1210-19; provisional, `time_budget_enabled` seeded off): "I need more time, because …". The
 * person whose move it is (or a lead of the stage) records why their stage needs longer than its share of
 * the days to the KAM's needed-by date. It pauses the time-budget notice for that stage; it **never**
 * changes the needed-by date and never moves the quote. Append-only (ccq_app holds no UPDATE or DELETE),
 * audited; the reasons are the data for "why quotes take long". Fabric-safe: uuid, text, date and
 * timestamptz only.
 */
export const quoteTimeNote = documented(
  pgTable(
    'quote_time_note',
    {
      ...baseColumns(),
      quoteId: c(quoteRef(), 'Quote (for row-level security).', SYSTEM),
      stageKey: c(
        text('stage_key').notNull(),
        'The stage that asked for more time (the quote’s stage when it was recorded).',
        SYSTEM,
      ),
      reasonCode: c(
        text('reason_code').notNull(),
        'Why: a value_list code of the time_extension_reason list (waiting on the customer, another team, missing information, capacity, workload, other).',
        SYSTEM,
      ),
      note: c(
        text('note'),
        'In the person’s own words (up to 300 characters); required for a reason that asks for words (Other).',
        SYSTEM,
      ),
      newDate: c(
        date('new_date', { mode: 'string' }),
        'Optional: when they now expect to finish their part. Never changes quote.quote_needed_by.',
        SYSTEM,
      ),
    },
    (t) => [
      index('quote_time_note_quote_idx').on(t.quoteId, t.createdAt),
      check(
        'quote_time_note_note_check',
        sql`${t.note} is null or char_length(${t.note}) between 1 and 300`,
      ),
    ],
  ),
  {
    area: 'workflow',
    owner: SYSTEM,
    description:
      'FB-57 (N1210-19, provisional, off until Bailey Schmitt agrees): "I need more time, because …" notes from the person whose move it is on a quote whose stage ran over its share of the days to the needed-by date. Insert-only; created_by is who asked. Never changes the needed-by date or the stage.',
  },
);
