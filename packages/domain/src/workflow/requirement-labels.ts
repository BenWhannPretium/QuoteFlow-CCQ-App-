import type { RequiredRule } from '../types/workflow-config';

const fieldsOf = (rule: RequiredRule): string[] =>
  'anyOf' in rule
    ? rule.anyOf.flatMap(fieldsOf)
    : 'allOf' in rule
      ? rule.allOf.flatMap(fieldsOf)
      : [rule.field];

/**
 * DR-engineering-03, DR-kam-sales-leader-03, DR-pricing-finance-02, DR-approver-leadership-admin-03,
 * DR-cross-cutting-07: plain words for every requirement a gate, outcome or intake rule can report, so a
 * user never reads a rule key ("prelim_capital_usd is required", "At least one of: … must equal false").
 *
 * The key is what a failing rule reports as its field (`requirementKey`): a leaf rule's field, or an
 * `anyOf` rule's fields joined by commas. A rule an Admin adds gets plain words by adding its key here;
 * until then the generated text is shown. `seeds.test.ts` fails when a seeded rule has no label.
 * Wording only: which fields are required stays config (`gate_outcome_definition`, `app_setting`).
 */
export const REQUIREMENT_LABELS: Readonly<Record<string, string>> = {
  // Intake (G1 and the intake submit)
  sf_opportunity_id: 'The Salesforce opportunity',
  'customer.name': 'The customer',
  customer_id: 'The customer',
  'ship_to.city': 'The ship-to city',
  'ship_to.state': 'The ship-to state',
  product_family: 'The product family',
  // FB-15 (W13-02): required at intake (provisional, D-006).
  market: 'The market',
  sub_market: 'The sub-market',
  resin: 'The resin',
  est_annual_volume: 'The annual volume',
  'est_annual_volume,est_annual_revenue': 'An annual volume or an annual revenue',
  quote_needed_by: 'The "Quote needed by" date',
  product_needed_by: 'The "Product needed by" date',
  submitted_at: 'The intake, submitted by the KAM',
  // G2 Engineering. FB-16 (W13-12): the process type is derived from the machine type, so the two rules
  // (both still required) read as the one pick the engineer makes; lists show the label once.
  process_type: 'Process & machine type',
  machine_type: 'Process & machine type',
  plant_code: 'Plant / site',
  cavitation: 'Cavitation',
  cycle_time_s: 'Cycle time',
  capacity_evidence: 'At least one capacity evidence row',
  // FB-39 (N1203-12): only the production scheduler signs capacity off.
  capacity_signoff_status: 'Capacity sign-off by the production scheduler',
  // FB-16 (W13-14): only while `pack_out_rule.requireOneOf` is on (seeded off).
  pack_out_units: 'Pack-out: units per bag, per tray or per case (fill in one)',
  // FB-59 (N1210-20): the KAM said the customer accepts several pack-outs; Engineering picks one.
  pack_method_flexible:
    'Pack-out: the customer accepts several, so choose the pack method you will quote',
  capacity_utilization_missing:
    'Utilization after calculated on every capacity row (effectiveness above 0%, cycle time and volume)',
  // FB-17 (W13-22): every G2 Advance needs the figure. FB-45 (N1208-01): the cost lines make it, so saving
  // the cost estimate is what is asked; "No capital or tooling needed" saves it at $0.
  prelim_capital_usd:
    'Save the cost estimate (use "No capital or tooling needed" if there is none)',
  equipment_bom_on_file: 'The equipment BOM uploaded on the Engineering tab',
  'eng_capital_needed,equipment_bom_on_file':
    'The equipment BOM uploaded on the Engineering tab (capital is needed: the budgetary capital estimate is above the threshold)',
  // G3 Quoting
  'pricing_record.price_approved_by': 'Price approver',
  'pricing_record.price_approved_at': 'Price approval date',
  'pricing_record.price_approved_by,pricing_record.price_approved_at,pass_through_eligible':
    'The price approval (approver and date), unless the quote is below the pass-through threshold',
  'pricing_record.costing_completed': 'Costing attested as complete (before the price)',
  'cost_model_on_file,pricing_record.cost_model_requirement':
    'The costing model, uploaded by Pricing on the Quoting tab',
  // Kept for G3 rules stored before FB-21.
  'roi_required,roi_model_on_file': 'The payback model, uploaded by Finance (this quote needs one)',
  // FB-21 (N17-21): only while someone has asked Finance for it.
  'roi_required,payback_received':
    'The payback model from Finance (it was asked for: Finance uploads it, or the request is withdrawn)',
  'pricing_record.capital_readiness': 'Capital readiness',
  // Kept for G3 rules stored before FB-21 (an environment whose rule an Admin edited keeps them).
  'pricing_record.capital_readiness,pricing_record.capital_pending_justification':
    'Capital readiness confirmed, or a justification for going ahead while it is pending',
  'capital_likely,pricing_record.capital_readiness':
    'Capital is flagged likely: confirm capital readiness (not required or pre-approved)',
  // FB-21 (N17-20): "not approved" is a recommendation to stop.
  capital_not_approved:
    'Capital is marked not approved: stop the quote, or change capital readiness',
  // FB-26 (N17-32): only while handoff_cer_proof_required is on.
  cer_proof_ok: 'A CER proof file (the CER is approved): upload it on the hand-off card',
  // G4 Final Review
  terms_checked_at: 'The terms check (tooling commitment, MOQ, payment terms)',
  'g4_terms_check_required,terms_checked_at':
    'The terms check by Sales or Pricing (tooling commitment, MOQ, payment terms)',
  'g4_terms_exception_check_required,terms_exception_open':
    // FB-31 (N19-07): who approves depends on the payment terms (terms_exception_routes).
    'The approval of the payment-terms exception (it is waiting or was rejected: see Commercial terms)',
  'g4_terms_finalized_check_required,terms_finalized_at':
    "The approver's confirmation of the capital terms",
  // FB-25 (N17-26): yes or no, on the Commercial terms tab (the KAM may answer it at intake).
  'g4_tooling_commitment_check_required,terms_tooling_commitment':
    'The customer tooling commitment answered (yes or no, on the Commercial terms tab)',
  // FB-37 (N1203-01): only the date counts, so the words say so.
  'legal_review_required,legal_reviewed_on': 'The date Legal reviewed it (a Legal trigger applies)',
  'legal_review_required,g4_legal_review_check_required,legal_reviewed_on':
    'The date Legal reviewed it (a Legal trigger applies)',
  // FB-41 (N1204-07): not a rule's key. Final Review shows every Commercial-terms blocker as this one
  // line, with how many are left ("… (2 left)"), and a link to the first unanswered required field.
  commercial_terms_required: 'Answer the required questions on the Commercial terms tab',
  // G5 / G6
  accepted_at: 'The date the customer accepted',
  'validity_lapsed,decision_note':
    'A note saying why it is expired now (the proposal is still valid)',
  'handoff_record.cer_status': 'The CER approved, or marked not required',
  'handoff_record.completed_at': 'The receiving team accepted the hand-off',
  // FB-52 (N1210-02): with legal_review_stage = COMMIT_HANDOFF, recorded on the hand-off card.
  'handoff_legal_review_required,legal_reviewed_on':
    'The Legal review (a Legal trigger applies): record it on the hand-off card',
  // Holds (any gate)
  review_date: 'A review date',
  hold_owner_id: 'A hold owner',
};

/** The key a failing rule reports as its field: the leaf's field, or an `anyOf`'s fields joined. */
export function requirementKey(rule: RequiredRule): string {
  return 'field' in rule ? rule.field : fieldsOf(rule).join(',');
}

/** Every key a rule can report (an `allOf` reports each child). */
export function requirementKeys(rule: RequiredRule): string[] {
  return 'allOf' in rule ? rule.allOf.flatMap(requirementKeys) : [requirementKey(rule)];
}

/** Plain words for a requirement key, or undefined when none is registered. */
export const requirementLabel = (key: string): string | undefined => REQUIREMENT_LABELS[key];

/**
 * FB-16 (W13-12): a list of unmet requirements with each plain-words label shown once. Process type and
 * machine type are two rules but one pick ("Process & machine type"), so a list that holds both shows
 * the label a single time. Order is kept; the first of each label wins.
 */
export function uniqueRequirements<T extends { field: string; message: string }>(
  items: readonly T[],
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const label = REQUIREMENT_LABELS[item.field] ?? item.message;
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
}

/**
 * EL-04 / EN-12 (UAT run 1): on a quote with more than one item, a per-item requirement's message
 * starts with the item's name (`evaluateQuoteRules`, `packOutRequirementErrors`: "Item 3 (UAT-B HDPE
 * v3): Cavitation"). The `itemName` shape, at the start of a message only.
 */
const ITEM_PREFIX = /^Item \d+(?: \([^\n]*?\))?: /;

/** The item number a requirement's message names (FB-19), or null for a quote-level requirement. */
export function requirementItemNo(item: { message: string }): number | null {
  const match = ITEM_PREFIX.exec(item.message);
  return match ? Number(/^Item (\d+)/.exec(match[0])![1]) : null;
}

/**
 * The plain words for one unmet requirement, keeping the item it belongs to: "Item 3 (UAT-B HDPE
 * v3): Process & machine type" on a multi-item quote, "Process & machine type" otherwise. A key with
 * no registered label shows the message as the rule wrote it (already item-prefixed).
 */
export function requirementText(item: { field?: string | undefined; message: string }): string {
  const label = item.field ? REQUIREMENT_LABELS[item.field] : undefined;
  if (!label) return item.message;
  const prefix = ITEM_PREFIX.exec(item.message)?.[0] ?? '';
  return `${prefix}${label}`;
}

/**
 * EL-04 / EN-12: a "Still needed" list as lines to show. Each line names its item on a multi-item
 * quote; lines without an item's name come first, then each item's lines in item order. Within each
 * group the rules' order is kept, and a line shows once by its full text, item name included (FB-16
 * W13-12: "Process & machine type" is two rules but one pick, per item). This function does not make a
 * line quote-level: the rule evaluation does. FB-43 (N1204-18): `evaluateQuoteRules` reports the
 * equipment BOM rule once for the quote, unprefixed (`ruleIsQuoteOnce`), so its line shows once.
 */
export function requirementLines(
  items: readonly { field?: string | undefined; message: string }[],
): string[] {
  const seen = new Set<string>();
  const lines: { text: string; itemNo: number; order: number }[] = [];
  items.forEach((item, order) => {
    const text = requirementText(item);
    if (seen.has(text)) return;
    seen.add(text);
    lines.push({ text, itemNo: requirementItemNo(item) ?? 0, order });
  });
  return lines.sort((a, b) => a.itemNo - b.itemNo || a.order - b.order).map((l) => l.text);
}
