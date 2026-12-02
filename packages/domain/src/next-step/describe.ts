import type { NextStep, NextStepHold, NextStepParty } from './index';

/**
 * UX-002, FB-36 (N1201-05): the next-step line as one plain sentence, from the structured `NextStep`.
 * The web shows it under the stage tracker; a later Salesforce write-back (Next Step) can use the same
 * sentence on the server. Nothing here sends it anywhere: the Salesforce mapping is not built.
 *
 * Pure and dependency-free, so the web and the API word a step identically. The gate's own name comes
 * from the workflow config (`gateLabel`).
 */

/** A role in plain words, as it reads after "Waiting on:". */
export const NEXT_STEP_PARTY_WORDS: Readonly<Record<NextStepParty, string>> = {
  kam: 'the KAM',
  sales_leader: 'the sales leader',
  engineering: 'Engineering',
  engineering_lead: 'the engineering lead',
  pricing: 'Pricing',
  pricing_lead: 'the pricing lead',
  finance: 'Finance',
  approver: 'the approver',
  leadership: 'Leadership',
  customer: 'the customer',
  nobody: 'nobody',
  npi_lead: 'the NPI hand-off lead',
};

/**
 * What the button that opens a gate's decision says. A gate's configured label names the gate
 * ("Feasible solution?", "Price approved"); a button names what you are about to do. One wording per
 * gate, used by every button that opens that decision, so the same action never has two names.
 * A gate added in the admin console falls back to "Decide: <its label>".
 */
const DECISION_LABELS: Readonly<Record<string, string>> = {
  G1: 'Qualify quote',
  G2: 'Decide feasibility',
  G3: 'Decide price approval',
  G4: 'Decide Final Review',
  G5: 'Record customer decision',
  G6: 'Commit and hand off',
  SUBMIT: 'Submit to Engineering',
};

export function decisionLabel(gateKey: string, gateLabel?: string | null): string {
  return DECISION_LABELS[gateKey] ?? `Decide: ${gateLabel ?? gateKey}`;
}

/** `YYYY-MM-DD` → "Dec 1, 2026" (the calendar date itself, whatever the reader's zone). */
function calendarDateLabel(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${ymd}T12:00:00Z`),
  );
}

/**
 * FB-17 (W13-26): one sentence for a hold, the same on the timeline and in the quote header:
 * "On hold: Awaiting internal input. Owner: Avery Stone. Review by Dec 1, 2026." A part that is not
 * known is left out; with nothing known it reads "On hold".
 */
export function holdSummary(hold: {
  reasonLabel?: string | null;
  ownerName?: string | null;
  /** `YYYY-MM-DD`. */
  reviewDate?: string | null;
}): string {
  const parts = [
    hold.ownerName && `Owner: ${hold.ownerName}.`,
    hold.reviewDate && `Review by ${calendarDateLabel(hold.reviewDate)}.`,
  ].filter(Boolean);
  const head = hold.reasonLabel ? `On hold: ${hold.reasonLabel}.` : 'On hold';
  if (parts.length === 0) return head;
  return `${hold.reasonLabel ? head : `${head}.`} ${parts.join(' ')}`;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The step as the web receives it: the structured answer, with no reader-specific extras required. */
export type DescribableNextStep = Pick<
  NextStep,
  'waitingOn' | 'personName' | 'state' | 'gateKey' | 'place' | 'yourMove'
> & {
  hold?: Partial<NextStepHold> | null;
  part?: NextStep['part'] | undefined;
};

/** What happens next, to follow "Next:" (no capital, no full stop); null when there is nothing to say. */
export function nextStepNextText(
  step: DescribableNextStep,
  gateLabel?: string | null,
): string | null {
  // The same words as the button that opens the gate's decision ("Decide feasibility").
  const decision = step.gateKey ? lowerFirst(decisionLabel(step.gateKey, gateLabel)) : 'decide';
  switch (step.state) {
    case 'rework':
      return 'fix the intake and resubmit';
    case 'unassigned':
      return step.place === 'quoting' ? 'assign a pricer' : 'assign an engineer';
    case 'in_progress':
      if (step.waitingOn === 'finance') return 'upload the payback model';
      if (step.place === 'engineering') {
        // The production scheduler's own part, and a lead who works the quote themselves.
        if (step.part === 'capacity') {
          return 'add the capacity evidence, then approve capacity or block it with a note';
        }
        if (step.part === 'decide') return `complete the solution and capacity, then ${decision}`;
        return 'complete the solution and capacity, then submit to the engineering lead';
      }
      if (step.place === 'quoting') {
        if (step.part === 'decide') {
          return `complete the costing and the pricing record, then ${decision}`;
        }
        return 'complete the costing and the pricing record, then submit to the pricing lead';
      }
      return null;
    case 'with_lead':
      return `review the submitted work, then ${decision} or send it back`;
    case 'at_gate':
      return decision;
    // FB-36 (N1201-11): the lead's assignment is the hand-off acceptance.
    case 'handoff_review':
      return 'assign an NPI project engineer (post-award)';
    default:
      return null;
  }
}

/**
 * The whole line: "Waiting on: the pricing lead. Next: assign a pricer." / "Waiting on you. Next: …" /
 * the hold sentence / "Closed. No next step.". Never empty.
 */
export function describeNextStep(step: DescribableNextStep, gateLabel?: string | null): string {
  if (step.state === 'closed') return 'Closed. No next step.';
  if (step.state === 'on_hold') {
    const hold = holdSummary(step.hold ?? {});
    const sentence = hold.endsWith('.') ? hold : `${hold}.`;
    const ends =
      step.waitingOn === 'nobody'
        ? ''
        : ` A decision by ${NEXT_STEP_PARTY_WORDS[step.waitingOn]} ends the hold.`;
    return `${sentence}${ends}`;
  }
  const who = step.yourMove
    ? 'Waiting on you.'
    : `Waiting on: ${NEXT_STEP_PARTY_WORDS[step.waitingOn]}${step.personName ? ` (${step.personName})` : ''}.`;
  const next = nextStepNextText(step, gateLabel);
  return next ? `${who} Next: ${next}.` : who;
}
