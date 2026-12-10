/**
 * B-26 (CCQ demo, 10/20, Bailey): the definition shown next to every decision option, so nobody has
 * to guess what Hold or Stop does or where the quote goes. They seed the admin-editable `help_text` of
 * the workflow outcomes (Admin → Workflow) as drafts. Provisional: Bailey supplies the final wording;
 * replacing it is a config edit, not a code change.
 */

/**
 * FB-17 (W13-24, provisional): what Hold is for, on every hold outcome. Zachary Cairns and Bailey Schmitt
 * (walkthrough 2026-11-13): a hold is a pause, not a way to get something fixed.
 */
export const HOLD_HELP =
  'Pause the quote, for example when the customer asks to revisit it in 6 months. To get something fixed, use Send back to… instead.';

/** `gate/outcome` → definition. */
export const OUTCOME_HELP: Record<string, string> = {
  // G1 Qualify & prioritize (Sales leadership, with Marketing and upfront Engineering)
  'G1/advance':
    'Pursue it. The quote goes to the prioritized engineering queue with its priority tier, and the engineering lead is told.',
  'G1/hold': HOLD_HELP,
  'G1/rework':
    'Send it back to the KAM to fix the intake. Say exactly what is missing; the KAM resubmits it.',
  'G1/redirect':
    'Not CCQ work (stock or stock-plus, which are handled in Salesforce; a price inquiry; capital not tied to a quote). It closes as Redirected so it can take its own path.',
  'G1/stop': 'Do not pursue. It closes as Declined, with the reason recorded.',
  'SUBMIT/submit': 'Send the intake to the engineering queue.',
  // G2 Feasible solution? (upfront Engineering lead; the capacity owner signs off)
  'G2/proceed':
    'The solution is feasible: the quote goes to Quoting. Needs the solution fields, capacity evidence, the capacity sign-off and the saved cost estimate (use "No capital or tooling needed" if there is none). When capital is needed, upload the equipment BOM first; Pricing then confirms capital readiness.',
  'G2/proceed_with_risk':
    'Feasible, with a stated risk or condition (say what it is). The quote goes to Quoting and the risk travels with it.',
  'G2/capital_required':
    'Feasible, but capital is needed. Record the budgetary capital estimate (preliminary, includes contingency) and upload the equipment BOM; Pricing then confirms capital readiness before any price is released.',
  'G2/hold': HOLD_HELP,
  'G2/rework':
    'Not enough technical information. It goes back to the KAM to get it from the customer; say exactly what is needed.',
  'G2/redirect':
    'Work an alternative platform or site instead. The quote stays at this stage; the note says what changes.',
  'G2/stop':
    'Not feasible, or not worth pursuing. It closes as Declined, with the reason recorded.',
  // G3 Price approved (the pricing lead). FB-07 (D-001, D-031): costing, then ROI, then price confirmation.
  'G3/submit':
    'The pricing lead confirms the price. The costing model is on file and costing is attested; when someone asked Finance for a payback model, it is on file too. Optionally upload an updated price table; otherwise the price in the models stands. Capital readiness is recorded separately. The quote goes to Final Review.',
  'G3/hold': HOLD_HELP,
  'G3/recost':
    'Rework the cost: the quote stays in Quoting and the cost sheet is redone (the costing attestation is cleared).',
  'G3/rework':
    'Back to Engineering to revisit feasibility (Stage 2). The quote version goes up; earlier decisions stay on record.',
  'G3/rework_kam':
    'Back to the KAM to fix the commercial input (say exactly what is wrong or missing). When the KAM resubmits without a scope change, it comes straight back to Quoting with the same pricer; a scope change sends it through qualification and Engineering again.',
  'G3/redirect':
    'Use another capital model (for example, customer-funded tooling). The quote stays in Quoting; the note says what changes.',
  'G3/stop': 'Not economically viable. It closes as Declined, with the reason recorded.',
  // G4 Release proposition (Commercial approver)
  'G4/approve':
    'Release the offer. The KAM issues the proposal and the validity clock starts. Approving is internal: it does not award the quote.',
  'G4/hold': HOLD_HELP,
  'G4/return':
    'Send it back to the earliest affected gate (Quoting for price, Engineering for scope). The quote version goes up.',
  'G4/decline':
    'Withdraw: the offer is not released. It closes as Declined, with the reason recorded.',
  // G5 Outcome recorded (the KAM records; a sales leader verifies closure)
  'G5/awarded':
    'The customer awarded it (verbal award, PO, LOI or contract). It moves to Commit & Hand Off. Acceptance is not permission to spend.',
  'G5/negotiating':
    'The customer countered within the approved range. Record it and re-issue; the quote stays here. A counter outside the range is a Re-quote.',
  'G5/lost': 'The customer chose someone else or cancelled. It closes as Lost, with the reason.',
  'G5/expired':
    'The validity date passed with no answer. Silence is not a loss: it closes as Expired, separately from Lost.',
  'G5/on_hold': HOLD_HELP,
  'G5/requote':
    'Something changed (scope, volume, resin, terms). It goes back to the affected gate as a new version; nothing is edited silently. Use while the offer is still valid. After it has expired, start a linked re-quote from the closed quote.',
  // G6 Commit & hand off (B-26)
  'G6/advance':
    'The CER is approved (or not required) and the receiving team accepted the hand-off. The quote closes Won with its linked IDs.',
  'G6/hold': HOLD_HELP,
  'G6/requote':
    'Something changed since the quote (scope, volume, resin, site, capacity). It goes back to the affected gate as a new version.',
  'G6/stop':
    'The commitment is not authorized (for example, the CER was not approved). It closes with the reason; escalate to the sponsor.',
};
