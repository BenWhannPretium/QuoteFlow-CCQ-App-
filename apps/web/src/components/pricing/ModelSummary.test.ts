import type { ModelSummaryFieldView } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { formatPer1000, formatSummaryValue } from './ModelSummary';

const f = (over: Partial<ModelSummaryFieldView>): ModelSummaryFieldView => ({
  key: 'k',
  label: 'Label',
  unit: 'usd',
  type: 'number',
  sheet: 'Summary',
  ref: 'A1',
  definedName: null,
  state: 'ok',
  number: null,
  text: null,
  date: null,
  headline: false,
  proposed: true,
  itemNo: null,
  variantCol: null,
  variantLabel: null,
  ...over,
});

describe('formatSummaryValue (FB-14)', () => {
  it('formats each unit as the workbook holds it (no rounding beyond display)', () => {
    expect(formatSummaryValue(f({ number: 400_000 }))).toBe('$400,000');
    expect(formatSummaryValue(f({ number: 12.5 }))).toBe('$12.50');
    expect(formatSummaryValue(f({ unit: 'percent', number: 0.125 }))).toBe('12.5%');
    expect(formatSummaryValue(f({ unit: 'years', number: -1.5 }))).toBe('-1.5 years');
    expect(formatSummaryValue(f({ unit: 'units', number: 1_000_000 }))).toBe('1,000,000');
    expect(formatSummaryValue(f({ unit: 'text', type: 'text', text: 'Synthetic' }))).toBe(
      'Synthetic',
    );
    expect(formatSummaryValue(f({ type: 'date', unit: 'text', date: '2026-01-15' }))).toBe(
      '2026-01-15',
    );
  });

  it('says plainly what is wrong instead of showing a number', () => {
    expect(formatSummaryValue(f({ state: 'error', text: '#NUM!' }))).toBe('Excel error (#NUM!)');
    expect(formatSummaryValue(f({ state: 'error', text: 'error' }))).toBe('Excel error');
    expect(formatSummaryValue(f({ state: 'blank' }))).toBe('Blank in the workbook');
    expect(formatSummaryValue(f({ state: 'not_calculated' }))).toBe('Not calculated');
    expect(formatSummaryValue(f({ state: 'not_found' }))).toBe('Not found in the workbook');
    expect(formatSummaryValue(f({ state: 'wrong_type', text: '1,000' }))).toBe(
      '“1,000” (text, not a number)',
    );
  });
});

describe('formatSummaryValue (FB-20 price units)', () => {
  it('formats a per-piece price to up to five decimals and a per-1,000 price to cents', () => {
    expect(formatSummaryValue(f({ unit: 'usd_per_unit', number: 0.08253 }))).toBe(
      '$0.08253 per piece',
    );
    expect(formatSummaryValue(f({ unit: 'usd_per_unit', number: 0.1 }))).toBe('$0.10 per piece');
    expect(formatSummaryValue(f({ unit: 'usd_per_1000', number: 82.5 }))).toBe('$82.50 per 1,000');
    expect(formatSummaryValue(f({ unit: 'usd_per_1000', number: 1234.567 }))).toBe(
      '$1,234.57 per 1,000',
    );
  });
});

describe('formatPer1000 (FB-54)', () => {
  it('prints a price per 1,000 with two to four decimals, as the workbook gave it', () => {
    expect(formatPer1000('85.0000')).toBe('$85.00 per 1,000');
    expect(formatPer1000('82.5300')).toBe('$82.53 per 1,000');
    expect(formatPer1000('82.5375')).toBe('$82.5375 per 1,000');
    expect(formatPer1000('1250.0000')).toBe('$1,250.00 per 1,000');
  });
});
