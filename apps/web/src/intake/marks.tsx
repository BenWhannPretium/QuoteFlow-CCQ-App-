import { FlagIcon, SparklesIcon } from 'lucide-react';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';

/**
 * FB-38 (N1203-08, N1203-10): what the wizard marks on a field, by its element id (`intake-<field>`).
 *
 * - `missing`: after the KAM pressed Submit with answers missing, each missing field's message. The
 *   field shows it under the control (red, announced) and its control gets `aria-invalid` (the red
 *   outline). The marks follow the live evaluation, so a field loses its mark once it is answered.
 * - `flagged`: on a rework, the fields the send-back flagged (`field_flags_enabled`), with each note.
 *   The field is outlined and shows the note.
 * - `assisted` (MCP-04, P0-4): the answers an assistant filled (the draft's open sources), with where it
 *   said the value came from. A quiet line under the field, not an error: no outline, no `aria-invalid`.
 *   It goes when the KAM changes the answer and the autosave returns (the server clears the source).
 */
export interface IntakeMarks {
  missing: ReadonlyMap<string, string>;
  flagged: ReadonlyMap<string, string>;
  assisted: ReadonlyMap<string, { kind: string; note: string }>;
}

const NONE: IntakeMarks = { missing: new Map(), flagged: new Map(), assisted: new Map() };
export const IntakeMarksContext = createContext<IntakeMarks>(NONE);

const SET_BY_MARKS = 'data-missing-mark';

/**
 * The marks for one field or group: renders the flag note, the assistant's source and the missing
 * message, and puts the state on the enclosing `[data-field]` element (`data-flagged`, styled in
 * index.css; `data-assisted`, the source kind) and `aria-invalid` on
 * its control (the element with the field's id, else its first control). Attributes this sets are
 * removed again when the mark goes; an `aria-invalid` the control set itself is left alone.
 */
export function FieldMarks({ id }: { id: string }) {
  const marks = useContext(IntakeMarksContext);
  const missing = marks.missing.get(id);
  const flagged = marks.flagged.get(id);
  const assisted = marks.assisted.get(id);
  const anchor = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const host = anchor.current?.closest<HTMLElement>('[data-field]');
    if (!host) return;
    if (flagged !== undefined) host.setAttribute('data-flagged', '');
    else host.removeAttribute('data-flagged');
    if (assisted !== undefined) host.setAttribute('data-assisted', assisted.kind);
    else host.removeAttribute('data-assisted');
    const control =
      host.querySelector<HTMLElement>(`#${CSS.escape(id)}`) ??
      host.querySelector<HTMLElement>('input, select, textarea, [role="combobox"]');
    if (!control) return;
    if (missing !== undefined) {
      if (!control.hasAttribute('aria-invalid') || control.hasAttribute(SET_BY_MARKS)) {
        control.setAttribute('aria-invalid', 'true');
        control.setAttribute(SET_BY_MARKS, '');
      }
    } else if (control.hasAttribute(SET_BY_MARKS)) {
      control.removeAttribute('aria-invalid');
      control.removeAttribute(SET_BY_MARKS);
    }
  });

  return (
    <span ref={anchor} className="contents">
      {flagged !== undefined && (
        <span
          className="bg-warning text-warning-foreground flex items-start gap-1.5 rounded-md px-2 py-1 text-xs"
          data-testid={`flag-note-${id}`}
        >
          <FlagIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 fill-current" />
          <span>
            <span className="font-semibold">Flagged: </span>
            {flagged}
          </span>
        </span>
      )}
      {assisted !== undefined && (
        <span
          className="text-muted-foreground flex items-start gap-1.5 text-xs"
          data-testid={`assisted-${id}`}
        >
          <SparklesIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>Filled by your assistant: {assisted.note}</span>
        </span>
      )}
      {missing !== undefined && (
        <span
          role="alert"
          className="text-destructive block text-xs font-medium"
          data-testid={`missing-${id}`}
        >
          {missing}
        </span>
      )}
    </span>
  );
}
