import { describe, expect, it } from 'vitest';

import { PROMISE_DATE_REASON_MAX, planPromiseDate } from './handoff';

// FB-39 (N1203-13, provisional): the promise date at Commit & Hand Off.
const base = { stageKey: 'COMMIT_HANDOFF', hasRecord: true, current: null };
const codes = (plan: ReturnType<typeof planPromiseDate>) =>
  plan.ok ? [] : plan.errors.map((e) => [e.code, e.field]);

describe('planPromiseDate', () => {
  it('sets a first date with no reason', () => {
    expect(planPromiseDate({ ...base, promiseDate: '2027-04-01' })).toEqual({
      ok: true,
      changed: true,
      from: null,
      to: '2027-04-01',
      reason: null,
    });
    // A reason given the first time is kept.
    expect(
      planPromiseDate({ ...base, promiseDate: '2027-04-01', reason: ' Verbal award call ' }),
    ).toMatchObject({ ok: true, reason: 'Verbal award call' });
  });

  it('a change or a clear of a date already set needs a reason; both dates come back', () => {
    const set = { ...base, current: '2027-04-01' };
    const noReason = planPromiseDate({ ...set, promiseDate: '2027-05-01' });
    expect(noReason.ok === false && noReason.status).toBe(422);
    expect(codes(noReason)).toEqual([['NOTE_REQUIRED', 'reason']]);
    expect(codes(planPromiseDate({ ...set, promiseDate: null, reason: '  ' }))).toEqual([
      ['NOTE_REQUIRED', 'reason'],
    ]);
    expect(
      planPromiseDate({ ...set, promiseDate: '2027-05-01', reason: 'Tooling slipped' }),
    ).toEqual({
      ok: true,
      changed: true,
      from: '2027-04-01',
      to: '2027-05-01',
      reason: 'Tooling slipped',
    });
    expect(planPromiseDate({ ...set, promiseDate: null, reason: 'Entered in error' })).toEqual({
      ok: true,
      changed: true,
      from: '2027-04-01',
      to: null,
      reason: 'Entered in error',
    });
  });

  it('the same date again changes nothing and needs no reason', () => {
    expect(
      planPromiseDate({ ...base, current: '2027-04-01', promiseDate: '2027-04-01', reason: 'x' }),
    ).toEqual({ ok: true, changed: false, from: '2027-04-01', to: '2027-04-01', reason: null });
    expect(planPromiseDate({ ...base, promiseDate: null })).toMatchObject({
      ok: true,
      changed: false,
    });
  });

  it('refuses a date that is not a calendar date, and a long reason', () => {
    expect(codes(planPromiseDate({ ...base, promiseDate: '2027-02-30x' }))).toEqual([
      ['INVALID_VALUE', 'promiseDate'],
    ]);
    expect(codes(planPromiseDate({ ...base, promiseDate: 'soon' }))).toEqual([
      ['INVALID_VALUE', 'promiseDate'],
    ]);
    expect(
      codes(
        planPromiseDate({
          ...base,
          promiseDate: '2027-04-01',
          reason: 'x'.repeat(PROMISE_DATE_REASON_MAX + 1),
        }),
      ),
    ).toEqual([['INVALID_VALUE', 'reason']]);
  });

  it('only once the award opened the hand-off record, in Commit & Hand Off or Closed – Won', () => {
    expect(planPromiseDate({ ...base, stageKey: 'AWARDED', promiseDate: '2027-04-01' }).ok).toBe(
      true,
    );
    for (const stageKey of [
      'ENG_REVIEW',
      'QUOTING',
      'FINAL_REVIEW',
      'CUSTOMER_DECISION',
      'CLOSED_LOST',
    ]) {
      const plan = planPromiseDate({ ...base, stageKey, promiseDate: '2027-04-01' });
      expect(plan.ok === false && plan.status, stageKey).toBe(409);
      expect(codes(plan), stageKey).toEqual([['NOT_AWARDED', 'promiseDate']]);
    }
    const noRecord = planPromiseDate({ ...base, hasRecord: false, promiseDate: '2027-04-01' });
    expect(codes(noRecord)).toEqual([['NOT_AWARDED', 'promiseDate']]);
  });
});
