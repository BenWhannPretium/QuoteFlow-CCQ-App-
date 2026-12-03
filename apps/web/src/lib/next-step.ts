import type { QuoteNextStep } from '@ccq/contracts';
import { describeNextStep } from '@ccq/domain';

/**
 * UX-002: the "whose move is it" line under the stage tracker of a quote, worded from the server's
 * facts (`QuoteDetail.nextStep`). The server says who is waited on and whether it is the reader's move.
 * FB-36 (N1201-05): the words themselves are the domain's `describeNextStep`, so a later Salesforce
 * write-back can carry the same sentence; this file adds where the reader makes their move. The gate's
 * own name comes from the workflow config (`gateLabel`).
 */

export type NextStepAction =
  /** The KAM opens the rework draft (the intake wizard). */
  | { kind: 'rework'; label: string }
  /** A work tab of the quote (FB-30: the production scheduler's is Capacity). */
  | { kind: 'tab'; tab: 'engineering' | 'capacity' | 'quoting'; label: string }
  /** FB-36: the hand-off card on the Overview (`#handoff`), where the NPI hand-off lead assigns. */
  | { kind: 'handoff'; label: string };

export interface NextStepLine {
  text: string;
  /** Where the reader makes their move; null when it is not theirs, or the page header already offers it. */
  action: NextStepAction | null;
}

function actionFor(step: QuoteNextStep): NextStepAction | null {
  if (!step.yourMove) return null;
  switch (step.place) {
    case 'intake':
      return { kind: 'rework', label: 'Fix and resubmit' };
    case 'engineering':
      // FB-30 (N19-28): the production scheduler's part is worked on the Capacity tab.
      return step.part === 'capacity'
        ? { kind: 'tab', tab: 'capacity', label: 'Open the Capacity tab' }
        : { kind: 'tab', tab: 'engineering', label: 'Open the Engineering tab' };
    case 'quoting':
      return { kind: 'tab', tab: 'quoting', label: 'Open the Quoting tab' };
    case 'handoff':
      return { kind: 'handoff', label: 'Assign an NPI project engineer' };
    // A gate decided in its own dialog or screen: the button is in the page header.
    default:
      return null;
  }
}

interface OfferedAction {
  gateKey: string;
  missing: readonly { field: string; message: string }[];
}

/**
 * UX-003: is the reader offered a gate where nothing can be decided now? Read from the server's own
 * `availableActions`: every outcome it offers at the gate (Advance, Send back, Hold and Stop alike) lists
 * something missing that the decision dialog cannot supply, so the server would refuse each of them.
 * One open outcome is enough to keep the decision: a blocked Advance with Hold still possible is not
 * blocked. `missing` is what every outcome lacks (the gate's own precondition).
 */
export function blockedDecision(
  actions: readonly OfferedAction[],
  gateKey: string,
): { blocked: boolean; missing: readonly { field: string; message: string }[] } {
  const offered = actions.filter((a) => a.gateKey === gateKey);
  const blocked = offered.length > 0 && offered.every((a) => a.missing.length > 0);
  if (!blocked) return { blocked: false, missing: [] };
  const [first, ...rest] = offered;
  const shared = first!.missing.filter((m) =>
    rest.every((a) => a.missing.some((x) => x.field === m.field && x.message === m.message)),
  );
  return { blocked: true, missing: shared.length > 0 ? shared : first!.missing };
}

/**
 * UX-003: what a reader sees in place of the decision button on a gate where nothing can be decided.
 * Back with the KAM (the server's `rework` state): since when, and what ends it. Any other precondition:
 * what is still needed, in the server's own words. `since` is already formatted for display.
 */
export function nothingToDecideText(
  step: Pick<QuoteNextStep, 'state'> | undefined,
  missing: readonly { message: string }[],
  since: string | null,
): string {
  if (step?.state === 'rework') {
    return `Back with the KAM for rework${since ? ` since ${since}` : ''}. Nothing to decide until it is resubmitted.`;
  }
  const needed = missing.map((m) => m.message).join('; ');
  return needed ? `Nothing to decide yet. Still needed: ${needed}.` : 'Nothing to decide yet.';
}

export function nextStepLine(
  step: QuoteNextStep,
  /** The configured label of `step.gateKey` (public config). */
  gateLabel?: string | null,
): NextStepLine {
  if (step.state === 'closed' || step.state === 'on_hold') {
    return { text: describeNextStep(step, gateLabel), action: null };
  }
  return { text: describeNextStep(step, gateLabel), action: actionFor(step) };
}
