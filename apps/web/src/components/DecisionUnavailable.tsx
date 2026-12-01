import type { QuoteDetail } from '@ccq/contracts';

/** The generic line, said only when the server names no rule that bars the caller. */
export const DECISION_UNAVAILABLE = 'You can’t make this decision on this quote right now.';

/** SL-07: the server's reasons the caller may not decide `gateKey` here (segregation, approver tier). */
export function decisionBlockedReasons(
  blocked: QuoteDetail['blockedDecisions'],
  gateKey: string,
): string[] {
  return (blocked ?? []).filter((b) => b.gateKey === gateKey).flatMap((b) => b.reasons);
}

/**
 * SL-07: what the gate-decision dialog says when it offers no outcome. A sales leader who is the quote's
 * KAM reads "You cannot qualify an opportunity you own as KAM" (the configured segregation message),
 * not a bare "can't decide". The reasons come from the API; the browser recomputes no rule.
 */
export function DecisionUnavailable({
  blocked,
  gateKey,
}: {
  blocked: QuoteDetail['blockedDecisions'];
  gateKey: string;
}) {
  const reasons = decisionBlockedReasons(blocked, gateKey);
  if (reasons.length === 0)
    return (
      <p className="text-muted-foreground text-sm" data-testid="decision-unavailable">
        {DECISION_UNAVAILABLE}
      </p>
    );
  return (
    <div className="grid gap-1 text-sm" role="status" data-testid="decision-unavailable">
      <p className="font-medium">You can’t make this decision on this quote:</p>
      <ul className="list-disc pl-5">
        {reasons.map((r) => (
          <li key={r}>{r.endsWith('.') ? r : `${r}.`}</li>
        ))}
      </ul>
    </div>
  );
}
