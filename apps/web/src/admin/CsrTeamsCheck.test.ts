import type { AdminUser } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { csrTeamsCheck } from './CsrTeamsCheck';

/** FB-42 (N1204-15): who in a `csr_teams` draft has signed in, and with the role they need. */
let n = 0;
const user = (over: Partial<AdminUser>): AdminUser => ({
  id: `0190f0f0-0000-7000-8000-${String(++n).padStart(12, '0')}`,
  displayName: 'Synthetic User',
  upn: `user${n}@example.com`,
  email: null,
  region: null,
  active: true,
  lastSeenAt: '2026-12-04T15:00:00Z',
  roles: [],
  scope: { type: 'all', values: [] },
  scopeExplicit: false,
  scopeVersion: null,
  ...over,
});

const USERS = [
  user({ displayName: 'Synthetic CSR Lead', email: 'Lead.One@Example.com', roles: ['CsrLead'] }),
  user({ displayName: 'Synthetic CSR One', upn: 'csr.one@example.com', roles: ['Csr'] }),
  user({ displayName: 'Synthetic KAM Two', email: 'csr.two@example.com', roles: ['KAM'] }),
  user({
    displayName: 'Synthetic Leaver',
    email: 'gone@example.com',
    roles: ['Csr'],
    active: false,
  }),
];

describe('csrTeamsCheck', () => {
  it('marks each email ready, needing the role, or not signed in, matching email or UPN in any case', () => {
    const teams = csrTeamsCheck(
      [
        {
          leadEmail: 'LEAD.ONE@example.com',
          memberEmails: [
            'Csr.One@EXAMPLE.com',
            'csr.two@example.com',
            'gone@example.com',
            'new@example.com',
          ],
        },
      ],
      USERS,
    );
    expect(teams).toEqual([
      {
        lead: { email: 'LEAD.ONE@example.com', status: 'ready', name: 'Synthetic CSR Lead' },
        members: [
          { email: 'Csr.One@EXAMPLE.com', status: 'ready', name: 'Synthetic CSR One' },
          { email: 'csr.two@example.com', status: 'no_role', name: 'Synthetic KAM Two' },
          // An inactive user counts as not signed in.
          { email: 'gone@example.com', status: 'not_signed_in', name: null },
          { email: 'new@example.com', status: 'not_signed_in', name: null },
        ],
      },
    ]);
  });

  it('a lead needs CsrLead, not Csr', () => {
    const [team] = csrTeamsCheck([{ leadEmail: 'csr.one@example.com', memberEmails: [] }], USERS)!;
    expect(team!.lead.status).toBe('no_role');
  });

  it('reads the editor text as typed, and gives null while it is not a list of teams', () => {
    expect(csrTeamsCheck('[]', USERS)).toEqual([]);
    expect(
      csrTeamsCheck('[{"leadEmail":"lead.one@example.com","memberEmails":[]}]', USERS)![0]!.lead
        .status,
    ).toBe('ready');
    for (const draft of [
      '[{',
      '{}',
      '[{"leadEmail":1,"memberEmails":[]}]',
      '[{"leadEmail":"a"}]',
      '[null]',
    ]) {
      expect(csrTeamsCheck(draft, USERS), draft).toBeNull();
    }
  });
});
