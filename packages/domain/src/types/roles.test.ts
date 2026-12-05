import { describe, expect, it } from 'vitest';

import {
  HANDOFF_READ_STAGE_KEYS,
  HANDOFF_ROLES,
  ROLE_LABELS,
  ROLES,
  isRole,
  roleLabel,
} from './roles';

describe('roles', () => {
  it('has the eleven roles (PricingLead in B-26, Finance in FB-07, ProductionScheduler in FB-16), PostAward, the FB-35 hand-off roles and FB-42 ProductEngineer', () => {
    expect(ROLES).toHaveLength(16);
    expect(isRole('ProductEngineer')).toBe(true);
    expect(isRole('CCQ.ProductEngineer')).toBe(false);
    expect(isRole('NpiLead')).toBe(true);
    expect(isRole('CsrLead')).toBe(true);
    expect(isRole('Csr')).toBe(true);
    expect(isRole('CCQ.Csr')).toBe(false);
    expect(isRole('NPILead')).toBe(false);
    expect(isRole('KAM')).toBe(true);
    expect(isRole('PostAward')).toBe(true);
    expect(isRole('PricingLead')).toBe(true);
    expect(isRole('Finance')).toBe(true);
    expect(isRole('ProductionScheduler')).toBe(true);
    expect(isRole('CCQ.KAM')).toBe(false);
  });

  it('FB-35: the hand-off roles are the NPI project engineer (PostAward), the three FB-35 roles and (FB-42) the product engineer', () => {
    expect([...HANDOFF_ROLES]).toEqual([
      'PostAward',
      'NpiLead',
      'CsrLead',
      'Csr',
      'ProductEngineer',
    ]);
    expect([...HANDOFF_READ_STAGE_KEYS]).toEqual(['COMMIT_HANDOFF', 'AWARDED']);
  });

  it('FB-42 (N1204-13): every role has a name on screen; Pricing is shown as "Pricer", the key unchanged', () => {
    expect(Object.keys(ROLE_LABELS)).toEqual([...ROLES]);
    expect(ROLE_LABELS.Pricing).toBe('Pricer');
    expect(roleLabel('Pricing')).toBe('Pricer');
    expect(roleLabel('PricingLead')).toBe('Pricing lead');
    expect(roleLabel('ProductEngineer')).toBe('Product engineer (post-award)');
    expect(roleLabel('Unknown')).toBe('Unknown');
    expect(isRole('Pricer')).toBe(false);
  });
});
