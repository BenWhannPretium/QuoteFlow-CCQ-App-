import { describe, expect, it } from 'vitest';

import {
  GLOSSARY_DEFINITION_TO_COME,
  GLOSSARY_TERMS_SEED,
  glossaryHref,
  glossaryTermsSchema,
  parseGlossaryTerms,
  showFieldDefinitions,
} from '.';
import { parseSettingValue } from '../config-admin/settings';


describe('FB-63: show field definitions', () => {
  it('a missing preference means on; only false turns it off', () => {
    expect(showFieldDefinitions(undefined)).toBe(true);
    expect(showFieldDefinitions(null)).toBe(true);
    expect(showFieldDefinitions(true)).toBe(true);
    expect(showFieldDefinitions('false')).toBe(true);
    expect(showFieldDefinitions(false)).toBe(false);
  });
});

describe('FB-63: the glossary setting', () => {
  it('the seed is valid and holds the terms people asked about', () => {
    expect(glossaryTermsSchema.parse(GLOSSARY_TERMS_SEED)).toEqual(GLOSSARY_TERMS_SEED);
    expect(GLOSSARY_TERMS_SEED.map((t) => t.key)).toEqual([
      'additive',
      'let_down_ratio',
      'pcr',
      'mdpe',
      'resin_blend',
      'oee',
      'assumed_effectiveness',
      'utilization',
      'neck_finish',
      'preform',
      'outcome_capture_rate',
      'contribution_margin',
      'cer',
      'moq',
    ]);
  });

  it('marks the terms the build guide does not define, and says nothing about price', () => {
    const toCome = GLOSSARY_TERMS_SEED.filter((t) => t.plain === GLOSSARY_DEFINITION_TO_COME);
    expect(toCome.map((t) => t.key)).toEqual(['preform', 'contribution_margin', 'moq']);
    const capture = GLOSSARY_TERMS_SEED.find((t) => t.key === 'outcome_capture_rate')!;
    expect(capture.plain).toContain('close to 100%');
  });

  it('rejects a malformed entry through the settings editor', () => {
    const term = { key: 'pcr', term: 'PCR', plain: 'Recycled', whenToUse: '' };
    expect(parseSettingValue('glossary_terms', [term])).toEqual([{ ...term, relatedKeys: [] }]);
    for (const bad of [
      [{ ...term, key: 'Bad Key' }],
      [{ ...term, plain: '' }],
      [term, term],
      [{ ...term, relatedKeys: ['nope'] }],
      [{ ...term, colour: 'x' }],
      { not: 'a list' },
    ]) {
      expect(() => parseSettingValue('glossary_terms', bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('reads a malformed stored value as no terms', () => {
    expect(parseGlossaryTerms('nonsense')).toEqual([]);
    expect(parseGlossaryTerms(GLOSSARY_TERMS_SEED)).toHaveLength(GLOSSARY_TERMS_SEED.length);
  });

  it('links a term to its anchor on the glossary page', () => {
    expect(glossaryHref('pcr')).toBe('/help/glossary#pcr');
  });
});
