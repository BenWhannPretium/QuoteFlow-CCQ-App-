import { createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';

import type {
  ChooseCostingColumnBody,
  CostingColumnsView,
  ModelSummaryBulkReadAgainResponse,
  ModelSummaryFieldView,
  ModelSummaryListResponse,
  ModelSummaryReadAgainResponse,
  ModelSummaryView,
  PriceCheckView,
} from '@ccq/contracts';
import type { DbOrTx, Tx } from '@ccq/db';
import {
  getAttachment,
  getQuoteForUpdate,
  getQuoteByNumber,
  getSetting,
  insertCostingChoice,
  insertModelSummary,
  listAttachments,
  listCostingChoices,
  listModelSummaries,
  listOfferLetters,
  listQuoteItems,
  listRefusedReadAgainKeys,
  listReadAgainCandidates,
  listUsersByIds,
  loadQuoteState,
  nextModelSummaryReadNo,
  type ModelSummaryFieldRow,
  type ModelSummaryRow,
} from '@ccq/db/repos';
import {
  MODEL_SUMMARY_KINDS,
  FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING,
  can,
  costingColumnWarning,
  costingVariants,
  parseCostingColumnFirstChoiceAfterG3,
  parseFinalReviewHiddenWarnings,
  parseFinalReviewPriceCheckEnabled,
  planCostingColumnChoice,
  priceBelowFloorMessage,
  priceCheck,
  type PriceCheck,
  type PriceFigure,
  planReadAgain,
  readOnlyAdds,
  resolveCostingColumns,
  type Actor,
  type QuoteState,
  MODEL_SUMMARY_LIMITS_SEED,
  activeMapsSource,
  activeTemplates,
  cellsToKeep,
  extractModelSummary,
  modelSummaryReasonText,
  modelSummaryWarnings,
  parseModelSummaryLimits,
  parseModelSummaryTemplates,
  parseModelSummaryVisible,
  sheetsToRead,
  unavailableSummary,
  type ExtractedField,
  type ModelSummaryExtraction,
  type ModelSummaryKind,
  type ModelSummaryLimits,
  type ModelSummaryReason,
  type ModelSummaryTemplate,
  PRICING_QUEUE_STAGE_KEY,
  sectionLock,
} from '@ccq/domain';
import {
  LocalFileStore,
  readWorkbookCells,
  WorkbookReadError,
  type FileStore,
} from '@ccq/integrations';

import { assertSectionUnlocked, lockConfig } from './locks';
import { ServiceProblem } from './problem';
import { recordAudit, type AuditMeta } from '../plugins/audit';

/**
 * FB-14 (F-031 summary half, D-013): the one-page summary of an uploaded Quoting model.
 *
 * At upload (`AttachmentService.upload`), after the type sniff and size checks, the bytes that stream
 * to the file store are also kept in memory up to `model_summary_limits.maxBytes`; once the file is
 * stored the workbook is read (cached values only, time- and cell-capped) against the active maps in
 * `model_summary_templates`. A failure never blocks the upload: the summary is stored as unavailable,
 * with a reason that names no cell content. The summary of each version is kept with it.
 */

export interface ModelSummarySettings {
  templates: ModelSummaryTemplate[];
  limits: ModelSummaryLimits;
  visible: boolean;
}

/**
 * The admin console validates these settings, so a malformed value only comes from a hand edit: the
 * maps fall back to none (nothing is read, "not configured"), the limits to the seed, and visibility
 * to off (never show figures on a setting nobody can read).
 */
export async function loadModelSummarySettings(db: DbOrTx): Promise<ModelSummarySettings> {
  const [templates, limits, visible] = await Promise.all([
    getSetting(db, 'model_summary_templates'),
    getSetting(db, 'model_summary_limits'),
    getSetting(db, 'model_summary_visible'),
  ]);
  const safe = <T>(fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };
  return {
    templates: safe(() => parseModelSummaryTemplates(templates), []),
    limits: safe(() => parseModelSummaryLimits(limits), { ...MODEL_SUMMARY_LIMITS_SEED }),
    visible: safe(() => parseModelSummaryVisible(visible), false),
  };
}

export const isSummaryKind = (kind: string): kind is ModelSummaryKind =>
  (MODEL_SUMMARY_KINDS as readonly string[]).includes(kind);

/**
 * A pass-through that also keeps the bytes, up to `maxBytes`. Past the cap it keeps nothing more
 * (`overflowed`), so a large upload still streams to the store and only the summary is skipped.
 */
export function collectUpTo(maxBytes: number) {
  const chunks: Buffer[] = [];
  let length = 0;
  let overflowed = false;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, done) {
      if (!overflowed) {
        length += chunk.length;
        if (length > maxBytes) {
          overflowed = true;
          chunks.length = 0;
        } else {
          chunks.push(chunk);
        }
      }
      done(null, chunk);
    },
  });
  return {
    tap,
    result: (): Buffer | null => (overflowed ? null : Buffer.concat(chunks)),
  };
}

export function pipeThrough(stream: Readable, tap: Transform): Readable {
  stream.on('error', (err) => tap.destroy(err));
  return stream.pipe(tap);
}

export interface SummaryRun {
  extraction: ModelSummaryExtraction;
  template: ModelSummaryTemplate | null;
  durationMs: number;
  /** FB-40: the fingerprint of the active maps the read was made with (`model_summary.maps_key`). */
  mapsKey: string | null;
}

/** FB-40: SHA-256 of the active maps for the kind; null when none is active. */
export function mapsKeyFor(
  templates: readonly ModelSummaryTemplate[],
  kind: ModelSummaryKind,
): string | null {
  const source = activeMapsSource(templates, kind);
  return source === null ? null : createHash('sha256').update(source).digest('hex');
}

/**
 * Read the summary of an uploaded model workbook. Never throws: every failure is an unavailable
 * summary with its reason. `bytes` null means the file was over the size cap.
 */
export async function runModelSummary(
  kind: ModelSummaryKind,
  bytes: Buffer | null,
  settings: Pick<ModelSummarySettings, 'templates' | 'limits'>,
  now: () => number = () => Date.now(),
): Promise<SummaryRun> {
  const start = now();
  const done = (extraction: ModelSummaryExtraction): SummaryRun => ({
    extraction,
    template: settings.templates.find((t) => t.templateId === extraction.templateId) ?? null,
    durationMs: Math.max(0, Math.round(now() - start)),
    mapsKey: mapsKeyFor(settings.templates, kind),
  });
  // No active map for the kind: nothing to read (quiet). Checked before touching the bytes.
  if (activeTemplates(settings.templates, kind).length === 0) {
    return done(extractModelSummary(EMPTY, settings.templates, kind));
  }
  if (bytes === null || bytes.length > settings.limits.maxBytes) {
    return done(unavailableSummary('too_large'));
  }
  try {
    const snapshot = await readWorkbookCells(bytes, {
      sheetsToRead: (names) => sheetsToRead(settings.templates, kind, names),
      // FB-40: only the cells the maps name (a row they do not name is never held).
      cellsToKeep: (names) => cellsToKeep(settings.templates, kind, names),
      timeoutMs: settings.limits.timeoutMs,
      maxCells: settings.limits.maxCells,
    });
    return done(extractModelSummary(snapshot, settings.templates, kind));
  } catch (err) {
    if (err instanceof WorkbookReadError) {
      return done(
        unavailableSummary(
          err.code === 'TIMED_OUT'
            ? 'timed_out'
            : err.code === 'TOO_MANY_CELLS'
              ? 'too_large'
              : 'unreadable',
        ),
      );
    }
    return done(unavailableSummary('unreadable'));
  }
}

const EMPTY = { sheetNames: [], definedNames: [], cells: new Map() };

/** The field rows to store for an extraction. */
export function summaryFieldRows(fields: readonly ExtractedField[]) {
  return fields.map((f) => ({
    fieldKey: f.key,
    label: f.label,
    unit: f.unit,
    valueType: f.type,
    sheet: f.sheet,
    cellRef: f.ref,
    definedName: f.definedName,
    state: f.state,
    valueNumber: f.number,
    valueText: f.text,
    valueDate: f.date,
    headline: f.headline,
    proposed: f.proposed,
    itemNo: f.itemNo,
    variantCol: f.variantCol,
    variantLabel: f.variantLabel,
  }));
}

const HIDDEN_TEXT =
  'An Admin has turned off showing figures read from uploaded models. The files and their versions are on the steps above.';

const KIND_ORDER: Record<ModelSummaryKind, number> = {
  cost_model: 0,
  roi_model: 1,
  price_table: 2,
};

export function fieldsOf(rows: readonly ModelSummaryFieldRow[]): ExtractedField[] {
  return rows.map((f) => ({
    key: f.fieldKey,
    label: f.label,
    unit: f.unit as ExtractedField['unit'],
    type: f.valueType as ExtractedField['type'],
    sheet: f.sheet,
    ref: f.cellRef,
    definedName: f.definedName,
    state: f.state as ExtractedField['state'],
    number: f.valueNumber === null ? null : Number(f.valueNumber),
    text: f.valueText,
    date: f.valueDate,
    headline: f.headline,
    proposed: f.proposed,
    itemNo: f.itemNo ?? null,
    variantCol: f.variantCol ?? null,
    variantLabel: f.variantLabel ?? null,
  }));
}

/** FB-40: who is asking, so the view can say what they may do (read again, choose a column). */
export interface ModelSummaryViewer {
  actor: Actor;
  state: QuoteState;
  /** `quote.version`: an offer letter generated for it closes the late window after G3. */
  quoteVersion: number;
}

/**
 * The summaries of the quote's current Quoting models (costing, payback, price table), for the
 * Quoting tab and Final Review. The caller has `quote.read.commercialFields` (the route) and reads the
 * quote (RLS and the service's check). With `model_summary_visible` off, no figure leaves the server.
 * FB-40: with a viewer, each summary says whether they may read it again, and the costing workbook's
 * variant columns come with each item's column.
 */
export async function modelSummariesView(
  db: DbOrTx,
  quoteId: string,
  viewer?: ModelSummaryViewer,
): Promise<ModelSummaryListResponse> {
  const settings = await loadModelSummarySettings(db);
  if (!settings.visible) {
    return {
      visible: false,
      hiddenText: HIDDEN_TEXT,
      summaries: [],
      costingColumns: null,
      priceCheck: null,
    };
  }
  const current = (await listAttachments(db, quoteId))
    .filter(
      (a) => isSummaryKind(a.kind) && a.version !== null && a.supersededAt === null && !a.removedAt,
    )
    .sort(
      (a, b) => KIND_ORDER[a.kind as ModelSummaryKind] - KIND_ORDER[b.kind as ModelSummaryKind],
    );
  if (current.length === 0) {
    return {
      visible: true,
      hiddenText: null,
      summaries: [],
      costingColumns: null,
      priceCheck: null,
    };
  }
  const [summaries, users, refused] = await Promise.all([
    listModelSummaries(
      db,
      current.map((a) => a.id),
    ),
    listUsersByIds(db, [...new Set(current.map((a) => a.uploadedBy))]),
    viewer
      ? listRefusedReadAgainKeys(
          db,
          current.map((a) => a.id),
        )
      : new Map<string, Set<string>>(),
  ]);
  const byAttachment = new Map(summaries.map((s) => [s.attachmentId, s]));
  const names = new Map(users.map((u) => [u.id, u.displayName]));
  const afterG3 = viewer ? viewer.state.stageKey !== PRICING_QUEUE_STAGE_KEY : false;
  const views = current.map((a) => {
    const s = byAttachment.get(a.id) ?? null;
    const view = summaryView(a, s, names, settings.templates, afterG3);
    const status = view.status;
    // A complete summary is offered a new read only when the maps have changed since it was read; and
    // not again under maps a read was already refused with (it would change approved figures or the
    // offer letter). The refusal is an audit row, so a viewer sees it when RLS shows them that row (their
    // own refusal, or Leadership and Admin); anyone else who tries is refused again, with the reason.
    const mapsKey = mapsKeyFor(settings.templates, a.kind as ModelSummaryKind);
    const mapsChanged = !!s && s.mapsKey !== mapsKey;
    const canReadAgain =
      !!viewer &&
      (status !== 'complete' || mapsChanged) &&
      !(mapsKey !== null && refused.get(a.id)?.has(mapsKey)) &&
      planReadAgain(viewer.actor, a.kind as ModelSummaryKind, viewer.state, {
        status,
        reason: (s?.reason ?? null) as ModelSummaryReason | null,
        mapsChanged,
      }).ok;
    return { ...view, canReadAgain };
  });
  const costingColumns = viewer
    ? await costingColumnsView(db, quoteId, viewer, current, byAttachment)
    : null;
  // FB-54 Part A: the floor and target check (null while switched off, or with no floor in the workbook).
  // Commercial: only for a viewer who reads the figures (never Finance, FB-42).
  const check =
    viewer && can(viewer.actor, 'quote.read.commercialFields', viewer.state)
      ? await priceCheckFor(db, quoteId, { current, byAttachment })
      : null;
  return {
    visible: true,
    hiddenText: null,
    summaries: views,
    costingColumns,
    priceCheck: check ? priceCheckView(check) : null,
  };
}

// ── FB-54 Part A (N1210-05): Pricing's floor and target beside the offer letter's price ─────────────────

/** `final_review_price_check_enabled`; a hand-edited, malformed value reads as off (nothing changes). */
export async function loadPriceCheckEnabled(db: DbOrTx): Promise<boolean> {
  try {
    return parseFinalReviewPriceCheckEnabled(
      await getSetting(db, FINAL_REVIEW_PRICE_CHECK_ENABLED_SETTING),
    );
  } catch {
    return false;
  }
}

/**
 * Whether `final_review_hidden_warnings` (FB-41) hides `PRICE_BELOW_FLOOR`: then the block shows the
 * figures without the warning, as Final Review shows no hidden warning. Malformed hides nothing (FB-41).
 */
async function priceBelowFloorHidden(db: DbOrTx): Promise<boolean> {
  try {
    return parseFinalReviewHiddenWarnings(
      await getSetting(db, 'final_review_hidden_warnings'),
    ).includes('PRICE_BELOW_FLOOR');
  } catch {
    return false;
  }
}

type AttachmentRow = Awaited<ReturnType<typeof listAttachments>>[number];

export interface PriceCheckFacts {
  check: PriceCheck;
  cost: AttachmentRow;
  items: { itemNo: number; label: string | null }[];
  fields: ExtractedField[];
  /** `final_review_hidden_warnings` names `PRICE_BELOW_FLOOR`: the view carries no warning text. */
  warningHidden: boolean;
}

/**
 * FB-54 Part A: the price check for the quote's current costing workbook, or null (switched off, no costing
 * workbook or summary, or no floor read). Every figure is the workbook's: the floor and target through the
 * costing map, the offer price exactly as the letter would print it. The caller decides who may see it
 * (it is commercial: never Finance).
 */
export async function priceCheckFor(
  db: DbOrTx,
  quoteId: string,
  preloaded?: { current: AttachmentRow[]; byAttachment: Map<string, SummaryWithFields> },
): Promise<PriceCheckFacts | null> {
  if (!(await loadPriceCheckEnabled(db))) return null;
  const current =
    preloaded?.current ??
    (await listAttachments(db, quoteId)).filter(
      (a) => a.version !== null && a.supersededAt === null && !a.removedAt,
    );
  const cost = current.find((a) => a.kind === 'cost_model');
  if (!cost) return null;
  const summary =
    preloaded?.byAttachment.get(cost.id) ?? (await listModelSummaries(db, [cost.id]))[0] ?? null;
  if (!summary) return null;
  const fields = fieldsOf(summary.fields);
  const [items, choices, warningHidden] = await Promise.all([
    listQuoteItems(db, quoteId),
    listCostingChoices(db, quoteId),
    priceBelowFloorHidden(db),
  ]);
  // A quote from before FB-19 has no item rows: it is one item (Item 1), as for the offer letter.
  const itemList = items.length
    ? items.map((i) => ({ itemNo: i.itemNo, label: i.label ?? null }))
    : [{ itemNo: 1, label: null }];
  const itemNoById = new Map(items.map((i) => [i.id, i.itemNo]));
  const check = priceCheck({
    enabled: true,
    items: itemList,
    fields,
    choices: choices.flatMap((c) => {
      const itemNo = itemNoById.get(c.quoteItemId);
      return itemNo === undefined ? [] : [{ itemNo, col: c.variantCol }];
    }),
  });
  return check ? { check, cost, items: itemList, fields, warningHidden } : null;
}

const figureView = (f: PriceFigure) => ({
  state: f.state,
  per1000: f.state === 'ok' ? f.per1000 : null,
  why: f.state === 'invalid' ? f.why : null,
});

export function priceCheckView(facts: PriceCheckFacts): PriceCheckView {
  const { check, cost, items, fields, warningHidden } = facts;
  return {
    attachmentId: cost.id,
    version: cost.version ?? 1,
    fileName: cost.fileName,
    uploadedAt: cost.createdAt.toISOString(),
    items: check.items.map((i) => ({
      itemNo: i.itemNo,
      label: items.find((x) => x.itemNo === i.itemNo)?.label ?? null,
      col: i.col,
      colLabel: i.col ? (fields.find((f) => f.variantCol === i.col)?.variantLabel ?? i.col) : null,
      columnMissing: i.columnMissing,
      floorPrice: figureView(i.floor),
      recommendedTargetPrice: figureView(i.target),
      offerPricePer1000: i.offerPricePer1000,
      belowFloor: i.belowFloor,
    })),
    // FB-41: a hidden PRICE_BELOW_FLOOR shows no warning text (the figures and per-item marks still show).
    warning: warningHidden ? null : priceBelowFloorMessage(check.belowFloorItemNos, items.length),
  };
}

/** FB-54: the input `reviewWarnings` takes for `PRICE_BELOW_FLOOR` (undefined while off: no warning). */
export async function priceBelowFloorInput(
  db: DbOrTx,
  quoteId: string,
): Promise<{ itemNos: number[]; itemCount: number } | undefined> {
  const facts = await priceCheckFor(db, quoteId);
  return facts
    ? { itemNos: facts.check.belowFloorItemNos, itemCount: facts.items.length }
    : undefined;
}

type SummaryWithFields = ModelSummaryRow & { fields: ModelSummaryFieldRow[] };

/**
 * FB-40: the facts a costing-column choice needs: the current costing workbook's variant columns, the
 * quote's items, the newest choice of each and the column each item resolves to. Null when the current
 * costing workbook's summary reads no variant columns.
 */
export async function costingContext(
  db: DbOrTx,
  quoteId: string,
  quoteVersion: number,
  preloaded?: {
    current: { id: string; kind: string; version: number | null }[];
    byAttachment: Map<string, SummaryWithFields>;
  },
) {
  const current =
    preloaded?.current ??
    (await listAttachments(db, quoteId)).filter(
      (a) => a.version !== null && a.supersededAt === null && !a.removedAt,
    );
  const cost = current.find((a) => a.kind === 'cost_model');
  if (!cost) return null;
  const summary =
    preloaded?.byAttachment.get(cost.id) ?? (await listModelSummaries(db, [cost.id]))[0] ?? null;
  if (!summary) return null;
  const fields = fieldsOf(summary.fields);
  const variants = costingVariants(fields);
  if (variants.length === 0) return null;
  const [items, choices, letters, setting] = await Promise.all([
    listQuoteItems(db, quoteId),
    listCostingChoices(db, quoteId),
    listOfferLetters(db, quoteId),
    getSetting(db, 'costing_column_first_choice_after_g3'),
  ]);
  // A quote from before FB-19 has no item rows: it is one item (Item 1), which cannot be chosen for.
  const itemList = items.length
    ? items.map((i) => ({ id: i.id, itemNo: i.itemNo, label: i.label ?? null }))
    : [{ id: null, itemNo: 1, label: null }];
  const itemNoById = new Map(items.map((i) => [i.id, i.itemNo]));
  const columns = resolveCostingColumns(
    itemList,
    variants,
    choices.flatMap((c) => {
      const itemNo = itemNoById.get(c.quoteItemId);
      return itemNo === undefined ? [] : [{ itemNo, col: c.variantCol }];
    }),
  )!;
  let firstChoiceAfterG3: boolean;
  try {
    firstChoiceAfterG3 = parseCostingColumnFirstChoiceAfterG3(setting);
  } catch {
    // A hand-edited, malformed value: the safer reading (no choice after G3).
    firstChoiceAfterG3 = false;
  }
  return {
    attachmentId: cost.id,
    version: cost.version ?? 1,
    fields,
    variants,
    items: itemList,
    choices,
    columns,
    firstChoiceAfterG3,
    offerLetterGenerated: letters.some((l) => l.quoteVersion === quoteVersion),
  };
}

async function costingColumnsView(
  db: DbOrTx,
  quoteId: string,
  viewer: ModelSummaryViewer,
  current: { id: string; kind: string; version: number | null }[],
  byAttachment: Map<string, SummaryWithFields>,
): Promise<CostingColumnsView | null> {
  const ctx = await costingContext(db, quoteId, viewer.quoteVersion, { current, byAttachment });
  if (!ctx) return null;
  const users = new Map(
    (await listUsersByIds(db, [...new Set(ctx.choices.map((c) => c.chosenBy))])).map((u) => [
      u.id,
      u.displayName,
    ]),
  );
  const choiceByItem = new Map(ctx.choices.map((c) => [c.quoteItemId, c]));
  const fieldView = (f: ExtractedField): ModelSummaryFieldView => toFieldView(f);
  return {
    attachmentId: ctx.attachmentId,
    version: ctx.version,
    variants: ctx.variants.map((v) => ({
      col: v.col,
      label: v.label,
      // Piece price first, then the map's order.
      fields: ctx.fields
        .filter((f) => f.variantCol === v.col)
        .sort(
          (a, b) => Number(b.key === 'offer_piece_price') - Number(a.key === 'offer_piece_price'),
        )
        .map(fieldView),
    })),
    items: ctx.items.map((item) => {
      const column = ctx.columns.find((c) => c.itemNo === item.itemNo)!;
      const choice = item.id ? (choiceByItem.get(item.id) ?? null) : null;
      const chosen = column.status === 'chosen' ? choice : null;
      let canChoose = false;
      let cannotChooseReason: string | null = null;
      if (item.id && ctx.variants.length > 1) {
        const plan = planCostingColumnChoice(viewer.actor, viewer.state, {
          firstChoiceAfterG3: ctx.firstChoiceAfterG3,
          itemHasColumn: column.status !== 'missing',
          offerLetterGenerated: ctx.offerLetterGenerated,
        });
        canChoose = plan.ok;
        // The reason is shown to whoever could choose in Quoting (Pricing, the lead, Admin).
        if (!plan.ok && plan.error.code !== 'NOT_PERMITTED')
          cannotChooseReason = plan.error.message;
      }
      return {
        itemId: item.id,
        itemNo: item.itemNo,
        label: item.label,
        col: column.col,
        status: column.status,
        staleCol: column.staleCol,
        chosenByName: chosen ? (users.get(chosen.chosenBy) ?? null) : null,
        chosenAt: chosen ? chosen.chosenAt.toISOString() : null,
        afterG3: chosen ? chosen.afterG3 : false,
        canChoose,
        cannotChooseReason,
      };
    }),
    warning: costingColumnWarning(ctx.columns, ctx.items.length),
  };
}

function toFieldView(f: ExtractedField): ModelSummaryFieldView {
  return {
    key: f.key,
    label: f.label,
    unit: f.unit,
    type: f.type,
    sheet: f.sheet,
    ref: f.ref,
    definedName: f.definedName,
    state: f.state,
    number: f.number,
    text: f.text,
    date: f.date ? f.date.toISOString().slice(0, 10) : null,
    headline: f.headline,
    proposed: f.proposed,
    itemNo: f.itemNo,
    variantCol: f.variantCol,
    variantLabel: f.variantLabel,
  };
}

/** FB-40 (N1204-02): after Pricing approval a new upload needs a send-back; the words say so. */
const AFTER_G3_UPLOAD =
  'To change the costing after Pricing approval, the quote must be sent back to Quoting.';

function summaryView(
  a: {
    id: string;
    kind: string;
    version: number | null;
    fileName: string;
    uploadedBy: string;
    createdAt: Date;
  },
  s: SummaryWithFields | null,
  names: Map<string, string>,
  templates: readonly ModelSummaryTemplate[],
  afterG3 = false,
): Omit<ModelSummaryView, 'canReadAgain'> {
  const base = {
    attachmentId: a.id,
    kind: a.kind as ModelSummaryKind,
    version: a.version ?? 1,
    fileName: a.fileName,
    uploadedByName: names.get(a.uploadedBy) ?? null,
    uploadedAt: a.createdAt.toISOString(),
  };
  if (!s) {
    return {
      ...base,
      status: 'none',
      reason: null,
      reasonText:
        'No summary was read for this version (it was uploaded before QuoteFlow read summaries). Read the workbook again to see one.',
      templateId: null,
      templateLabel: null,
      mapProvisional: null,
      extractedAt: null,
      readNo: null,
      fields: [],
      warnings: [],
    };
  }
  const template = templates.find((t) => t.templateId === s.templateId) ?? null;
  // FB-40: the variant columns are shown in their own table (and drive the per-item column).
  const fields = fieldsOf(s.fields);
  const status = s.status as ModelSummaryView['status'];
  const reasonText = modelSummaryReasonText(
    s.status as Exclude<ModelSummaryView['status'], 'none'>,
    s.reason as Parameters<typeof modelSummaryReasonText>[1],
  );
  return {
    ...base,
    status,
    reason: s.reason,
    reasonText:
      reasonText && afterG3 && /upload/i.test(reasonText)
        ? `${reasonText} ${AFTER_G3_UPLOAD}`
        : reasonText,
    templateId: s.templateId,
    templateLabel: template?.label ?? null,
    mapProvisional: s.mapProvisional,
    extractedAt: s.extractedAt.toISOString(),
    readNo: s.readNo,
    fields: fields.filter((f) => !f.variantCol).map(toFieldView),
    warnings: modelSummaryWarnings(s.kind, fields, template).map((w) =>
      afterG3 && /upload it again/i.test(w.message)
        ? { ...w, message: `${w.message} ${AFTER_G3_UPLOAD}` }
        : w,
    ),
  };
}

// ── FB-40 (N1204-01): read the workbook again, and each item's costing column ────────────────────────

/** The audit event of a refused "Read the workbook again" (`listRefusedReadAgainKeys` reads it back). */
export const READ_AGAIN_REFUSED_EVENT = 'model_summary.read_again_refused';

/** The Admin's bulk read takes at most this many versions a call (the rest wait for another call). */
export const BULK_READ_AGAIN_CAP = 50;

export type ModelSummaryWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export interface ModelSummaryServiceOptions {
  store: FileStore;
  now?: () => Date;
  /** Fetches a store's pre-authorized download link (tests replace it). */
  fetchImpl?: typeof fetch;
  /** The bulk read's cap (tests lower it); `BULK_READ_AGAIN_CAP` otherwise. */
  bulkCap?: number;
  /**
   * Whether a new read of the quote's costing workbook leaves its offer letter as approved (the offer
   * letter service's `costingReadKeepsOfferLetter`, injected: that service imports this one). Asked of an
   * `addsOnly` read only; without it, such a read is refused.
   */
  keepsOfferLetter?: (
    tx: Tx,
    actor: Actor,
    quoteNumber: string,
    read: {
      attachmentId: string;
      status: ModelSummaryExtraction['status'];
      reason: ModelSummaryExtraction['reason'];
      fields: ModelSummaryExtraction['fields'];
    },
  ) => Promise<boolean>;
}

interface StoredVersion {
  id: string;
  quoteId: string | null;
  kind: string;
  version: number | null;
  size: number;
  storage: string | null;
  storageItemId: string | null;
  fileName: string;
  mime: string;
  supersededAt: Date | null;
  removedAt: Date | null;
}

const isCurrent = (a: StoredVersion) =>
  a.version !== null && a.supersededAt === null && a.removedAt === null;

const notFound = (message: string) => new ServiceProblem(404, 'not_found', message);

type PreviousRead = { status: string; reason: string | null; readNo: number | null };

/**
 * "Read the workbook again" (one version, from the Quoting card), the Admin's bulk read of every version
 * the map could not read, and each quote item's costing column. A read inserts a new summary (the next
 * `read_no`); nothing is updated or deleted, so every earlier read stays (rule 3 and the write-once
 * summary tables).
 */
export class ModelSummaryService {
  private readonly now: () => Date;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: ModelSummaryServiceOptions) {
    this.now = opts.now ?? (() => new Date());
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async readableQuote(tx: Tx, actor: Actor, quoteNumber: string) {
    const quote = await getQuoteByNumber(tx, quoteNumber);
    const state = quote ? await loadQuoteState(tx, quote.id) : undefined;
    if (!quote || !state || !can(actor, 'quote.read', state)) {
      throw notFound(`No quote ${quoteNumber}`);
    }
    return { quote, state };
  }

  /**
   * The version's bytes, up to `maxBytes` (null past it: the summary is "too large", as at upload). Read
   * outside any transaction. A store failure is a 503: nothing is inserted.
   */
  private async bytesOf(a: StoredVersion, maxBytes: number): Promise<Buffer | null> {
    if (!a.storage || !a.storageItemId) {
      throw new ServiceProblem(404, 'file_unavailable', 'This file has no stored copy');
    }
    if (a.storage !== this.opts.store.kind) {
      throw new ServiceProblem(
        503,
        'storage_unavailable',
        `This file is stored in ${a.storage}, which this server is not configured for`,
      );
    }
    if (a.size > maxBytes) return null;
    const chunks: Buffer[] = [];
    let length = 0;
    const keep = (chunk: Uint8Array) => {
      length += chunk.length;
      if (length > maxBytes) return false;
      chunks.push(Buffer.from(chunk));
      return true;
    };
    try {
      if (this.opts.store instanceof LocalFileStore) {
        const { stream } = await this.opts.store.openRead(a.storageItemId);
        for await (const chunk of stream as AsyncIterable<Uint8Array>) {
          if (!keep(chunk)) {
            stream.destroy();
            return null;
          }
        }
      } else {
        const link = await this.opts.store.getDownloadUrl(a.storageItemId, {
          fileName: a.fileName,
          mime: a.mime,
        });
        const res = await this.fetchImpl(link.url);
        if (!res.ok || !res.body) throw new Error(`download ${res.status}`);
        // Node's fetch body is async-iterable; leaving the loop early cancels the download.
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          if (!keep(chunk)) return null;
        }
      }
    } catch {
      throw new ServiceProblem(
        503,
        'storage_unavailable',
        'The file store could not be reached. Try again in a few minutes.',
      );
    }
    return Buffer.concat(chunks);
  }

  /** Insert the new read and its audit row (the caller holds the quote's lock). */
  private async insertRead(
    tx: Tx,
    actor: Actor,
    meta: AuditMeta,
    a: StoredVersion & { quoteId: string },
    kind: ModelSummaryKind,
    run: SummaryRun,
    previous: PreviousRead,
    now: Date,
    bulk: boolean,
  ) {
    const readNo = await nextModelSummaryReadNo(tx, a.id);
    const s = run.extraction;
    const summary = await insertModelSummary(
      tx,
      {
        attachmentId: a.id,
        quoteId: a.quoteId,
        kind,
        readNo,
        status: s.status,
        reason: s.reason,
        templateId: s.templateId,
        mapsKey: run.mapsKey,
        mapProvisional: run.template?.provisional ?? null,
        extractedAt: now,
        durationMs: run.durationMs,
        createdBy: actor.userId,
      },
      summaryFieldRows(s.fields),
    );
    await recordAudit(tx, actor, meta, {
      at: now,
      action: 'create',
      entity: 'model_summary',
      entityId: summary.id,
      quoteId: a.quoteId,
      before: { status: previous.status, reason: previous.reason, readNo: previous.readNo },
      after: {
        event: 'model_summary.read_again',
        attachmentId: a.id,
        kind,
        version: a.version,
        readNo,
        templateId: s.templateId,
        status: s.status,
        reason: s.reason,
        fieldCount: s.fields.length,
        ...(bulk ? { bulk: true } : {}),
      },
    });
    return readNo;
  }

  /** The version, checked: on this quote, a summary kind, current; and the caller may read it again. */
  /** Whether the per-file route would let `actor` read this version again now (the bulk read's guard). */
  private mayBulkRead(
    actor: Actor,
    c: { kind: string; status: string; reason: string | null },
    state: QuoteState | undefined,
    cfg: Awaited<ReturnType<typeof lockConfig>>,
  ): boolean {
    if (!state || !isSummaryKind(c.kind)) return false;
    const plan = planReadAgain(actor, c.kind, state, {
      status: c.status as ModelSummaryView['status'],
      reason: c.reason as ModelSummaryReason | null,
    });
    if (!plan.ok) return false;
    return !(
      state.stageKey === PRICING_QUEUE_STAGE_KEY && sectionLock('pricing', cfg, state).locked
    );
  }

  private async authorizeReadAgain(
    tx: Tx,
    actor: Actor,
    quoteNumber: string,
    attachmentId: string,
  ) {
    const { quote, state } = await this.readableQuote(tx, actor, quoteNumber);
    const a = (await getAttachment(tx, attachmentId)) as StoredVersion | null;
    if (!a || a.quoteId !== quote.id || !isSummaryKind(a.kind)) {
      throw notFound('No such Quoting model on this quote');
    }
    if (!isCurrent(a)) {
      throw new ServiceProblem(
        409,
        'not_current',
        'Only the current version of a model is read again',
      );
    }
    const kind = a.kind;
    const [[previous], settings] = await Promise.all([
      listModelSummaries(tx, [a.id]),
      loadModelSummarySettings(tx),
    ]);
    const plan = planReadAgain(actor, kind, state, {
      status: (previous?.status as ModelSummaryView['status'] | undefined) ?? 'none',
      reason: (previous?.reason ?? null) as ModelSummaryReason | null,
      mapsChanged: !!previous && previous.mapsKey !== mapsKeyFor(settings.templates, kind),
    });
    if (!plan.ok) {
      if (plan.error.code === 'NOT_PERMITTED') {
        throw new ServiceProblem(403, 'forbidden', plan.error.message);
      }
      throw new ServiceProblem(409, plan.error.code, plan.error.message);
    }
    // As the upload: in Quoting, a pricing section locked by a decision is not changed.
    if (state.stageKey === PRICING_QUEUE_STAGE_KEY)
      await assertSectionUnlocked(tx, 'pricing', state);
    return {
      quote,
      a: { ...a, quoteId: quote.id },
      kind,
      previous: previous ?? null,
      addsOnly: plan.addsOnly === true,
    };
  }

  /**
   * POST /quotes/:qn/attachments/:id/model-summary/read-again: read the version's own bytes against
   * today's maps and insert the next read. Whoever may upload that kind, or an Admin (`planReadAgain`).
   */
  async readAgain(
    withTx: ModelSummaryWithTx,
    actor: Actor,
    quoteNumber: string,
    attachmentId: string,
    meta: AuditMeta,
  ): Promise<{ quoteId: string; result: ModelSummaryReadAgainResponse }> {
    const { first, settings } = await withTx(async (tx) => ({
      first: await this.authorizeReadAgain(tx, actor, quoteNumber, attachmentId),
      settings: await loadModelSummarySettings(tx),
    }));
    // Outside any transaction: the file store and the read (CPU, capped in time).
    const bytes = activeTemplates(settings.templates, first.kind).length
      ? await this.bytesOf(first.a, settings.limits.maxBytes)
      : null;
    const run = await runModelSummary(first.kind, bytes, settings);
    const now = this.now();
    const done = await withTx(async (tx) => {
      // Checked again under the quote's lock: the quote may have moved on, or a new version arrived.
      await getQuoteForUpdate(tx, first.quote.id);
      const again = await this.authorizeReadAgain(tx, actor, quoteNumber, attachmentId);
      const previous: PreviousRead = {
        status: again.previous?.status ?? 'none',
        reason: again.previous?.reason ?? null,
        readNo: again.previous?.readNo ?? null,
      };
      // Outside Quoting, a workbook the maps did read is read again only to add figures: a read that
      // would drop or change one the approvers saw, or change the offer letter they approved (a Molds
      // figure replacing Engineering's, a cell that now blocks the letter), is refused and nothing is
      // inserted. The refusal is audited, and the button stays hidden until the maps change again.
      if (again.addsOnly) {
        const s = run.extraction;
        const figuresKept = readOnlyAdds(
          (again.previous?.fields ?? []).map((f) => ({
            key: f.fieldKey,
            itemNo: f.itemNo,
            variantCol: f.variantCol,
            state: f.state,
            number: f.valueNumber,
            text: f.valueText,
            unit: f.unit,
            date: f.valueDate,
          })),
          s.fields,
        );
        const letterKept =
          figuresKept &&
          !!this.opts.keepsOfferLetter &&
          (await this.opts.keepsOfferLetter(tx, actor, quoteNumber, {
            attachmentId: again.a.id,
            status: s.status,
            reason: s.reason,
            fields: s.fields,
          }));
        if (!letterKept) {
          await recordAudit(tx, actor, meta, {
            at: now,
            action: 'view',
            entity: 'attachment',
            entityId: again.a.id,
            quoteId: again.a.quoteId,
            after: {
              event: READ_AGAIN_REFUSED_EVENT,
              kind: again.kind,
              version: again.a.version,
              readNo: previous.readNo,
              mapsKey: run.mapsKey,
              why: figuresKept ? 'offer_letter' : 'figures',
            },
          });
          return { refused: figuresKept ? ('offer_letter' as const) : ('figures' as const) };
        }
      }
      const readNo = await this.insertRead(
        tx,
        actor,
        meta,
        again.a,
        again.kind,
        run,
        previous,
        now,
        false,
      );
      const s = run.extraction;
      return {
        quoteId: again.quote.id,
        result: {
          attachmentId: again.a.id,
          readNo,
          previousStatus: previous.status as ModelSummaryView['status'],
          status: s.status,
          reasonText:
            s.status === 'complete' || s.status === 'partial'
              ? null
              : modelSummaryReasonText(s.status, s.reason),
        },
      };
    });
    // Thrown after the transaction, so the refusal's audit row is kept.
    if ('refused' in done) {
      throw new ServiceProblem(
        409,
        'would_change_figures',
        done.refused === 'figures'
          ? 'Reading the workbook again would change figures already approved. To change the costing, send the quote back to Quoting.'
          : 'Reading the workbook again would change the offer letter already approved. To change the costing, send the quote back to Quoting.',
      );
    }
    return done;
  }

  /**
   * POST /admin/model-summaries/read-again (`config.manage`): every current version whose newest summary
   * the map could not read (not_configured, or unavailable / not_recognised), of a kind with an active
   * map, and read with other maps than today's (`maps_key`), oldest first, at most `BULK_READ_AGAIN_CAP` a
   * call. So a call never reads the same version twice under the same maps, and `remaining` reaches 0.
   * Never looser than the per-file route: a closed quote is never a candidate (the query leaves it out),
   * and a version the per-file route would refuse to an Admin (`planReadAgain`: the lead-review lock in
   * Quoting; or the pricing section lock) is neither read nor counted. Each read is its own transaction
   * and audit row, checked again under the quote's lock; one more row records the call and its counts. A
   * version whose file cannot be fetched counts as still not readable.
   */
  async readAgainBulk(
    withTx: ModelSummaryWithTx,
    actor: Actor,
    meta: AuditMeta,
  ): Promise<ModelSummaryBulkReadAgainResponse> {
    if (!can(actor, 'config.manage')) {
      throw new ServiceProblem(403, 'forbidden', 'Only an Admin reads every workbook again');
    }
    const { candidates, settings } = await withTx(async (tx) => {
      const settings = await loadModelSummarySettings(tx);
      // Only kinds with an active map, and only versions read with other maps than today's.
      const maps = MODEL_SUMMARY_KINDS.flatMap((kind) => {
        const mapsKey = mapsKeyFor(settings.templates, kind);
        return mapsKey ? [{ kind, mapsKey }] : [];
      });
      const cfg = await lockConfig(tx);
      const states = new Map<string, QuoteState | undefined>();
      const candidates = [];
      for (const c of await listReadAgainCandidates(tx, maps)) {
        if (!states.has(c.quoteId)) states.set(c.quoteId, await loadQuoteState(tx, c.quoteId));
        if (this.mayBulkRead(actor, c, states.get(c.quoteId), cfg)) candidates.push(c);
      }
      return { settings, candidates };
    });
    const cap = this.opts.bulkCap ?? BULK_READ_AGAIN_CAP;
    const batch = candidates.slice(0, cap);
    let nowReadable = 0;
    let stillNotReadable = 0;
    const read: { attachmentId: string; status: string }[] = [];
    for (const c of batch) {
      if (!isSummaryKind(c.kind)) continue;
      const kind = c.kind;
      const a = await withTx(
        async (tx) => (await getAttachment(tx, c.attachmentId)) as StoredVersion | null,
      );
      if (!a || !a.quoteId || !isCurrent(a)) continue;
      const quoteId = a.quoteId;
      let outcome: string;
      try {
        const bytes = activeTemplates(settings.templates, kind).length
          ? await this.bytesOf(a, settings.limits.maxBytes)
          : null;
        const run = await runModelSummary(kind, bytes, settings);
        const now = this.now();
        outcome = await withTx(async (tx) => {
          await getQuoteForUpdate(tx, quoteId);
          const [latest] = await listModelSummaries(tx, [a.id]);
          // Checked again under the quote's lock: it may have closed or been submitted to the lead.
          const newest = latest ? { status: latest.status, reason: latest.reason } : c;
          const state = await loadQuoteState(tx, quoteId);
          if (!this.mayBulkRead(actor, { ...c, ...newest }, state, await lockConfig(tx))) {
            return 'skipped';
          }
          const previous: PreviousRead = {
            status: latest?.status ?? c.status,
            reason: latest?.reason ?? c.reason,
            readNo: latest?.readNo ?? null,
          };
          await this.insertRead(tx, actor, meta, { ...a, quoteId }, kind, run, previous, now, true);
          return run.extraction.status;
        });
      } catch (err) {
        if (!(err instanceof ServiceProblem)) throw err;
        outcome = 'unfetchable';
      }
      if (outcome === 'skipped') continue;
      read.push({ attachmentId: c.attachmentId, status: outcome });
      if (outcome === 'complete' || outcome === 'partial') nowReadable += 1;
      else stillNotReadable += 1;
    }
    const result: ModelSummaryBulkReadAgainResponse = {
      candidates: candidates.length,
      read: read.length,
      nowReadable,
      stillNotReadable,
      remaining: Math.max(0, candidates.length - batch.length),
      cap,
    };
    await withTx((tx) =>
      recordAudit(tx, actor, meta, {
        at: this.now(),
        action: 'create',
        entity: 'model_summary',
        entityId: null,
        quoteId: null,
        after: { event: 'model_summary.read_again_bulk', ...result, versions: read },
      }),
    );
    return result;
  }

  /**
   * PUT /quotes/:qn/items/:itemId/costing-column: choose (or change) the costing column that prices an
   * item. Insert-only: a new choice is a new row, so the history stays. Returns the refreshed view.
   */
  async chooseColumn(
    withTx: ModelSummaryWithTx,
    actor: Actor,
    quoteNumber: string,
    itemId: string,
    body: ChooseCostingColumnBody,
    meta: AuditMeta,
  ): Promise<{ quoteId: string; view: ModelSummaryListResponse }> {
    const now = this.now();
    return withTx(async (tx) => {
      const found = await this.readableQuote(tx, actor, quoteNumber);
      await getQuoteForUpdate(tx, found.quote.id);
      const { quote, state } = await this.readableQuote(tx, actor, quoteNumber);
      const ctx = await costingContext(tx, quote.id, quote.version);
      if (!ctx) {
        throw new ServiceProblem(
          409,
          'no_costing_columns',
          'The current costing workbook has no costing columns to choose from',
        );
      }
      const item = ctx.items.find((i) => i.id === itemId);
      if (!item) throw notFound('No such item on this quote');
      const column = ctx.columns.find((c) => c.itemNo === item.itemNo) ?? null;
      const plan = planCostingColumnChoice(actor, state, {
        firstChoiceAfterG3: ctx.firstChoiceAfterG3,
        itemHasColumn: column !== null && column.status !== 'missing',
        offerLetterGenerated: ctx.offerLetterGenerated,
      });
      if (!plan.ok) {
        if (plan.error.code === 'NOT_PERMITTED') {
          throw new ServiceProblem(403, 'forbidden', plan.error.message);
        }
        throw new ServiceProblem(409, plan.error.code, plan.error.message);
      }
      if (!plan.afterG3) await assertSectionUnlocked(tx, 'pricing', state);
      if (ctx.attachmentId !== body.attachmentId) {
        throw new ServiceProblem(
          409,
          'stale_costing_version',
          'A newer costing workbook was uploaded. Reload the page and choose again.',
        );
      }
      const variant = ctx.variants.find((v) => v.col === body.variantCol);
      if (!variant) {
        throw new ServiceProblem(
          422,
          'unknown_column',
          `Column ${body.variantCol} is not a costing column in the current workbook`,
        );
      }
      const previous = ctx.choices.find((c) => c.quoteItemId === item.id) ?? null;
      const row = await insertCostingChoice(tx, {
        quoteId: quote.id,
        quoteItemId: item.id!,
        attachmentId: ctx.attachmentId,
        variantCol: body.variantCol,
        chosenBy: actor.userId,
        chosenAt: now,
        afterG3: plan.afterG3,
        createdBy: actor.userId,
      });
      await recordAudit(tx, actor, meta, {
        at: now,
        action: 'create',
        entity: 'quote_item_costing_variant',
        entityId: row.id,
        quoteId: quote.id,
        before: previous
          ? { variantCol: previous.variantCol, attachmentId: previous.attachmentId }
          : null,
        after: {
          event: 'costing_column.chosen',
          itemNo: item.itemNo,
          quoteItemId: item.id,
          attachmentId: ctx.attachmentId,
          variantCol: body.variantCol,
          variantLabel: variant.label,
          previousCol: previous?.variantCol ?? null,
          afterG3: plan.afterG3,
        },
      });
      const view = await modelSummariesView(tx, quote.id, {
        actor,
        state,
        quoteVersion: quote.version,
      });
      return { quoteId: quote.id, view };
    });
  }
}
