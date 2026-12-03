import type { HandoffAssignmentPart, HandoffResponse, QuoteDetail } from '@ccq/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { api } from '@/lib/api';
import { absoluteTime, calendarDate } from '@/lib/time';
import { toast } from '@/lib/toast';

import { Field, FormErrors, problemErrors, type ServerError } from '../forms';
import { quoteQueryKey } from '../GateDecisionDialog';
import { timelineQueryKey } from '../Overrides';

/**
 * FB-36 (Dec 1 QuoteFlow Sync up; Bailey Schmitt; provisional): who receives an award, on the hand-off
 * card. Each block shows only while its app setting is on (`handoffAssignment.npi.enabled`,
 * `.csr.enabled`); with both off the card is exactly as before.
 *
 * - The NPI hand-off lead assigns an NPI project engineer (post-award); that assignment is the hand-off
 *   acceptance, so the KAM's "Receiving role / contact / Accepted-by date / Hand-off accepted" controls
 *   give way to the read-only `NpiAcceptance` block.
 * - A CSR lead assigns the CSR. It never holds up closing the quote.
 */

/** The NPI half is switched on: the card shows the acceptance block instead of the KAM's controls. */
export const npiAssignmentOn = (quote: QuoteDetail): boolean =>
  quote.customerDecision.handoffAssignment?.npi.enabled === true;

function useAssign(quote: QuoteDetail, kind: 'npi' | 'csr') {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<ServerError[]>([]);
  const mutation = useMutation({
    mutationFn: (userId: string) =>
      kind === 'npi'
        ? api.assignHandoffNpiEngineer(quote.quoteNumber, { userId })
        : api.assignHandoffCsr(quote.quoteNumber, { userId }),
    onSuccess: async (res: HandoffResponse) => {
      setErrors([]);
      queryClient.setQueryData(quoteQueryKey(quote.quoteNumber), {
        ...quote,
        customerDecision: res.customerDecision,
      });
      // The G6 actions and the next step depend on the acceptance, so refetch the quote.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: quoteQueryKey(quote.quoteNumber) }),
        queryClient.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) }),
      ]);
      toast.success({
        title: kind === 'npi' ? 'NPI project engineer assigned' : 'CSR assigned',
      });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });
  return { mutation, errors };
}

/** A select of the people who may be assigned, and the button. */
function AssignPicker({
  part,
  label,
  noun,
  testId,
  quote,
  kind,
}: {
  part: HandoffAssignmentPart;
  /** "Assign an NPI project engineer" */
  label: string;
  /** "NPI project engineer" */
  noun: string;
  testId: string;
  quote: QuoteDetail;
  kind: 'npi' | 'csr';
}) {
  const { mutation, errors } = useAssign(quote, kind);
  const others = part.candidates.filter((c) => c.id !== part.assigneeId);
  const [chosen, setChosen] = useState('');
  if (part.candidates.length === 0) {
    return (
      <p className="text-muted-foreground text-sm" data-testid={`${testId}-none`}>
        Nobody can be chosen yet. A person appears here once they have the {noun} role and have
        signed in to QuoteFlow.
      </p>
    );
  }
  return (
    <form
      className="grid gap-2"
      data-testid={testId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) mutation.mutate(chosen);
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 sm:max-w-sm">
          <Field label={part.assigneeId ? `Change the ${noun}` : label}>
            {(id) => (
              <NativeSelect id={id} value={chosen} onChange={(e) => setChosen(e.target.value)}>
                <option value="">Choose…</option>
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        <Button type="submit" disabled={!chosen || mutation.isPending}>
          {mutation.isPending ? 'Saving…' : part.assigneeId ? 'Change' : 'Assign'}
        </Button>
      </div>
      <FormErrors errors={errors} />
    </form>
  );
}

/**
 * B.4: in place of the KAM's acceptance controls. "Waiting for the NPI hand-off lead…" until the
 * hand-off is accepted; then when, who is the engineer and who assigned them. A hand-off the KAM
 * accepted by hand (before the setting was on) stays accepted with its own fields.
 */
export function NpiAcceptance({ quote }: { quote: QuoteDetail }) {
  const npi = quote.customerDecision.handoffAssignment?.npi;
  const h = quote.customerDecision.handoff;
  if (!npi?.enabled) return null;
  const accepted = h?.completed === true;
  const acceptedOn = h?.acceptedOn ? calendarDate(h.acceptedOn) : null;
  return (
    <section
      className="bg-muted/50 grid gap-2 rounded-md px-3 py-3 text-sm"
      aria-labelledby="handoff-npi-heading"
      data-testid="handoff-npi"
      data-accepted={accepted || undefined}
    >
      <h3 id="handoff-npi-heading" className="font-semibold">
        NPI project engineer (post-award)
      </h3>
      {npi.help && <p className="text-muted-foreground text-xs">{npi.help}</p>}
      <p data-testid="handoff-npi-status">
        {!accepted
          ? 'Waiting for the NPI hand-off lead to assign an NPI project engineer.'
          : npi.assigneeName
            ? [
                acceptedOn ? `Accepted ${acceptedOn}` : 'Accepted',
                `NPI project engineer ${npi.assigneeName}`,
                npi.assignedByName ? `assigned by ${npi.assignedByName}` : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : [
                acceptedOn ? `Accepted ${acceptedOn}` : 'Accepted',
                h?.receivingContactName ? `received by ${h.receivingContactName}` : null,
                h?.completedByName ? `confirmed by ${h.completedByName}` : null,
                'no NPI project engineer assigned yet',
              ]
                .filter(Boolean)
                .join(' · ')}
      </p>
      {npi.canAssign && (
        <AssignPicker
          part={npi}
          quote={quote}
          kind="npi"
          label="Assign an NPI project engineer"
          noun="NPI project engineer"
          testId="handoff-npi-assign"
        />
      )}
    </section>
  );
}

/** C.3: the CSR, and the CSR lead's picker. Shown only while the setting is on; never blocks G6. */
export function CsrAssignment({ quote }: { quote: QuoteDetail }) {
  const csr = quote.customerDecision.handoffAssignment?.csr;
  if (!csr?.enabled || !quote.customerDecision.handoff) return null;
  return (
    <section
      className="bg-muted/50 grid gap-2 rounded-md px-3 py-3 text-sm"
      aria-labelledby="handoff-csr-heading"
      data-testid="handoff-csr"
    >
      <h3 id="handoff-csr-heading" className="font-semibold">
        CSR
      </h3>
      {csr.help && <p className="text-muted-foreground text-xs">{csr.help}</p>}
      <p data-testid="handoff-csr-status">
        {csr.assigneeName
          ? `CSR: ${csr.assigneeName}${csr.assignedByName ? ` · assigned by ${csr.assignedByName}` : ''}${csr.assignedAt ? ` on ${absoluteTime(csr.assignedAt)}` : ''}`
          : 'CSR: not assigned yet'}
      </p>
      {csr.canAssign && (
        <AssignPicker
          part={csr}
          quote={quote}
          kind="csr"
          label="Assign a CSR"
          noun="CSR"
          testId="handoff-csr-assign"
        />
      )}
    </section>
  );
}
