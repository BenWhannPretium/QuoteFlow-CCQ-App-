import type { Permission } from '../types/permissions';
import { HANDOFF_READ_STAGE_KEYS } from '../types/roles';
import type { Role } from '../types/roles';

/**
 * Narrows a grant to a subset of resources.
 * - own: the resource's kamUserId must be the actor
 * - assigned: the resource's assignedEngineerId must be the actor
 * - assignedScheduler: the resource's assignedSchedulerId must be the actor (FB-16)
 * - assignedPricer: the resource's assignedPricerId must be the actor (FB-21)
 * - fields: the resource's overrideField must be one of the listed fields
 * - stages: the resource's stageKey must be one of the listed stages
 */
export type Qualifier =
  | { kind: 'own' }
  | { kind: 'assigned' }
  | { kind: 'assignedScheduler' }
  | { kind: 'assignedPricer' }
  | { kind: 'fields'; fields: readonly string[] }
  | { kind: 'stages'; stageKeys: readonly string[] };

export type Grant = true | Qualifier;

const own: Qualifier = { kind: 'own' };
const assigned: Qualifier = { kind: 'assigned' };
const assignedScheduler: Qualifier = { kind: 'assignedScheduler' };
const assignedPricer: Qualifier = { kind: 'assignedPricer' };
/** FB-35 (provisional): from the award on, Commit & Hand Off and Closed – Won (`HANDOFF_READ_STAGE_KEYS`). */
const handoffStages: Qualifier = { kind: 'stages', stageKeys: HANDOFF_READ_STAGE_KEYS };

/**
 * Architecture §3.4 as data. Seeded into `role_permission` (B-03), but route checks read this file, so
 * changing who approves is a one-line change here plus a re-seed (B-19 note: the table becomes the
 * control only after a security decision).
 * The G1 decider (D-06), override approver and G4 approver (D-10) are open decisions: all provisional.
 *
 * Reading notes:
 * - `engReview.edit (assigned)`: the EngLead owns the queue and is unrestricted; the Engineer is limited to assigned quotes.
 * - `override.approve ✔ (priority, queue)` for EngLead: limited to the priority_tier and queue_position fields.
 * - FB-35 (N1201-13, provisional): the hand-off roles (`HANDOFF_ROLES`: PostAward, the NPI project
 *   engineer (post-award); NpiLead; CsrLead; Csr) read a quote and its offer letters from the award on
 *   (Commit & Hand Off and Closed – Won) and every figure on it (rule 2), and edit nothing. Left out on
 *   purpose until someone asks: queues, export.csv, analytics.read, attachment.upload, feedback.submit.
 *   FB-36: NpiLead assigns the NPI project engineer (`handoff.review`) and CsrLead the CSR
 *   (`handoff.assignCsr`), each behind its own app setting (seeded off).
 * - FB-42 (N1204-14, provisional): ProductEngineer, a product engineer (post-award), is a hand-off role
 *   with exactly PostAward's read rights and no write permission.
 * - FB-42 (N1204-11; Ben, 2026-12-04, from Bailey Schmitt's ask): Finance uploads the payback model and
 *   sees nothing commercial. It holds `quote.read`, `roi.upload` and `roi.read`, and not
 *   `quote.read.commercialFields` or `offer.read` (CLAUDE.md rule 2's one exception).
 * - FB-16 (W13-15, D-008 open, provisional): the ProductionScheduler reads quotes and the engineering
 *   queue, and edits the capacity rows and signs capacity off on the quotes they are assigned to as
 *   scheduler (`assignedScheduler`). They cannot edit the engineer's solution, pack-out or two-step fields.
 */
export const PERMISSION_MATRIX: Readonly<
  Record<Permission, Readonly<Partial<Record<Role, Grant>>>>
> = {
  'quote.create': { KAM: true, SalesLeader: true, Admin: true },
  'quote.read': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Engineer: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
    // FB-07 (F-083): Finance reads quotes (to take the costing model's assumptions) and nothing else.
    // FB-42 (N1204-11): with every figure redacted (no quote.read.commercialFields).
    Finance: true,
    // FB-16 (W13-15): the production scheduler reads quotes (RLS narrows an owner scope to their own).
    ProductionScheduler: true,
    // FB-35 (N1201-13, provisional): the hand-off roles read a quote from the award on (Commit & Hand Off
    // and Closed – Won), not earlier. PostAward read Closed – Won only until FB-35.
    PostAward: handoffStages,
    NpiLead: handoffStages,
    CsrLead: handoffStages,
    Csr: handoffStages,
    // FB-42 (N1204-14, provisional): the product engineer (post-award), as PostAward.
    ProductEngineer: handoffStages,
  },
  // 2026-10-30 (Ben): every role that reads a quote sees its pricing, margin and capital figures.
  // No role may enter data it then cannot see (an Engineer's preliminary capital and capacity
  // figures were write-only). The redaction machinery stays, now a no-op for every role.
  'quote.read.commercialFields': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Engineer: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
    // FB-42 (N1204-11; Ben, 2026-12-04): Finance no longer holds it. It uploads the payback model and
    // reads the payback side (`roi.read`), nothing commercial: the redaction strips every figure for it.
    // FB-16: rule 2. The scheduler enters capacity figures, so reads every figure on the quote.
    ProductionScheduler: true,
    PostAward: true,
    // FB-35: rule 2. Every role that reads a quote sees every figure on it.
    NpiLead: true,
    CsrLead: true,
    Csr: true,
    // FB-42 (N1204-14): as PostAward.
    ProductEngineer: true,
  },
  'gate.G1.decide': { SalesLeader: true },
  // B-10: the engineering queue page. EngLead owns it, an Engineer sees it read-only next to their
  // assignments, Leadership reads it, Admin holds queue.assign. FB-16: the production scheduler sees it
  // read-only next to their capacity requests, as an Engineer does.
  'engQueue.read': {
    EngLead: true,
    Engineer: true,
    ProductionScheduler: true,
    Leadership: true,
    Admin: true,
  },
  'queue.assign': { EngLead: true, Admin: true },
  'engReview.edit': { EngLead: true, Engineer: assigned },
  'gate.G2.decide': { EngLead: true },
  // B-11: the pricing queue page. Pricing works it, Leadership reads it, Admin reads it like the
  // engineering queue. Everyone on it holds quote.read.commercialFields.
  'pricingQueue.read': { Pricing: true, PricingLead: true, Leadership: true, Admin: true },
  // B-26: the pricing lead assigns Quoting work to a pricer, like `queue.assign` for engineering.
  'pricingQueue.assign': { PricingLead: true, Admin: true },
  'quoting.edit': { Pricing: true, PricingLead: true },
  // 2026-10-30 (Ben): mirrors G2. The pricer submits their part to the pricing lead (lead review),
  // and the lead decides G3, as only the EngLead decides G2.
  'gate.G3.submit': { PricingLead: true },
  // FB-07 (D-001, F-083): the ROI model (Quoting step 2) is Finance's (Stacy Slocum), an input and not
  // an approval. Admin may upload it for support. The PricingLead may upload it too, so a quote is not
  // stuck while Finance has no QuoteFlow user (the CCQ.Finance app role and group are IT's, A-032).
  // Provisional (recorded in 04 §2a): remove the PricingLead line once Finance is provisioned, if
  // Pricing and Finance agree. Pricing and the pricing lead read the ROI like every quote reader.
  'roi.upload': { Finance: true, PricingLead: true, Admin: true },
  // FB-21 (N17-21; Ben, 2026-11-18): a payback model only when someone asks Finance for one. The pricing
  // lead may ask on any quote; a pricer only on a quote assigned to them. Provisional.
  'payback.request': { PricingLead: true, Pricing: assignedPricer },
  // FB-42 (N1204-11; Ben, 2026-12-04): the payback side of Quoting: the payback request, the payback
  // model files and the payback model's summary. Finance, so it reads back what it uploads (rule 2: never
  // write what you cannot read), and every role that holds quote.read.commercialFields, so nobody loses
  // anything. Scoped like every read: the quote must be readable (the hand-off roles from the award on).
  'roi.read': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Engineer: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
    Finance: true,
    ProductionScheduler: true,
    PostAward: true,
    NpiLead: true,
    CsrLead: true,
    Csr: true,
    ProductEngineer: true,
  },
  // B-12: the Final Review queue (Approvals → Final Review). The Approver works it, Leadership reads
  // it, Admin reads it like the other queues. Everyone on it holds quote.read.commercialFields.
  'finalReview.read': { Approver: true, Leadership: true, Admin: true },
  'gate.G4.decide': { Approver: true },
  // FB-08 (F-082, D-002, A-035 open): the extra sign-offs a rule in app_setting g4_additional_approvals
  // asks for (proposal: the sales leader, then leadership, when the customer funds capital). The rule
  // is seeded off; the setting names which of these roles signs which step. Provisional.
  'finalReview.signoff': { SalesLeader: true, Leadership: true },
  'outcome.record': { KAM: own, SalesLeader: true },
  // FB-26 (N17-30): a linked re-quote of an expired quote: the KAM on their own quotes, a sales leader on
  // any they read (the same people who record the customer outcome). Provisional.
  'quote.requote': { KAM: own, SalesLeader: true },
  // B-13 (CR-39, D-15): the closure owner defaults to the quote's KAM; a sales leader, who is
  // accountable for closure, may name someone else (themselves, or another KAM).
  'outcome.assignOwner': { SalesLeader: true },
  // B-13: the minimal Awarded hand-off record (Stage 6). KAM on their own quotes, SalesLeader, Admin.
  'handoff.edit': { KAM: own, SalesLeader: true, Admin: true },
  // FB-36 (N1201-11, N1201-12; provisional, behind handoff_npi_assignment_enabled and
  // handoff_csr_assignment_enabled, both seeded off): the NPI hand-off lead assigns the NPI project
  // engineer (post-award) and a CSR lead assigns the CSR, on quotes from the award on. Admin holds both,
  // unrestricted, only so a quote is never stuck while nobody holds the new roles; Admin is not a
  // reviewer and is not notified at the award.
  'handoff.review': { NpiLead: handoffStages, Admin: true },
  'handoff.assignCsr': { CsrLead: handoffStages, Admin: true },
  // FB-39 (N1203-13; Danielle Leu, Bailey Schmitt; provisional: who enters it is not settled): the promise
  // date on the hand-off, the launch date first committed after the award. The KAM on their own quotes, a
  // sales leader and an Admin (who edit the hand-off), and the NPI hand-off lead: a deliberate exception to
  // FB-35's "the hand-off roles edit nothing", as FB-36's handoff.review is; the date belongs to the same
  // review. No other post-award role. The quote must be awarded (checked with the hand-off record).
  'handoff.promiseDate': { KAM: own, SalesLeader: true, NpiLead: handoffStages, Admin: true },
  // FB-20 (F-070): the offer letter. Every role that reads the quote sees its letters (rule 2: they
  // print price, molds and change parts, which every reader already sees). Generating one is the
  // KAM's on their own quotes, a sales leader's, Pricing's and the Admin's. Provisional: Bailey
  // Schmitt to confirm (04 §2a).
  'offer.read': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Engineer: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
    // FB-42 (N1204-11): not Finance. It was granted only because every quote reader read the letters
    // (rule 2); nothing Finance does needs a letter, and a letter prints the customer's piece prices.
    ProductionScheduler: true,
    // FB-35: the hand-off roles read the letters of the quotes they read (from the award on).
    PostAward: handoffStages,
    NpiLead: handoffStages,
    CsrLead: handoffStages,
    Csr: handoffStages,
    // FB-42 (N1204-14): as PostAward.
    ProductEngineer: handoffStages,
  },
  'offer.generate': { KAM: own, SalesLeader: true, Pricing: true, PricingLead: true, Admin: true },
  // B-26: G6 Commit & Hand Off (Stage 6). The KAM records it on their own quotes, a sales leader on any
  // (CER approvers and the receiving team are outside CCQ; their decisions are recorded as references).
  'gate.G6.decide': { KAM: own, SalesLeader: true },
  // B-26: the commercial terms (tooling funding model, MOQ, payment terms) and the Legal review record.
  // FB-08 (F-021, D-003 provisional): payment terms, tooling payment milestones, the terms check and the
  // Legal review, and the capital terms as a pre-fill. MOQ and tooling funding moved to Engineering.
  'terms.edit': { KAM: own, SalesLeader: true, Pricing: true, PricingLead: true },
  // FB-08 (F-021, D-003's recommendation, provisional): MOQ and tooling funding. The KAM still answers
  // funding at intake (FB-11).
  'terms.engineering.edit': { EngLead: true, Engineer: assigned },
  // FB-08 (F-068, V-054): the approver edits and confirms the capital terms on the Final Review screen,
  // while the quote is in Final Review. Locked with the other terms at G4 Approve.
  'terms.finalize': { Approver: { kind: 'stages', stageKeys: ['FINAL_REVIEW'] } },
  // FB-08 (T-007, D-003 provisional): the pricing lead (Gemma Cebolla, or the designee given the
  // PricingLead role) approves or rejects a non-standard payment-terms exception, with a rationale.
  'terms.exception.decide': { PricingLead: true },
  // FB-31 (N19-07, provisional): the senior tier of app_setting terms_exception_routes. Sarah Brennan said
  // the CFO approves Net 60 and above, with formal documentation. There is no CFO role (roles come from
  // Entra groups: adding one is IT's work and Ben's call), so Leadership, the closest existing role, is
  // the stand-in. Replacing it is this line plus the role_permission row once the right role exists.
  'terms.exception.decide.senior': { Leadership: true },
  // B-26: the early "capital likely" flag (slide 9 "Aware"): Sales or upfront Engineering sets it.
  'capitalFlag.edit': {
    KAM: own,
    SalesLeader: true,
    EngLead: true,
    Engineer: assigned,
    Pricing: true,
    PricingLead: true,
  },
  // FB-16 (W13-15, D-008 open, provisional): the capacity evidence rows. The EngLead, the assigned
  // Engineer (as before, when the rows sat behind `engReview.edit`) and the production scheduler
  // assigned to the quote. The capacity routes no longer depend on `engReview.edit`.
  'capacity.edit': { EngLead: true, Engineer: assigned, ProductionScheduler: assignedScheduler },
  // B-26: the capacity owner's G2 sign-off (owner TBD, D-07 / D-008; provisional). FB-16: the production
  // scheduler assigned to the quote signs it off or blocks it. FB-39 (N1203-12, Dec 2 wrap-up; Sarah
  // Brennan raised it at the demo): only the scheduler. The EngLead no longer signs it, on the Engineering
  // tab or inside "Decide feasibility"; with no scheduler assigned, the lead assigns one (queue.assign).
  'capacity.signoff': { ProductionScheduler: assignedScheduler },
  // B-26: raise an escalation on a quote (routed by app_setting `escalation_routes`).
  'quote.escalate': {
    KAM: own,
    SalesLeader: true,
    EngLead: true,
    Engineer: assigned,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Admin: true,
  },
  'override.request': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Pricing: true,
    PricingLead: true,
  },
  'override.approve': {
    SalesLeader: true,
    EngLead: { kind: 'fields', fields: ['priority_tier', 'queue_position'] },
    Admin: true,
  },
  'override.revert': { SalesLeader: true, EngLead: true, Admin: true },
  'overrideLog.read': { Leadership: true, Admin: true },
  // B-09: the usage audit viewer and adoption report ("config.manage + Leadership read").
  'audit.read': { Leadership: true, Admin: true },
  'attachment.upload': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Engineer: true,
    Pricing: true,
    PricingLead: true,
  },
  // B-16: soft-delete any file. An uploader may remove their own within attachment_settings'
  // uploaderRemoveHours (domain attachmentRemoval); this grant is for everyone else's.
  'attachment.removeAny': { Admin: true },
  'export.csv': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
  },
  'analytics.read': {
    SalesLeader: true,
    EngLead: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
  },
  // B-19: the admin configuration console. Leadership reads every screen; only Admin changes config.
  'config.read': { Leadership: true, Admin: true },
  'config.manage': { Admin: true },
  // B-23: the in-app "Report an issue" button (every MVP role; not the hand-off roles, FB-35) and the
  // Admin → Feedback triage page. Reports can hold screenshots of commercial figures, so triage is
  // Admin only.
  'feedback.submit': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    Engineer: true,
    Pricing: true,
    PricingLead: true,
    Approver: true,
    Leadership: true,
    Admin: true,
  },
  'feedback.triage': { Admin: true },
  // FB-38 (N1203-10; Ben Whann, Bailey Schmitt, 2026-12-02; provisional, behind `field_flags_enabled`,
  // seeded off): flag an intake answer for the KAM. This line is only the outer bound: the roles that
  // hold a gate's decider permission in this matrix (any `gate.*` grant; can.test.ts keeps the two in
  // step). Who may flag a given quote is decided by `canFlagField` (field-flags/) from the same facts as
  // the send-back itself: the gate of the quote's stage, its configured decider permission
  // (`gate_definition.decider_permission`), its segregation rules, and an active outcome that sends the
  // quote back to the KAM. So in the seed it is the sales leader at G1, the engineering lead at G2 and
  // the pricing lead at G3, and a change to the gate config moves it too.
  'quote.flagField': {
    KAM: true,
    SalesLeader: true,
    EngLead: true,
    PricingLead: true,
    Approver: true,
  },
  // FB-40 (N1204-01; provisional): which costing column prices each quote item. The pricer (as
  // quoting.edit), the pricing lead and Admin, while the quote is in Quoting. After G3 only the pricing
  // lead, and only a first choice for an item with none (planCostingColumnChoice, model-summary/).
  'quoting.chooseCostingColumn': { Pricing: true, PricingLead: true, Admin: true },
};

/** The roles that hold a permission, ignoring qualifiers. */
export function rolesWithPermission(permission: Permission): Role[] {
  return Object.keys(PERMISSION_MATRIX[permission]) as Role[];
}
