import type { QuoteDetail, TermsBody } from '@ccq/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ScaleIcon } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { api } from '@/lib/api';
import { todayCentral } from '@/lib/time';
import { toast } from '@/lib/toast';

import {
  Field,
  FormErrors,
  SaveStatus,
  errorFor,
  problemErrors,
  saveStatusOf,
  useSaved,
  type ServerError,
} from '../forms';
import { quoteQueryKey } from '../GateDecisionDialog';
import { timelineQueryKey } from '../Overrides';

/** The server's paths for the three fields (shown under each field; the rest in the list below). */
const LEGAL_PATHS = new Set(['legal/reviewedOn', 'legal/reviewerName', 'legal/note']);

/**
 * FB-52 (N1210-02; Matthew Graden, Bailey Schmitt, Dec 10): "Legal review is premature at Final Review":
 * Legal looks once the customer wants to proceed. With `legal_review_stage` = COMMIT_HANDOFF the review is
 * recorded here, on the hand-off card, when a Legal trigger applies to the final terms (or one is already
 * recorded), and Commit & Hand Off cannot close the quote Won without it. The date may not be in the future
 * (the review has happened by now). Saved through the terms route (`terms.edit`), which takes the Legal
 * fields alone here although the terms locked at Final Review; nothing else reopens.
 */
export function HandoffLegal({ quote }: { quote: QuoteDetail }) {
  const legal = quote.commercial.legal;
  if (legal.stage !== 'COMMIT_HANDOFF') return null;
  if (!legal.required && !legal.reviewedOn && !legal.reviewerName) return null;
  return <HandoffLegalEditor key={`${legal.reviewedOn}:${legal.reviewerName}`} quote={quote} />;
}

function HandoffLegalEditor({ quote }: { quote: QuoteDetail }) {
  const legal = quote.commercial.legal;
  const queryClient = useQueryClient();
  const stored = {
    reviewedOn: legal.reviewedOn ?? '',
    reviewerName: legal.reviewerName ?? '',
    note: legal.note ?? '',
  };
  const [form, setForm] = useState(stored);
  const [errors, setErrors] = useState<ServerError[]>([]);
  const status = useSaved(`handoff-legal:${quote.quoteNumber}`);
  const dirty = (Object.keys(form) as (keyof typeof form)[]).some((k) => form[k] !== stored[k]);
  const reasons = legal.reasons.map((r) => r.reason).join('; ');

  const save = useMutation({
    mutationFn: () => {
      const empty = form.reviewedOn === '' && form.reviewerName.trim() === '';
      const body: TermsBody = {
        legal: empty
          ? null
          : {
              reviewedOn: form.reviewedOn,
              reviewerName: form.reviewerName.trim(),
              note: form.note.trim() === '' ? null : form.note.trim(),
            },
      };
      return api.updateTerms(quote.quoteNumber, body);
    },
    onSuccess: async (next) => {
      setErrors([]);
      queryClient.setQueryData(quoteQueryKey(quote.quoteNumber), next);
      // The G6 actions' "missing" list depends on the Legal review.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: quoteQueryKey(quote.quoteNumber) }),
        queryClient.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) }),
      ]);
      status.markSaved();
      toast.success({ title: 'Legal review saved' });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });

  return (
    <section
      aria-labelledby="handoff-legal-heading"
      className="grid gap-3 rounded-md border p-3"
      data-testid="handoff-legal"
      id="handoff-legal"
    >
      <h3 id="handoff-legal-heading" className="flex items-center gap-2 text-sm font-semibold">
        <ScaleIcon className="size-4" aria-hidden="true" />
        Legal review
      </h3>
      <p className="text-sm" data-testid="handoff-legal-line">
        {legal.required
          ? `A Legal review applies: ${reasons}. Record it before the quote closes as won.`
          : 'No Legal trigger applies to the final terms; the review recorded is kept.'}
      </p>
      {!legal.canRecordAtHandoff ? (
        <p className="text-sm" data-testid="handoff-legal-readonly">
          {legal.reviewedOn
            ? `Reviewed ${legal.reviewedOn}${legal.reviewerName ? ` by ${legal.reviewerName}` : ''}${legal.note ? `: ${legal.note}` : ''}.`
            : 'Not recorded yet.'}
        </p>
      ) : (
        <form
          className="grid gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Legal reviewed on"
              required={legal.required}
              hint="The date Legal reviewed it (not in the future)."
              error={errorFor(errors, 'legal/reviewedOn')}
            >
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  max={todayCentral()}
                  value={form.reviewedOn}
                  onChange={(e) => setForm((f) => ({ ...f, reviewedOn: e.target.value }))}
                />
              )}
            </Field>
            <Field
              label="Reviewed by (Legal)"
              required={legal.required}
              hint="The name of the person in Legal who reviewed it"
              error={errorFor(errors, 'legal/reviewerName')}
            >
              {(id) => (
                <Input
                  id={id}
                  value={form.reviewerName}
                  onChange={(e) => setForm((f) => ({ ...f, reviewerName: e.target.value }))}
                />
              )}
            </Field>
          </div>
          <Field label="Legal note" error={errorFor(errors, 'legal/note')}>
            {(id) => (
              <Textarea
                id={id}
                value={form.note}
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              />
            )}
          </Field>
          {legal.recordedByName && (
            <p className="text-muted-foreground -mt-1 text-xs">
              Recorded by {legal.recordedByName}.
            </p>
          )}
          <FormErrors errors={errors.filter((e) => !LEGAL_PATHS.has(e.path))} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={save.isPending || !dirty}>
              {save.isPending ? 'Saving…' : 'Save Legal review'}
            </Button>
            <SaveStatus {...saveStatusOf(save, status.saved && !dirty)} />
          </div>
        </form>
      )}
    </section>
  );
}
