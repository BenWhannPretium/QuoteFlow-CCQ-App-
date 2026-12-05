import type { HandoffListItem } from '@ccq/contracts';
import { COMMIT_STAGE_KEY } from '@ccq/domain';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { CheckCircle2Icon, HandshakeIcon } from 'lucide-react';

import { ForbiddenPage, useCan } from '@/auth';
import { EmptyState, ErrorState, PageHeader, PriorityBadge, SkeletonRows } from '@/components';
import { Card, CardContent } from '@/components/ui/card';
import { usePublicConfig } from '@/config/public-config';
import { api } from '@/lib/api';
import { taskLinkFor } from '@/lib/notification-target';
import { absoluteTime, calendarDate } from '@/lib/time';
import { useDocumentTitle } from '@/shell/useDocumentTitle';

export const Route = createFileRoute('/handoffs')({ component: MyHandoffsPage });

/**
 * FB-44 (N1204-26): the KAM's quotes in Commit & Hand Off, the latest award first. Each row says who
 * the NPI project engineer and the CSR are (or "not yet"), the promise date and the next step, and
 * opens the quote's hand-off card (`?tab=overview#handoff`). The page and its menu entry carry the
 * stage's name from the stage config, never a fixed one. The API scopes the list (`handoff.edit`: a
 * KAM's own quotes; the sales leader and Admin every quote).
 */
function MyHandoffsPage() {
  const canWork = useCan('handoff.edit');
  const { data: config } = usePublicConfig();
  const list = useQuery({
    queryKey: ['my-handoffs'],
    queryFn: () => api.myHandoffs(),
    enabled: canWork,
  });
  const title =
    list.data?.stageLabel ??
    config?.stages.find((s) => s.key === COMMIT_STAGE_KEY)?.label ??
    'Hand-off';
  useDocumentTitle(title);

  if (!canWork) return <ForbiddenPage />;
  const data = list.data;

  return (
    <div className="grid gap-6" data-testid="my-handoffs">
      <PageHeader
        className="mb-0"
        title={title}
        eyebrow="After the award"
        description="Your awarded quotes on their way to production: who has the NPI and CSR hand-off, the promise date, and what happens next."
      />
      {list.isPending ? (
        <SkeletonRows rows={4} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : data!.items.length === 0 ? (
        <EmptyState
          icon={HandshakeIcon}
          title={`Nothing in ${title}`}
          description="Your quotes appear here once the customer has awarded them, until the hand-off is committed and the quote closes as won."
        />
      ) : (
        <ul className="grid gap-3" data-testid="handoff-list">
          {data!.items.map((q) => (
            <HandoffRow key={q.id} quote={q} />
          ))}
        </ul>
      )}
    </div>
  );
}

const NOT_YET = 'not yet';

function HandoffRow({ quote: q }: { quote: HandoffListItem }) {
  return (
    <li data-testid="handoff-row" data-quote={q.quoteNumber}>
      <Card>
        <CardContent className="grid gap-3 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              {...taskLinkFor('handoff', q.quoteNumber)}
              className="font-semibold underline-offset-4 hover:underline"
              data-testid="handoff-row-link"
            >
              {q.quoteNumber}
            </Link>
            <PriorityBadge priority={q.priority} quoteNumber={q.quoteNumber} />
            {q.handoffCompletedAt && (
              <span className="text-success inline-flex items-center gap-1 text-xs">
                <CheckCircle2Icon className="size-3.5" aria-hidden="true" />
                Hand-off confirmed
              </span>
            )}
          </div>
          <p className="text-foreground-2 truncate text-sm">
            {[q.customerName, q.opportunityName].filter(Boolean).join(' · ') || '–'}
          </p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Awarded" value={q.awardedAt ? absoluteTime(q.awardedAt) : '–'} />
            <Fact label="NPI project engineer" value={q.npiEngineerName ?? NOT_YET} />
            <Fact label="CSR" value={q.csrName ?? NOT_YET} />
            <Fact label="Promise date" value={calendarDate(q.promiseDate, NOT_YET)} />
          </dl>
          <p className="text-sm" data-testid="handoff-next-step">
            {q.nextStep}
          </p>
        </CardContent>
      </Card>
    </li>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5 sm:block">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={value === NOT_YET ? 'text-muted-foreground italic' : undefined}>{value}</dd>
    </div>
  );
}
