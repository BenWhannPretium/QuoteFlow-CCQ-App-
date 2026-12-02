/**
 * FB-17 (W13-26): one sentence for a hold, the same on the timeline, in the quote header and in the
 * next-step line. FB-36: it lives in the domain beside the next-step sentence (`describeNextStep`).
 */
export { holdSummary } from '@ccq/domain';

/**
 * How a hold ended. Only a decision ends one today (no job ends a hold when its review date passes), so
 * it names who decided and what: "Hold ended: Jordan Reyes recorded “Advance”". An entry recorded
 * before FB-17 carries no outcome and reads "Hold ended".
 */
export function holdEndedSummary(ended: {
  actorName?: string | null;
  outcomeLabel?: string | null;
}): string {
  if (!ended.outcomeLabel) return 'Hold ended';
  return `Hold ended: ${ended.actorName ?? 'someone'} recorded “${ended.outcomeLabel}”`;
}
