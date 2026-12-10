import { DomainError } from '../errors';
import type { CostTotals } from './cost-estimate';

/**
 * FB-45 (N1208-01, N1208-21; Ben Whann 2026-12-09): the budgetary capital estimate is no longer typed. The
 * cost lines make that number, so the server writes `eng_review.prelim_capital_usd` from them every time an
 * item's cost estimate is saved, and nobody else writes it.
 *
 * Which total it is stays open (decision 18): `app_setting.budgetary_capital_basis`, seeded `project_total`
 * (what "Use the project total" did; customer-funded lines are included), or `net_cost` (the net cost to
 * Pretium: customer-funded lines are left out). Provisional: waits on Bailey Schmitt and Gemma Cebolla.
 * Changing it applies to an item the next time its cost estimate is saved. Pure: no I/O.
 */
export const BUDGETARY_CAPITAL_BASES = ['project_total', 'net_cost'] as const;
export type BudgetaryCapitalBasis = (typeof BUDGETARY_CAPITAL_BASES)[number];

export const BUDGETARY_CAPITAL_BASIS_SETTING = 'budgetary_capital_basis';
export const BUDGETARY_CAPITAL_BASIS_SEED: BudgetaryCapitalBasis = 'project_total';

/** `budgetary_capital_basis`: null / undefined → the seed. Throws INVALID_CONFIG on anything else. */
export function parseBudgetaryCapitalBasis(input: unknown): BudgetaryCapitalBasis {
  if (input === undefined || input === null) return BUDGETARY_CAPITAL_BASIS_SEED;
  if (!(BUDGETARY_CAPITAL_BASES as readonly unknown[]).includes(input)) {
    throw new DomainError(
      'INVALID_CONFIG',
      `budgetary_capital_basis: must be one of ${BUDGETARY_CAPITAL_BASES.join(', ')}`,
    );
  }
  return input as BudgetaryCapitalBasis;
}

/**
 * The budgetary capital estimate the cost lines give: the project total or the net cost to Pretium, by the
 * basis. Null when there are no totals (no line has an amount); the save that stores a blank card writes 0
 * itself ("no capital or tooling needed").
 */
export function budgetaryCapitalUsd(
  totals: Pick<CostTotals, 'projectTotalUsd' | 'netCostUsd'> | null,
  basis: BudgetaryCapitalBasis,
): number | null {
  if (!totals) return null;
  return basis === 'net_cost' ? totals.netCostUsd : totals.projectTotalUsd;
}

/** Whether customer-funded lines count in the estimate under this basis (for the words on screen). */
export const budgetaryCapitalIncludesCustomerFunded = (basis: BudgetaryCapitalBasis): boolean =>
  basis === 'project_total';
