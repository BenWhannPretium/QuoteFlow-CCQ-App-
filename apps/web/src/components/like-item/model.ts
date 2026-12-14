/**
 * FB-60 (N1210-23): the like-item finder's pure helpers (the switch, and the query from what was entered).
 */

/** The intake item's fields the finder reads (the same names at intake and on a quote's item). */
export interface LikeItemFinderSpecs {
  resin?: string | null | undefined;
  neckDiameter?: string | null | undefined;
  neckFinishType?: string | null | undefined;
  containerSize?: string | null | undefined;
  heightMm?: number | null | undefined;
  widthOrDiameterMm?: number | null | undefined;
  depthMm?: number | null | undefined;
  gramWeightG?: number | null | undefined;
}

/** `like_item_finder_enabled`: on only when the setting is exactly true (a missing setting is off). */
export const likeItemFinderEnabled = (settings: Record<string, unknown> | undefined): boolean =>
  settings?.like_item_finder_enabled === true;

const KEYS = [
  'resin',
  'neckDiameter',
  'neckFinishType',
  'containerSize',
  'heightMm',
  'widthOrDiameterMm',
  'depthMm',
  'gramWeightG',
] as const satisfies readonly (keyof LikeItemFinderSpecs)[];

/** The query parameters: only the fields with a value (a blank or a non-positive size is left out). */
export function likeItemSpecsQuery(specs: LikeItemFinderSpecs): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const k of KEYS) {
    const v = specs[k];
    if (typeof v === 'number') {
      if (Number.isFinite(v) && v > 0) out[k] = v;
    } else if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}
