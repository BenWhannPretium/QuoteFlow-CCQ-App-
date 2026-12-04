import type { CustomerDecisionDetail } from '@ccq/contracts';
import type { QueryClient } from '@tanstack/react-query';

/**
 * DR-kam-sales-leader-01: the "update the Salesforce opportunity" reminder after a customer outcome (G5)
 * is kept in this browser until the KAM dismisses it, so it survives a reload and shows on the quote
 * even when the outcome was recorded from My proposals. Per browser and per quote; storage can be off
 * (private window), so every access is guarded and the reminder simply does not persist then.
 */
const key = (quoteNumber: string) => `ccq.sfReminder.${quoteNumber}`;

/**
 * FB-04 (F-076): set once a G5 outcome is saved; the value is the outcome key that was recorded. Client-only:
 * dismissing the reminder writes nothing, and a reload clears it.
 */
export const sfReminderKey = (quoteNumber: string) => ['sf-reminder', quoteNumber] as const;

export function readSfReminder(quoteNumber: string): string | null {
  try {
    return localStorage.getItem(key(quoteNumber));
  } catch {
    return null;
  }
}

export function writeSfReminder(quoteNumber: string, outcomeKey: string | null): void {
  try {
    if (outcomeKey) localStorage.setItem(key(quoteNumber), outcomeKey);
    else localStorage.removeItem(key(quoteNumber));
  } catch {
    // Storage is off: the in-memory reminder still shows for this visit.
  }
}

/**
 * The one write behind the reminder, after a customer outcome (G5) is recorded: by the Record outcome
 * dialog, and (FB-39, N1203-16) by "Start a linked re-quote" when it first closes the quote as
 * "No response / Expired". The quote's card shows it until the KAM dismisses it.
 */
export function rememberSfOutcome(
  queryClient: QueryClient,
  quoteNumber: string,
  outcomeKey: string,
): void {
  queryClient.setQueryData(sfReminderKey(quoteNumber), outcomeKey);
  writeSfReminder(quoteNumber, outcomeKey);
}

/**
 * DR-kam-sales-leader-01: the toast's Salesforce sentence after a customer outcome (with a leading
 * space), or '' when the outcome names no Salesforce stage. With the write-back on (FB-29), QuoteFlow
 * updates the opportunity itself; otherwise the KAM is asked to.
 */
export function sfOutcomeSentence(
  customerDecision: Pick<CustomerDecisionDetail, 'sfStageByOutcome' | 'sfWriteback'>,
  outcomeKey: string,
): string {
  const sfStage = customerDecision.sfStageByOutcome[outcomeKey];
  if (!sfStage) return '';
  return customerDecision.sfWriteback?.on
    ? ` QuoteFlow updates the Salesforce opportunity: ${sfStage}.`
    : ` Update the Salesforce opportunity to match: ${sfStage}.`;
}
