import {
  LIKE_ITEM_NUMERIC_ATTRIBUTES,
  type LikeItemNumericAttribute,
  type LikeItemTolerances,
} from './settings';

/**
 * FB-60 (N1210-23): the like-item finder's matching. Pure: no I/O, no model, no learning, no price and no
 * customer. A suggestion is never a decision: the caller only lists candidates; nothing is filled in
 * without a person's click.
 *
 * Rules (Bailey Schmitt and Pricing, Dec 9 and 10):
 * - the resin must match: a candidate with another resin, or with no resin on record, is never suggested;
 * - the neck finish must match when both are known;
 * - capacity, height, width or diameter, depth and gram weight score by closeness within the tolerances
 *   (`like_item_tolerances`, placeholders); an attribute missing on either side is unknown, not a mismatch;
 * - too little entered (the neck finish, the dimensions and the gram weight, and the resin) → no
 *   suggestions and the caller says what to enter. It never guesses.
 */

export const LIKE_ITEM_ATTRIBUTES = [
  'resin',
  'neckFinish',
  ...LIKE_ITEM_NUMERIC_ATTRIBUTES,
] as const;
export type LikeItemAttribute = (typeof LIKE_ITEM_ATTRIBUTES)[number];

export const LIKE_ITEM_SOURCES = ['pricing_history', 'salesforce'] as const;
export type LikeItemSource = (typeof LIKE_ITEM_SOURCES)[number];

/** What is known about an item. Every attribute may be missing. Sizes in mm, weight in g, capacity in ml. */
export interface LikeItemSpecs {
  /** A resin code (entered) or the resin as the source writes it (a candidate). */
  resin?: string | null | undefined;
  /** As "28-400" (diameter and finish). */
  neckFinish?: string | null | undefined;
  capacityMl?: number | null | undefined;
  /** How the capacity was written ("16 oz"), for display. */
  capacityText?: string | null | undefined;
  heightMm?: number | null | undefined;
  widthOrDiameterMm?: number | null | undefined;
  depthMm?: number | null | undefined;
  gramWeightG?: number | null | undefined;
}

export interface LikeItemCandidateInput {
  /** Unique per item and source (duplicates of the same item are dropped, the first kept). */
  key: string;
  source: LikeItemSource;
  itemNumber: string | null;
  description: string | null;
  moldNumber?: string | null | undefined;
  plant?: string | null | undefined;
  requestNumber?: string | null | undefined;
  /** For ties: the newer first (ISO date). */
  newest?: string | null | undefined;
  specs: LikeItemSpecs;
}

export interface LikeItemAttributeValue {
  attribute: LikeItemAttribute;
  /** The candidate's value, as shown. */
  value: string;
}
export interface LikeItemAttributeDifference {
  attribute: LikeItemAttribute;
  /** The candidate's value, as shown. */
  candidate: string;
  /** What the person entered, as shown. */
  entered: string;
}
export interface LikeItemComparison {
  matched: LikeItemAttributeValue[];
  differed: LikeItemAttributeDifference[];
  unknown: LikeItemAttribute[];
  /** Sum over the matched numeric attributes of (1 − difference / tolerance): higher is closer. */
  closeness: number;
}

export interface LikeItemResult extends Omit<LikeItemCandidateInput, 'specs' | 'newest'> {
  comparison: LikeItemComparison;
}

/** The most rows either section shows (the brief: up to ten). */
export const LIKE_ITEM_MAX_RESULTS = 10;

const ML_PER: Record<string, number> = {
  floz: 29.5735,
  oz: 29.5735,
  ml: 1,
  cc: 1,
  l: 1000,
  ltr: 1000,
  liter: 1000,
  litre: 1000,
  gal: 3785.41,
  gallon: 3785.41,
};

/**
 * A capacity in ml from how Sales writes it ("16 oz", "16oz", "500 ml", "1 gallon", "1.5 L"). Null when
 * there is no number with a known unit: a bare number is not guessed at.
 */
export function parseCapacityMl(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = /(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|oz|ml|cc|ltr|liters?|litres?|l|gallons?|gal)\b/i.exec(
    text,
  );
  if (!m) return null;
  const unit = m[2]!.toLowerCase().replace(/[.\s]/g, '').replace(/s$/, '');
  const per = ML_PER[unit];
  const n = Number(m[1]);
  return per && Number.isFinite(n) && n > 0 ? Math.round(n * per * 10) / 10 : null;
}

const tokens = (s: string) =>
  s
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);

/**
 * The entered resin code against the candidate's resin text: the same code, or the code as a whole word
 * of the text ("HDPE" matches "HDPE Natural" and "PCR-HDPE", never "PETG" for "PET").
 */
export function resinMatches(entered: string, candidate: string): boolean {
  const code = tokens(entered).join('');
  if (!code) return false;
  const words = tokens(candidate);
  return words.join('') === code || words.includes(code);
}

/** A neck finish for comparing: "28mm 400", "28/400", "28 - 400" all read "28-400". */
export function normalizeNeckFinish(text: string | null | undefined): string | null {
  if (!text) return null;
  const out = text
    .toUpperCase()
    .replace(/MM\b/g, ' ')
    .replace(/[\s/_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return out || null;
}

/**
 * The intake's neck (diameter and finish lists) as one neck finish, or null when either part is missing or
 * is Custom (a custom neck is not compared: it is unknown).
 */
export function neckFinishOf(
  diameter: string | null | undefined,
  finishType: string | null | undefined,
): string | null {
  if (!diameter || !finishType) return null;
  if (diameter.toUpperCase() === 'CUSTOM' || finishType.toUpperCase() === 'CUSTOM') return null;
  return normalizeNeckFinish(`${diameter}-${finishType}`);
}

const known = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

const round = (v: number) => (Math.round(v * 10) / 10).toString();

/** An attribute's value as the panel shows it. */
export function formatLikeItemValue(
  attribute: LikeItemAttribute,
  specs: LikeItemSpecs,
): string | null {
  switch (attribute) {
    case 'resin':
      return specs.resin?.trim() || null;
    case 'neckFinish':
      return normalizeNeckFinish(specs.neckFinish);
    case 'capacity':
      if (specs.capacityText?.trim()) return specs.capacityText.trim();
      return known(specs.capacityMl) ? `${round(specs.capacityMl)} ml` : null;
    case 'gramWeightG':
      return known(specs.gramWeightG) ? `${round(specs.gramWeightG)} g` : null;
    default: {
      const v = specs[attribute];
      return known(v) ? `${round(v)} mm` : null;
    }
  }
}

const numeric = (attribute: LikeItemNumericAttribute, s: LikeItemSpecs) =>
  attribute === 'capacity' ? s.capacityMl : s[attribute];

/** Compare a candidate with what was entered: matched, differed (with both values) and unknown. */
export function compareLikeItem(
  entered: LikeItemSpecs,
  candidate: LikeItemSpecs,
  tolerances: LikeItemTolerances,
): LikeItemComparison {
  const out: LikeItemComparison = { matched: [], differed: [], unknown: [], closeness: 0 };
  const show = (a: LikeItemAttribute) => ({
    candidate: formatLikeItemValue(a, candidate)!,
    entered: formatLikeItemValue(a, entered)!,
  });

  // Resin: the code as a word of the candidate's resin.
  if (entered.resin?.trim() && candidate.resin?.trim()) {
    if (resinMatches(entered.resin, candidate.resin)) {
      out.matched.push({ attribute: 'resin', value: show('resin').candidate });
    } else out.differed.push({ attribute: 'resin', ...show('resin') });
  } else out.unknown.push('resin');

  const neckE = normalizeNeckFinish(entered.neckFinish);
  const neckC = normalizeNeckFinish(candidate.neckFinish);
  if (neckE && neckC) {
    if (neckE === neckC) out.matched.push({ attribute: 'neckFinish', value: neckC });
    else out.differed.push({ attribute: 'neckFinish', candidate: neckC, entered: neckE });
  } else out.unknown.push('neckFinish');

  for (const a of LIKE_ITEM_NUMERIC_ATTRIBUTES) {
    const e = numeric(a, entered);
    const c = numeric(a, candidate);
    if (!known(e) || !known(c)) {
      out.unknown.push(a);
      continue;
    }
    const pct = (Math.abs(c - e) / e) * 100;
    const tol = tolerances[a];
    if (pct <= tol) {
      out.matched.push({ attribute: a, value: show(a).candidate });
      out.closeness += tol === 0 ? 1 : 1 - pct / tol;
    } else out.differed.push({ attribute: a, ...show(a) });
  }
  return out;
}

/** The must-haves before any suggestion (Bailey Schmitt): the resin, the neck finish, the dimensions and the gram weight. */
export const LIKE_ITEM_MUST_HAVES = ['resin', 'neckFinish', 'dimensions', 'gramWeightG'] as const;
export type LikeItemMustHave = (typeof LIKE_ITEM_MUST_HAVES)[number];

const MUST_HAVE_WORDS: Record<LikeItemMustHave, string> = {
  resin: 'a single resin',
  neckFinish: 'the neck finish',
  dimensions: 'the height and width or diameter',
  gramWeightG: 'the gram weight',
};

/** Which must-haves are missing from what was entered (dimensions = height and width or diameter). */
export function missingMustHaves(entered: LikeItemSpecs): LikeItemMustHave[] {
  const missing: LikeItemMustHave[] = [];
  if (!entered.resin?.trim()) missing.push('resin');
  if (!normalizeNeckFinish(entered.neckFinish)) missing.push('neckFinish');
  if (!known(entered.heightMm) || !known(entered.widthOrDiameterMm)) missing.push('dimensions');
  if (!known(entered.gramWeightG)) missing.push('gramWeightG');
  return missing;
}

/** "Enter the neck finish and the gram weight to get suggestions." */
export function enterToGetSuggestions(missing: readonly LikeItemMustHave[]): string | null {
  if (missing.length === 0) return null;
  const words = missing.map((m) => MUST_HAVE_WORDS[m]);
  const list =
    words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
  return `Enter ${list} to get suggestions.`;
}

export type LikeItemSuggestions =
  | { status: 'needs'; missing: LikeItemMustHave[]; message: string; results: [] }
  | { status: 'ok'; results: LikeItemResult[] };

const toResult = (c: LikeItemCandidateInput, comparison: LikeItemComparison): LikeItemResult => {
  const { specs: _specs, newest: _newest, ...rest } = c;
  return { ...rest, comparison };
};

function dedupe<T extends { key: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}

/**
 * "Suggested from what you entered": candidates whose resin matches (and neck finish, when both are known),
 * with at least one other attribute within tolerance and no more attributes outside tolerance than within,
 * closest first. Nothing when a must-have is missing.
 */
export function suggestLikeItems(
  entered: LikeItemSpecs,
  candidates: readonly LikeItemCandidateInput[],
  tolerances: LikeItemTolerances,
  limit = LIKE_ITEM_MAX_RESULTS,
): LikeItemSuggestions {
  const missing = missingMustHaves(entered);
  if (missing.length > 0) {
    return { status: 'needs', missing, message: enterToGetSuggestions(missing)!, results: [] };
  }
  const scored: { c: LikeItemCandidateInput; cmp: LikeItemComparison; beyond: number }[] = [];
  for (const c of dedupe(candidates)) {
    const cmp = compareLikeItem(entered, c.specs, tolerances);
    if (!cmp.matched.some((m) => m.attribute === 'resin')) continue;
    if (cmp.differed.some((d) => d.attribute === 'neckFinish')) continue;
    const beyond = cmp.matched.length - 1;
    if (beyond < 1 || cmp.differed.length > beyond) continue;
    scored.push({ c, cmp, beyond });
  }
  scored.sort(
    (a, b) =>
      b.beyond - a.beyond ||
      a.cmp.differed.length - b.cmp.differed.length ||
      b.cmp.closeness - a.cmp.closeness ||
      (b.c.newest ?? '').localeCompare(a.c.newest ?? '') ||
      a.c.key.localeCompare(b.c.key),
  );
  return {
    status: 'ok',
    results: scored.slice(0, Math.max(0, limit)).map((s) => toResult(s.c, s.cmp)),
  };
}

const ATTRIBUTE_WORDS: Record<LikeItemAttribute, string> = {
  resin: 'resin',
  neckFinish: 'neck',
  capacity: 'capacity',
  heightMm: 'height',
  widthOrDiameterMm: 'width or diameter',
  depthMm: 'depth',
  gramWeightG: 'gram weight',
};

/** An attribute's name in the panel's words. */
export const likeItemAttributeWord = (a: LikeItemAttribute): string => ATTRIBUTE_WORDS[a];

/** "different resin (PET)", "neck 28-400 vs 24-410", "height 150 mm vs 120 mm" (this item first, then what was entered). */
export function describeLikeItemDifference(d: LikeItemAttributeDifference): string {
  if (d.attribute === 'resin') return `different resin (${d.candidate})`;
  return `${ATTRIBUTE_WORDS[d.attribute]} ${d.candidate} vs ${d.entered}`;
}

/** "same resin (HDPE)", "neck 28-400", "height 121 mm". */
export function describeLikeItemMatch(m: LikeItemAttributeValue): string {
  if (m.attribute === 'resin') return `same resin (${m.value})`;
  return `${ATTRIBUTE_WORDS[m.attribute]} ${m.value}`;
}
