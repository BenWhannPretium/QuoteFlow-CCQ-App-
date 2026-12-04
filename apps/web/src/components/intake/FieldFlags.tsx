import type { FieldFlagsResponse, FieldFlagView } from '@ccq/contracts';
import { FLAGGABLE_INTAKE_FIELDS } from '@ccq/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlagIcon } from 'lucide-react';
import { createContext, useContext, useId, useState, type ReactNode } from 'react';

import type { KeyValueItem } from '@/components/KeyValueGrid';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { usePublicConfig } from '@/config/public-config';
import { api, isApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * FB-38 (N1203-10; provisional, switched off by `field_flags_enabled`): flag a field. Whoever may send
 * the quote back to the KAM flags an intake answer with a short note, from the quote's intake summary;
 * the send-back sends the open flags to the KAM. While the switch is off nothing here renders and the
 * flags are not even asked for.
 */

export const fieldFlagsQueryKey = (quoteNumber: string) => ['field-flags', quoteNumber] as const;

interface FieldFlagsContextValue {
  quoteNumber: string;
  view: FieldFlagsResponse;
}
const FieldFlagsContext = createContext<FieldFlagsContextValue | null>(null);

/** Inside a `FieldFlagsProvider` with the switch on. */
export const useFieldFlagsActive = () => useContext(FieldFlagsContext) !== null;

/** The item-level field keys (their flags name the item). */
export const ITEM_FLAG_FIELDS: ReadonlySet<string> = new Set(
  Object.entries(FLAGGABLE_INTAKE_FIELDS)
    .filter(([, level]) => level === 'item')
    .map(([key]) => key),
);

/** The quote's flags, while the switch is on (the public config says so). */
export function useFieldFlags(quoteNumber: string): FieldFlagsResponse | null {
  const { data: config } = usePublicConfig();
  const on = config?.settings.field_flags_enabled === true;
  const { data } = useQuery({
    queryKey: fieldFlagsQueryKey(quoteNumber),
    queryFn: () => api.fieldFlags(quoteNumber),
    enabled: on,
  });
  return on && data?.enabled ? data : null;
}

export function FieldFlagsProvider({
  quoteNumber,
  children,
}: {
  quoteNumber: string;
  children: ReactNode;
}) {
  const view = useFieldFlags(quoteNumber);
  return (
    <FieldFlagsContext.Provider value={view ? { quoteNumber, view } : null}>
      {children}
    </FieldFlagsContext.Provider>
  );
}

/** What a flag points at: the wizard's field key, and the item's key for an item's answer. */
export interface FlagTarget {
  fieldKey: string;
  itemKey: string | null;
  /** The fact's label, as the button names it ("Flag Resin for the KAM"). */
  label: string;
}

/**
 * Rows of a KeyValueGrid with a flag control after each flaggable label. `keys` maps a row's id (or its
 * string label) to the wizard's field key; `itemFields` are the item-level keys (their flags name
 * `itemKey`). Rows with no key, and every row while the switch is off, are returned as they are.
 */
export function withFieldFlags(
  rows: KeyValueItem[],
  keys: Readonly<Record<string, string>>,
  itemFields: ReadonlySet<string>,
  itemKey: string | null,
): KeyValueItem[] {
  return rows.map((row) => {
    const name = row.id ?? (typeof row.label === 'string' ? row.label : undefined);
    const fieldKey = name ? keys[name] : undefined;
    if (!fieldKey || typeof row.label !== 'string') return row;
    if (itemFields.has(fieldKey) && !itemKey) return row;
    return {
      ...row,
      id: row.id ?? row.label,
      label: (
        <FlaggableLabel
          label={row.label}
          target={{
            fieldKey,
            itemKey: itemFields.has(fieldKey) ? itemKey : null,
            label: row.label,
          }}
        />
      ),
    };
  });
}

function FlaggableLabel({ label, target }: { label: string; target: FlagTarget }) {
  const ctx = useContext(FieldFlagsContext);
  if (!ctx) return <>{label}</>;
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <FieldFlagControl target={target} />
    </span>
  );
}

const sameTarget = (f: FieldFlagView, t: FlagTarget) =>
  f.fieldKey === t.fieldKey && (f.itemKey ?? null) === t.itemKey;
const length = (s: string) => [...s.trim()].length;

/** The flag button after a fact's label, its note box, and the notes on hover or focus. */
export function FieldFlagControl({ target }: { target: FlagTarget }) {
  const ctx = useContext(FieldFlagsContext);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ids = { note: useId(), counter: useId(), desc: useId() };

  const flags = ctx ? ctx.view.flags.filter((f) => sameTarget(f, target)) : [];
  const mine = flags.find((f) => f.mine);
  const save = useMutation({
    mutationFn: async (action: 'save' | 'clear') => {
      if (!ctx) throw new Error('Flags are off');
      if (action === 'clear') return api.clearFieldFlag(ctx.quoteNumber, mine!.id);
      return mine
        ? api.updateFieldFlag(ctx.quoteNumber, mine.id, { note: note.trim() })
        : api.createFieldFlag(ctx.quoteNumber, {
            fieldKey: target.fieldKey,
            itemKey: target.itemKey,
            note: note.trim(),
          });
    },
    onSuccess: (view) => {
      if (ctx) qc.setQueryData(fieldFlagsQueryKey(ctx.quoteNumber), view);
      setOpen(false);
    },
    onError: (err) => setError(isApiError(err) ? err.message : 'Could not save the flag.'),
  });

  if (!ctx || (flags.length === 0 && !ctx.view.canFlag)) return null;
  const max = ctx.view.noteMaxLength;
  const used = length(note);
  const flagged = flags.length > 0;
  const canEdit = ctx.view.canFlag && (!flagged || Boolean(mine));
  const notes = flags.map(
    (f) => `${f.mine ? 'You' : (f.flaggedByName ?? 'A reviewer')}: ${f.note}`,
  );
  const name = flagged
    ? `${target.label}: flagged for the KAM`
    : `Flag ${target.label} for the KAM`;

  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        'size-6 min-h-6 rounded p-0 align-middle normal-case',
        flagged ? 'text-warning-foreground bg-warning' : 'text-muted-foreground',
      )}
      aria-describedby={flagged ? ids.desc : undefined}
      data-testid={`flag-${target.fieldKey}`}
      data-flagged={flagged || undefined}
      disabled={!canEdit && !flagged}
    >
      <FlagIcon aria-hidden className={cn('size-3.5', flagged && 'fill-current')} />
      <span className="sr-only">{name}</span>
    </Button>
  );

  return (
    <>
      {flagged && (
        <span id={ids.desc} className="sr-only">
          {notes.join('. ')}
        </span>
      )}
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (o) {
            setNote(mine?.note ?? '');
            setError(null);
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
          </TooltipTrigger>
          {flagged && !open && (
            <TooltipContent data-testid={`flag-tooltip-${target.fieldKey}`}>
              {notes.map((n) => (
                <span key={n} className="block normal-case">
                  {n}
                </span>
              ))}
            </TooltipContent>
          )}
        </Tooltip>
        <PopoverContent
          align="start"
          className="grid gap-3 text-sm normal-case"
          data-testid={`flag-box-${target.fieldKey}`}
        >
          <p className="font-semibold">
            {mine ? 'Your flag on' : flagged ? 'Flagged:' : 'Flag'} {target.label}
          </p>
          {flags
            .filter((f) => !f.mine)
            .map((f) => (
              <p
                key={f.id}
                className="bg-warning text-warning-foreground rounded-md px-2 py-1 text-xs"
              >
                {f.flaggedByName ?? 'A reviewer'}: {f.note}
              </p>
            ))}
          {canEdit && (
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (used === 0 || used > max) return;
                save.mutate('save');
              }}
            >
              <label htmlFor={ids.note} className="text-sm font-medium">
                What should the KAM fix?
              </label>
              <Textarea
                id={ids.note}
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-describedby={ids.counter}
                aria-invalid={used > max || undefined}
                data-testid="flag-note"
              />
              <p
                id={ids.counter}
                className={cn(
                  'text-xs',
                  used > max ? 'text-destructive font-medium' : 'text-muted-foreground',
                )}
                aria-live="polite"
              >
                {used} of {max} characters. The KAM sees this note when you send the quote back.
              </p>
              {error && (
                <p role="alert" className="text-destructive text-xs font-medium">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {mine && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={save.isPending}
                    onClick={() => save.mutate('clear')}
                    data-testid="flag-clear"
                  >
                    Clear flag
                  </Button>
                )}
                <PopoverClose asChild>
                  <Button type="button" variant="ghost" size="sm">
                    Cancel
                  </Button>
                </PopoverClose>
                <Button
                  type="submit"
                  size="sm"
                  disabled={save.isPending || used === 0 || used > max}
                  data-testid="flag-save"
                >
                  Save flag
                </Button>
              </div>
            </form>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

/**
 * The open flags, for the send-back decision dialog: what goes to the KAM with it ("You flagged: …").
 * Nothing while the switch is off or nothing is flagged.
 */
export function OpenFlagsList({
  quoteNumber,
  label,
}: {
  quoteNumber: string;
  label: (fieldKey: string) => string;
}) {
  const view = useFieldFlags(quoteNumber);
  if (!view || view.flags.length === 0) return null;
  return (
    <div
      className="bg-warning text-warning-foreground grid gap-1 rounded-md px-3 py-2 text-sm"
      data-testid="decision-flags"
    >
      <p className="font-semibold">These flags go to the KAM with this send-back:</p>
      <ul className="grid gap-1">
        {view.flags.map((f) => (
          <li key={f.id}>
            <span className="font-medium">
              {f.mine ? 'You flagged' : `${f.flaggedByName ?? 'A reviewer'} flagged`}{' '}
              {label(f.fieldKey)}:
            </span>{' '}
            {f.note}
          </li>
        ))}
      </ul>
    </div>
  );
}
