import type {
  CerStatus,
  CustomerDecisionDetail,
  HandoffBody,
  QuoteDetail,
  SfStageComparison,
  ValidityStatus,
} from '@ccq/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlertIcon, ClockIcon, HandshakeIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { QuoteItemsList } from '@/components/QuoteItems';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { usePublicConfig } from '@/config/public-config';
import { api } from '@/lib/api';
import { revealCollapsed } from '@/lib/collapse';
import { readSfReminder, writeSfReminder } from '@/lib/sf-reminder';
import { absoluteTime, calendarDate } from '@/lib/time';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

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
import { quoteQueryKey, sfReminderKey } from '../GateDecisionDialog';
import { KeyValueGrid } from '../KeyValueGrid';
import { timelineQueryKey } from '../Overrides';
import { SalesforceLink } from '../SalesforceLink';
import { CsrAssignment, NpiAcceptance, npiAssignmentOn } from './HandoffAssignments';
import { HandoffCer } from './HandoffCer';
import { HandoffLegal } from './HandoffLegal';
import { PromiseDate } from './PromiseDate';
import { StartRequote } from './Requote';

// B-13: the Customer Decision header (validity countdown, SF stage side by side), the closure record
// and the hand-off record. B-26: the hand-off belongs to Stage 6 (Commit & Hand Off), where the CER is
// recorded as a reference (status, ID, approval date) and the receiving team accepts the hand-off.

/** B-26: CER status labels (the CER itself stays in Apex: a reference only). */
export const CER_STATUS_LABELS: Record<CerStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  not_approved: 'Not approved',
  not_required: 'Not required',
};

/** "12 days left" / "Last day" / "Expired 3 days ago", amber at ≤ the warning window, red once expired. */
export function ValidityChip({
  validity,
  className,
}: {
  validity: ValidityStatus;
  className?: string;
}) {
  if (validity.state === 'none' || validity.daysLeft === null) return null;
  const d = validity.daysLeft;
  const text =
    d < 0
      ? `Expired ${-d} day${d === -1 ? '' : 's'} ago`
      : d === 0
        ? 'Last valid day'
        : `${d} day${d === 1 ? '' : 's'} left`;
  return (
    <span
      data-testid="validity-chip"
      data-state={validity.state}
      title={`Valid until ${calendarDate(validity.validityUntil)}`}
      className={cn(
        'rounded-pill inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap',
        validity.state === 'valid' && 'bg-secondary text-foreground',
        validity.state === 'expiring' && 'bg-warning text-warning-foreground',
        validity.state === 'expired' && 'bg-destructive text-destructive-foreground',
        className,
      )}
    >
      <ClockIcon className="size-3.5" aria-hidden="true" />
      {text}
    </span>
  );
}

/** The SF stage next to the CCQ one, with a mismatch flag when they disagree on the outcome. */
export function SfStageCompare({ sf }: { sf: SfStageComparison }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="sf-stage">
      <span>{sf.sfStage ?? 'Not synced'}</span>
      {sf.mismatch && (
        <span
          data-testid="sf-mismatch"
          title={sf.reason ?? undefined}
          className="bg-warning text-warning-foreground rounded-pill inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold"
        >
          <CircleAlertIcon className="size-3.5" aria-hidden="true" />
          Mismatch
        </span>
      )}
      {sf.sfStatusFlag && (
        <span className="text-muted-foreground text-xs">
          (SF: {sf.sfStatusFlag.replace('_', ' ')})
        </span>
      )}
    </span>
  );
}

/** The header shown while the quote waits for the customer (and on closed quotes that got that far). */
export function CustomerDecisionHeader({ quote }: { quote: QuoteDetail }) {
  const cd = quote.customerDecision;
  if (!cd.proposalIssuedAt && quote.stageKey !== 'CUSTOMER_DECISION') return null;
  const waiting = quote.stageKey === 'CUSTOMER_DECISION' && quote.status !== 'closed';
  return (
    <section
      aria-label="Customer decision"
      data-testid="customer-decision-header"
      className="bg-card rounded-card grid gap-3 border p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">Customer decision</h2>
        {waiting && <ValidityChip validity={cd.validity} />}
        {cd.inNegotiation && (
          <span
            data-testid="negotiating-chip"
            title="The customer made a counter-offer that is inside the approved range."
            className="bg-secondary text-foreground rounded-pill inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold"
          >
            <HandshakeIcon className="size-3.5" aria-hidden="true" />
            In negotiation
          </span>
        )}
      </div>
      <KeyValueGrid
        columns={3}
        items={[
          {
            id: 'issued',
            label: 'Proposal issued',
            value: cd.proposalIssuedAt ? absoluteTime(cd.proposalIssuedAt) : null,
          },
          {
            id: 'valid',
            label: 'Valid until',
            value: calendarDate(cd.validity.validityUntil) || null,
          },
          { id: 'sf', label: 'Salesforce stage', value: <SfStageCompare sf={cd.sf} /> },
        ]}
      />
      {waiting && cd.validity.state === 'expired' && (
        <p role="status" className="text-sm" data-testid="validity-expired-note">
          The proposal validity has passed. Revalidate it with the customer, or record the outcome.
          Silence is not a loss: use “No response / Expired”.
        </p>
      )}
      {cd.sf.mismatch && cd.sf.reason && (
        <p className="text-muted-foreground text-xs">{cd.sf.reason}.</p>
      )}
      {/* FB-26 (N17-30): once the offer has expired, the late "yes" is a linked re-quote. */}
      <StartRequote quote={quote} />
    </section>
  );
}

/** How a closed quote closed: outcome, reason, owner, date and the deciding role (CR-39/40). */
export function ClosureCard({ closure }: { closure: CustomerDecisionDetail['closure'] }) {
  if (!closure) return null;
  return (
    // FB-44: `#closure` (claimed by `tabForHash` since FB-25) now lands here.
    <Card collapsible id="closure" data-testid="closure-card">
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold">
            Closed: {closure.outcomeLabel}
            <span className="text-muted-foreground ml-2 text-xs font-normal">
              {closure.kind === 'customer' ? 'Customer outcome' : 'Internal decision'}
            </span>
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <KeyValueGrid
          items={[
            { id: 'reason', label: 'Reason', value: closure.reasonLabel },
            { id: 'owner', label: 'Closure owner', value: closure.closureOwnerName },
            {
              id: 'closed',
              label: 'Closed',
              value: closure.closedAt ? absoluteTime(closure.closedAt) : null,
            },
            {
              id: 'by',
              label: 'Recorded by',
              value: closure.decidedByName
                ? `${closure.decidedByName}${closure.decidedByRoles.length ? ` (${closure.decidedByRoles.join(', ')})` : ''}`
                : null,
            },
            ...(closure.competitor
              ? [{ id: 'competitor', label: 'Competitor lost to', value: closure.competitor }]
              : []),
            ...(closure.note ? [{ id: 'note', label: 'Note', value: closure.note }] : []),
          ]}
        />
      </CardContent>
    </Card>
  );
}

type HandoffForm = {
  acceptanceEvidence: string;
  cerId: string;
  cerStatus: CerStatus;
  cerApprovedOn: string;
  receivingRole: string;
  receivingRoleOther: string;
  receivingContactName: string;
  acceptedOn: string;
  notes: string;
  complete: boolean;
  /** F-064: "Ready for CER development". */
  cerReady: boolean;
};

function formFrom(cd: CustomerDecisionDetail): HandoffForm {
  const h = cd.handoff;
  return {
    acceptanceEvidence: h?.acceptanceEvidence ?? '',
    cerId: h?.cerId ?? '',
    cerStatus: h?.cerStatus ?? 'pending',
    cerApprovedOn: h?.cerApprovedOn ?? '',
    receivingRole: h?.receivingRole ?? '',
    receivingRoleOther: h?.receivingRoleOther ?? '',
    receivingContactName: h?.receivingContactName ?? '',
    acceptedOn: h?.acceptedOn ?? '',
    notes: h?.notes ?? '',
    complete: h?.completed ?? false,
    cerReady: h?.cerReady ?? false,
  };
}

/** Stage 6 and the Closed – Won stage show the hand-off record. */
const HANDOFF_STAGES = new Set(['COMMIT_HANDOFF', 'AWARDED']);

/**
 * FB-15 (W13-10, Bailey Schmitt): a customer with no ERP account yet needs master-data setup during
 * commercial activation. Shown on the Commit & Hand Off view and the closed-won quote (this card shows in
 * both). The words are the app setting `customer_master_data_notice` (provisional); empty = no notice.
 */
export function MasterDataNotice({ quote }: { quote: QuoteDetail }) {
  const { data: config } = usePublicConfig();
  const text = config?.settings.customer_master_data_notice;
  if (quote.customerStatus !== 'not_yet_established' || typeof text !== 'string' || !text.trim()) {
    return null;
  }
  return (
    <div
      role="note"
      data-testid="master-data-notice"
      className="bg-warning text-warning-foreground flex items-start gap-2 rounded-md px-3 py-2 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

/**
 * The hand-off record (Stage 6, Commit & Hand Off; B-26). The CER is a reference only (no integration in
 * MVP): its status, ID and approval date. G6 Advance (close Won) needs the CER approved or not required
 * and the hand-off accepted by the receiving team. Editable by the KAM (own), a SalesLeader and Admin;
 * read-only for everyone else.
 */
export function HandoffCard({
  quote,
  autoFocus = false,
}: {
  quote: QuoteDetail;
  /** Open with focus on the form (right after recording Awarded). */
  autoFocus?: boolean;
}) {
  if (!HANDOFF_STAGES.has(quote.stageKey)) return null;
  // A new saved version (or the record the award just opened) starts the form from what is stored.
  return (
    <HandoffEditor
      key={quote.customerDecision.handoff?.updatedAt ?? 'none'}
      quote={quote}
      autoFocus={autoFocus}
    />
  );
}

function HandoffEditor({ quote, autoFocus }: { quote: QuoteDetail; autoFocus: boolean }) {
  const queryClient = useQueryClient();
  const cerRef = useRef<HTMLInputElement>(null);
  // After recording Awarded the decision dialog closes and hands focus back; move it to the next job.
  useEffect(() => {
    if (!autoFocus) return;
    const t = setTimeout(() => {
      // The hand-off card may be collapsed: open it, then focus once it is shown.
      revealCollapsed(cerRef.current);
      requestAnimationFrame(() => {
        cerRef.current?.focus();
        cerRef.current?.scrollIntoView({ block: 'center' });
      });
    }, 50);
    return () => clearTimeout(t);
  }, [autoFocus]);
  const cd = quote.customerDecision;
  const stored = formFrom(cd);
  const [form, setForm] = useState<HandoffForm>(stored);
  const [errors, setErrors] = useState<ServerError[]>([]);
  // FB-18 (W13-30): kept outside the editor, which is re-keyed by its own save.
  const status = useSaved(`handoff:${quote.quoteNumber}`);
  const set =
    <K extends keyof HandoffForm>(key: K) =>
    (value: HandoffForm[K]) =>
      setForm((f) => ({ ...f, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const body: HandoffBody = {};
      const changed = (k: keyof HandoffForm) => form[k] !== stored[k];
      const text = (
        k: Exclude<keyof HandoffForm, 'complete' | 'cerReady' | 'acceptanceEvidence' | 'cerStatus'>,
      ) => (form[k].trim() === '' ? null : form[k]);
      if (changed('acceptanceEvidence') && form.acceptanceEvidence)
        body.acceptanceEvidence = form.acceptanceEvidence as HandoffBody['acceptanceEvidence'];
      if (changed('cerStatus')) body.cerStatus = form.cerStatus;
      for (const k of [
        'cerId',
        'cerApprovedOn',
        'receivingRole',
        'receivingRoleOther',
        'receivingContactName',
        'acceptedOn',
        'notes',
      ] as const) {
        if (changed(k)) body[k] = text(k);
      }
      if (changed('complete')) body.complete = form.complete;
      if (changed('cerReady')) body.cerReady = form.cerReady;
      return api.updateHandoff(quote.quoteNumber, body);
    },
    onSuccess: async (res) => {
      setErrors([]);
      queryClient.setQueryData(quoteQueryKey(quote.quoteNumber), {
        ...quote,
        customerDecision: res.customerDecision,
      });
      // The G6 actions' "missing" list depends on the hand-off (CER, accepted), so refetch the quote.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: quoteQueryKey(quote.quoteNumber) }),
        queryClient.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) }),
      ]);
      status.markSaved();
      toast.success({
        title: res.customerDecision.handoff?.completed ? 'Hand-off accepted' : 'Hand-off saved',
      });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });

  const h = cd.handoff;
  const editable = cd.canEditHandoff;
  // FB-36 (N1201-11): with the NPI hand-off lead's assignment on, it records the acceptance, so the four
  // acceptance controls give way to a read-only block (the server refuses changes to them too).
  const npiOn = npiAssignmentOn(quote);
  const dirty = (Object.keys(form) as (keyof HandoffForm)[]).some((k) => form[k] !== stored[k]);

  return (
    <Card collapsible data-testid="handoff-card" id="handoff">
      <CardHeader>
        <CardTitle>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <HandshakeIcon className="size-4" aria-hidden="true" />
            Commit &amp; hand off
            {h && (
              <span
                data-testid="cer-status"
                className="bg-secondary text-foreground rounded-pill px-2 py-0.5 text-xs font-semibold"
              >
                CER: {CER_STATUS_LABELS[h.cerStatus]}
              </span>
            )}
            {h?.cerReady && (
              <span
                data-testid="cer-ready-badge"
                className="bg-secondary text-foreground rounded-pill px-2 py-0.5 text-xs font-semibold"
              >
                Ready for CER development
              </span>
            )}
            {h?.completed && (
              <span className="bg-success/15 text-success rounded-pill px-2 py-0.5 text-xs font-semibold">
                Hand-off accepted
              </span>
            )}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {/* FB-19 (W13-32): every item is handed off together. */}
        {quote.items.length > 1 && (
          <QuoteItemsList items={quote.items} title="Items" testId="handoff-items" />
        )}
        <MasterDataNotice quote={quote} />
        <p className="text-muted-foreground text-sm">
          {npiOn
            ? 'The customer said yes. Two things are left before the quote closes as won: record the capital request (CER) from Apex (its status, ID and approval date), and the NPI hand-off lead assigns an NPI project engineer, which accepts the hand-off. The CER must be approved or not required.'
            : 'The customer said yes. Two things are left before the quote closes as won: record the capital request (CER) from Apex (its status, ID and approval date), and name the team that accepted the hand-off. The CER must be approved or not required.'}
        </p>
        {/* FB-36 (N1201-11, N1201-12): each shows only while its setting is on. */}
        <NpiAcceptance quote={quote} />
        <CsrAssignment quote={quote} />
        {/* FB-39 (N1203-13): the promise date, saved on its own. */}
        <PromiseDate quote={quote} />
        {/* FB-26 (N17-32): the CER tool and template links, and the CER proof. */}
        <HandoffCer quote={quote} />
        {/* FB-52 (N1210-02): the Legal review, when it is recorded at Commit & Hand Off. */}
        {quote.stageKey === 'COMMIT_HANDOFF' && <HandoffLegal quote={quote} />}
        {!editable ? (
          <KeyValueGrid
            items={[
              { id: 'evidence', label: 'Acceptance evidence', value: h?.acceptanceEvidenceLabel },
              { id: 'acc-date', label: 'Accepted by the customer', value: h?.acceptanceDate },
              {
                id: 'cer-status',
                label: 'CER status',
                value: h ? CER_STATUS_LABELS[h.cerStatus] : null,
              },
              { id: 'cer', label: 'CER ID (Apex)', value: h?.cerId },
              { id: 'cer-on', label: 'CER approved on', value: h?.cerApprovedOn },
              {
                id: 'cer-ready',
                label: 'Ready for CER development',
                value: h?.cerReady
                  ? `Yes${h.cerReadyByName ? ` · ${h.cerReadyByName}` : ''}${h.cerReadyAt ? ` · ${absoluteTime(h.cerReadyAt)}` : ''}`
                  : 'No',
              },
              // FB-36: with the NPI assignment on, the acceptance block above says who and when.
              ...(npiOn
                ? []
                : [
                    {
                      id: 'role',
                      label: 'Receiving role',
                      value: h?.receivingRoleOther ?? h?.receivingRoleLabel,
                    },
                    { id: 'contact', label: 'Receiving contact', value: h?.receivingContactName },
                    { id: 'on', label: 'Accepted-by date', value: h?.acceptedOn },
                  ]),
              { id: 'notes', label: 'Notes', value: h?.notes },
            ]}
          />
        ) : (
          <form
            className="grid gap-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <div className="field-row grid gap-4 sm:grid-cols-2">
              <Field label="Acceptance evidence" error={errorFor(errors, 'acceptanceEvidence')}>
                {(id) => (
                  <NativeSelect
                    id={id}
                    value={form.acceptanceEvidence}
                    onChange={(e) => set('acceptanceEvidence')(e.target.value)}
                  >
                    {cd.acceptanceEvidenceOptions.map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <div className="grid content-start gap-1.5 text-sm" data-slot="field">
                <span className="font-medium">Accepted by the customer</span>
                {/* As tall as the select beside it, so the date sits on its text line. The inner span keeps
                    the spaces around "·" (a flex container would trim them). */}
                <span className="flex min-h-11 items-center sm:min-h-10">
                  <span>
                    {h?.acceptanceDate ?? '–'}
                    {h?.acceptanceDocumentUrl && (
                      <>
                        {' · '}
                        <a
                          href={h.acceptanceDocumentUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="underline underline-offset-4"
                        >
                          Document
                        </a>
                      </>
                    )}
                  </span>
                </span>
              </div>
              <Field
                label="CER status"
                hint="Where the capital request stands in Apex"
                error={errorFor(errors, 'cerStatus')}
              >
                {(id) => (
                  <NativeSelect
                    id={id}
                    value={form.cerStatus}
                    onChange={(e) => set('cerStatus')(e.target.value as CerStatus)}
                  >
                    {(Object.keys(CER_STATUS_LABELS) as CerStatus[]).map((k) => (
                      <option key={k} value={k}>
                        {CER_STATUS_LABELS[k]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <Field
                label="CER ID (Apex)"
                term="cer"
                hint={form.cerStatus === 'approved' ? 'Required when approved.' : 'Reference only.'}
                error={errorFor(errors, 'cerId')}
              >
                {(id) => (
                  <Input
                    id={id}
                    ref={cerRef}
                    value={form.cerId}
                    onChange={(e) => set('cerId')(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label="CER approved on"
                hint={form.cerStatus === 'approved' ? 'Required when approved.' : undefined}
                error={errorFor(errors, 'cerApprovedOn')}
              >
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    value={form.cerApprovedOn}
                    onChange={(e) => set('cerApprovedOn')(e.target.value)}
                  />
                )}
              </Field>
              {!npiOn && (
                <Field label="Receiving role" error={errorFor(errors, 'receivingRole')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      value={form.receivingRole}
                      onChange={(e) => set('receivingRole')(e.target.value)}
                    >
                      <option value="">Choose…</option>
                      {cd.receivingRoles.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
              )}
              {!npiOn && form.receivingRole === 'other' && (
                <Field label="Receiving team" error={errorFor(errors, 'receivingRoleOther')}>
                  {(id) => (
                    <Input
                      id={id}
                      value={form.receivingRoleOther}
                      onChange={(e) => set('receivingRoleOther')(e.target.value)}
                    />
                  )}
                </Field>
              )}
              {!npiOn && (
                <Field label="Receiving contact" error={errorFor(errors, 'receivingContactName')}>
                  {(id) => (
                    <Input
                      id={id}
                      value={form.receivingContactName}
                      onChange={(e) => set('receivingContactName')(e.target.value)}
                    />
                  )}
                </Field>
              )}
              {!npiOn && (
                <Field label="Accepted-by date" error={errorFor(errors, 'acceptedOn')}>
                  {(id) => (
                    <Input
                      id={id}
                      type="date"
                      value={form.acceptedOn}
                      onChange={(e) => set('acceptedOn')(e.target.value)}
                    />
                  )}
                </Field>
              )}
            </div>
            <Field label="Notes" error={errorFor(errors, 'notes')}>
              {(id) => (
                <Textarea
                  id={id}
                  value={form.notes}
                  onChange={(e) => set('notes')(e.target.value)}
                />
              )}
            </Field>
            {!npiOn && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={form.complete}
                  onChange={(e) => set('complete')(e.target.checked)}
                />
                Hand-off accepted by the receiving team
                <span className="text-muted-foreground text-xs">
                  Needs the receiving role, contact and accepted-by date.
                </span>
              </label>
            )}
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                data-testid="cer-ready-checkbox"
                checked={form.cerReady}
                disabled={!h}
                onChange={(e) => set('cerReady')(e.target.checked)}
              />
              Ready for CER development
              <span className="text-muted-foreground text-xs">
                {h
                  ? 'The capital in the quote was an estimate. Tick this when the capital request (CER) can be started. Your name and the time are recorded.'
                  : 'Available after the customer has awarded the quote.'}
              </span>
            </label>
            {h?.cerReady && h.cerReadyByName && (
              <p className="text-muted-foreground text-xs" data-testid="cer-ready-by">
                Marked ready by {h.cerReadyByName}
                {h.cerReadyAt ? ` on ${absoluteTime(h.cerReadyAt)}` : ''}.
              </p>
            )}
            {!npiOn && h?.completed && h.completedByName && (
              <p className="text-muted-foreground text-xs" data-testid="handoff-completed-by">
                Confirmed by {h.completedByName}
                {h.completedAt ? ` on ${absoluteTime(h.completedAt)}` : ''}.
              </p>
            )}
            <FormErrors errors={errors.filter((e) => !e.path.match(/^\/\w+$/))} />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={save.isPending || !dirty}>
                {save.isPending ? 'Saving…' : 'Save hand-off'}
              </Button>
              <SaveStatus {...saveStatusOf(save, status.saved && !dirty)} />
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

// ── FB-04 (F-076): the "update the Salesforce opportunity" reminder (stopgap until write-back, F-035) ──

/** FB-29: the latest write's state, in words, for the reminder while the write-back is on. */
function writebackState(
  latest: NonNullable<QuoteDetail['customerDecision']['sfWriteback']>['latest'],
): string {
  if (!latest) return 'Nothing has been sent yet.';
  switch (latest.status) {
    case 'sent':
      return 'Sent.';
    case 'pending':
      return 'Queued: it goes out within a few minutes.';
    case 'failed':
      return 'It failed; an Admin has been told. Update the opportunity by hand if it is urgent.';
    case 'skipped':
      return latest.skippedReason === 'other_active_quote'
        ? 'Not written: another quote still needs the opportunity open.'
        : latest.skippedReason === 'regression'
          ? 'Not written: Salesforce already shows a later stage.'
          : 'Not written.';
    case 'dry_run':
      return 'Recorded as a dry run only: nothing was sent.';
  }
}

/** Shown on the quote after a G5 outcome is saved; dismissible; nothing is written to Salesforce. */
export function SfUpdateReminder({ quote }: { quote: QuoteDetail }) {
  const queryClient = useQueryClient();
  const key = sfReminderKey(quote.quoteNumber);
  const { data: outcomeKey } = useQuery<string | null>({
    queryKey: key,
    queryFn: () => null,
    enabled: false,
    // DR-kam-sales-leader-01: still there after a reload, or when recorded from My proposals.
    initialData: () => readSfReminder(quote.quoteNumber),
    staleTime: Infinity,
    gcTime: Infinity,
  });
  if (!outcomeKey) return null;
  const stage = quote.customerDecision.sfStageByOutcome[outcomeKey];
  // FB-29: while the write-back is on (live), QuoteFlow updates Salesforce itself: say so, with the state.
  const writeback = quote.customerDecision.sfWriteback;
  const automatic = writeback?.on === true;
  return (
    <div
      role="status"
      data-testid="sf-update-reminder"
      className={cn(
        'rounded-card flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm',
        automatic ? 'bg-muted text-foreground' : 'bg-warning text-warning-foreground',
      )}
    >
      <span>
        {automatic ? (
          <>
            QuoteFlow updates the Salesforce opportunity
            {stage ? (
              <>
                {' '}
                to <strong>{stage}</strong>
              </>
            ) : null}
            . <span data-testid="sf-writeback-state">{writebackState(writeback.latest)}</span>
          </>
        ) : stage ? (
          <>
            Update the Salesforce opportunity to match: <strong>{stage}</strong>.
          </>
        ) : (
          'Update the Salesforce opportunity to match this outcome.'
        )}
      </span>
      {/* The quote header above already shows an Admin where to set the URL. */}
      <SalesforceLink quote={quote} className="text-current" hint={false} />
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto min-h-11 px-2 sm:h-8 sm:min-h-8"
        aria-label="Dismiss the Salesforce reminder"
        onClick={() => {
          queryClient.setQueryData(key, null);
          writeSfReminder(quote.quoteNumber, null);
        }}
      >
        <XIcon aria-hidden="true" />
        Dismiss
      </Button>
    </div>
  );
}
