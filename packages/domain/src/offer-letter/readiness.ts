import {
  OFFER_MOLD_CHARGE_SOURCE_SEED,
  type OfferLetterTemplate,
  type OfferMoldChargeSource,
  type OfferRowRequired,
  type OfferSpecFact,
  type OfferLetterToken,
} from './config';
import { isPositiveDecimal, toCharge, toPer1000 } from './money';
import { toolingPaymentText, type OfferToolingTerms } from './tooling-terms';
import { CUSTOMER_DECISION_STAGE_KEY } from '../final-review/release';
import {
  OFFER_PRICE_UNITS,
  type OfferFieldKey,
  type OfferPriceUnit,
} from '../model-summary/config';
import {
  costingVariants,
  resolveCostingColumns,
  type CostingChoiceInput,
  type ItemColumn,
} from '../model-summary/costing-columns';
import type {
  ModelSummaryFieldState,
  ModelSummaryReason,
  ModelSummaryStatus,
} from '../model-summary/extract';

/**
 * FB-20 (F-070): can an offer letter be made for this quote, and if not, why. Pure: the API gathers
 * the facts (the quote, its items, the current costing workbook's summary, the settings) and asks.
 *
 * Ben's decisions (2026-11-16): the letter is made only after Final Review approves the quote (it is in
 * Customer Decision with a proposal-issued date and a validity date); every price comes from the
 * costing workbook's summary, never typed; one letter per quote with a row per item.
 */

export interface OfferItemFacts {
  /** The `quote_item` id; null for a pre-FB-19 quote listed from its own columns. */
  id: string | null;
  itemNo: number;
  /** The KAM's short name ("16 oz bottle"). */
  label: string | null;
  containerSize: string | null;
  standardDescription: string | null;
  /** The plant label (Engineering's decision); null when no plant is set. */
  plantLabel: string | null;
  annualVolume: number | null;
  /** Labels for the Specifications table; a missing or blank fact is not printed. */
  specs: Partial<Record<OfferSpecFact, string | null>>;
  /**
   * FB-23 (N18-14, D5): the item's customer tooling price from Engineering's cost lines (customer funded ×
   * (1 + noted markup)), a decimal string; null when the item has no customer-funded line.
   */
  engineeringMoldCharge?: string | null;
}

export interface OfferCostingField {
  key: string;
  itemNo: number | null;
  unit: string;
  state: ModelSummaryFieldState;
  number: number | null;
  /** FB-40: the variant column the figure was read from; null (or absent) for a map's own field. */
  variantCol?: string | null;
  /** FB-40: that column's label. */
  variantLabel?: string | null;
}

export interface OfferCostingFacts {
  attachmentId: string;
  version: number;
  fileName: string;
  uploadedAt: Date;
  uploadedByName: string | null;
  /** `none`: no summary was read for this version (uploaded before FB-14). */
  status: ModelSummaryStatus | 'none';
  /** FB-14's plain reason when the summary is not complete. */
  reasonText: string | null;
  /** FB-40: why the summary is unavailable (`not_recognised`, …); null otherwise. */
  reason?: ModelSummaryReason | null;
  fields: readonly OfferCostingField[];
  /** FB-40: each item's chosen costing column (the newest choice per item). */
  choices?: readonly CostingChoiceInput[];
}

/**
 * FB-40: what the active costing template looks for, in words ("a Summary sheet with Total, Revenue and
 * CM%"), for the blocker when a workbook does not match. Null when no costing template is switched on.
 */
export interface OfferCostingTemplate {
  active: boolean;
  /** "a Summary sheet with Total, Revenue and CM%". */
  hint: string | null;
}

export interface OfferFacts extends OfferToolingTerms {
  quoteNumber: string;
  quoteVersion: number;
  stageKey: string;
  /** The stage's display name ("Final Review"). */
  stageName: string;
  onHold: boolean;
  proposalIssuedAt: Date | null;
  /** `YYYY-MM-DD`. */
  validityUntil: string | null;
  /** The latest G4 Approve (falls back to `proposalIssuedAt`). */
  approvedAt: Date | null;
  customerName: string | null;
  kamName: string | null;
  toolingFundingModel: string | null;
  /** Labels for the tokens the service resolves (payment terms, price basis, …). */
  termLabels: Partial<Record<OfferLetterToken, string | null>>;
  items: readonly OfferItemFacts[];
  /** `model_summary_visible`. */
  summaryVisible: boolean;
  /** The current `cost_model` version; null when none is on file. */
  costing: OfferCostingFacts | null;
  /** FB-40: the costing template in use (omitted = unknown: the blocker says less). */
  costingTemplate?: OfferCostingTemplate;
}

export interface OfferSettings {
  template: OfferLetterTemplate;
  wordingApproved: boolean;
  blockIfCostingChanged: boolean;
  /** FB-23 (D5): `offer_mold_charge_source`; omitted = the seed (workbook, then engineering). */
  moldChargeSource?: OfferMoldChargeSource;
  /** FB-55 (N1210-14): `offer_terms_url`; null / omitted = no link. */
  termsUrl?: string | null;
}

export interface OfferInputs {
  attention: string | null;
  /** Part # by item number. */
  partNumbers: Readonly<Record<number, string | null | undefined>>;
}

export type OfferFixAt = 'quote' | 'engineering' | 'quoting' | 'final_review' | 'admin';

export const OFFER_BLOCKER_CODES = [
  'not_customer_decision',
  'on_hold',
  'not_released',
  'no_customer',
  'no_items',
  'no_costing',
  'summary_hidden',
  'summary_not_complete',
  // FB-40: a multi-item quote on a multi-variant workbook needs each item's costing column.
  'costing_column_missing',
  'costing_changed',
  'no_plant',
  'missing_piece_price',
  'missing_required_row',
  'invalid_price',
  'config_invalid',
] as const;
export type OfferBlockerCode = (typeof OFFER_BLOCKER_CODES)[number];

export const OFFER_WARNING_CODES = [
  'wording_not_approved',
  'no_attention',
  'no_part_number',
  // FB-55 (N1210-11): the payment option recorded has no sentence in the template: none is printed.
  'tooling_terms_unmapped',
  // FB-55 (N1210-14): offer_terms_url is set, but the template marks no sentence for it: no link prints.
  'terms_link_unplaced',
] as const;
export type OfferWarningCode = (typeof OFFER_WARNING_CODES)[number];

export interface OfferBlocker {
  code: OfferBlockerCode;
  message: string;
  itemNo: number | null;
  fixAt: OfferFixAt | null;
}

export interface OfferWarning {
  code: OfferWarningCode;
  message: string;
}

export interface OfferReadiness {
  canGenerate: boolean;
  blockers: OfferBlocker[];
  warnings: OfferWarning[];
}

/** One item's prices as the letter will print them (decimal strings, numeric(18,4)); null = not printed. */
export interface OfferItemPrices {
  itemNo: number;
  piecePricePer1000: string | null;
  moldCharge: string | null;
  /** FB-23: where the mold charge came from (null when there is none). */
  moldChargeSource: 'workbook' | 'engineering' | null;
  changePartsCharge: string | null;
}

export type OfferRowKey = 'piecePrice' | 'molds' | 'changeParts';
const ROW_FIELD: Record<OfferRowKey, OfferFieldKey> = {
  piecePrice: 'offer_piece_price',
  molds: 'offer_mold_charge',
  changeParts: 'offer_change_parts_charge',
};
const ROW_WORDS: Record<OfferRowKey, string> = {
  piecePrice: 'piece price',
  molds: 'mold charge',
  changeParts: 'change parts charge',
};

export const itemWords = (itemNo: number, count: number) =>
  count > 1 ? `Item ${itemNo}` : 'The item';

const isPriceUnit = (u: string): u is OfferPriceUnit =>
  (OFFER_PRICE_UNITS as readonly string[]).includes(u);

type RowRead =
  | { kind: 'value'; value: string }
  | { kind: 'absent' }
  /** In the workbook but not usable (an Excel error, text, blank, zero or negative). */
  | { kind: 'invalid'; why: string };

const STATE_WORDS: Partial<Record<ModelSummaryFieldState, string>> = {
  error: 'an Excel error',
  not_calculated: 'not calculated',
  wrong_type: 'text, not a number',
  out_of_range: 'out of range',
};

/**
 * The field for `key` and `itemNo`. A field with no item number applies only on a one-item quote (a
 * map written for a single-item workbook).
 */
function findField(
  fields: readonly OfferCostingField[],
  key: OfferFieldKey,
  itemNo: number,
  itemCount: number,
): OfferCostingField | null {
  const own = fields.filter((f) => !f.variantCol);
  return (
    own.find((f) => f.key === key && f.itemNo === itemNo) ??
    (itemCount === 1 ? (own.find((f) => f.key === key && f.itemNo === null) ?? null) : null)
  );
}

/**
 * FB-40: each item's costing column, when the summary reads the piece price per variant column; null
 * when it does not (the map's per-item fields price the items, as before FB-40).
 */
export function offerItemColumns(facts: OfferPriceFacts): ItemColumn[] | null {
  const fields = facts.costing?.fields ?? [];
  if (!fields.some((f) => f.variantCol && f.key === 'offer_piece_price')) return null;
  const variants = costingVariants(
    fields.map((f) => ({
      key: f.key,
      unit: f.unit,
      state: f.state,
      number: f.number,
      variantCol: f.variantCol ?? null,
      variantLabel: f.variantLabel ?? null,
    })),
  );
  return resolveCostingColumns(facts.items, variants, facts.costing?.choices ?? []);
}

/**
 * FB-54 (N1210-05): the least an item's piece price needs: the items and the costing summary's fields and
 * column choices (the Final Review price check reads it without the rest of the letter's facts).
 */
export interface OfferPriceFacts {
  items: readonly { itemNo: number }[];
  costing: Pick<OfferCostingFacts, 'fields' | 'choices'> | null;
}

/** `undefined` = no variant pricing (the map's own fields); null = the item's column is not chosen. */
type ItemCol = string | null | undefined;

function readRow(
  fields: readonly OfferCostingField[],
  row: OfferRowKey,
  itemNo: number,
  itemCount: number,
  col: ItemCol = undefined,
): RowRead {
  const f =
    row === 'piecePrice' && col !== undefined
      ? col === null
        ? null
        : (fields.find((x) => x.key === 'offer_piece_price' && x.variantCol === col) ?? null)
      : findField(fields, ROW_FIELD[row], itemNo, itemCount);
  // A cell the map names but the workbook leaves blank is "not in the workbook" (no charge, or a
  // missing price), never an error.
  if (!f || f.state === 'not_found' || f.state === 'blank') return { kind: 'absent' };
  if (f.state !== 'ok' || f.number === null) {
    return { kind: 'invalid', why: STATE_WORDS[f.state] ?? f.state };
  }
  if (row === 'piecePrice') {
    if (!isPriceUnit(f.unit)) return { kind: 'invalid', why: `in an unknown unit (${f.unit})` };
    const v = toPer1000(f.number, f.unit);
    return isPositiveDecimal(v)
      ? { kind: 'value', value: v }
      : { kind: 'invalid', why: 'not above zero' };
  }
  const v = toCharge(f.number);
  if (isPositiveDecimal(v)) return { kind: 'value', value: v };
  // A zero charge is "no charge": the row is not printed (never as $0.00). A negative is unusable.
  return v.startsWith('-') ? { kind: 'invalid', why: 'negative' } : { kind: 'absent' };
}

function rowRequired(
  rule: OfferRowRequired,
  toolingFundingModel: string | null,
  template: OfferLetterTemplate,
): boolean {
  if (rule === 'always') return true;
  if (rule === 'never') return false;
  return (
    toolingFundingModel !== null &&
    template.customerFundedToolingModels.includes(toolingFundingModel)
  );
}

/**
 * FB-23 (D5): the item's mold charge from Engineering, when the setting allows it and the item has one
 * above zero (a zero is "no charge", never printed as $0.00).
 */
function engineeringMold(
  item: OfferItemFacts,
  source: OfferMoldChargeSource | undefined,
): string | null {
  if ((source ?? OFFER_MOLD_CHARGE_SOURCE_SEED) !== 'workbook_then_engineering') return null;
  const v = item.engineeringMoldCharge ?? null;
  return v !== null && isPositiveDecimal(v) ? v : null;
}

/**
 * The prices the letter will print, per item (absent or unusable values are null). FB-23 (D5): the Molds
 * row is the workbook's mold charge when the item has one, otherwise (per `offer_mold_charge_source`) the
 * item's customer tooling price from Engineering, otherwise nothing; the source is returned with it.
 */
export function offerItemPrices(
  facts: OfferFacts,
  settings?: Pick<OfferSettings, 'moldChargeSource'>,
): OfferItemPrices[] {
  const fields = facts.costing?.fields ?? [];
  const n = facts.items.length;
  const value = (r: RowRead) => (r.kind === 'value' ? r.value : null);
  const columns = offerItemColumns(facts);
  const colOf = (itemNo: number): ItemCol =>
    columns ? (columns.find((c) => c.itemNo === itemNo)?.col ?? null) : undefined;
  return facts.items.map((item) => {
    const read = readRow(fields, 'molds', item.itemNo, n);
    const workbook = value(read);
    // An unusable workbook value is a blocker (the workbook must be fixed), never replaced.
    const engineering =
      workbook === null && read.kind === 'absent'
        ? engineeringMold(item, settings?.moldChargeSource)
        : null;
    return {
      itemNo: item.itemNo,
      piecePricePer1000: value(readRow(fields, 'piecePrice', item.itemNo, n, colOf(item.itemNo))),
      moldCharge: workbook ?? engineering,
      moldChargeSource: workbook ? 'workbook' : engineering ? 'engineering' : null,
      changePartsCharge: value(readRow(fields, 'changeParts', item.itemNo, n)),
    };
  });
}

/**
 * FB-54 (N1210-05): each item's piece price per 1,000 exactly as the letter prints it (`offerItemPrices`
 * reads it the same way), and the costing column it came from (null without variant columns, or while the
 * item's column is not chosen). Null price = none the letter could print.
 */
export function offerPiecePrices(
  facts: OfferPriceFacts,
): { itemNo: number; col: string | null; piecePricePer1000: string | null }[] {
  const fields = facts.costing?.fields ?? [];
  const n = facts.items.length;
  const columns = offerItemColumns(facts);
  return facts.items.map((item) => {
    const col: ItemCol = columns
      ? (columns.find((c) => c.itemNo === item.itemNo)?.col ?? null)
      : undefined;
    const read = readRow(fields, 'piecePrice', item.itemNo, n, col);
    return {
      itemNo: item.itemNo,
      col: col ?? null,
      piecePricePer1000: read.kind === 'value' ? read.value : null,
    };
  });
}

const fmtDate = (d: Date) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);

/** The advisory warnings, given what the user typed (or will type). */
export function offerWarnings(
  facts: Pick<OfferFacts, 'items'> & Partial<OfferToolingTerms>,
  settings: Pick<OfferSettings, 'wordingApproved'> &
    Partial<Pick<OfferSettings, 'template' | 'termsUrl'>>,
  inputs: OfferInputs | null,
): OfferWarning[] {
  const out: OfferWarning[] = [];
  if (!settings.wordingApproved) {
    out.push({
      code: 'wording_not_approved',
      message:
        'The letter wording is not yet approved by Legal. Every letter is marked "DRAFT" until an Admin records the approval.',
    });
  }
  if (settings.template) {
    const tooling = toolingPaymentText(
      { ...facts, toolingFundingModel: facts.toolingFundingModel ?? null },
      settings.template,
    );
    if (tooling.kind === 'unmapped') {
      out.push({
        code: 'tooling_terms_unmapped',
        message: `The letter has no sentence for the tooling payment option recorded (${tooling.code}), so it prints no tooling payment terms. Ask an Admin to add one to the offer letter template.`,
      });
    }
    // The link prints only after the assumption marked `kind: 'terms'`. A template an Admin edited or
    // approved before FB-55 has no marker (0077 updates only the unedited seed), so say so.
    if (
      settings.termsUrl?.trim() &&
      !settings.template.assumptions.some((a) => a.kind === 'terms')
    ) {
      out.push({
        code: 'terms_link_unplaced',
        message:
          'The terms and conditions link is set, but the offer letter template marks no sentence for it, so the letter prints no link. Ask an Admin to mark the terms sentence in the template (kind "terms").',
      });
    }
  }
  if (inputs) {
    if (!inputs.attention?.trim()) {
      out.push({
        code: 'no_attention',
        message: 'No Attention name: the letter has no contact line.',
      });
    }
    const missing = facts.items.filter((i) => !inputs.partNumbers[i.itemNo]?.trim());
    if (missing.length) {
      out.push({
        code: 'no_part_number',
        message:
          facts.items.length === 1
            ? 'No Part #: the letter prints the item without one.'
            : `No Part # for ${missing.map((i) => `item ${i.itemNo}`).join(', ')}: printed without one.`,
      });
    }
  }
  return out;
}

/** After G3 the costing workbook changes only in Quoting (N1204-02). */
const AFTER_APPROVAL = 'After Pricing approval, that needs a send-back to Quoting.';

const UNREADABLE_WHY: Partial<Record<ModelSummaryReason, string>> = {
  not_xlsx: 'it is not an Excel workbook (.xlsx)',
  too_large: 'it is too large to read',
  unreadable: 'it could not be opened as an Excel workbook',
  timed_out: 'reading it took too long',
  fields_not_found: 'none of the cells the costing template reads were found',
};

/**
 * FB-40 (N1204-01): why the costing summary cannot price the letter, in plain words, and who fixes it.
 * Null when it can: complete; or partial when the summary has variant columns (`perItem`: each item's
 * price is then checked on its own, from its column). A partial summary without variant columns (a map
 * without `variants`, such as an Admin-edited one) blocks the letter, as before FB-40.
 */
export function summaryProblem(
  costing: Pick<OfferCostingFacts, 'status' | 'reason'>,
  template: OfferCostingTemplate | undefined,
  perItem = false,
): { message: string; fixAt: OfferFixAt } | null {
  switch (costing.status) {
    case 'complete':
      return null;
    case 'partial':
      if (perItem) return null;
      return {
        message: `Some figures in the costing workbook were not found or not calculated, so it cannot price the letter. Pricing fixes the workbook and uploads it again. ${AFTER_APPROVAL}`,
        fixAt: 'quoting',
      };
    case 'not_configured':
      if (template?.active) {
        return {
          message:
            'The costing workbook was uploaded before the costing template was switched on. Read the workbook again on the Quoting tab.',
          fixAt: 'quoting',
        };
      }
      return {
        message:
          'No costing template is switched on. An Admin turns one on in Admin → Settings, then reads the workbook again on the Quoting tab.',
        fixAt: 'admin',
      };
    case 'none':
      return {
        message:
          'No summary was read from this costing workbook. Read the workbook again on the Quoting tab.',
        fixAt: 'quoting',
      };
    case 'unavailable':
      break;
  }
  if (template && !template.active) {
    return summaryProblem({ status: 'not_configured', reason: null }, template);
  }
  if (costing.reason === 'not_recognised') {
    return {
      message: `This workbook does not match the costing template${template?.hint ? ` (it has no ${template.hint})` : ''}. Upload the costing workbook. ${AFTER_APPROVAL}`,
      fixAt: 'quoting',
    };
  }
  if (costing.reason === 'not_calculated') {
    return {
      message: `The costing workbook was saved without its figures calculated. Pricing opens it in Excel, saves it and uploads it again. ${AFTER_APPROVAL}`,
      fixAt: 'quoting',
    };
  }
  const why = (costing.reason && UNREADABLE_WHY[costing.reason]) ?? 'it could not be read';
  return {
    message: `QuoteFlow could not read the costing workbook: ${why}. Pricing uploads a readable copy. ${AFTER_APPROVAL}`,
    fixAt: 'quoting',
  };
}

/**
 * Whether a letter can be made now. Blockers stop it; warnings are advisory (the user ticks each one
 * before generating). `inputs` null (the GET) leaves out the warnings about what is typed.
 */
export function evaluateOfferReadiness(
  facts: OfferFacts,
  settings: OfferSettings,
  inputs: OfferInputs | null = null,
): OfferReadiness {
  const blockers: OfferBlocker[] = [];
  const block = (
    code: OfferBlockerCode,
    message: string,
    fixAt: OfferFixAt | null,
    itemNo: number | null = null,
  ) => blockers.push({ code, message, fixAt, itemNo });

  // 1. The Final Review gate (decision 2): follows the stage, not a setting.
  if (facts.stageKey !== CUSTOMER_DECISION_STAGE_KEY) {
    block(
      'not_customer_decision',
      `An offer letter is made once Final Review approves the quote. This quote is in ${facts.stageName}.`,
      null,
    );
    return { canGenerate: false, blockers, warnings: offerWarnings(facts, settings, inputs) };
  }
  if (facts.onHold) {
    block('on_hold', 'The quote is on hold. Take it off hold to make an offer letter.', 'quote');
  }
  if (!facts.proposalIssuedAt || !facts.validityUntil) {
    block(
      'not_released',
      'The quote has no proposal date or validity date. Final Review sets both when it approves the quote.',
      'final_review',
    );
  }
  if (!facts.customerName?.trim()) {
    block('no_customer', 'The quote has no customer name from Salesforce.', 'quote');
  }
  if (facts.items.length === 0) {
    block('no_items', 'The quote has no items.', 'quote');
  }

  // 2. The prices (decision 1): the current costing workbook's summary, complete and shown.
  const costing = facts.costing;
  let pricesReadable = false;
  if (!costing) {
    block(
      'no_costing',
      'No costing workbook is on file. Pricing uploads it on the Quoting tab.',
      'quoting',
    );
  } else if (!facts.summaryVisible) {
    block(
      'summary_hidden',
      'An Admin has turned off showing figures read from uploaded models, so the prices cannot be read. Ask an Admin.',
      'admin',
    );
  } else {
    // FB-40 (N1204-01): say what is wrong and who fixes it. A partial summary with variant columns is not
    // refused here: each item's price is checked below, from its column, so a missing price is named for
    // its item. Without variant columns a partial summary blocks, as before FB-40.
    const perItem = costing.fields.some((f) => f.variantCol && f.key === 'offer_piece_price');
    const problem = summaryProblem(costing, facts.costingTemplate, perItem);
    if (problem) block('summary_not_complete', problem.message, problem.fixAt);
    else pricesReadable = true;
  }
  if (
    costing &&
    settings.blockIfCostingChanged &&
    facts.approvedAt &&
    costing.uploadedAt.getTime() > facts.approvedAt.getTime()
  ) {
    block(
      'costing_changed',
      `The costing workbook was replaced (version ${costing.version}, ${fmtDate(costing.uploadedAt)}) after Final Review approved the quote, so the price may have changed. Send the quote back through Final Review.`,
      'final_review',
    );
  }

  // 3. Per item: a plant, its costing column (FB-40), and every required price row.
  const n = facts.items.length;
  const columns = pricesReadable ? offerItemColumns(facts) : null;
  for (const item of facts.items) {
    const who = itemWords(item.itemNo, n);
    if (!item.plantLabel?.trim()) {
      block(
        'no_plant',
        `${who} has no plant of manufacture. Engineering sets it on the Engineering tab.`,
        'engineering',
        item.itemNo,
      );
    }
    if (!pricesReadable) continue;
    const fields = costing!.fields;
    const column = columns?.find((c) => c.itemNo === item.itemNo);
    const col: ItemCol = columns ? (column?.col ?? null) : undefined;
    if (columns && col === null) {
      block(
        'costing_column_missing',
        column?.staleCol
          ? `The costing column chosen for ${itemWords(item.itemNo, n)} (column ${column.staleCol}) is not in the current costing workbook. Pricing chooses it again on the Quoting tab.`
          : `The costing column for ${itemWords(item.itemNo, n)} is not chosen. Pricing chooses it on the Quoting tab.`,
        'quoting',
        item.itemNo,
      );
    }
    for (const row of ['piecePrice', 'molds', 'changeParts'] as const) {
      if (row === 'piecePrice' && col === null) continue;
      const read = readRow(fields, row, item.itemNo, n, col);
      if (read.kind === 'invalid') {
        // A charge row this quote does not need (Molds on a Pretium-funded quote) is not printed when its
        // cell is unusable ("N/A", an Excel error): nothing to block. Where the row is required, FB-23's
        // rule stands: the workbook is fixed, never replaced by Engineering's figure.
        if (
          row !== 'piecePrice' &&
          !rowRequired(
            settings.template.rows[row].required,
            facts.toolingFundingModel,
            settings.template,
          )
        ) {
          continue;
        }
        block(
          'invalid_price',
          `${who}'s ${ROW_WORDS[row]} in the costing workbook is not usable (${read.why}). Ask Pricing to fix the workbook.`,
          'quoting',
          item.itemNo,
        );
        continue;
      }
      if (read.kind === 'value') continue;
      // FB-23 (D5): a customer-paid or shared quote's Molds row may come from Engineering's cost lines.
      if (row === 'molds' && engineeringMold(item, settings.moldChargeSource) !== null) continue;
      if (row === 'piecePrice') {
        block(
          'missing_piece_price',
          `${who} has no piece price in the costing workbook. Ask Pricing to add it, or an Admin to map it.`,
          'quoting',
          item.itemNo,
        );
      } else if (
        rowRequired(
          settings.template.rows[row].required,
          facts.toolingFundingModel,
          settings.template,
        )
      ) {
        const because =
          settings.template.rows[row].required === 'always'
            ? 'it is required on every letter'
            : 'the customer funds tooling on this quote';
        const where =
          row === 'molds' &&
          (settings.moldChargeSource ?? OFFER_MOLD_CHARGE_SOURCE_SEED) ===
            'workbook_then_engineering'
            ? "in the costing workbook or in Engineering's customer-funded cost lines"
            : 'in the costing workbook';
        block(
          'missing_required_row',
          `${who} has no ${ROW_WORDS[row]} ${where}, and ${because}. Ask Pricing to add it${row === 'molds' && where !== 'in the costing workbook' ? ', or Engineering to enter the tooling lines' : ''}.`,
          'quoting',
          item.itemNo,
        );
      }
    }
  }

  return {
    canGenerate: blockers.length === 0,
    blockers,
    warnings: offerWarnings(facts, settings, inputs),
  };
}

/**
 * Whether a costing workbook read again after Pricing approval (an "adds only" read) leaves the offer
 * letter as the approvers left it: every item's piece price and change parts charge unchanged, its Molds
 * unchanged or filled where there was none (never replaced, Engineering's figure included), and no
 * blocker that was not there before. `before` and `after` are the same quote with the earlier and the
 * new read's figures.
 */
export function readKeepsOfferLetter(
  before: OfferFacts,
  after: OfferFacts,
  settings: OfferSettings,
): boolean {
  const was = offerItemPrices(before, settings);
  const now = offerItemPrices(after, settings);
  const pricesKept = was.every((p) => {
    const q = now.find((x) => x.itemNo === p.itemNo);
    return (
      !!q &&
      q.piecePricePer1000 === p.piecePricePer1000 &&
      q.changePartsCharge === p.changePartsCharge &&
      (p.moldCharge === null ||
        (q.moldCharge === p.moldCharge && q.moldChargeSource === p.moldChargeSource))
    );
  });
  if (!pricesKept) return false;
  const slot = (b: OfferBlocker) => `${b.code}#${b.itemNo ?? ''}`;
  const had = new Set(evaluateOfferReadiness(before, settings).blockers.map(slot));
  return evaluateOfferReadiness(after, settings).blockers.every((b) => had.has(slot(b)));
}
