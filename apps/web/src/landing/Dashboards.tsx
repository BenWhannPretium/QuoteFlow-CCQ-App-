import type {
  ApproverDashboard,
  DashQuote,
  DashboardResponse,
  DashboardRole,
  EngineeringDashboard,
  ExpiringProposal,
  KamDashboard,
  LeadershipDashboard,
  MetricInfo,
  PricingDashboard,
  QueueHealth,
  SalesLeaderDashboard,
  StagePipeline,
} from '@ccq/contracts';
import type { TaskKey } from '@ccq/domain';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRightIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { RatePair } from '@/analytics/RatePair';
import { Stat, fmtCount, fmtDays, fmtPct, fmtUsd, fmtUsdCompact } from '@/components/charts';
import { InfoTip } from '@/components/charts/InfoTip';
import { ErrorState } from '@/components/ErrorState';
import { HoldChip } from '@/components/HoldChip';
import { OfferSentControl } from '@/components/outcome/OfferSentControl';
import { ValidityChip } from '@/components/outcome/CustomerDecision';
import { SkeletonCard } from '@/components/Skeletons';
import { TierChip } from '@/components/TierChip';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePublicConfig } from '@/config/public-config';
import { api } from '@/lib/api';
import { taskLinkFor } from '@/lib/notification-target';
import { absoluteTime, calendarDate } from '@/lib/time';
import { cn } from '@/lib/utils';

import { STAGE_AMOUNT_WORDS, captureHint, returnedAt } from './dashboard-text';

/**
 * F-02 role dashboards (B-17). Every number is computed by `GET /api/v1/dashboards/:role`; these
 * components only lay it out. Each block carries an info tooltip with its definition and time window.
 */

function Block({
  title,
  info,
  term,
  testId,
  action,
  children,
  className,
}: {
  title: string;
  info: MetricInfo;
  /** FB-63: a glossary key for the info popover. */
  term?: string;
  testId: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('min-w-0', className)} data-testid={testId}>
      <CardHeader>
        <CardTitle className="flex items-start justify-between gap-2">
          <div className="grid gap-0.5">
            <h2 className="text-base font-semibold">{title}</h2>
            <p className="text-muted-foreground text-xs font-normal">{info.window}</p>
          </div>
          <InfoTip label={title} info={info} term={term} />
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {children}
        {action}
      </CardContent>
    </Card>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground text-sm" data-testid="block-empty">
    {children}
  </p>
);

/** A quote's number as a link; with `task`, to the section where that task is done (FB-44). */
const quoteLink = (quoteNumber: string, task?: TaskKey) => (
  <Link
    {...(task
      ? taskLinkFor(task, quoteNumber)
      : { to: '/quotes/$quoteNumber', params: { quoteNumber } })}
    className="text-foreground font-medium underline-offset-2 hover:underline"
  >
    {quoteNumber}
  </Link>
);

const MoreLink = ({
  to,
  search,
  children,
}: {
  to: string;
  search?: object;
  children: ReactNode;
}) => (
  <Link
    to={to}
    {...(search ? { search } : {})}
    className="text-emphasis inline-flex min-h-11 items-center gap-1 text-sm sm:min-h-9 font-medium underline-offset-2 hover:underline"
  >
    {children}
    <ArrowRightIcon className="size-4" aria-hidden="true" />
  </Link>
);

function QuoteList({
  items,
  ageLabel = 'in stage',
  task,
}: {
  items: DashQuote[];
  ageLabel?: string;
  /** FB-44 (N1204-25): each row opens the section where this task is done. */
  task?: TaskKey;
}) {
  return (
    <ul className="divide-y">
      {items.map((q) => (
        <li
          key={q.quoteNumber}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm"
        >
          <span className="grid min-w-0">
            {quoteLink(q.quoteNumber, task)}
            <span className="text-muted-foreground truncate text-xs">{q.account}</span>
          </span>
          <span className="flex flex-wrap items-center gap-2">
            {/* FB-18 (W13-26): on hold; the reason, owner and review date on hover and focus. */}
            {q.hold && <HoldChip hold={q.hold} />}
            {q.tier && <TierChip tier={q.tier} />}
            {q.daysInStage !== null && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {q.daysInStage} d {ageLabel}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Expiring({ items, withinDays }: { items: ExpiringProposal[]; withinDays: number }) {
  return (
    <ul className="divide-y">
      {items.map((p) => (
        <li
          key={p.quoteNumber}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm"
        >
          <span className="grid min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {quoteLink(p.quoteNumber)}
              {p.hold && <HoldChip hold={p.hold} />}
            </span>
            <span className="text-muted-foreground truncate text-xs">
              {p.account}
              {p.kamName ? ` · ${p.kamName}` : ''}
            </span>
          </span>
          {/* FB-26 (N17-31): the same countdown chip as the quote and My proposals. */}
          <span className="flex items-center gap-2 text-xs tabular-nums">
            <ValidityChip
              validity={{
                validityUntil: p.validityUntil,
                daysLeft: p.daysLeft,
                state: p.lapsed ? 'expired' : 'expiring',
                warningDays: withinDays,
              }}
            />
            <span className="text-muted-foreground">{calendarDate(p.validityUntil)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Aging buckets as labelled bars; the oldest bucket is copper and says "oldest" in text too. */
function Buckets({ q }: { q: QueueHealth }) {
  const max = Math.max(1, ...q.buckets.map((b) => b.count));
  return (
    <ul className="grid gap-2" aria-label="Waiting time">
      {q.buckets.map((b, i) => {
        const oldest = i === q.buckets.length - 1;
        return (
          <li
            key={b.key}
            className="grid grid-cols-[6.5rem_1fr_2rem] items-center gap-2 text-sm"
            data-testid={`bucket-${b.key}`}
          >
            <span className="text-foreground-2 text-xs">
              {b.label}
              {oldest && <span className="sr-only"> (oldest)</span>}
            </span>
            <span className="bg-muted h-3 rounded-full" aria-hidden="true">
              <span
                className="block h-3 rounded-full"
                style={{
                  width: `${(b.count / max) * 100}%`,
                  background: oldest ? 'var(--dv-emphasis)' : 'var(--dv-primary)',
                }}
              />
            </span>
            <span className="text-right font-medium tabular-nums">{b.count}</span>
          </li>
        );
      })}
    </ul>
  );
}

function QueueBlock({ q, title, testId }: { q: QueueHealth; title: string; testId: string }) {
  return (
    <Block title={title} info={q.info} testId={testId}>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="In the queue" value={fmtCount(q.total)} />
        {q.unassigned !== null && <Stat label="Unassigned" value={fmtCount(q.unassigned)} />}
        <Stat label="On hold" value={fmtCount(q.onHold)} />
      </div>
      <Buckets q={q} />
    </Block>
  );
}

/** UX-005: a customer or opportunity name on a stage list: cut to one line, whole while its row has focus. */
const STAGE_QUOTE_LINE =
  'truncate group-focus-within:break-words group-focus-within:whitespace-normal';

/**
 * Stage columns with counts and a few quotes each: the ones on hold first (FB-18, W13-26: each with the
 * "On hold" chip), then the oldest. Stacks to one column on a phone.
 */
function StageBoard({ p, drill }: { p: StagePipeline; drill?: boolean }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" data-testid="mini-board">
      {p.stages.map((s) => (
        <li
          key={s.stageKey}
          className="bg-muted/50 min-w-0 rounded-lg border p-3"
          data-stage={s.stageKey}
        >
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">{s.label}</h3>
            <span className="font-display text-xl tabular-nums">{s.count}</span>
          </div>
          {s.sfAmount > 0 && (
            <p className="text-muted-foreground text-xs" data-testid="stage-amount">
              {fmtUsdCompact(s.sfAmount)} {STAGE_AMOUNT_WORDS}
            </p>
          )}
          {s.quotes.length > 0 && (
            <ul className="mt-2 grid gap-2 text-xs">
              {s.quotes.map((q) => (
                <li
                  key={q.quoteNumber}
                  className="group grid min-w-0 gap-0.5"
                  data-status={q.status}
                  data-quote={q.quoteNumber}
                >
                  <span className="flex flex-wrap items-center justify-between gap-x-2">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {quoteLink(q.quoteNumber)}
                      {q.hold && <HoldChip hold={q.hold} />}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {q.daysInStage === null ? '' : `${q.daysInStage} d`}
                    </span>
                  </span>
                  {/* UX-005: who the quote is for. One line each; the full text shows on hover (the
                      title) and, for the keyboard, when the row's link has focus. */}
                  <span
                    className={cn(STAGE_QUOTE_LINE, 'text-foreground-2')}
                    title={q.account}
                    data-testid="stage-quote-customer"
                  >
                    {q.account}
                  </span>
                  {q.opportunityName && (
                    // Not on a phone: the customer is enough there.
                    <span
                      className={cn(STAGE_QUOTE_LINE, 'text-muted-foreground hidden sm:block')}
                      title={q.opportunityName}
                      data-testid="stage-quote-opportunity"
                    >
                      {q.opportunityName}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {drill && s.count > 0 && (
            <Link
              to="/quotes"
              search={{ stage: s.stageKey, status: 'open' }}
              className="text-emphasis mt-2 inline-block text-xs font-medium underline-offset-2 hover:underline"
            >
              View {s.count}
              {/* UX-018: "View 2" five times over in a list of links; say what and where. */}
              <span className="sr-only"> in {s.label}</span>
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

// ── Roles ──────────────────────────────────────────────────────────────────────────────────────

function Kam({ d }: { d: KamDashboard }) {
  const r = d.capture.rates;
  const { data: config } = usePublicConfig();
  return (
    <>
      {/* FB-56 (N1210-18): only while the offer-sent prompt is switched on. */}
      {d.offersToSend && (
        <Block title="Offers to send" info={d.offersToSend.info} testId="dash-offers-to-send">
          {d.offersToSend.items.length === 0 ? (
            <Empty>Every offer letter you generated is recorded as sent.</Empty>
          ) : (
            <ul className="divide-y">
              {d.offersToSend.items.map((i) => (
                <li
                  key={i.quoteNumber}
                  className="grid gap-2 py-2 text-sm"
                  data-testid={`offer-to-send-${i.quoteNumber}`}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      {quoteLink(i.quoteNumber, 'offer_letter')}{' '}
                      <span className="text-muted-foreground text-xs">{i.account}</span>
                    </span>
                    <span className="text-muted-foreground text-xs">
                      Offer generated {absoluteTime(i.letterAt)}
                      {i.snoozedUntil ? ` · we will ask again ${absoluteTime(i.snoozedUntil)}` : ''}
                    </span>
                  </span>
                  <OfferSentControl
                    quoteNumber={i.quoteNumber}
                    earliest={i.earliestSentOn}
                    compact
                  />
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}
      <Block title="Returned to me" info={d.returned.info} testId="dash-returned">
        {d.returned.items.length === 0 ? (
          <Empty>Nothing has been sent back to you.</Empty>
        ) : (
          <ul className="divide-y">
            {d.returned.items.map((i) => (
              <li key={i.quoteNumber} className="grid gap-1 py-2 text-sm">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    {quoteLink(i.quoteNumber)}{' '}
                    <span className="text-muted-foreground text-xs">{i.account}</span>
                  </span>
                  <span className="text-emphasis text-xs font-semibold" data-testid="returned-why">
                    {i.reason ?? 'Reason not recorded'}
                    {/* UX-013: the gate by its configured label, never its number. */}
                    {returnedAt(config, i.gateKey, ' · returned at ')}
                  </span>
                </span>
                {i.note && <span className="text-foreground-2">{i.note}</span>}
                <span className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
                  {i.returnedBy && <span>By {i.returnedBy}</span>}
                  {i.returnedAt && <span>{absoluteTime(i.returnedAt)}</span>}
                  {i.draftId ? (
                    <Link
                      to="/intake/new"
                      search={{ draft: i.draftId }}
                      className="text-emphasis font-medium hover:underline"
                    >
                      Continue the rework draft
                      <span className="sr-only"> of {i.quoteNumber}</span>
                    </Link>
                  ) : (
                    <Link
                      to="/quotes/$quoteNumber"
                      params={{ quoteNumber: i.quoteNumber }}
                      className="text-emphasis font-medium hover:underline"
                    >
                      Open to start the rework
                      <span className="sr-only"> of {i.quoteNumber}</span>
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Block>
      <Block title="My drafts" info={d.drafts.info} testId="dash-drafts">
        {d.drafts.items.length === 0 ? (
          <Empty>
            No unfinished intakes. Start a new one when a Salesforce opportunity is ready.
          </Empty>
        ) : (
          <ul className="divide-y">
            {d.drafts.items.map((i) => (
              <li
                key={i.draftId}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="grid min-w-0">
                  <span className="truncate font-medium">
                    {i.opportunity ?? 'Untitled draft'}
                    {i.reworkOfQuoteNumber ? ` · rework of ${i.reworkOfQuoteNumber}` : ''}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    Step {i.step} of 4 · saved {absoluteTime(i.updatedAt)}
                  </span>
                </span>
                <Link
                  to="/intake/new"
                  search={{ draft: i.draftId }}
                  className="text-emphasis text-sm font-medium hover:underline"
                >
                  Resume
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Block>
      <Block
        title="My open quotes by stage"
        info={d.pipeline.info}
        testId="dash-my-pipeline"
        className="lg:col-span-2"
        action={
          <MoreLink to="/quotes" search={{ kam: 'me', status: 'open' }}>
            See all my quotes
          </MoreLink>
        }
      >
        {d.pipeline.total === 0 ? (
          <Empty>You have no open quotes.</Empty>
        ) : (
          <StageBoard p={d.pipeline} />
        )}
      </Block>
      <Block
        title="Proposals expiring soon"
        info={d.expiring.info}
        testId="dash-expiring"
        action={<MoreLink to="/proposals">Open my proposals</MoreLink>}
      >
        {d.expiring.items.length === 0 ? (
          <Empty>No proposals end within {d.expiring.withinDays} days.</Empty>
        ) : (
          <Expiring items={d.expiring.items} withinDays={d.expiring.withinDays} />
        )}
      </Block>
      <Block
        title="My outcome capture rate"
        info={d.capture.info}
        term="outcome_capture_rate"
        testId="dash-capture"
      >
        <Stat
          label="Outcome capture rate"
          value={fmtPct(r.captureRate)}
          hint={captureHint(r)}
          {...(r.lowCapture ? { tone: 'alert' as const } : {})}
        />
        {r.goneDark > 0 && (
          <p className="text-foreground-2 text-sm">
            {r.goneDark} {r.goneDark === 1 ? 'proposal is' : 'proposals are'} past validity with no
            outcome. Record what happened to bring the rate up.
          </p>
        )}
      </Block>
    </>
  );
}

function SalesLeader({ d }: { d: SalesLeaderDashboard }) {
  return (
    <>
      <Block
        title="To qualify"
        info={d.toQualify.info}
        testId="dash-to-qualify"
        action={
          <MoreLink to="/approvals" search={{ tab: 'to-qualify' }}>
            Open the qualification queue
          </MoreLink>
        }
      >
        <Stat label="Waiting for your decision" value={fmtCount(d.toQualify.count)} />
        {d.toQualify.items.length === 0 ? (
          <Empty>No intakes are waiting for qualification.</Empty>
        ) : (
          <QuoteList items={d.toQualify.items} ageLabel="waiting" />
        )}
      </Block>
      {/* FB-26 (N17-31): proposals the sales leader qualified that are about to expire, or have. */}
      <Block title="Expiring soon" info={d.expiring.info} testId="dash-sl-expiring">
        <Stat
          label={
            d.expiring.scope === 'qualified'
              ? 'Quotes you qualified, ending or ended'
              : 'Proposals ending or ended'
          }
          value={fmtCount(d.expiring.count)}
          tone={d.expiring.count > 0 ? 'alert' : 'default'}
        />
        {d.expiring.items.length === 0 ? (
          <Empty>No proposals end within {d.expiring.withinDays} days.</Empty>
        ) : (
          <Expiring items={d.expiring.items} withinDays={d.expiring.withinDays} />
        )}
      </Block>
      <Block
        title="Pending override requests"
        info={d.pendingOverrides.info}
        testId="dash-overrides"
        action={
          <MoreLink to="/approvals" search={{ tab: 'overrides' }}>
            Review overrides
          </MoreLink>
        }
      >
        <Stat label="Waiting for an approver" value={fmtCount(d.pendingOverrides.count)} />
        {d.pendingOverrides.items.length === 0 ? (
          <Empty>No override requests are waiting.</Empty>
        ) : (
          <ul className="divide-y">
            {d.pendingOverrides.items.map((o) => (
              <li key={o.overrideId} className="grid gap-0.5 py-2 text-sm">
                <span>
                  {quoteLink(o.quoteNumber)}{' '}
                  <span className="text-muted-foreground text-xs">· {o.field}</span>
                </span>
                <span className="text-muted-foreground text-xs">
                  {o.requestedBy ?? 'Unknown'} · {absoluteTime(o.requestedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Block>
      <Block
        title="Team pipeline by stage"
        info={d.pipeline.info}
        testId="dash-team-pipeline"
        className="lg:col-span-2"
      >
        {d.pipeline.total === 0 ? (
          <Empty>No open quotes.</Empty>
        ) : (
          <StageBoard p={d.pipeline} drill />
        )}
      </Block>
      <Block
        title="Proposals with no outcome past validity"
        info={d.lackingOutcomes.info}
        testId="dash-lacking"
        className="lg:col-span-2"
      >
        <Stat
          label="Past validity, no outcome"
          value={fmtCount(d.lackingOutcomes.count)}
          tone={d.lackingOutcomes.count > 0 ? 'alert' : 'default'}
        />
        {d.lackingOutcomes.items.length === 0 ? (
          <Empty>Every proposal past its validity date has an outcome.</Empty>
        ) : (
          <Expiring items={d.lackingOutcomes.items} withinDays={0} />
        )}
      </Block>
    </>
  );
}

function Engineering({ d }: { d: EngineeringDashboard }) {
  return (
    <>
      <QueueBlock q={d.queue} title="Queue health" testId="dash-queue" />
      <Block title="Open load per engineer" info={d.load.info} testId="dash-load">
        {d.load.items.length === 0 ? (
          <Empty>The queue is empty.</Empty>
        ) : (
          <ul className="divide-y">
            {d.load.items.map((l) => (
              <li
                key={l.engineerId ?? 'none'}
                className="flex items-center justify-between gap-2 py-2 text-sm"
              >
                <span className={cn(l.engineerId === null && 'text-emphasis font-medium')}>
                  {l.name}
                </span>
                <span className="font-medium tabular-nums">{l.open}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>
      <Block title="Time to assign and to decide" info={d.timeToAssign.info} testId="dash-medians">
        <div className="grid grid-cols-2 gap-2">
          <Stat
            label="Median time to assign"
            value={fmtDays(d.timeToAssign.medianDays)}
            hint={`${d.timeToAssign.n} assignments`}
            info={d.timeToAssign.info}
            testId="stat-time-to-assign"
          />
          <Stat
            label="Median: assigned to decision"
            value={fmtDays(d.assignToG2.medianDays)}
            hint={`${d.assignToG2.n} decisions`}
            info={d.assignToG2.info}
            testId="stat-assign-to-g2"
          />
        </div>
      </Block>
      <Block
        title="Returned to the KAM: top reasons"
        info={d.returned.info}
        testId="dash-returned-reasons"
      >
        {d.returned.reasons.length === 0 ? (
          <Empty>Nothing has been returned to a KAM in this period.</Empty>
        ) : (
          <>
            <p className="text-sm">
              <span className="font-display text-2xl tabular-nums">{d.returned.total}</span>{' '}
              returned. Most common reasons:
            </p>
            <ol className="divide-y">
              {d.returned.reasons.map((r) => (
                <li key={r.label} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>{r.label}</span>
                  <span className="font-medium tabular-nums">{r.count}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </Block>
      {d.role === 'Engineer' && (
        <Block
          title="Assigned to me"
          info={d.mine.info}
          testId="dash-mine"
          className="lg:col-span-2"
        >
          {d.mine.items.length === 0 ? (
            <Empty>Nothing is assigned to you.</Empty>
          ) : (
            <QuoteList items={d.mine.items} task="engineering" />
          )}
        </Block>
      )}
    </>
  );
}

function Pricing({ d }: { d: PricingDashboard }) {
  return (
    <>
      <QueueBlock q={d.queue} title="Quoting queue" testId="dash-queue" />
      {d.load && (
        <Block
          title="Open load per pricer"
          info={d.load.info}
          testId="dash-pricer-load"
          action={<MoreLink to="/queue/pricing">Assign in the queue</MoreLink>}
        >
          {d.load.items.length === 0 ? (
            <Empty>The queue is empty.</Empty>
          ) : (
            <ul className="divide-y">
              {d.load.items.map((l) => (
                <li
                  key={l.pricerId ?? 'none'}
                  className="flex items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className={cn(l.pricerId === null && 'text-emphasis font-medium')}>
                    {l.name}
                  </span>
                  <span className="font-medium tabular-nums">{l.open}</span>
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}
      <Block
        title="Capital readiness pending"
        info={d.capitalPending.info}
        testId="dash-capital-pending"
      >
        <Stat
          label="Quotes waiting on capital"
          value={fmtCount(d.capitalPending.count)}
          tone={d.capitalPending.count > 0 ? 'alert' : 'default'}
        />
      </Block>
      <Block
        title="Median time in Quoting"
        info={d.medianInQuoting.info}
        testId="dash-median-quoting"
      >
        <Stat
          label="Median days in Quoting"
          value={fmtDays(d.medianInQuoting.medianDays)}
          hint={`${d.medianInQuoting.n} completed stays`}
        />
      </Block>
    </>
  );
}

function Approver({ d }: { d: ApproverDashboard }) {
  return (
    <>
      <Block
        title="Waiting for Final Review"
        info={d.pending.info}
        testId="dash-pending"
        action={
          <MoreLink to="/approvals" search={{ tab: 'final-review' }}>
            Open final review
          </MoreLink>
        }
      >
        <Stat label="Waiting for a decision" value={fmtCount(d.pending.count)} />
        {d.pending.items.length === 0 ? (
          <Empty>Nothing is waiting for you.</Empty>
        ) : (
          <QuoteList items={d.pending.items} ageLabel="waiting" />
        )}
      </Block>
      <Block title="Decided recently" info={d.decided.info} testId="dash-decided">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Final Review decisions" value={fmtCount(d.decided.total)} />
          <Stat label="Yours" value={fmtCount(d.decided.mine)} />
        </div>
        {d.decided.byOutcome.length > 0 && (
          <ul className="flex flex-wrap gap-2 text-sm">
            {d.decided.byOutcome.map((o) => (
              <li
                key={o.key}
                className="rounded-pill bg-secondary text-secondary-foreground px-3 py-1"
              >
                {o.label}: <span className="font-semibold tabular-nums">{o.count}</span>
              </li>
            ))}
          </ul>
        )}
        {d.decided.recent.length === 0 ? (
          <Empty>No final review decisions in this period.</Empty>
        ) : (
          <ul className="divide-y">
            {d.decided.recent.map((r) => (
              <li
                key={`${r.quoteNumber}-${r.decidedAt}`}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span>
                  {quoteLink(r.quoteNumber)}{' '}
                  <span className="text-muted-foreground text-xs">· {r.outcomeLabel}</span>
                </span>
                <span className="text-muted-foreground text-xs">
                  {r.decidedBy ?? 'Unknown'} · {absoluteTime(r.decidedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </>
  );
}

function Leadership({ d }: { d: LeadershipDashboard }) {
  return (
    <>
      <div
        className="grid gap-3 sm:grid-cols-2 lg:col-span-2 lg:grid-cols-4"
        data-testid="dash-kpis"
      >
        <Stat
          label="Open quotes"
          value={fmtCount(d.openQuotes.count)}
          hint={`${fmtUsd(d.openQuotes.sfAmount)} ${d.openQuotes.amountLabel}`}
          info={d.openQuotes.info}
        />
        <Stat
          label="Median: intake to Final Review decision"
          value={fmtDays(d.endToEnd.medianDays)}
          hint={`${d.endToEnd.n} quotes, holds excluded`}
          info={d.endToEnd.info}
        />
        <Stat
          label="First-pass intake completeness"
          value={fmtPct(d.firstPass.rate)}
          hint={`${d.firstPass.resolved} resolved intakes`}
          info={d.firstPass.info}
        />
        <Stat
          label="Win rate pairs with capture"
          value={fmtPct(d.outcomes.rates.winRate)}
          hint="See the pair below"
          info={d.outcomes.info}
        />
      </div>
      <Block
        title="Win rate and outcome capture"
        info={d.outcomes.info}
        testId="dash-outcomes"
        className="lg:col-span-2"
      >
        <RatePair
          rates={d.outcomes.rates}
          info={d.outcomes.info}
          captureInfo={d.outcomes.info}
          lowCaptureBelow={d.outcomes.lowCaptureBelow}
          testId="dash-rate-pair"
        />
      </Block>
      <Block
        title="Pipeline by stage"
        info={d.pipeline.info}
        testId="dash-pipeline"
        className="lg:col-span-2"
        // FB-18 (W13-29): Analytics is the other view of the Command Center.
        action={
          <MoreLink to="/" search={{ view: 'analytics' }}>
            Open full analytics
          </MoreLink>
        }
      >
        {d.pipeline.total === 0 ? (
          <Empty>No open quotes.</Empty>
        ) : (
          <StageBoard p={d.pipeline} drill />
        )}
      </Block>
    </>
  );
}

export function RoleDashboard({ role }: { role: DashboardRole }) {
  const q = useQuery<DashboardResponse>({
    queryKey: ['dashboard', role],
    queryFn: () => api.dashboard(role),
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });
  if (q.isPending) {
    return (
      <>
        <SkeletonCard />
        <SkeletonCard />
      </>
    );
  }
  if (q.error) {
    return (
      <div className="lg:col-span-2">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  }
  const d = q.data;
  switch (d.role) {
    case 'KAM':
      return <Kam d={d} />;
    case 'SalesLeader':
      return <SalesLeader d={d} />;
    case 'EngLead':
    case 'Engineer':
      return <Engineering d={d} />;
    case 'Pricing':
    case 'PricingLead':
      return <Pricing d={d} />;
    case 'Approver':
      return <Approver d={d} />;
    case 'Leadership':
      return <Leadership d={d} />;
  }
}
