import { CheckIcon, EyeOffIcon } from 'lucide-react';
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { FieldHelpButton } from '@/components/FieldHelp';
import { useShowFieldDefinitions } from '@/help/context';
import { isApiError } from '@/lib/api';
import {
  saveFailureReason,
  saveStatusView,
  savedStore,
  type SaveStatusState,
} from '@/lib/save-status';
import { cn } from '@/lib/utils';

// Small form helpers shared by the Engineering (B-10) and Quoting (B-11) tabs.

export interface ServerError {
  path: string;
  message: string;
}

/** A problem+json's `errors[]` (or its detail) as field errors. */
export const problemErrors = (err: unknown): ServerError[] =>
  isApiError(err)
    ? ((err.problem as { errors?: ServerError[] }).errors ?? [
        { path: '/', message: err.problem.detail ?? err.problem.title },
      ])
    : [{ path: '/', message: 'Something went wrong. Try again.' }];

export function errorFor(errors: ServerError[], field: string): string | undefined {
  return errors.find((e) => e.path === `/${field}`)?.message;
}

/**
 * A labelled form field. The control's hint and error are tied to it with `aria-describedby`, and an
 * error sets `aria-invalid` (DR-engineering-01: a screen reader hears the message with the field).
 *
 * Fields side by side go in a grid with the `field-row` class (index.css): from `sm` up each field's
 * label, control and hint share the row's tracks, so a label that wraps to two lines moves the whole
 * row's controls down with it instead of leaving one control lower than its neighbours.
 */
export function Field({
  label,
  hint: hintText,
  error,
  required = false,
  term,
  children,
}: {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  /** FB-25: the FB-15 red asterisk before the label (and "required" for screen readers). */
  required?: boolean;
  /** FB-63: a glossary key; the field's "i" then ends with "More in the glossary". */
  term?: string | undefined;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  // FB-63 (N1210-26): with "Show field definitions" off the hint moves behind an "i" (never the error).
  const showDefinitions = useShowFieldDefinitions();
  const hint = showDefinitions ? hintText : undefined;
  // A term's "i" shows either way (it carries the glossary link); otherwise only while definitions are off.
  const helpButton = Boolean(term) || (!showDefinitions && Boolean(hintText));
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;
  const control = children(id);
  const wired = isValidElement<Record<string, unknown>>(control)
    ? cloneElement(control, {
        'aria-describedby':
          [control.props['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined,
        ...(error ? { 'aria-invalid': true } : {}),
      })
    : control;
  // Three parts (label, control, hint and error) so a `field-row` grid can line them up across a row.
  return (
    <div
      data-slot="field"
      className={cn('grid content-start gap-1.5', error && 'text-destructive')}
    >
      {helpButton ? (
        <div className="flex items-center gap-1">
          <label htmlFor={id} className="text-sm font-medium">
            <RequiredLabel required={required}>{label}</RequiredLabel>
          </label>
          <FieldHelpButton label={label} text={hintText} term={term} />
        </div>
      ) : (
        <label htmlFor={id} className="text-sm font-medium">
          <RequiredLabel required={required}>{label}</RequiredLabel>
        </label>
      )}
      {wired}
      {(hint || error) && (
        <div className="grid content-start gap-1.5">
          {hint && (
            <span id={hintId} className="text-muted-foreground text-xs">
              {hint}
            </span>
          )}
          {error && (
            <span id={errorId} className="text-destructive text-xs" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The errors that have no field of their own. Pass `inline` (the paths a `Field` already shows) so a
 * message is shown once, not under the field and again here (DR-engineering-01, DR-pricing-finance-06).
 * The same message is listed once.
 */
export function FormErrors({
  errors,
  inline,
}: {
  errors: ServerError[];
  inline?: (path: string) => boolean;
}) {
  const seen = new Set<string>();
  const shown = errors.filter((e) => {
    if (inline?.(e.path) || seen.has(e.message)) return false;
    seen.add(e.message);
    return true;
  });
  if (shown.length === 0) return null;
  return (
    <div role="alert">
      <ul className="text-destructive grid gap-1 text-sm">
        {shown.map((e) => (
          <li key={e.path + e.message}>{e.message}</li>
        ))}
      </ul>
    </div>
  );
}

export function HiddenValue() {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
      <EyeOffIcon className="size-3.5" aria-hidden="true" />
      Hidden (commercial)
    </span>
  );
}

/**
 * FB-15 (W13-02, Zachary Cairns, Bailey Schmitt): a red asterisk before a required field's label, as
 * Salesforce shows it. The asterisk is hidden from screen readers; `RequiredLabel` adds the word.
 */
export function RequiredMark({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('text-destructive mr-1 font-semibold', className)}>
      *
    </span>
  );
}

/** A label's text with the asterisk before it and a visually hidden "required" after it. */
export function RequiredLabel({ required, children }: { required: boolean; children: ReactNode }) {
  return (
    <>
      {required && <RequiredMark />}
      {children}
      {required && <span className="sr-only"> (required)</span>}
    </>
  );
}

/** FB-15 (W13-02): the one-line key at the top of a form that uses `RequiredMark`. */
export function RequiredKey({ className }: { className?: string }) {
  return (
    <p className={cn('text-muted-foreground text-xs', className)} data-testid="required-key">
      <span aria-hidden="true" className="text-destructive font-semibold">
        *
      </span>{' '}
      Required to submit
    </p>
  );
}

/**
 * FB-18 (W13-30; Ben Whann and Bailey Schmitt, 2026-11-13): the line beside every explicit Save button.
 * "Saving…", then "Progress saved" until the form changes (role `status`), or "Not saved: <reason>"
 * (role `alert`) when the save failed. The toast still appears; this is where the eye already is.
 *
 * Every Save button already reads "Saving…" while it works, so that state is said to screen readers
 * only (the button's label changing is not announced) and is not shown twice.
 *
 * Put it next to the button, in a row that wraps:
 *
 *     const status = useSaved(`solution:${quoteNumber}`);
 *     // in the mutation's onSuccess: status.markSaved();
 *     <SaveStatus {...saveStatusOf(save, status.saved && !changed)} />
 */
export function SaveStatus({
  saving,
  saved,
  error,
  className,
}: SaveStatusState & { className?: string }) {
  const view = saveStatusView({ saving, saved, error });
  if (!view) return null;
  return (
    <span
      role={view.role}
      data-testid="save-progress"
      data-state={view.kind}
      className={cn(
        'inline-flex items-center gap-1 text-sm',
        view.kind === 'failed' ? 'text-destructive' : 'text-muted-foreground',
        view.kind === 'saving' && 'sr-only',
        className,
      )}
    >
      {view.kind === 'saved' && <CheckIcon className="text-success size-4" aria-hidden="true" />}
      {view.text}
    </span>
  );
}

/**
 * Whether the form named `scope` was just saved. The flag lives outside the form (`savedStore`), so it
 * survives a card that is re-keyed by its own save. Name the form and its record: `terms:CCQ-2026-00042`.
 * It says nothing about later edits: show "saved" only while the form is unchanged (`saved && !changed`).
 */
export function useSaved(scope: string): { saved: boolean; markSaved: () => void } {
  const saved = useSyncExternalStore(
    savedStore.subscribe,
    () => savedStore.isSaved(scope),
    () => false,
  );
  useEffect(() => savedStore.mount(scope), [scope]);
  return { saved, markSaved: () => savedStore.mark(scope) };
}

/** Two flat form states hold the same values: nothing to save. */
export const sameValues = <T extends object>(a: T, b: T): boolean =>
  (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k]);

/** The `SaveStatus` props for a form saved by a mutation: saving, saved, or why the save failed. */
export function saveStatusOf(
  save: { isPending: boolean; isError: boolean; error: unknown },
  saved: boolean,
): SaveStatusState {
  const reason = () => saveFailureReason(problemErrors(save.error).map((e) => e.message));
  return { saving: save.isPending, saved, error: save.isError ? reason() : null };
}

/**
 * "Progress saved" for a save that happens somewhere else, in a dialog that closes: shown where the user
 * started (beside the row's Edit button) until the next save of that scope begins. The dialog marks the
 * scope with `savedStore.mark(scope)`.
 */
export function SavedNote({ scope, className }: { scope: string; className?: string }) {
  const { saved } = useSaved(scope);
  return <SaveStatus saved={saved} {...(className ? { className } : {})} />;
}
