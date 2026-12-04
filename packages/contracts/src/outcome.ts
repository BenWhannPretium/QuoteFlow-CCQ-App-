import { z } from 'zod';

import { QuoteSfWriteback } from './sf-writeback';

// ── B-13: customer decision, closure, validity, hand-off ─────────────────────────────────────────

export const ValidityState = z.enum(['none', 'valid', 'expiring', 'expired']);
export type ValidityState = z.infer<typeof ValidityState>;

/** The validity countdown: amber at ≤ `warningDays` left, red once expired (US Central calendar). */
export const ValidityStatus = z.object({
  validityUntil: z.string().nullable(),
  /** 0 = last valid day; negative = days since it expired. Null without a validity date. */
  daysLeft: z.number().int().nullable(),
  state: ValidityState,
  /** `validity_warning_days` (provisional 7). */
  warningDays: z.number().int(),
});
export type ValidityStatus = z.infer<typeof ValidityStatus>;

/** The Salesforce stage side by side with the CCQ stage (read only), with a mismatch flag. */
export const SfStageComparison = z.object({
  sfStage: z.string().nullable(),
  ccqStageHint: z.string().nullable(),
  mismatch: z.boolean(),
  reason: z.string().nullable(),
  /** B-06: closed_won | closed_lost | deleted when SF closed or deleted the opportunity. */
  sfStatusFlag: z.string().nullable(),
});
export type SfStageComparison = z.infer<typeof SfStageComparison>;

/** How a closed quote closed (CR-39/40): every field is mandatory to close. */
export const ClosureSummary = z.object({
  outcome: z.string(),
  outcomeLabel: z.string(),
  /** `customer`: decided at Customer Decision (G5). `internal`: a no-go at G1–G4. */
  kind: z.enum(['customer', 'internal']),
  reasonCode: z.string().nullable(),
  reasonLabel: z.string().nullable(),
  closureOwnerId: z.string().nullable(),
  closureOwnerName: z.string().nullable(),
  closedAt: z.string().nullable(),
  /** The closing decision: who recorded it, in which roles, the gate, the note and a named competitor. */
  gateKey: z.string().nullable(),
  decidedByName: z.string().nullable(),
  decidedByRoles: z.array(z.string()),
  note: z.string().nullable(),
  competitor: z.string().nullable(),
});
export type ClosureSummary = z.infer<typeof ClosureSummary>;

export const AcceptanceEvidence = z.enum(['verbal', 'po', 'loi', 'contract']);
export type AcceptanceEvidence = z.infer<typeof AcceptanceEvidence>;

export const CodeLabel = z.object({ code: z.string(), label: z.string() });
export type CodeLabel = z.infer<typeof CodeLabel>;

/** B-26 (G6a): the CER status, per the official CER matrix (TBD). */
export const CerStatus = z.enum(['pending', 'approved', 'not_approved', 'not_required']);
export type CerStatus = z.infer<typeof CerStatus>;

/**
 * The hand-off record (Stage 6, Commit & Hand Off). The CER is a reference only (no integration);
 * B-26: no BPR (it is outside CCQ).
 */
export const HandoffRecord = z.object({
  acceptanceEvidence: AcceptanceEvidence,
  acceptanceEvidenceLabel: z.string(),
  acceptanceDate: z.string().nullable(),
  acceptanceDocumentUrl: z.string().nullable(),
  cerId: z.string().nullable(),
  cerStatus: CerStatus,
  cerApprovedOn: z.string().nullable(),
  receivingRole: z.string().nullable(),
  receivingRoleLabel: z.string().nullable(),
  receivingRoleOther: z.string().nullable(),
  receivingContactName: z.string().nullable(),
  acceptedOn: z.string().nullable(),
  notes: z.string().nullable(),
  completed: z.boolean(),
  completedAt: z.string().nullable(),
  completedByName: z.string().nullable(),
  /** FB-03 (F-064): "Ready for CER development", with who and when. Only exists after the award (G5). */
  cerReady: z.boolean(),
  cerReadyAt: z.string().nullable(),
  cerReadyByName: z.string().nullable(),
  updatedAt: z.string(),
  updatedByName: z.string().nullable(),
  /**
   * FB-39 (N1203-13, provisional): the promise date (`YYYY-MM-DD`), the launch date first committed to
   * the customer after the award, kept apart from the Salesforce close date. Null until set. Absent in
   * responses from before FB-39.
   */
  promiseDate: z.string().nullable().optional(),
});
export type HandoffRecord = z.infer<typeof HandoffRecord>;

/** FB-36: a person the NPI hand-off lead or a CSR lead may assign (active, holding the role). */
export const HandoffPerson = z.object({ id: z.string(), displayName: z.string() });
export type HandoffPerson = z.infer<typeof HandoffPerson>;

/**
 * FB-36 (N1201-11, N1201-12; provisional): one assignment on the hand-off card, the NPI project engineer
 * (post-award) or the CSR. `enabled` is its app setting (`handoff_npi_assignment_enabled`,
 * `handoff_csr_assignment_enabled`, seeded off); while off the card shows nothing of it and the route
 * refuses. `canAssign`: the caller may assign or change it now (the permission on the quote, the setting
 * on, the award recorded). `candidates`: the active users holding the role (PostAward or Csr), listed only
 * for a caller who may assign; a user appears once they have signed in. `help`: the configured help line.
 */
export const HandoffAssignmentPart = z.object({
  enabled: z.boolean(),
  assigneeId: z.string().nullable(),
  assigneeName: z.string().nullable(),
  assignedByName: z.string().nullable(),
  assignedAt: z.string().nullable(),
  canAssign: z.boolean(),
  candidates: z.array(HandoffPerson),
  help: z.string().nullable(),
});
export type HandoffAssignmentPart = z.infer<typeof HandoffAssignmentPart>;

export const HandoffAssignment = z.object({
  npi: HandoffAssignmentPart,
  csr: HandoffAssignmentPart,
});
export type HandoffAssignment = z.infer<typeof HandoffAssignment>;

/** `QuoteDetail.customerDecision`: the Customer Decision header, the closure and the hand-off. */
export const CustomerDecisionDetail = z.object({
  proposalIssuedAt: z.string().nullable(),
  validity: ValidityStatus,
  /** When the daily job flagged the validity as passed (the KAM was told); null otherwise. */
  validityExpiredFlaggedAt: z.string().nullable(),
  sf: SfStageComparison,
  closure: ClosureSummary.nullable(),
  /** In Commit & Hand Off and on Closed – Won quotes; null before anyone records it. */
  handoff: HandoffRecord.nullable(),
  /** The quote is in Commit & Hand Off (or Closed – Won) and the caller holds handoff.edit on it. */
  canEditHandoff: z.boolean(),
  /**
   * FB-39 (N1203-13): the caller may set or change the promise date now (`handoff.promiseDate` on the
   * quote: the KAM on their own, a sales leader, the NPI hand-off lead, an Admin; the hand-off record
   * exists). Absent = no.
   */
  canSetPromiseDate: z.boolean().optional(),
  /** FB-36: the NPI project engineer and CSR assignments (absent from older responses = both off). */
  handoffAssignment: HandoffAssignment.optional(),
  /** B-26: the latest customer response is a counter within range ("In negotiation"). */
  inNegotiation: z.boolean(),
  /** The caller may name a closure owner other than the default (outcome.assignOwner). */
  canAssignClosureOwner: z.boolean(),
  receivingRoles: z.array(CodeLabel),
  /** FB-04 (F-076): outcome key → the Salesforce stage named in the "update the opportunity" reminder. */
  sfStageByOutcome: z.record(z.string(), z.string()),
  /**
   * FB-29: when the write-back is on (live, with a write connection) the reminder says QuoteFlow updates
   * Salesforce and shows the latest write's state; otherwise it keeps asking the KAM. Absent = off.
   */
  sfWriteback: QuoteSfWriteback.optional(),
  acceptanceEvidenceOptions: z.array(CodeLabel),
  /**
   * FB-26 (N17-32): the CER at hand-off. The links are `cer_tool_url` / `cer_template_url` (null while not
   * set); `setLinksHint` is true for an Admin while either is empty. `proof`: the current CER proof file
   * (versioned; null when none). `proofRequired`: `handoff_cer_proof_required` (G6 needs a proof while the
   * CER is Approved). `canUploadProof`: the caller may upload one now (the hand-off is editable).
   */
  cer: z
    .object({
      toolUrl: z.string().nullable(),
      templateUrl: z.string().nullable(),
      setLinksHint: z.boolean(),
      proof: z
        .object({
          id: z.string(),
          fileName: z.string(),
          version: z.number().int().nullable(),
          uploadedAt: z.string(),
          uploadedByName: z.string().nullable(),
        })
        .nullable(),
      proofRequired: z.boolean(),
      canUploadProof: z.boolean(),
    })
    .optional(),
});
export type CustomerDecisionDetail = z.infer<typeof CustomerDecisionDetail>;

const optionalText = (max: number) => z.string().max(max).nullable().optional();
const optionalDate = z.iso.date().nullable().optional();

/** PUT /quotes/:qn/handoff. Only the keys sent change; null clears an optional field. */
export const HandoffBody = z
  .object({
    acceptanceEvidence: AcceptanceEvidence.optional(),
    acceptanceDate: optionalDate,
    acceptanceDocumentUrl: optionalText(2000),
    cerId: optionalText(64),
    cerStatus: CerStatus.optional(),
    cerApprovedOn: optionalDate,
    receivingRole: optionalText(80),
    receivingRoleOther: optionalText(200),
    receivingContactName: optionalText(200),
    acceptedOn: optionalDate,
    notes: optionalText(4000),
    /** The "Hand-off accepted" checkbox (G6b: the receiving team accepted it). */
    complete: z.boolean().optional(),
    /** FB-03 (F-064): the "Ready for CER development" checkbox. Only after G5 Awarded (409 otherwise). */
    cerReady: z.boolean().optional(),
  })
  .strict();
export type HandoffBody = z.infer<typeof HandoffBody>;

export const HandoffResponse = z.object({ customerDecision: CustomerDecisionDetail });

/**
 * FB-36: PUT /quotes/:qn/handoff/npi-engineer (`handoff.review`) and /handoff/csr (`handoff.assignCsr`):
 * assign or change the person. The user must be active and hold PostAward (an NPI project engineer,
 * post-award) or Csr.
 */
export const HandoffAssignBody = z.object({ userId: z.uuid() }).strict();
export type HandoffAssignBody = z.infer<typeof HandoffAssignBody>;

/** FB-39: the longest reason for changing a promise date already set (the domain checks it too). */
export const PROMISE_DATE_REASON_MAX = 500;

/**
 * FB-39 (N1203-13): PUT /quotes/:qn/handoff/promise-date (`handoff.promiseDate`). `promiseDate` null
 * clears it. Changing or clearing a date already set needs `reason`; the first date does not.
 */
export const HandoffPromiseDateBody = z
  .object({
    promiseDate: z.iso.date().nullable(),
    reason: z.string().max(PROMISE_DATE_REASON_MAX).nullable().optional(),
  })
  .strict();
export type HandoffPromiseDateBody = z.infer<typeof HandoffPromiseDateBody>;
export type HandoffResponse = z.infer<typeof HandoffResponse>;

// ── Outcomes report (admin) ──────────────────────────────────────────────────────────────────────

export const OutcomesReport = z.object({
  generatedAt: z.string(),
  outcomes: z.array(
    z.object({
      outcome: z.string(),
      label: z.string(),
      kind: z.enum(['customer', 'internal']),
      count: z.number().int(),
      reasons: z.array(
        z.object({ code: z.string().nullable(), label: z.string(), count: z.number().int() }),
      ),
    }),
  ),
  customer: z.object({
    awarded: z.number().int(),
    lost: z.number().int(),
    expired: z.number().int(),
    /** B-26: awarded, still in Commit & Hand Off (included in `awarded`). */
    commitmentPending: z.number().int(),
    winRate: z.number().nullable(),
  }),
  capture: z.object({
    proposalsIssued: z.number().int(),
    recorded: z.number().int(),
    awaiting: z.number().int(),
    goneDark: z.number().int(),
    rate: z.number().nullable(),
  }),
  incompleteClosures: z.number().int(),
  /** Reason codes are D-15 seeds until approved: true while any closing reason code is provisional. */
  taxonomyProvisional: z.boolean(),
});
export type OutcomesReport = z.infer<typeof OutcomesReport>;

/** Problem `code`s for the B-13 routes. */
export const OUTCOME_PROBLEM_CODES = {
  notFound: 'not_found',
  notPermitted: 'not_permitted',
  rejected: 'handoff_rejected',
} as const;
