import type { FlaggedAnswerPlace, FlaggedAnswerView } from '@ccq/contracts';
import { FlagIcon } from 'lucide-react';

import { WARNING_BOX } from '@/components/ui/flag-key';
import { cn } from '@/lib/utils';

/**
 * FB-58 (N1210-21, provisional, switched off): the answers that raise a flag, as one banner. The same words
 * on every screen the setting names (`showOn`); never colour alone (an icon, the label and the answer); it
 * never blocks anything. A warning is the amber box (`data-tone="warning"`, so the red / yellow key counts
 * it); a notice is a plain bordered box. Renders nothing while there is no flag for this place (the
 * setting is off, or no answer matches).
 */
export function FlaggedAnswers({
  flags,
  place,
  className,
}: {
  flags: readonly FlaggedAnswerView[] | undefined;
  place: FlaggedAnswerPlace;
  className?: string;
}) {
  const shown = (flags ?? []).filter((f) => f.showOn.includes(place));
  if (shown.length === 0) return null;
  return (
    <section
      aria-label="Answers to check"
      className={cn('grid gap-2', className)}
      data-testid={`flagged-answers-${place}`}
    >
      {shown.map((f) => {
        const warning = f.severity === 'warning';
        return (
          <div
            key={`${f.id}:${f.itemNo ?? 0}`}
            role="note"
            className={cn(
              'flex items-start gap-2 px-3 py-2 text-sm',
              warning ? WARNING_BOX : 'bg-card text-foreground rounded-md border',
            )}
            data-tone={warning ? 'warning' : undefined}
            data-testid="flagged-answer"
            data-flag={f.id}
          >
            <FlagIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="grid gap-0.5">
              <p className="font-semibold">
                <span className="sr-only">{warning ? 'Warning: ' : 'Note: '}</span>
                {f.label}
              </p>
              <p>
                {f.itemNo !== null && <>Item {f.itemNo}: </>}
                {f.fieldLabel}: <span className="font-medium">{f.answerLabel}</span>
                {f.help && <> · {f.help}</>}
              </p>
            </div>
          </div>
        );
      })}
    </section>
  );
}
