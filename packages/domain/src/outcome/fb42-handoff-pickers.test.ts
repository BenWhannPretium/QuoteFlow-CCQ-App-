import { describe, expect, it } from 'vitest';

import { HANDOFF_RECEIVING_ROLES_SEED, handoffFromAward } from './handoff';
import {
  CSR_ROLE,
  CSR_TEAMS_SEED,
  HANDOFF_NPI_ASSIGNEE_ROLES_SEED,
  NPI_ASSIGNABLE_ROLES,
  csrTeamForAssigner,
  csrTeamsOrEmpty,
  identityEmails,
  matchesAnyEmail,
  npiAssigneeRolesOrSeed,
  parseCsrTeams,
  parseNpiAssigneeRoles,
  planHandoffAssignment,
  type CsrTeam,
  type HandoffAssignee,
} from './handoff-assignment';
import { parseSettingValue } from '../config-admin/settings';
import { DomainError } from '../errors';

/**
 * FB-42 (Dec 4 QuoteFlow Sync; provisional): who the NPI hand-off lead may assign
 * (`handoff_npi_assignee_roles`, N1204-14) and each CSR lead's team (`csr_teams`, N1204-15). Emails only
 * from the reserved example.com domain: never a real name or address.
 */
const NOW = new Date('2026-12-04T15:00:00Z');
const opened = handoffFromAward({
  reasonCode: 'po',
  acceptedAt: '2026-12-03',
  acceptanceDocumentUrl: null,
})!;

const person = (over: Partial<HandoffAssignee> = {}): HandoffAssignee => ({
  id: 'user-csr-1',
  displayName: 'Synthetic CSR One',
  active: true,
  roles: [CSR_ROLE],
  email: 'csr.one@example.com',
  upn: 'csr.one@example.com',
  ...over,
});

const TEAM: CsrTeam = {
  leadEmail: 'lead.one@example.com',
  memberEmails: ['csr.one@example.com', 'csr.two@example.com'],
};

const plan = (over: Partial<Parameters<typeof planHandoffAssignment>[0]> = {}) =>
  planHandoffAssignment({
    kind: 'csr',
    enabled: true,
    stageKey: 'COMMIT_HANDOFF',
    current: opened,
    assignments: null,
    assignee: person(),
    actorId: 'user-csr-lead',
    now: NOW,
    receivingRoles: HANDOFF_RECEIVING_ROLES_SEED,
    ...over,
  });

describe('handoff_npi_assignee_roles (N1204-14)', () => {
  it('is seeded with today’s picker: PostAward only', () => {
    expect([...HANDOFF_NPI_ASSIGNEE_ROLES_SEED]).toEqual(['PostAward']);
    expect([...NPI_ASSIGNABLE_ROLES]).toEqual(['PostAward', 'ProductEngineer']);
  });

  it('accepts post-award roles only, each once, at least one', () => {
    expect(parseNpiAssigneeRoles(['PostAward'])).toEqual(['PostAward']);
    expect(parseNpiAssigneeRoles(['PostAward', 'ProductEngineer'])).toEqual([
      'PostAward',
      'ProductEngineer',
    ]);
    for (const bad of [
      [],
      ['Csr'],
      ['Engineer'],
      ['PostAward', 'PostAward'],
      ['Nope'],
      'PostAward',
    ]) {
      expect(() => parseNpiAssigneeRoles(bad), JSON.stringify(bad)).toThrow(DomainError);
    }
  });

  it('reads a missing or malformed value as the seed', () => {
    expect(npiAssigneeRolesOrSeed(undefined)).toEqual(['PostAward']);
    expect(npiAssigneeRolesOrSeed(['Csr'])).toEqual(['PostAward']);
    expect(npiAssigneeRolesOrSeed(['ProductEngineer'])).toEqual(['ProductEngineer']);
  });

  it('the Admin console validates it with the same rule', () => {
    expect(parseSettingValue('handoff_npi_assignee_roles', ['PostAward'])).toEqual(['PostAward']);
    expect(() => parseSettingValue('handoff_npi_assignee_roles', ['KAM'])).toThrow(DomainError);
  });

  it('the plan follows it: a ProductEngineer only once the setting names the role', () => {
    const productEngineer = person({ id: 'user-pe', roles: ['ProductEngineer'] });
    const seeded = plan({ kind: 'npi', assignee: productEngineer });
    expect(seeded.ok).toBe(false);
    if (!seeded.ok) expect(seeded.errors[0]!.code).toBe('INVALID_ASSIGNEE');
    expect(
      plan({ kind: 'npi', assignee: productEngineer, npiAssigneeRoles: ['ProductEngineer'] }).ok,
    ).toBe(true);
    // Seeded (or omitted): PostAward, as before FB-42.
    expect(plan({ kind: 'npi', assignee: person({ roles: ['PostAward'] }) }).ok).toBe(true);
    expect(
      plan({
        kind: 'npi',
        assignee: person({ roles: ['PostAward'] }),
        npiAssigneeRoles: ['ProductEngineer'],
      }).ok,
    ).toBe(false);
  });
});

describe('csr_teams (N1204-15)', () => {
  it('is seeded empty', () => {
    expect([...CSR_TEAMS_SEED]).toEqual([]);
    expect(parseCsrTeams([])).toEqual([]);
  });

  it('lower-cases and trims every email', () => {
    expect(
      parseCsrTeams([
        { leadEmail: ' Lead.One@Example.com ', memberEmails: ['Csr.Two@EXAMPLE.com'] },
      ]),
    ).toEqual([{ leadEmail: 'lead.one@example.com', memberEmails: ['csr.two@example.com'] }]);
  });

  it('refuses a lead twice, a member twice in one team, a bad email or a bad shape', () => {
    const bad: unknown[] = [
      [TEAM, { ...TEAM, leadEmail: 'LEAD.ONE@example.com' }],
      [{ leadEmail: 'lead.one@example.com', memberEmails: ['a@example.com', 'A@example.com'] }],
      [{ leadEmail: 'not an email', memberEmails: [] }],
      [{ leadEmail: 'lead.one@example.com', memberEmails: ['nope'] }],
      [{ leadEmail: 'lead.one@example.com' }],
      { leadEmail: 'lead.one@example.com', memberEmails: [] },
      null,
    ];
    for (const value of bad) {
      expect(() => parseCsrTeams(value), JSON.stringify(value)).toThrow(DomainError);
    }
    // A member on two leads' teams is allowed (cover is a question for Bailey, not refused here).
    expect(
      parseCsrTeams([
        TEAM,
        { leadEmail: 'lead.two@example.com', memberEmails: ['csr.two@example.com'] },
      ]),
    ).toHaveLength(2);
  });

  it('the Admin console validates it with the same rule', () => {
    expect(parseSettingValue('csr_teams', [TEAM])).toEqual([TEAM]);
    expect(() => parseSettingValue('csr_teams', [{ leadEmail: 'x' }])).toThrow(DomainError);
  });

  it('a malformed stored value reads as no teams (today’s picker)', () => {
    expect(csrTeamsOrEmpty('nope')).toEqual([]);
    expect(csrTeamsOrEmpty(undefined)).toEqual([]);
  });

  it('matches email and UPN without regard to case, on both sides', () => {
    expect(identityEmails({ email: 'A@Example.com', upn: 'a@example.com' })).toEqual([
      'a@example.com',
    ]);
    expect(identityEmails({ email: null, upn: 'B@Example.com' })).toEqual(['b@example.com']);
    expect(matchesAnyEmail({ email: 'Csr.One@Example.COM' }, TEAM.memberEmails)).toBe(true);
    expect(matchesAnyEmail({ email: null, upn: 'CSR.TWO@example.com' }, TEAM.memberEmails)).toBe(
      true,
    );
    expect(
      matchesAnyEmail({ email: 'other@example.com', upn: 'x@example.com' }, TEAM.memberEmails),
    ).toBe(false);
    expect(matchesAnyEmail({ email: 'csr.one@example.com' }, ['CSR.ONE@example.com'])).toBe(true);
  });

  it('finds the lead’s team by their email or UPN; an Admin, or a lead not listed, gets none', () => {
    expect(
      csrTeamForAssigner([TEAM], { email: 'Lead.One@Example.com', upn: 'x', roles: ['CsrLead'] }),
    ).toEqual(TEAM);
    expect(
      csrTeamForAssigner([TEAM], { email: null, upn: 'LEAD.ONE@example.com', roles: ['CsrLead'] }),
    ).toEqual(TEAM);
    expect(
      csrTeamForAssigner([TEAM], {
        email: 'lead.one@example.com',
        upn: 'lead.one@example.com',
        roles: ['CsrLead', 'Admin'],
      }),
    ).toBeNull();
    expect(
      csrTeamForAssigner([TEAM], { email: 'lead.two@example.com', upn: '', roles: ['CsrLead'] }),
    ).toBeNull();
    expect(
      csrTeamForAssigner([], { email: 'lead.one@example.com', roles: ['CsrLead'] }),
    ).toBeNull();
  });

  it('the plan refuses a CSR outside the lead’s team, and takes one inside it (any case)', () => {
    const outside = plan({
      csrTeam: TEAM,
      assignee: person({ email: 'z@example.com', upn: 'z@example.com' }),
    });
    expect(outside.ok).toBe(false);
    if (!outside.ok) {
      expect(outside.status).toBe(422);
      expect(outside.errors[0]!.message).toMatch(/your own team/);
    }
    expect(
      plan({ csrTeam: TEAM, assignee: person({ email: 'CSR.ONE@EXAMPLE.COM', upn: 'cl' }) }).ok,
    ).toBe(true);
  });

  it('no team (an empty setting, a lead not listed, an Admin) changes nothing', () => {
    const anyone = person({ email: 'z@example.com', upn: 'z@example.com' });
    expect(plan({ assignee: anyone }).ok).toBe(true);
    expect(plan({ assignee: anyone, csrTeam: null }).ok).toBe(true);
  });

  it('the team never affects the NPI assignment', () => {
    expect(
      plan({
        kind: 'npi',
        csrTeam: TEAM,
        assignee: person({ roles: ['PostAward'], email: 'z@example.com' }),
      }).ok,
    ).toBe(true);
  });
});
