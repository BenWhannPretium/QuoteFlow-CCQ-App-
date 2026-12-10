import { describe, expect, it } from 'vitest';

import { DomainError } from '../errors';
import {
  colorLetdownValid,
  ENG_LIKE_ITEM_MAX_LENGTH_HARD,
  ENG_LIKE_ITEM_MAX_LENGTH_MIN,
  ENG_LIKE_ITEM_MAX_LENGTH_SEED,
  likeItemNoteIssue,
  parseLikeItemMaxLength,
} from './intake-fields';

describe('FB-46: color letdown ratio', () => {
  it('accepts blank, 0, 100 and two decimals', () => {
    for (const v of [null, undefined, 0, 2.5, 3.25, 100])
      expect(colorLetdownValid(v), String(v)).toBe(true);
  });
  it('refuses below 0, above 100, more than two decimals and non-numbers', () => {
    for (const v of [-0.01, 100.01, 1.234, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(colorLetdownValid(v), String(v)).toBe(false);
    }
  });
});

describe('FB-46: like-item note length (setting eng_like_item_max_length)', () => {
  it('defaults to the seed, 300', () => {
    expect(ENG_LIKE_ITEM_MAX_LENGTH_SEED).toBe(300);
    expect(parseLikeItemMaxLength(null)).toBe(300);
    expect(parseLikeItemMaxLength(undefined)).toBe(300);
  });
  it('accepts a whole number in range and refuses anything else', () => {
    expect(parseLikeItemMaxLength(ENG_LIKE_ITEM_MAX_LENGTH_MIN)).toBe(20);
    expect(parseLikeItemMaxLength(ENG_LIKE_ITEM_MAX_LENGTH_HARD)).toBe(2000);
    for (const bad of [19, 2001, 150.5, '300', true]) {
      expect(() => parseLikeItemMaxLength(bad), String(bad)).toThrow(DomainError);
    }
  });
  it('measures the note against the setting, not a fixed number', () => {
    expect(likeItemNoteIssue(null, 300)).toBeNull();
    expect(likeItemNoteIssue('x'.repeat(300), 300)).toBeNull();
    expect(likeItemNoteIssue('x'.repeat(301), 300)).toBe('Keep it to 300 characters');
    expect(likeItemNoteIssue('x'.repeat(301), 400)).toBeNull();
    expect(likeItemNoteIssue('x'.repeat(41), 40)).toBe('Keep it to 40 characters');
  });
});
