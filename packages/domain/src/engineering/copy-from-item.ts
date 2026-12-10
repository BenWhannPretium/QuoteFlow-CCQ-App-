import { z } from 'zod';

/**
 * FB-43 (N1204-20): "Copy from Item N" on the Engineering tab's Solution card,
 * for what is usually the same across the items of one quote. Which fields is a setting,
 * `eng_copy_from_item_fields`, seeded with plant, machine type and machine platform ("for sure plant,
 * most likely process, machine type … machine platform"), provisional: waits on Jim Zweifel to say which
 * fields Engineering wants copied. The process is not listed: the server derives it from the machine type
 * (`machine_type_process_map`), so it follows. An empty list hides the button.
 *
 * The copy fills the engineer's form only: nothing is saved until the engineer checks and saves, as with
 * anything typed. It fills a blank field; a field that already holds something else is overwritten only
 * when the engineer confirms. Pure: no I/O.
 */
export const ENG_COPY_FROM_ITEM_SETTING = 'eng_copy_from_item_fields';

/**
 * The Solution card's fields a copy may fill (snake_case, as the eng_review columns): everything the
 * engineer types there. The process type is derived, never typed, so it is not one of them.
 */
export const ENG_COPY_FROM_ITEM_ALLOWED = [
  'plant_code',
  'machine_type',
  'machine_platform',
  'cavitation',
  'cycle_time_s',
  'tooling_notes',
  // FB-45 (N1208-01): `prelim_capital_usd` is no longer typed (the server writes it from each item's own
  // cost lines), so it is no longer copied.
] as const;
export type EngCopyField = (typeof ENG_COPY_FROM_ITEM_ALLOWED)[number];

/** The seed (provisional): plant, machine type (the process follows) and machine platform. */
export const ENG_COPY_FROM_ITEM_SEED: readonly EngCopyField[] = [
  'plant_code',
  'machine_type',
  'machine_platform',
];

/** What an Admin may store: Solution card fields, each once. An empty list hides the button. */
export const engCopyFromItemFieldsSchema = z
  .array(
    z.enum(ENG_COPY_FROM_ITEM_ALLOWED, {
      error: `Each field must be one of the Solution card's: ${ENG_COPY_FROM_ITEM_ALLOWED.join(', ')}`,
    }),
  )
  .refine((fields) => new Set(fields).size === fields.length, { message: 'Each field once' });

/**
 * The setting as the Solution card uses it: a missing row reads as the seed (an environment the migration
 * has not reached yet); anything else unreadable reads as empty, so a bad value hides the button rather
 * than copying something unexpected. Unknown names are dropped; each field once, in the setting's order.
 */
export function parseEngCopyFromItemFields(setting: unknown): EngCopyField[] {
  if (setting === undefined) return [...ENG_COPY_FROM_ITEM_SEED];
  if (!Array.isArray(setting)) return [];
  const out: EngCopyField[] = [];
  const allowed: readonly unknown[] = ENG_COPY_FROM_ITEM_ALLOWED;
  for (const v of setting as unknown[]) {
    if (!allowed.includes(v)) continue;
    const field = v as EngCopyField;
    if (!out.includes(field)) out.push(field);
  }
  return out;
}

const blank = (v: string | null | undefined) => v === null || v === undefined || v.trim() === '';

/** What a copy would do: the fields it fills (blank here), and those it would overwrite (different here). */
export interface CopyFromItemPlan {
  fill: EngCopyField[];
  overwrite: EngCopyField[];
}

/**
 * Which listed fields a copy from `source` changes on `target` (both as the form holds them: strings,
 * blank for "not set"). A field blank on the source, or already the same, is left out.
 */
export function planCopyFromItem(
  fields: readonly EngCopyField[],
  target: Readonly<Partial<Record<EngCopyField, string | null>>>,
  source: Readonly<Partial<Record<EngCopyField, string | null>>>,
): CopyFromItemPlan {
  const plan: CopyFromItemPlan = { fill: [], overwrite: [] };
  for (const field of fields) {
    const from = source[field];
    if (blank(from)) continue;
    const here = target[field];
    if (blank(here)) plan.fill.push(field);
    else if (here!.trim() !== from!.trim()) plan.overwrite.push(field);
  }
  return plan;
}

/**
 * The target's values after the copy: the blank fields filled, and the different ones too only when
 * `overwrite` (the engineer confirmed). Returns only the fields it changes.
 */
export function copyFromItem(
  plan: CopyFromItemPlan,
  source: Readonly<Partial<Record<EngCopyField, string | null>>>,
  overwrite: boolean,
): Partial<Record<EngCopyField, string>> {
  const out: Partial<Record<EngCopyField, string>> = {};
  for (const field of [...plan.fill, ...(overwrite ? plan.overwrite : [])]) {
    out[field] = source[field]!.trim();
  }
  return out;
}
