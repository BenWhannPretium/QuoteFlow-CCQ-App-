import type {
  CommentMention,
  PublicConfigResponse,
  TimelineFilter,
  TimelineItem as TimelineEntry,
} from '@ccq/contracts';
import { formatCapitalUsd, itemName } from '@ccq/domain';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareIcon, RotateCcwIcon } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';

import { AttachmentDownloadLink } from '@/components/attachments/Attachments';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { stageLabel, usePublicConfig } from '@/config/public-config';
import { api, isApiError } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { holdEndedSummary, holdSummary } from '@/lib/hold-text';
import { absoluteTime, calendarDate } from '@/lib/time';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { valueListLabel } from '@/lib/value-label';

import { CommentBody } from './CommentBody';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { quoteQueryKey } from './GateDecisionDialog';
import { formatOverrideValue, overrideInboxQueryKey, timelineQueryKey } from './Overrides';
import { SkeletonRows } from './Skeletons';
import { Timeline, type TimelineItem } from './Timeline';

const FILTERS: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'decisions', label: 'Decisions' },
  { key: 'overrides', label: 'Overrides' },
  { key: 'files', label: 'Files' },
  { key: 'comments', label: 'Comments' },
];

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
/** 53 / 53.5 (up to one decimal; the stored score has two). */
const formatScore = (n: number) => String(Math.round(n * 10) / 10);

/**
 * FB-27 (N17-34): a file event's name opens the file through the audited download (the same permission
 * as the Attachments tab). A file that has been removed, or an event with no file id, is plain text.
 */
function fileName(p: Record<string, unknown>) {
  const name = str(p.fileName) ?? 'file';
  const id = str(p.attachmentId);
  return id && p.fileRemoved !== true ? (
    <AttachmentDownloadLink id={id} fileName={name} className="inline break-all" />
  ) : (
    name
  );
}
const humanize = (type: string) => type.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Title, detail and marker colour for one activity event, from config labels. */
export function describeEvent(
  e: TimelineEntry,
  config: PublicConfigResponse | undefined,
): Pick<TimelineItem, 'title' | 'detail' | 'kind'> {
  const p = e.payload;
  const field = str(p.field) ?? '';
  const fieldLabel = str(p.fieldLabel) ?? humanize(field);
  const value = (v: unknown) => formatOverrideValue(field, v, config);
  const note = (text: string | null) =>
    text ? <p className="whitespace-pre-line">{text}</p> : undefined;
  switch (e.type) {
    case 'quote_created':
      // FB-26 (N17-30): a linked re-quote names the expired quote it re-quotes.
      // FB-62 (N1210-25): with the expiry, and "nothing has changed" when it was started that way.
      return {
        title: str(p.requoteOf)
          ? str(p.requoteExpiredOn)
            ? `Quote created: re-quote after expiry (${str(p.requoteOf)} expired ${calendarDate(str(p.requoteExpiredOn))})`
            : `Quote created as a re-quote of ${str(p.requoteOf)}`
          : 'Quote created from the Salesforce opportunity',
        detail:
          p.requoteMode === 'unchanged'
            ? note(
                'Nothing changed for the customer: the engineering inputs and capacity rows were copied; Engineering re-confirms them.',
              )
            : undefined,
        kind: 'stage',
      };
    // FB-26 (N17-30): on the expired quote, the linked re-quote started and created.
    case 'requote_started':
      return { title: 'Linked re-quote started', detail: note(str(p.note)), kind: 'stage' };
    // FB-62 (N1210-25): "Nothing has changed" confirmed on an unchanged re-quote.
    case 'requote_unchanged_confirmed':
      return {
        title: 'Re-quote confirmed unchanged',
        detail: note('Cost lines, pack-out and capacity rechecked; nothing changed.'),
        kind: 'stage',
      };
    case 'requoted_as':
      return { title: `Re-quoted as ${str(p.quoteNumber) ?? 'a new quote'}`, kind: 'stage' };
    case 'quote_resubmitted':
      return { title: 'Resubmitted after rework', kind: 'stage' };
    case 'gate_decided': {
      const gate = str(p.gateKey) ?? '';
      const outcome = config?.outcomes.find((o) => o.gateKey === gate && o.key === p.outcomeKey);
      const reason = config?.reasonCodes.find(
        (r) => r.code === p.reasonCode && r.context === outcome?.reasonContext,
      );
      return {
        title:
          `${gate} ${config?.gates.find((g) => g.key === gate)?.label ?? ''} → ${outcome?.label ?? str(p.outcomeKey) ?? ''}`.replace(
            /\s+/g,
            ' ',
          ),
        detail:
          reason || p.note ? (
            <>
              {reason && <p>Reason: {reason.label}</p>}
              {note(str(p.note))}
            </>
          ) : undefined,
        kind: 'gate',
      };
    }
    case 'stage_changed':
      return {
        title: `Moved to ${stageLabel(config, str(p.to) ?? '')}`,
        detail: p.from ? <p>From {stageLabel(config, str(p.from) ?? '')}</p> : undefined,
        kind: 'stage',
      };
    // FB-17 (W13-26): a hold says why, who owns it and when it is reviewed; the entry's actor is who
    // placed it. An entry recorded before FB-17 carries none of that and reads "On hold".
    case 'hold_started': {
      const reason =
        str(p.reasonLabel) ??
        config?.reasonCodes.find((r) => r.context === 'hold' && r.code === p.reasonCode)?.label;
      return {
        title: holdSummary({
          reasonLabel: reason ?? null,
          ownerName: str(p.ownerName),
          reviewDate: str(p.reviewDate),
        }),
        detail: note(str(p.note)),
        kind: 'stage',
      };
    }
    case 'hold_ended':
      return {
        title: holdEndedSummary({ actorName: e.actorName, outcomeLabel: str(p.outcomeLabel) }),
        kind: 'stage',
      };
    // FB-17 (W13-22): a G2 Advance whose preliminary capital says capital is needed.
    case 'capital_needed':
      return {
        title:
          typeof p.prelimCapitalUsd === 'number'
            ? `Capital needed: preliminary capital ${formatCapitalUsd(p.prelimCapitalUsd)}`
            : 'Capital needed',
        detail: (
          <p>
            {p.capitalLikelySet
              ? 'The quote is now flagged capital likely. Capital readiness starts as pending.'
              : 'Capital readiness starts as pending.'}
          </p>
        ),
        kind: 'gate',
      };
    // FB-21 (N17-21): "Payback requested from Finance by <name>", "Payback request withdrawn: <reason>".
    case 'payback_requested':
      return {
        title: `Payback requested from Finance${str(p.byName) ? ` by ${str(p.byName)}` : ''}`,
        detail: note(str(p.note)),
        kind: 'gate',
      };
    // FB-31 (N19-07): a payment-terms exception names who decides it (its tier of terms_exception_routes).
    case 'terms_exception_requested': {
      const terms = valueListLabel(config, 'requested_payment_terms', str(p.paymentTermsCode));
      return {
        title: `Payment-terms exception${terms ? ` (${terms})` : ''}${str(p.approver) ? `: waiting for ${str(p.approver)}` : ''}`,
        ...(p.documentRequired === true
          ? { detail: note('A supporting document is needed before it can be approved.') }
          : {}),
        kind: 'gate',
      };
    }
    case 'terms_exception_decided': {
      const terms = valueListLabel(config, 'requested_payment_terms', str(p.paymentTermsCode));
      return {
        title: `Payment-terms exception ${p.decision === 'approved' ? 'approved' : 'rejected'}${terms ? ` (${terms})` : ''}${str(p.approver) ? ` by ${str(p.approver)}` : ''}`,
        detail: note(str(p.rationale)),
        kind: 'gate',
      };
    }
    case 'payback_request_withdrawn':
      return {
        title: `Payback request withdrawn${str(p.reason) ? `: ${str(p.reason)}` : ''}`,
        kind: 'gate',
      };
    case 'version_bumped':
      return { title: `New version: v${String(p.from)} → v${String(p.to)}`, kind: 'system' };
    case 'proposal_released':
      return {
        title: 'Proposition released: the proposal can go to the customer',
        detail: (
          <p>
            {[
              str(p.issuedAt) && `Issued ${absoluteTime(str(p.issuedAt)!)}`,
              str(p.validityUntil) &&
                `valid until ${str(p.validityUntil)}${typeof p.validityDays === 'number' ? ` (${p.validityDays} days)` : ''}`,
            ]
              .filter(Boolean)
              .join(', ')}
          </p>
        ),
        kind: 'gate',
      };
    case 'quote_closed':
      return {
        title: `Closed${str(p.closeAs) ? ` (${humanize(str(p.closeAs)!)})` : ''}`,
        kind: 'stage',
      };
    case 'priority_tier_changed':
      return {
        title: `Priority tier ${value(p.from)} → ${value(p.to)}`,
        detail: p.overridden ? <p>The displayed tier stays overridden.</p> : undefined,
        kind: 'system',
      };
    // FB-27 (N17-15): "Priority score up 53 → 61 (Standard)", with the tier change in the same line.
    case 'priority_score_changed': {
      const from = typeof p.from === 'number' ? p.from : null;
      const to = typeof p.to === 'number' ? p.to : null;
      const tier = (key: unknown) =>
        typeof key === 'string' && key
          ? (config?.tiers.find((t) => t.tier === key)?.label ?? key)
          : null;
      const tierFrom = tier(p.tierFrom);
      const tierTo = tier(p.tierTo);
      const direction =
        from !== null && to !== null ? (to > from ? 'up' : to < from ? 'down' : null) : null;
      const scores =
        from !== null && to !== null ? ` ${formatScore(from)} → ${formatScore(to)}` : '';
      const tierText =
        p.tierChanged === true && tierFrom && tierTo
          ? ` (tier ${tierFrom} → ${tierTo})`
          : tierTo
            ? ` (${tierTo})`
            : '';
      return {
        title: `Priority score${direction ? ` ${direction}` : ' changed'}${scores}${tierText}`,
        detail: (
          <>
            {p.trigger === 'model_change' && (
              <p className="text-muted-foreground text-xs">A new scoring model was activated.</p>
            )}
            {p.overridden === true && <p>The displayed tier stays overridden.</p>}
          </>
        ),
        kind: 'system',
      };
    }
    case 'override_requested':
      return {
        title: `${fieldLabel} override requested: ${value(p.from)} → ${value(p.to)}`,
        detail: note(str(p.justification)),
        kind: 'override',
      };
    case 'override_applied':
      return {
        title: `${fieldLabel} overridden: ${value(p.from)} → ${value(p.to)}`,
        detail: (
          <>
            {note(str(p.justification))}
            {p.approvalMode === 'self' && (
              <p className="text-muted-foreground text-xs">
                Self-applied{p.source === 'intake' ? ' at intake' : ''}, logged.
              </p>
            )}
            {str(p.note) && (
              <p className="text-muted-foreground text-xs">Approver: {str(p.note)}</p>
            )}
          </>
        ),
        kind: 'override',
      };
    case 'override_rejected':
      return {
        title: `${fieldLabel} override rejected (${value(p.to)})`,
        detail: note(str(p.note)),
        kind: 'override',
      };
    case 'override_reverted':
      return {
        title: `${fieldLabel} override reverted: back to ${value(p.to)}`,
        kind: 'override',
      };
    case 'ship_to_overridden':
      return {
        title: 'Ship-to overridden at intake',
        detail: note(str(p.reason)),
        kind: 'override',
      };
    case 'attachment_uploaded': {
      // FB-07 (F-074): a Quoting model names its step and version ("Costing model v2 uploaded").
      const model = MODEL_STEP[str(p.kind) ?? ''];
      if (model && typeof p.version === 'number') {
        return {
          title: (
            <>
              {model} v{p.version} uploaded: {fileName(p)}
            </>
          ),
          detail:
            p.version > 1 ? (
              <p className="text-muted-foreground text-xs">
                Replaces version {p.version - 1}, which stays in the history.
              </p>
            ) : undefined,
          kind: 'file',
        };
      }
      return {
        title: <>File uploaded: {fileName(p)}</>,
        kind: 'file',
      };
    }
    // The removed file's name stays plain text (there is nothing to open).
    case 'attachment_removed':
      return { title: `File removed: ${str(p.fileName) ?? 'file'}`, kind: 'file' };
    // FB-20 (F-070): the customer offer letter. The file itself is on the Customer decision card.
    case 'offer_letter_generated': {
      const items = typeof p.itemCount === 'number' ? p.itemCount : null;
      return {
        title:
          typeof p.letterNo === 'number'
            ? `Offer letter ${p.letterNo} generated`
            : 'Offer letter generated',
        detail: (
          <p>
            {[
              items !== null && `${items} item${items === 1 ? '' : 's'}`,
              p.wordingApproved === false && 'draft wording (not yet approved by Legal)',
            ]
              .filter(Boolean)
              .join(', ') || 'Word document'}
          </p>
        ),
        kind: 'file',
      };
    }
    // B-10 engineering queue and review. Payloads carry field names only (never commercial values).
    case 'engineer_assigned':
      return {
        title: str(p.from)
          ? `Reassigned from ${str(p.fromName) ?? 'an engineer'} to ${str(p.toName) ?? 'an engineer'}`
          : `Assigned to ${str(p.toName) ?? 'an engineer'}`,
        kind: 'system',
      };
    // FB-36 (N1201-11): the NPI hand-off lead's assignment; the first one accepts the hand-off.
    case 'handoff_npi_assigned':
      return {
        title: str(p.from)
          ? `NPI project engineer changed from ${str(p.fromName) ?? 'someone'} to ${str(p.toName) ?? 'someone'}`
          : p.accepted === true
            ? `Hand-off accepted: NPI project engineer ${str(p.toName) ?? 'assigned'}`
            : `NPI project engineer assigned: ${str(p.toName) ?? 'someone'}`,
        kind: 'system',
      };
    // FB-36 (N1201-12): a CSR lead assigned the CSR.
    case 'handoff_csr_assigned':
      return {
        title: str(p.from)
          ? `CSR changed from ${str(p.fromName) ?? 'someone'} to ${str(p.toName) ?? 'someone'}`
          : `CSR assigned: ${str(p.toName) ?? 'someone'}`,
        kind: 'system',
      };
    // FB-39 (N1203-13): the promise date on the hand-off; a change carries its reason.
    case 'handoff_promise_date_set': {
      const from = str(p.from);
      const to = str(p.to);
      return {
        title: !from
          ? `Promise date set: ${calendarDate(to)}`
          : !to
            ? `Promise date cleared (was ${calendarDate(from)})`
            : `Promise date changed from ${calendarDate(from)} to ${calendarDate(to)}`,
        detail: str(p.reason) ? <p>{str(p.reason)}</p> : undefined,
        kind: 'system',
      };
    }
    // FB-16 (W13-15): the second assignee, who works the capacity part.
    case 'scheduler_assigned':
      return {
        title: !str(p.to)
          ? `Production scheduler removed${str(p.fromName) ? ` (${str(p.fromName)})` : ''}`
          : str(p.from)
            ? `Production scheduler changed from ${str(p.fromName) ?? 'someone'} to ${str(p.toName) ?? 'someone'}`
            : `Production scheduler assigned: ${str(p.toName) ?? 'someone'}`,
        kind: 'system',
      };
    // FB-16 (W13-17, W13-18): the capacity sign-off. A block names its reason in the title (it also
    // sends the work back to the engineer); an approval made with the G2 decision says so.
    case 'capacity_signoff': {
      const by = str(p.byName) ? ` by ${str(p.byName)}` : '';
      if (p.status === 'blocked') {
        return {
          title: `Capacity blocked${str(p.note) ? `: ${str(p.note)}` : ''}`,
          detail: (
            <p className="text-muted-foreground text-xs">
              Blocked{by}. The work went back to the engineer.
            </p>
          ),
          kind: 'system',
        };
      }
      if (p.status === 'approved') {
        return {
          title: `Capacity approved${by}`,
          detail: (
            <>
              {p.inDecision === true && (
                <p className="text-muted-foreground text-xs">
                  Signed off together with the feasibility decision.
                </p>
              )}
              {note(str(p.note))}
            </>
          ),
          kind: 'system',
        };
      }
      return { title: `Capacity sign-off undone${by}`, kind: 'system' };
    }
    // UX-008: the event is the "Start review" button (the stored type keeps its older name).
    case 'eng_review_accepted':
      return { title: 'Engineering review started', kind: 'system' };
    // Lead review (2026-10-30): the assignee submits to the lead; the lead may send it back.
    case 'lead_review_submitted':
      return {
        // FB-22 (N17-14): the production scheduler submits the capacity part on its own.
        title:
          p.part === 'capacity'
            ? 'Capacity submitted to the engineering lead'
            : `${p.kind === 'pricing' ? 'Pricing work' : 'Engineering review'} submitted to the ${p.kind === 'pricing' ? 'pricing' : 'engineering'} lead`,
        kind: 'system',
      };
    case 'lead_review_returned':
      return {
        // FB-16 (W13-19): a send-back to the production scheduler says so.
        title: `Sent back to ${str(p.toName) ?? `the ${p.kind === 'pricing' ? 'pricer' : 'engineer'}`}${p.to === 'scheduler' ? ' (production scheduler)' : ''}`,
        detail: note(str(p.note)),
        kind: 'system',
      };
    case 'eng_review_updated': {
      const fields = Array.isArray(p.fields)
        ? (p.fields as unknown[]).filter((f) => typeof f === 'string')
        : [];
      return {
        title: 'Engineering review updated',
        detail: fields.length ? (
          <p>
            {fields
              .map((f) =>
                humanize(
                  String(f)
                    .replace(/([a-z])([A-Z])/g, '$1_$2')
                    .toLowerCase(),
                ),
              )
              .join(', ')}
          </p>
        ) : undefined,
        kind: 'system',
      };
    }
    case 'capacity_evidence_updated':
      return {
        title: 'Capacity evidence updated',
        detail: (
          <p>
            {[
              Number(p.added) > 0 && `${Number(p.added)} added`,
              Number(p.updated) > 0 && `${Number(p.updated)} updated`,
              Number(p.removed) > 0 && `${Number(p.removed)} removed`,
            ]
              .filter(Boolean)
              .join(', ') || 'No rows'}
          </p>
        ),
        kind: 'system',
      };
    // UX-007 (FB-19): which item a rework removed, and whether engineering work went with it.
    case 'quote_item_removed': {
      const item =
        typeof p.itemNo === 'number' ? itemName(p.itemNo, str(p.label)) : (str(p.label) ?? 'Item');
      return {
        title: `${item} removed`,
        detail: p.workDiscarded === true ? <p>Its engineering work was discarded.</p> : undefined,
        kind: 'system',
      };
    }
    case 'sf_status_changed':
      return {
        title: str(p.sfStatusFlag)
          ? `Salesforce: opportunity ${humanize(str(p.sfStatusFlag)!).toLowerCase()}`
          : 'Salesforce: opportunity open again',
        kind: 'system',
      };
    default:
      return { title: humanize(e.type), kind: 'system' };
  }
}

/** The quote's timeline (F-08): filter chips, newest first, "Load older", comments and revert. */
export function QuoteTimeline({ quoteNumber }: { quoteNumber: string }) {
  const { data: config } = usePublicConfig();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [reverting, setReverting] = useState<string | null>(null);
  const query = useInfiniteQuery({
    queryKey: [...timelineQueryKey(quoteNumber), filter],
    queryFn: ({ pageParam }) => api.timeline(quoteNumber, { filter, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const revert = useMutation({
    mutationFn: (id: string) => api.revertOverride(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: quoteQueryKey(quoteNumber) }),
        queryClient.invalidateQueries({ queryKey: timelineQueryKey(quoteNumber) }),
        queryClient.invalidateQueries({ queryKey: overrideInboxQueryKey }),
      ]);
      toast.success({ title: 'Override reverted', description: 'The original value is back.' });
      setReverting(null);
    },
    onError: (err) => {
      // 5xx and network failures already toast globally; 4xx (409: changed since) are explained here.
      if (isApiError(err) && err.status < 500) {
        toast.error({ title: 'Could not revert', description: describeError(err).message });
      }
      setReverting(null);
    },
  });

  const entries = query.data?.pages.flatMap((p) => p.items) ?? [];
  const items: TimelineItem[] = entries.map((e) => {
    if (e.kind === 'comment') {
      return {
        id: e.id,
        at: e.at,
        title: (
          <span className="inline-flex items-center gap-1.5">
            <MessageSquareIcon className="text-muted-foreground size-3.5" aria-hidden="true" />
            Comment
          </span>
        ),
        actor: e.actorName ?? 'Someone',
        detail: <CommentBody body={e.comment?.body ?? ''} mentions={e.comment?.mentions ?? []} />,
        kind: 'note',
      };
    }
    return {
      id: e.id,
      at: e.at,
      actor: e.actorName ?? 'System',
      ...describeEvent(e, config),
      action: e.override?.canRevert ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setReverting(e.override!.id)}
          data-testid="revert-override"
        >
          <RotateCcwIcon aria-hidden="true" />
          Revert
        </Button>
      ) : undefined,
    };
  });

  return (
    <section className="grid gap-4" aria-labelledby="timeline-heading" data-testid="quote-timeline">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="timeline-heading" className="text-base font-semibold">
          Timeline
        </h2>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                'min-h-11 min-w-11 rounded-full border px-3 text-xs font-medium sm:min-h-8 sm:min-w-0',
                filter === f.key
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-line-strong bg-card hover:bg-accent',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <CommentComposer quoteNumber={quoteNumber} />

      {query.isPending && <SkeletonRows rows={4} />}
      {query.error && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && items.length === 0 && (
        <EmptyState
          icon={MessageSquareIcon}
          title="Nothing here yet"
          description={
            filter === 'all'
              ? 'Events and comments appear as the quote moves.'
              : 'Nothing of this kind yet.'
          }
        />
      )}
      {items.length > 0 && <Timeline items={items} label={`Timeline for ${quoteNumber}`} />}
      {query.hasNextPage && (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.fetchNextPage()}
            disabled={query.isFetchingNextPage}
          >
            Load older
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={reverting !== null}
        onOpenChange={(open) => !open && setReverting(null)}
        title="Revert this override?"
        description="The value goes back to exactly what it was before the override. This is logged."
        confirmLabel="Revert"
        busy={revert.isPending}
        onConfirm={() => reverting && revert.mutate(reverting)}
      />
    </section>
  );
}

/** "@ana" at the caret: the text being typed after an @, for the picker. */
const mentionQuery = (text: string, caret: number) =>
  /(?:^|\s)@([^\s@]{1,30})$/.exec(text.slice(0, caret))?.[1] ?? null;

/** Comment box with an @mention picker. Mentioned users are notified (B-18 delivers email). */

/** FB-07: the Quoting step each model belongs to, for the timeline. */
const MODEL_STEP: Record<string, string> = {
  cost_model: 'Costing model',
  roi_model: 'Payback model',
  price_table: 'Updated price table',
};

function CommentComposer({ quoteNumber }: { quoteNumber: string }) {
  const queryClient = useQueryClient();
  const ids = { box: useId(), list: useId() };
  const ref = useRef<HTMLTextAreaElement>(null);
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<CommentMention[]>([]);
  const [q, setQ] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const users = useQuery({
    queryKey: ['users', q],
    queryFn: () => api.searchUsers(q!),
    enabled: !!q && q.length >= 1,
    staleTime: 60_000,
  });
  const options = q ? (users.data?.items ?? []) : [];

  // DR-engineering-06: a double-click fires twice before React re-renders the disabled button; this
  // flag is set synchronously, so the second click sends nothing.
  const sending = useRef(false);
  const post = () => {
    if (sending.current || !body.trim()) return;
    sending.current = true;
    send.mutate(undefined, {
      onSettled: () => {
        sending.current = false;
      },
    });
  };
  const send = useMutation({
    mutationFn: () =>
      api.addComment(quoteNumber, {
        body,
        mentions: mentions.filter((m) => body.includes(`@${m.name}`)).map((m) => m.userId),
      }),
    onSuccess: async () => {
      setBody('');
      setMentions([]);
      await queryClient.invalidateQueries({ queryKey: timelineQueryKey(quoteNumber) });
    },
    onError: (err) => {
      if (isApiError(err) && err.status < 500) {
        toast.error({
          title: 'Could not post the comment',
          description: describeError(err).message,
        });
      }
    },
  });

  const pick = (u: { id: string; displayName: string }) => {
    const el = ref.current;
    const caret = el?.selectionStart ?? body.length;
    const before = body.slice(0, caret).replace(/@[^\s@]{1,30}$/, `@${u.displayName} `);
    const next = before + body.slice(caret);
    setBody(next);
    setMentions((m) =>
      m.some((x) => x.userId === u.id) ? m : [...m, { userId: u.id, name: u.displayName }],
    );
    setQ(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (options.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(options[Math.min(active, options.length - 1)]!);
        return;
      }
      if (e.key === 'Escape') {
        setQ(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim()) post();
  };

  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        post();
      }}
    >
      <label htmlFor={ids.box} className="sr-only">
        Add a comment
      </label>
      <div className="relative">
        <Textarea
          ref={ref}
          id={ids.box}
          value={body}
          maxLength={4000}
          placeholder="Add a comment. Type @ to mention someone; **bold**, _italic_ and - lists work."
          onChange={(e) => {
            setBody(e.target.value);
            setQ(mentionQuery(e.target.value, e.target.selectionStart));
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setTimeout(() => setQ(null), 150)}
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={ids.list}
          aria-autocomplete="list"
          aria-activedescendant={options.length > 0 ? `${ids.list}-${active}` : undefined}
          className="min-h-20"
          data-testid="comment-box"
        />
        {options.length > 0 && (
          <ul
            id={ids.list}
            role="listbox"
            aria-label="People"
            className="bg-popover text-popover-foreground absolute top-full left-0 z-20 mt-1 grid w-full max-w-sm rounded-md border p-1 shadow-md"
          >
            {options.map((u, i) => (
              <li
                key={u.id}
                id={`${ids.list}-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn(
                  'cursor-pointer rounded px-2 py-1.5 text-sm',
                  i === active && 'bg-accent',
                )}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(u);
                }}
              >
                <span className="font-medium">{u.displayName}</span>{' '}
                <span className="text-muted-foreground text-xs">{u.upn}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={!body.trim() || send.isPending}>
          Comment
        </Button>
      </div>
    </form>
  );
}
