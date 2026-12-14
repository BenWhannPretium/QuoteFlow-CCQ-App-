import type {
  LikeItemCandidate,
  LikeItemSearchQuery,
  LikeItemSearchResponse,
  LikeItemSources,
  LikeItemSuggestionsQuery,
  LikeItemSuggestionsResponse,
  LikeItemEngUseBody,
  LikeItemTargetField,
  LikeItemUseBody,
  LikeItemUseResponse,
} from '@ccq/contracts';
import type { Tx } from '@ccq/db';
import {
  countPricingHistory,
  getQuoteDraft,
  getQuoteSummaryByNumber,
  getSetting,
  listPricingHistoryForResin,
  listValueList,
  loadQuoteState,
  searchPricingHistoryItems,
  type PricingHistoryItemRow,
} from '@ccq/db/repos';
import {
  LIKE_ITEM_FINDER_ENABLED_SETTING,
  LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING,
  LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING,
  LIKE_ITEM_TOLERANCES_SETTING,
  can,
  describeLikeItemDifference,
  describeLikeItemMatch,
  enterToGetSuggestions,
  historyHasSizes,
  likeItemSearchTerms,
  missingMustHaves,
  neckFinishOf,
  parseCapacityMl,
  parseLikeItemPricingHistoryKeys,
  parseLikeItemSwitch,
  parseLikeItemTolerances,
  rankLikeItemSearch,
  suggestLikeItems,
  type Actor,
  type LikeItemCandidateInput,
  type LikeItemPricingHistoryKeys,
  type LikeItemResult,
  type LikeItemSpecs,
  type LikeItemTolerances,
} from '@ccq/domain';
import type { SalesforceReader, SearchProductsParams, SfProduct } from '@ccq/integrations';

import { ServiceProblem } from './problem';
import { recordAudit, type AuditMeta } from '../plugins/audit';

/**
 * FB-60 (N1210-23, also N1209-11 and N1209-01 to -04; Ben's brief 2026-12-14): the like-item finder.
 *
 * - `search`: the KAM's typed text against item number, description and, once `like_item_pricing_history_keys`
 *   maps them, the mold-number columns (pricing history, `ILIKE`, one row per item) and,
 *   while `like_item_salesforce_search_enabled` is on, item number, name and mold number (Salesforce
 *   products through the reader). Ranked in code; differences from what was entered are labelled, never
 *   excluded.
 * - `suggestions`: from what was entered (the resin must match, the neck when known, sizes within
 *   `like_item_tolerances`); nothing until the must-haves are entered.
 * - `useOnDraft` / `useOnQuote`: audit that a suggestion was used, with its source, under the grant of the
 *   save each goes with (`quote.create` on the KAM's own draft; `engReview.edit` on the quote). The field
 *   itself is saved by the normal intake draft or Engineering save.
 *
 * A history row gives item number, description, plant and request number only: never its customer or a
 * figure (they are not even selected). With `like_item_finder_enabled` off every route answers 409 and the
 * screens show nothing. Nothing here writes to Salesforce, and the live reader's product search is not
 * written ("not enabled"), so nothing queries the real org. Logs carry counts only.
 */

export type LikeItemWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

type Log = { warn(obj: Record<string, unknown>, msg: string): void };

/**
 * How many items (one row each: the SQL keeps the newest row per item and ranks the search) a read may
 * return before the code ranks them. The panel shows at most ten. Suggestions are compared on sizes held
 * in free export columns, which SQL cannot compare, so their read is larger.
 */
export const HISTORY_SEARCH_READ = 200;
export const HISTORY_SUGGEST_READ = 2000;
export const SALESFORCE_READ = 100;
/** The longest text "Use this item" copies when a row has no item number (the like-item field's limit). */
const USE_VALUE_MAX = 60;

/** Every export column the setting maps (the only part of `fields` a read returns). */
const mappedKeys = (keys: LikeItemPricingHistoryKeys): string[] => [
  ...new Set(Object.values(keys).flat()),
];

interface FinderConfig {
  salesforce: boolean;
  tolerances: LikeItemTolerances;
  historyKeys: LikeItemPricingHistoryKeys;
}

const MEASURE = /^\s*(\d+(?:\.\d+)?)\s*(?:mm|g)?\s*$/i;

/** A size from an export cell: a number, or a number with "mm" / "g". Anything else is unknown. */
function measureOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const m = MEASURE.exec(value);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The first non-empty export cell among the named columns, as text. */
function cell(fields: unknown, keys: readonly string[]): string | null {
  if (!fields || typeof fields !== 'object') return null;
  const row = fields as Record<string, unknown>;
  for (const k of keys) {
    const v = row[k];
    if (v === null || v === undefined) continue;
    const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
    if (s) return s;
  }
  return null;
}

function historyCandidate(
  row: PricingHistoryItemRow,
  keys: LikeItemPricingHistoryKeys,
): LikeItemCandidateInput {
  const capacityText = cell(row.fields, keys.capacity);
  const itemKey = row.itemNumber?.trim().toUpperCase();
  const descKey = row.productDescription?.trim().toUpperCase();
  return {
    key: itemKey ? `ph:i:${itemKey}` : descKey ? `ph:d:${descKey}` : `ph:${row.id}`,
    source: 'pricing_history',
    itemNumber: row.itemNumber?.trim() || null,
    description: row.productDescription?.trim() || null,
    moldNumber: cell(row.fields, keys.moldNumber),
    plant: row.plantName?.trim() || row.plantCode?.trim() || null,
    requestNumber: row.requestNumber,
    newest: row.submittedOn,
    specs: {
      resin: row.resin,
      neckFinish: cell(row.fields, keys.neckFinish),
      capacityMl: parseCapacityMl(capacityText),
      capacityText,
      heightMm: measureOf(cell(row.fields, keys.heightMm)),
      widthOrDiameterMm: measureOf(cell(row.fields, keys.widthOrDiameterMm)),
      depthMm: measureOf(cell(row.fields, keys.depthMm)),
      gramWeightG: measureOf(cell(row.fields, keys.gramWeightG)),
    },
  };
}

const salesforceCandidate = (p: SfProduct): LikeItemCandidateInput => ({
  key: `sf:${p.itemNumber.trim().toUpperCase()}`,
  source: 'salesforce',
  itemNumber: p.itemNumber,
  description: p.name,
  moldNumber: p.moldNumber,
  plant: p.plant,
  requestNumber: null,
  newest: null,
  specs: {
    resin: p.resin,
    neckFinish: p.neckFinish,
    capacityMl: parseCapacityMl(p.capacity),
    capacityText: p.capacity,
    heightMm: p.heightMm,
    widthOrDiameterMm: p.widthMm ?? p.diameterMm,
    depthMm: p.depthMm,
    gramWeightG: p.netWeightG,
  },
});

/** The response row: the item, what matched and what differed, in words. No customer, price or score. */
export function toLikeItemCandidate(r: LikeItemResult): LikeItemCandidate {
  const description = r.description ?? null;
  return {
    source: r.source,
    itemNumber: r.itemNumber,
    description,
    moldNumber: r.moldNumber ?? null,
    plant: r.plant ?? null,
    requestNumber: r.requestNumber ?? null,
    useValue: r.itemNumber ?? (description ?? '').slice(0, USE_VALUE_MAX),
    matched: r.comparison.matched.map((m) => ({ ...m, text: describeLikeItemMatch(m) })),
    differed: r.comparison.differed.map((d) => ({ ...d, text: describeLikeItemDifference(d) })),
    unknown: r.comparison.unknown,
  };
}

export class LikeItemService {
  private readonly now: () => Date;

  constructor(
    private readonly opts: {
      salesforce: SalesforceReader;
      log: Log;
      now?: (() => Date) | undefined;
    },
  ) {
    this.now = opts.now ?? (() => new Date());
  }

  /** The settings, or 409 when the finder is off (so with it off nothing new is reachable). */
  private async config(tx: Tx): Promise<FinderConfig> {
    const [enabled, salesforce, tolerances, keys] = await Promise.all([
      getSetting(tx, LIKE_ITEM_FINDER_ENABLED_SETTING),
      getSetting(tx, LIKE_ITEM_SALESFORCE_SEARCH_ENABLED_SETTING),
      getSetting(tx, LIKE_ITEM_TOLERANCES_SETTING),
      getSetting(tx, LIKE_ITEM_PRICING_HISTORY_KEYS_SETTING),
    ]);
    if (!parseLikeItemSwitch(enabled)) {
      throw new ServiceProblem(409, 'like_item_finder_off', 'The like-item finder is switched off');
    }
    return {
      salesforce: parseLikeItemSwitch(salesforce),
      tolerances: parseLikeItemTolerances(tolerances),
      historyKeys: parseLikeItemPricingHistoryKeys(keys),
    };
  }

  /**
   * What was entered, as the matching reads it. A blend or an "Other" resin (value-list meta) is not one
   * resin, so it is treated as not entered; a custom neck is unknown.
   */
  private async entered(tx: Tx, q: LikeItemSuggestionsQuery): Promise<LikeItemSpecs> {
    let resin = q.resin?.trim() || null;
    if (resin) {
      const entry = (await listValueList(tx, 'resin', { activeOnly: false })).find(
        (e) => e.code === resin,
      );
      const meta = (entry?.meta ?? {}) as { blend?: unknown; freeText?: unknown };
      if (meta.blend === true || meta.freeText === true) resin = null;
    }
    return {
      resin,
      neckFinish: neckFinishOf(q.neckDiameter, q.neckFinishType),
      capacityMl: parseCapacityMl(q.containerSize),
      capacityText: q.containerSize?.trim() || null,
      heightMm: q.heightMm ?? null,
      widthOrDiameterMm: q.widthOrDiameterMm ?? null,
      depthMm: q.depthMm ?? null,
      gramWeightG: q.gramWeightG ?? null,
    };
  }

  private async sources(tx: Tx, cfg: FinderConfig): Promise<LikeItemSources> {
    const counts = await countPricingHistory(tx);
    return {
      historyImported: counts.erf + counts.bpr + counts.spr > 0,
      historyHasSizes: historyHasSizes(cfg.historyKeys),
      salesforceEnabled: cfg.salesforce,
    };
  }

  /** Salesforce products, only while the switch is on. A failure (or the live "not enabled") reads as none. */
  private async products(cfg: FinderConfig, params: SearchProductsParams): Promise<SfProduct[]> {
    if (!cfg.salesforce) return [];
    try {
      return await this.opts.salesforce.searchProducts(params);
    } catch (err) {
      this.opts.log.warn(
        { code: (err as { code?: unknown }).code ?? (err as Error).name },
        'like-item product search unavailable',
      );
      return [];
    }
  }

  /** GET /like-item/search */
  async search(
    withTx: LikeItemWithTx,
    _actor: Actor,
    q: LikeItemSearchQuery,
  ): Promise<LikeItemSearchResponse> {
    return withTx(async (tx) => {
      const cfg = await this.config(tx);
      const terms = likeItemSearchTerms(q.q);
      const [entered, sources, history, products] = await Promise.all([
        this.entered(tx, q),
        this.sources(tx, cfg),
        searchPricingHistoryItems(tx, {
          terms,
          whole: q.q,
          limit: HISTORY_SEARCH_READ,
          moldKeys: cfg.historyKeys.moldNumber,
          fieldKeys: mappedKeys(cfg.historyKeys),
        }),
        this.products(cfg, { q: q.q, limit: SALESFORCE_READ }),
      ]);
      const candidates = [
        ...history.map((r) => historyCandidate(r, cfg.historyKeys)),
        ...products.map(salesforceCandidate),
      ];
      const ranked = rankLikeItemSearch(q.q, entered, candidates, cfg.tolerances, q.limit);
      return { sources, results: ranked.map(toLikeItemCandidate) };
    });
  }

  /** GET /like-item/suggestions */
  async suggestions(
    withTx: LikeItemWithTx,
    _actor: Actor,
    q: LikeItemSuggestionsQuery,
  ): Promise<LikeItemSuggestionsResponse> {
    return withTx(async (tx) => {
      const cfg = await this.config(tx);
      const [entered, sources] = await Promise.all([this.entered(tx, q), this.sources(tx, cfg)]);
      const missing = missingMustHaves(entered);
      if (missing.length > 0) {
        return {
          sources,
          status: 'needs',
          message: enterToGetSuggestions(missing),
          missing,
          results: [],
        };
      }
      const resin = entered.resin!;
      const [history, products] = await Promise.all([
        // History rows can only qualify when export columns are named for their sizes.
        sources.historyHasSizes
          ? listPricingHistoryForResin(tx, {
              resin,
              limit: HISTORY_SUGGEST_READ,
              fieldKeys: mappedKeys(cfg.historyKeys),
            })
          : Promise.resolve([] as PricingHistoryItemRow[]),
        // No resin or neck pre-filter: `suggestLikeItems` applies those rules itself (a product with no neck
        // recorded may still be suggested; a resin is matched as a word, not by equality).
        this.products(cfg, { limit: SALESFORCE_READ }),
      ]);
      const result = suggestLikeItems(
        entered,
        [
          ...history.map((r) => historyCandidate(r, cfg.historyKeys)),
          ...products.map(salesforceCandidate),
        ],
        cfg.tolerances,
        q.limit,
      );
      return {
        sources,
        status: 'ok',
        message: null,
        missing: [],
        results: result.results.map(toLikeItemCandidate),
      };
    });
  }

  /**
   * "Use this item": one audit row saying a suggestion was copied, where, what and from which source. Each
   * target has its own route with the grant of the save it goes with, so a role that only reads writes no
   * row. The field itself is saved by the normal intake draft or Engineering save.
   */
  private async recordUse(
    tx: Tx,
    actor: Actor,
    meta: AuditMeta,
    target: { entity: 'quote_draft' | 'quote'; entityId: string; quoteId: string | null },
    field: LikeItemTargetField,
    body: LikeItemEngUseBody,
  ): Promise<LikeItemUseResponse> {
    await recordAudit(tx, actor, meta, {
      action: 'update',
      entity: target.entity,
      entityId: target.entityId,
      quoteId: target.quoteId,
      after: {
        likeItemSuggestionUsed: {
          field,
          itemId: body.itemId ?? null,
          value: body.value,
          source: body.source,
          section: body.section,
        },
      },
      changeReason: `Used a like-item suggestion (${body.source === 'salesforce' ? 'Salesforce products' : 'pricing history'}, ${body.section === 'search' ? 'search' : 'suggested from what was entered'})`,
      at: this.now(),
    });
    return { recorded: true };
  }

  /**
   * POST /like-item/use (route gate `quote.create`): the intake item's like item, on the caller's own draft
   * (404 for anyone else's).
   */
  async useOnDraft(
    withTx: LikeItemWithTx,
    actor: Actor,
    meta: AuditMeta,
    body: LikeItemUseBody,
  ): Promise<LikeItemUseResponse> {
    return withTx(async (tx) => {
      await this.config(tx);
      const draft = await getQuoteDraft(tx, body.draftId);
      if (!draft || draft.ownerUserId !== actor.userId) {
        throw new ServiceProblem(404, 'not-found', 'No such draft');
      }
      return this.recordUse(
        tx,
        actor,
        meta,
        { entity: 'quote_draft', entityId: draft.id, quoteId: null },
        'like_item_ref',
        body,
      );
    });
  }

  /**
   * POST /quotes/:quoteNumber/eng-review/like-item-use (route gate `engReview.edit`): Engineering's
   * like-item note. A quote the caller cannot read is 404; `engReview.edit` on this quote (the EngLead, or
   * the Engineer assigned to it), the grant the Engineering save checks, else 403.
   */
  async useOnQuote(
    withTx: LikeItemWithTx,
    actor: Actor,
    meta: AuditMeta,
    quoteNumber: string,
    body: LikeItemEngUseBody,
  ): Promise<LikeItemUseResponse> {
    return withTx(async (tx) => {
      await this.config(tx);
      const row = await getQuoteSummaryByNumber(tx, quoteNumber);
      const state = row ? await loadQuoteState(tx, row.quote.id) : undefined;
      if (!row || !state || !can(actor, 'quote.read', state)) {
        throw new ServiceProblem(404, 'not-found', `No quote ${quoteNumber}`);
      }
      if (!can(actor, 'engReview.edit', state)) {
        throw new ServiceProblem(
          403,
          'forbidden',
          'Only the EngLead or the assigned engineer can edit this review',
        );
      }
      return this.recordUse(
        tx,
        actor,
        meta,
        { entity: 'quote', entityId: row.quote.id, quoteId: row.quote.id },
        'eng_like_item_note',
        body,
      );
    });
  }
}
