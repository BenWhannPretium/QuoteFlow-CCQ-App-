import type {
  CapacityBasisDto,
  EngineeringDetail,
  EngItemView,
  EquipmentBomView,
  ProductFact,
  SuggestedEngineer,
} from '@ccq/contracts';
import type { DbOrTx } from '@ccq/db';
import {
  getEngReview,
  getPricingRecord,
  getSetting,
  listEngCostLines,
  listEngReviews,
  listQuoteItems,
  listAssignableEngineers,
  listAttachments,
  listCapacityEvidenceWithNames,
  listUsersByIds,
  listValueList,
  type Quote,
} from '@ccq/db/repos';
import {
  ASSIGNABLE_ROLES,
  CAPACITY_BASIS_SEED,
  CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED,
  CAPACITY_SIGNOFF_MIN_EVIDENCE_SETTING,
  capacityEvidenceShortText,
  parseCapacitySignoffMinEvidence,
  type ItemEvidenceCount,
  ENG_QUEUE_SETTINGS_SEED,
  ENG_QUEUE_STAGE_KEY,
  can,
  neckSummary,
  canAssignEngQueue,
  canEditCapacity,
  canEditEngReview,
  canSeeCommercialFields,
  capitalNeededRuleText,
  allocationCheck,
  engCapitalNeeded,
  evaluateRules,
  itemFactKeys,
  itemName,
  itemView,
  quoteItemFacts,
  ruleIsPerItem,
  ruleIsQuoteOnce,
  submissionRules,
  pairFitsMap,
  parseAssignmentRules,
  parseCapacityBasis,
  parseCapitalNeededAboveUsd,
  parseEngQueueSettings,
  parseMachineTypeProcessMap,
  parsePackOutRule,
  parseTwoStepPlantMachineTypes,
  costTotals,
  laborTotalPerLine,
  packMethodCountField,
  packOutFigures,
  parseEngineeringCostLines,
  parseToolingMarkupDefaultPct,
  parseBudgetaryCapitalBasis,
  parseLikeItemMaxLength,
  sumCostTotals,
  type BudgetaryCapitalBasis,
  type CostLineDef,
  planAccept,
  planEquipmentBomUpload,
  suggestEngineer,
  type AssignmentRules,
  type RequiredRule,
  type WorkflowConfig,
  redact,
  resinBlendText,
  utilizationLevel,
  type CapacityBasis,
  sectionLock,
  type Actor,
  type EngQueueSettings,
  type LockConfig,
  type MachineTypeProcessMap,
  type PackOutRule,
  type QuoteState,
  type TwoStepPlantMachineTypes,
  flexiblePackagingCodes,
  FLEXIBLE_PACK_OUT_FACT_KEY,
} from '@ccq/domain';

import { intakeFactsDto, quoteWithItem } from './intake-facts';
import { leadReviewView } from './lead-review';
import { sectionLockView } from './locks';
import { marketPathLabel } from './marketLabel';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** `eng_queue_aging_days` + `eng_queue_backup_assigner_user_ids`, falling back to the seed. */
export async function loadEngQueueSettings(db: DbOrTx): Promise<EngQueueSettings> {
  const [agingDays, backup] = await Promise.all([
    getSetting(db, 'eng_queue_aging_days'),
    getSetting(db, 'eng_queue_backup_assigner_user_ids'),
  ]);
  return parseEngQueueSettings({
    agingDays: agingDays ?? ENG_QUEUE_SETTINGS_SEED.agingDays,
    backupAssignerUserIds: backup ?? ENG_QUEUE_SETTINGS_SEED.backupAssignerUserIds,
  });
}

/**
 * FB-44 (N1204-27): `capacity_signoff_min_evidence_per_item` (seeded 1, provisional; 0 = no check). A
 * malformed value falls back to the seed, so a typo never lets capacity be approved with no evidence.
 */
export async function loadCapacitySignoffMinEvidence(db: DbOrTx): Promise<number> {
  try {
    return parseCapacitySignoffMinEvidence(
      await getSetting(db, CAPACITY_SIGNOFF_MIN_EVIDENCE_SETTING),
    );
  } catch {
    return CAPACITY_SIGNOFF_MIN_EVIDENCE_SEED;
  }
}

/**
 * FB-44: how many capacity evidence rows each item has. A quote with no item row yet (before FB-19) is
 * one item holding every row.
 */
export function itemEvidenceCounts(
  items: readonly { id: string; itemNo: number }[],
  rows: readonly { quoteItemId: string | null }[],
): ItemEvidenceCount[] {
  if (items.length === 0) return [{ itemNo: 1, rows: rows.length }];
  return items.map((item) => ({
    itemNo: item.itemNo,
    rows: rows.filter((r) => r.quoteItemId === item.id).length,
  }));
}

/** `app_setting.capacity_basis` (provisional, D-021), falling back to the seed when unset or malformed. */
export async function loadCapacityBasis(db: DbOrTx): Promise<CapacityBasis> {
  const value = await getSetting(db, 'capacity_basis');
  try {
    return parseCapacityBasis(value);
  } catch {
    return { ...CAPACITY_BASIS_SEED };
  }
}

/** `app_setting.engineering_assignment_rules` (provisional, D-008), falling back to the seed when unset or malformed. */
export async function loadAssignmentRules(db: DbOrTx): Promise<AssignmentRules> {
  try {
    return parseAssignmentRules(await getSetting(db, 'engineering_assignment_rules'));
  } catch {
    return parseAssignmentRules(null);
  }
}

/**
 * FB-16 (W13-12): `app_setting.machine_type_process_map` (provisional), the process type behind each
 * machine type. Falls back to the seed when unset or malformed, so a bad value never stops a save.
 */
export async function loadMachineTypeProcessMap(db: DbOrTx): Promise<MachineTypeProcessMap> {
  try {
    return parseMachineTypeProcessMap(await getSetting(db, 'machine_type_process_map'));
  } catch {
    return parseMachineTypeProcessMap(null);
  }
}

/** FB-16 (W13-13): `app_setting.two_step_plant_machine_types` (provisional), or the seed. */
export async function loadTwoStepPlantMachineTypes(db: DbOrTx): Promise<TwoStepPlantMachineTypes> {
  try {
    return parseTwoStepPlantMachineTypes(await getSetting(db, 'two_step_plant_machine_types'));
  } catch {
    return parseTwoStepPlantMachineTypes(null);
  }
}

/** FB-23 (N18-04): `app_setting.engineering_cost_lines` (provisional), or the seed when unset or malformed. */
export async function loadEngineeringCostLines(db: DbOrTx): Promise<CostLineDef[]> {
  try {
    return parseEngineeringCostLines(await getSetting(db, 'engineering_cost_lines'));
  } catch {
    return parseEngineeringCostLines(null);
  }
}

/** FB-23 (D5): `app_setting.tooling_markup_default_pct` (provisional, seed 0), or 0. */
export async function loadToolingMarkupDefaultPct(db: DbOrTx): Promise<number> {
  try {
    return parseToolingMarkupDefaultPct(await getSetting(db, 'tooling_markup_default_pct'));
  } catch {
    return parseToolingMarkupDefaultPct(null);
  }
}

/** FB-45 (decision 18): `app_setting.budgetary_capital_basis` (provisional, seed project_total), or the seed. */
export async function loadBudgetaryCapitalBasis(db: DbOrTx): Promise<BudgetaryCapitalBasis> {
  try {
    return parseBudgetaryCapitalBasis(await getSetting(db, 'budgetary_capital_basis'));
  } catch {
    return parseBudgetaryCapitalBasis(null);
  }
}

/** FB-46 (N1208-06, provisional): `eng_like_item_max_length` (the seed, 300, when unset or malformed). */
export async function loadLikeItemMaxLength(db: DbOrTx): Promise<number> {
  try {
    return parseLikeItemMaxLength(await getSetting(db, 'eng_like_item_max_length'));
  } catch {
    return parseLikeItemMaxLength(null);
  }
}

/** FB-23: what the cost lines and pack-out calculation need, loaded once per view. */
export interface CostEstimateContext {
  defs: readonly CostLineDef[];
  defaultMarkupPct: number;
  /**
   * FB-53 (N1210-06): Pricing's tooling markup on the quote's current pricing record (null = not set, or no
   * quote: Engineering's note, else the default). `effectiveToolingMarkup` picks between them.
   */
  pricingMarkupPct: number | null;
  /** pack_method code → its meta (countField), every entry, retired included. */
  packMethodMeta: ReadonlyMap<string, unknown>;
}

/**
 * `quoteId`: the quote whose current pricing record holds Pricing's markup (FB-53). Without one (the
 * pipeline export, which shows no customer tooling price) only Engineering's note and the default apply.
 */
export async function loadCostEstimateContext(
  db: DbOrTx,
  quoteId?: string,
): Promise<CostEstimateContext> {
  const [defs, defaultMarkupPct, methods, pricing] = await Promise.all([
    loadEngineeringCostLines(db),
    loadToolingMarkupDefaultPct(db),
    listValueList(db, 'pack_method', { activeOnly: false }),
    quoteId ? getPricingRecord(db, quoteId) : Promise.resolve(undefined),
  ]);
  return {
    defs,
    defaultMarkupPct,
    pricingMarkupPct: pricing?.toolingMarkupPct ?? null,
    packMethodMeta: new Map(methods.map((m) => [m.code, m.meta])),
  };
}

type CostLineRow = Awaited<ReturnType<typeof listEngCostLines>>[number];

/**
 * FB-23: an item's cost lines (in config order; a line no longer in the config last, under its key), its
 * totals, the pack-out figures and the labor total.
 */
export function costEstimateView(
  eng: ReviewRow | undefined,
  rows: readonly CostLineRow[],
  ctx: CostEstimateContext,
) {
  const order = (key: string) => {
    const i = ctx.defs.findIndex((d) => d.key === key);
    return i === -1 ? ctx.defs.length : i;
  };
  const costLines = [...rows]
    .sort((a, b) => order(a.lineKey) - order(b.lineKey))
    .map((r) => {
      const def = ctx.defs.find((d) => d.key === r.lineKey);
      return {
        lineKey: r.lineKey,
        label: def?.label ?? r.lineKey,
        group: def?.group ?? ('tooling' as const),
        customerFunded: def?.customerFunded ?? false,
        amountUsd: r.amountUsd,
        description: r.description,
        quantity: r.quantity,
      };
    });
  const totals = costTotals(
    rows.map((r) => ({ lineKey: r.lineKey, amountUsd: r.amountUsd })),
    ctx.defs,
    {
      notedPct: eng?.toolingMarkupPct ?? null,
      defaultPct: ctx.defaultMarkupPct,
      pricingPct: ctx.pricingMarkupPct,
    },
  );
  const countField = eng?.packMethod
    ? packMethodCountField(ctx.packMethodMeta.get(eng.packMethod) ?? null)
    : null;
  const packOut = packOutFigures({
    countField,
    unitsPerBag: eng?.unitsPerBag ?? null,
    unitsPerTray: eng?.unitsPerTray ?? null,
    unitsPerCase: eng?.unitsPerCase ?? null,
    containersPerLayer: eng?.containersPerLayer ?? null,
    layersPerPallet: eng?.layersPerPallet ?? null,
    palletsPerTrailer: eng?.palletsPerTrailer ?? null,
    unitsPerPallet: eng?.unitsPerPallet ?? null,
  });
  return {
    costLines,
    costTotals: totals,
    packOut,
    laborTotalPerLine: laborTotalPerLine(
      eng?.packersPerLine ?? null,
      eng?.operatorsPerLine ?? null,
    ),
  };
}

/** FB-16 (W13-14): `app_setting.pack_out_rule` (provisional), or the seed. */
/**
 * FB-59 (N1210-20): the intake pack-out codes marked "Customer accepts several" (`packaging_type` meta
 * `flexible`), inactive ones included so an old quote keeps its rule.
 */
export async function loadFlexiblePackOutCodes(db: DbOrTx): Promise<string[]> {
  return flexiblePackagingCodes(await listValueList(db, 'packaging_type', { activeOnly: false }));
}

export async function loadPackOutRule(db: DbOrTx): Promise<PackOutRule> {
  try {
    return parsePackOutRule(await getSetting(db, 'pack_out_rule'));
  } catch {
    return parsePackOutRule(null);
  }
}

/** FB-17 (W13-22): `app_setting.capital_needed_above_usd` (provisional), or the seed (0). */
export async function loadCapitalNeededAboveUsd(db: DbOrTx): Promise<number> {
  try {
    return parseCapitalNeededAboveUsd(await getSetting(db, 'capital_needed_above_usd'));
  } catch {
    return parseCapitalNeededAboveUsd(null);
  }
}

/**
 * FB-06 (F-062): the engineer the routing rules suggest for a quote, from the review's process type (when
 * Engineering has chosen one) and the quote's resin. Only people who can be assigned are candidates. A
 * suggestion only: the lead still assigns.
 */
export function suggestedEngineerFor(
  rules: AssignmentRules,
  engineers: readonly { id: string; displayName: string }[],
  input: { processType: string | null; resin: string | null },
): SuggestedEngineer | null {
  const hit = suggestEngineer(rules, input, engineers);
  return hit
    ? {
        userId: hit.userId,
        name: hit.name,
        processType: hit.basis.processType,
        resin: hit.basis.resin,
      }
    : null;
}

const mentionsField = (rule: RequiredRule, field: string): boolean =>
  'anyOf' in rule
    ? rule.anyOf.some((r) => mentionsField(r, field))
    : 'allOf' in rule
      ? rule.allOf.some((r) => mentionsField(r, field))
      : rule.field === field;

/**
 * FB-06 (F-058, D-033): the equipment BOM upload as the Engineering tab and Final Review show it. Every
 * version still on file, newest first, with the latest flagged current; names and dates only, no figures.
 */
async function equipmentBomView(
  db: DbOrTx,
  actor: Actor,
  q: Quote,
  state: QuoteState,
  workflow: LockConfig,
): Promise<EquipmentBomView> {
  const rows = (await listAttachments(db, q.id))
    .filter((r) => r.kind === 'equipment_bom')
    .sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
  const names = new Map(
    (await listUsersByIds(db, [...new Set(rows.map((r) => r.uploadedBy))])).map((u) => [
      u.id,
      u.displayName,
    ]),
  );
  const files = rows.map((r) => ({
    id: r.id,
    version: r.version ?? 1,
    current: r.supersededAt === null,
    fileName: r.fileName,
    uploadedById: r.uploadedBy,
    uploadedByName: names.get(r.uploadedBy) ?? null,
    uploadedAt: r.createdAt.toISOString(),
    note: r.note,
    available: r.storage !== null && r.storageItemId !== null,
  }));
  // FB-17 (W13-22): required when capital is needed, while a G2 outcome that can still be chosen carries
  // the rule (before FB-17 that was "Advance – capital required"; now it is every Advance). A config
  // that cannot be read here counts as required, as before.
  const outcomes = (workflow as Partial<WorkflowConfig>).outcomes;
  const g2 = outcomes?.filter((o) => o.gateKey === 'G2' && o.active);
  return {
    current: files.find((f) => f.current) ?? null,
    versions: files,
    canUpload:
      !sectionLock('engineering', workflow, state).locked &&
      planEquipmentBomUpload(actor, state).ok,
    requiredForCapital: g2
      ? g2.some((o) => o.requiredFields.some((r) => mentionsField(r, 'equipment_bom_on_file')))
      : true,
    requiredWhenText: capitalNeededRuleText(await loadCapitalNeededAboveUsd(db)),
  };
}

/**
 * F-023: what the intake says about the product, for the Engineering review header: the resin (with the
 * customer-specified supplier / grade, F-011), the neck (F-010), PCR % (F-055), colour and additives
 * (F-023) and the variants note (F-075). The tab renders whatever list it is given.
 */
async function productFacts(db: DbOrTx, q: Quote): Promise<ProductFact[]> {
  const facts: ProductFact[] = [];
  const f = intakeFactsDto(q);
  // FB-24 (N17-03): a concept quote states what it assumes; Engineering reads it first.
  if (f.conceptAssumptions) {
    facts.push({
      key: 'concept_assumptions',
      label: 'Concept assumptions',
      value: f.conceptAssumptions,
    });
  }
  const label = async (
    list: Parameters<typeof listValueList>[1],
    code: string | null,
    custom?: string | null,
  ) => {
    if (!code) return null;
    const entry = (await listValueList(db, list, { activeOnly: false })).find(
      (v) => v.code === code,
    );
    if ((entry?.meta as { freeText?: boolean } | undefined)?.freeText === true) {
      return custom ?? entry!.label;
    }
    // FB-09: a retired entry (an old quote's PCR-HDPE) still shows, marked as no longer offered.
    return entry ? (entry.active ? entry.label : `${entry.label} (no longer offered)`) : code;
  };
  if (q.resin) {
    // FB-09: "Other" shows the customer-specified resin / grade in place of "Other".
    // FB-51 (N1209-06): a blend shows its rows ("50% HDPE, 50% LDPE"), never the blend choice alone.
    const resinLists = await listValueList(db, 'resin', { activeOnly: false });
    const resin =
      resinBlendText(
        f.resinBlend,
        (code) => resinLists.find((v) => v.code === code)?.label ?? code,
      ) ?? (await label('resin', q.resin, f.resinGrade));
    facts.push({
      key: 'resin',
      label: 'Resin',
      value: [...new Set([resin, f.resinCustomerSpecified ? f.resinGrade : null])]
        .filter(Boolean)
        .join(' · '),
    });
  }
  // FB-12 (F-073): the market and the sub-market that sets the strategic-fit score.
  const market = await marketPathLabel(db, q.market, q.subMarket);
  if (market) facts.push({ key: 'market', label: 'Market', value: market });
  const neck = neckSummary({
    diameter: await label('neck_diameter', f.neckDiameter, f.neckDiameterCustom),
    finish: await label('neck_finish_type', f.neckFinishType, f.neckFinishTypeCustom),
    feature: await label('neck_special_feature', f.neckSpecialFeature, f.neckSpecialFeatureCustom),
  });
  if (neck) facts.push({ key: 'neck', label: 'Neck', value: neck });
  const pcr = await label('pcr_level', f.pcrLevel, f.pcrLevelOther);
  if (pcr) facts.push({ key: 'pcr', label: 'PCR', value: pcr });
  const color = await label('color_type', f.colorType, f.colorDescription);
  // FB-48 (N1209-01): whether a colorant is added. "No" only when no colour is held (an item from before
  // FB-48 that keeps its colour was never asked).
  if (f.colorAdded || !color) {
    facts.push({
      key: 'color_added',
      label: 'Colour added to the resin',
      value: f.colorAdded ? 'Yes' : 'No',
    });
  }
  if (color) facts.push({ key: 'color', label: 'Color', value: color });
  // FB-48 (N1209-03): the KAM's like item, read-only (Engineering may record a closer one).
  facts.push({ key: 'like_item', label: 'Like item (from the KAM)', value: f.likeItemRef ?? '–' });
  // FB-59 (N1210-20): "Customer accepts several" is not a pack-out: say what the KAM listed, so the
  // pack-out card can ask Engineering to choose the one it will quote. Only for that choice.
  if (q.packagingType) {
    const packaging = (await listValueList(db, 'packaging_type', { activeOnly: false })).find(
      (v) => v.code === q.packagingType,
    );
    if (flexiblePackagingCodes(packaging ? [packaging] : []).length > 0) {
      facts.push({
        key: FLEXIBLE_PACK_OUT_FACT_KEY,
        label: 'Pack-out (from the KAM)',
        value: `${packaging!.label}: ${q.packagingNotes?.trim() || 'no ways listed'}`,
      });
    }
  }
  // FB-09: the additive pick, with the customer-specified additive (the note) for "Other".
  const additive = [
    ...new Set([await label('additive', f.additive, f.additives), f.additives].filter(Boolean)),
  ].join(' · ');
  if (additive) facts.push({ key: 'additives', label: 'Additives', value: additive });
  if (f.quoteVariantsNote) {
    facts.push({ key: 'variants', label: 'Variants requested', value: f.quoteVariantsNote });
  }
  // FB-34 (N1201-02): who the product is for, and the distributor or filler, when the KAM said.
  if (f.endUserName) facts.push({ key: 'end_user', label: 'End user', value: f.endUserName });
  if (f.distributorOrFillerName) {
    facts.push({
      key: 'distributor_or_filler',
      label: 'Distributor or filler',
      value: f.distributorOrFillerName,
    });
  }
  // FB-15 (W13-03): what an "Other" product family, component or decoration is.
  if (f.productFamilyOther) {
    facts.push({
      key: 'product_family_other',
      label: 'Product family (Other)',
      value: f.productFamilyOther,
    });
  }
  if (f.componentOther) {
    facts.push({ key: 'component_other', label: 'Other component', value: f.componentOther });
  }
  // FB-24 (N17-02): every decoration type picked ("Other" shows its description).
  const decorations = (
    await Promise.all(
      f.decorationTypes.map((c) => label('decoration_type', c, f.decorationTypeOther)),
    )
  ).filter(Boolean);
  if (decorations.length > 0) {
    facts.push({ key: 'decoration_types', label: 'Decoration', value: decorations.join(', ') });
  }
  if (f.decorationTypeOther) {
    facts.push({
      key: 'decoration_type_other',
      label: 'Decoration (Other)',
      value: f.decorationTypeOther,
    });
  }
  return facts;
}

/** The label of each stored code on the review, retired entries included (the pickers list active ones only). */
async function selectedLabels(
  db: DbOrTx,
  eng:
    | { processType: string | null; machineType: string | null; plantCode: string | null }
    | undefined,
): Promise<EngineeringDetail['selectedLabels']> {
  const label = async (
    list: 'process_type' | 'machine_type' | 'plant',
    code: string | null | undefined,
  ) =>
    code
      ? ((await listValueList(db, list, { activeOnly: false })).find((v) => v.code === code)
          ?.label ?? code)
      : null;
  const [processType, machineType, plantCode] = await Promise.all([
    label('process_type', eng?.processType),
    label('machine_type', eng?.machineType),
    label('plant', eng?.plantCode),
  ]);
  return { processType, machineType, plantCode };
}

type ReviewRow = NonNullable<Awaited<ReturnType<typeof getEngReview>>>;
type CapacityRowWithName = Awaited<ReturnType<typeof listCapacityEvidenceWithNames>>[number];

/** The review fields and capacity rows as the tab shows them, commercial numbers redacted by role. */
function visibleReview(
  actor: Actor,
  eng: ReviewRow | undefined,
  capacity: readonly CapacityRowWithName[],
  basis: CapacityBasis,
  /** FB-23: the item's cost lines and what the calculations need. */
  cost: { rows: readonly CostLineRow[]; ctx: CostEstimateContext },
): {
  review: EngineeringDetail['review'];
  capacityEvidence: EngineeringDetail['capacityEvidence'];
} {
  const visible = redact(
    {
      review: {
        processType: eng?.processType ?? null,
        machineType: eng?.machineType ?? null,
        plantCode: eng?.plantCode ?? null,
        cavitation: eng?.cavitation ?? null,
        cycleTimeS: eng?.cycleTimeS ?? null,
        toolingNotes: eng?.toolingNotes ?? null,
        machinePlatform: eng?.machinePlatform ?? null,
        downstreamEquipmentNotes: eng?.downstreamEquipmentNotes ?? null,
        prelimCapitalUsd: eng?.prelimCapitalUsd ?? null,
        technicalConceptNotes: eng?.technicalConceptNotes ?? null,
        equipmentBomNotes: eng?.equipmentBomNotes ?? null,
        supplyChainNotes: eng?.supplyChainNotes ?? null,
        twoStep: eng?.twoStep ?? false,
        preformPlantCode: eng?.preformPlantCode ?? null,
        blowPlantCode: eng?.blowPlantCode ?? null,
        preformNumber: eng?.preformNumber ?? null,
        twoStepFreightNote: eng?.twoStepFreightNote ?? null,
        unitsPerBag: eng?.unitsPerBag ?? null,
        unitsPerTray: eng?.unitsPerTray ?? null,
        unitsPerCase: eng?.unitsPerCase ?? null,
        unitsPerPallet: eng?.unitsPerPallet ?? null,
        // FB-23 (N18-03 to N18-10, D4, D5)
        moldLeadTime: eng?.moldLeadTime ?? null,
        packersPerLine: eng?.packersPerLine ?? null,
        operatorsPerLine: eng?.operatorsPerLine ?? null,
        packMethod: eng?.packMethod ?? null,
        packContainerItemNo: eng?.packContainerItemNo ?? null,
        packContainerDescription: eng?.packContainerDescription ?? null,
        containersPerLayer: eng?.containersPerLayer ?? null,
        layersPerPallet: eng?.layersPerPallet ?? null,
        palletBuildHeight: eng?.palletBuildHeight ?? null,
        palletType: eng?.palletType ?? null,
        palletsPerTrailer: eng?.palletsPerTrailer ?? null,
        specialPackagingNote: eng?.specialPackagingNote ?? null,
        returnableDunnageDescription: eng?.returnableDunnageDescription ?? null,
        returnableDunnageCostUsd: eng?.returnableDunnageCostUsd ?? null,
        toolingMarkupPct: eng?.toolingMarkupPct ?? null,
        // FB-46 (N1208-02, N1208-06): not commercial; every reader of the tab sees them.
        colorLetdownPct: eng?.colorLetdownPct ?? null,
        likeItemNote: eng?.likeItemNote ?? null,
        ...costEstimateView(eng, cost.rows, cost.ctx),
        updatedAt: iso(eng?.updatedAt),
      },
      capacityEvidence: capacity.map(({ row, analystName }) => ({
        id: row.id,
        site: row.site,
        lineAsset: row.lineAsset,
        assumedEffectivenessPct: row.assumedEffectivenessPct,
        cycleTimeS: row.cycleTimeS,
        utilizationBeforePct: row.utilizationBeforePct,
        allocatedAnnualVolume: row.allocatedAnnualVolume,
        scheduledRunDaysPerYear: row.scheduledRunDaysPerYear,
        utilizationAfterPct: row.utilizationAfterPct,
        analysisDate: row.analysisDate,
        analystId: row.analystId,
        analystName: analystName ?? null,
        notes: row.notes,
      })),
    },
    actor,
  );
  return {
    // FB-42 (N1204-11): the redaction drops the cost totals subtree for Finance; the contract keeps the
    // key (null), as for an item with no cost lines.
    review: { ...visible.review, costTotals: visible.review.costTotals ?? null },
    capacityEvidence: visible.capacityEvidence.map((row) => ({
      ...row,
      utilizationLevel:
        typeof row.utilizationAfterPct === 'number'
          ? utilizationLevel(row.utilizationAfterPct, basis)
          : null,
    })),
  };
}

/**
 * FB-19: what each item still needs before the engineer can submit to the lead: the submission rules
 * that read an item's facts, checked against that item (with its own "capital needed"). FB-43 (N1204-18):
 * not a quote's requirement checked against the items (`ruleIsQuoteOnce`, the equipment BOM): that is
 * listed once, for the quote, never in an item's count.
 */
function itemToDo(
  state: QuoteState,
  workflow: LockConfig,
  aboveUsd: number,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const items = quoteItemFacts(state.fields);
  const config = workflow as Partial<WorkflowConfig>;
  if (!items || !config.gates || !config.outcomes) return out;
  const rules = submissionRules('engineering', config as WorkflowConfig);
  const keys = itemFactKeys(items);
  const perItem = rules.filter((r) => ruleIsPerItem(r, keys) && !ruleIsQuoteOnce(r, keys));
  for (const item of items) {
    const view = {
      ...itemView(state.fields, item),
      eng_capital_needed: engCapitalNeeded(item.prelim_capital_usd, aboveUsd),
    };
    out.set(
      String(item.quote_item_id),
      evaluateRules(perItem, view).map((e) => e.message),
    );
  }
  return out;
}

/**
 * The quote's Engineering tab: assignment, acceptance, review fields and capacity evidence, with the
 * commercial numbers (prelim capital, capacity figures) stripped by the domain's `redact` for roles
 * without `quote.read.commercialFields` (architecture §3.3). Every quote reader gets it read-only;
 * `canEdit` / `canAccept` / `canAssign` say what the caller may change.
 *
 * FB-19 (W13-32 to W13-34): each item has its own solution and capacity rows (`items`); the assignment,
 * the acceptance, the lead review and the capacity sign-off are the quote's (on item 1's review row).
 * The top-level review fields are item 1's.
 */
export async function engineeringView(
  db: DbOrTx,
  actor: Actor,
  settings: EngQueueSettings,
  q: Quote,
  state: QuoteState,
  /** FB-01 (F-001): the workflow config the section lock reads. */
  workflow: LockConfig,
): Promise<EngineeringDetail> {
  const [
    eng,
    items,
    reviews,
    capacity,
    basis,
    processMap,
    aboveUsd,
    costRows,
    costCtx,
    minEvidence,
  ] = await Promise.all([
    getEngReview(db, q.id),
    listQuoteItems(db, q.id),
    listEngReviews(db, q.id),
    listCapacityEvidenceWithNames(db, q.id),
    loadCapacityBasis(db),
    loadMachineTypeProcessMap(db),
    loadCapitalNeededAboveUsd(db),
    listEngCostLines(db, q.id),
    loadCostEstimateContext(db, q.id),
    loadCapacitySignoffMinEvidence(db),
  ]);
  const people = await listUsersByIds(
    db,
    [q.assignedEngineerId, q.assignedSchedulerId, eng?.acceptedBy, eng?.capacitySignoffBy].filter(
      (id): id is string => !!id,
    ),
  );
  const name = (id: string | null | undefined) =>
    (id && people.find((p) => p.id === id)?.displayName) ?? null;
  const toDo = itemToDo(state, workflow, aboveUsd);

  const itemViews = await Promise.all(
    items.map(async (item) => {
      const review = reviews.find((r) => r.quoteItemId === item.id);
      const rows = capacity.filter(({ row }) => row.quoteItemId === item.id);
      const visible = visibleReview(actor, review, rows, basis, {
        rows: costRows.filter((r) => r.quoteItemId === item.id),
        ctx: costCtx,
      });
      const single = items.length === 1;
      const volume = (single ? q.estAnnualVolume : item.estAnnualVolume) ?? null;
      return {
        id: item.id,
        itemNo: item.itemNo,
        label: item.label,
        name: itemName(item.itemNo, item.label),
        containerSize: item.containerSize,
        review: visible.review,
        capacityEvidence: visible.capacityEvidence,
        annualVolume: volume,
        allocationWarning:
          allocationCheck(
            rows.map(({ row }) => ({ allocatedAnnualVolume: row.allocatedAnnualVolume })),
            volume,
          )?.message ?? null,
        selectedLabels: await selectedLabels(db, review),
        // A one-item quote is its item (the quote mirrors it), so its facts are read as they always were.
        productFacts: await productFacts(db, single ? q : quoteWithItem(q, item)),
        processPairLegacy: !pairFitsMap(processMap, {
          processType: review?.processType ?? null,
          machineType: review?.machineType ?? null,
        }),
        toDo: toDo.get(item.id) ?? [],
      } satisfies EngItemView;
    }),
  );
  // Item 1 (or, for a quote with no item yet, the quote's own columns) fills the top-level fields.
  const first = itemViews[0];
  const legacy = first
    ? null
    : {
        visible: visibleReview(actor, eng, capacity, basis, { rows: [], ctx: costCtx }),
        labels: await selectedLabels(db, eng),
        facts: await productFacts(db, q),
      };

  const inQueue = q.stageKey === ENG_QUEUE_STAGE_KEY && q.status !== 'closed';
  const canAssign = inQueue && canAssignEngQueue(actor, settings, state);
  // FB-06 (F-062): the suggestion is only for people who can assign (they see the engineers anyway).
  const suggestedEngineer = canAssign
    ? suggestedEngineerFor(
        await loadAssignmentRules(db),
        await listAssignableEngineers(db, ASSIGNABLE_ROLES, ENG_QUEUE_STAGE_KEY),
        { processType: eng?.processType ?? null, resin: q.resin ?? null },
      )
    : null;
  return {
    inQueue,
    assignedEngineerId: q.assignedEngineerId,
    assignedEngineerName: name(q.assignedEngineerId),
    assignedAt: iso(q.assignedAt),
    // FB-16 (W13-15): the production scheduler, the second assignee (the capacity part).
    assignedSchedulerId: q.assignedSchedulerId,
    assignedSchedulerName: name(q.assignedSchedulerId),
    assignedSchedulerAt: iso(q.assignedSchedulerAt),
    acceptedAt: iso(eng?.acceptedAt),
    acceptedByName: name(eng?.acceptedBy),
    review: first ? first.review : legacy!.visible.review,
    capacityEvidence: first ? first.capacityEvidence : legacy!.visible.capacityEvidence,
    quoteAnnualVolume: first ? first.annualVolume : (q.estAnnualVolume ?? null),
    capacityBasis: basis satisfies CapacityBasisDto,
    allocationWarning: first
      ? first.allocationWarning
      : (allocationCheck(
          capacity.map(({ row }) => ({ allocatedAnnualVolume: row.allocatedAnnualVolume })),
          q.estAnnualVolume,
        )?.message ?? null),
    productFacts: first ? first.productFacts : legacy!.facts,
    selectedLabels: first ? first.selectedLabels : legacy!.labels,
    capacitySignoff: {
      status: (eng?.capacitySignoffStatus as 'approved' | 'blocked' | null | undefined) ?? null,
      byName: name(eng?.capacitySignoffBy),
      at: iso(eng?.capacitySignoffAt),
      note: eng?.capacitySignoffNote ?? null,
    },
    canSignOffCapacity:
      inQueue &&
      can(actor, 'capacity.signoff', state) &&
      !sectionLock('engineering', workflow, state).locked,
    // FB-44 (N1204-27): the same check the sign-off route runs (counts only: no figure is read).
    capacityApproveBlockedReason: capacityEvidenceShortText(
      itemEvidenceCounts(
        items,
        capacity.map(({ row }) => row),
      ),
      minEvidence,
    ),
    // FB-16: the capacity rows have their own permission (capacity.edit); the solution keeps engReview.edit.
    canEditCapacity: canEditCapacity(actor, state, workflow),
    // FB-16 (W13-12): an old quote whose stored process does not fit what its machine type derives.
    processPairLegacy: first
      ? first.processPairLegacy
      : !pairFitsMap(processMap, {
          processType: eng?.processType ?? null,
          machineType: eng?.machineType ?? null,
        }),
    commercialRedacted: !canSeeCommercialFields(actor),
    canEdit: canEditEngReview(actor, state, workflow),
    lock: await sectionLockView(db, workflow, 'engineering', state),
    canAccept: planAccept(actor, state, eng?.acceptedAt ?? null).ok,
    canAssign,
    leadReview: await leadReviewView(db, actor, 'engineering', q, state),
    equipmentBom: await equipmentBomView(db, actor, q, state, workflow),
    suggestedEngineer,
    items: itemViews,
    // FB-23: the quote's totals (the sum over items). FB-42 (N1204-11): null for Finance, which the
    // redaction strips them for (rule 2's exception); every other role sees them.
    costTotals:
      redact(
        { costTotals: sumCostTotals(itemViews.map((v) => v.review.costTotals ?? null)) },
        actor,
      ).costTotals ?? null,
    returnableDunnage: q.returnableDunnage,
  };
}
