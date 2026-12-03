import { describe, expect, it } from 'vitest';

import {
  HANDOFF_RECEIVING_ROLES_SEED,
  handoffFromAward,
  planHandoff,
  type HandoffValues,
} from './handoff';
import {
  CSR_ROLE,
  NO_HANDOFF_ASSIGNMENTS,
  NPI_ENGINEER_ROLE,
  awaitingNpiAssignment,
  handoffAcceptanceLockErrors,
  planHandoffAssignment,
  type HandoffAssignee,
  type HandoffAssignments,
} from './handoff-assignment';
import {
  HANDOFF_TYPES,
  handoffReviewerRoles,
  planCsrAssigned,
  planHandoffReviewRequested,
  planNpiEngineerAssigned,
  resolveDeliveries,
} from '../notifications/recipients';
import { asUserId } from '../types/ids';

// 2026-12-02 15:00 UTC = 09:00 US Central, so the Central calendar date is 2026-12-02.
const NOW = new Date('2026-12-02T15:00:00Z');
const LATER = new Date('2026-12-05T15:00:00Z');
const LEAD = 'user-npi-lead';
const KAM = 'user-kam';

const opened = handoffFromAward({
  reasonCode: 'po',
  acceptedAt: '2026-12-01',
  acceptanceDocumentUrl: null,
})!;

const engineer = (over: Partial<HandoffAssignee> = {}): HandoffAssignee => ({
  id: 'user-eng-1',
  displayName: 'Robin Vale',
  active: true,
  roles: [NPI_ENGINEER_ROLE],
  ...over,
});
const csr = (over: Partial<HandoffAssignee> = {}): HandoffAssignee => ({
  id: 'user-csr-1',
  displayName: 'Casey Lund',
  active: true,
  roles: [CSR_ROLE],
  ...over,
});

const plan = (over: Partial<Parameters<typeof planHandoffAssignment>[0]> = {}) =>
  planHandoffAssignment({
    kind: 'npi',
    enabled: true,
    stageKey: 'COMMIT_HANDOFF',
    current: opened,
    assignments: null,
    assignee: engineer(),
    actorId: LEAD,
    now: NOW,
    receivingRoles: HANDOFF_RECEIVING_ROLES_SEED,
    ...over,
  });

describe('planHandoffAssignment: the NPI project engineer (FB-36 B.2)', () => {
  it('the first assignment accepts the hand-off: who, when, the accepted-by date and the receiving fields', () => {
    const p = plan();
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.accepted).toBe(true);
    expect(p.unchanged).toBe(false);
    expect(p.previousId).toBeNull();
    expect(p.assignments).toEqual({
      ...NO_HANDOFF_ASSIGNMENTS,
      npiEngineerId: 'user-eng-1',
      npiAssignedBy: LEAD,
      npiAssignedAt: NOW,
    });
    expect(p.values).toMatchObject({
      completedAt: NOW,
      completedBy: LEAD,
      acceptedOn: '2026-12-02',
      receivingRole: 'npi_post_award_pm',
      receivingRoleOther: null,
      receivingContactName: 'Robin Vale',
    });
    // Nothing else on the record moves.
    expect(p.values.cerStatus).toBe(opened.cerStatus);
    expect(p.values.acceptanceEvidence).toBe('po');
  });

  it('the accepted-by date is the US Central calendar date', () => {
    // 2026-12-03 03:00 UTC is still 2026-12-02 in Central.
    const p = plan({ now: new Date('2026-12-03T03:00:00Z') });
    expect(p.ok && p.values.acceptedOn).toBe('2026-12-02');
  });

  it('leaves the receiving role empty when an Admin removed npi_post_award_pm from the list', () => {
    const p = plan({ receivingRoles: [{ code: 'commercial_activation', label: 'CA' }] });
    expect(p.ok).toBe(true);
    expect(p.ok && p.values.receivingRole).toBeNull();
    expect(p.ok && p.values.completedAt).toEqual(NOW);
  });

  it('a reassignment changes the engineer and keeps the acceptance and its date', () => {
    const first = plan();
    if (!first.ok) throw new Error('first');
    const p = plan({
      current: first.values,
      assignments: first.assignments,
      assignee: engineer({ id: 'user-eng-2', displayName: 'Jo Park' }),
      now: LATER,
    });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.accepted).toBe(false);
    expect(p.previousId).toBe('user-eng-1');
    expect(p.values).toBe(first.values);
    expect(p.values.acceptedOn).toBe('2026-12-02');
    expect(p.values.receivingContactName).toBe('Robin Vale');
    expect(p.assignments).toMatchObject({
      npiEngineerId: 'user-eng-2',
      npiAssignedAt: LATER,
    });
  });

  it('a hand-off the KAM accepted by hand keeps every acceptance field; only the npi_* columns change', () => {
    const byHand: HandoffValues = {
      ...opened,
      receivingRole: 'commercial_activation',
      receivingContactName: 'Someone in CA',
      acceptedOn: '2026-11-30',
      completedAt: new Date('2026-11-30T16:00:00Z'),
      completedBy: KAM,
    };
    const p = plan({ current: byHand });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.accepted).toBe(false);
    expect(p.values).toBe(byHand);
    expect(p.assignments.npiEngineerId).toBe('user-eng-1');
    expect(p.assignments.csrUserId).toBeNull();
  });

  it('assigning the same engineer again changes nothing', () => {
    const first = plan();
    if (!first.ok) throw new Error('first');
    const p = plan({ current: first.values, assignments: first.assignments, now: LATER });
    expect(p).toMatchObject({ ok: true, unchanged: true, accepted: false });
    expect(p.ok && p.assignments.npiAssignedAt).toEqual(NOW);
  });

  it('keeps an existing CSR assignment', () => {
    const withCsr: HandoffAssignments = {
      ...NO_HANDOFF_ASSIGNMENTS,
      csrUserId: 'user-csr-1',
      csrAssignedBy: 'user-csr-lead',
      csrAssignedAt: NOW,
    };
    const p = plan({ assignments: withCsr });
    expect(p.ok && p.assignments.csrUserId).toBe('user-csr-1');
  });

  it('is refused when the setting is off', () => {
    const p = plan({ enabled: false });
    expect(p).toMatchObject({ ok: false, status: 409 });
    expect(!p.ok && p.errors[0]!.code).toBe('ASSIGNMENT_OFF');
  });

  it.each(['INTAKE', 'ENG_REVIEW', 'CUSTOMER_DECISION', 'CLOSED_LOST'])(
    'is refused in %s (only Commit & Hand Off and Closed – Won)',
    (stageKey) => {
      const p = plan({ stageKey });
      expect(p).toMatchObject({ ok: false, status: 409 });
      expect(!p.ok && p.errors[0]!.code).toBe('NOT_AWARDED');
    },
  );

  it('is allowed on a Closed – Won quote', () => {
    expect(plan({ stageKey: 'AWARDED' }).ok).toBe(true);
  });

  it('is refused before the award opened the record', () => {
    expect(plan({ current: null })).toMatchObject({ ok: false, status: 409 });
  });

  it.each([
    ['nobody', null],
    ['an inactive user', engineer({ active: false })],
    ['a user without PostAward', engineer({ roles: ['Engineer', 'NpiLead'] })],
    ['a CSR', csr()],
  ])('refuses %s', (_label, assignee) => {
    const p = plan({ assignee });
    expect(p).toMatchObject({ ok: false, status: 422 });
    expect(!p.ok && p.errors[0]).toMatchObject({ code: 'INVALID_ASSIGNEE', field: 'userId' });
  });
});

describe('planHandoffAssignment: the CSR (FB-36 C.2)', () => {
  const csrPlan = (over: Partial<Parameters<typeof planHandoffAssignment>[0]> = {}) =>
    plan({ kind: 'csr', assignee: csr(), actorId: 'user-csr-lead', ...over });

  it('records the CSR and never touches the acceptance', () => {
    const p = csrPlan();
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.accepted).toBe(false);
    expect(p.values).toBe(opened);
    expect(p.values.completedAt).toBeNull();
    expect(p.assignments).toEqual({
      ...NO_HANDOFF_ASSIGNMENTS,
      csrUserId: 'user-csr-1',
      csrAssignedBy: 'user-csr-lead',
      csrAssignedAt: NOW,
    });
  });

  it('a change keeps the NPI assignment and names the previous CSR', () => {
    const before: HandoffAssignments = {
      npiEngineerId: 'user-eng-1',
      npiAssignedBy: LEAD,
      npiAssignedAt: NOW,
      csrUserId: 'user-csr-0',
      csrAssignedBy: 'user-csr-lead',
      csrAssignedAt: NOW,
    };
    const p = csrPlan({ assignments: before, now: LATER });
    expect(p.ok && p.previousId).toBe('user-csr-0');
    expect(p.ok && p.assignments).toMatchObject({
      npiEngineerId: 'user-eng-1',
      csrUserId: 'user-csr-1',
      csrAssignedAt: LATER,
    });
  });

  it('only an active Csr; only with its own setting on; only after the award', () => {
    expect(csrPlan({ assignee: engineer() })).toMatchObject({ ok: false, status: 422 });
    expect(csrPlan({ assignee: csr({ active: false }) })).toMatchObject({ ok: false });
    expect(csrPlan({ enabled: false })).toMatchObject({ ok: false, status: 409 });
    const off = csrPlan({ enabled: false });
    expect(!off.ok && off.errors[0]!.message).toMatch(/CSR/);
    expect(csrPlan({ stageKey: 'FINAL_REVIEW' })).toMatchObject({ ok: false, status: 409 });
  });
});

describe('NO_HANDOFF_ASSIGNMENTS: a new award resets the assignments', () => {
  it('is all null and frozen', () => {
    expect(Object.values(NO_HANDOFF_ASSIGNMENTS).every((v) => v === null)).toBe(true);
    expect(Object.keys(NO_HANDOFF_ASSIGNMENTS).sort()).toEqual([
      'csrAssignedAt',
      'csrAssignedBy',
      'csrUserId',
      'npiAssignedAt',
      'npiAssignedBy',
      'npiEngineerId',
    ]);
    expect(Object.isFrozen(NO_HANDOFF_ASSIGNMENTS)).toBe(true);
  });
});

describe('handoffAcceptanceLockErrors (FB-36 B.4)', () => {
  const accepted: HandoffValues = {
    ...opened,
    receivingRole: 'npi_post_award_pm',
    receivingContactName: 'Robin Vale',
    acceptedOn: '2026-12-02',
    completedAt: NOW,
    completedBy: LEAD,
  };

  it('with the setting off, nothing is locked', () => {
    expect(
      handoffAcceptanceLockErrors({
        enabled: false,
        current: opened,
        edit: { receivingRole: 'other', complete: true, acceptedOn: '2026-12-01' },
      }),
    ).toEqual([]);
  });

  it('refuses a change to each of the four acceptance controls', () => {
    const errors = handoffAcceptanceLockErrors({
      enabled: true,
      current: opened,
      edit: {
        receivingRole: 'commercial_activation',
        receivingContactName: 'X',
        acceptedOn: '2026-12-01',
        complete: true,
      },
    });
    expect(errors.map((e) => e.field)).toEqual([
      'receivingRole',
      'receivingContactName',
      'acceptedOn',
      'complete',
    ]);
    expect(errors.every((e) => e.code === 'ACCEPTANCE_BY_ASSIGNMENT')).toBe(true);
    expect(errors[0]!.message).toMatch(/NPI hand-off lead/);
  });

  it('refuses re-opening an accepted hand-off and a change of the receiving team', () => {
    expect(
      handoffAcceptanceLockErrors({ enabled: true, current: accepted, edit: { complete: false } }),
    ).toHaveLength(1);
    expect(
      handoffAcceptanceLockErrors({
        enabled: true,
        current: accepted,
        edit: { receivingRoleOther: 'A team' },
      }).map((e) => e.field),
    ).toEqual(['receivingRole']);
  });

  it('a key sent with the value it already has is not a change, and the rest of the card saves', () => {
    expect(
      handoffAcceptanceLockErrors({
        enabled: true,
        current: accepted,
        edit: {
          receivingRole: 'npi_post_award_pm',
          receivingContactName: ' Robin Vale ',
          acceptedOn: '2026-12-02',
          complete: true,
          cerStatus: 'approved',
          cerId: 'CER-1',
          notes: 'ok',
          cerReady: true,
        },
      }),
    ).toEqual([]);
    expect(
      handoffAcceptanceLockErrors({
        enabled: true,
        current: null,
        edit: { receivingRole: null, receivingContactName: '' },
      }),
    ).toEqual([]);
  });
});

describe('awaitingNpiAssignment (the next step and G6 read the same fact)', () => {
  const base = { enabled: true, stageKey: 'COMMIT_HANDOFF', completedAt: null, hasRecord: true };
  it('waits while the setting is on, in Commit & Hand Off, and the hand-off is not accepted', () => {
    expect(awaitingNpiAssignment(base)).toBe(true);
  });
  it('does not wait once accepted (by an assignment or by hand), when off, elsewhere or with no record', () => {
    expect(awaitingNpiAssignment({ ...base, completedAt: NOW })).toBe(false);
    expect(awaitingNpiAssignment({ ...base, completedAt: '2026-12-02T15:00:00Z' })).toBe(false);
    expect(awaitingNpiAssignment({ ...base, enabled: false })).toBe(false);
    expect(awaitingNpiAssignment({ ...base, stageKey: 'AWARDED' })).toBe(false);
    expect(awaitingNpiAssignment({ ...base, hasRecord: false })).toBe(false);
  });
});

describe('who is told (FB-36 notices)', () => {
  const members = (role: string) =>
    ({
      NpiLead: [asUserId('npi-1'), asUserId('npi-2')],
      CsrLead: [asUserId('csrl-1')],
      Admin: [asUserId('admin-1')],
    })[role] ?? [];

  it('the reviewers are the roles holding the permission, Admin left out', () => {
    expect(handoffReviewerRoles('npi')).toEqual(['NpiLead']);
    expect(handoffReviewerRoles('csr')).toEqual(['CsrLead']);
  });

  it('the award tells every NPI hand-off lead (or CSR lead) once, and no Admin', () => {
    const npi = resolveDeliveries(planHandoffReviewRequested('npi'), members, 'user-kam');
    expect(npi.map((d) => [d.userId, d.type])).toEqual([
      ['npi-1', HANDOFF_TYPES.handoffNpiReview],
      ['npi-2', HANDOFF_TYPES.handoffNpiReview],
    ]);
    const csrs = resolveDeliveries(planHandoffReviewRequested('csr'), members, 'user-kam');
    expect(csrs.map((d) => [d.userId, d.type])).toEqual([
      ['csrl-1', HANDOFF_TYPES.handoffCsrReview],
    ]);
  });

  it('an NPI assignment tells the engineer and the KAM, once each, not the lead who assigned', () => {
    const entries = planNpiEngineerAssigned(asUserId('eng-1'), { kamUserId: asUserId(KAM) });
    expect(resolveDeliveries(entries, members, LEAD).map((d) => [d.userId, d.type])).toEqual([
      ['eng-1', HANDOFF_TYPES.handoffAssigned],
      [KAM, HANDOFF_TYPES.handoffAccepted],
    ]);
    // The KAM assigning themselves (an Admin who is also the KAM) is not told twice.
    expect(
      resolveDeliveries(
        planNpiEngineerAssigned(asUserId(KAM), { kamUserId: asUserId(KAM) }),
        members,
        LEAD,
      ),
    ).toHaveLength(1);
  });

  it('a CSR assignment tells the CSR only', () => {
    expect(
      resolveDeliveries(planCsrAssigned(asUserId('csr-1')), members, 'csrl-1').map((d) => [
        d.userId,
        d.type,
        d.asAssignee,
      ]),
    ).toEqual([['csr-1', HANDOFF_TYPES.handoffAssigned, true]]);
  });
});

describe('planHandoff with the acceptance locked (FB-36 review: never stuck after an assignment)', () => {
  const ONLY_CA = [{ code: 'commercial_activation', label: 'Commercial Activation' }];
  const assigned = (receivingRoles = HANDOFF_RECEIVING_ROLES_SEED) => {
    const p = plan({ receivingRoles });
    if (!p.ok) throw new Error('assignment');
    return p.values;
  };
  const save = (current: HandoffValues, receivingRoles: typeof ONLY_CA, locked: boolean) =>
    planHandoff({
      stageKey: 'COMMIT_HANDOFF',
      current,
      edit: { cerStatus: 'not_required', notes: 'Synthetic' },
      actorId: KAM,
      now: LATER,
      receivingRoles,
      acceptanceLocked: locked,
    });

  it('saves the rest of the card when the assignment left the receiving role empty', () => {
    const current = assigned(ONLY_CA);
    expect(current.receivingRole).toBeNull();
    const p = save(current, ONLY_CA, true);
    expect(p.ok).toBe(true);
    expect(p.ok && p.values).toMatchObject({
      cerStatus: 'not_required',
      completedAt: NOW,
      completedBy: LEAD,
      receivingRole: null,
    });
  });

  it('saves when an Admin removed the stored receiving role from the list after the assignment', () => {
    const current = assigned();
    expect(current.receivingRole).toBe('npi_post_award_pm');
    const p = save(current, ONLY_CA, true);
    expect(p.ok && p.values.receivingRole).toBe('npi_post_award_pm');
  });

  it('without the lock (the setting off) the checks are exactly as before', () => {
    const empty = save(assigned(ONLY_CA), ONLY_CA, false);
    expect(empty.ok).toBe(false);
    expect(!empty.ok && empty.errors.map((e) => e.field)).toEqual(['receivingRole']);
    const removed = save(assigned(), ONLY_CA, false);
    expect(!removed.ok && removed.errors.map((e) => e.field)).toEqual(['receivingRole']);
  });
});
