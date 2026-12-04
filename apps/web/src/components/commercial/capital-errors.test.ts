import { describe, expect, it } from 'vitest';

import { splitCapitalErrors } from './capital-errors';

const funding = {
  path: '/toolingFundingModel',
  message: 'Confirming the capital terms needs the funding model',
};
const mold = {
  path: '/termsMoldOwnership',
  message: 'Confirming the capital terms needs mold ownership',
};
const other = { path: '/', message: 'The quote is not in Final Review' };

describe('splitCapitalErrors (FB-37 fix-forward): a refused capital-terms save is never silent', () => {
  it('on the Commercial terms tab the funding-model refusal comes back on its own', () => {
    expect(splitCapitalErrors([funding, mold, other], false)).toEqual({
      listed: [other],
      funding,
    });
  });

  it('at Final Review the funding model is under its own field, like the other terms', () => {
    expect(splitCapitalErrors([funding, mold, other], true)).toEqual({
      listed: [other],
      funding: null,
    });
  });

  it('nothing refused: nothing to show', () => {
    expect(splitCapitalErrors([], false)).toEqual({ listed: [], funding: null });
  });
});
