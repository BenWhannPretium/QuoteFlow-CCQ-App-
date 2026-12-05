import { describe, expect, it, vi } from 'vitest';

import {
  FILE_LINK_GRACE_MS,
  LEAVE_UNSAVED_TEXT,
  SAVE_FIRST_TEXT,
  createUnsavedRegistry,
  fileLinkJustOpened,
  itemHasUnsaved,
  leaveUnsavedText,
  saveFirstText,
  withinFileLinkGrace,
} from './unsaved-changes';

describe('a file link opened from the page', () => {
  it('is let through only for the moment after it was opened', () => {
    expect(withinFileLinkGrace(1_000, 1_000)).toBe(true);
    expect(withinFileLinkGrace(1_000, 1_000 + FILE_LINK_GRACE_MS - 1)).toBe(true);
    expect(withinFileLinkGrace(1_000, 1_000 + FILE_LINK_GRACE_MS)).toBe(false);
    // A clock that moved back is not a download.
    expect(withinFileLinkGrace(1_000, 999)).toBe(false);
  });

  it('is not assumed when no file link was opened', () => {
    expect(fileLinkJustOpened()).toBe(false);
  });
});

/** UX-001: which cards on a quote hold typed values that are not saved yet. */
describe('the unsaved-changes registry', () => {
  it('starts with nothing unsaved', () => {
    const registry = createUnsavedRegistry();
    expect(registry.has('CCQ-2026-00001')).toBe(false);
    expect(registry.cards('CCQ-2026-00001')).toEqual([]);
  });

  it('a quote has unsaved changes while any of its cards does', () => {
    const registry = createUnsavedRegistry();
    registry.report('CCQ-2026-00001', 'solution', true);
    registry.report('CCQ-2026-00001', 'capacity', true);
    expect(registry.has('CCQ-2026-00001')).toBe(true);
    expect(registry.cards('CCQ-2026-00001')).toEqual(['solution', 'capacity']);

    // One card is saved: the other still holds typed values.
    registry.report('CCQ-2026-00001', 'solution', false);
    expect(registry.has('CCQ-2026-00001')).toBe(true);

    registry.report('CCQ-2026-00001', 'capacity', false);
    expect(registry.has('CCQ-2026-00001')).toBe(false);
  });

  it('keeps quotes apart', () => {
    const registry = createUnsavedRegistry();
    registry.report('CCQ-2026-00001', 'solution', true);
    expect(registry.has('CCQ-2026-00002')).toBe(false);
    // The same card name on another quote is another card.
    registry.report('CCQ-2026-00002', 'solution', false);
    expect(registry.has('CCQ-2026-00001')).toBe(true);
  });

  it('tells its listeners only when something changed', () => {
    const registry = createUnsavedRegistry();
    const listener = vi.fn();
    const stop = registry.subscribe(listener);

    registry.report('CCQ-2026-00001', 'solution', false); // was not unsaved: nothing to say
    expect(listener).not.toHaveBeenCalled();
    registry.report('CCQ-2026-00001', 'solution', true);
    registry.report('CCQ-2026-00001', 'solution', true); // the same again
    expect(listener).toHaveBeenCalledTimes(1);
    registry.report('CCQ-2026-00001', 'solution', false);
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    registry.report('CCQ-2026-00001', 'solution', true);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('itemHasUnsaved (switching items on a multi-item quote)', () => {
  it('is true only for the item whose own cards are unsaved', () => {
    const cards = ['solution:item-1', 'price-approval'];
    expect(itemHasUnsaved(cards, 'item-1')).toBe(true);
    expect(itemHasUnsaved(cards, 'item-2')).toBe(false);
    expect(itemHasUnsaved(['capacity:item-2', 'pack-out:item-2'], 'item-2')).toBe(true);
    expect(itemHasUnsaved([], 'item-1')).toBe(false);
  });

  it('reads a one-item quote, whose cards carry no item id', () => {
    expect(itemHasUnsaved(['solution:'], undefined)).toBe(true);
    expect(itemHasUnsaved(['price-approval'], undefined)).toBe(false);
  });
});

/**
 * FB-30 (N19-28): the capacity rows are on their own tab now. Both tabs stay on the page and report to
 * the same quote, so a capacity row typed on the Capacity tab still asks before the quote is left, and
 * still holds the item on both tabs (they show the same item).
 */
describe('a capacity row typed on the Capacity tab', () => {
  it('keeps the quote unsaved while the reader looks at another tab', () => {
    const registry = createUnsavedRegistry();
    registry.report('CCQ-2026-00001', 'capacity:item-1', true);
    // Nothing on the Engineering tab is unsaved; the quote still is (leaving it asks first).
    expect(registry.has('CCQ-2026-00001')).toBe(true);
    expect(itemHasUnsaved(registry.cards('CCQ-2026-00001'), 'item-1')).toBe(true);
    registry.report('CCQ-2026-00001', 'capacity:item-1', false);
    expect(registry.has('CCQ-2026-00001')).toBe(false);
  });
});

/** FB-43 (N1204-19): switching items keeps what was typed, and leaving names the items. */
describe('the leave question on a multi-item quote', () => {
  it('names the items with unsaved changes, in item order', () => {
    const registry = createUnsavedRegistry();
    registry.nameItems('CCQ-2026-00001', {
      'item-1': 'Item 1 (16 oz bottle)',
      'item-2': 'Item 2',
      'item-3': 'Item 3 (jar)',
    });
    registry.report('CCQ-2026-00001', 'pack-out:item-3', true);
    registry.report('CCQ-2026-00001', 'solution:item-1', true);
    registry.report('CCQ-2026-00001', 'price-approval', true);
    expect(registry.unsavedItemNames('CCQ-2026-00001')).toEqual([
      'Item 1 (16 oz bottle)',
      'Item 3 (jar)',
    ]);
    expect(leaveUnsavedText(registry.unsavedItemNames('CCQ-2026-00001'))).toBe(
      'You have unsaved changes on this quote (Item 1 (16 oz bottle) and Item 3 (jar)). Leave without saving?',
    );
    expect(registry.unsavedItemNames('CCQ-2026-00002')).toEqual([]);
  });

  it('is the plain question without item names', () => {
    expect(leaveUnsavedText([])).toBe(LEAVE_UNSAVED_TEXT);
    expect(leaveUnsavedText(['Item 2'])).toBe(
      'You have unsaved changes on this quote (Item 2). Leave without saving?',
    );
    expect(leaveUnsavedText(['Item 1', 'Item 2', 'Item 4'])).toContain(
      '(Item 1, Item 2 and Item 4)',
    );
  });
});

describe('saveFirstText (FB-43)', () => {
  it('is the plain line without item names (a one-item quote)', () => {
    expect(saveFirstText([])).toBe(SAVE_FIRST_TEXT);
  });
  it('names the items holding unsaved values', () => {
    expect(saveFirstText(['Item 2 (24 oz bottle)'])).toBe(
      'Save your changes first (Item 2 (24 oz bottle)).',
    );
    expect(saveFirstText(['Item 1', 'Item 2', 'Item 3'])).toBe(
      'Save your changes first (Item 1, Item 2 and Item 3).',
    );
  });
});
