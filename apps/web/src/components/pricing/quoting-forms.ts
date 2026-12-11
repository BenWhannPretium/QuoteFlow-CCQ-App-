/**
 * The two Quoting cards compare their form with what is stored to decide "nothing to save" and, since
 * UX-001, "unsaved changes" (which holds back Submit and asks before leaving). Both must be measured on
 * what the server would store, or a difference the server ignores can never be saved away:
 * surrounding spaces are trimmed, and a pending justification is kept only while the status is Pending.
 */

export interface CapitalForm {
  capitalReadiness: string;
  capitalNotes: string;
  capitalPendingJustification: string;
}

export const capitalForm = (
  record:
    | {
        capitalReadiness?: string | null | undefined;
        capitalNotes?: string | null | undefined;
        capitalPendingJustification?: string | null | undefined;
      }
    | null
    | undefined,
): CapitalForm => ({
  capitalReadiness: record?.capitalReadiness ?? '',
  capitalNotes: record?.capitalNotes ?? '',
  capitalPendingJustification: record?.capitalPendingJustification ?? '',
});

/** The capital form as the server would store it. */
export const capitalComparable = (form: CapitalForm): CapitalForm => ({
  capitalReadiness: form.capitalReadiness,
  capitalNotes: form.capitalNotes.trim(),
  capitalPendingJustification:
    form.capitalReadiness === 'pending' ? form.capitalPendingJustification.trim() : '',
});

/** "ERF-1, ERF-2" as a list: split on spaces, commas and semicolons, blanks dropped. */
export const splitRefs = (text: string): string[] =>
  text
    .split(/[\s,;]+/)
    .map((r) => r.trim())
    .filter(Boolean);

export interface PricingRecordForm {
  approvedBy: string;
  approvedAt: string;
  pricingBasisNote: string;
  approvedRangeNote: string;
  erfRefs: string;
  costingCompleted: boolean;
  /** FB-53 (N1210-06): Pricing's tooling markup in %, as typed ('' = not set). */
  toolingMarkupPct: string;
}

/** FB-53: a typed percentage as the server would store it ("12.50" and "12.5" are the same). */
export function markupComparable(typed: string): string {
  const t = typed.trim();
  if (t === '') return '';
  const n = Number(t);
  return Number.isFinite(n) ? String(n) : t;
}

/** FB-53: the typed markup for the request body: '' clears it (null); otherwise the number. */
export function markupBody(typed: string): number | null {
  const t = typed.trim();
  return t === '' ? null : Number(t);
}

/** FB-53: what is wrong with a typed markup, or null (the server checks again). */
export function markupError(typed: string): string | null {
  const t = typed.trim();
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 100 || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
    return 'Enter the markup from 0 to 100 % (two decimals), or leave it blank for the default';
  }
  return null;
}

/** The pricing record form as the server would store it. */
export const recordComparable = (form: PricingRecordForm): PricingRecordForm => ({
  ...form,
  pricingBasisNote: form.pricingBasisNote.trim(),
  approvedRangeNote: form.approvedRangeNote.trim(),
  erfRefs: splitRefs(form.erfRefs).join(', '),
  toolingMarkupPct: markupComparable(form.toolingMarkupPct),
});
