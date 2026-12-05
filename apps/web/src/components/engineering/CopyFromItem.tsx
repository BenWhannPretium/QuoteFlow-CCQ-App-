import {
  copyFromItem,
  parseEngCopyFromItemFields,
  planCopyFromItem,
  type EngCopyField,
} from '@ccq/domain';
import { CopyIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { usePublicConfig } from '@/config/public-config';

/** The Solution form's key for each field the setting may list (snake_case → the form's camelCase). */
export const COPY_FIELD_FORM_KEY = {
  plant_code: 'plantCode',
  machine_type: 'machineType',
  machine_platform: 'machinePlatform',
  cavitation: 'cavitation',
  cycle_time_s: 'cycleTimeS',
  tooling_notes: 'toolingNotes',
  prelim_capital_usd: 'prelimCapitalUsd',
} as const satisfies Record<EngCopyField, string>;
type FormKey = (typeof COPY_FIELD_FORM_KEY)[EngCopyField];
type SolutionValues = Readonly<Record<FormKey, string>>;

/** How the line after a copy names each field. */
const FIELD_WORDS: Record<EngCopyField, string> = {
  plant_code: 'plant',
  machine_type: 'machine type',
  machine_platform: 'machine platform',
  cavitation: 'cavitation',
  cycle_time_s: 'cycle time',
  tooling_notes: 'tooling notes',
  prelim_capital_usd: 'budgetary capital estimate',
};
const words = (fields: readonly EngCopyField[]) => {
  const list = fields.map((f) => FIELD_WORDS[f]);
  return list.length <= 1
    ? (list[0] ?? '')
    : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]!}`;
};

const toSnake = (values: SolutionValues): Partial<Record<EngCopyField, string>> =>
  Object.fromEntries(
    (Object.keys(COPY_FIELD_FORM_KEY) as EngCopyField[]).map((f) => [
      f,
      values[COPY_FIELD_FORM_KEY[f]],
    ]),
  );

/**
 * FB-43 (N1204-20): "Copy from Item N" on the Solution card of item 2 and up. It fills the fields in
 * `eng_copy_from_item_fields` (provisional) from another item into this item's form, unsaved: the
 * engineer checks and saves as with anything typed. A blank field is filled; one that already holds
 * something else is replaced only after the engineer confirms. With more than two items the engineer
 * picks the item. An empty setting shows nothing.
 */
export function CopyFromItem({
  items,
  itemId,
  form,
  sourceValues,
  apply,
}: {
  /** Every item on the quote, in order (id and display name: "Item 1 (16 oz bottle)"). */
  items: readonly { id: string; name: string }[];
  itemId: string | undefined;
  form: SolutionValues;
  /** The other item's values as its Solution card holds them (typed and not saved yet, or saved). */
  sourceValues: (itemId: string) => SolutionValues;
  apply: (patch: Partial<Record<FormKey, string>>) => void;
}) {
  const { data: config } = usePublicConfig();
  const fields = parseEngCopyFromItemFields(config?.settings.eng_copy_from_item_fields);
  const index = items.findIndex((i) => i.id === itemId);
  const others = items.filter((i) => i.id !== itemId);
  const [from, setFrom] = useState<string | undefined>(others[0]?.id);
  const [done, setDone] = useState<string | null>(null);
  const pickId = useId();
  if (!config || fields.length === 0 || index < 1 || others.length === 0) return null;
  const source = others.find((i) => i.id === from) ?? others[0]!;

  const copy = () => {
    const values = sourceValues(source.id);
    const plan = planCopyFromItem(fields, toSnake(form), toSnake(values));
    if (plan.fill.length === 0 && plan.overwrite.length === 0) {
      setDone(`Nothing to copy: ${source.name} has the same, or nothing, in ${words(fields)}.`);
      return;
    }
    const overwrite =
      plan.overwrite.length > 0 &&
      window.confirm(
        `This item already has a different ${words(plan.overwrite)}. Replace with ${source.name}'s?`,
      );
    const copied = copyFromItem(plan, toSnake(values), overwrite);
    const patch: Partial<Record<FormKey, string>> = {};
    for (const [f, v] of Object.entries(copied) as [EngCopyField, string][]) {
      patch[COPY_FIELD_FORM_KEY[f]] = v;
    }
    const changed = Object.keys(copied) as EngCopyField[];
    if (changed.length > 0) apply(patch);
    const kept = overwrite ? [] : plan.overwrite;
    setDone(
      changed.length === 0
        ? `Nothing copied: kept this item's ${words(kept)}.`
        : `Copied ${words(changed)} from ${source.name}${
            kept.length > 0 ? ` (kept this item's ${words(kept)})` : ''
          }. Not saved yet: check, then save.`,
    );
  };

  return (
    <div
      className="bg-secondary flex flex-wrap items-end gap-3 rounded-md px-3 py-2"
      data-testid="copy-from-item"
    >
      {others.length > 1 && (
        <div className="grid gap-1">
          <label htmlFor={pickId} className="text-sm font-medium">
            Copy from
          </label>
          <NativeSelect
            id={pickId}
            value={source.id}
            onChange={(e) => {
              setFrom(e.target.value);
              setDone(null);
            }}
            data-testid="copy-from-item-pick"
          >
            {others.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <Button type="button" variant="outline" onClick={copy} data-testid="copy-from-item-button">
        <CopyIcon aria-hidden="true" />
        Copy from {source.name.replace(/ \(.*\)$/, '')}
      </Button>
      <p className="text-muted-foreground basis-full text-xs">
        Fills the {words(fields)} from the other item. Nothing is saved until you save.
      </p>
      <p
        className="basis-full text-sm"
        aria-live="polite"
        data-testid="copy-from-item-status"
        hidden={!done}
      >
        {done}
      </p>
    </div>
  );
}
