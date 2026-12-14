/**
 * Closed value sets enforced by CHECK constraints. Anything the business may still change
 * (stage keys, reason codes, value-list codes) is config data instead, never a CHECK.
 */
export { OVERRIDE_APPROVAL_MODES, OVERRIDE_STATUSES, PERMISSIONS, ROLES } from '@ccq/domain';

export const QUOTE_STATUSES = ['active', 'on_hold', 'closed'] as const;
export const CUSTOMER_STATUSES = ['existing', 'not_yet_established'] as const;
export const SCOPE_TYPES = ['all', 'region', 'owner', 'account_list'] as const;
export const CAPITAL_READINESS = [
  'not_required',
  'pending',
  'pre_approved',
  'not_approved',
] as const;
export { ATTACHMENT_KINDS, VERSIONED_ATTACHMENT_KINDS } from '@ccq/domain';
/** FB-07 (F-032): whether costing needs the costing model (grandfathered: in Quoting before FB-07). */
export { COST_MODEL_REQUIREMENTS } from '@ccq/domain';
/** FB-14 (D-013): model summaries read from uploaded workbooks. */
export {
  MODEL_SUMMARY_FIELD_STATES,
  MODEL_SUMMARY_FIELD_TYPES,
  MODEL_SUMMARY_KINDS,
  MODEL_SUMMARY_REASONS,
  MODEL_SUMMARY_STATUSES,
  MODEL_SUMMARY_UNITS,
} from '@ccq/domain';
// FB-08 (T-007): payment-terms exception statuses (the request history and the quote's current one).
export { QUOTE_TERMS_EXCEPTION_STATUSES, TERMS_EXCEPTION_STATUSES } from '@ccq/domain';
/** B-16: where an attachment's bytes are (FILESTORE_MODE). */
export const ATTACHMENT_STORAGES = ['sharepoint', 'blob', 'local'] as const;
export const ACCEPTANCE_EVIDENCE = ['verbal', 'po', 'loi', 'contract'] as const;
/** B-26: the CER status on the hand-off (G6a) and the capacity owner's G2 sign-off. */
export { CAPACITY_SIGNOFF_STATUSES, CER_STATUSES } from '@ccq/domain';
export const NOTIFICATION_CHANNELS = ['in_app', 'email'] as const;
/** B-27: `fabric` is the hourly Fabric mirroring status check. */
export const INTEGRATION_SOURCES = ['salesforce', 'pricing', 'sharepoint', 'fabric'] as const;
export const INTEGRATION_STATUSES = ['running', 'succeeded', 'failed', 'partial'] as const;
/** B-15 (revised): the legacy pricing-app export's record kinds and derived statuses. */
export const PRICING_HISTORY_KINDS = ['erf', 'bpr', 'spr'] as const;
export const PRICING_HISTORY_STATUSES = [
  'open',
  'on_hold',
  'accepted',
  'rejected',
  'abandoned',
  'completed',
] as const;
/** Why a CCQ-linked opportunity needs attention: it was closed or deleted in Salesforce. */
export const SF_STATUS_FLAGS = ['closed_won', 'closed_lost', 'deleted'] as const;
export { CLOSURE_OWNER_DEFAULTS, SEGREGATION_DENY } from '@ccq/domain';
/** FB-17 (W13-23): the choice an outcome sits under in the decision dialog. */
export { OUTCOME_GROUPS } from '@ccq/domain';

export const AUDIT_ACTIONS = [
  'view',
  'create',
  'update',
  'stage_change',
  'gate_decision',
  'override_requested',
  'override_approved',
  'override_rejected',
  'override_applied',
  'override_reverted',
  'upload',
  'download',
  'export',
  'config_change',
  'sign_in',
  // MCP-07: one row per tool call or prompt read through the hosted `/mcp` route (entity `mcp_tool`).
  'tool_call',
] as const;

export const VALUE_LIST_KEYS = [
  'product_family',
  'market',
  // FB-12 (F-020, F-073): the sub-market under a market (Melanie Rasche, 2026-11-09); scores strategic fit.
  'sub_market',
  'resin',
  'component',
  'process_type',
  'machine_type',
  'plant',
  'request_class',
  'drawing_status',
  'neck_finish',
  'packaging_type',
  // B-26: the Stage 3 tooling funding model (deck slide 12).
  'tooling_funding_model',
  // FB-02 (F-010): the neck as three lists (Jim Zweifel, A-001); `neck_finish` above is retired.
  'neck_diameter',
  'neck_finish_type',
  'neck_special_feature',
  // FB-02 (F-055, F-023): PCR level and color.
  'pcr_level',
  'color_type',
  // FB-09 (Danielle Leu): the additive pick-list.
  'additive',
  // FB-02 (F-013): component follow-ups.
  'labels_purchased_by',
  'decoration_type',
  // FB-11 (F-080): the intake commercial inputs.
  'requested_payment_terms',
  'price_basis',
  'freight_type',
  // FB-08 (D-029, F-068): tooling payment milestones and mold ownership.
  'tooling_payment_terms',
  'mold_ownership',
  // FB-23 (N18-10): the pack-out method and the pallet type.
  'pack_method',
  'pallet_type',
  // MCP-04 (P0-4): where an assistant took an intake answer from (e-mail, drawing, bid file, …).
  'intake_source_kind',
  // FB-57 (N1210-19): why a stage asked for more time ("I need more time, because …").
  'time_extension_reason',
] as const;

/**
 * MCP-04 (P0-4): why an assistant-filled answer's source was cleared (`intake_field_source.cleared_reason`):
 * a person changed the value, an assistant set it again (with a new source or none), or the draft was
 * discarded.
 */
export const INTAKE_SOURCE_CLEARED_REASONS = ['edited', 'replaced', 'discarded'] as const;
export type IntakeSourceClearedReason = (typeof INTAKE_SOURCE_CLEARED_REASONS)[number];

/** FB-01 (F-030): where a KAM's resubmission resumes after a rework (`gate_outcome_definition.resume_at`). */
export const RESUME_AT = ['origin', 'intake'] as const;

export const REASON_CONTEXTS = [
  'rework',
  'redirect',
  'stop',
  'decline',
  'lost',
  'expired',
  'hold',
  'requote',
  'override',
  // B-13: G5 Awarded's acceptance evidence.
  'awarded',
  // B-26: G6 Stop, commitment not authorized.
  'not_authorized',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export type ValueListKey = (typeof VALUE_LIST_KEYS)[number];
export type ReasonContext = (typeof REASON_CONTEXTS)[number];

/** FB-31 (N19-07): the permissions a payment-terms exception tier may name. */
export { TERMS_EXCEPTION_APPROVER_PERMISSIONS } from '@ccq/domain';
