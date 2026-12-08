import {
  INTAKE_PROBLEM_CODES,
  INTAKE_SOURCE_FIELDS,
  IntakeDraftData,
  IntakeFieldSourceInput,
  IntakeItemData,
} from '@ccq/contracts';
import { FLAGGABLE_INTAKE_FIELDS } from '@ccq/domain';
import { describe, expect, it } from 'vitest';

import { FieldSourceError, planFieldSources, type OpenSource } from './field-sources';

const ITEM = '01890000-0000-7000-8000-00000000c001';
const KINDS = new Set(['email', 'drawing', 'bid_file', 'salesforce', 'other']);
const agent = { channel: 'agent' as const };
const web = { channel: 'web' as const };

const before: IntakeDraftData = {
  market: 'FOOD',
  description: 'Two bottles',
  items: [{ key: ITEM, resin: 'HDPE', heightMm: 180 }],
};
const open: OpenSource[] = [
  { id: 'm', fieldKey: 'market', itemKey: null },
  { id: 'd', fieldKey: 'description', itemKey: null },
  { id: 'r', fieldKey: 'resin', itemKey: ITEM },
];

const plan = (
  actor: { channel: 'web' | 'agent' },
  after: IntakeDraftData,
  sent: Partial<IntakeDraftData> | undefined,
  sources?: IntakeFieldSourceInput[],
  rows: OpenSource[] = open,
) => planFieldSources({ actor, before, after, sent, sources, open: rows, kinds: KINDS });

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    if (err instanceof FieldSourceError)
      return { code: err.code, paths: err.errors.map((e) => e.path) };
    throw err;
  }
  throw new Error('not refused');
};

describe('MCP-04 the source fields', () => {
  it('are FB-38’s flaggable fields, plus sub_market, minus the channel-conflict confirmation', () => {
    const expected = Object.keys(FLAGGABLE_INTAKE_FIELDS)
      .filter((k) => k !== 'no_channel_conflict_confirmed')
      .concat('sub_market')
      .sort();
    expect(Object.keys(INTAKE_SOURCE_FIELDS).sort()).toEqual(expected);
    for (const [key, f] of Object.entries(INTAKE_SOURCE_FIELDS)) {
      if (key in FLAGGABLE_INTAKE_FIELDS) expect(f.level, key).toBe(FLAGGABLE_INTAKE_FIELDS[key]);
    }
  });

  it('name only real draft fields (request) or item fields (item), and no confirmation', () => {
    for (const [key, f] of Object.entries(INTAKE_SOURCE_FIELDS)) {
      const shape = f.level === 'item' ? IntakeItemData.shape : IntakeDraftData.shape;
      expect(f.fields.length, key).toBeGreaterThan(0);
      for (const field of f.fields) {
        expect(field in shape, `${key}: ${field}`).toBe(true);
        expect(field, key).not.toMatch(/Confirmed$/);
      }
    }
  });
});

describe('MCP-04 planFieldSources', () => {
  it('refuses sources from a person’s save, before anything else', () => {
    expect(refusal(() => plan(web, before, { market: 'FOOD' }, [])).code).toBe(
      INTAKE_PROBLEM_CODES.sourcesAssistantOnly,
    );
  });

  it('a save that changes nothing clears nothing, from the web app or an assistant', () => {
    expect(plan(web, structuredClone(before), before)).toEqual({ add: [], clear: [] });
    expect(plan(agent, structuredClone(before), before)).toEqual({ add: [], clear: [] });
  });

  it('a blank, a missing value, spaces and an empty list read the same; false stays an answer', () => {
    const blankish: IntakeDraftData = {
      ...before,
      description: ' Two bottles ',
      items: [{ key: ITEM, resin: 'HDPE', heightMm: 180, components: [], resinGrade: '' }],
    };
    expect(plan(web, blankish, blankish).clear).toEqual([]);
    const commitment = planFieldSources({
      actor: web,
      before: { toolingCommitment: null },
      after: { toolingCommitment: false },
      sent: { toolingCommitment: false },
      sources: undefined,
      open: [{ id: 't', fieldKey: 'tooling_commitment', itemKey: null }],
      kinds: KINDS,
    });
    expect(commitment.clear).toEqual([{ id: 't', reason: 'edited' }]);
  });

  it('a person’s change clears that answer (edited); an assistant’s clears it as replaced', () => {
    const after: IntakeDraftData = { ...before, description: 'Two bottles and a jar' };
    expect(plan(web, after, after).clear).toEqual([{ id: 'd', reason: 'edited' }]);
    expect(plan(agent, after, { description: after.description }).clear).toEqual([
      { id: 'd', reason: 'replaced' },
    ]);
  });

  it('a group is one answer: changing any of its fields clears it; an item field follows its item', () => {
    const other: IntakeDraftData = {
      ...before,
      items: [{ key: ITEM, resin: 'HDPE', resinCustomerSpecified: true, heightMm: 180 }],
    };
    expect(plan(web, other, other).clear).toEqual([{ id: 'r', reason: 'edited' }]);
    const gone: IntakeDraftData = { ...before, items: [] };
    expect(plan(web, gone, gone).clear).toEqual([{ id: 'r', reason: 'edited' }]);
  });

  it('a new source for an answer replaces the open one, even when the value is the same', () => {
    const p = plan(agent, before, { market: 'FOOD' }, [
      { fieldKey: 'market', kind: 'email', note: 'RFQ email' },
    ]);
    expect(p.clear).toEqual([{ id: 'm', reason: 'replaced' }]);
    expect(p.add.map((s) => s.fieldKey)).toEqual(['market']);
  });

  it('refuses an unknown answer, one the save does not set, a missing or stray item, an unknown kind, a duplicate', () => {
    const src = (s: Partial<IntakeFieldSourceInput>): IntakeFieldSourceInput => ({
      fieldKey: 'market',
      kind: 'email',
      note: 'RFQ',
      ...s,
    });
    const cases: [IntakeFieldSourceInput[], Partial<IntakeDraftData>, string[]][] = [
      [[src({ fieldKey: 'constructor' })], { market: 'FOOD' }, ['/sources/0/fieldKey']],
      [[src({ fieldKey: 'no_channel_conflict_confirmed' })], {}, ['/sources/0/fieldKey']],
      [[src({})], { description: 'x' }, ['/sources/0/fieldKey']],
      [[src({ kind: 'rumour' })], { market: 'FOOD' }, ['/sources/0/kind']],
      [[src({ fieldKey: 'resin' })], { items: before.items }, ['/sources/0/itemKey']],
      [[src({ itemKey: ITEM })], { market: 'FOOD' }, ['/sources/0/itemKey']],
      [
        [src({ fieldKey: 'resin', itemKey: '01890000-0000-7000-8000-00000000ffff' })],
        { items: before.items },
        ['/sources/0/itemKey'],
      ],
      // The item is sent but without the answer's fields.
      [
        [src({ fieldKey: 'neck', itemKey: ITEM })],
        { items: before.items },
        ['/sources/0/fieldKey'],
      ],
      [[src({}), src({ note: 'again' })], { market: 'FOOD' }, ['/sources/1/fieldKey']],
    ];
    for (const [sources, sent, paths] of cases) {
      const r = refusal(() => plan(agent, before, sent, sources));
      expect(r, JSON.stringify(sources)).toEqual({
        code: INTAKE_PROBLEM_CODES.invalidSource,
        paths,
      });
    }
  });

  it('refuses a source on an answer the save leaves empty (a blank, or a sub-market FB-12 dropped)', () => {
    const emptied: IntakeDraftData = {
      ...before,
      subMarket: null,
      items: [{ key: ITEM, resin: 'HDPE', heightMm: 180, resinGrade: '  ' }],
    };
    const p = (sent: Partial<IntakeDraftData>, sources: IntakeFieldSourceInput[]) =>
      refusal(() =>
        planFieldSources({
          actor: agent,
          before,
          after: emptied,
          sent,
          sources,
          open,
          kinds: KINDS,
        }),
      );
    expect(
      p({ items: emptied.items }, [
        { fieldKey: 'resin_grade', itemKey: ITEM, kind: 'email', note: 'RFQ' },
      ]),
    ).toEqual({ code: INTAKE_PROBLEM_CODES.invalidSource, paths: ['/sources/0/fieldKey'] });
    expect(
      p({ market: 'BEVERAGE', subMarket: 'FOOD_SNACKS' }, [
        { fieldKey: 'sub_market', kind: 'email', note: 'RFQ' },
      ]),
    ).toEqual({ code: INTAKE_PROBLEM_CODES.invalidSource, paths: ['/sources/0/fieldKey'] });
  });

  it('the contract refuses a blank item key (a request answer would be stored on item "")', () => {
    const base = { fieldKey: 'market', kind: 'email', note: 'RFQ' };
    expect(IntakeFieldSourceInput.safeParse({ ...base, itemKey: '' }).success).toBe(false);
    expect(IntakeFieldSourceInput.safeParse(base).success).toBe(true);
    expect(IntakeFieldSourceInput.safeParse({ ...base, itemKey: ITEM }).success).toBe(true);
  });

  it('an item field’s source is accepted when the save sends that item with the field', () => {
    const p = plan(agent, before, { items: before.items }, [
      { fieldKey: 'dimensions', itemKey: ITEM, kind: 'drawing', note: 'Title block' },
    ]);
    expect(p.add).toHaveLength(1);
  });
});
