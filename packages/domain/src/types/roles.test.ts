import { describe, expect, it } from 'vitest';

import { HANDOFF_READ_STAGE_KEYS, HANDOFF_ROLES, ROLES, isRole } from './roles';

describe('roles', () => {
  it('has the eleven roles (PricingLead in B-26, Finance in FB-07, ProductionScheduler in FB-16), PostAward and the FB-35 hand-off roles', () => {
    expect(ROLES).toHaveLength(15);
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

  it('FB-35: the hand-off roles are the NPI project engineer (PostAward) and the three new roles', () => {
    expect([...HANDOFF_ROLES]).toEqual(['PostAward', 'NpiLead', 'CsrLead', 'Csr']);
    expect([...HANDOFF_READ_STAGE_KEYS]).toEqual(['COMMIT_HANDOFF', 'AWARDED']);
  });
});
