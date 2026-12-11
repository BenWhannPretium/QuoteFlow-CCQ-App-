import type { QuoteDetail } from '@ccq/contracts';
import { requoteUnchangedBanner } from '@ccq/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCheckIcon, HistoryIcon } from 'lucide-react';
import { useState } from 'react';

import { useCan } from '@/auth/hooks';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { api, isApiError } from '@/lib/api';
import { absoluteTime, calendarDate } from '@/lib/time';
import { toast } from '@/lib/toast';

import { quoteQueryKey } from '../GateDecisionDialog';
import { timelineQueryKey } from '../Overrides';

/**
 * FB-62 (N1210-10 to N1210-12, provisional): the "nothing has changed" re-quote of an expired quote.
 * The banner on the Engineering tab says what was copied from where; "Nothing has changed: confirm and
 * send to Quoting" asks for three ticks, records them, then follows the existing path: the lead decides
 * G2 (the usual dialog), the engineer submits to the lead. No gate is skipped; the capacity is signed off
 * again. The server decides everything; this only offers it.
 */

const CHECKS = [
  ['costLines', 'The cost lines are still right'],
  ['packOut', 'The pack-out is still right'],
  ['capacity', 'The capacity rows were rechecked (the line may be busier now)'],
] as const;

export function RequoteUnchangedBanner({
  quote,
  onDecide,
}: {
  quote: QuoteDetail;
  /** Opens the existing G2 decision (the lead). */
  onDecide: () => void;
}) {
  const r = quote.requote;
  const qc = useQueryClient();
  const canEdit = useCan('engReview.edit');
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const g2 = quote.availableActions.some((a) => a.gateKey === 'G2' && a.outcomeKey === 'proceed');
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: quoteQueryKey(quote.quoteNumber) }),
      qc.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) }),
    ]);
  const confirm = useMutation({
    mutationFn: async () => {
      await api.confirmRequoteUnchanged(quote.quoteNumber);
      if (g2) return 'decide' as const;
      await api.submitEngReviewToLead(quote.quoteNumber);
      return 'submitted' as const;
    },
    onSuccess: async (next) => {
      setOpen(false);
      await refresh();
      if (next === 'decide') {
        onDecide();
      } else {
        toast.success({
          title: 'Confirmed and submitted',
          description: 'The engineering lead decides G2 next; capacity is signed off again.',
        });
      }
    },
    onError: async (err: unknown) => {
      await refresh();
      setError(
        (isApiError(err) && err.problem.detail) ||
          'It could not be confirmed. Check the Engineering tab and try again.',
      );
    },
  });
  if (!r?.unchanged || !r.requoteOf) return null;
  const u = r.unchanged;
  const text = requoteUnchangedBanner({
    oldQuoteNumber: r.requoteOf.quoteNumber,
    expiredOn: r.requoteOf.at ? calendarDate(r.requoteOf.at) : null,
    changed: u.changed,
  });
  const inEngineering = quote.stageKey === 'ENG_REVIEW' && quote.status === 'active';
  const all = CHECKS.every(([k]) => ticked[k]);
  return (
    <section
      className="bg-card border-primary/40 rounded-card mb-4 grid min-w-0 gap-2 border p-4"
      aria-label="Re-quote: re-confirm"
      data-testid="requote-unchanged-banner"
      data-changed={u.changed ? 'true' : 'false'}
    >
      <p className="flex items-start gap-2 text-sm font-medium">
        <HistoryIcon className="text-primary mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span data-testid="requote-unchanged-text">{text}</span>
      </p>
      {u.confirmedAt && (
        <p className="text-muted-foreground text-xs" data-testid="requote-unchanged-confirmed">
          Confirmed unchanged{u.confirmedByName ? ` by ${u.confirmedByName}` : ''} on{' '}
          {absoluteTime(u.confirmedAt)}.
        </p>
      )}
      {inEngineering && canEdit && (
        <div>
          <Button
            variant="outline"
            className="h-auto min-h-11 max-w-full text-left whitespace-normal"
            onClick={() => {
              setError(null);
              setTicked({});
              setOpen(true);
            }}
            data-testid="requote-unchanged-confirm"
          >
            <CheckCheckIcon aria-hidden="true" />
            Nothing has changed: confirm and send to Quoting
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Nothing has changed"
        description={
          g2
            ? 'Tick each part you rechecked. Then the G2 decision opens as usual; Advance needs the capacity signed off again.'
            : 'Tick each part you rechecked. Then your part is submitted to the engineering lead, who decides G2 as usual; the capacity is signed off again.'
        }
        confirmLabel={g2 ? 'Confirm and decide' : 'Confirm and submit'}
        busy={confirm.isPending}
        onConfirm={() => {
          if (!all) {
            setError('Tick all three to confirm nothing has changed.');
            return;
          }
          confirm.mutate();
        }}
      >
        <div className="grid gap-1">
          {CHECKS.map(([key, label]) => (
            <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={Boolean(ticked[key])}
                onChange={(e) => setTicked((t) => ({ ...t, [key]: e.target.checked }))}
                data-testid={`requote-check-${key}`}
              />
              {label}
            </label>
          ))}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </div>
      </ConfirmDialog>
    </section>
  );
}

/** "Re-quote after expiry (CCQ-… expired <date>)" with a link for a reader of the old quote. */
export function RequoteExpiryLine({ quote }: { quote: Pick<QuoteDetail, 'requote'> }) {
  const from = quote.requote?.requoteOf;
  if (!from) return null;
  return (
    <p className="text-foreground-2 mb-4 text-sm" data-testid="requote-expiry-note">
      Re-quote after expiry (
      {from.readable ? (
        <Link
          to="/quotes/$quoteNumber"
          params={{ quoteNumber: from.quoteNumber }}
          className="text-emphasis font-medium hover:underline"
        >
          {from.quoteNumber}
        </Link>
      ) : (
        from.quoteNumber
      )}
      {from.at ? ` expired ${calendarDate(from.at)}` : ''})
    </p>
  );
}

/** The same line on the Final Review screen (it reads the quote detail from the shared cache). */
export function RequoteExpiryNote({ quoteNumber }: { quoteNumber: string }) {
  const detail = useQuery({
    queryKey: quoteQueryKey(quoteNumber),
    queryFn: () => api.quote(quoteNumber),
  });
  return detail.data ? <RequoteExpiryLine quote={detail.data} /> : null;
}
