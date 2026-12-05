import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '../errors';
import { KAM_ID, OTHER_ID, makeActor, makeQuote } from '../test-utils';
import {
  assertCan,
  assertHoldsPermission,
  can,
  canSeeCommercialFields,
  canSeeOverrideLog,
  holdsPermission,
  inScope,
  permissionsForRoles,
} from './can';
import { PERMISSION_MATRIX, rolesWithPermission } from './matrix';
import { PERMISSIONS } from '../types/permissions';
import { HANDOFF_ROLES, ROLES } from '../types/roles';
import type { Role } from '../types/roles';

/** Architecture §3.4, transcribed independently of matrix.ts (unqualified role-level view, no resource). */
const EXPECTED: Record<string, Role[]> = {
  'quote.create': ['KAM', 'SalesLeader', 'Admin'],
  'quote.read': [
    'KAM',
    'SalesLeader',
    'EngLead',
    'Engineer',
    'Pricing',
    'PricingLead',
    'Finance',
    // FB-16 (W13-15)
    'ProductionScheduler',
    'Approver',
    'Leadership',
    'Admin',
  ],
  // 2026-10-30: every role (no role enters data it cannot see). FB-42 (N1204-11; Ben, 2026-12-04): but
  // Finance, which uploads the payback model and sees nothing commercial.
  'quote.read.commercialFields': [
    'KAM',
    'SalesLeader',
    'EngLead',
    'Engineer',
    'Pricing',
    'PricingLead',
    'ProductionScheduler',
    'Approver',
    'Leadership',
    'Admin',
    'PostAward',
    // FB-35 (N1201-13)
    'NpiLead',
    'CsrLead',
    'Csr',
    // FB-42 (N1204-14)
    'ProductEngineer',
  ],
  'gate.G1.decide': ['SalesLeader'],
  'engQueue.read': ['EngLead', 'Engineer', 'ProductionScheduler', 'Leadership', 'Admin'],
  'queue.assign': ['EngLead', 'Admin'],
  'engReview.edit': ['EngLead'],
  'gate.G2.decide': ['EngLead'],
  'pricingQueue.read': ['Pricing', 'PricingLead', 'Leadership', 'Admin'],
  'pricingQueue.assign': ['PricingLead', 'Admin'],
  'quoting.edit': ['Pricing', 'PricingLead'],
  'gate.G3.submit': ['PricingLead'],
  // FB-07 (F-083): Finance owns the ROI; the pricing lead is the provisional fallback (A-032).
  'roi.upload': ['PricingLead', 'Finance', 'Admin'],
  // FB-21 (N17-21): Pricing holds it only on a quote assigned to them (qualified, see below).
  'payback.request': ['PricingLead'],
  // FB-42 (N1204-11): the payback side: Finance, and every role that holds quote.read.commercialFields.
  'roi.read': [
    'KAM',
    'SalesLeader',
    'EngLead',
    'Engineer',
    'Pricing',
    'PricingLead',
    'Finance',
    'ProductionScheduler',
    'Approver',
    'Leadership',
    'Admin',
    'PostAward',
    'NpiLead',
    'CsrLead',
    'Csr',
    'ProductEngineer',
  ],
  'finalReview.read': ['Approver', 'Leadership', 'Admin'],
  'gate.G4.decide': ['Approver'],
  // FB-08 (F-082, off until A-035)
  'finalReview.signoff': ['SalesLeader', 'Leadership'],
  'outcome.record': ['SalesLeader'],
  // FB-26 (N17-30): KAM own (qualified) and SalesLeader.
  'quote.requote': ['SalesLeader'],
  'outcome.assignOwner': ['SalesLeader'],
  'handoff.edit': ['SalesLeader', 'Admin'],
  // FB-36 (provisional): NpiLead / CsrLead hold them stage-qualified (checked below); Admin unrestricted.
  'handoff.review': ['Admin'],
  'handoff.assignCsr': ['Admin'],
  // FB-39 (N1203-13, provisional): KAM own and the NpiLead (stage-qualified) are checked below.
  'handoff.promiseDate': ['SalesLeader', 'Admin'],
  // FB-20 (F-070, provisional): every quote reader sees the offer letters (PostAward on Awarded
  // quotes, stage-qualified); KAM own, SalesLeader, Pricing, PricingLead and Admin generate one.
  'offer.read': [
    'KAM',
    'SalesLeader',
    'EngLead',
    'Engineer',
    'Pricing',
    'PricingLead',
    'Approver',
    'Leadership',
    'Admin',
    // FB-42 (N1204-11): not Finance (a letter prints the customer's piece prices).
    'ProductionScheduler',
  ],
  'offer.generate': ['SalesLeader', 'Pricing', 'PricingLead', 'Admin'],
  // B-26 (qualified grants, KAM own / Engineer assigned, are not in this role-level view)
  'gate.G6.decide': ['SalesLeader'],
  'terms.edit': ['SalesLeader', 'Pricing', 'PricingLead'],
  // FB-08 (F-021, F-068, T-007; D-003 provisional). The Approver's terms.finalize is stage-qualified.
  'terms.engineering.edit': ['EngLead'],
  'terms.finalize': [],
  'terms.exception.decide': ['PricingLead'],
  // FB-31 (N19-07): Leadership stands in for the CFO on the senior payment-terms tier.
  'terms.exception.decide.senior': ['Leadership'],
  'capitalFlag.edit': ['SalesLeader', 'EngLead', 'Pricing', 'PricingLead'],
  // FB-16: the Engineer (assigned) and the ProductionScheduler (assigned as scheduler) hold qualified
  // grants, which are not in this role-level view.
  'capacity.edit': ['EngLead'],
  // FB-39 (N1203-12): the assigned production scheduler only (qualified); the EngLead lost it.
  'capacity.signoff': [],
  'quote.escalate': ['SalesLeader', 'EngLead', 'Pricing', 'PricingLead', 'Approver', 'Admin'],
  'override.request': ['KAM', 'SalesLeader', 'EngLead', 'Pricing', 'PricingLead'],
  'override.approve': ['SalesLeader', 'Admin'],
  'override.revert': ['SalesLeader', 'EngLead', 'Admin'],
  'overrideLog.read': ['Leadership', 'Admin'],
  'audit.read': ['Leadership', 'Admin'],
  'attachment.upload': ['KAM', 'SalesLeader', 'EngLead', 'Engineer', 'Pricing', 'PricingLead'],
  'attachment.removeAny': ['Admin'],
  'export.csv': [
    'KAM',
    'SalesLeader',
    'EngLead',
    'Pricing',
    'PricingLead',
    'Approver',
    'Leadership',
    'Admin',
  ],
  'analytics.read': [
    'SalesLeader',
    'EngLead',
    'Pricing',
    'PricingLead',
    'Approver',
    'Leadership',
    'Admin',
  ],
  'config.read': ['Leadership', 'Admin'],
  'config.manage': ['Admin'],
  'feedback.submit': [
    'KAM',
    'SalesLeader',
    'EngLead',
    'Engineer',
    'Pricing',
    'PricingLead',
    'Approver',
    'Leadership',
    'Admin',
  ],
  'feedback.triage': ['Admin'],
  // FB-38 (N1203-10, provisional): the outer bound only. Who may flag a given quote is the current gate's
  // configured decider (`canFlagField`, field-flags.test.ts covers allowed and denied for every role).
  'quote.flagField': ['KAM', 'SalesLeader', 'EngLead', 'PricingLead', 'Approver'],
  // FB-40 (N1204-01): the outer bound only. When (Quoting, or the lead's late first choice after G3) is
  // planCostingColumnChoice (costing-columns.test.ts covers allowed and denied for every role).
  'quoting.chooseCostingColumn': ['Pricing', 'PricingLead', 'Admin'],
};

describe('FB-38 quote.flagField', () => {
  it('is held by exactly the roles that hold some gate decider permission', () => {
    const deciders = new Set(
      (Object.keys(PERMISSION_MATRIX) as (keyof typeof PERMISSION_MATRIX)[])
        .filter((p) => p.startsWith('gate.'))
        .flatMap((p) => Object.keys(PERMISSION_MATRIX[p])),
    );
    expect(new Set(Object.keys(PERMISSION_MATRIX['quote.flagField']))).toEqual(deciders);
  });
});

describe('permission matrix', () => {
  it('covers every permission', () => {
    expect(Object.keys(PERMISSION_MATRIX).sort()).toEqual([...PERMISSIONS].sort());
  });

  it.each(PERMISSIONS)('%s: role-level grants match architecture §3.4', (permission) => {
    for (const role of ROLES) {
      // The hand-off roles' other grants are stage-qualified: checked per stage below. Their figures
      // (quote.read.commercialFields, FB-42's roi.read) are unqualified: the quote's own read scopes them.
      if (
        HANDOFF_ROLES.includes(role) &&
        permission !== 'quote.read.commercialFields' &&
        permission !== 'roi.read'
      ) {
        continue;
      }
      expect(can(makeActor(role), permission), `${role} / ${permission}`).toBe(
        EXPECTED[permission]!.includes(role),
      );
    }
  });

  it('lists roles per permission', () => {
    expect(rolesWithPermission('config.manage')).toEqual(['Admin']);
  });

  it.each(HANDOFF_ROLES)('%s (a hand-off role) has no grant other than reading quotes', (role) => {
    const granted = PERMISSIONS.filter((p) => rolesWithPermission(p).includes(role));
    // FB-20 (reviewed 2026-11-16): offer.read, the letters of a quote it reads (read-only). FB-35: the
    // three new hand-off roles hold exactly what PostAward holds. FB-36: the NPI hand-off lead assigns
    // the NPI project engineer, a CSR lead the CSR; FB-39: the NPI hand-off lead also sets the promise
    // date (a deliberate exception, provisional); nothing else.
    const fb36: Partial<Record<string, string[]>> = {
      NpiLead: ['handoff.review', 'handoff.promiseDate'],
      CsrLead: ['handoff.assignCsr'],
    };
    // FB-42 (N1204-11, N1204-14): roi.read like every role that sees the figures; ProductEngineer holds
    // exactly what PostAward holds.
    expect(granted).toEqual([
      'quote.read',
      'quote.read.commercialFields',
      ...(fb36[role] ?? []),
      'offer.read',
      'roi.read',
    ]);
  });

  it('FB-36: the assignment permissions go to the leads and Admin, nobody else', () => {
    expect(rolesWithPermission('handoff.review')).toEqual(['NpiLead', 'Admin']);
    expect(rolesWithPermission('handoff.assignCsr')).toEqual(['CsrLead', 'Admin']);
  });

  it('FB-39 (N1203-13): the promise date: KAM own, SalesLeader, the NPI hand-off lead at hand-off, Admin', () => {
    expect(rolesWithPermission('handoff.promiseDate')).toEqual([
      'KAM',
      'SalesLeader',
      'NpiLead',
      'Admin',
    ]);
    const handoff = makeQuote('COMMIT_HANDOFF');
    expect(can(makeActor('KAM', { userId: KAM_ID }), 'handoff.promiseDate', handoff)).toBe(true);
    expect(can(makeActor('KAM'), 'handoff.promiseDate', handoff)).toBe(false); // not their quote
    expect(can(makeActor('SalesLeader'), 'handoff.promiseDate', handoff)).toBe(true);
    expect(can(makeActor('Admin'), 'handoff.promiseDate', handoff)).toBe(true);
    expect(can(makeActor('NpiLead'), 'handoff.promiseDate', handoff)).toBe(true);
    expect(can(makeActor('NpiLead'), 'handoff.promiseDate', makeQuote('AWARDED'))).toBe(true);
    expect(can(makeActor('NpiLead'), 'handoff.promiseDate', makeQuote('QUOTING'))).toBe(false);
    // No other post-award role, and nobody else.
    for (const role of ROLES.filter(
      (r) => !['KAM', 'SalesLeader', 'NpiLead', 'Admin'].includes(r),
    )) {
      expect(can(makeActor(role, { userId: KAM_ID }), 'handoff.promiseDate', handoff), role).toBe(
        false,
      );
    }
  });
});

describe('qualified grants', () => {
  it('quote.requote (FB-26): KAM only on their own quote, any SalesLeader, no one else', () => {
    const kam = makeActor('KAM', { userId: KAM_ID });
    expect(can(kam, 'quote.requote', makeQuote('EXPIRED'))).toBe(true);
    expect(can(makeActor('KAM'), 'quote.requote', makeQuote('EXPIRED'))).toBe(false);
    expect(can(makeActor('SalesLeader'), 'quote.requote', makeQuote('EXPIRED'))).toBe(true);
    for (const role of [
      'EngLead',
      'Pricing',
      'PricingLead',
      'Approver',
      'Leadership',
      'Admin',
    ] as const) {
      expect(can(makeActor(role), 'quote.requote', makeQuote('EXPIRED'))).toBe(false);
    }
  });

  it('outcome.record: KAM only on their own quote', () => {
    const kam = makeActor('KAM', { userId: KAM_ID });
    expect(can(kam, 'outcome.record', makeQuote('CUSTOMER_DECISION'))).toBe(true);
    expect(can(makeActor('KAM'), 'outcome.record', makeQuote('CUSTOMER_DECISION'))).toBe(false);
    expect(can(kam, 'outcome.record')).toBe(false); // qualified grant needs a resource
    expect(can(makeActor('SalesLeader'), 'outcome.record', makeQuote('CUSTOMER_DECISION'))).toBe(
      true,
    );
  });

  it('FB-21: a pricer asks Finance for payback only on a quote assigned to them; the lead on any', () => {
    const pricer = makeActor('Pricing');
    const mine = makeQuote('QUOTING', { assignedPricerId: pricer.userId });
    const theirs = makeQuote('QUOTING', { assignedPricerId: KAM_ID });
    const nobody = makeQuote('QUOTING', { assignedPricerId: null });
    expect(can(pricer, 'payback.request', mine)).toBe(true);
    expect(can(pricer, 'payback.request', theirs)).toBe(false);
    expect(can(pricer, 'payback.request', nobody)).toBe(false);
    expect(can(pricer, 'payback.request')).toBe(false);
    expect(can(makeActor('PricingLead'), 'payback.request', theirs)).toBe(true);
    for (const role of ['Finance', 'KAM', 'Engineer', 'Approver', 'Admin'] as const) {
      expect(can(makeActor(role), 'payback.request', mine), role).toBe(false);
    }
  });

  it('B-26: G6, terms and escalation follow the KAM own / Engineer assigned qualifiers', () => {
    const own = makeQuote('COMMIT_HANDOFF');
    expect(can(makeActor('KAM', { userId: KAM_ID }), 'gate.G6.decide', own)).toBe(true);
    expect(can(makeActor('KAM'), 'gate.G6.decide', own)).toBe(false);
    expect(can(makeActor('KAM', { userId: KAM_ID }), 'terms.edit', own)).toBe(true);
    const eng = makeQuote('ENG_REVIEW', { assignedEngineerId: OTHER_ID });
    expect(can(makeActor('Engineer'), 'quote.escalate', eng)).toBe(true);
    expect(can(makeActor('Engineer'), 'capitalFlag.edit', eng)).toBe(true);
    expect(can(makeActor('Engineer', { userId: KAM_ID }), 'quote.escalate', eng)).toBe(false);
    expect(can(makeActor('Leadership'), 'quote.escalate', eng)).toBe(false);
  });

  it('FB-08: Engineering edits MOQ and funding on assigned quotes; the approver finalizes in Final Review', () => {
    const eng = makeQuote('ENG_REVIEW', { assignedEngineerId: OTHER_ID });
    expect(can(makeActor('Engineer'), 'terms.engineering.edit', eng)).toBe(true);
    expect(can(makeActor('Engineer', { userId: KAM_ID }), 'terms.engineering.edit', eng)).toBe(
      false,
    );
    expect(can(makeActor('EngLead'), 'terms.engineering.edit', eng)).toBe(true);
    expect(can(makeActor('KAM', { userId: KAM_ID }), 'terms.engineering.edit', eng)).toBe(false);
    expect(can(makeActor('Approver'), 'terms.finalize', makeQuote('FINAL_REVIEW'))).toBe(true);
    expect(can(makeActor('Approver'), 'terms.finalize', makeQuote('QUOTING'))).toBe(false);
    expect(can(makeActor('PricingLead'), 'terms.finalize', makeQuote('FINAL_REVIEW'))).toBe(false);
  });

  it('engReview.edit: Engineer only when assigned; EngLead always', () => {
    const quote = makeQuote('ENG_REVIEW', { assignedEngineerId: OTHER_ID });
    expect(can(makeActor('Engineer'), 'engReview.edit', quote)).toBe(true);
    expect(can(makeActor('Engineer', { userId: KAM_ID }), 'engReview.edit', quote)).toBe(false);
    expect(can(makeActor('Engineer'), 'engReview.edit', makeQuote('ENG_REVIEW'))).toBe(false);
    expect(can(makeActor('EngLead', { userId: KAM_ID }), 'engReview.edit', quote)).toBe(true);
  });

  it('FB-16: capacity.edit and capacity.signoff follow the scheduler assigned to the quote', () => {
    const quote = makeQuote('ENG_REVIEW', {
      assignedEngineerId: KAM_ID,
      assignedSchedulerId: OTHER_ID,
    });
    const scheduler = makeActor('ProductionScheduler');
    expect(can(scheduler, 'capacity.edit', quote)).toBe(true);
    expect(can(scheduler, 'capacity.signoff', quote)).toBe(true);
    // Another scheduler, or the same person on a quote with no scheduler: no.
    const other = makeActor('ProductionScheduler', { userId: KAM_ID });
    expect(can(other, 'capacity.edit', quote)).toBe(false);
    expect(can(other, 'capacity.signoff', quote)).toBe(false);
    expect(can(scheduler, 'capacity.edit', makeQuote('ENG_REVIEW'))).toBe(false);
    expect(can(scheduler, 'capacity.signoff')).toBe(false); // a qualified grant needs a resource
    // The scheduler never edits the engineer's part, and decides no gate.
    expect(can(scheduler, 'engReview.edit', quote)).toBe(false);
    expect(can(scheduler, 'terms.engineering.edit', quote)).toBe(false);
    expect(can(scheduler, 'gate.G2.decide', quote)).toBe(false);
    expect(can(scheduler, 'queue.assign', quote)).toBe(false);
    // The engineer keeps the capacity rows on their own quotes; the sign-off is not theirs.
    const engineer = makeActor('Engineer', { userId: KAM_ID });
    expect(can(engineer, 'capacity.edit', quote)).toBe(true);
    expect(can(makeActor('Engineer'), 'capacity.edit', quote)).toBe(false);
    expect(can(engineer, 'capacity.signoff', quote)).toBe(false);
    expect(can(makeActor('EngLead'), 'capacity.edit', quote)).toBe(true);
    // FB-39 (N1203-12): the lead keeps the rows but no longer signs capacity off.
    expect(can(makeActor('EngLead'), 'capacity.signoff', quote)).toBe(false);
    expect(can(makeActor('Admin'), 'capacity.signoff', quote)).toBe(false);
  });

  it('override.approve: EngLead only for priority and queue overrides', () => {
    const lead = makeActor('EngLead');
    expect(can(lead, 'override.approve', { overrideField: 'priority_tier' })).toBe(true);
    expect(can(lead, 'override.approve', { overrideField: 'queue_position' })).toBe(true);
    expect(can(lead, 'override.approve', { overrideField: 'ship_to' })).toBe(false);
    expect(can(lead, 'override.approve', {})).toBe(false);
    expect(can(makeActor('SalesLeader'), 'override.approve', { overrideField: 'ship_to' })).toBe(
      true,
    );
  });

  // FB-35 (N1201-13, provisional): from the award on. PostAward read Closed – Won only until FB-35.
  const READABLE = ['COMMIT_HANDOFF', 'AWARDED'];
  const NOT_READABLE = [
    'INTAKE',
    'ENG_REVIEW',
    'QUOTING',
    'FINAL_REVIEW',
    'CUSTOMER_DECISION',
    'CLOSED_LOST',
    'DECLINED',
    'EXPIRED',
    'REDIRECTED',
    'NOT_AUTHORIZED',
  ];
  it.each(HANDOFF_ROLES)(
    '%s reads a quote and its letters in Commit & Hand Off and Closed – Won only',
    (role) => {
      const actor = makeActor(role);
      for (const stage of READABLE) {
        expect(can(actor, 'quote.read', makeQuote(stage)), stage).toBe(true);
        expect(can(actor, 'offer.read', makeQuote(stage)), stage).toBe(true);
        expect(can(actor, 'quote.read.commercialFields', makeQuote(stage)), stage).toBe(true);
      }
      for (const stage of NOT_READABLE) {
        expect(can(actor, 'quote.read', makeQuote(stage)), stage).toBe(false);
        expect(can(actor, 'offer.read', makeQuote(stage)), stage).toBe(false);
        expect(can(actor, 'quote.read.commercialFields', makeQuote(stage)), stage).toBe(false);
      }
      expect(can(actor, 'quote.read', {})).toBe(false);
    },
  );

  it.each(HANDOFF_ROLES)(
    '%s edits nothing, in any stage (FB-36: but its own assignment)',
    (role) => {
      const actor = makeActor(role, { userId: KAM_ID });
      const reads = ['quote.read', 'quote.read.commercialFields', 'offer.read', 'roi.read'];
      // FB-36: the NPI hand-off lead's and a CSR lead's assignment, from the award on.
      // FB-39 (N1203-13): the NPI hand-off lead also sets the promise date (provisional).
      const own: Partial<Record<string, string[]>> = {
        NpiLead: ['handoff.review', 'handoff.promiseDate'],
        CsrLead: ['handoff.assignCsr'],
      };
      for (const stage of [...READABLE, ...NOT_READABLE]) {
        for (const permission of PERMISSIONS.filter((p) => !reads.includes(p))) {
          expect(can(actor, permission, makeQuote(stage)), `${stage} / ${permission}`).toBe(
            (own[role] ?? []).includes(permission) && READABLE.includes(stage),
          );
        }
      }
    },
  );

  it('unions permissions across roles', () => {
    const both = makeActor(['KAM', 'Approver']);
    expect(can(both, 'gate.G4.decide')).toBe(true);
    expect(can(both, 'quote.create')).toBe(true);
    expect(can(makeActor([]), 'quote.read')).toBe(false);
  });
});

describe('data scope', () => {
  const quote = makeQuote('QUOTING', { region: 'NA-East', accountId: 'acct-1' });

  it('owner scope: a KAM cannot read another KAM’s quote', () => {
    const owner = makeActor('KAM', { userId: KAM_ID, scope: { type: 'owner' } });
    const stranger = makeActor('KAM', { userId: OTHER_ID, scope: { type: 'owner' } });
    expect(can(owner, 'quote.read', quote)).toBe(true);
    expect(can(stranger, 'quote.read', quote)).toBe(false);
  });

  it('all scope: a KAM can read any quote', () => {
    expect(
      can(makeActor('KAM', { userId: OTHER_ID, scope: { type: 'all' } }), 'quote.read', quote),
    ).toBe(true);
  });

  it('region scope', () => {
    const scoped = (values: string[]) => makeActor('KAM', { scope: { type: 'region', values } });
    expect(can(scoped(['NA-East', 'EU']), 'quote.read', quote)).toBe(true);
    expect(can(scoped(['EU']), 'quote.read', quote)).toBe(false);
    expect(can(scoped(['NA-East']), 'quote.read', makeQuote('QUOTING'))).toBe(false); // resource has no region
  });

  it('account_list scope', () => {
    const scoped = (values: string[]) =>
      makeActor('KAM', { scope: { type: 'account_list', values } });
    expect(can(scoped(['acct-1']), 'quote.read', quote)).toBe(true);
    expect(can(scoped(['acct-2']), 'quote.read', quote)).toBe(false);
    expect(can(scoped(['acct-1']), 'quote.read', makeQuote('QUOTING'))).toBe(false);
  });

  it('owner scope: an Engineer sees quotes assigned to them, a KAM does not via assignment', () => {
    const resource = { kamUserId: KAM_ID, assignedEngineerId: OTHER_ID };
    const engineer = makeActor('Engineer', { userId: OTHER_ID, scope: { type: 'owner' } });
    expect(inScope(engineer, resource)).toBe(true);
    expect(inScope(engineer, { kamUserId: KAM_ID, assignedEngineerId: null })).toBe(false);
    const kam = makeActor('KAM', { userId: OTHER_ID, scope: { type: 'owner' } });
    expect(inScope(kam, resource)).toBe(false);
  });

  it('FB-16 owner scope: a ProductionScheduler sees quotes they are assigned to as scheduler', () => {
    const resource = {
      kamUserId: KAM_ID,
      assignedEngineerId: KAM_ID,
      assignedSchedulerId: OTHER_ID,
    };
    const scheduler = makeActor('ProductionScheduler', {
      userId: OTHER_ID,
      scope: { type: 'owner' },
    });
    expect(inScope(scheduler, resource)).toBe(true);
    expect(can(scheduler, 'quote.read', resource)).toBe(true);
    expect(can(scheduler, 'capacity.edit', resource)).toBe(true);
    // Not another scheduler's quote, not an unassigned one, and not through the engineer's column.
    expect(inScope(scheduler, { ...resource, assignedSchedulerId: KAM_ID })).toBe(false);
    expect(inScope(scheduler, { ...resource, assignedSchedulerId: null })).toBe(false);
    expect(
      inScope(scheduler, { kamUserId: KAM_ID, assignedEngineerId: OTHER_ID }),
      'the engineer column is not the scheduler column',
    ).toBe(false);
    // An Engineer is not in scope through the scheduler column either.
    const engineer = makeActor('Engineer', { userId: OTHER_ID, scope: { type: 'owner' } });
    expect(inScope(engineer, resource)).toBe(false);
    // With scope `all` the scheduler reads every quote but still edits only their own.
    const all = makeActor('ProductionScheduler', { userId: OTHER_ID });
    expect(can(all, 'quote.read', { ...resource, assignedSchedulerId: KAM_ID })).toBe(true);
    expect(can(all, 'capacity.edit', { ...resource, assignedSchedulerId: KAM_ID })).toBe(false);
  });

  it('owner scope narrows KAM and Engineer only: the roles RLS shows every quote still decide', () => {
    for (const role of ['EngLead', 'PricingLead', 'Approver', 'SalesLeader', 'Admin'] as const) {
      const actor = makeActor(role, { userId: OTHER_ID, scope: { type: 'owner' } });
      expect(inScope(actor, quote), role).toBe(true);
    }
    const lead = makeActor('EngLead', { userId: OTHER_ID, scope: { type: 'owner' } });
    expect(can(lead, 'gate.G2.decide', quote)).toBe(true);
  });

  describe('FB-35: a hand-off role is scoped by the stage, as row-level security scopes it', () => {
    const SCOPES = [
      { type: 'all' },
      { type: 'owner' },
      { type: 'region', values: ['EU'] },
      { type: 'account_list', values: ['acct-9'] },
    ] as const;
    const handoff = makeQuote('COMMIT_HANDOFF', { region: 'NA-East', accountId: 'acct-1' });
    const awarded = makeQuote('AWARDED', { region: 'NA-East', accountId: 'acct-1' });
    const earlier = makeQuote('FINAL_REVIEW', { region: 'NA-East', accountId: 'acct-1' });

    it.each(HANDOFF_ROLES)(
      '%s reads a quote from the award on under every scope type, and none earlier',
      (role) => {
        for (const scope of SCOPES) {
          const actor = makeActor(role, { userId: OTHER_ID, scope });
          expect(can(actor, 'quote.read', handoff), scope.type).toBe(true);
          expect(can(actor, 'quote.read', awarded), scope.type).toBe(true);
          expect(can(actor, 'offer.read', awarded), scope.type).toBe(true);
          expect(can(actor, 'quote.read.commercialFields', handoff), scope.type).toBe(true);
          expect(can(actor, 'quote.read', earlier), scope.type).toBe(false);
          expect(can(actor, 'quote.read.commercialFields', earlier), scope.type).toBe(false);
        }
      },
    );

    it('is not one of the roles that see every quote: inScope still narrows them', () => {
      for (const role of HANDOFF_ROLES) {
        const actor = makeActor(role, { userId: OTHER_ID, scope: { type: 'owner' } });
        expect(inScope(actor, handoff), role).toBe(false);
      }
    });

    it('a region-scoped KAM who is also a CSR reads as CSR and still cannot edit as KAM', () => {
      // The quote is the KAM's own, outside their region.
      const actor = makeActor(['KAM', 'Csr'], {
        userId: KAM_ID,
        scope: { type: 'region', values: ['EU'] },
      });
      expect(can(actor, 'quote.read', handoff)).toBe(true);
      expect(can(actor, 'quote.read', awarded)).toBe(true);
      expect(can(actor, 'offer.read', handoff)).toBe(true);
      expect(can(actor, 'handoff.edit', handoff)).toBe(false);
      expect(can(actor, 'gate.G6.decide', handoff)).toBe(false);
      expect(can(actor, 'outcome.record', handoff)).toBe(false);
      expect(can(actor, 'attachment.upload', handoff)).toBe(false);
      expect(can(actor, 'offer.generate', handoff)).toBe(false);
      // Earlier stages stay the KAM's region scope: not read, not edited.
      expect(can(actor, 'quote.read', earlier)).toBe(false);
      // Inside the region the KAM role works as before.
      const inRegion = makeQuote('COMMIT_HANDOFF', { region: 'EU', accountId: 'acct-1' });
      expect(can(actor, 'handoff.edit', inRegion)).toBe(true);
      expect(can(actor, 'quote.read', { ...earlier, region: 'EU' })).toBe(true);
    });

    it('an owner-scoped KAM who is also an NPI hand-off lead reads other KAMs’ awards only', () => {
      const actor = makeActor(['KAM', 'NpiLead'], { userId: OTHER_ID, scope: { type: 'owner' } });
      expect(can(actor, 'quote.read', handoff)).toBe(true);
      expect(can(actor, 'handoff.edit', handoff)).toBe(false);
      expect(can(actor, 'quote.read', earlier)).toBe(false);
    });
  });

  it('owner scope with no kamUserId on the resource denies', () => {
    expect(inScope(makeActor('KAM', { scope: { type: 'owner' } }), {})).toBe(false);
  });

  it('scope narrows a role grant but never widens it', () => {
    expect(can(makeActor('Engineer', { scope: { type: 'all' } }), 'config.manage', quote)).toBe(
      false,
    );
  });
});

describe('assertCan', () => {
  it('passes silently when allowed', () => {
    expect(() => assertCan(makeActor('Admin'), 'config.manage')).not.toThrow();
  });

  it('throws a typed ForbiddenError when denied', () => {
    expect(() => assertCan(makeActor('KAM'), 'config.manage')).toThrow(ForbiddenError);
    try {
      assertCan(makeActor('KAM'), 'config.manage');
    } catch (error) {
      expect(error).toMatchObject({ code: 'NOT_PERMITTED', permission: 'config.manage' });
    }
  });
});

describe('visibility helpers', () => {
  it('override log: Leadership and Admin only', () => {
    for (const role of ROLES) {
      expect(canSeeOverrideLog(makeActor(role)), role).toBe(
        role === 'Leadership' || role === 'Admin',
      );
    }
  });

  it('commercial fields', () => {
    expect(canSeeCommercialFields(makeActor('Pricing'))).toBe(true);
    expect(canSeeCommercialFields(makeActor('KAM'))).toBe(true);
    expect(canSeeCommercialFields(makeActor('Engineer'))).toBe(true);
    expect(canSeeCommercialFields(makeActor([]))).toBe(false);
  });
});

describe('holdsPermission (route-level check)', () => {
  it('counts qualified grants, which can() without a resource does not', () => {
    const kam = makeActor('KAM');
    expect(can(kam, 'outcome.record')).toBe(false);
    expect(holdsPermission(kam, 'outcome.record')).toBe(true);
    expect(holdsPermission(makeActor('Engineer'), 'engReview.edit')).toBe(true);
    // FB-16: the scheduler passes the capacity route gates; the service checks the assignment.
    expect(holdsPermission(makeActor('ProductionScheduler'), 'capacity.edit')).toBe(true);
    expect(holdsPermission(makeActor('ProductionScheduler'), 'capacity.signoff')).toBe(true);
    expect(holdsPermission(makeActor('ProductionScheduler'), 'engReview.edit')).toBe(false);
  });

  it('denies roles with no grant at all', () => {
    expect(holdsPermission(makeActor('Leadership'), 'quote.create')).toBe(false);
    expect(() => assertHoldsPermission(makeActor('Leadership'), 'quote.create')).toThrow(
      ForbiddenError,
    );
    expect(() => assertHoldsPermission(makeActor('KAM'), 'quote.create')).not.toThrow();
  });

  it('matches the matrix for every role and permission', () => {
    for (const role of ROLES) {
      for (const permission of PERMISSIONS) {
        expect(holdsPermission({ roles: [role] }, permission)).toBe(
          PERMISSION_MATRIX[permission][role] !== undefined,
        );
      }
    }
  });

  it('permissionsForRoles is the union across roles, in matrix order', () => {
    expect(permissionsForRoles([])).toEqual([]);
    expect(permissionsForRoles(['Approver'])).toContain('gate.G4.decide');
    const multi = permissionsForRoles(['SalesLeader', 'Approver']);
    expect(multi).toEqual(PERMISSIONS.filter((p) => multi.includes(p)));
    expect(multi).toEqual(expect.arrayContaining(['gate.G1.decide', 'gate.G4.decide']));
  });
});
