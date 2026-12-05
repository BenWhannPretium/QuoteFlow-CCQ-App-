import type { ModelSummaryBulkReadAgainResponse } from '@ccq/contracts';
import { useMutation } from '@tanstack/react-query';
import { RefreshCwIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { toast } from '@/lib/toast';

/**
 * FB-40 (N1204-01): after a model summary template is switched on or corrected, the workbooks already
 * uploaded were read against the old maps. This reads again every current version the maps could not
 * read (not configured, or not recognised), 50 a click, and says how many are now readable. Admin only;
 * the server checks again and audits each read.
 */
export function ReadWorkbooksAgain() {
  const reading = useMutation({
    mutationFn: api.readModelSummariesAgain,
    onSuccess: (r) => toast.success({ title: 'Workbooks read again', description: summary(r) }),
    onError: (err) =>
      toast.error({ title: 'Not read again', description: describeError(err).message }),
  });
  const r = reading.data;
  return (
    <div className="grid gap-1.5" data-testid="read-workbooks-again">
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => reading.mutate()}
          disabled={reading.isPending}
        >
          <RefreshCwIcon aria-hidden="true" />
          {reading.isPending ? 'Reading…' : 'Read uploaded workbooks again'}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        Reads the current version of every uploaded model the templates could not read, against the
        templates as they are now. Nothing is uploaded and earlier reads are kept.
      </p>
      {r && (
        <p className="text-xs" role="status" data-testid="read-workbooks-again-result">
          {summary(r)}
        </p>
      )}
    </div>
  );
}

function summary(r: ModelSummaryBulkReadAgainResponse): string {
  if (r.candidates === 0) return 'Every uploaded model already has a summary or a file problem.';
  const more =
    r.remaining > 0
      ? ` ${r.remaining} more are waiting: click again to read the next ${r.cap}.`
      : '';
  return `Read ${r.read} of ${r.candidates}: ${r.nowReadable} now have a summary, ${r.stillNotReadable} still do not.${more}`;
}
