import { describe, expect, it } from 'vitest';

import {
  BUDGETARY_CAPITAL_BASIS_SEED,
  budgetaryCapitalIncludesCustomerFunded,
  budgetaryCapitalUsd,
  parseBudgetaryCapitalBasis,
} from './budgetary-capital';
import { costTotals, parseEngineeringCostLines } from './cost-estimate';

const defs = parseEngineeringCostLines(null);
const noMarkup = { notedPct: null, defaultPct: 0 };

describe('FB-45 budgetaryCapitalUsd', () => {
  // Molds and freight are customer funded in the seed; unit mold and blow molders are not.
  const totals = costTotals(
    [
      { lineKey: 'molds', amountUsd: 40_000 },
      { lineKey: 'freight', amountUsd: 1_500.5 },
      { lineKey: 'unit_mold', amountUsd: 12_000 },
      { lineKey: 'blow_molders', amountUsd: 300_000.25 },
    ],
    defs,
    noMarkup,
  );

  it('project_total: every line, customer-funded lines included', () => {
    expect(budgetaryCapitalUsd(totals, 'project_total')).toBe(353_500.75);
  });

  it('net_cost: customer-funded lines left out', () => {
    expect(budgetaryCapitalUsd(totals, 'net_cost')).toBe(312_000.25);
  });

  it('a card whose lines are all customer funded is $0 net to Pretium', () => {
    const funded = costTotals([{ lineKey: 'molds', amountUsd: 25_000 }], defs, noMarkup);
    expect(budgetaryCapitalUsd(funded, 'net_cost')).toBe(0);
    expect(budgetaryCapitalUsd(funded, 'project_total')).toBe(25_000);
  });

  it('a blank card (no totals) is null: the save writes 0 itself', () => {
    expect(budgetaryCapitalUsd(costTotals([], defs, noMarkup), 'project_total')).toBeNull();
    expect(budgetaryCapitalUsd(null, 'net_cost')).toBeNull();
  });
});

describe('FB-45 budgetary_capital_basis setting', () => {
  it('seeds project_total (open decision 18) and reads an unset value as the seed', () => {
    expect(BUDGETARY_CAPITAL_BASIS_SEED).toBe('project_total');
    expect(parseBudgetaryCapitalBasis(null)).toBe('project_total');
    expect(parseBudgetaryCapitalBasis(undefined)).toBe('project_total');
    expect(parseBudgetaryCapitalBasis('net_cost')).toBe('net_cost');
  });

  it('refuses anything else', () => {
    expect(() => parseBudgetaryCapitalBasis('gross')).toThrow(/budgetary_capital_basis/);
    expect(() => parseBudgetaryCapitalBasis(0)).toThrow(/budgetary_capital_basis/);
  });

  it('says whether customer-funded lines are included', () => {
    expect(budgetaryCapitalIncludesCustomerFunded('project_total')).toBe(true);
    expect(budgetaryCapitalIncludesCustomerFunded('net_cost')).toBe(false);
  });
});
