import { describe, expect, it } from 'vitest';

import {
  canFlagField,
  FIELD_FLAG_NOTE_MAX_SEED,
  fieldFlagChangeErrors,
  fieldFlagErrors,
  fieldFlagNoteMax,
  fieldFlagsEnabled,
  FLAGGABLE_INTAKE_FIELDS,
} from './index';
import { PERMISSION_MATRIX } from '../policy/matrix';
import { makeActor, makeQuote } from '../test-utils';
import { ROLES, type Role } from '../types/roles';
import { hybridConfig } from '../workflow/seeds';

const on = { enabled: true, submitted: true };

describe('FB-38 flag a field: who may flag', () => {
  // The stage each back-to-KAM gate sits at in the seed, and the role that decides it.
  const gates: [stage: string, decider: Role][] = [
    ['INTAKE', 'SalesLeader'],
    ['ENG_REVIEW', 'EngLead'],
    ['QUOTING', 'PricingLead'],
  ];

  for (const [stage, decider] of gates) {
    for (const role of ROLES) {
      const allowed = role === decider;
      it(`${stage}: ${role} ${allowed ? 'may' : 'may not'} flag`, () => {
        expect(canFlagField(hybridConfig, makeQuote(stage), makeActor(role), on)).toBe(allowed);
      });
    }
  }

  it('nobody flags at a gate with no send-back to the KAM (Final Review, Customer Decision, hand-off)', () => {
    for (const stage of ['FINAL_REVIEW', 'CUSTOMER_DECISION', 'COMMIT_HANDOFF', 'AWARDED']) {
      for (const role of ROLES) {
        expect(canFlagField(hybridConfig, makeQuote(stage), makeActor(role), on)).toBe(false);
      }
    }
  });

  it('switched off, nobody flags', () => {
    for (const [stage, decider] of gates) {
      expect(
        canFlagField(hybridConfig, makeQuote(stage), makeActor(decider), {
          enabled: false,
          submitted: true,
        }),
      ).toBe(false);
    }
  });

  it('a quote that is not submitted (back with its KAM) or closed is not flagged', () => {
    const lead = makeActor('SalesLeader');
    expect(
      canFlagField(hybridConfig, makeQuote('INTAKE'), lead, { enabled: true, submitted: false }),
    ).toBe(false);
    expect(
      canFlagField(
        hybridConfig,
        makeQuote('ENG_REVIEW', { status: 'closed' }),
        makeActor('EngLead'),
        on,
      ),
    ).toBe(false);
  });

  it('follows the gate config, not a role list: switch the send-back off and nobody flags', () => {
    const config = structuredClone(hybridConfig);
    config.outcomes.find((o) => o.gateKey === 'G2' && o.key === 'rework')!.active = false;
    expect(canFlagField(config, makeQuote('ENG_REVIEW'), makeActor('EngLead'), on)).toBe(false);
    // G3 still sends back to the KAM.
    expect(canFlagField(config, makeQuote('QUOTING'), makeActor('PricingLead'), on)).toBe(true);
  });

  it('follows the gate config: a different decider permission moves who may flag', () => {
    const config = structuredClone(hybridConfig);
    config.gates.find((g) => g.key === 'G2')!.deciderPermission = 'gate.G1.decide';
    expect(canFlagField(config, makeQuote('ENG_REVIEW'), makeActor('EngLead'), on)).toBe(false);
    expect(canFlagField(config, makeQuote('ENG_REVIEW'), makeActor('SalesLeader'), on)).toBe(true);
  });

  it('quote.flagField is the outer bound: the roles that decide a gate', () => {
    expect(Object.keys(PERMISSION_MATRIX['quote.flagField']).sort()).toEqual(
      ['Approver', 'EngLead', 'KAM', 'PricingLead', 'SalesLeader'].sort(),
    );
  });
});

describe('FB-38 flag a field: the note and the field', () => {
  it('the note limit comes from the setting, the seed (200) when it is missing or out of bounds', () => {
    expect(fieldFlagNoteMax(120)).toBe(120);
    expect(fieldFlagNoteMax(500)).toBe(500);
    expect(FIELD_FLAG_NOTE_MAX_SEED).toBe(200);
    for (const bad of [undefined, null, '120', 19, 501, 12.5]) {
      expect(fieldFlagNoteMax(bad)).toBe(200);
    }
  });

  it('only a literal true switches it on', () => {
    expect(fieldFlagsEnabled(true)).toBe(true);
    for (const v of [false, 'true', 1, null, undefined]) expect(fieldFlagsEnabled(v)).toBe(false);
  });

  it('the note is required and kept to the limit (characters, not bytes)', () => {
    const ok = { fieldKey: 'market', note: 'x'.repeat(120) };
    expect(fieldFlagErrors(ok, 120)).toEqual([]);
    expect(fieldFlagErrors({ ...ok, note: 'é'.repeat(120) }, 120)).toEqual([]);
    expect(fieldFlagErrors({ ...ok, note: 'x'.repeat(121) }, 120).map((e) => e.field)).toEqual([
      'note',
    ]);
    expect(fieldFlagErrors({ ...ok, note: '   ' }, 120).map((e) => e.code)).toEqual([
      'NOTE_REQUIRED',
    ]);
  });

  it('a request field takes no item; an item field needs one; an unknown field is refused', () => {
    const item = '019a0000-0000-7000-8000-000000000001';
    expect(fieldFlagErrors({ fieldKey: 'resin', itemKey: item, note: 'n' }, 200)).toEqual([]);
    expect(fieldFlagErrors({ fieldKey: 'resin', note: 'n' }, 200).map((e) => e.field)).toEqual([
      'itemKey',
    ]);
    expect(
      fieldFlagErrors({ fieldKey: 'market', itemKey: item, note: 'n' }, 200).map((e) => e.field),
    ).toEqual(['itemKey']);
    for (const fieldKey of ['customer', 'sf_opportunity_id', 'constructor', '']) {
      expect(fieldFlagErrors({ fieldKey, note: 'n' }, 200).map((e) => e.field)).toEqual([
        'fieldKey',
      ]);
    }
    expect(Object.keys(FLAGGABLE_INTAKE_FIELDS).length).toBeGreaterThan(30);
  });

  it('only the person who flagged it changes it, while it is open and not sent', () => {
    const me = makeActor('EngLead');
    const mine = { flaggedBy: me.userId, gateDecisionId: null, clearedAt: null };
    expect(fieldFlagChangeErrors(me, mine)).toEqual([]);
    expect(fieldFlagChangeErrors(me, { ...mine, flaggedBy: 'someone-else' })[0]!.code).toBe(
      'NOT_PERMITTED',
    );
    expect(fieldFlagChangeErrors(me, { ...mine, gateDecisionId: 'd' })[0]!.code).toBe(
      'INVALID_STATE',
    );
    expect(
      fieldFlagChangeErrors(me, { ...mine, clearedAt: new Date('2026-12-03T15:00:00Z') })[0]!.code,
    ).toBe('INVALID_STATE');
  });
});
