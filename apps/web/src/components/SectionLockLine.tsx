import type { SectionLockView } from '@ccq/contracts';
import { LockIcon } from 'lucide-react';

import { stageLabel, usePublicConfig } from '@/config/public-config';
import { lockedAfterText, lockedBecauseText } from '@/lib/quote-header-text';
import { absoluteTime } from '@/lib/time';

/**
 * FB-01 (F-001): the line a locked section shows: "Locked after the Engineering & Capacity decision ·
 * decided by Jim Zweifel on Nov 5, 2026, 3:04 PM CST · reopens if the quote is sent back" (UX-013: the
 * gate's stage by its label, not the gate's number). The section's fields are read-only and
 * its edit controls are hidden; the server refuses the write either way (409 SECTION_LOCKED).
 * UX-011: the decision time is shown like every other time (US Central, zone named), not in the
 * browser's own zone and format.
 */
export function SectionLockLine({
  lock,
  reason = false,
}: {
  lock: SectionLockView;
  /**
   * FB-52 (N1210-04): say why in a sentence ("Locked because Final Review advanced on …; send it back to
   * change it"), as a note the reader cannot miss. Used on the Commercial terms tab.
   */
  reason?: boolean;
}) {
  const { data: config } = usePublicConfig();
  if (!lock.locked) return null;
  const gate = config?.gates.find((g) => g.key === lock.gate);
  if (reason) {
    return (
      <p
        role="note"
        className="bg-secondary flex items-start gap-2 rounded-md px-3 py-2 text-sm"
        data-testid="section-lock"
        data-gate={lock.gate ?? undefined}
      >
        <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          {lockedBecauseText(
            gate ? stageLabel(config, gate.stageKey) : null,
            lock.decidedAt ? absoluteTime(lock.decidedAt) : null,
          )}
          {lock.decidedByName ? ` Decided by ${lock.decidedByName}.` : ''}
        </span>
      </p>
    );
  }
  return (
    <p
      className="text-muted-foreground flex items-start gap-2 text-xs"
      data-testid="section-lock"
      data-gate={lock.gate ?? undefined}
    >
      <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>
        {lockedAfterText(gate ? stageLabel(config, gate.stageKey) : null)}
        {lock.decidedByName ? ` · decided by ${lock.decidedByName}` : ''}
        {lock.decidedAt ? ` on ${absoluteTime(lock.decidedAt)}` : ''} · reopens if the quote is sent
        back
      </span>
    </p>
  );
}
