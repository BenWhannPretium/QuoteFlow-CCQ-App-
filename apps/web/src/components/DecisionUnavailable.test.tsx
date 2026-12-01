import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  DECISION_UNAVAILABLE,
  DecisionUnavailable,
  decisionBlockedReasons,
} from './DecisionUnavailable';

/** SL-07: the gate-decision dialog says why the caller cannot decide, from the API's reasons. */
describe('DecisionUnavailable', () => {
  const blocked = [
    { gateKey: 'G1', reasons: ['You cannot qualify an opportunity you own as KAM'] },
    { gateKey: 'G4', reasons: ['You cannot decide Final Review on a quote where you are the KAM'] },
  ];

  it('names the segregation rule for the gate being decided, and only that gate', () => {
    const html = renderToStaticMarkup(<DecisionUnavailable blocked={blocked} gateKey="G1" />);
    expect(html).toContain('You cannot qualify an opportunity you own as KAM.');
    expect(html).not.toContain('Final Review');
    expect(html).not.toContain(DECISION_UNAVAILABLE);
  });

  it('falls back to the generic sentence when no reason is known', () => {
    for (const b of [undefined, [], blocked]) {
      const html = renderToStaticMarkup(<DecisionUnavailable blocked={b} gateKey="G2" />);
      expect(html).toContain(DECISION_UNAVAILABLE);
    }
  });

  it('lists every reason for the gate', () => {
    expect(
      decisionBlockedReasons([{ gateKey: 'G4', reasons: ['A', 'B'] }, ...blocked], 'G4'),
    ).toEqual(['A', 'B', 'You cannot decide Final Review on a quote where you are the KAM']);
  });
});
