import {
  LIKE_ITEM_MAX_RESULTS,
  compareLikeItem,
  type LikeItemCandidateInput,
  type LikeItemResult,
  type LikeItemSpecs,
} from './match';
import type { LikeItemTolerances } from './settings';

/**
 * FB-60 (Ben's brief, 2026-12-14): the typical search first. The KAM types part of an item name, item
 * number, description or mold number. Case-insensitive; every typed word must match somewhere; results
 * that start with the typed text rank first. A name search never excludes an item for a different resin
 * or size: it says how the item differs from what the KAM has entered. No database extension: the SQL is
 * `ILIKE` on typed columns and the ranking is here.
 */

/** The shortest search the finder runs (the brief: at least two characters). */
export const LIKE_ITEM_SEARCH_MIN_LENGTH = 2;
export const LIKE_ITEM_SEARCH_MAX_LENGTH = 100;
/** At most this many words are matched (the rest are ignored). */
export const LIKE_ITEM_SEARCH_MAX_TERMS = 6;

/** The typed words, lower-cased, without duplicates. "28-400" and "1.5" stay whole. */
export function likeItemSearchTerms(q: string): string[] {
  const words = q
    .toLowerCase()
    .split(/[\s,;]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  return [...new Set(words)].slice(0, LIKE_ITEM_SEARCH_MAX_TERMS);
}

/** The text a name search reads: item number, description (the item's name) and mold number. */
export const likeItemSearchFields = (c: LikeItemCandidateInput): string[] =>
  [c.itemNumber, c.description, c.moldNumber]
    .filter((v): v is string => !!v?.trim())
    .map((v) => v.toLowerCase());

/** Every typed word is in one of the fields (each word may match a different field). */
export function matchesAllTerms(fields: readonly string[], terms: readonly string[]): boolean {
  return terms.length > 0 && terms.every((t) => fields.some((f) => f.includes(t)));
}

const startsAWord = (field: string, term: string) =>
  field.startsWith(term) || field.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(term));

/**
 * 0: a field starts with the whole typed text; 1: every word starts a word somewhere; 2: the rest.
 * Lower ranks first.
 */
export function likeItemSearchTier(fields: readonly string[], q: string): 0 | 1 | 2 {
  const whole = q.trim().toLowerCase();
  if (whole && fields.some((f) => f.startsWith(whole))) return 0;
  const terms = likeItemSearchTerms(q);
  if (terms.every((t) => fields.some((f) => startsAWord(f, t)))) return 1;
  return 2;
}

/**
 * The name search's results: candidates where every typed word matches, ranked (starts with the typed
 * text first, then every word starting a word, then the rest; within a rank an exact item number, then the
 * newer, then by item number), at most `limit`, each compared with what was entered (differences
 * labelled, nothing excluded for them).
 */
export function rankLikeItemSearch(
  q: string,
  entered: LikeItemSpecs,
  candidates: readonly LikeItemCandidateInput[],
  tolerances: LikeItemTolerances,
  limit = LIKE_ITEM_MAX_RESULTS,
): LikeItemResult[] {
  const terms = likeItemSearchTerms(q);
  const whole = q.trim().toLowerCase();
  const seen = new Set<string>();
  const ranked: { c: LikeItemCandidateInput; tier: number; exact: boolean }[] = [];
  for (const c of candidates) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    const fields = likeItemSearchFields(c);
    if (!matchesAllTerms(fields, terms)) continue;
    ranked.push({
      c,
      tier: likeItemSearchTier(fields, q),
      exact: (c.itemNumber ?? '').trim().toLowerCase() === whole,
    });
  }
  ranked.sort(
    (a, b) =>
      a.tier - b.tier ||
      Number(b.exact) - Number(a.exact) ||
      (b.c.newest ?? '').localeCompare(a.c.newest ?? '') ||
      (a.c.itemNumber ?? a.c.description ?? '').localeCompare(
        b.c.itemNumber ?? b.c.description ?? '',
      ) ||
      a.c.key.localeCompare(b.c.key),
  );
  return ranked.slice(0, Math.max(0, limit)).map(({ c }) => {
    const { specs, newest: _newest, ...rest } = c;
    return { ...rest, comparison: compareLikeItem(entered, specs, tolerances) };
  });
}
