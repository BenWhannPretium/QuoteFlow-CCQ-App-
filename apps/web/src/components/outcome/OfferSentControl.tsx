import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { calendarDate, todayCentral } from '@/lib/time';
import { toast } from '@/lib/toast';

/** The query key of a quote's offer letter (kept in step with `OfferLetterCard`). */
const offerLetterKey = (quoteNumber: string) => ['quote', quoteNumber, 'offer-letter'] as const;

/**
 * FB-56 (N1210-18): "Have you sent the offer?". One date (today by default, never later, never before the
 * first letter) and **Sent**, or **Not yet** (asks again later). Nothing is sent outside QuoteFlow. Used on
 * the KAM's "Offers to send" block and on the offer letter card.
 */
export function OfferSentControl({
  quoteNumber,
  earliest,
  compact = false,
  onDone,
}: {
  quoteNumber: string;
  /** `YYYY-MM-DD`: the first letter's date (a send cannot be dated before it). */
  earliest: string | null;
  compact?: boolean;
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  const id = useId();
  const today = todayCentral();
  const [sentOn, setSentOn] = useState(today);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: offerLetterKey(quoteNumber) });
    onDone?.();
  };
  const fail = (err: unknown) => {
    const { title, message } = describeError(err);
    toast.error({ title, description: message, key: `offer-sent-${quoteNumber}` });
  };
  const sent = useMutation({
    mutationFn: () => api.recordOfferSent(quoteNumber, { action: 'sent', sentOn, note: null }),
    onSuccess: () => {
      toast.success({
        title: `${quoteNumber}: offer recorded as sent on ${calendarDate(sentOn)}`,
        key: `offer-sent-${quoteNumber}`,
      });
      refresh();
    },
    onError: fail,
  });
  const notYet = useMutation({
    mutationFn: () => api.recordOfferSent(quoteNumber, { action: 'not_yet' }),
    onSuccess: () => {
      toast.success({
        title: `${quoteNumber}: we will ask again later`,
        key: `offer-sent-${quoteNumber}`,
      });
      refresh();
    },
    onError: fail,
  });
  const busy = sent.isPending || notYet.isPending;
  return (
    <div
      className="flex flex-wrap items-end gap-2"
      data-testid={`offer-sent-control-${quoteNumber}`}
    >
      <label htmlFor={id} className="grid gap-1 text-xs">
        <span className="text-muted-foreground">
          Sent on<span className="sr-only"> (offer for {quoteNumber})</span>
        </span>
        <Input
          id={id}
          type="date"
          className={compact ? 'w-40' : 'w-44'}
          value={sentOn}
          max={today}
          {...(earliest ? { min: earliest } : {})}
          onChange={(e) => setSentOn(e.target.value)}
          data-testid="offer-sent-date"
        />
      </label>
      <Button
        type="button"
        size="sm"
        disabled={busy || !sentOn}
        onClick={() => sent.mutate()}
        data-testid="offer-sent-yes"
      >
        Yes, sent<span className="sr-only"> {quoteNumber}</span>
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => notYet.mutate()}
        data-testid="offer-sent-not-yet"
      >
        Not yet<span className="sr-only"> for {quoteNumber}</span>
      </Button>
    </div>
  );
}

/** The recorder's same-day undo of "Sent". */
export function useUndoOfferSent(quoteNumber: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.undoOfferSent(quoteNumber),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: offerLetterKey(quoteNumber) });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success({ title: `${quoteNumber}: "sent" undone`, key: `offer-sent-${quoteNumber}` });
    },
    onError: (err) => {
      const { title, message } = describeError(err);
      toast.error({ title, description: message, key: `offer-sent-${quoteNumber}` });
    },
  });
}
