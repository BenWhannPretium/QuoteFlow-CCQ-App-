import { describe, expect, it } from 'vitest';

import { checkClearedState, checkClearedStore, noteCheckCleared } from './cleared-notice';

const T1 = '2026-12-04T15:00:00.000Z';
const T2 = '2026-12-04T16:00:00.000Z';
const response = (checkClearedBySave?: boolean) => ({
  commercial: { terms: checkClearedBySave === undefined ? {} : { checkClearedBySave } },
});

describe('FB-41 (N1204-05): the "Terms checked" cleared notice', () => {
  it('is noted only when the save says its change cleared the check', () => {
    noteCheckCleared('CCQ-2026-90001', response(), T1);
    noteCheckCleared('CCQ-2026-90001', response(false), T1);
    expect(checkClearedStore.clearedAt('CCQ-2026-90001')).toBeUndefined();
    noteCheckCleared('CCQ-2026-90001', response(true), T1);
    expect(checkClearedStore.clearedAt('CCQ-2026-90001')).toBe(T1);
    checkClearedStore.forget('CCQ-2026-90001');
    expect(checkClearedStore.clearedAt('CCQ-2026-90001')).toBeUndefined();
  });

  it('shows while the check is clear, waits while the screen holds the old quote, goes once ticked again', () => {
    expect(checkClearedState(undefined, null)).toBe('hide');
    expect(checkClearedState(T1, null)).toBe('show');
    // The render between the save and the new quote still shows the check the change cleared.
    expect(checkClearedState(T1, T1)).toBe('hide');
    expect(checkClearedState(T1, T2)).toBe('forget');
    // Cleared from a screen that did not know the old check: any check given afterwards ends it.
    expect(checkClearedState(null, T2)).toBe('forget');
  });
});
