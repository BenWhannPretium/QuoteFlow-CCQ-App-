import { readFileSync } from 'node:fs';

import {
  INTAKE_ITEM_FIELDS,
  INTAKE_PERSON_ONLY_FIELD_NAMES,
  INTAKE_PERSON_ONLY_FIELDS,
} from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { fakePublicConfig } from './fake-client';
import {
  draftJsonSchema,
  FieldsRefusedError,
  HUMAN_ONLY_FIELDS,
  intakeSchemaView,
  LIST_FIELDS,
  parseAssistantFields,
} from './intake-schema';

const camel = (snake: string) => snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

describe('LIST_FIELDS', () => {
  /**
   * The domain's `INTAKE_LIST_FIELDS` decides which fields the API checks against a value list. This
   * package may not import the domain, so it reads the source: a field added there and not here (or the
   * other way round) fails this test.
   */
  it('names the same list-backed fields as the domain', () => {
    const source = readFileSync(
      new URL('../../domain/src/intake/intake.ts', import.meta.url),
      'utf8',
    );
    const block = /export const INTAKE_LIST_FIELDS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(source)?.[1];
    expect(block, 'INTAKE_LIST_FIELDS in packages/domain/src/intake/intake.ts').toBeTruthy();
    const domain = Object.fromEntries(
      [...block!.matchAll(/^\s*(\w+): \{ list: '(\w+)'/gm)].map((m) => [camel(m[1]!), m[2]!]),
    );
    expect(Object.keys(domain).length).toBeGreaterThan(10);
    // subMarket and requestClass have their own checks in the domain; both pick from a list.
    const { subMarket, requestClass, ...rest } = LIST_FIELDS;
    expect(rest).toEqual(domain);
    expect(subMarket).toBe('sub_market');
    expect(requestClass).toBe('request_class');
  });

  it('names only fields the draft has', () => {
    const properties = (draftJsonSchema() as { properties: Record<string, unknown> }).properties;
    const itemProperties = (properties.items as { items: { properties: Record<string, unknown> } })
      .items.properties;
    for (const field of Object.keys(LIST_FIELDS)) {
      expect(field in properties || field in itemProperties, field).toBe(true);
    }
  });
});

describe('the draft schema the assistant reads', () => {
  const schema = draftJsonSchema() as { properties: Record<string, unknown> };
  const item = (
    schema.properties.items as {
      items: { properties: Record<string, unknown>; required?: string[] };
    }
  ).items;

  it('puts the product fields on the items, not at the top level', () => {
    for (const field of INTAKE_ITEM_FIELDS)
      expect(schema.properties, field).not.toHaveProperty(field);
    expect(item.properties).toHaveProperty('resin');
    expect(item.required ?? []).not.toContain('key');
  });

  it('leaves out what the opportunity sets, the deprecated fields and the confirmations', () => {
    for (const field of [
      'sfProductSpecs',
      'shipToDefault',
      'estAnnualRevenueSf',
      ...HUMAN_ONLY_FIELDS,
    ]) {
      expect(schema.properties, field).not.toHaveProperty(field);
      expect(item.properties, field).not.toHaveProperty(field);
    }
    expect(item.properties).not.toHaveProperty('decorationType');
    expect(item.properties).toHaveProperty('decorationTypes');
  });

  it('keeps the request fields', () => {
    for (const field of ['sfOpportunityId', 'customer', 'market', 'quoteNeededBy', 'shipTo']) {
      expect(schema.properties).toHaveProperty(field);
    }
  });
});

describe('intakeSchemaView', () => {
  it('gives each list-backed field its active codes, and an empty list when config has none', () => {
    const view = intakeSchemaView(fakePublicConfig());
    expect(view.lists.components).toMatchObject({ list: 'component', where: 'item', many: true });
    expect(view.lists.components!.codes.map((c) => c.code)).toEqual(['BOTTLE', 'CLOSURE']);
    expect(view.lists.freightType).toMatchObject({ where: 'request', codes: [] });
    expect(view.lists.resin!.codes[0]).not.toHaveProperty('meta');
    expect(view.settings).toMatchObject({ intake_default_request_class: 'CCQ' });
    expect(view.settings).not.toHaveProperty('quote_items_max');
  });
});

describe('parseAssistantFields', () => {
  it('passes valid fields and gives a new item a key', () => {
    const data = parseAssistantFields({
      market: 'FOOD',
      items: [{ label: '16 oz bottle', resin: 'HDPE' }],
    });
    expect(data.market).toBe('FOOD');
    expect(data.items![0]!.key).toMatch(/^[0-9a-f]{8}-/);
  });

  it('keeps an existing item key', () => {
    const key = '11111111-2222-4333-8444-555555555555';
    expect(parseAssistantFields({ items: [{ key, label: 'x' }] }).items![0]!.key).toBe(key);
  });

  it('refuses unknown names, at the top and on an item', () => {
    let err: unknown;
    try {
      parseAssistantFields({ markett: 'FOOD', items: [{ label: 'x', resinn: 'HDPE' }] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(FieldsRefusedError);
    const problems = (err as FieldsRefusedError).problems.join('\n');
    expect(problems).toMatch(/markett/);
    expect(problems).toMatch(/items\[0\].*resinn/);
  });

  it('refuses a value the contract refuses (an impossible date)', () => {
    expect(() => parseAssistantFields({ quoteNeededBy: '2027-02-30' })).toThrow(FieldsRefusedError);
  });

  it('MCP-06: refuses exactly the person-only list the API enforces (one list, in the contracts)', () => {
    expect(HUMAN_ONLY_FIELDS).toBe(INTAKE_PERSON_ONLY_FIELD_NAMES);
    expect([...HUMAN_ONLY_FIELDS]).toEqual(INTAKE_PERSON_ONLY_FIELDS.map((f) => f.field));
  });

  it.each(HUMAN_ONLY_FIELDS)('refuses %s even unticked (the API refuses only a tick)', (field) => {
    expect(() => parseAssistantFields({ [field]: false })).toThrow(/a person confirms/);
    expect(() => parseAssistantFields({ items: [{ label: 'x', [field]: false }] })).toThrow(
      /a person confirms/,
    );
  });

  it.each(HUMAN_ONLY_FIELDS)('refuses %s', (field) => {
    const top = () => parseAssistantFields({ [field]: true });
    const onItem = () => parseAssistantFields({ items: [{ label: 'x', [field]: true }] });
    expect(field === 'separateQuoteConfirmed' ? top : onItem).toThrow(/a person confirms/);
  });
});
