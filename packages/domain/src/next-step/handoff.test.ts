import { describe, expect, it } from 'vitest';

import { nextStep, partyOfRoles, type NextStepFacts, type NextStepWork } from './index';
import type { Role } from '../types/roles';
import { hybridConfig } from '../workflow/seeds/hybrid';

const KAM = { id: 'user-kam', name: 'Dana Whitfield' };
const NO_WORK: NextStepWork = {
  assigneeId: null,
  assigneeName: null,
  submittedAt: null,
  canAssign: false,
  canWork: false,
  canReview: false,
};

function facts(
  stageKey: string,
  reader: { id?: string; roles: Role[] },
  over: Partial<NextStepFacts> = {},
): NextStepFacts {
  return {
    stageKey,
    status: 'active',
    readerId: reader.id ?? 'user-reader',
    readerRoles: reader.roles,
    kam: KAM,
    reworkSince: null,
    hold: null,
    work: { engineering: NO_WORK, pricing: NO_WORK },
    payback: { waiting: false, canUpload: false },
    decidableGateKeys: [],
    ...over,
  };
}

const step = (...args: Parameters<typeof facts>) => nextStep(hybridConfig, facts(...args));

describe('FB-36 (N1201-11): the hand-off waits on the NPI hand-off lead', () => {
  const awaiting = { handoff: { awaitingNpi: true, canAssignNpi: true } };
  const decidable = { decidableGateKeys: ['G6'] };

  it('with the hand-off not accepted, the quote waits on the NPI hand-off lead, at the hand-off card', () => {
    expect(step('COMMIT_HANDOFF', { roles: ['NpiLead'] }, awaiting)).toEqual({
      waitingOn: 'npi_lead',
      personName: null,
      state: 'handoff_review',
      since: null,
      gateKey: 'G6',
      place: 'handoff',
      yourMove: true,
      hold: null,
    });
  });

  it('it is the reader’s move only when the server would accept their assignment', () => {
    const cannot = { handoff: { awaitingNpi: true, canAssignNpi: false } };
    expect(step('COMMIT_HANDOFF', { roles: ['NpiLead'] }, cannot).yourMove).toBe(false);
    // The KAM waits too: G6 cannot advance until the hand-off is accepted.
    expect(
      step('COMMIT_HANDOFF', { id: KAM.id, roles: ['KAM'] }, { ...awaiting, ...decidable }),
    ).toMatchObject({ waitingOn: 'npi_lead', state: 'handoff_review', yourMove: false });
    // Admin may assign (so a quote is never stuck) but a quote never waits on Admin.
    expect(step('COMMIT_HANDOFF', { roles: ['Admin'] }, awaiting).yourMove).toBe(false);
    expect(partyOfRoles(['NpiLead'])).toBe('npi_lead');
  });

  it('once accepted (by an assignment, or by hand with no engineer) it waits on the KAM at G6 as before', () => {
    const accepted = { handoff: { awaitingNpi: false, canAssignNpi: true }, ...decidable };
    expect(step('COMMIT_HANDOFF', { id: KAM.id, roles: ['KAM'] }, accepted)).toMatchObject({
      waitingOn: 'kam',
      personName: 'Dana Whitfield',
      state: 'at_gate',
      gateKey: 'G6',
      yourMove: true,
    });
    expect(step('COMMIT_HANDOFF', { roles: ['NpiLead'] }, accepted).state).toBe('at_gate');
  });

  it('with the setting off (no hand-off facts, or awaitingNpi false) nothing changes', () => {
    const kam = { id: KAM.id, roles: ['KAM'] as Role[] };
    expect(step('COMMIT_HANDOFF', kam, decidable)).toEqual(
      step('COMMIT_HANDOFF', kam, {
        ...decidable,
        handoff: { awaitingNpi: false, canAssignNpi: false },
      }),
    );
  });

  it('a hold and a closed quote still win', () => {
    expect(
      step('COMMIT_HANDOFF', { roles: ['NpiLead'] }, { ...awaiting, status: 'on_hold' }).state,
    ).toBe('on_hold');
    expect(step('AWARDED', { roles: ['NpiLead'] }, { ...awaiting, status: 'closed' }).state).toBe(
      'closed',
    );
  });
});
