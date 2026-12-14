import type { TimeBudgetResponse } from '@ccq/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { calendarDate, todayCentral } from '@/lib/time';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/** The query key of a quote's time budget. */
export const timeBudgetKey = (quoteNumber: string) =>
  ['quote', quoteNumber, 'time-budget'] as const;

/**
 * FB-57 (N1210-19; provisional, `time_budget_enabled` seeded off): under the next-step line, the time to
 * the KAM's needed-by date shared out by the usual pace, read-only, for everyone who reads the quote:
 * "Needed by Dec 21, 2026 · Engineering & Capacity: 5 of 6 days used · Quoting has 3 days after this".
 * Over its share, the line says so in words ("(over)"). The latest "asked for more time" note is shown with it.
 *
 * The person whose move it is (or a lead of the stage) gets **I need more time**: a reason from the list,
 * a few words when the reason asks for them, and optionally the date they expect to finish by. It never
 * changes the needed-by date and never moves the quote; the KAM is told. Switched off, nothing shows.
 */
export function QuoteTimeBudget({ quoteNumber }: { quoteNumber: string }) {
  const { data } = useQuery({
    queryKey: timeBudgetKey(quoteNumber),
    queryFn: () => api.timeBudget(quoteNumber),
  });
  if (!data?.enabled) return null;
  const latest = data.notes[0] ?? null;
  if (!data.line && !latest) return null;
  return (
    <div
      data-testid="quote-time-budget"
      data-over={data.over || undefined}
      data-kind={data.kind}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <div className="grid gap-1">
        {data.line && (
          // The line says "(over)" in words; the colour only repeats it.
          <p className={cn('text-sm', data.over && 'text-warning-foreground font-medium')}>
            {data.line}
          </p>
        )}
        {latest && (
          <p className="text-muted-foreground text-sm" data-testid="quote-time-note">
            {latest.text}
            {latest.newDate ? ` Expected by ${calendarDate(latest.newDate)}.` : ''}
            {latest.note ? ` “${latest.note}”` : ''}
          </p>
        )}
      </div>
      {data.canAskForMoreTime && <MoreTimeDialog quoteNumber={quoteNumber} budget={data} />}
    </div>
  );
}

function MoreTimeDialog({
  quoteNumber,
  budget,
}: {
  quoteNumber: string;
  budget: TimeBudgetResponse;
}) {
  const qc = useQueryClient();
  const reasonId = useId();
  const noteId = useId();
  const dateId = useId();
  const today = todayCentral();
  const [open, setOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [newDate, setNewDate] = useState('');
  const reason = budget.reasons.find((r) => r.code === reasonCode);
  const needsNote = reason?.needsNote === true;
  const reset = () => {
    setReasonCode('');
    setNote('');
    setNewDate('');
  };
  const ask = useMutation({
    mutationFn: () =>
      api.askForMoreTime(quoteNumber, {
        reasonCode,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(newDate ? { newDate } : {}),
      }),
    onSuccess: (next) => {
      qc.setQueryData(timeBudgetKey(quoteNumber), next);
      toast.success({
        title: `${quoteNumber}: more time asked for. The KAM is told; the needed-by date is unchanged.`,
        key: `time-note-${quoteNumber}`,
      });
      reset();
      setOpen(false);
    },
    onError: (err) => {
      const { title, message } = describeError(err);
      toast.error({ title, description: message, key: `time-note-${quoteNumber}` });
    },
  });
  const ready = !!reason && (!needsNote || note.trim().length > 0) && !ask.isPending;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" data-testid="time-budget-more-time">
          I need more time
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>I need more time</DialogTitle>
          <DialogDescription>
            Say why {budget.stageLabel ?? 'this stage'} needs longer. The KAM is told. The needed-by
            date and the stage stay as they are.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) ask.mutate();
          }}
        >
          <label htmlFor={reasonId} className="grid gap-1 text-sm">
            <span>Because</span>
            <NativeSelect
              id={reasonId}
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value)}
              data-testid="time-note-reason"
              required
            >
              <option value="">Choose a reason</option>
              {budget.reasons.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label htmlFor={noteId} className="grid gap-1 text-sm">
            <span>
              In a few words{needsNote ? '' : ' (optional)'}
              <span className="text-muted-foreground">
                {' '}
                · {note.length} of {budget.noteMaxLength}
              </span>
            </span>
            <Textarea
              id={noteId}
              value={note}
              maxLength={budget.noteMaxLength}
              onChange={(e) => setNote(e.target.value)}
              required={needsNote}
              data-testid="time-note-text"
            />
          </label>
          <label htmlFor={dateId} className="grid gap-1 text-sm">
            <span>I expect to finish by (optional)</span>
            <Input
              id={dateId}
              type="date"
              className="w-44"
              min={today}
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              data-testid="time-note-date"
            />
          </label>
          <DialogFooter>
            <Button type="submit" size="sm" disabled={!ready} data-testid="time-note-submit">
              Send
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
