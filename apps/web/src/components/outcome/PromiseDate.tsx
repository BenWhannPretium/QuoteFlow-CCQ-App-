import { PROMISE_DATE_REASON_MAX, type QuoteDetail } from '@ccq/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { api } from '@/lib/api';
import { calendarDate } from '@/lib/time';
import { toast } from '@/lib/toast';

import { errorFor, Field, FormErrors, problemErrors, type ServerError } from '../forms';
import { quoteQueryKey } from '../GateDecisionDialog';
import { timelineQueryKey } from '../Overrides';

const HINT =
  'The launch date first committed to the customer after the award. It stays as first set; the Salesforce close date can move.';

/**
 * FB-39 (N1203-13; Danielle Leu, Bailey Schmitt; provisional: who enters it is not settled): the promise
 * date on the hand-off card, once the award has opened the hand-off record. Saved on its own (PUT
 * /quotes/:qn/handoff/promise-date, `handoff.promiseDate`), so the NPI hand-off lead can set it without
 * editing the rest of the card. Changing a date already set asks why; both dates and the reason go to the
 * timeline and the audit trail. Optional: no gate waits for it.
 */
export function PromiseDate({ quote }: { quote: QuoteDetail }) {
  const cd = quote.customerDecision;
  const h = cd.handoff;
  if (!h) return null;
  const stored = h.promiseDate ?? null;
  if (!cd.canSetPromiseDate) {
    return (
      <div className="grid gap-1 text-sm" data-testid="promise-date">
        <p className="font-medium">Promise date</p>
        <p data-testid="promise-date-value">
          {stored ? calendarDate(stored) : <span className="text-muted-foreground">Not set</span>}
        </p>
      </div>
    );
  }
  // Re-keyed by the stored value, so a save (here or elsewhere) starts the form from what is stored.
  return <PromiseDateEditor key={stored ?? 'none'} quote={quote} stored={stored} />;
}

function PromiseDateEditor({ quote, stored }: { quote: QuoteDetail; stored: string | null }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(stored ?? '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerError[]>([]);
  const next = value === '' ? null : value;
  const changed = next !== stored;
  // "It stays as first set": a change to a date already set says why.
  const needsReason = changed && stored !== null;
  const save = useMutation({
    mutationFn: () =>
      api.setHandoffPromiseDate(quote.quoteNumber, {
        promiseDate: next,
        ...(needsReason ? { reason: reason.trim() } : {}),
      }),
    onSuccess: async (res) => {
      setErrors([]);
      queryClient.setQueryData(quoteQueryKey(quote.quoteNumber), {
        ...quote,
        customerDecision: res.customerDecision,
      });
      await queryClient.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) });
      toast.success({ title: next ? 'Promise date saved' : 'Promise date cleared' });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });
  return (
    <form
      className="grid gap-3"
      data-testid="promise-date"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) save.mutate();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 sm:max-w-xs">
          <Field label="Promise date" hint={HINT} error={errorFor(errors, 'promiseDate')}>
            {(id) => (
              <Input
                id={id}
                type="date"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                data-testid="promise-date-input"
              />
            )}
          </Field>
        </div>
      </div>
      {needsReason && (
        <Field
          label="Why does the promise date change?"
          hint="The first date stays in the history with this reason."
          error={errorFor(errors, 'reason')}
        >
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={PROMISE_DATE_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="promise-date-reason"
            />
          )}
        </Field>
      )}
      <FormErrors
        errors={errors.filter((e) => e.path !== '/promiseDate' && e.path !== '/reason')}
      />
      <div>
        <Button
          type="submit"
          variant="outline"
          disabled={!changed || save.isPending || (needsReason && reason.trim() === '')}
        >
          {save.isPending ? 'Saving…' : 'Save promise date'}
        </Button>
      </div>
    </form>
  );
}
