import type {
  CommercialDetail,
  EngineeringTermsBody,
  QuoteDetail,
  TermsBody,
} from '@ccq/contracts';
import { isNonStandardPaymentTerms } from '@ccq/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MegaphoneIcon, ScaleIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { usePublicConfig, useValueList } from '@/config/public-config';
import { api } from '@/lib/api';
import { absoluteTime, calendarDate, todayCentral } from '@/lib/time';
import { toast } from '@/lib/toast';

import { finalReviewQueueKey, reviewSummaryKey } from '../final-review/keys';
import {
  Field,
  FormErrors,
  RequiredLabel,
  SaveStatus,
  errorFor,
  problemErrors,
  saveStatusOf,
  useSaved,
  type ServerError,
} from '../forms';
import { quoteQueryKey } from '../GateDecisionDialog';
import {
  customerShareText,
  CustomerRequested,
  NonStandardTermsBadge,
  NonStandardTermsDocumentLine,
  standardTermsFrom,
} from '../intake/CommercialInputs';
import { KeyValueGrid } from '../KeyValueGrid';
import { timelineQueryKey } from '../Overrides';
import { SectionLockLine } from '../SectionLockLine';
import { FUNDING_FIELD_ID } from './capital-errors';
import { CapitalTerms } from './CapitalTerms';
import {
  CHECK_CLEARED_OTHERS_TEXT,
  CHECK_CLEARED_TEXT,
  noteCheckCleared,
  useCheckCleared,
} from './cleared-notice';
import { FinanceReviewLine, FundingHelp, useFundingLabel, useFundingOptions } from './FundingHelp';
import { legalLine } from './legal-line';
import { ReleaseRequiredKey } from './ReleaseRequiredKey';
import { termsRequired, type TermsRequired } from './required';
import {
  AdditionalApprovals,
  TermsExceptionCard,
  termsExceptionStatusText,
} from './TermsException';

// B-26 (CCQ demo and the future-state process deck): the quote's commercial controls. The early
// "capital likely" flag (Capital Management awareness, not approval), the terms check and Legal review
// that G4 Advance needs, the pass-through indicator, the hold owner and escalations. None of it is a
// price, margin or capital figure. The server decides who may change what (the can* flags only guide).

const yesNo = (v: boolean | null) => (v === null ? null : v ? 'Yes' : 'No');

export function CommercialPanel({
  quote,
  footer,
}: {
  quote: QuoteDetail;
  /** FB-37 (N1203-05): the end of the tab (the quote page's "Review and decide"). */
  footer?: ReactNode;
}) {
  const c = quote.commercial;
  // FB-37 (N1203-02): marked as required exactly what Final Review needs (`required.ts`).
  const required = termsRequired({
    requiredChecks: c.terms.requiredChecks,
    legalRequired: c.legal.required,
    capitalRequired: c.terms.capital.required,
  });
  return (
    // `id`: the Final Review screen links here for an open terms / Legal check (FB-01, F-069).
    <Card collapsible id="commercial" data-testid="commercial-panel">
      <CardHeader>
        <CardTitle>
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            <ScaleIcon className="size-4" aria-hidden="true" />
            Commercial terms
            {c.passThroughEligible && (
              <span
                data-testid="pass-through-chip"
                title="This quote is small enough that it does not need a price approval."
                className="bg-secondary text-foreground rounded-pill px-2 py-0.5 text-xs font-semibold"
              >
                Pass-through eligible
              </span>
            )}
            {c.legal.required && (
              <span
                data-testid="legal-required-chip"
                className="bg-warning text-warning-foreground rounded-pill px-2 py-0.5 text-xs font-semibold"
              >
                Legal review required
              </span>
            )}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6">
        {quote.status === 'on_hold' && (
          <p className="text-sm" data-testid="hold-owner-display">
            <span className="font-medium">Hold owner:</span> {c.hold.ownerName ?? 'Not named'}
            {quote.reviewDate ? ` · review by ${calendarDate(quote.reviewDate)}` : ''}
          </p>
        )}
        <CapitalFlag quote={quote} />
        <CustomerRequested quote={quote} />
        <TermsEditor
          key={`${c.terms.checkedAt}|${c.legal.reviewedOn}|${c.terms.termsPaymentTermsCode}|${c.terms.exception?.status}`}
          quote={quote}
          required={required}
        />
        <EscalateSection quote={quote} />
        {footer}
      </CardContent>
    </Card>
  );
}

/**
 * Every save on the tab (the terms, MOQ and funding, the capital terms, the exception, the sign-offs, the
 * capital flag) applies the saved quote here. FB-37 (N1203-01): the Final Review summary and queue are
 * refreshed too, so the review screen's blockers and the decision dialog read the same, saved quote.
 */
/**
 * FB-41 (N1204-07): a read-only value Final Review's Commercial-terms line can land on (`data-field-anchor`;
 * focusable by script only, so the reader's place is shown without adding a tab stop).
 */
function ReadOnlyAnchor({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} tabIndex={-1} data-field-anchor="" className="scroll-mt-32 rounded-sm">
      {children}
    </span>
  );
}

function useApplyQuote(quote: Pick<QuoteDetail, 'quoteNumber'>) {
  const queryClient = useQueryClient();
  return async (next: QuoteDetail) => {
    // FB-41 (N1204-05): a save whose change cleared "Terms checked" says so beside the check.
    const before = queryClient.getQueryData<QuoteDetail>(quoteQueryKey(quote.quoteNumber));
    noteCheckCleared(quote.quoteNumber, next, before?.commercial.terms.checkedAt ?? null);
    queryClient.setQueryData(quoteQueryKey(quote.quoteNumber), next);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) }),
      queryClient.invalidateQueries({ queryKey: reviewSummaryKey(quote.quoteNumber) }),
      queryClient.invalidateQueries({ queryKey: finalReviewQueueKey }),
    ]);
  };
}

/**
 * FB-37 (N1203-01): the Legal review needs its date and its reviewer together (the server refuses one
 * without the other). Say which is missing, under its field, before anything is sent. Both empty clears
 * the review, as before.
 */
function legalMissing(form: TermsForm, stored: TermsForm): ServerError[] {
  const changed =
    form.legalReviewedOn !== stored.legalReviewedOn ||
    form.legalReviewerName !== stored.legalReviewerName ||
    form.legalNote !== stored.legalNote;
  const date = form.legalReviewedOn !== '';
  const reviewer = form.legalReviewerName.trim() !== '';
  if (!changed || date === reviewer) return [];
  return [
    date
      ? { path: '/legal/reviewerName', message: 'Say who in Legal reviewed it' }
      : { path: '/legal/reviewedOn', message: 'Add the date Legal reviewed it' },
  ];
}

/**
 * FB-37 (N1203-07): under the payment terms, the state of their exception and a way to its card (further
 * down the tab).
 */
function ExceptionLine({ exception }: { exception: CommercialDetail['terms']['exception'] }) {
  if (!exception) return null;
  return (
    <p className="text-sm" data-testid="terms-exception-line">
      Exception: {termsExceptionStatusText(exception)} ·{' '}
      <a href="#terms-exception" className="font-medium underline underline-offset-2">
        View
      </a>
    </p>
  );
}

/** B-26 (B1): flags capital as likely early so Capital Management hears about it before G3. */
function CapitalFlag({ quote }: { quote: QuoteDetail }) {
  const cap = quote.commercial.capital;
  const apply = useApplyQuote(quote);
  const [errors, setErrors] = useState<ServerError[]>([]);
  const save = useMutation({
    mutationFn: (capitalLikely: boolean) =>
      api.setCapitalFlag(quote.quoteNumber, { capitalLikely }),
    onSuccess: async (next) => {
      setErrors([]);
      await apply(next);
      toast.success({
        title: next.commercial.capital.likely
          ? 'Capital flagged as likely'
          : 'Capital flag cleared',
        ...(next.commercial.capital.noticeSentAt
          ? { description: 'Capital Management has been told (awareness, not approval).' }
          : {}),
      });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });
  return (
    <section aria-label="Capital" className="grid gap-2" data-testid="capital-flag">
      <SectionLockLine lock={cap.lock} />
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={cap.likely}
          disabled={!cap.canEdit || save.isPending}
          onChange={(e) => save.mutate(e.target.checked)}
        />
        Capital likely
      </label>
      <p className="text-muted-foreground text-xs">
        Tick this to give Capital Management early notice. It is a heads-up, not an approval. While
        it is ticked, the price can’t be approved until capital readiness is confirmed.
      </p>
      {(cap.setByName || cap.noticeSentAt) && (
        <p className="text-muted-foreground text-xs">
          {cap.setByName &&
            `Set by ${cap.setByName}${cap.setAt ? ` on ${absoluteTime(cap.setAt)}` : ''}. `}
          {cap.noticeSentAt && `Capital Management notified ${absoluteTime(cap.noticeSentAt)}.`}
        </p>
      )}
      <FormErrors errors={errors} />
    </section>
  );
}

/** Server error paths shown next to their field (the rest show under the form). */
const INLINE_TERMS_PATHS = new Set(
  [
    'termsToolingCommitment',
    'termsPaymentTermsCode',
    'termsPaymentTerms',
    'termsNonstandard',
    'termsToolingPayment',
    'termsMilestoneNote',
    'termsNotes',
    'customerContactName',
    'legal/reviewedOn',
    'legal/reviewerName',
    'legal/note',
  ].map((p) => `/${p}`),
);

type TermsForm = {
  termsToolingCommitment: '' | 'yes' | 'no';
  termsPaymentTermsCode: string;
  termsPaymentTerms: string;
  termsNonstandard: boolean;
  termsToolingPayment: string;
  termsMilestoneNote: string;
  termsNotes: string;
  /** FB-55 (N1210-10): who the offer is addressed to (not a term: saving it keeps "Terms checked"). */
  customerContactName: string;
  checked: boolean;
  legalReviewedOn: string;
  legalReviewerName: string;
  legalNote: string;
};

function termsFormFrom(c: CommercialDetail, contact: string | null): TermsForm {
  const t = c.terms;
  return {
    termsToolingCommitment:
      t.termsToolingCommitment === null ? '' : t.termsToolingCommitment ? 'yes' : 'no',
    termsPaymentTermsCode: t.termsPaymentTermsCode ?? '',
    termsPaymentTerms: t.termsPaymentTerms ?? '',
    termsNonstandard: t.termsNonstandard,
    termsToolingPayment: t.termsToolingPayment ?? '',
    termsMilestoneNote: t.termsMilestoneNote ?? '',
    termsNotes: t.termsNotes ?? '',
    customerContactName: contact ?? '',
    checked: t.checkedAt !== null,
    legalReviewedOn: c.legal.reviewedOn ?? '',
    legalReviewerName: c.legal.reviewerName ?? '',
    legalNote: c.legal.note ?? '',
  };
}

/**
 * FB-08 (F-021): with no payment terms recorded, the form starts from the customer's request at intake
 * (FB-11), or else `default_payment_terms` (provisional Net 30). Nothing is saved until someone saves.
 */
function withDefaultTerms(form: TermsForm, quote: QuoteDetail, fallback: string | null): TermsForm {
  if (form.termsPaymentTermsCode) return form;
  const requested = quote.intakeFacts.requestedPaymentTerms;
  if (requested) {
    return {
      ...form,
      termsPaymentTermsCode: requested,
      termsPaymentTerms: quote.intakeFacts.requestedPaymentTermsOther ?? form.termsPaymentTerms,
    };
  }
  return fallback ? { ...form, termsPaymentTermsCode: fallback } : form;
}

/** FB-08 (D-029): the milestones of a tooling-payment option ("50% at the order, 50% at qualification"). */
function milestoneText(meta: Record<string, unknown> | undefined): string | null {
  const list = meta?.milestones;
  if (!Array.isArray(list) || list.length === 0) return null;
  return list
    .map(
      (m: { percent?: unknown; trigger?: unknown }) =>
        `${String(m.percent)}% ${String(m.trigger).toLowerCase()}`,
    )
    .join(', ');
}

/**
 * B-26 (B6, B8), FB-08: payment terms (a list; non-standard opens an exception for the approver its tier
 * of terms_exception_routes names, FB-31),
 * the tooling payment milestones, the terms check and, when a trigger applies, the Legal review. MOQ
 * and tooling funding are Engineering's (`EngineeringTerms`); the capital terms are `CapitalTerms`.
 */
function TermsEditor({ quote, required }: { quote: QuoteDetail; required: TermsRequired }) {
  const c = quote.commercial;
  const { data: config } = usePublicConfig();
  const paymentTerms = useValueList('requested_payment_terms');
  const toolingPayments = useValueList('tooling_payment_terms');
  const standard = standardTermsFrom(config);
  const fallback =
    typeof config?.settings.default_payment_terms === 'string'
      ? config.settings.default_payment_terms
      : null;
  const listLabel = (list: { code: string; label: string }[], code: string | null) =>
    code ? (list.find((m) => m.code === code)?.label ?? code) : null;
  const apply = useApplyQuote(quote);
  const stored = termsFormFrom(c, quote.intakeFacts.customerContactName);
  const [form, setForm] = useState<TermsForm>(() =>
    c.terms.canEdit ? withDefaultTerms(stored, quote, fallback) : stored,
  );
  const [errors, setErrors] = useState<ServerError[]>([]);
  const set =
    <K extends keyof TermsForm>(key: K) =>
    (value: TermsForm[K]) =>
      setForm((f) => ({ ...f, [key]: value }));
  const changed = (k: keyof TermsForm) => form[k] !== stored[k];
  const dirty = (Object.keys(form) as (keyof TermsForm)[]).some(changed);
  const text = (v: string) => (v.trim() === '' ? null : v.trim());
  const option = paymentTerms.find((p) => p.code === form.termsPaymentTermsCode);
  const freeText = option?.meta.freeText === true;
  const nonstandard = isNonStandardPaymentTerms(form.termsPaymentTermsCode, standard);
  // FB-25 (N17-28): at a standard code (Net 15, Net 30) the box is hidden and the server keeps it false.
  const standardCode =
    form.termsPaymentTermsCode !== '' && standard.includes(form.termsPaymentTermsCode);
  // FB-18 (W13-30): kept outside the editor, which is re-keyed by its own save.
  const status = useSaved(`terms:${quote.quoteNumber}`);
  // FB-41 (N1204-06): the Legal line from the form as it stands, with the server's own rule; "(when you
  // save)" while what it depends on is not saved yet.
  const live = legalLine({
    rule: c.legal.rule,
    customerStatus: quote.customerStatus,
    toolingCommitment: form.termsToolingCommitment,
    paymentTermsCode: form.termsPaymentTermsCode,
    nonstandardBox: form.termsNonstandard,
    standard,
    stage: c.legal.stage,
  });
  const legalPending =
    changed('termsToolingCommitment') ||
    changed('termsPaymentTermsCode') ||
    changed('termsNonstandard');
  // FB-41 (N1204-09): the Legal date and reviewer only when a trigger applies, or a review is recorded.
  // They stay open while they hold unsaved input, so a date typed before the answer changed is kept, seen
  // and saved rather than dropped behind the "No Legal review needed" line.
  const legalTyped =
    changed('legalReviewedOn') || changed('legalReviewerName') || changed('legalNote');
  // FB-52 (N1210-02): with `legal_review_stage` = COMMIT_HANDOFF the fields are on the hand-off card, not
  // here (a review already recorded still shows, read-only, in the summary).
  const showLegalFields =
    c.legal.stage !== 'COMMIT_HANDOFF' &&
    (live.required || legalTyped || !!c.legal.reviewedOn || !!c.legal.reviewerName);
  const legalMarked = c.terms.requiredChecks.includes('legal_review') && live.required;
  // FB-41 (N1204-05): a save's change cleared "Terms checked" and nobody has ticked it again.
  const checkCleared = useCheckCleared(quote.quoteNumber, c.terms.checkedAt);

  const save = useMutation({
    mutationFn: () => {
      const body: TermsBody = {};
      if (changed('termsToolingCommitment'))
        body.termsToolingCommitment =
          form.termsToolingCommitment === '' ? null : form.termsToolingCommitment === 'yes';
      if (changed('termsPaymentTermsCode'))
        body.termsPaymentTermsCode = text(form.termsPaymentTermsCode);
      if (changed('termsPaymentTerms') || (freeText && changed('termsPaymentTermsCode')))
        body.termsPaymentTerms = freeText ? text(form.termsPaymentTerms) : null;
      if (changed('termsNonstandard') && !nonstandard && !standardCode)
        body.termsNonstandard = form.termsNonstandard;
      if (changed('termsToolingPayment')) body.termsToolingPayment = text(form.termsToolingPayment);
      if (changed('termsMilestoneNote')) body.termsMilestoneNote = text(form.termsMilestoneNote);
      if (changed('termsNotes')) body.termsNotes = text(form.termsNotes);
      if (changed('customerContactName')) body.customerContactName = text(form.customerContactName);
      if (changed('checked')) body.checked = form.checked;
      if (
        showLegalFields &&
        (changed('legalReviewedOn') || changed('legalReviewerName') || changed('legalNote'))
      ) {
        body.legal =
          form.legalReviewedOn === '' && form.legalReviewerName.trim() === ''
            ? null
            : {
                reviewedOn: form.legalReviewedOn,
                reviewerName: form.legalReviewerName.trim(),
                note: text(form.legalNote),
              };
      }
      return api.updateTerms(quote.quoteNumber, body);
    },
    onSuccess: async (next) => {
      setErrors([]);
      await apply(next);
      status.markSaved();
      const opened =
        next.commercial.terms.exception?.status === 'pending' &&
        c.terms.exception?.status !== 'pending'
          ? next.commercial.terms.exception
          : null;
      toast.success({
        title: next.commercial.terms.checkedAt ? 'Terms checked' : 'Terms saved',
        // FB-31 (N19-07): who decides comes from the request's tier.
        ...(opened
          ? {
              description: `Non-standard payment terms: ${opened.approverLabel} has been asked to decide.${opened.documentRequired ? ' Attach the supporting document below.' : ''}`,
            }
          : {}),
      });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });

  const legalBlock = (
    <div className="grid gap-1" data-testid="legal-review">
      <p className="text-sm font-medium">Legal review</p>
      <p
        className={live.required ? 'text-sm' : 'text-muted-foreground text-sm'}
        data-testid="legal-line"
        data-required={live.required}
        aria-live="polite"
      >
        {live.text}
        {legalPending ? ' (when you save)' : ''}.
      </p>
    </div>
  );

  const paymentText = c.terms.termsPaymentTermsCode
    ? paymentTerms.find((p) => p.code === c.terms.termsPaymentTermsCode)?.meta.freeText === true
      ? c.terms.termsPaymentTerms
      : listLabel(paymentTerms, c.terms.termsPaymentTermsCode)
    : c.terms.termsPaymentTerms && `${c.terms.termsPaymentTerms} (entered before the list)`;
  const toolingOption = toolingPayments.find((t) => t.code === c.terms.termsToolingPayment);

  // FB-37 (N1203-07): the payment-terms exception straight after the terms it belongs to (a line under
  // the payment terms links to it). N1203-03: the funding model once, under MOQ & tooling funding.
  const extras = (
    <>
      {c.terms.exception && (
        <div id="terms-exception" className="grid scroll-mt-32" data-field-anchor="">
          <TermsExceptionCard
            quoteNumber={quote.quoteNumber}
            exception={c.terms.exception}
            onSaved={apply}
          />
        </div>
      )}
      <EngineeringTerms quote={quote} required={required.fundingModel} />
      <CapitalTerms
        quoteNumber={quote.quoteNumber}
        view={c.terms.capital}
        mode={c.terms.capital.canFinalize ? 'finalize' : c.terms.canEdit ? 'prefill' : 'readonly'}
        onSaved={apply}
        termsCheckedAt={c.terms.checkedAt}
        markRequired={required.capitalTerms}
        showFunding={false}
      />
      <AdditionalApprovals
        quoteNumber={quote.quoteNumber}
        items={c.additionalApprovals}
        onSaved={apply}
      />
    </>
  );

  if (!c.terms.canEdit) {
    return (
      <section aria-label="Terms" className="grid gap-4" data-testid="terms">
        {/* FB-52 (N1210-04): why it is read-only, and that a send-back is the way to change it. */}
        <SectionLockLine lock={c.terms.lock} reason />
        {required.any && <ReleaseRequiredKey className="-mt-2" />}
        <KeyValueGrid
          items={[
            {
              id: 'payment',
              label: 'Payment terms',
              value:
                paymentText || c.terms.exception ? (
                  <>
                    {paymentText}
                    <NonStandardTermsBadge
                      show={c.terms.paymentTermsNonstandard}
                      code={c.terms.termsPaymentTermsCode}
                    />
                    <ExceptionLine exception={c.terms.exception} />
                  </>
                ) : null,
            },
            {
              id: 'tooling-payment',
              label: 'Tooling payment',
              value: toolingOption?.label ?? c.terms.termsToolingPayment,
            },
            { id: 'milestone-note', label: 'Milestone note', value: c.terms.termsMilestoneNote },
            // FB-55 (N1210-10): prefills the offer letter's Attention line.
            {
              id: 'customer-contact',
              label: 'Customer contact',
              value: quote.intakeFacts.customerContactName,
            },
            {
              id: 'tooling',
              label: (
                <RequiredLabel required={required.toolingCommitment}>
                  Tooling commitment
                </RequiredLabel>
              ),
              // FB-41 (N1204-07): Final Review's line lands here for a reader who cannot answer it.
              value: (
                <ReadOnlyAnchor id="terms-tooling-commitment">
                  {yesNo(c.terms.termsToolingCommitment) ?? '–'}
                </ReadOnlyAnchor>
              ),
            },
            // FB-25 (N17-28): not shown at a standard code (it is always "No" there).
            ...(c.terms.termsPaymentTermsCode && standard.includes(c.terms.termsPaymentTermsCode)
              ? []
              : [
                  {
                    id: 'nonstandard',
                    label: 'Non-standard terms',
                    value: yesNo(c.terms.termsNonstandard),
                  },
                ]),
            { id: 'notes', label: 'Terms notes', value: c.terms.termsNotes },
            {
              id: 'checked',
              label: <RequiredLabel required={required.termsChecked}>Terms checked</RequiredLabel>,
              value: (
                <ReadOnlyAnchor id="terms-checked">
                  {c.terms.checkedAt
                    ? `${c.terms.checkedByName ?? 'Someone'}, ${absoluteTime(c.terms.checkedAt)}`
                    : '–'}
                </ReadOnlyAnchor>
              ),
            },
            // FB-41 (N1204-09): only when a trigger applies or a review is recorded. FB-52: a review
            // recorded at hand-off shows here too, read-only.
            ...(showLegalFields || (c.legal.stage === 'COMMIT_HANDOFF' && !!c.legal.reviewedOn)
              ? [
                  {
                    id: 'legal',
                    label: <RequiredLabel required={legalMarked}>Legal reviewed</RequiredLabel>,
                    value: (
                      <ReadOnlyAnchor id="terms-legal-review">
                        {c.legal.reviewedOn
                          ? `${c.legal.reviewedOn} by ${c.legal.reviewerName ?? '–'}`
                          : c.legal.reviewerName
                            ? `No date recorded (reviewer: ${c.legal.reviewerName})`
                            : '–'}
                      </ReadOnlyAnchor>
                    ),
                  },
                ]
              : []),
          ]}
        />
        {checkCleared && (
          <p role="status" className="text-sm" data-testid="terms-check-cleared">
            {CHECK_CLEARED_OTHERS_TEXT}
          </p>
        )}
        {legalBlock}
        {extras}
      </section>
    );
  }

  return (
    <div className="grid gap-6">
      <form
        aria-label="Terms"
        className="grid gap-4"
        data-testid="terms"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          // FB-37 (N1203-01): a Legal review with only one of its date and reviewer says which is
          // missing, under its field, instead of being sent.
          const missing = legalMissing(form, stored);
          if (missing.length > 0) {
            // The last attempt's "Not saved" would describe a different problem.
            save.reset();
            setErrors(missing);
            return;
          }
          save.mutate();
        }}
      >
        <SectionLockLine lock={c.terms.lock} />
        {/* FB-41 (N1204-08): what the asterisks mean here. */}
        {required.any && <ReleaseRequiredKey className="-mt-2" />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Payment terms"
            hint={
              standard.length > 0
                ? `Standard: ${standard.map((s) => listLabel(paymentTerms, s)).join(', ')}. Anything else needs approval as an exception.`
                : undefined
            }
            error={errorFor(errors, 'termsPaymentTermsCode')}
          >
            {(id) => (
              <NativeSelect
                id={id}
                value={form.termsPaymentTermsCode}
                onChange={(e) => set('termsPaymentTermsCode')(e.target.value)}
              >
                <option value="">Not set</option>
                {paymentTerms.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <div className="grid content-end gap-1 pb-2">
            <NonStandardTermsBadge show={nonstandard} code={form.termsPaymentTermsCode} />
            {nonstandard && <NonStandardTermsDocumentLine code={form.termsPaymentTermsCode} />}
            <ExceptionLine exception={c.terms.exception} />
          </div>
          {freeText && (
            <Field
              label="Payment terms agreed (required)"
              error={errorFor(errors, 'termsPaymentTerms')}
            >
              {(id) => (
                <Input
                  id={id}
                  maxLength={200}
                  placeholder="e.g. 2% 10, Net 45"
                  value={form.termsPaymentTerms}
                  onChange={(e) => set('termsPaymentTerms')(e.target.value)}
                />
              )}
            </Field>
          )}
          <Field
            label="Tooling payment"
            hint={
              milestoneText(
                toolingPayments.find((t) => t.code === form.termsToolingPayment)?.meta,
              ) ?? undefined
            }
            error={errorFor(errors, 'termsToolingPayment')}
          >
            {(id) => (
              <NativeSelect
                id={id}
                value={form.termsToolingPayment}
                onChange={(e) => set('termsToolingPayment')(e.target.value)}
              >
                <option value="">Not set</option>
                {toolingPayments.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          {/* FB-25 (N17-26): Final Review links here when it is not answered (`#terms-tooling-commitment`). */}
          {/* FB-41 (N1204-07): `data-field-anchor`: a link to it moves focus to the field. */}
          <div id="terms-tooling-commitment" className="grid scroll-mt-32" data-field-anchor="">
            <Field
              label="Customer tooling commitment"
              required={required.toolingCommitment}
              hint="Does the customer commit to fund or pay for tooling? Needed before Final Review can release the offer."
              error={errorFor(errors, 'termsToolingCommitment')}
            >
              {(id) => (
                <NativeSelect
                  id={id}
                  value={form.termsToolingCommitment}
                  onChange={(e) =>
                    set('termsToolingCommitment')(
                      e.target.value as TermsForm['termsToolingCommitment'],
                    )
                  }
                >
                  <option value="">Not answered</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </NativeSelect>
              )}
            </Field>
          </div>
        </div>
        {!c.terms.termsPaymentTermsCode && c.terms.termsPaymentTerms && (
          <p className="text-muted-foreground -mt-2 text-xs" data-testid="legacy-payment-terms">
            Entered before the list: {c.terms.termsPaymentTerms}. Pick the matching terms above.
          </p>
        )}
        {/* FB-55 (N1210-10): who the offer is addressed to; locked with the terms after Final Review. */}
        <Field
          label="Customer contact"
          hint="Who the offer is addressed to. You can change it when you generate the letter."
          error={errorFor(errors, 'customerContactName')}
        >
          {(id) => (
            <Input
              id={id}
              maxLength={120}
              autoComplete="off"
              data-testid="terms-customer-contact"
              value={form.customerContactName}
              onChange={(e) => set('customerContactName')(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Milestone note"
          hint="Up to 300 characters, e.g. when qualification is expected."
          error={errorFor(errors, 'termsMilestoneNote')}
        >
          {(id) => (
            <Input
              id={id}
              maxLength={300}
              value={form.termsMilestoneNote}
              onChange={(e) => set('termsMilestoneNote')(e.target.value)}
            />
          )}
        </Field>
        {/* FB-25 (N17-28): hidden at a standard code; ticked and fixed at a non-standard one; free with no
            code chosen. */}
        {!standardCode && (
          <label className="flex min-h-11 items-center gap-2 text-sm" data-testid="nonstandard-box">
            <input
              type="checkbox"
              className="size-4 accent-[var(--primary)]"
              checked={nonstandard || form.termsNonstandard}
              disabled={nonstandard}
              onChange={(e) => set('termsNonstandard')(e.target.checked)}
            />
            Non-standard terms
            {nonstandard && (
              <span className="text-muted-foreground text-xs">(set by the payment terms)</span>
            )}
          </label>
        )}
        <Field label="Terms notes" error={errorFor(errors, 'termsNotes')}>
          {(id) => (
            <Textarea
              id={id}
              value={form.termsNotes}
              onChange={(e) => set('termsNotes')(e.target.value)}
            />
          )}
        </Field>
        <label
          id="terms-checked"
          data-field-anchor=""
          className="flex min-h-11 scroll-mt-32 items-center gap-2 text-sm font-medium"
        >
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={form.checked}
            onChange={(e) => set('checked')(e.target.checked)}
          />
          <RequiredLabel required={required.termsChecked}>Terms checked</RequiredLabel>
          <span className="text-muted-foreground text-xs font-normal">
            Needs payment terms and the tooling-commitment answer; changing a term clears it.
          </span>
        </label>
        {c.terms.checkedAt && (
          <p className="text-muted-foreground -mt-2 text-xs" data-testid="terms-checked-by">
            Checked by {c.terms.checkedByName ?? 'someone'} on {absoluteTime(c.terms.checkedAt)}.
          </p>
        )}
        {checkCleared && (
          <p role="status" className="-mt-2 text-sm" data-testid="terms-check-cleared">
            {CHECK_CLEARED_TEXT}
          </p>
        )}

        {legalBlock}
        {/* FB-41 (N1204-09): the date, reviewer and note only when a trigger applies (live, from the form)
            or a review is already recorded. */}
        {showLegalFields && (
          <div className="grid gap-4" data-testid="legal-fields">
            {/* FB-37 (N1203-01): Final Review links here (`#terms-legal-review`) while the date is missing. */}
            <div
              id="terms-legal-review"
              data-field-anchor=""
              className="field-row grid scroll-mt-32 gap-4 sm:grid-cols-2"
            >
              <Field
                label="Legal reviewed on"
                required={legalMarked}
                hint="Final Review counts the date (not the name or the note)."
                error={errorFor(errors, 'legal/reviewedOn')}
              >
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    max={todayCentral()}
                    value={form.legalReviewedOn}
                    onChange={(e) => set('legalReviewedOn')(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label="Reviewed by (Legal)"
                required={legalMarked}
                hint="The name of the person in Legal who reviewed it"
                error={errorFor(errors, 'legal/reviewerName')}
              >
                {(id) => (
                  <Input
                    id={id}
                    value={form.legalReviewerName}
                    onChange={(e) => set('legalReviewerName')(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <Field label="Legal note" error={errorFor(errors, 'legal/note')}>
              {(id) => (
                <Textarea
                  id={id}
                  value={form.legalNote}
                  onChange={(e) => set('legalNote')(e.target.value)}
                />
              )}
            </Field>
            {c.legal.recordedByName && (
              <p className="text-muted-foreground -mt-2 text-xs">
                Recorded by {c.legal.recordedByName}.
              </p>
            )}
          </div>
        )}
        <FormErrors errors={errors.filter((e) => !INLINE_TERMS_PATHS.has(e.path))} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || !dirty}>
            {save.isPending ? 'Saving…' : 'Save terms'}
          </Button>
          <SaveStatus {...saveStatusOf(save, status.saved && !dirty)} />
        </div>
      </form>
      {extras}
    </div>
  );
}

/**
 * FB-08 (F-021, D-003 provisional): MOQ and the tooling funding model are Engineering's (the EngLead,
 * or the assigned engineer). Everyone else reads them here.
 *
 * FB-37 (N1203-03; Bailey Schmitt, Dec 2): the tab shows the funding model once, here, under "MOQ &
 * tooling funding" (it is no longer repeated in the capital terms or a footnote). Who may change it is
 * unchanged: Engineering (terms.engineering.edit) saves it with MOQ through /terms/engineering, and the
 * approver finalizing the capital terms (terms.finalize, at Final Review) saves it through
 * /terms/capital, as the capital-terms form did. Either change clears the terms check and the approver's
 * confirmation (the domain's rule).
 */
function EngineeringTerms({ quote, required }: { quote: QuoteDetail; required: boolean }) {
  const t = quote.commercial.terms;
  // FB-31 (N19-08): the active options plus the quote's own retired one ($0 CER, Shared).
  const fundingModels = useFundingOptions(t.toolingFundingModel);
  const storedFundingLabel = useFundingLabel(t.toolingFundingModel);
  const apply = useApplyQuote(quote);
  const [funding, setFunding] = useState(t.toolingFundingModel ?? '');
  const [moq, setMoq] = useState(t.termsMoq ?? '');
  const [errors, setErrors] = useState<ServerError[]>([]);
  const canEditMoq = t.canEditEngineering;
  const canEditFunding = t.canEditEngineering || t.capital.canFinalize;
  const fundingDirty = funding !== (t.toolingFundingModel ?? '');
  const dirty = fundingDirty || (canEditMoq && moq !== (t.termsMoq ?? ''));
  // FB-18 (W13-30): kept outside the form, which sits inside the re-keyed terms editor.
  const status = useSaved(`moq-funding:${quote.quoteNumber}`);
  const save = useMutation({
    mutationFn: () => {
      const toolingFundingModel = funding || null;
      if (!canEditMoq) {
        // The approver at Final Review: the capital-terms route (terms.finalize).
        return api.updateCapitalTerms(quote.quoteNumber, { toolingFundingModel });
      }
      const body: EngineeringTermsBody = {};
      if (fundingDirty) body.toolingFundingModel = toolingFundingModel;
      if (moq !== (t.termsMoq ?? '')) body.termsMoq = moq.trim() || null;
      return api.updateEngineeringTerms(quote.quoteNumber, body);
    },
    onSuccess: async (next) => {
      setErrors([]);
      await apply(next);
      status.markSaved();
      // DR-approver-leadership-admin-09: say what a change cleared, not just that it saved.
      const cleared = [
        t.checkedAt && !next.commercial.terms.checkedAt ? 'the terms check' : null,
        t.capital.finalizedAt && !next.commercial.terms.capital.finalizedAt
          ? 'the approver’s confirmation of the capital terms'
          : null,
      ].filter(Boolean);
      toast.success({
        title: canEditMoq ? 'MOQ and funding saved' : 'Funding model saved',
        ...(cleared.length ? { description: `The change cleared ${cleared.join(' and ')}.` } : {}),
      });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });
  const fundingName = storedFundingLabel;
  // FB-15 (W13-09): the customer's share from intake, while funding is still Shared.
  const share = customerShareText(
    { tooling_funding_model: fundingModels },
    t.toolingFundingModel,
    quote.intakeFacts.customerSharePct,
  );
  const fundingLabel = fundingName && share ? `${fundingName} (${share})` : fundingName;
  const heading = (
    <h3 className="text-sm font-medium" data-testid="moq-funding-heading">
      MOQ &amp; tooling funding
    </h3>
  );
  if (!canEditFunding) {
    return (
      <section
        aria-label="MOQ and funding"
        id={FUNDING_FIELD_ID}
        className="grid scroll-mt-32 gap-2"
        data-testid="engineering-terms"
      >
        {heading}
        <KeyValueGrid
          items={[
            {
              id: 'eng-funding',
              label: <RequiredLabel required={required}>Tooling funding model</RequiredLabel>,
              value: fundingLabel,
            },
            { id: 'eng-moq', label: 'MOQ', value: t.termsMoq },
          ]}
        />
      </section>
    );
  }
  return (
    <form
      aria-label="MOQ and funding"
      className="grid gap-4"
      data-testid="engineering-terms"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {heading}
      <div className="grid gap-4 sm:grid-cols-2">
        {/* FB-37 fix-forward: Confirm capital terms points here when it needs the funding model. */}
        <div id={FUNDING_FIELD_ID} className="grid scroll-mt-32" data-field-anchor="">
          <Field
            label="Tooling funding model"
            required={required}
            hint={
              t.checkedAt || t.capital.finalizedAt
                ? 'Changing it clears the terms check and the approver’s confirmation of the capital terms.'
                : undefined
            }
            error={errorFor(errors, 'toolingFundingModel')}
          >
            {(id) => (
              <NativeSelect id={id} value={funding} onChange={(e) => setFunding(e.target.value)}>
                <option value="">Not set</option>
                {fundingModels.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        <FundingHelp options={fundingModels} />
        <FinanceReviewLine code={funding} options={fundingModels} className="sm:col-span-2" />
        {share && (
          <p className="text-muted-foreground text-xs sm:col-span-2" data-testid="customer-share">
            Customer share from intake: {share}.
          </p>
        )}
        {canEditMoq ? (
          <Field label="MOQ" term="moq" error={errorFor(errors, 'termsMoq')}>
            {(id) => (
              <Input id={id} maxLength={200} value={moq} onChange={(e) => setMoq(e.target.value)} />
            )}
          </Field>
        ) : (
          <KeyValueGrid
            className="sm:col-span-2"
            items={[{ id: 'eng-moq', label: 'MOQ', value: t.termsMoq }]}
          />
        )}
      </div>
      <FormErrors
        errors={errors.filter((e) => e.path !== '/toolingFundingModel' && e.path !== '/termsMoq')}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={save.isPending || !dirty}>
          {save.isPending ? 'Saving…' : canEditMoq ? 'Save MOQ and funding' : 'Save funding model'}
        </Button>
        <SaveStatus {...saveStatusOf(save, status.saved && !dirty)} />
      </div>
    </form>
  );
}

/** B-26 (B11): raise a quote to the configured owner of an escalation route (or the Process Owner). */
function EscalateSection({ quote }: { quote: QuoteDetail }) {
  const esc = quote.commercial.escalation;
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [errors, setErrors] = useState<ServerError[]>([]);
  const ids = { route: useId(), note: useId() };
  const route = esc.routes.find((r) => r.code === code);
  const reset = () => {
    setCode('');
    setNote('');
    setSubmitted(false);
    setErrors([]);
  };
  const send = useMutation({
    mutationFn: () => api.escalate(quote.quoteNumber, { code, note: note.trim() }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: timelineQueryKey(quote.quoteNumber) });
      toast.success({
        title: `Escalated: ${res.label}`,
        description: `${res.notified} ${res.notified === 1 ? 'person was' : 'people were'} told.`,
      });
      reset();
      setOpen(false);
    },
    onError: (err) => setErrors(problemErrors(err)),
  });
  const problems = [!route && 'Choose what to escalate.', !note.trim() && 'Add a note.'].filter(
    (p): p is string => !!p,
  );

  return (
    <section aria-label="Escalation" className="grid gap-2" data-testid="escalation">
      <p className="text-sm">
        <span className="font-medium">{esc.processOwner.label}:</span>{' '}
        {esc.processOwner.name ?? 'Not named yet'}
      </p>
      {esc.canEscalate && esc.routes.length > 0 && (
        <div>
          <Button variant="outline" onClick={() => setOpen(true)} data-testid="escalate">
            <MegaphoneIcon className="size-4" aria-hidden="true" />
            Escalate…
          </Button>
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (send.isPending) return;
          if (!next) reset();
          setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Escalate {quote.quoteNumber}</DialogTitle>
            <DialogDescription>
              Tells the owner of the route you choose. It does not change the quote’s stage or
              decide anything.
            </DialogDescription>
          </DialogHeader>
          <form
            id="escalate-form"
            className="grid gap-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(true);
              setErrors([]);
              if (problems.length === 0) send.mutate();
            }}
          >
            <div className="grid content-start gap-1.5">
              <label htmlFor={ids.route} className="text-sm font-medium">
                What needs a decision? (required)
              </label>
              <NativeSelect
                id={ids.route}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                aria-invalid={submitted && !route}
              >
                <option value="">Choose…</option>
                {esc.routes.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </NativeSelect>
              {route?.description && (
                <p className="text-muted-foreground text-xs" data-testid="route-description">
                  {route.description}
                </p>
              )}
            </div>
            <div className="grid content-start gap-1.5">
              <label htmlFor={ids.note} className="text-sm font-medium">
                Note (required)
              </label>
              <Textarea
                id={ids.note}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-invalid={submitted && !note.trim()}
              />
            </div>
            {submitted && problems.length > 0 && (
              <div role="alert">
                <ul className="text-destructive grid gap-1 text-sm">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            <FormErrors errors={errors} />
          </form>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={send.isPending}
              onClick={() => {
                reset();
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" form="escalate-form" disabled={send.isPending}>
              {send.isPending ? 'Sending…' : 'Escalate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
