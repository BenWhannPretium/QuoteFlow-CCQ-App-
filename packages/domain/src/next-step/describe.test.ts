import { describe, expect, it } from 'vitest';

import {
  NEXT_STEP_PARTY_WORDS,
  decisionLabel,
  describeNextStep,
  holdSummary,
  nextStepNextText,
  type DescribableNextStep,
} from './describe';
import {
  NEXT_STEP_PARTIES,
  NEXT_STEP_PARTS,
  NEXT_STEP_PLACES,
  NEXT_STEP_STATES,
  nextStep,
  type NextStepWork,
} from './index';
import { hybridConfig } from '../workflow/seeds/hybrid';

const step = (over: Partial<DescribableNextStep>): DescribableNextStep => ({
  waitingOn: 'nobody',
  personName: null,
  state: 'at_gate',
  gateKey: null,
  place: null,
  yourMove: false,
  hold: null,
  ...over,
});

const NO_WORK: NextStepWork = {
  assigneeId: null,
  assigneeName: null,
  submittedAt: null,
  canAssign: false,
  canWork: false,
  canReview: false,
};

describe('describeNextStep (FB-36, N1201-05)', () => {
  it('words every party plainly', () => {
    for (const party of NEXT_STEP_PARTIES) {
      expect(NEXT_STEP_PARTY_WORDS[party]).toMatch(/^[A-Za-z][A-Za-z -]+$/);
    }
  });

  // Thousands of combinations: the checks run in plain JS and the test asserts once at the end, so a
  // busy CI runner stays well inside the timeout. Every failure names its combination.
  it(
    'every state, for every party, place, part and gate, yields a plain sentence',
    {
      timeout: 30_000,
    },
    () => {
      const gates = [null, ...hybridConfig.gates.map((g) => g.key)];
      const failures: string[] = [];
      let checked = 0;
      for (const state of NEXT_STEP_STATES) {
        for (const waitingOn of NEXT_STEP_PARTIES) {
          for (const place of [null, ...NEXT_STEP_PLACES]) {
            for (const part of [undefined, ...NEXT_STEP_PARTS]) {
              for (const yourMove of [false, true]) {
                for (const gateKey of gates) {
                  const text = describeNextStep(
                    step({
                      state,
                      waitingOn,
                      place,
                      part,
                      yourMove,
                      gateKey,
                      personName: 'A. Person',
                    }),
                    gateKey ? 'Some gate' : null,
                  );
                  const where = `${state}/${waitingOn}/${String(place)}/${String(part)}/yourMove=${String(yourMove)}/${String(gateKey)}`;
                  if (text.trim().length === 0) failures.push(`${where}: empty`);
                  if (!/\.$/.test(text)) failures.push(`${where}: no full stop: ${text}`);
                  if (/undefined|null|\[object/.test(text)) {
                    failures.push(`${where}: leaks a placeholder: ${text}`);
                  }
                  checked++;
                }
              }
            }
          }
        }
      }
      expect(failures).toEqual([]);
      expect(checked).toBeGreaterThan(1000);
    },
  );

  it('every step the engine returns, at every stage of the seeded workflow, yields a sentence', () => {
    for (const { key: stageKey } of hybridConfig.stages) {
      for (const status of ['active', 'on_hold', 'closed'] as const) {
        for (const awaitingNpi of [false, true]) {
          const s = nextStep(hybridConfig, {
            stageKey,
            status,
            readerId: 'r',
            readerRoles: ['KAM'],
            kam: { id: 'k', name: 'K' },
            reworkSince: null,
            hold: null,
            work: { engineering: NO_WORK, pricing: NO_WORK },
            payback: { waiting: false, canUpload: false },
            decidableGateKeys: [],
            handoff: {
              awaitingNpi: awaitingNpi && stageKey === 'COMMIT_HANDOFF',
              canAssignNpi: false,
            },
          });
          expect(describeNextStep(s).length, `${stageKey}/${status}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('the hand-off: who is waited on and what happens next', () => {
    const review = step({
      waitingOn: 'npi_lead',
      state: 'handoff_review',
      place: 'handoff',
      gateKey: 'G6',
    });
    expect(describeNextStep(review)).toBe(
      'Waiting on: the NPI hand-off lead. Next: assign an NPI project engineer (post-award).',
    );
    expect(describeNextStep({ ...review, yourMove: true })).toBe(
      'Waiting on you. Next: assign an NPI project engineer (post-award).',
    );
  });

  it('keeps the existing wording (the web’s strings)', () => {
    expect(describeNextStep(step({ state: 'closed' }))).toBe('Closed. No next step.');
    expect(
      describeNextStep(
        step({ waitingOn: 'kam', personName: 'Dana Whitfield', state: 'at_gate', gateKey: 'G6' }),
      ),
    ).toBe('Waiting on: the KAM (Dana Whitfield). Next: commit and hand off.');
    expect(
      describeNextStep(step({ waitingOn: 'pricing_lead', state: 'unassigned', place: 'quoting' })),
    ).toBe('Waiting on: the pricing lead. Next: assign a pricer.');
    expect(
      describeNextStep(
        step({
          waitingOn: 'kam',
          state: 'on_hold',
          hold: { reasonLabel: 'Awaiting input', ownerName: 'A. Stone', reviewDate: '2026-12-01' },
        }),
      ),
    ).toBe(
      'On hold: Awaiting input. Owner: A. Stone. Review by Dec 1, 2026. A decision by the KAM ends the hold.',
    );
    expect(describeNextStep(step({ waitingOn: 'nobody', state: 'on_hold' }))).toBe('On hold.');
    expect(
      nextStepNextText(step({ state: 'in_progress', place: null, waitingOn: 'kam' })),
    ).toBeNull();
  });

  it('decisionLabel and holdSummary', () => {
    expect(decisionLabel('G2')).toBe('Decide feasibility');
    expect(decisionLabel('G9', 'Custom gate')).toBe('Decide: Custom gate');
    expect(decisionLabel('G9')).toBe('Decide: G9');
    expect(holdSummary({})).toBe('On hold');
    expect(holdSummary({ ownerName: 'A' })).toBe('On hold. Owner: A.');
    expect(holdSummary({ reviewDate: 'soon' })).toBe('On hold. Review by soon.');
  });
});
