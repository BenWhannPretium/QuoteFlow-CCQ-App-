import { z } from 'zod';

/**
 * FB-51 (N1209-06, Dec 9 wrap-up; Bailey Schmitt, confirmed by Ben Whann): a structured resin blend.
 * The Resin list has a "Blend of resins" entry (value-list meta `blend: true`, seeded `BLEND`,
 * provisional). While an item's resin is one, the KAM fills in rows: a whole-number percent and a resin
 * picked from the Resin list, one row for each resin. "It forces them to do it." PCR is its own list and
 * stays separate.
 *
 * A row's resin is any active Resin entry that is not itself a blend choice (`blend: true`), not
 * "Other" (`freeText: true`) and not marked `blendPart: false` (an entry that is a blend in itself, such
 * as MDPE). The most rows is a setting (`intake_resin_blend_max_rows`, seeded 4, provisional); at least
 * two, because one resin is not a blend.
 */

export const INTAKE_RESIN_BLEND_MAX_ROWS_SETTING = 'intake_resin_blend_max_rows';
/** Seed (provisional): four resins at most (question for Bailey Schmitt). */
export const INTAKE_RESIN_BLEND_MAX_ROWS_SEED = 4;
/** A blend is two resins or more (not a business choice: one resin is not a blend). */
export const RESIN_BLEND_MIN_ROWS = 2;
/** Whatever the setting says, never more rows than this (keeps the stored value small). */
export const RESIN_BLEND_MAX_ROWS_CAP = 10;

export const intakeResinBlendMaxRowsSchema = z
  .number()
  .int()
  .min(RESIN_BLEND_MIN_ROWS)
  .max(RESIN_BLEND_MAX_ROWS_CAP);

/** The setting as stored; anything unreadable falls back to the seed. */
export function parseIntakeResinBlendMaxRows(value: unknown): number {
  const parsed = intakeResinBlendMaxRowsSchema.safeParse(value);
  return parsed.success ? parsed.data : INTAKE_RESIN_BLEND_MAX_ROWS_SEED;
}

/**
 * One row as the contract carries it. The percent may be null while the KAM is still typing (a draft
 * keeps it); the submit rules below refuse it.
 */
export const resinBlendRowSchema = z.object({
  resin: z.string().trim().max(60).nullable(),
  pct: z.number().int().min(0).max(100).nullable(),
});
export type ResinBlendRow = z.infer<typeof resinBlendRowSchema>;

/** The rows a draft may carry (a few more than the setting, so a lowered setting can still be read). */
export const resinBlendSchema = z.array(resinBlendRowSchema).max(RESIN_BLEND_MAX_ROWS_CAP);

interface ResinEntry {
  code: string;
  meta: unknown;
}
const meta = (e: ResinEntry) => (e.meta ?? {}) as Record<string, unknown>;

/** The Resin entries that are a blend choice (meta `blend: true`). */
export const resinBlendChoiceCodes = (entries: readonly ResinEntry[] | undefined): string[] =>
  (entries ?? []).filter((e) => meta(e).blend === true).map((e) => e.code);

/** The Resin entries a blend row may pick: not a blend choice, not "Other", not `blendPart: false`. */
export const resinBlendPartCodes = (entries: readonly ResinEntry[] | undefined): string[] =>
  (entries ?? [])
    .filter((e) => {
      const m = meta(e);
      return m.blend !== true && m.freeText !== true && m.blendPart !== false;
    })
    .map((e) => e.code);

export interface ResinBlendConfig {
  /** Resin codes that are a blend choice (`blend: true`). */
  resinBlendCodes: readonly string[];
  /** Resin codes a row may pick (active). */
  resinBlendPartCodes: readonly string[];
  /** The most rows (`intake_resin_blend_max_rows`). */
  resinBlendMaxRows: number;
}

/** Whether the item's resin is a blend choice. */
export const isResinBlend = (resin: unknown, config: Pick<ResinBlendConfig, 'resinBlendCodes'>) =>
  typeof resin === 'string' && config.resinBlendCodes.includes(resin);

/** The rows as the item stores them: blank rows dropped; none at all unless the resin is a blend. */
export function storedResinBlend(
  resin: unknown,
  rows: readonly ResinBlendRow[] | null | undefined,
  config: Pick<ResinBlendConfig, 'resinBlendCodes'>,
): { resin: string; pct: number }[] {
  if (!isResinBlend(resin, config)) return [];
  return (rows ?? []).flatMap((r) => {
    const code = r.resin?.trim();
    return code && typeof r.pct === 'number' ? [{ resin: code, pct: r.pct }] : [];
  });
}

/** The sum of the percents given so far (a blank percent counts as 0). */
export const resinBlendTotal = (rows: readonly ResinBlendRow[] | null | undefined): number =>
  (rows ?? []).reduce((sum, r) => sum + (typeof r.pct === 'number' ? r.pct : 0), 0);

/** "The blend adds up to 80%. Add 20%." / "… Take off 10%." / null when it is 100. */
export function resinBlendTotalMessage(total: number): string | null {
  if (total === 100) return null;
  return total < 100
    ? `The blend adds up to ${total}%. Add ${100 - total}%.`
    : `The blend adds up to ${total}%. Take off ${total - 100}%.`;
}

export interface ResinBlendIssue {
  field: 'resin_blend';
  code: 'MISSING_FIELD' | 'INVALID_VALUE';
  message: string;
}

/**
 * What stops the submit while the resin is a blend: at least two rows and at most the setting, each with
 * a resin from the allowed list and a whole percent from 1 to 99, no resin twice, and a total of exactly
 * 100. Nothing while the resin is not a blend (the rows are then cleared, `storedResinBlend`).
 */
export function resinBlendIssues(
  values: { resin?: unknown; resin_blend?: unknown },
  config: ResinBlendConfig,
): ResinBlendIssue[] {
  if (!isResinBlend(values.resin, config)) return [];
  const parsed = resinBlendSchema.safeParse(values.resin_blend ?? []);
  const rows = parsed.success ? parsed.data : [];
  const issue = (code: ResinBlendIssue['code'], message: string): ResinBlendIssue => ({
    field: 'resin_blend',
    code,
    message,
  });
  const out: ResinBlendIssue[] = [];
  if (rows.length < RESIN_BLEND_MIN_ROWS) {
    out.push(
      issue('MISSING_FIELD', 'Give each resin in the blend and its share: at least two resins'),
    );
  }
  if (rows.length > config.resinBlendMaxRows) {
    out.push(issue('INVALID_VALUE', `A blend can have at most ${config.resinBlendMaxRows} resins`));
  }
  const seen = new Set<string>();
  let missingResin = false;
  let badResin = false;
  let badPct = false;
  let twice = false;
  for (const r of rows) {
    const code = r.resin?.trim() ?? '';
    if (!code) missingResin = true;
    else if (!config.resinBlendPartCodes.includes(code)) badResin = true;
    else if (seen.has(code)) twice = true;
    if (code) seen.add(code);
    if (typeof r.pct !== 'number' || !Number.isInteger(r.pct) || r.pct < 1 || r.pct > 99) {
      badPct = true;
    }
  }
  if (missingResin) out.push(issue('MISSING_FIELD', 'Pick a resin for each row of the blend'));
  if (badResin) {
    out.push(
      issue('INVALID_VALUE', 'A blend row takes a resin from the list (not a blend or Other)'),
    );
  }
  if (twice) out.push(issue('INVALID_VALUE', 'Each resin once in the blend'));
  if (badPct) {
    out.push(issue('INVALID_VALUE', 'Give each share as a whole percent from 1 to 99'));
  }
  // The total counts a blank percent as 0, so "Add 20%" is said even while a row is still empty.
  const totalMessage = resinBlendTotalMessage(resinBlendTotal(rows));
  if (rows.length >= RESIN_BLEND_MIN_ROWS && totalMessage) {
    out.push(issue('INVALID_VALUE', totalMessage));
  }
  return out;
}

/**
 * The resin as words: the readable blend when the item has blend rows (it has rows only while its resin
 * is a blend choice), the resin's label otherwise. Nothing that reads a resin treats a blend choice as a
 * particular resin: it shows the rows.
 */
export function resinDisplayText(
  resin: string | null | undefined,
  blend: readonly { resin: string | null; pct: number | null }[] | null | undefined,
  labelOf: (code: string) => string,
): string | null {
  return resinBlendText(blend, labelOf) ?? (resin ? labelOf(resin) : null);
}

/** "50% HDPE, 50% LDPE": the readable blend, in the KAM's order. */
export function resinBlendText(
  rows: readonly { resin: string | null; pct: number | null }[] | null | undefined,
  labelOf: (code: string) => string,
): string | null {
  const given = (rows ?? []).filter(
    (r): r is { resin: string; pct: number } =>
      typeof r.resin === 'string' && r.resin.trim() !== '' && typeof r.pct === 'number',
  );
  if (given.length === 0) return null;
  return given.map((r) => `${r.pct}% ${labelOf(r.resin)}`).join(', ');
}
