import { z } from 'zod';

import { LeadReviewView } from './lead-review';
import { SectionLockView } from './problem';

// B-11: no imports from quotes.ts here; QuoteDetail embeds QuotingDetail and the queue item extends
// QuoteSummary in pricing-queue.ts.

// ── Quoting tab (on quote detail) ────────────────────────────────────────────────────────────────

export const CapitalReadiness = z.enum(['not_required', 'pending', 'pre_approved', 'not_approved']);
export type CapitalReadiness = z.infer<typeof CapitalReadiness>;

const note = z.string().trim().max(4000).nullable();
const ref = z.string().trim().max(40);

/**
 * PUT /api/v1/quotes/:quoteNumber/pricing-record. Only the keys sent change; null clears a field.
 * There is no price figure anywhere: CCQ records the approval as a decision (DEC-23, PRD §9).
 */
export const PricingRecordBody = z
  .object({
    /** The price approver: an active Pricing user (defaults to the caller in the UI). */
    approvedBy: z.uuid().nullable(),
    /** When the price was approved. Omitted with an approver = now. */
    approvedAt: z.iso.datetime({ offset: true }).nullable(),
    /** e.g. resin index month, FOB terms. */
    pricingBasisNote: note,
    /** The approved negotiation range, as words (guardrails are D-10, open). */
    approvedRangeNote: note,
    /** B-26: legacy ERF numbers, a transition-only reference (no gate needs them; no BPR). */
    erfRefs: z.array(ref).max(20),
    /** CR-25 costing-before-pricing checkpoint: an attestation only (costing stays in Excel). */
    costingCompleted: z.boolean(),
    /**
     * FB-53 (N1210-06): Pricing's markup on customer-funded tooling, 0 to 100 % (two decimals; the domain
     * checks the decimals). null clears it (Engineering's note, else the default applies).
     */
    toolingMarkupPct: z.number().min(0).max(100).nullable(),
  })
  .partial()
  .strict();
export type PricingRecordBody = z.infer<typeof PricingRecordBody>;

/** PUT /api/v1/quotes/:quoteNumber/capital-readiness. */
export const CapitalReadinessBody = z
  .object({
    capitalReadiness: CapitalReadiness,
    /** Capital expenditure request id (Apex), optional. */
    cerReference: z.string().trim().max(40).nullable().optional(),
    capitalNotes: note.optional(),
    /** FB-21: an optional note on pending capital (pending is normal before award; never required). */
    capitalPendingJustification: note.optional(),
  })
  .strict();
export type CapitalReadinessBody = z.infer<typeof CapitalReadinessBody>;

/** FB-21 (N17-21): POST /api/v1/quotes/:quoteNumber/quoting/payback-request. */
export const PaybackRequestBody = z
  .object({
    /** Optional, shown to Finance. */
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type PaybackRequestBody = z.infer<typeof PaybackRequestBody>;

/** FB-21: POST /api/v1/quotes/:quoteNumber/quoting/payback-request/withdraw. */
export const PaybackWithdrawBody = z
  .object({
    /** Required: why Finance can stop. */
    reason: z.string().trim().min(1).max(200),
  })
  .strict();
export type PaybackWithdrawBody = z.infer<typeof PaybackWithdrawBody>;

export const QuotingWarning = z.object({ code: z.string(), message: z.string() });
export type QuotingWarning = z.infer<typeof QuotingWarning>;

/** One version's pricing record. Commercial: only roles with quote.read.commercialFields get it. */
export const PricingRecordView = z.object({
  quoteVersion: z.number().int(),
  priceApprovedBy: z.string().nullable(),
  priceApprovedByName: z.string().nullable(),
  priceApprovedAt: z.string().nullable(),
  pricingBasisNote: z.string().nullable(),
  approvedRangeNote: z.string().nullable(),
  /** B-26: legacy ERF numbers (transition only). */
  erfRefs: z.array(z.string()),
  costingCompleted: z.boolean(),
  costingAttestedByName: z.string().nullable(),
  costingAttestedAt: z.string().nullable(),
  capitalReadiness: CapitalReadiness.nullable(),
  cerReference: z.string().nullable(),
  capitalNotes: z.string().nullable(),
  capitalPendingJustification: z.string().nullable(),
  /** FB-53: Pricing's tooling markup (null = not set). Commercial: under `pricing_record`. */
  toolingMarkupPct: z.number().nullable(),
  /** What the G3 decider and Final Review are warned about. */
  warnings: z.array(QuotingWarning),
  updatedAt: z.string().nullable(),
});
export type PricingRecordView = z.infer<typeof PricingRecordView>;

/**
 * The non-commercial approval status every quote reader sees: "Price approved ✓ on <date> by <name>".
 * It describes the current version.
 */
export const PriceApprovalStatus = z.object({
  approved: z.boolean(),
  approvedAt: z.string().nullable(),
  approvedByName: z.string().nullable(),
  quoteVersion: z.number().int(),
});
export type PriceApprovalStatus = z.infer<typeof PriceApprovalStatus>;

export const PricingRefFormatView = z.object({
  label: z.string(),
  pattern: z.string(),
  example: z.string(),
});

// ── FB-07 (D-001): costing, then ROI, then price approved, as steps inside Quoting ─────────────────

/** The current version of one Quoting model (file, version, uploader and date; never a figure). */
export const ModelFileView = z.object({
  id: z.uuid(),
  kind: z.enum(['cost_model', 'roi_model', 'price_table']),
  version: z.number().int(),
  fileName: z.string(),
  uploadedById: z.string(),
  uploadedByName: z.string().nullable(),
  uploadedAt: z.string(),
  /** False for metadata-only rows (synthetic data): nothing to download. */
  available: z.boolean(),
  /** How many versions are on file (removed uploads excluded). */
  versions: z.number().int(),
});
export type ModelFileView = z.infer<typeof ModelFileView>;

/** done · waiting (this step is next) · blocked (an earlier step first) · not_required (ROI only). */
/** FB-21: `not_requested` = nobody asked Finance for a payback model (payback step only). */
export const QuotingStepStatus = z.enum(['done', 'waiting', 'blocked', 'not_requested']);
export type QuotingStepStatus = z.infer<typeof QuotingStepStatus>;

export const QuotingStepsView = z.object({
  /** The step waiting on someone, or `done` once the price is approved. */
  current: z.enum(['costing', 'roi', 'price', 'done']),
  costing: z.object({
    status: QuotingStepStatus,
    model: ModelFileView.nullable(),
    attested: z.boolean(),
    attestedByName: z.string().nullable(),
    attestedAt: z.string().nullable(),
    /** Grandfathered (in Quoting before FB-07): "no model on file" instead of a block. */
    noModelOnFile: z.boolean(),
    /** The caller may upload a new costing model now (Pricing, in Quoting, unlocked). */
    canUpload: z.boolean(),
    /**
     * FB-42 (N1204-11): a costing model is on file but the caller may not open it (`model` is null): Finance
     * while `finance_reads_costing_workbook` is off.
     */
    modelHidden: z.boolean(),
    /** FB-42: the caller may see the costing model's summary figures (quote.read.commercialFields). */
    summaryVisible: z.boolean(),
  }),
  roi: z.object({
    status: QuotingStepStatus,
    /** FB-21: G3 needs a payback model (someone asked Finance and did not withdraw). */
    required: z.boolean(),
    /** FB-21: why `roi_required_when` suggests one, in words (a hint, not a requirement). */
    reasons: z.array(z.string()),
    /** FB-21: "Finance's payback model may be useful here: …", or null. */
    hint: z.string().nullable(),
    /** FB-21: the step's words while nobody has asked ("Not requested. …"), else null. */
    notRequiredText: z.string().nullable(),
    /** FB-21 (N17-21): the request on this version. */
    request: z.object({
      status: z.enum(['none', 'open', 'received', 'withdrawn']),
      requestedByName: z.string().nullable(),
      requestedAt: z.string().nullable(),
      note: z.string().nullable(),
      withdrawnByName: z.string().nullable(),
      withdrawnAt: z.string().nullable(),
      withdrawReason: z.string().nullable(),
    }),
    /** The caller may ask Finance now (`payback.request`, costing model on file, none open). */
    canRequest: z.boolean(),
    /** The caller may withdraw the open request. */
    canWithdraw: z.boolean(),
    /** How many active users hold the Finance role (0: a request reaches nobody). */
    financeUsers: z.number().int(),
    model: ModelFileView.nullable(),
    /** The ROI was uploaded before the current costing model (Finance may need to rebuild it). */
    olderThanCostModel: z.boolean(),
    /** The caller may upload a new ROI model now (Finance, or the fallbacks). */
    canUpload: z.boolean(),
  }),
  price: z.object({
    status: QuotingStepStatus,
    /** G3 "Advance – price approved": who and when (null until decided). */
    confirmedByName: z.string().nullable(),
    confirmedAt: z.string().nullable(),
    /** The optional updated price table; without one the price in the models stands. */
    priceTable: ModelFileView.nullable(),
    canUploadPriceTable: z.boolean(),
    /** FB-42 (N1204-11): the price table is not shown to the caller (Finance); `priceTable` is null. */
    priceTableHidden: z.boolean(),
  }),
});
export type QuotingStepsView = z.infer<typeof QuotingStepsView>;

/** The Quoting tab of a quote. Included in `QuoteDetail.quoting`. */
export const QuotingDetail = z.object({
  /** The quote is in Quoting now. */
  inQuoting: z.boolean(),
  approval: PriceApprovalStatus,
  /** Engineering's latest feasibility outcome (G2), not commercial. */
  g2: z
    .object({
      outcomeKey: z.string(),
      outcomeLabel: z.string(),
      decidedAt: z.string(),
      decidedByName: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  /**
   * FB-17 (W13-22): Engineering says capital is needed: the preliminary capital is above
   * `capital_needed_above_usd`, or the quote was decided "Advance – capital required" before that
   * outcome was switched off. Capital readiness then cannot be "Not required". Not a figure.
   */
  capitalNeeded: z.boolean(),
  /** The current version's record; absent for roles without commercial access. */
  pricingRecord: PricingRecordView.nullable().optional(),
  /** Prior versions' records (history, newest first); absent for roles without commercial access. */
  pricingRecords: z.array(PricingRecordView).optional(),
  /** Commercial details were withheld from this response. */
  commercialRedacted: z.boolean(),
  canEdit: z.boolean(),
  /** FB-01 (F-001): read-only after G3 is decided, until a send-back reopens it. */
  lock: SectionLockView,
  /** The pricer the pricing lead assigned (B-26), like the Engineering tab's assigned engineer. */
  assignedPricerId: z.string().nullable(),
  assignedPricerName: z.string().nullable(),
  pricerAssignedAt: z.string().nullable(),
  /** The caller may assign or reassign the pricer here (in Quoting, `pricingQueue.assign`). */
  canAssign: z.boolean(),
  /** Lead review: the pricer's submission to the pricing lead. */
  leadReview: LeadReviewView,
  /** The price-approver picker (empty unless canEdit). */
  pricingUsers: z.array(z.object({ id: z.string(), displayName: z.string() })),
  /** Format hint for the legacy ERF numbers (app_setting `pricing_ref_formats`). */
  refFormats: z.object({ erf: PricingRefFormatView }),
  /** FB-07 (D-001): costing → ROI → price approved, each with who and when. Every reader sees it. */
  steps: QuotingStepsView,
});
export type QuotingDetail = z.infer<typeof QuotingDetail>;

export const PRICING_PROBLEM_CODES = {
  notFound: 'not_found',
  notPermitted: 'not_permitted',
  rejected: 'pricing_change_rejected',
  conflict: 'pricing_conflict',
} as const;
