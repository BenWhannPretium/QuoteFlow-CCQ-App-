import {
  draftItems,
  type IntakeDraft,
  type IntakeDraftData,
  type IntakeItemData,
  type SfOpportunitySummary,
  type SubmitIntakeResponse,
} from '@ccq/contracts';
import { DRAWING_ATTACHMENT_KINDS } from '@ccq/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  FileClockIcon,
  Trash2Icon,
  RotateCcwIcon,
  SparklesIcon,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { RequirePermission } from '@/auth';
import { attachmentsQueryKey } from '@/components/attachments/Attachments';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorState } from '@/components/ErrorState';
import { RequiredLabel } from '@/components/forms';
import { quoteQueryKey } from '@/components/GateDecisionDialog';
import { notificationsQueryKey } from '@/components/notifications/useNotifications';
import { PageHeader } from '@/components/PageHeader';
import { SectionsToggle } from '@/components/SectionToggle';
import { Button } from '@/components/ui/button';
import { FlagKey } from '@/components/ui/flag-key';
import { publicConfigQueryKey, stageLabel, usePublicConfig } from '@/config/public-config';
import { oneQuotePerOpportunityMessage } from '@/intake/activeQuoteMessage';
import { IntakeMarksContext, type IntakeMarks } from '@/intake/marks';
import {
  assistedMarks,
  assistedSummary,
  draftItemName,
  duplicateItem,
  evaluateDraft,
  fieldElementId,
  flaggedMarks,
  firstAssistedAnswer,
  itemFromSpec,
  itemIssueCounts,
  issueTextIn,
  itemView,
  moveItem,
  newItem,
  routeItemPatch,
  scopeEvaluation,
  FIELD_META,
  issueLabel,
  issueStep,
  missingMarks,
  prefillFromOpportunity,
  requiredFieldsNow,
  submitCheck,
  submitProblemIssues,
  withSaveIssues,
  wizardConfig,
  type WizardConfig,
} from '@/intake/model';
import { OpportunityPicker } from '@/intake/OpportunityPicker';
import {
  CustomerStep,
  focusIntakeField,
  ProductStep,
  ReviewStep,
  type ItemsProps,
} from '@/intake/Steps';
import { Notice, Section, Stepper } from '@/intake/ui';
import { DraftNotSavedError, useIntakeDraft, type SaveState } from '@/intake/useIntakeDraft';
import { returnedAt } from '@/landing/dashboard-text';
import { isApiError, api } from '@/lib/api';
import { absoluteTime, clockTime } from '@/lib/time';
import { toast } from '@/lib/toast';
import { useDocumentTitle } from '@/shell/useDocumentTitle';

interface IntakeSearch {
  /** The draft being edited; absent on the start screen. */
  draft?: string;
  /** FB-15 (W13-05): open the draft at the review step, at the first thing to fix. */
  at?: 'review';
  /**
   * FB-15 (W13-05): a send-back notification's link. Starts (or reopens) the rework draft of this quote,
   * then opens it at the review step. The server decides who may rework (the quote's KAM).
   */
  rework?: string;
}

export const Route = createFileRoute('/intake/new')({
  validateSearch: (search: Record<string, unknown>): IntakeSearch => ({
    ...(typeof search.draft === 'string' && search.draft ? { draft: search.draft } : {}),
    ...(search.at === 'review' ? { at: 'review' as const } : {}),
    ...(typeof search.rework === 'string' && /^CCQ-\d{4}-\d{5}$/.test(search.rework)
      ? { rework: search.rework }
      : {}),
  }),
  component: () => (
    <RequirePermission permission="quote.create">
      <IntakePage />
    </RequirePermission>
  ),
});

const draftsKey = ['intake', 'drafts'] as const;

function IntakePage() {
  useDocumentTitle('New intake');
  const { draft: draftId, at, rework } = Route.useSearch();
  const { data: config, error, refetch } = usePublicConfig();
  const cfg = useMemo(() => wizardConfig(config), [config]);

  return (
    <div data-testid="page" data-page-title="New intake" className="mx-auto w-full max-w-3xl">
      <PageHeader
        eyebrow="Intake"
        title="New intake"
        description="Start from the Salesforce opportunity. Tell us what Sales knows; Engineering decides the rest."
      />
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !config ? (
        <p role="status" className="text-muted-foreground text-sm">
          Loading…
        </p>
      ) : !cfg ? (
        <Notice tone="blocking">
          Intake settings are missing. Ask an admin to load the configuration.
        </Notice>
      ) : draftId ? (
        <DraftLoader key={draftId} id={draftId} cfg={cfg} atReview={at === 'review'} />
      ) : rework ? (
        <ReworkOpener quoteNumber={rework} />
      ) : (
        <StartScreen cfg={cfg} />
      )}
    </div>
  );
}

/** No draft yet: resume one, or pick the opportunity (which creates the draft, pre-filled). */
function StartScreen({ cfg }: { cfg: WizardConfig }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const drafts = useQuery({ queryKey: draftsKey, queryFn: api.listDrafts });
  const { data: config } = usePublicConfig();
  const [picking, setPicking] = useState<string | null>(null);

  const pick = async (o: SfOpportunitySummary) => {
    setPicking(o.id);
    try {
      const detail = await api.opportunity(o.id);
      const draft = await api.createDraft({ data: prefillFromOpportunity(detail, cfg), step: 2 });
      qc.setQueryData(['intake', 'draft', draft.id], draft);
      void qc.invalidateQueries({ queryKey: draftsKey });
      await navigate({ to: '/intake/new', search: { draft: draft.id }, replace: true });
    } catch (err) {
      toast.error({
        title: 'Could not start the intake',
        description: isApiError(err) ? err.message : 'Please try again.',
      });
      setPicking(null);
    }
  };

  const reopen = async (quoteNumber: string) => {
    try {
      const draft = await api.startRework(quoteNumber);
      qc.setQueryData(['intake', 'draft', draft.id], draft);
      await navigate({ to: '/intake/new', search: { draft: draft.id, at: 'review' } });
    } catch (err) {
      toast.error({
        title: 'Could not open the rework draft',
        description: isApiError(err) ? err.message : 'Please try again.',
      });
    }
  };

  return (
    <div className="grid gap-6">
      {(drafts.data?.returned.length ?? 0) > 0 && (
        <Section title="Returned for rework">
          <ul className="grid gap-3" aria-label="Quotes returned for rework" data-testid="returned">
            {drafts.data!.returned.map((r) => (
              <li key={r.quoteNumber} className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-start gap-2 text-sm">
                  <RotateCcwIcon
                    aria-hidden
                    className="text-muted-foreground mt-0.5 size-4 shrink-0"
                  />
                  <span className="min-w-0 break-words">
                    <strong>{r.quoteNumber}</strong> · {r.customerName ?? r.opportunityName ?? ''}
                    <span className="text-muted-foreground block text-xs">
                      {/* UX-013: the gate by its configured label, never its number (G1). */}
                      {[
                        [returnedAt(config, r.gateKey, 'Returned at '), r.reasonLabel]
                          .filter(Boolean)
                          .join(': '),
                        r.note,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </span>
                <Button variant="outline" size="sm" onClick={() => void reopen(r.quoteNumber)}>
                  {r.draftId ? 'Continue fixing' : 'Fix and resubmit'}
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {(drafts.data?.items.length ?? 0) > 0 && (
        <Section title="Continue a draft">
          <ul className="grid gap-2" aria-label="Your drafts">
            {drafts.data!.items.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  <FileClockIcon aria-hidden className="text-muted-foreground size-4 shrink-0" />
                  <span className="min-w-0 break-words">
                    {d.sfOpportunityName ?? 'Untitled draft'}
                    <span className="text-muted-foreground block text-xs">
                      {/* UX-011: the one clock every other screen uses (US Central, zone named). */}
                      Step {d.step} · saved {absoluteTime(d.updatedAt)}
                    </span>
                  </span>
                </span>
                <Button asChild variant="outline" size="sm">
                  <Link to="/intake/new" search={{ draft: d.id }}>
                    Continue
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Stepper current={1} onSelect={() => undefined} canSelect={() => false} />
      <OpportunityPicker
        onPick={(o) => void pick(o)}
        picking={picking}
        newOpportunityUrl={cfg.newOpportunityUrl}
      />
    </div>
  );
}

/**
 * FB-15 (W13-05): a send-back's link lands here. It starts or reopens the rework draft (the server checks
 * the caller is the quote's KAM and the quote is back with them) and opens it at the review step.
 */
function ReworkOpener({ quoteNumber }: { quoteNumber: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api
      .startRework(quoteNumber)
      .then(async (draft) => {
        qc.setQueryData(['intake', 'draft', draft.id], draft);
        await navigate({
          to: '/intake/new',
          search: { draft: draft.id, at: 'review' },
          replace: true,
        });
      })
      .catch((err: unknown) => {
        setError(isApiError(err) ? err.message : 'Could not open the rework draft. Try again.');
      });
  }, [quoteNumber, navigate, qc]);
  if (error) {
    return (
      <Notice tone="blocking" testId="rework-open-error">
        {error}{' '}
        <Link className="underline" to="/quotes/$quoteNumber" params={{ quoteNumber }}>
          Open {quoteNumber}
        </Link>
      </Notice>
    );
  }
  return (
    <p role="status" className="text-muted-foreground text-sm">
      Opening the rework of {quoteNumber}…
    </p>
  );
}

function DraftLoader({
  id,
  cfg,
  atReview = false,
}: {
  id: string;
  cfg: WizardConfig;
  atReview?: boolean;
}) {
  const draft = useQuery({
    queryKey: ['intake', 'draft', id],
    queryFn: () => api.getDraft(id),
    staleTime: Infinity,
    gcTime: 0,
  });
  if (draft.isError) return <ErrorState error={draft.error} onRetry={() => void draft.refetch()} />;
  if (!draft.data)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        Loading your draft…
      </p>
    );
  return <Wizard initial={draft.data} cfg={cfg} atReview={atReview} />;
}

function SaveStatus({
  state,
  savedAt,
  error,
  fieldError = false,
}: {
  state: SaveState;
  savedAt: Date | null;
  error?: string | null;
  /** UX-017: `error` names the field to fix (a value the server refused), so a retry will not help. */
  fieldError?: boolean;
}) {
  const text =
    state === 'saving'
      ? 'Saving…'
      : state === 'conflict'
        ? 'This draft was changed in another tab or window. Reload to see the latest; your latest change here is not saved.'
        : state === 'error'
          ? fieldError && error
            ? `Not saved. ${error}`
            : `Couldn’t save${error ? `: ${error}` : ''}; will retry`
          : state === 'dirty'
            ? 'Unsaved changes'
            : savedAt
              ? `Draft saved ${clockTime(savedAt)}`
              : 'Draft saved';
  return (
    <p
      className="text-muted-foreground text-xs"
      role="status"
      data-testid="save-status"
      data-state={state}
    >
      {text}
    </p>
  );
}

/** FB-15 (W13-01): what a refused submit says: a save that did not go through, or the server's list. */
type SubmitError =
  | { kind: 'not_saved'; message: string }
  | { kind: 'refused'; message: string; issues: ReturnType<typeof submitProblemIssues> }
  | { kind: 'other'; message: string; quoteNumber?: string };

/** FB-15 (W13-05): the step and field a send-back note names ("check the Quote needed by date"), if any. */
function fieldNamedIn(note: string | null | undefined): string | null {
  if (!note) return null;
  const text = note.toLowerCase();
  let best: { field: string; length: number } | null = null;
  for (const [field, m] of Object.entries(FIELD_META)) {
    const label = m.label.toLowerCase();
    if (label.length >= 4 && text.includes(label) && (!best || label.length > best.length)) {
      best = { field, length: label.length };
    }
  }
  return best?.field ?? null;
}

function Wizard({
  initial,
  cfg: baseCfg,
  atReview = false,
}: {
  initial: IntakeDraft;
  cfg: WizardConfig;
  atReview?: boolean;
}) {
  const draft = useIntakeDraft(initial);
  const { data, step, update, updateWith } = draft;
  // FB-19 (W13-32): the items, and the one whose fields are open on step 3 (and whose drawings step 4 shows).
  const items = draftItems(data);
  const [itemIndex, setItemIndex] = useState(0);
  const sel = Math.min(itemIndex, Math.max(0, items.length - 1));
  // F-016: is a bottle or competitor drawing attached (to the draft, or already on a reworked quote)?
  const draftFiles = useQuery({
    queryKey: attachmentsQueryKey({ draftId: draft.id }),
    queryFn: () => api.draftAttachments(draft.id),
  });
  // FB-26 (N17-30): a linked re-quote links to the expired quote's drawings (FB-19's way).
  const reworkNumber = initial.rework?.quoteNumber ?? initial.requote?.quoteNumber ?? '';
  const quoteFiles = useQuery({
    queryKey: attachmentsQueryKey({ quoteNumber: reworkNumber }),
    queryFn: () => api.quoteAttachments(reworkNumber),
    enabled: Boolean(reworkNumber),
  });
  // FB-43 (N1204-17): drawings are the quote's: any drawing on file counts for every item, as on the
  // server (`drawingCheck`). Without one, each item needs its minimum spec.
  const drawings = useMemo(
    () =>
      [...(draftFiles.data?.items ?? []), ...(quoteFiles.data?.items ?? [])].filter((f) =>
        (DRAWING_ATTACHMENT_KINDS as readonly string[]).includes(f.kind),
      ),
    [draftFiles.data, quoteFiles.data],
  );
  const hasDrawingFor = useCallback(
    (item: IntakeItemData) =>
      drawings.length > 0 ||
      (item.linkedDrawingIds ?? []).some((id) => drawings.some((f) => f.id === id)),
    [drawings],
  );
  const hasDrawing = useMemo(() => {
    const open = draftItems(data)[sel];
    return open ? hasDrawingFor(open) : false;
  }, [data, sel, hasDrawingFor]);
  // FB-24 (N17-03): a sample photo / render on file counts for a concept request (as on the server).
  const hasRender = useMemo(
    () =>
      [...(draftFiles.data?.items ?? []), ...(quoteFiles.data?.items ?? [])].some(
        (f) => f.kind === 'sample_photo',
      ),
    [draftFiles.data, quoteFiles.data],
  );
  const concept = Boolean(
    data.requestClass && baseCfg.intake.minSpecExemptClasses.includes(data.requestClass),
  );
  // FB-15 (W13-02): the red asterisk also marks the minimum-spec fields while no drawing is attached.
  // FB-24 (N17-03): never for a concept request (the minimum spec is optional there).
  const cfg = useMemo(
    () => ({ ...baseCfg, requiredFields: requiredFieldsNow(baseCfg, hasDrawing, concept) }),
    [baseCfg, hasDrawing, concept],
  );
  // FB-15 (W13-01): the same inputs as the server: the active list codes (in cfg) and the quote's own codes.
  // UX-017: plus the fields the server refused on the last save, shown on the field like the rest.
  const evaluation = useMemo(
    () =>
      withSaveIssues(
        evaluateDraft(data, cfg, hasDrawingFor, initial.keptListValues, undefined, hasRender),
        draft.saveIssues,
      ),
    [data, cfg, hasDrawingFor, initial.keptListValues, draft.saveIssues, hasRender],
  );
  // FB-19: the open item's fields see the request plus that item, and their issues are that item's.
  const itemData = useMemo(() => itemView(data, sel), [data, sel]);
  const updateItem = useCallback(
    (patch: Partial<IntakeDraftData>) =>
      updateWith((current) => routeItemPatch(current, sel, patch)),
    [updateWith, sel],
  );
  const itemEvaluation = useMemo(() => scopeEvaluation(evaluation, sel + 1), [evaluation, sel]);
  const [removing, setRemoving] = useState<number | null>(null);
  // Items that came from the quote (a rework): Engineering may have worked on them.
  const fromQuote = useMemo(
    () => new Set(initial.rework ? draftItems(initial.data).map((i) => i.key) : []),
    [initial],
  );
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: config } = usePublicConfig();
  const [picking, setPicking] = useState<string | null>(null);
  const [changingOpp, setChangingOpp] = useState(!data.sfOpportunityId);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const [submitted, setSubmitted] = useState<SubmitIntakeResponse | null>(null);
  const wizardRef = useRef<HTMLDivElement>(null);

  const goTo = (n: number, field?: string, item?: number) => {
    setSubmitError(null);
    // FB-19: an item's Fix opens that item.
    if (item !== undefined) setItemIndex(item - 1);
    void draft.setStep(n);
    window.scrollTo({ top: 0 });
    // DR-kam-sales-leader-18: "Fix" lands on the field, not on the page body.
    if (field) requestAnimationFrame(() => focusIntakeField(field));
    // UX-018: otherwise the keyboard starts the new step at its top. Focus was left on Next, at the
    // bottom of the page, or dropped when the step's own button in the stepper switched off.
    else document.getElementById('main')?.focus({ preventScroll: true });
  };

  // FB-15 (W13-01): config can be cached for minutes; refetch it when the review step opens, so a list
  // value retired meanwhile is named here rather than by the server after Submit.
  useEffect(() => {
    if (step === 4) void qc.invalidateQueries({ queryKey: publicConfigQueryKey });
  }, [step, qc]);

  // FB-15 (W13-05): a send-back opens at the review step with the first thing to fix focused; with
  // nothing blocking, at the step the note names, or step 1.
  const landed = useRef(false);
  useEffect(() => {
    if (!atReview || landed.current) return;
    landed.current = true;
    if (evaluation.blocking.length > 0) {
      if (step !== 4) void draft.setStep(4);
      const focusFirst = (tries = 20) => {
        const fix = document.querySelector<HTMLElement>('[data-testid="blocking-list"] button');
        if (fix) {
          fix.focus();
          fix.scrollIntoView({ block: 'center' });
        } else if (tries > 0) requestAnimationFrame(() => focusFirst(tries - 1));
      };
      requestAnimationFrame(() => focusFirst());
      return;
    }
    const named = fieldNamedIn(initial.rework?.note);
    requestAnimationFrame(() => (named ? goTo(FIELD_META[named]!.step, named) : goTo(1)));
    // Runs once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = async (o: SfOpportunitySummary) => {
    setPicking(o.id);
    try {
      const detail = await api.opportunity(o.id);
      update(prefillFromOpportunity(detail, cfg, data));
      setChangingOpp(false);
      goTo(2);
    } catch (err) {
      toast.error({
        title: 'Could not load the opportunity',
        description: isApiError(err) ? err.message : 'Please try again.',
      });
    } finally {
      setPicking(null);
    }
  };

  const discard = useMutation({
    mutationFn: () => api.deleteDraft(draft.id),
    onSuccess: async () => {
      void qc.invalidateQueries({ queryKey: draftsKey });
      toast.success({ title: 'Draft discarded' });
      await navigate({ to: '/intake/new', search: {}, replace: true });
    },
  });

  // FB-01 (F-030): a quote Pricing sent back asks whether the scope changed before it is resubmitted.
  const askScope = Boolean(initial.rework?.askScopeChange);
  const [scopeChanged, setScopeChanged] = useState<boolean | null>(null);
  const scopeIds = { legend: useId(), help: useId() };

  // FB-38 (N1203-08): Submit is not greyed out for missing answers. Pressing it with any missing shows
  // the summary (focused), and every missing field its message and red outline until it is answered.
  const [showMissing, setShowMissing] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const scopeMissing = showMissing && askScope && scopeChanged === null;
  const openItemKey = items[sel]?.key;
  const marks: IntakeMarks = {
    missing: showMissing
      ? missingMarks(submitCheck(itemEvaluation, { asked: askScope, answer: scopeChanged }))
      : new Map(),
    flagged: flaggedMarks(initial.rework?.flags, openItemKey),
    assisted: assistedMarks(draft.sources, openItemKey),
  };
  // MCP-04 (P0-4): the review step's line, linking to the first answer an assistant filled.
  const firstAssisted = firstAssistedAnswer(draft.sources, items);

  // FB-19 (W13-33): another active quote on the opportunity blocks (`one`) or needs the KAM's
  // confirmation (`warn`). The server checks it again. FB-38: the reason shows by the button.
  const openQuoteBlock =
    !initial.rework && draft.openQuotes.quotes.length > 0
      ? draft.openQuotes.mode === 'one'
        ? oneQuotePerOpportunityMessage(draft.openQuotes.quotes.map((q) => q.quoteNumber))
        : data.separateQuoteConfirmed !== true
          ? 'Tick “Start a separate quote for these items” at the top to submit.'
          : null
      : null;
  const pressSubmit = () => {
    const issues = submitCheck(evaluation, { asked: askScope, answer: scopeChanged });
    if (issues.length === 0) {
      submit.mutate();
      return;
    }
    setShowMissing(true);
    setSubmitError({
      kind: 'refused',
      message: 'Some required answers are missing. Fix each one, then submit again.',
      issues,
    });
    requestAnimationFrame(() => {
      summaryRef.current?.focus();
      summaryRef.current?.scrollIntoView({ block: 'center' });
    });
  };

  const submit = useMutation({
    // FB-15 (W13-01): a second click starts clean (the old message no longer applies).
    onMutate: () => setSubmitError(null),
    mutationFn: async () => {
      // Rejects when the latest change is not on the server: never submit an older copy.
      await draft.flush();
      return api.submitDraft(
        draft.id,
        askScope && scopeChanged !== null ? { scopeChanged } : undefined,
      );
    },
    onSuccess: (res) => {
      setSubmitted(res);
      // FB-15 (W13-01): no stale screens. The quote, its timeline, the dashboards, the queues and the
      // notifications all changed; a resubmitted quote must not keep its "returned for rework" banner.
      for (const key of [
        draftsKey,
        quoteQueryKey(res.quoteNumber),
        ['timeline', res.quoteNumber],
        ['stage-times', res.quoteNumber],
        ['dashboard'],
        ['pipeline'],
        ['gate-queue'],
        ['eng-queue'],
        ['pricing-queue'],
        notificationsQueryKey,
        // FB-26 (N17-30): the expired quote now says "Re-quoted as …".
        ...(initial.requote ? [['timeline', initial.requote.quoteNumber]] : []),
      ]) {
        void qc.invalidateQueries({ queryKey: key });
      }
      // FB-39 (N1203-17): the expired quote's cached page still said "Continue the re-quote draft" when
      // the KAM followed the link back from the new quote (UAT run 2, KAM-46). Drop it (with its re-quote
      // section) rather than mark it stale, so the old page can only open on what the server says now:
      // "Re-quoted as …".
      if (initial.requote) {
        qc.removeQueries({ queryKey: quoteQueryKey(initial.requote.quoteNumber) });
      }
      window.scrollTo({ top: 0 });
    },
    onError: (err) => {
      if (err instanceof DraftNotSavedError) {
        setSubmitError({
          kind: 'not_saved',
          message: err.conflict
            ? err.message
            : `Your last change was not saved: ${err.message} Nothing was submitted.`,
        });
      } else if (isApiError(err, 422)) {
        setSubmitError({
          kind: 'refused',
          message: err.message,
          issues: submitProblemIssues(err.problem),
        });
      } else if (isApiError(err)) {
        const qn = err.problem.quoteNumber;
        setSubmitError({
          kind: 'other',
          message: err.message,
          ...(typeof qn === 'string' ? { quoteNumber: qn } : {}),
        });
      } else {
        setSubmitError({
          kind: 'other',
          message: 'Submit failed. Your draft is saved; please try again.',
        });
      }
    },
  });

  if (submitted) {
    return (
      <Section title="Submitted">
        <div className="grid gap-3" data-testid="submitted">
          <p className="flex items-center gap-2 text-lg">
            <CheckCircle2Icon aria-hidden className="text-primary size-6" />
            <span>
              Quote <strong data-testid="quote-number">{submitted.quoteNumber}</strong>{' '}
              {submitted.resubmitted ? 'resubmitted' : 'created'}
            </span>
          </p>
          <p className="text-sm">
            {submitted.routedTo === submitted.stageKey
              ? `It is now in ${stageLabel(config, submitted.stageKey)}.`
              : 'It is waiting for qualification by a sales leader, then goes to Engineering.'}
          </p>
          {submitted.warnings.length > 0 && (
            <Notice tone="warning">
              Engineering may ask about {submitted.warnings.length} item
              {submitted.warnings.length === 1 ? '' : 's'} you left open.
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/quotes/$quoteNumber" params={{ quoteNumber: submitted.quoteNumber }}>
                Open the quote
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/intake/new" search={{}}>
                Start another intake
              </Link>
            </Button>
          </div>
        </div>
      </Section>
    );
  }

  const stepProps = {
    data,
    update,
    cfg,
    evaluation,
    sfCloseDate: draft.sfCloseDate,
    hasDrawing,
    hasRender,
    draftId: draft.id,
  };
  // FB-24 (N18-01): after Add or Duplicate, keyboard focus moves to the new item's first field (its name)
  // once the item's fields have rendered (focusIntakeField retries for a moment).
  const focusNewItem = () => requestAnimationFrame(() => focusIntakeField('label'));
  // FB-19 (W13-32): the Items list's actions. Every change replaces `items` (autosaved like any field).
  const setItems = (fn: (items: IntakeItemData[]) => IntakeItemData[]) =>
    updateWith((current) => ({ items: fn(draftItems(current)) }));
  const usedSpecs = new Set(items.map((i) => i.sfProductSpecId).filter(Boolean));
  const unusedSpecs = (data.sfProductSpecs ?? []).filter((spec) => !usedSpecs.has(spec.id));
  const itemsProps: ItemsProps = {
    items,
    selected: sel,
    onSelect: (i) => setItemIndex(i),
    issueCounts: itemIssueCounts(evaluation, items.length),
    itemsMax: cfg.intake.itemsMax,
    // FB-24 (N18-01): the new item's fields open above the Items box, its first field focused.
    onAdd: () => {
      setItems((list) => [...list, newItem()]);
      setItemIndex(items.length);
      focusNewItem();
    },
    unusedSfSpecs: unusedSpecs.length,
    onAddFromSalesforce: () => {
      const room = Math.max(0, cfg.intake.itemsMax - items.length);
      const added = unusedSpecs.slice(0, room).map((spec) => itemFromSpec(spec, cfg));
      if (added.length === 0) return;
      setItems((list) => [...list, ...added]);
      setItemIndex(items.length);
      focusNewItem();
    },
    onDuplicate: (i) => {
      const item = items[i];
      if (!item) return;
      const own = drawings.filter((f) => f.quoteItemId === item.key).map((f) => f.id);
      setItems((list) => [...list.slice(0, i + 1), duplicateItem(item, own), ...list.slice(i + 1)]);
      setItemIndex(i + 1);
      focusNewItem();
    },
    onRemove: (i) => setRemoving(i),
    onMove: (i, to) => {
      setItems((list) => moveItem(list, i, to));
      if (sel === i) setItemIndex(to);
      else if (sel === to) setItemIndex(i);
    },
  };
  const itemNames = Object.fromEntries(items.map((it, i) => [it.key, draftItemName(it, i)]));

  return (
    <IntakeMarksContext.Provider value={marks}>
      <div className="grid gap-4" data-testid="intake-wizard" data-step={step} ref={wizardRef}>
        <Stepper
          current={step}
          onSelect={goTo}
          canSelect={(n) => n !== step && Boolean(data.sfOpportunityId)}
        />
        {/* Ben (2026-11-20): every section can be collapsed; this sets them all at once. */}
        <div className="-mt-6 -mb-2 flex justify-end">
          <SectionsToggle />
        </div>
        {/* FB-24 (N17-09, intake half): what red and yellow mean, only while one is on screen. */}
        <FlagKey scope={wizardRef} />

        {initial.rework && (
          <Notice tone="warning" testId="rework-notice">
            <strong>Rework of {initial.rework.quoteNumber}.</strong>{' '}
            {/* FB-15 (W13-05): who sent it back and why, pinned at the top of every step. */}
            <span data-testid="rework-sent-back">
              Sent back by {initial.rework.decidedByName ?? 'a reviewer'}
              {initial.rework.reasonLabel ? `: ${initial.rework.reasonLabel}` : ''}.
            </span>{' '}
            {/* DR-kam-sales-leader-12, DR-pricing-finance-14: one full stop after the note. */}
            {initial.rework.note
              ? `What to fix: ${initial.rework.note.trim()}${/[.!?…]$/.test(initial.rework.note.trim()) ? '' : '.'} `
              : ''}
            {askScope
              ? 'Submitting updates the same quote. If the scope did not change, it goes straight back to Pricing.'
              : 'Submitting updates the same quote and sends it back for qualification.'}
            {/* FB-38 (N1203-10): the fields the sender flagged, each a link to the field, with its note. */}
            {initial.rework.flags && initial.rework.flags.length > 0 && (
              <span className="mt-2 block" data-testid="rework-flags">
                <span className="block font-semibold">What to fix:</span>
                <span className="mt-1 grid gap-1">
                  {initial.rework.flags.map((f) => {
                    const itemIdx = f.itemKey ? items.findIndex((it) => it.key === f.itemKey) : -1;
                    const where =
                      itemIdx >= 0 && items.length > 1
                        ? ` (${draftItemName(items[itemIdx]!, itemIdx)})`
                        : '';
                    return (
                      <span
                        key={`${f.fieldKey}:${f.itemKey ?? ''}`}
                        className="flex flex-wrap items-baseline gap-x-2"
                      >
                        <Button
                          variant="link"
                          size="sm"
                          className="text-warning-foreground h-auto min-h-0 px-0 underline"
                          data-testid={`rework-flag-${f.fieldKey}`}
                          onClick={() =>
                            goTo(
                              FIELD_META[f.fieldKey]?.step ?? 3,
                              f.fieldKey,
                              itemIdx >= 0 ? itemIdx + 1 : undefined,
                            )
                          }
                        >
                          {(FIELD_META[f.fieldKey]?.label ?? f.fieldKey) + where}
                        </Button>
                        <span>{f.note}</span>
                      </span>
                    );
                  })}
                </span>
              </span>
            )}
          </Notice>
        )}

        {/* FB-26 (N17-30): a linked re-quote of an expired quote: a new quote, reviewed again. */}
        {initial.requote && (
          <Notice tone="warning" testId="requote-notice">
            <strong>{initial.requote.banner}</strong> Submitting creates a new quote linked to{' '}
            <Link
              to="/quotes/$quoteNumber"
              params={{ quoteNumber: initial.requote.quoteNumber }}
              className="font-medium underline"
            >
              {initial.requote.quoteNumber}
            </Link>
            ; that quote keeps what was quoted.
          </Notice>
        )}

        {/* FB-19 (W13-33): another active quote on the opportunity. With `one`, there is one quote per
          opportunity; with `warn`, the KAM may start a separate quote after confirming. */}
        {draft.openQuotes.quotes.length > 0 && !initial.rework && (
          <Notice
            tone={draft.openQuotes.mode === 'one' ? 'blocking' : 'warning'}
            testId="active-quote"
          >
            <p>
              {draft.openQuotes.mode === 'one'
                ? oneQuotePerOpportunityMessage(draft.openQuotes.quotes.map((q) => q.quoteNumber))
                : draft.openQuotes.warning}{' '}
              {draft.activeQuote && (
                <Link
                  className="underline"
                  to="/quotes/$quoteNumber"
                  params={{ quoteNumber: draft.activeQuote.quoteNumber }}
                >
                  Open existing
                </Link>
              )}
            </p>
            {draft.openQuotes.mode === 'warn' && (
              <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  data-testid="separate-quote-confirm"
                  checked={data.separateQuoteConfirmed === true}
                  onChange={(e) => update({ separateQuoteConfirmed: e.target.checked })}
                />
                Start a separate quote for these items
              </label>
            )}
          </Notice>
        )}

        {step === 1 &&
          (changingOpp ? (
            <OpportunityPicker
              onPick={(o) => void pick(o)}
              picking={picking}
              selectedId={data.sfOpportunityId}
              newOpportunityUrl={cfg.newOpportunityUrl}
            />
          ) : (
            <Section
              title="Opportunity"
              action={
                // A reworked quote, and a linked re-quote (FB-26), stays on its opportunity.
                initial.rework || initial.requote ? undefined : (
                  <Button variant="outline" size="sm" onClick={() => setChangingOpp(true)}>
                    Change
                  </Button>
                )
              }
            >
              <p className="font-semibold">{data.sfOpportunityName}</p>
              <p className="text-muted-foreground text-sm">{data.customer?.name}</p>
            </Section>
          ))}
        {step === 2 && <CustomerStep {...stepProps} />}
        {step === 3 && (
          <ProductStep
            {...stepProps}
            data={itemData}
            update={updateItem}
            evaluation={itemEvaluation}
            items={itemsProps}
          />
        )}
        {/* MCP-04 (P0-4): first on the review step, how many answers an assistant filled. */}
        {step === 4 && draft.sources.length > 0 && (
          <Notice tone="info" testId="assisted-summary">
            <p className="flex flex-wrap items-center gap-x-2">
              <SparklesIcon aria-hidden className="size-4 shrink-0" />
              <span>{assistedSummary(draft.sources.length)}</span>
              {firstAssisted && (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto min-h-0 px-0"
                  onClick={() => goTo(firstAssisted.step, firstAssisted.field, firstAssisted.item)}
                >
                  Go to the first one
                </Button>
              )}
            </p>
          </Notice>
        )}
        {/* FB-38 (N1203-09): the scope question first on the review step, with why it is asked. */}
        {step === 4 && askScope && (
          <div
            className="bg-muted grid gap-2 rounded-md border p-4"
            data-field={fieldElementId('scope_changed')}
            data-testid="scope-change"
          >
            <fieldset className="grid gap-2" aria-describedby={scopeIds.help}>
              <legend id={scopeIds.legend} className="px-1 text-sm font-medium">
                <RequiredLabel required>Did the scope change?</RequiredLabel>
              </legend>
              <p id={scopeIds.help} className="text-sm">
                Pricing sent this back. If the scope changed (a different product, volume, resin,
                drawing or plant), it is qualified and goes through Engineering again; if not, it
                goes straight back to Pricing.
              </p>
              <div
                role="radiogroup"
                aria-labelledby={scopeIds.legend}
                aria-required="true"
                aria-invalid={scopeMissing || undefined}
                className="flex flex-wrap gap-4"
              >
                {(
                  [
                    [false, 'No, same scope'],
                    [true, 'Yes, the scope changed'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={label} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="scope-changed"
                      className="size-4 accent-[var(--primary)]"
                      checked={scopeChanged === value}
                      onChange={() => setScopeChanged(value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {scopeMissing && (
                <p
                  role="alert"
                  className="text-destructive text-xs font-medium"
                  data-testid="scope-missing"
                >
                  Answer “Did the scope change?” before you submit.
                </p>
              )}
            </fieldset>
          </div>
        )}
        {step === 4 && (
          <ReviewStep
            {...stepProps}
            goTo={goTo}
            draftId={draft.id}
            items={{
              items,
              selected: sel,
              onSelect: setItemIndex,
              hasDrawingFor,
              itemData,
              updateItem,
              itemEvaluation,
              itemNames,
              setDrawingStatus: (code, which) =>
                setItems((list) =>
                  list.map((it) =>
                    which === 'all' ||
                    !(
                      it.drawingStatus && cfg.intake.drawingProvidedCodes.includes(it.drawingStatus)
                    )
                      ? { ...it, drawingStatus: code }
                      : it,
                  ),
                ),
            }}
          />
        )}
        {submitError && (
          <div role="alert" ref={summaryRef} tabIndex={-1} className="outline-none">
            <Notice tone="blocking" testId="submit-error">
              <p>
                {submitError.message}{' '}
                {submitError.kind === 'other' && submitError.quoteNumber && (
                  <Link
                    className="underline"
                    to="/quotes/$quoteNumber"
                    params={{ quoteNumber: submitError.quoteNumber }}
                  >
                    Open existing
                  </Link>
                )}
              </p>
              {/* FB-15 (W13-01): every field the server named, by its label, with a Fix link. */}
              {submitError.kind === 'refused' && submitError.issues.length > 0 && (
                <ul className="mt-1 grid gap-1" data-testid="submit-error-list">
                  {submitError.issues.map((issue) => (
                    <li
                      key={`${issue.code}:${issue.field}`}
                      className="flex flex-wrap items-center gap-x-2"
                    >
                      <span>
                        {issue.field &&
                        issue.code !== 'MISSING_FIELD' &&
                        issue.item === undefined &&
                        FIELD_META[issue.field]
                          ? `${issueLabel(issue)}: ${issue.message}`
                          : issueTextIn(data, cfg)(issue)}
                      </span>
                      {issue.field && (
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto min-h-0 px-0"
                          onClick={() => {
                            const target = issue.missing?.[0] ?? issue.field;
                            goTo(FIELD_META[target]?.step ?? issueStep(issue), target, issue.item);
                          }}
                        >
                          Fix
                        </Button>
                      )}
                      {issue.missing && issue.missing.length > 0 && (
                        <span className="text-muted-foreground w-full text-xs">
                          Missing: {issue.missing.map((f) => FIELD_META[f]?.label ?? f).join(', ')}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Notice>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button variant="outline" onClick={() => goTo(step - 1)}>
                <ArrowLeftIcon aria-hidden /> Back
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => setConfirmDiscard(true)}
              aria-label="Discard draft"
            >
              <Trash2Icon aria-hidden />
              <span className="hidden sm:inline">Discard</span>
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3">
            <SaveStatus
              state={draft.saveState}
              savedAt={draft.savedAt}
              error={draft.saveError}
              fieldError={draft.saveIssues.length > 0}
            />
            {step < 4 ? (
              <>
                {/* FB-38 (N1203-08): a disabled button says why. */}
                {!data.sfOpportunityId && (
                  <span
                    id="next-disabled-reason"
                    className="text-muted-foreground text-xs"
                    data-testid="next-disabled-reason"
                  >
                    Pick a Salesforce opportunity first.
                  </span>
                )}
                <Button
                  onClick={() => goTo(step + 1)}
                  disabled={!data.sfOpportunityId}
                  aria-describedby={!data.sfOpportunityId ? 'next-disabled-reason' : undefined}
                >
                  Next <ArrowRightIcon aria-hidden />
                </Button>
              </>
            ) : (
              <>
                {openQuoteBlock && (
                  <span
                    id="submit-disabled-reason"
                    className="text-muted-foreground max-w-md text-xs"
                    data-testid="submit-disabled-reason"
                  >
                    {openQuoteBlock}
                  </span>
                )}
                <Button
                  onClick={pressSubmit}
                  // FB-38 (N1203-08): missing answers no longer grey it out; pressing it says what is
                  // missing. It waits for a submit in flight, and an open-quote rule (its reason shows).
                  disabled={submit.isPending || openQuoteBlock !== null}
                  aria-describedby={openQuoteBlock ? 'submit-disabled-reason' : undefined}
                  data-testid="submit-intake"
                >
                  {submit.isPending ? 'Submitting…' : 'Submit to CCQ'}
                </Button>
              </>
            )}
          </div>
        </div>

        {/* FB-19: removing an item asks first; one item always stays. */}
        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(o) => {
            if (!o) setRemoving(null);
          }}
          title={
            removing !== null && items[removing]
              ? `Remove ${draftItemName(items[removing], removing)}?`
              : 'Remove this item?'
          }
          description={
            removing !== null && items[removing] && fromQuote.has(items[removing].key)
              ? 'Its fields are removed from this quote. Any engineering work done on it is discarded when you resubmit (the audit keeps it). Its drawings stay in the files.'
              : 'Its fields are removed from this intake. Its drawings stay in the files.'
          }
          confirmLabel="Remove item"
          destructive
          onConfirm={() => {
            const i = removing;
            setRemoving(null);
            if (i === null) return;
            setItems((list) => (list.length <= 1 ? list : list.filter((_, n) => n !== i)));
            setItemIndex((cur) => (cur > i ? cur - 1 : cur === i ? Math.max(0, i - 1) : cur));
          }}
        />

        <ConfirmDialog
          open={confirmDiscard}
          onOpenChange={setConfirmDiscard}
          title="Discard this draft?"
          description="Everything entered for this intake is deleted. Salesforce is not changed."
          confirmLabel="Discard draft"
          destructive
          busy={discard.isPending}
          onConfirm={() => discard.mutate()}
        />
      </div>
    </IntakeMarksContext.Provider>
  );
}
