import { describe, expect, it } from 'vitest';

import {
  COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_SEED,
  ERF_COSTING_TEMPLATE_SEED,
  MODEL_SUMMARY_TEMPLATES_SEED,
  cellsToKeep,
  columnIndex,
  columnLetter,
  costingColumnWarning,
  costingVariants,
  extractModelSummary,
  activeMapsSource,
  isBulkReadAgainCandidate,
  parseCostingColumnFirstChoiceAfterG3,
  parseModelSummaryTemplates,
  planCostingColumnChoice,
  planReadAgain,
  readOnlyAdds,
  readVariants,
  resolveCostingColumns,
  type CellReading,
  type ReadFigure,
  type CostingVariant,
  type ModelSummaryTemplate,
  type WorkbookSnapshot,
} from './index';
import {
  OFFER_LETTER_TEMPLATE_SEED,
  evaluateOfferReadiness,
  offerItemPrices,
  readKeepsOfferLetter,
  summaryProblem,
  type OfferCostingField,
  type OfferFacts,
  type OfferSettings,
} from '../offer-letter';
import { makeActor, makeQuote } from '../test-utils';
import { asUserId } from '../types/ids';
import { ROLES, type Role } from '../types/roles';

/**
 * FB-40 (N1204-01): the costing workbook's variant columns, "Read the workbook again", and each item's
 * costing column. Synthetic workbooks only: every label, name and figure here is invented.
 */

const n = (value: number, formula = true): CellReading => ({ kind: 'number', value, formula });
const t = (value: string): CellReading => ({ kind: 'text', value, formula: false });

function snap(sheets: Record<string, Record<string, CellReading>>): WorkbookSnapshot {
  return {
    sheetNames: Object.keys(sheets),
    definedNames: [],
    cells: new Map(Object.entries(sheets).map(([s, c]) => [s, new Map(Object.entries(c))])),
  };
}

/** A pre-makeover-shaped `Summary`: labels in column A, variants B.. with a label in row 4. */
function erfSummary(labels: string[]): Record<string, CellReading> {
  const cells: Record<string, CellReading> = {
    A4: t('Variant'),
    A5: t('Synthetic Customer Ltd'),
    A13: t('Total'),
    A15: t('Revenue'),
    A18: t('CM%'),
  };
  labels.forEach((label, i) => {
    const col = columnLetter(columnIndex('B') + i);
    cells[`${col}4`] = t(label);
    cells[`${col}5`] = t('Synthetic Customer Ltd');
    cells[`${col}13`] = n(50 + i);
    cells[`${col}16`] = n(80 + i);
    cells[`${col}18`] = n(0.2);
    cells[`${col}22`] = n(100_000);
  });
  return cells;
}

const erfWorkbook = (labels: string[]) =>
  snap({ Summary: erfSummary(labels), 'ECE SUMMARY': { C2: t('ECE SUMMARY') } });

describe('FB-40 variant config', () => {
  const base = () => JSON.parse(JSON.stringify(ERF_COSTING_TEMPLATE_SEED)) as ModelSummaryTemplate;

  it('accepts the seed: Summary B to P, label row 4, four fields, piece price per 1,000', () => {
    const [m] = parseModelSummaryTemplates([ERF_COSTING_TEMPLATE_SEED]);
    expect(m!.variants).toMatchObject({ firstCol: 'B', lastCol: 'P', labelRow: 4 });
    expect(m!.variants!.fields.map((f) => [f.key, f.row, f.unit])).toEqual([
      ['offer_piece_price', 16, 'usd_per_1000'],
      ['unit_cost', 13, 'usd'],
      ['contribution_margin_pct', 18, 'percent'],
      ['annual_volume', 22, 'units'],
    ]);
  });

  it('refuses a reversed or too wide span, duplicate keys and a field on the label row', () => {
    const reversed = base();
    reversed.variants!.firstCol = 'P';
    reversed.variants!.lastCol = 'B';
    expect(() => parseModelSummaryTemplates([reversed])).toThrow();
    const wide = base();
    wide.variants!.lastCol = 'BZ';
    expect(() => parseModelSummaryTemplates([wide])).toThrow();
    const dup = base();
    dup.variants!.fields = [dup.variants!.fields[0]!, dup.variants!.fields[0]!];
    expect(() => parseModelSummaryTemplates([dup])).toThrow();
    const onLabel = base();
    onLabel.variants!.fields[1]!.row = 4;
    expect(() => parseModelSummaryTemplates([onLabel])).toThrow();
  });

  it('refuses the piece price in a unit the offer letter cannot read', () => {
    const bad = base();
    bad.variants!.fields[0]!.unit = 'percent';
    expect(() => parseModelSummaryTemplates([bad])).toThrow();
  });
});

describe('FB-40 variant extraction', () => {
  it('reads each column from B, stopping at the first empty label', () => {
    const s = erfWorkbook(['Alpha 8 oz', 'Beta 12 oz', 'Gamma 16 oz']);
    const fields = readVariants(s, ERF_COSTING_TEMPLATE_SEED.variants!);
    expect([...new Set(fields.map((f) => f.variantCol))]).toEqual(['B', 'C', 'D']);
    expect(fields.find((f) => f.variantCol === 'C' && f.key === 'offer_piece_price')).toMatchObject(
      { variantLabel: 'Beta 12 oz', number: 81, unit: 'usd_per_1000', ref: 'C16' },
    );
  });

  it('stops at a gap even when later columns have labels', () => {
    const cells = erfSummary(['Alpha', 'Beta']);
    cells.E4 = t('Orphan');
    cells.E16 = n(99);
    const s = snap({ Summary: cells, 'ECE SUMMARY': { C2: t('ECE SUMMARY') } });
    const cols = new Set(
      readVariants(s, ERF_COSTING_TEMPLATE_SEED.variants!).map((f) => f.variantCol),
    );
    expect([...cols]).toEqual(['B', 'C']);
  });

  it('reads all fifteen columns B to P and no further', () => {
    const labels = Array.from({ length: 17 }, (_, i) => `Variant ${i + 1}`);
    const fields = readVariants(erfWorkbook(labels), ERF_COSTING_TEMPLATE_SEED.variants!);
    const cols = [...new Set(fields.map((f) => f.variantCol))];
    expect(cols).toHaveLength(15);
    expect(cols.at(-1)).toBe('P');
  });

  it('never keeps row 5 (the customer name) or any row the map does not name', () => {
    const keep = cellsToKeep(MODEL_SUMMARY_TEMPLATES_SEED, 'cost_model', []);
    expect(keep('Summary', 'B4')).toBe(true);
    expect(keep('Summary', 'B16')).toBe(true);
    expect(keep('Summary', 'P22')).toBe(true);
    expect(keep('Summary', 'A13')).toBe(true);
    for (const ref of ['A5', 'B5', 'P5', 'B1', 'B2', 'B3', 'Q16', 'B17']) {
      expect(keep('Summary', ref), ref).toBe(false);
    }
    expect(keep('Other sheet', 'B16')).toBe(false);
  });

  it('a recognised workbook gives the variant fields with the map fields; complete', () => {
    const r = extractModelSummary(
      erfWorkbook(['Alpha', 'Beta']),
      MODEL_SUMMARY_TEMPLATES_SEED,
      'cost_model',
    );
    expect(r.templateId).toBe('erf_costing_pre_makeover');
    const variants = costingVariants(r.fields);
    expect(variants.map((v) => [v.col, v.label, v.piecePrice?.number])).toEqual([
      ['B', 'Alpha', 80],
      ['C', 'Beta', 81],
    ]);
    // Nothing read from row 5.
    expect(r.fields.some((f) => /^[A-Z]+5$/.test(f.ref) && f.sheet === 'Summary')).toBe(false);
    expect(JSON.stringify(r.fields)).not.toContain('Synthetic Customer Ltd');
  });
});

const variant = (col: string, price = 80): CostingVariant => ({
  col,
  label: `Variant ${col}`,
  piecePrice: { state: 'ok', number: price, unit: 'usd_per_1000' },
});

describe('FB-40 costing column per item', () => {
  const two = [{ itemNo: 1 }, { itemNo: 2 }];

  it('no variants: null (the map’s own fields price the items)', () => {
    expect(resolveCostingColumns(two, [], [])).toBeNull();
  });

  it('one variant: every item takes it, nothing to choose', () => {
    expect(resolveCostingColumns(two, [variant('B')], [])).toEqual([
      { itemNo: 1, col: 'B', status: 'default', staleCol: null },
      { itemNo: 2, col: 'B', status: 'default', staleCol: null },
    ]);
  });

  it('one item: column B by default', () => {
    expect(resolveCostingColumns([{ itemNo: 1 }], [variant('B'), variant('C')], [])).toEqual([
      { itemNo: 1, col: 'B', status: 'default', staleCol: null },
    ]);
  });

  it('two items and two variants: every item needs a choice', () => {
    const cols = resolveCostingColumns(
      two,
      [variant('B'), variant('C')],
      [{ itemNo: 2, col: 'C' }],
    );
    expect(cols).toEqual([
      { itemNo: 1, col: null, status: 'missing', staleCol: null },
      { itemNo: 2, col: 'C', status: 'chosen', staleCol: null },
    ]);
    expect(costingColumnWarning(cols, 2)).toBe(
      'The offer letter will need a costing column for Item 1.',
    );
  });

  it('a new costing version keeps a choice whose column still exists and asks again otherwise', () => {
    const cols = resolveCostingColumns(
      two,
      [variant('B'), variant('C')],
      [
        { itemNo: 1, col: 'B' },
        { itemNo: 2, col: 'F' },
      ],
    );
    expect(cols).toEqual([
      { itemNo: 1, col: 'B', status: 'chosen', staleCol: null },
      { itemNo: 2, col: null, status: 'missing', staleCol: 'F' },
    ]);
    // A one-item quote whose chosen column left is asked again too (never silently column B).
    expect(
      resolveCostingColumns(
        [{ itemNo: 1 }],
        [variant('B'), variant('C')],
        [{ itemNo: 1, col: 'F' }],
      ),
    ).toEqual([{ itemNo: 1, col: null, status: 'missing', staleCol: 'F' }]);
  });

  it('the warning names every missing item, and is null when none is missing', () => {
    const cols = resolveCostingColumns(
      [{ itemNo: 1 }, { itemNo: 2 }, { itemNo: 3 }],
      [variant('B'), variant('C')],
      [],
    );
    expect(costingColumnWarning(cols, 3)).toBe(
      'The offer letter will need a costing column for Item 1, Item 2 and Item 3.',
    );
    expect(costingColumnWarning(null, 2)).toBeNull();
  });

  it('the after-G3 setting is seeded on and parses only booleans', () => {
    expect(COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_SEED).toBe(true);
    expect(parseCostingColumnFirstChoiceAfterG3(undefined)).toBe(true);
    expect(parseCostingColumnFirstChoiceAfterG3(false)).toBe(false);
    expect(() => parseCostingColumnFirstChoiceAfterG3('yes')).toThrow();
  });
});

describe('FB-40 who chooses the costing column, and when', () => {
  const PRICER = asUserId('user-pricer');
  const ctx = { firstChoiceAfterG3: true, itemHasColumn: false, offerLetterGenerated: false };
  const quoting = makeQuote('QUOTING', { assignedPricerId: PRICER });
  const finalReview = makeQuote('FINAL_REVIEW', { assignedPricerId: PRICER });

  it('in Quoting: Pricing, the pricing lead and Admin; every other role is refused', () => {
    for (const role of ROLES) {
      const plan = planCostingColumnChoice(makeActor(role), quoting, ctx);
      const allowed = (['Pricing', 'PricingLead', 'Admin'] as Role[]).includes(role);
      expect(plan.ok, role).toBe(allowed);
      if (!plan.ok) expect(plan.error.code, role).toBe('NOT_PERMITTED');
      else expect(plan.afterG3).toBe(false);
    }
  });

  it('in Quoting: not the pricer while their part is with the lead; the lead still may', () => {
    const submitted = makeQuote('QUOTING', {
      assignedPricerId: PRICER,
      pricingSubmittedAt: new Date('2026-12-01T00:00:00Z'),
    });
    const pricer = planCostingColumnChoice(
      makeActor('Pricing', { userId: PRICER }),
      submitted,
      ctx,
    );
    expect(pricer.ok).toBe(false);
    if (!pricer.ok) expect(pricer.error.code).toBe('LOCKED_FOR_REVIEW');
    expect(planCostingColumnChoice(makeActor('PricingLead'), submitted, ctx).ok).toBe(true);
  });

  it('after G3: only the pricing lead fills a missing first choice; Pricing and Admin are refused', () => {
    for (const stage of ['FINAL_REVIEW', 'CUSTOMER_DECISION']) {
      const q = makeQuote(stage);
      const lead = planCostingColumnChoice(makeActor('PricingLead'), q, ctx);
      expect(lead).toEqual({ ok: true, afterG3: true });
      for (const role of ['Pricing', 'Admin'] as Role[]) {
        const plan = planCostingColumnChoice(makeActor(role), q, ctx);
        expect(plan.ok, `${stage} ${role}`).toBe(false);
        if (!plan.ok) {
          expect(plan.error.code).toBe('AFTER_PRICE_APPROVAL');
          expect(plan.error.message).toContain('sent back to Quoting');
        }
      }
    }
  });

  it('after G3: changing a column G3 approved is refused, the lead and Admin included', () => {
    const approved = { ...ctx, itemHasColumn: true };
    const lead = planCostingColumnChoice(makeActor('PricingLead'), finalReview, approved);
    expect(lead.ok).toBe(false);
    if (!lead.ok) expect(lead.error.code).toBe('APPROVED_CHOICE');
    const admin = planCostingColumnChoice(makeActor('Admin'), finalReview, approved);
    expect(admin.ok).toBe(false);
  });

  it('after G3 with the setting off: nothing is accepted', () => {
    const plan = planCostingColumnChoice(makeActor('PricingLead'), finalReview, {
      ...ctx,
      firstChoiceAfterG3: false,
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.error.code).toBe('AFTER_PRICE_APPROVAL');
  });

  it('after the offer letter is generated: refused', () => {
    const plan = planCostingColumnChoice(makeActor('PricingLead'), makeQuote('CUSTOMER_DECISION'), {
      ...ctx,
      offerLetterGenerated: true,
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.error.code).toBe('OFFER_RELEASED');
  });

  it('any other stage, or a closed quote: refused', () => {
    const eng = planCostingColumnChoice(makeActor('PricingLead'), makeQuote('ENG_REVIEW'), ctx);
    expect(eng.ok).toBe(false);
    if (!eng.ok) expect(eng.error.code).toBe('WRONG_STAGE');
    const closed = planCostingColumnChoice(
      makeActor('PricingLead'),
      makeQuote('QUOTING', { status: 'closed' }),
      ctx,
    );
    expect(closed.ok).toBe(false);
  });
});

describe('FB-40 read the workbook again', () => {
  const quoting = makeQuote('QUOTING');

  it('whoever may upload the kind, plus Admin', () => {
    const costing = (role: Role) =>
      planReadAgain(makeActor(role), 'cost_model', quoting, { status: 'not_configured' }).ok;
    expect(ROLES.filter(costing).sort()).toEqual(['Admin', 'Pricing', 'PricingLead']);
    const payback = (role: Role) =>
      planReadAgain(makeActor(role), 'roi_model', quoting, { status: 'unavailable' }).ok;
    expect(ROLES.filter(payback).sort()).toEqual(['Admin', 'Finance', 'PricingLead']);
  });

  it('in Quoting: any status; after Pricing approval only a version the maps could not read', () => {
    const late = makeQuote('CUSTOMER_DECISION');
    const code = (
      role: Role,
      quote: ReturnType<typeof makeQuote>,
      current: Parameters<typeof planReadAgain>[3],
    ) => {
      const plan = planReadAgain(makeActor(role), 'cost_model', quote, current);
      return plan.ok ? 'ok' : plan.error.code;
    };
    for (const status of ['complete', 'partial', 'unavailable', 'not_configured'] as const) {
      expect(code('Pricing', quoting, { status, reason: null }), status).toBe('ok');
    }
    for (const role of ['Pricing', 'PricingLead', 'Admin'] as Role[]) {
      expect(code(role, late, { status: 'none' }), role).toBe('ok');
      expect(code(role, late, { status: 'not_configured', reason: null }), role).toBe('ok');
      expect(code(role, late, { status: 'unavailable', reason: 'not_recognised' }), role).toBe(
        'ok',
      );
      // Figures the approvers saw, or a file problem: a send-back, as a new upload would need.
      expect(code(role, late, { status: 'complete', reason: null }), role).toBe('SECTION_LOCKED');
      expect(code(role, late, { status: 'partial', reason: null }), role).toBe('SECTION_LOCKED');
      expect(code(role, late, { status: 'unavailable', reason: 'unreadable' }), role).toBe(
        'SECTION_LOCKED',
      );
    }
  });

  it('never looser than the upload: a closed quote, and the lead-review lock in Quoting', () => {
    const closed = makeQuote('QUOTING', { status: 'closed' });
    for (const role of ['Pricing', 'PricingLead', 'Admin'] as Role[]) {
      const plan = planReadAgain(makeActor(role), 'cost_model', closed, {
        status: 'not_configured',
      });
      expect(plan.ok ? 'ok' : plan.error.code, role).toBe('QUOTE_CLOSED');
    }
    const submitted = makeQuote('QUOTING', { pricingSubmittedAt: new Date('2026-12-04T15:00Z') });
    const pricer = planReadAgain(makeActor('Pricing'), 'cost_model', submitted, {
      status: 'not_configured',
    });
    expect(pricer.ok ? 'ok' : pricer.error.code).toBe('LOCKED_FOR_REVIEW');
    expect(
      planReadAgain(makeActor('PricingLead'), 'cost_model', submitted, { status: 'not_configured' })
        .ok,
    ).toBe(true);
    // The lock is the pricer's part: Finance's payback model is not locked by it.
    expect(
      planReadAgain(makeActor('Finance'), 'roi_model', submitted, { status: 'not_configured' }).ok,
    ).toBe(true);
  });

  it('the maps a read is made with: null with none active, the same string for the same maps', () => {
    const off = { ...ERF_COSTING_TEMPLATE_SEED, active: false };
    expect(activeMapsSource([off], 'cost_model')).toBeNull();
    expect(activeMapsSource([ERF_COSTING_TEMPLATE_SEED], 'price_table')).toBeNull();
    const a = activeMapsSource([ERF_COSTING_TEMPLATE_SEED], 'cost_model');
    expect(a).not.toBeNull();
    expect(activeMapsSource([off, ERF_COSTING_TEMPLATE_SEED], 'cost_model')).toBe(a);
    const moved = {
      ...ERF_COSTING_TEMPLATE_SEED,
      recognise: { ...ERF_COSTING_TEMPLATE_SEED.recognise, sheet: 'Summary 2' },
    };
    expect(activeMapsSource([moved], 'cost_model')).not.toBe(a);
  });

  it('after Pricing approval, a read costing workbook is read again to add figures when the maps changed', () => {
    const late = makeQuote('CUSTOMER_DECISION');
    for (const role of ['Pricing', 'PricingLead', 'Admin'] as Role[]) {
      for (const status of ['complete', 'partial'] as const) {
        const plan = planReadAgain(makeActor(role), 'cost_model', late, {
          status,
          reason: null,
          mapsChanged: true,
        });
        expect(plan, `${role} ${status}`).toEqual({ ok: true, addsOnly: true });
      }
      // Same maps, a file problem, or another kind: still a send-back.
      const same = planReadAgain(makeActor(role), 'cost_model', late, {
        status: 'complete',
        mapsChanged: false,
      });
      expect(same.ok ? 'ok' : same.error.code).toBe('SECTION_LOCKED');
      const file = planReadAgain(makeActor(role), 'cost_model', late, {
        status: 'unavailable',
        reason: 'unreadable',
        mapsChanged: true,
      });
      expect(file.ok ? 'ok' : file.error.code).toBe('SECTION_LOCKED');
    }
    const payback = planReadAgain(makeActor('Finance'), 'roi_model', late, {
      status: 'complete',
      mapsChanged: true,
    });
    expect(payback.ok ? 'ok' : payback.error.code).toBe('SECTION_LOCKED');
    // In Quoting a read is never limited to additions.
    expect(
      planReadAgain(makeActor('Pricing'), 'cost_model', quoting, {
        status: 'complete',
        mapsChanged: true,
      }),
    ).toEqual({ ok: true });
    // Who may is unchanged, and a closed quote is still refused.
    expect(
      planReadAgain(makeActor('KAM'), 'cost_model', late, { status: 'complete', mapsChanged: true })
        .ok,
    ).toBe(false);
    expect(
      planReadAgain(makeActor('Admin'), 'cost_model', makeQuote('QUOTING', { status: 'closed' }), {
        status: 'complete',
        mapsChanged: true,
      }).ok,
    ).toBe(false);
  });

  it('readOnlyAdds: every earlier figure kept with its value; additions allowed', () => {
    const fig = (
      key: string,
      number: number | null,
      extra: Partial<ReadFigure> = {},
    ): ReadFigure => ({
      key,
      itemNo: null,
      variantCol: null,
      state: 'ok',
      number,
      text: null,
      unit: 'usd',
      date: null,
      ...extra,
    });
    const before = [
      fig('unit_cost', 0.1234567891),
      fig('offer_piece_price', 512.5, { variantCol: 'B' }),
      fig('capital_net_cost', null, { state: 'blank' }),
    ];
    const mold = fig('offer_mold_charge', 43000, { itemNo: 1 });
    // The stored value keeps 10 decimals: the cached value with more is the same figure.
    const reread = [fig('unit_cost', 0.12345678912345), before[1]!, before[2]!, mold];
    expect(readOnlyAdds(before, reread)).toBe(true);
    expect(readOnlyAdds(before, before)).toBe(true);
    expect(readOnlyAdds([], [mold])).toBe(true);
    // Dropped, changed, moved to another column, or a changed state: not only additions.
    expect(readOnlyAdds(before, [before[0]!, before[2]!, mold])).toBe(false);
    expect(readOnlyAdds(before, [fig('unit_cost', 0.2), before[1]!, before[2]!])).toBe(false);
    expect(readOnlyAdds(before, [before[0]!, { ...before[1]!, variantCol: 'C' }, before[2]!])).toBe(
      false,
    );
    expect(readOnlyAdds(before, [before[0]!, before[1]!, fig('capital_net_cost', 5)])).toBe(false);
    // The same number in another unit, or another date, is another figure.
    expect(
      readOnlyAdds(before, [before[0]!, { ...before[1]!, unit: 'usd_per_unit' }, before[2]!]),
    ).toBe(false);
    const dated = fig('quote_date', null, { date: new Date('2026-12-01T00:00:00Z') });
    expect(readOnlyAdds([dated], [dated])).toBe(true);
    expect(readOnlyAdds([dated], [{ ...dated, date: new Date('2026-12-02T00:00:00Z') }])).toBe(
      false,
    );
    // A slot the earlier read did not find held no figure: a map fix may fill it.
    const missing = fig('revenue', null, { state: 'not_found' });
    expect(readOnlyAdds([missing], [fig('revenue', 900)])).toBe(true);
  });

  it('the bulk read picks up not configured and not recognised, nothing else', () => {
    expect(isBulkReadAgainCandidate('not_configured', null)).toBe(true);
    expect(isBulkReadAgainCandidate('unavailable', 'not_recognised')).toBe(true);
    expect(isBulkReadAgainCandidate('unavailable', 'unreadable')).toBe(false);
    expect(isBulkReadAgainCandidate('partial', null)).toBe(false);
    expect(isBulkReadAgainCandidate('complete', null)).toBe(false);
  });
});

// ── The offer letter: each item's price from its column ──────────────────────────────────────────

const APPROVED = new Date('2026-11-10T15:00:00Z');

function variantPrice(col: string, value: number | null): OfferCostingField {
  return {
    key: 'offer_piece_price',
    itemNo: null,
    unit: 'usd_per_1000',
    state: value === null ? 'blank' : 'ok',
    number: value,
    variantCol: col,
    variantLabel: `Variant ${col}`,
  };
}

function offerFacts(
  over: Partial<OfferFacts> = {},
  choices = [] as { itemNo: number; col: string }[],
) {
  const item = (itemNo: number) => ({
    id: `00000000-0000-7000-8000-00000000000${itemNo}`,
    itemNo,
    label: `Item ${itemNo}`,
    containerSize: null,
    standardDescription: 'Round, 38-400',
    plantLabel: 'Plant A',
    annualVolume: 100_000,
    specs: {},
  });
  const facts: OfferFacts = {
    quoteNumber: 'CCQ-2026-00042',
    quoteVersion: 1,
    stageKey: 'CUSTOMER_DECISION',
    stageName: 'Customer Decision',
    onHold: false,
    proposalIssuedAt: APPROVED,
    validityUntil: '2026-12-10',
    approvedAt: APPROVED,
    customerName: 'Synthetic Beverage Co',
    kamName: 'Kim Example',
    toolingFundingModel: 'COMPANY_FUNDED',
    termLabels: {
      paymentTerms: 'Net 30',
      priceBasis: 'FOB plant',
      freight: 'customer pickup',
      toolingFunding: 'Company-funded',
      moldOwnership: null,
    },
    items: [item(1), item(2)],
    summaryVisible: true,
    costing: {
      attachmentId: '00000000-0000-7000-8000-0000000000aa',
      version: 1,
      fileName: 'costing.xlsx',
      uploadedAt: new Date('2026-11-09T12:00:00Z'),
      uploadedByName: 'Pat Pricing',
      status: 'complete',
      reasonText: null,
      fields: [variantPrice('B', 80.5), variantPrice('C', 92.25), variantPrice('D', 101)],
      choices,
    },
    ...over,
  };
  return facts;
}

const offerSettings = (): OfferSettings => ({
  template: OFFER_LETTER_TEMPLATE_SEED,
  wordingApproved: true,
  blockIfCostingChanged: true,
});

describe('FB-40 offer letter prices from the chosen column', () => {
  it('two items, two chosen columns: each item takes its own column, per 1,000 as read', () => {
    const f = offerFacts({}, [
      { itemNo: 1, col: 'C' },
      { itemNo: 2, col: 'D' },
    ]);
    const r = evaluateOfferReadiness(f, offerSettings());
    expect(
      r.blockers.filter((b) => b.code.startsWith('costing') || b.code.includes('price')),
    ).toEqual([]);
    const prices = offerItemPrices(f, offerSettings());
    expect(prices.map((p) => [p.itemNo, p.piecePricePer1000])).toEqual([
      [1, '92.2500'],
      [2, '101.0000'],
    ]);
  });

  it('a missing choice blocks with the plain text, naming the item', () => {
    const f = offerFacts({}, [{ itemNo: 1, col: 'B' }]);
    const r = evaluateOfferReadiness(f, offerSettings());
    const b = r.blockers.find((x) => x.code === 'costing_column_missing');
    expect(b).toMatchObject({
      itemNo: 2,
      fixAt: 'quoting',
      message:
        'The costing column for Item 2 is not chosen. Pricing chooses it on the Quoting tab.',
    });
    expect(r.canGenerate).toBe(false);
  });

  it('a map without variants (an Admin-edited one) behaves as before FB-40: partial blocks the letter', () => {
    const perItem = (itemNo: number, value: number): OfferCostingField => ({
      key: 'offer_piece_price',
      itemNo,
      unit: 'usd_per_1000',
      state: 'ok',
      number: value,
      variantCol: null,
      variantLabel: null,
    });
    const base = offerFacts();
    const plain = (status: 'complete' | 'partial') =>
      offerFacts({
        costing: { ...base.costing!, status, fields: [perItem(1, 80), perItem(2, 90)] },
      });
    const partial = evaluateOfferReadiness(plain('partial'), offerSettings());
    expect(partial.canGenerate).toBe(false);
    expect(partial.blockers.find((b) => b.code === 'summary_not_complete')).toMatchObject({
      fixAt: 'quoting',
    });
    // Complete: priced from each item's own field, with no column to choose.
    const complete = evaluateOfferReadiness(plain('complete'), offerSettings());
    expect(complete.blockers.map((b) => b.code)).not.toContain('summary_not_complete');
    expect(complete.blockers.map((b) => b.code)).not.toContain('costing_column_missing');
    expect(
      offerItemPrices(plain('complete'), offerSettings()).map((x) => x.piecePricePer1000),
    ).toEqual(['80.0000', '90.0000']);
  });

  it('with variant columns a partial summary is checked per item: only a blank chosen column blocks', () => {
    const base = offerFacts();
    const f = offerFacts({
      costing: {
        ...base.costing!,
        status: 'partial',
        fields: [variantPrice('B', 80.5), variantPrice('C', null)],
        choices: [
          { itemNo: 1, col: 'B' },
          { itemNo: 2, col: 'C' },
        ],
      },
    });
    const r = evaluateOfferReadiness(f, offerSettings());
    expect(r.blockers.map((b) => b.code)).not.toContain('summary_not_complete');
    expect(r.blockers.some((b) => b.itemNo === 2)).toBe(true);
    expect(r.blockers.some((b) => b.itemNo === 1)).toBe(false);
  });

  it('readKeepsOfferLetter: a read after approval may fill an empty Molds, never change the letter', () => {
    const mold = (
      n: number | null,
      state: OfferCostingField['state'] = 'ok',
    ): OfferCostingField => ({
      key: 'offer_mold_charge',
      itemNo: 1,
      unit: 'usd',
      state,
      number: n,
      variantCol: null,
      variantLabel: null,
    });
    const at = (fields: OfferCostingField[], engineering: string | null = null) => {
      const f = offerFacts({ toolingFundingModel: 'CUSTOMER_FUNDED' });
      f.items = [{ ...f.items[0]!, engineeringMoldCharge: engineering }];
      f.costing = { ...f.costing!, fields };
      return f;
    };
    const s = offerSettings();
    const base = [variantPrice('B', 80.5)];
    // Filled where there was none: kept (the blocker it clears was there before).
    expect(readKeepsOfferLetter(at(base), at([...base, mold(43_000)]), s)).toBe(true);
    // Engineering's figure already printed: the workbook may not replace it.
    expect(
      readKeepsOfferLetter(at(base, '1500.00'), at([...base, mold(43_000)], '1500.00'), s),
    ).toBe(false);
    // A zero in the workbook leaves Engineering's figure printed: unchanged, kept.
    expect(readKeepsOfferLetter(at(base, '1500.00'), at([...base, mold(0)], '1500.00'), s)).toBe(
      true,
    );
    // An unusable cell adds a blocker: refused.
    expect(readKeepsOfferLetter(at(base), at([...base, mold(null, 'error')]), s)).toBe(false);
    // A changed piece price: refused.
    expect(readKeepsOfferLetter(at(base), at([variantPrice('B', 81)]), s)).toBe(false);
  });

  it('Molds from the workbook: Customer Funded V23/W23 per item, so a customer-funded letter is not blocked', () => {
    // A synthetic workbook read through the seed map: item 1's size has customer-funded tooling, item 2's not.
    const cells = { ...erfSummary(['Alpha 8 oz', 'Beta 12 oz']), V23: n(43_000), W23: n(0) };
    const read = extractModelSummary(
      snap({ Summary: cells, 'ECE SUMMARY': { C2: t('ECE SUMMARY') } }),
      MODEL_SUMMARY_TEMPLATES_SEED,
      'cost_model',
    );
    expect(read.status).toBe('complete'); // an empty cell is blank, not missing
    const molds = read.fields.filter((f) => f.key === 'offer_mold_charge');
    expect(molds.map((f) => [f.ref, f.itemNo, f.state, f.number])).toEqual([
      ['V23', 1, 'ok', 43_000],
      ['W23', 2, 'ok', 0],
      ['X23', 3, 'blank', null],
    ]);
    const base = offerFacts({}, [
      { itemNo: 1, col: 'B' },
      { itemNo: 2, col: 'C' },
    ]);
    const f = offerFacts({
      toolingFundingModel: 'CUSTOMER_FUNDED',
      costing: { ...base.costing!, fields: read.fields },
    });
    const prices = offerItemPrices(f, offerSettings());
    expect(prices.map((p) => [p.itemNo, p.moldCharge, p.moldChargeSource])).toEqual([
      [1, '43000.0000', 'workbook'],
      [2, null, null],
    ]);
    // Item 1 is priced; item 2 (zero in the workbook, no Engineering lines) still names its gap.
    const r = evaluateOfferReadiness(f, offerSettings());
    expect(
      r.blockers.filter((b) => b.code === 'missing_required_row').map((b) => b.itemNo),
    ).toEqual([2]);
    // With Engineering's customer tooling price on item 2, nothing is missing.
    f.items = [f.items[0]!, { ...f.items[1]!, engineeringMoldCharge: '1500.00' }];
    expect(evaluateOfferReadiness(f, offerSettings()).blockers.map((b) => b.code)).not.toContain(
      'missing_required_row',
    );
  });

  it('a one-item quote takes column B with no choice', () => {
    const f = offerFacts();
    f.items = [f.items[0]!];
    expect(evaluateOfferReadiness(f, offerSettings()).blockers.map((b) => b.code)).not.toContain(
      'costing_column_missing',
    );
    expect(offerItemPrices(f, offerSettings())[0]!.piecePricePer1000).toBe('80.5000');
  });

  it('a per-piece unit is converted to per 1,000', () => {
    const f = offerFacts({}, [
      { itemNo: 1, col: 'B' },
      { itemNo: 2, col: 'C' },
    ]);
    f.costing = {
      ...f.costing!,
      fields: [
        { ...variantPrice('B', 0.0805), unit: 'usd_per_unit' },
        { ...variantPrice('C', 0.09225), unit: 'usd_per_unit' },
      ],
    };
    expect(offerItemPrices(f, offerSettings()).map((p) => p.piecePricePer1000)).toEqual([
      '80.5000',
      '92.2500',
    ]);
  });
});

describe('FB-40 plain blocker texts', () => {
  const hint = { active: true, hint: 'Summary sheet with Total, Revenue and CM%' };

  it('uploaded before the template was switched on: read it again (Quoting)', () => {
    expect(summaryProblem({ status: 'not_configured', reason: null }, hint)).toEqual({
      message:
        'The costing workbook was uploaded before the costing template was switched on. Read the workbook again on the Quoting tab.',
      fixAt: 'quoting',
    });
  });

  it('no template switched on: an Admin', () => {
    expect(
      summaryProblem({ status: 'not_configured', reason: null }, { active: false, hint: null }),
    ).toMatchObject({ fixAt: 'admin' });
  });

  it('not the costing workbook, not calculated, unreadable: Pricing, with the send-back after G3', () => {
    expect(summaryProblem({ status: 'unavailable', reason: 'not_recognised' }, hint)!.message).toBe(
      'This workbook does not match the costing template (it has no Summary sheet with Total, Revenue and CM%). Upload the costing workbook. After Pricing approval, that needs a send-back to Quoting.',
    );
    expect(
      summaryProblem({ status: 'unavailable', reason: 'not_calculated' }, hint)!.message,
    ).toContain('opens it in Excel, saves it and uploads it again');
    expect(summaryProblem({ status: 'unavailable', reason: 'too_large' }, hint)!.message).toContain(
      'it is too large to read',
    );
  });

  it('complete is not refused; partial only when the summary has variant columns (per item)', () => {
    expect(summaryProblem({ status: 'complete', reason: null }, hint)).toBeNull();
    expect(summaryProblem({ status: 'partial', reason: null }, hint, true)).toBeNull();
    // A map without variants (an Admin-edited one): a partial summary blocks, as before FB-40.
    expect(summaryProblem({ status: 'partial', reason: null }, hint)).toEqual({
      message:
        'Some figures in the costing workbook were not found or not calculated, so it cannot price the letter. Pricing fixes the workbook and uploads it again. After Pricing approval, that needs a send-back to Quoting.',
      fixAt: 'quoting',
    });
  });
});
