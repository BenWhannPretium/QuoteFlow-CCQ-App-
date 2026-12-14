import { z } from 'zod';

import { formatCapitalUsd, type CapitalNeed } from '../engineering/capital-needed';
import { DomainError } from '../errors';
import type { QuotingWarning } from '../pricing/record';

/**
 * FB-41 (N1204-04, Dec 4 sync): the warning codes the Final Review screen can show, in the
 * order they are listed: the open checks that do not block (`g4CheckWarnings`), the review's own
 * (`reviewWarnings`), the quoting warnings (`quotingWarnings`) and the intake's qualification screens.
 * `final_review_hidden_warnings` may name only these.
 */
export const FINAL_REVIEW_WARNING_CODES = [
  'TERMS_NOT_CHECKED',
  'LEGAL_REVIEW_NOT_RECORDED',
  'TERMS_EXCEPTION_OPEN',
  'CAPITAL_TERMS_NOT_FINALIZED',
  'TOOLING_COMMITMENT_NOT_ANSWERED',
  'PRICE_NOT_APPROVED',
  'G2_CAPITAL_REQUIRED',
  'G2_PROCEED_WITH_RISK',
  'CAPACITY_EVIDENCE_MISSING',
  'TIER_APPROVER_REQUIRED',
  'CAPITAL_PENDING',
  'CAPITAL_NOT_APPROVED',
  'COSTING_NOT_ATTESTED',
  'NO_COST_MODEL_ON_FILE',
  'BELOW_PLATFORM_MINIMUM',
  'VOLUME_PLACEHOLDER',
  // FB-54 (N1210-05): the offer letter's price is below Pricing's floor (only while the price check is on).
  'PRICE_BELOW_FLOOR',
] as const;
export type FinalReviewWarningCode = (typeof FINAL_REVIEW_WARNING_CODES)[number];

/**
 * FB-41 (N1204-04), seed (provisional until Bailey Schmitt confirms): the three warnings dropped from Final
 * Review at the Dec 4 sync.
 * - `TERMS_NOT_CHECKED`: Final Review is where the terms are being checked.
 * - `G2_CAPITAL_REQUIRED`: a CCQ request always needs capital.
 * - `CAPITAL_PENDING`: pending is normal before award.
 *
 * A hidden warning is not shown on Final Review, not re-run, recorded or acknowledged at the G4 decision,
 * and not counted. It still shows wherever else it shows (the Quoting tab's capital readiness, the G3
 * decision's record). The rule that raises it stays in code, so a warning can come back, with a rule that
 * gives it context (for example capital above a set amount), by taking its code out of the list.
 */
export const FINAL_REVIEW_HIDDEN_WARNINGS_SEED: FinalReviewWarningCode[] = [
  'TERMS_NOT_CHECKED',
  'G2_CAPITAL_REQUIRED',
  'CAPITAL_PENDING',
];

/** `app_setting.final_review_hidden_warnings`. Unset = the seed; malformed = INVALID_CONFIG. */
export function parseFinalReviewHiddenWarnings(input: unknown): FinalReviewWarningCode[] {
  if (input === undefined || input === null) return [...FINAL_REVIEW_HIDDEN_WARNINGS_SEED];
  const parsed = z.array(z.enum(FINAL_REVIEW_WARNING_CODES)).safeParse(input);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_CONFIG',
      `final_review_hidden_warnings must be a list of: ${FINAL_REVIEW_WARNING_CODES.join(', ')}`,
    );
  }
  return [...new Set(parsed.data)];
}

/** FB-41: the warnings Final Review shows: `warnings` less the codes `hidden` names. [] = all of them. */
export function withoutHiddenWarnings<W extends { code: string }>(
  warnings: readonly W[],
  hidden: readonly string[],
): W[] {
  return hidden.length === 0 ? [...warnings] : warnings.filter((w) => !hidden.includes(w.code));
}

/**
 * The "open warnings" on the review screen: everything the approver should weigh that does not block
 * the decision. Pure: the API passes in what it loaded.
 */
export interface ReviewWarning {
  code: string;
  /** `risk` = think before approving; `info` = context. */
  severity: 'risk' | 'info';
  message: string;
}

export interface ReviewWarningInput {
  /** The qualification screens (below minimum value / volume), already worded. */
  qualification: readonly { code: string; message: string }[];
  /** `quotingWarnings` for the current version's pricing record; empty for roles that cannot read it. */
  quoting: readonly QuotingWarning[];
  g2Outcome: string | null;
  g2Note: string | null;
  /**
   * FB-17 (W13-22): whether the quote needs capital (`capitalNeed`). Omitted: only a historical
   * "Advance – capital required" decision counts, as before.
   */
  capital?: Pick<CapitalNeed, 'needed' | 'reasons' | 'prelimCapitalUsd'>;
  priceApproved: boolean;
  capacityEvidenceRows: number;
  /** The approver tier this quote falls in (when `g4_tier_rules` is on) and whether the viewer meets it. */
  requirement: { tierLabel: string; satisfied: boolean } | null;
  /**
   * FB-54 (N1210-05): the items whose offer letter price is below Pricing's floor (`priceCheck`), and how
   * many items the quote has. Omitted or empty: no warning (the check is off, or nothing is below the floor;
   * also for a reader who cannot see the figures).
   */
  priceBelowFloor?: { itemNos: readonly number[]; itemCount: number };
}

/**
 * FB-54 (N1210-05): the `PRICE_BELOW_FLOOR` message, or null when no item is below the floor. Advisory: a
 * price below the floor never blocks the decision (Part A); the way down is a send-back to Pricing.
 */
export function priceBelowFloorMessage(
  itemNos: readonly number[],
  itemCount: number,
): string | null {
  if (itemNos.length === 0) return null;
  const advice = 'Send it back to Pricing, or ask Pricing to update the workbook.';
  if (itemCount <= 1) {
    return `The price in the costing workbook is below Pricing's floor. ${advice}`;
  }
  const names = itemNos.map((n) => `Item ${n}`);
  const list =
    names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;
  return `For ${list}, the price in the costing workbook is below Pricing's floor. ${advice}`;
}

export function reviewWarnings(input: ReviewWarningInput): ReviewWarning[] {
  const out: ReviewWarning[] = [];
  if (!input.priceApproved) {
    out.push({
      code: 'PRICE_NOT_APPROVED',
      severity: 'risk',
      message: 'No price approval is recorded for this version',
    });
  }
  // FB-17 (W13-22): "capital needed", whichever way it was said. The code is unchanged (decisions
  // already recorded carry it); a quote decided "Advance – capital required" keeps its old wording.
  const capital = input.capital;
  const historical = capital
    ? capital.reasons.includes('historical_outcome')
    : input.g2Outcome === 'capital_required';
  if (historical) {
    out.push({
      code: 'G2_CAPITAL_REQUIRED',
      severity: 'risk',
      message: 'Engineering flagged capital as required',
    });
  } else if (capital?.needed) {
    out.push({
      code: 'G2_CAPITAL_REQUIRED',
      severity: 'risk',
      message: !capital.reasons.includes('prelim_capital')
        ? 'Capital is needed: the quote is flagged capital likely'
        : capital.prelimCapitalUsd !== null
          ? `Capital is needed: preliminary capital ${formatCapitalUsd(capital.prelimCapitalUsd)}`
          : // FB-42 (N1204-11): the reader may not see the figure (Finance).
            'Capital is needed: the preliminary capital is above the capital-needed threshold',
    });
  }
  if (input.g2Outcome === 'proceed_with_risk') {
    out.push({
      code: 'G2_PROCEED_WITH_RISK',
      severity: 'risk',
      message: `Engineering proceeded with risk${input.g2Note ? `: ${input.g2Note}` : ''}`,
    });
  }
  if (input.capacityEvidenceRows === 0) {
    out.push({
      code: 'CAPACITY_EVIDENCE_MISSING',
      severity: 'risk',
      message: 'No capacity evidence is recorded for this version',
    });
  }
  for (const w of input.quoting) {
    out.push({ code: w.code, severity: 'risk', message: w.message });
  }
  const belowFloor = input.priceBelowFloor
    ? priceBelowFloorMessage(input.priceBelowFloor.itemNos, input.priceBelowFloor.itemCount)
    : null;
  if (belowFloor) out.push({ code: 'PRICE_BELOW_FLOOR', severity: 'risk', message: belowFloor });
  for (const w of input.qualification) {
    out.push({ code: w.code, severity: 'info', message: w.message });
  }
  if (input.requirement && !input.requirement.satisfied) {
    out.push({
      code: 'TIER_APPROVER_REQUIRED',
      severity: 'risk',
      message: `This quote needs the "${input.requirement.tierLabel}" approver tier: you cannot approve it`,
    });
  }
  return out;
}
