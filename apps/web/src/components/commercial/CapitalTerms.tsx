import type { CapitalTermsBody, CapitalTermsView, QuoteDetail, TermsBody } from '@ccq/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { useValueList } from '@/config/public-config';
import { api } from '@/lib/api';
import { absoluteTime } from '@/lib/time';
import { toast } from '@/lib/toast';

import { FUNDING_FIELD_ID, splitCapitalErrors } from './capital-errors';
import { FinanceReviewLine, FundingHelp, useFundingLabel, useFundingOptions } from './FundingHelp';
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
import { KeyValueGrid, type KeyValueItem } from '../KeyValueGrid';

/**
 * FB-08 (F-068, V-054, T-031): the capital terms (funding model, mold ownership, amortization, minimum
 * supply / shortfall, agreement and its duration). Sales may pre-fill them on the Commercial panel
 * (`prefill`, terms.edit: everything but the funding model, which is Engineering's); the approver edits
 * and confirms them on the Final Review screen (`finalize`, terms.finalize). Changing one after the
 * confirmation clears it; G4 Advance needs the confirmation; the terms lock at G4 Approve.
 *
 * FB-37 (N1203-03): on the Commercial terms tab the funding model is shown once, under "MOQ & tooling
 * funding" (`showFunding={false}` here); the Final Review screen keeps it in this block, where the
 * approver changes it. N1203-07: the block has a real "Capital terms" heading, so a reader scanning Terms
 * and Legal finds it.
 */

export type CapitalTermsMode = 'prefill' | 'finalize' | 'readonly';

const yesNo = (v: boolean | null) => (v === null ? null : v ? 'Yes' : 'No');
const months = (n: number | null) => (n === null ? null : `${n} months`);

type Form = {
  toolingFundingModel: string;
  termsMoldOwnership: string;
  termsAmortized: '' | 'yes' | 'no';
  termsAmortizationMonths: string;
  termsMinSupply: string;
  termsAgreementInPlace: '' | 'yes' | 'no';
  termsAgreementMonths: string;
};

const tri = (v: boolean | null): '' | 'yes' | 'no' => (v === null ? '' : v ? 'yes' : 'no');
const fromTri = (v: '' | 'yes' | 'no') => (v === '' ? null : v === 'yes');
const num = (v: string) => (v.trim() === '' ? null : Number(v));

function formFrom(v: CapitalTermsView): Form {
  return {
    toolingFundingModel: v.toolingFundingModel ?? '',
    termsMoldOwnership: v.moldOwnership ?? '',
    termsAmortized: tri(v.amortized),
    termsAmortizationMonths: v.amortizationMonths?.toString() ?? '',
    termsMinSupply: v.minSupply ?? '',
    termsAgreementInPlace: tri(v.agreementInPlace),
    termsAgreementMonths: v.agreementMonths?.toString() ?? '',
  };
}

/**
 * FB-25: the DOM id of a capital term's field (release blockers link to it). FB-41 (N1204-07): the same ids
 * on the Commercial terms tab, where the one Commercial-terms blocker line lands.
 */
/**
 * FB-52 (N1210-01; Matthew Graden, Bailey Schmitt, Dec 10): at Final Review nothing has gone to the customer,
 * so no agreement can be "in place". The stored column keeps its name (`terms_agreement_in_place`); the
 * question is now the agreement Pretium intends to propose. Screen text, not config (the app holds no
 * label config for the capital terms).
 */
export const PROPOSED_AGREEMENT_HINT =
  'Nothing has been shown to the customer yet; record the agreement you intend to propose.';

export const capitalTermFieldId = (term: string) => `capital-term-${term}`;

/** FB-41 (N1204-07): the "Confirm capital terms" button, where the blocker line lands once every term is in. */
export const CAPITAL_CONFIRM_ID = 'capital-term-confirm';

/**
 * Read-only rows for the capital terms (the review screen and the Commercial panel). FB-25: with
 * `markRequired`, the terms `capital_terms_required` names carry the red required marker.
 */
export function useCapitalTermItems(
  v: CapitalTermsView,
  markRequired = false,
  /** FB-37: false leaves the funding model out (the Commercial terms tab shows it once, elsewhere). */
  opts: { showFunding?: boolean; fundingNote?: string | null } = {},
): KeyValueItem[] {
  // FB-31 (N19-08): a retired funding code ($0 CER, Shared) still shows its label.
  const fundingLabel = useFundingLabel(v.toolingFundingModel);
  const mold = useValueList('mold_ownership');
  const label = (list: { code: string; label: string }[], code: string | null) =>
    code ? (list.find((e) => e.code === code)?.label ?? code) : null;
  const named = (term: string, text: string) => (
    <RequiredLabel required={markRequired && v.required.includes(term)}>{text}</RequiredLabel>
  );
  return [
    ...(opts.showFunding === false
      ? []
      : [
          {
            id: 'cap-funding',
            label: named('funding_model', 'Funding model'),
            value: [fundingLabel, opts.fundingNote].filter(Boolean).join(' · ') || null,
          },
        ]),
    {
      id: 'cap-mold',
      label: named('mold_ownership', 'Mold ownership'),
      value: label(mold, v.moldOwnership),
    },
    {
      id: 'cap-amortized',
      label: named('amortization', 'Amortized'),
      value: v.amortized
        ? `Yes, ${months(v.amortizationMonths) ?? 'months not given'}`
        : yesNo(v.amortized),
    },
    {
      id: 'cap-min-supply',
      label: named('min_supply', 'Minimum supply / shortfall'),
      value: v.minSupply,
    },
    {
      id: 'cap-agreement',
      // FB-52 (N1210-01): nothing has been shown to the customer yet, so the agreement is proposed.
      label: named('agreement', 'Proposed agreement'),
      value: v.agreementInPlace
        ? `Yes, ${months(v.agreementMonths) ?? 'duration not given'}`
        : yesNo(v.agreementInPlace),
    },
    {
      id: 'cap-finalized',
      label: 'Confirmed by the approver',
      value: v.finalizedAt
        ? `${v.finalizedByName ?? 'The approver'}, ${absoluteTime(v.finalizedAt)}`
        : 'Not confirmed',
    },
  ];
}

export function CapitalTerms({
  quoteNumber,
  view,
  mode,
  onSaved,
  termsCheckedAt = null,
  markRequired = false,
  showFunding = true,
  fundingNote = null,
}: {
  quoteNumber: string;
  view: CapitalTermsView;
  mode: CapitalTermsMode;
  onSaved: (next: QuoteDetail) => Promise<void> | void;
  /** DR-approver-leadership-admin-09: whether the terms were checked, to say when a change clears it. */
  termsCheckedAt?: string | null;
  /**
   * FB-25 (N17-26, N17-27): mark the terms `capital_terms_required` names as required (Final Review only;
   * nothing new is required earlier). FB-37 (N1203-02): the Commercial terms tab too, from the same rule.
   */
  markRequired?: boolean;
  /** FB-37 (N1203-03): false on the Commercial terms tab (the funding model is under MOQ & tooling funding). */
  showFunding?: boolean;
  /** FB-37: shown with the funding model (the customer's share from intake while funding is Shared). */
  fundingNote?: string | null;
}) {
  const items = useCapitalTermItems(view, markRequired, { showFunding, fundingNote });
  // DR-approver-leadership-admin-01: say why an approver cannot confirm them on this quote.
  const blocked = view.finalizeBlockedReason ? (
    <p className="text-muted-foreground text-sm" data-testid="capital-terms-blocked">
      {view.finalizeBlockedReason}
    </p>
  ) : null;
  if (mode === 'readonly') {
    return (
      <section aria-label="Capital terms" className="grid gap-2" data-testid="capital-terms">
        <CapitalTermsHeading />
        {blocked}
        <KeyValueGrid items={items} />
      </section>
    );
  }
  return (
    <>
      {blocked}
      <CapitalTermsForm
        key={`${view.finalizedAt}|${view.toolingFundingModel}|${view.moldOwnership}`}
        quoteNumber={quoteNumber}
        view={view}
        mode={mode}
        onSaved={onSaved}
        termsCheckedAt={termsCheckedAt}
        markRequired={markRequired}
        showFunding={showFunding}
        fundingNote={fundingNote}
      />
    </>
  );
}

/** FB-37 (N1203-07): a heading a reader scanning the page (or a screen reader's heading list) finds. */
function CapitalTermsHeading() {
  return (
    <h3 className="text-sm font-semibold" data-testid="capital-terms-heading">
      Capital terms
    </h3>
  );
}

function CapitalTermsForm({
  quoteNumber,
  view,
  mode,
  onSaved,
  termsCheckedAt,
  markRequired,
  showFunding,
  fundingNote,
}: {
  quoteNumber: string;
  view: CapitalTermsView;
  mode: 'prefill' | 'finalize';
  onSaved: (next: QuoteDetail) => Promise<void> | void;
  termsCheckedAt: string | null;
  markRequired: boolean;
  showFunding: boolean;
  fundingNote: string | null;
}) {
  const req = (term: string) => markRequired && view.required.includes(term);
  // FB-31 (N19-08): the active options plus the quote's own retired one, so the select shows it.
  const funding = useFundingOptions(view.toolingFundingModel);
  const mold = useValueList('mold_ownership');
  const stored = formFrom(view);
  const [form, setForm] = useState<Form>(stored);
  const [errors, setErrors] = useState<ServerError[]>([]);
  const set =
    <K extends keyof Form>(key: K) =>
    (value: Form[K]) =>
      setForm((f) => ({ ...f, [key]: value }));
  const changed = (k: keyof Form) => form[k] !== stored[k];
  const dirty = (Object.keys(form) as (keyof Form)[]).some(changed);
  const text = (v: string) => (v.trim() === '' ? null : v.trim());
  const finalize = mode === 'finalize';
  // FB-18 (W13-30): kept outside the form, which is re-keyed by its own save.
  const status = useSaved(`capital-terms:${quoteNumber}`);

  const save = useMutation({
    mutationFn: (finalized?: boolean) => {
      const body: TermsBody & CapitalTermsBody = {};
      if (finalize && showFunding && changed('toolingFundingModel'))
        body.toolingFundingModel = text(form.toolingFundingModel);
      if (changed('termsMoldOwnership')) body.termsMoldOwnership = text(form.termsMoldOwnership);
      if (changed('termsAmortized')) body.termsAmortized = fromTri(form.termsAmortized);
      if (changed('termsAmortizationMonths') && form.termsAmortized === 'yes')
        body.termsAmortizationMonths = num(form.termsAmortizationMonths);
      if (changed('termsMinSupply')) body.termsMinSupply = text(form.termsMinSupply);
      if (changed('termsAgreementInPlace'))
        body.termsAgreementInPlace = fromTri(form.termsAgreementInPlace);
      if (changed('termsAgreementMonths') && form.termsAgreementInPlace === 'yes')
        body.termsAgreementMonths = num(form.termsAgreementMonths);
      if (finalized !== undefined) body.finalized = finalized;
      if (finalize) {
        const { toolingFundingModel, finalized: f, ...capital } = body;
        return api.updateCapitalTerms(quoteNumber, {
          ...capital,
          ...(toolingFundingModel !== undefined ? { toolingFundingModel } : {}),
          ...(f !== undefined ? { finalized: f } : {}),
        });
      }
      const { toolingFundingModel: _f, finalized: _x, ...prefill } = body;
      return api.updateTerms(quoteNumber, prefill);
    },
    onSuccess: async (next, finalized) => {
      setErrors([]);
      await onSaved(next);
      status.markSaved();
      // DR-approver-leadership-admin-09: say what a change cleared, not just that it saved.
      const fundingChanged =
        view.toolingFundingModel !== next.commercial.terms.capital.toolingFundingModel;
      const checkedBefore = !!termsCheckedAt;
      const cleared = [
        view.finalizedAt && !next.commercial.terms.capital.finalizedAt
          ? 'the approver’s confirmation'
          : null,
        fundingChanged && checkedBefore && !next.commercial.terms.checkedAt
          ? 'the Sales or Pricing terms check (the funding model is part of the checked terms)'
          : null,
      ].filter(Boolean);
      toast.success({
        title: finalized ? 'Capital terms confirmed' : 'Capital terms saved',
        ...(cleared.length ? { description: `The change cleared ${cleared.join(' and ')}.` } : {}),
      });
    },
    onError: (err) => setErrors(problemErrors(err)),
  });

  return (
    <form
      aria-label="Capital terms"
      className="grid gap-4"
      data-testid="capital-terms"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined);
      }}
    >
      <div className="grid gap-1">
        <CapitalTermsHeading />
        <p className="text-muted-foreground text-xs">
          {finalize
            ? 'Edit them if needed, then confirm. Releasing the offer needs the confirmation; the terms lock when you approve.'
            : 'Pre-fill what you know. The approver confirms them at Final Review.'}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {finalize && showFunding && (
          <>
            <div
              id={capitalTermFieldId('funding_model')}
              className="grid scroll-mt-32"
              data-field-anchor=""
            >
              <Field
                label="Funding model"
                required={req('funding_model')}
                hint="Changing it clears the Sales or Pricing terms check: the terms are checked again."
                error={errorFor(errors, 'toolingFundingModel')}
              >
                {(id) => (
                  <NativeSelect
                    id={id}
                    value={form.toolingFundingModel}
                    onChange={(e) => set('toolingFundingModel')(e.target.value)}
                  >
                    <option value="">Not set</option>
                    {funding.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            </div>
            <FundingHelp options={funding} />
            <FinanceReviewLine
              code={form.toolingFundingModel}
              options={funding}
              className="sm:col-span-2"
            />
            {fundingNote && (
              <p
                className="text-muted-foreground text-xs sm:col-span-2"
                data-testid="customer-share"
              >
                Customer share from intake: {fundingNote}.
              </p>
            )}
          </>
        )}
        <div
          id={capitalTermFieldId('mold_ownership')}
          className="grid scroll-mt-32"
          data-field-anchor=""
        >
          <Field
            label="Mold ownership"
            required={req('mold_ownership')}
            error={errorFor(errors, 'termsMoldOwnership')}
          >
            {(id) => (
              <NativeSelect
                id={id}
                value={form.termsMoldOwnership}
                onChange={(e) => set('termsMoldOwnership')(e.target.value)}
              >
                <option value="">Not set</option>
                {mold.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        <div
          id={capitalTermFieldId('amortization')}
          className="grid scroll-mt-32"
          data-field-anchor=""
        >
          <Field
            label="Amortized"
            required={req('amortization')}
            error={errorFor(errors, 'termsAmortized')}
          >
            {(id) => (
              <NativeSelect
                id={id}
                value={form.termsAmortized}
                onChange={(e) => set('termsAmortized')(e.target.value as Form['termsAmortized'])}
              >
                <option value="">Not answered</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </NativeSelect>
            )}
          </Field>
        </div>
        {form.termsAmortized === 'yes' && (
          <Field
            label="Amortized over (months)"
            error={errorFor(errors, 'termsAmortizationMonths')}
          >
            {(id) => (
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={1}
                max={120}
                value={form.termsAmortizationMonths}
                onChange={(e) => set('termsAmortizationMonths')(e.target.value)}
              />
            )}
          </Field>
        )}
        <div
          id={capitalTermFieldId('agreement')}
          className="grid scroll-mt-32"
          data-field-anchor=""
        >
          <Field
            label="Proposed agreement"
            required={req('agreement')}
            error={errorFor(errors, 'termsAgreementInPlace')}
            hint={PROPOSED_AGREEMENT_HINT}
          >
            {(id) => (
              <NativeSelect
                id={id}
                value={form.termsAgreementInPlace}
                onChange={(e) =>
                  set('termsAgreementInPlace')(e.target.value as Form['termsAgreementInPlace'])
                }
              >
                <option value="">Not answered</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </NativeSelect>
            )}
          </Field>
        </div>
        {form.termsAgreementInPlace === 'yes' && (
          <Field
            label="Proposed agreement duration (months)"
            error={errorFor(errors, 'termsAgreementMonths')}
          >
            {(id) => (
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={1}
                max={240}
                value={form.termsAgreementMonths}
                onChange={(e) => set('termsAgreementMonths')(e.target.value)}
              />
            )}
          </Field>
        )}
      </div>
      <div id={capitalTermFieldId('min_supply')} className="grid scroll-mt-32" data-field-anchor="">
        <Field
          label="Minimum supply / shortfall terms"
          required={req('min_supply')}
          hint="Up to 300 characters. Write “None” if there are none."
          error={errorFor(errors, 'termsMinSupply')}
        >
          {(id) => (
            <Textarea
              id={id}
              maxLength={300}
              value={form.termsMinSupply}
              onChange={(e) => set('termsMinSupply')(e.target.value)}
            />
          )}
        </Field>
      </div>
      <p className="text-muted-foreground text-xs" data-testid="capital-terms-confirmed">
        {view.finalizedAt
          ? `Confirmed by ${view.finalizedByName ?? 'the approver'} on ${absoluteTime(view.finalizedAt)}.`
          : 'Not confirmed by the approver yet.'}
      </p>
      <CapitalErrors errors={errors} showFunding={showFunding} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant={finalize ? 'outline' : 'primary'}
          disabled={save.isPending || !dirty}
        >
          {save.isPending ? 'Saving…' : 'Save capital terms'}
        </Button>
        {finalize && (
          <Button
            type="button"
            disabled={save.isPending}
            onClick={() => save.mutate(true)}
            id={CAPITAL_CONFIRM_ID}
            data-field-anchor=""
            className="scroll-mt-32"
            data-testid="confirm-capital-terms"
          >
            {view.finalizedAt && !dirty ? 'Confirmed' : 'Confirm capital terms'}
          </Button>
        )}
        <SaveStatus {...saveStatusOf(save, status.saved && !dirty)} />
      </div>
    </form>
  );
}

/**
 * The capital-terms refusals not shown under a field of this form. FB-37 fix-forward: on the Commercial
 * terms tab the funding model is under "MOQ & tooling funding", so a refusal on it says so here, with a
 * way to that field.
 */
function CapitalErrors({ errors, showFunding }: { errors: ServerError[]; showFunding: boolean }) {
  const { listed, funding } = splitCapitalErrors(errors, showFunding);
  return (
    <>
      <FormErrors errors={listed} />
      {funding && (
        <p role="alert" className="text-destructive text-sm" data-testid="capital-funding-error">
          {funding.message}.{' '}
          <button
            type="button"
            className="cursor-pointer font-medium underline underline-offset-2"
            onClick={() => {
              const target = document.getElementById(FUNDING_FIELD_ID);
              const control = target?.querySelector<HTMLElement>('select') ?? target;
              control?.scrollIntoView({ block: 'center' });
              control?.focus({ preventScroll: true });
            }}
          >
            Set it under MOQ &amp; tooling funding
          </button>
        </p>
      )}
    </>
  );
}
