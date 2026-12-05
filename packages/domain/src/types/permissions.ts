/** Permission names from the architecture §3.4 matrix. Which roles hold them is data: see policy/matrix.ts. */
export const PERMISSIONS = [
  'quote.create',
  'quote.read',
  'quote.read.commercialFields',
  'gate.G1.decide',
  'engQueue.read',
  'queue.assign',
  'engReview.edit',
  'gate.G2.decide',
  'pricingQueue.read',
  'pricingQueue.assign',
  'quoting.edit',
  'gate.G3.submit',
  // FB-07 (F-083): upload or replace the ROI model in Quoting.
  'roi.upload',
  // FB-21 (N17-21; Ben, 2026-11-18): ask Finance for a payback model, or withdraw the request.
  'payback.request',
  'finalReview.read',
  'gate.G4.decide',
  // FB-08 (F-082, off until A-035): an extra Final Review sign-off (g4_additional_approvals).
  'finalReview.signoff',
  'outcome.record',
  // FB-26 (N17-30): start a linked re-quote of an expired quote (a new quote, linked to the old one).
  'quote.requote',
  'outcome.assignOwner',
  'handoff.edit',
  // FB-36 (N1201-11, provisional): the NPI hand-off lead assigns (or changes) the NPI project engineer
  // (post-award) on an awarded quote; the assignment records the hand-off acceptance.
  'handoff.review',
  // FB-36 (N1201-12, provisional): a CSR lead assigns (or changes) the CSR on an awarded quote.
  'handoff.assignCsr',
  // FB-39 (N1203-13, provisional): set or change the promise date on an awarded quote's hand-off.
  'handoff.promiseDate',
  // FB-20 (F-070): read a quote's offer letters, and generate one after Final Review.
  'offer.read',
  'offer.generate',
  'gate.G6.decide',
  'terms.edit',
  // FB-08 (F-021, D-003 provisional): MOQ and tooling funding are Engineering's.
  'terms.engineering.edit',
  // FB-08 (F-068): the approver confirms the capital terms at Final Review.
  'terms.finalize',
  // FB-08 (T-007): approve or reject a non-standard payment-terms exception.
  'terms.exception.decide',
  // FB-31 (N19-07): the senior tier of terms_exception_routes (Net 60 and above in the provisional seed).
  // "CFO" is the approver Sarah Brennan named; Leadership holds it as a stand-in until a CFO role exists.
  'terms.exception.decide.senior',
  'capitalFlag.edit',
  // FB-16 (W13-15): the capacity evidence rows, separate from the engineer's solution (`engReview.edit`).
  'capacity.edit',
  'capacity.signoff',
  'quote.escalate',
  'override.request',
  'override.approve',
  'override.revert',
  'overrideLog.read',
  'audit.read',
  'attachment.upload',
  'attachment.removeAny',
  'export.csv',
  'analytics.read',
  'config.read',
  'config.manage',
  'feedback.submit',
  'feedback.triage',
  // FB-38 (N1203-10, provisional, behind field_flags_enabled): flag an intake answer for the KAM before
  // a send-back. Who may flag a given quote is the current gate's configured decider (field-flags/).
  'quote.flagField',
  // FB-40 (N1204-01): choose which costing column prices each quote item (in Quoting; after G3 only the
  // pricing lead fills a missing one, behind costing_column_first_choice_after_g3).
  'quoting.chooseCostingColumn',
  // FB-42 (N1204-11): read the payback side of Quoting: the payback request, the payback model files and
  // the payback model's summary. Finance holds it without quote.read.commercialFields.
  'roi.read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
