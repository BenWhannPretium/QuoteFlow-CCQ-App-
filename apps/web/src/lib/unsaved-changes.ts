import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { useFormDrafts } from './synced-form';

/**
 * UX-001: which cards on a quote hold typed values that are not saved yet.
 *
 * Each editable card on the Engineering and Quoting tabs reports its own state
 * (`useReportUnsaved`). Anything that must not act on stale values asks the quote
 * (`useHasUnsavedChanges`): "Submit to lead" waits, and leaving the page asks first.
 *
 * A card reports what is true now, on every render: a save, a section that locks and a refetch
 * that brings the saved values level with the form all report "nothing unsaved" by themselves.
 * A card that leaves the screen is forgotten.
 */

/** The line shown beside a button that waits for a save. */
export const SAVE_FIRST_TEXT = 'Save your changes first.';
/** The question asked before leaving a quote with unsaved changes. */
export const LEAVE_UNSAVED_TEXT = 'You have unsaved changes on this quote. Leave without saving?';
/**
 * FB-43 (N1204-19): the leave question names the items with unsaved changes on a multi-item quote
 * ("… on Item 1 (16 oz bottle) and Item 2. Leave without saving?"); without names it is the plain one.
 */
export function leaveUnsavedText(itemNames: readonly string[]): string {
  if (itemNames.length === 0) return LEAVE_UNSAVED_TEXT;
  return `You have unsaved changes on this quote (${nameList(itemNames)}). Leave without saving?`;
}
/** The names joined for a sentence: "A", "A and B", "A, B and C". */
function nameList(names: readonly string[]): string {
  return names.length === 1
    ? names[0]!
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;
}
/**
 * FB-43: the line beside a button that waits for a save names the items holding unsaved values on a
 * multi-item quote ("Save your changes first (Item 2 (24 oz bottle))."); without names it is the plain one.
 */
export function saveFirstText(itemNames: readonly string[]): string {
  return itemNames.length === 0
    ? SAVE_FIRST_TEXT
    : `Save your changes first (${nameList(itemNames)}).`;
}
/**
 * The question asked before switching to another item while this item's cards have unsaved changes that
 * would be lost. FB-43 (N1204-19): only for a card that does not keep its typed values per item (the
 * Capacity tab's rows); the Engineering tab's cards keep theirs, so a switch asks nothing.
 */
export const SWITCH_ITEM_UNSAVED_TEXT =
  'You have unsaved changes on this item. Switch to the other item without saving?';

export interface UnsavedRegistry {
  /** A card says whether it has unsaved changes. `false` forgets the card. */
  report: (quoteNumber: string, cardId: string, dirty: boolean) => void;
  /** Whether any card on the quote has unsaved changes. */
  has: (quoteNumber: string) => boolean;
  /** The cards with unsaved changes on the quote, in the order they became unsaved. */
  cards: (quoteNumber: string) => string[];
  /**
   * FB-43: the quote's item names by item id, so the leave question can name the items with unsaved
   * changes (the Engineering tab sets them; a quote without items has none).
   */
  nameItems: (quoteNumber: string, names: Readonly<Record<string, string>>) => void;
  /** FB-43: the names of the items whose cards have unsaved changes, in item order. */
  unsavedItemNames: (quoteNumber: string) => string[];
  subscribe: (listener: () => void) => () => void;
}

/** The registry itself: no React, no globals. */
export function createUnsavedRegistry(): UnsavedRegistry {
  const dirtyCards = new Map<string, Set<string>>();
  const itemNames = new Map<string, Readonly<Record<string, string>>>();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    report: (quoteNumber, cardId, dirty) => {
      const cards = dirtyCards.get(quoteNumber);
      if (dirty) {
        if (cards?.has(cardId)) return;
        if (cards) cards.add(cardId);
        else dirtyCards.set(quoteNumber, new Set([cardId]));
        emit();
        return;
      }
      if (!cards?.delete(cardId)) return;
      if (cards.size === 0) dirtyCards.delete(quoteNumber);
      emit();
    },
    has: (quoteNumber) => dirtyCards.has(quoteNumber),
    cards: (quoteNumber) => [...(dirtyCards.get(quoteNumber) ?? [])],
    nameItems: (quoteNumber, names) => {
      itemNames.set(quoteNumber, names);
    },
    unsavedItemNames: (quoteNumber) => {
      const names = itemNames.get(quoteNumber) ?? {};
      const cards = [...(dirtyCards.get(quoteNumber) ?? [])];
      return Object.entries(names)
        .filter(([id]) => itemHasUnsaved(cards, id))
        .map(([, name]) => name);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** One registry for the page: the cards and the buttons that wait for them sit in different trees. */
export const unsavedRegistry = createUnsavedRegistry();

/**
 * Whether one item's cards have unsaved changes. An item's cards report as `<card>:<item id>`
 * (`solution:…`, `capacity:…`, `pack-out:…`); showing another item takes them off the screen, and what
 * was typed with them.
 */
export const itemHasUnsaved = (cards: readonly string[], itemId: string | undefined): boolean =>
  cards.some((card) => card.endsWith(`:${itemId ?? ''}`));

/**
 * A card reports whether it has unsaved changes. Pass what is true on this render (for example
 * `canEdit && changed`); the card is forgotten when it leaves the screen, unless (FB-43, N1204-19) it
 * keeps its typed values in the page's draft store (`useSyncedForm` with the same id as its draft key):
 * then it stays unsaved until it comes back and is saved, or the page is left.
 */
export function useReportUnsaved(quoteNumber: string, cardId: string, dirty: boolean): void {
  const drafts = useFormDrafts();
  const last = useRef(dirty);
  useEffect(() => {
    last.current = dirty;
    unsavedRegistry.report(quoteNumber, cardId, dirty);
  }, [quoteNumber, cardId, dirty]);
  useEffect(
    () => () => {
      if (last.current && drafts?.has(cardId)) return;
      unsavedRegistry.report(quoteNumber, cardId, false);
    },
    [quoteNumber, cardId, drafts],
  );
}

/**
 * FB-43: forget the unsaved marks of cards kept in a draft store that is going away (the quote page is
 * left, after the leave question): their typed values go with it.
 */
export function forgetKeptDrafts(quoteNumber: string, keys: readonly string[]): void {
  for (const key of keys) unsavedRegistry.report(quoteNumber, key, false);
}

/** FB-43: the quote's cards with unsaved changes, on screen or kept (re-rendered when they change). */
export function useUnsavedCards(quoteNumber: string): string[] {
  // A string snapshot: `cards` returns a new array each time, which would re-render forever.
  const joined = useSyncExternalStore(
    unsavedRegistry.subscribe,
    () => JSON.stringify(unsavedRegistry.cards(quoteNumber)),
    () => '[]',
  );
  return useMemo(() => JSON.parse(joined) as string[], [joined]);
}

/** FB-43: the names of the items holding unsaved values (re-rendered when the unsaved cards change). */
export function useUnsavedItemNames(quoteNumber: string): string[] {
  const cards = useUnsavedCards(quoteNumber);
  // `cards` is the subscription: the names are read again whenever the unsaved cards change.
  return useMemo(
    () => (cards.length > 0 ? unsavedRegistry.unsavedItemNames(quoteNumber) : []),
    [cards, quoteNumber],
  );
}

/** Whether any card on the quote has unsaved changes. */
export function useHasUnsavedChanges(quoteNumber: string): boolean {
  return useSyncExternalStore(
    unsavedRegistry.subscribe,
    () => unsavedRegistry.has(quoteNumber),
    () => false,
  );
}

// ── File links ───────────────────────────────────────────────────────────────────────────────────
//
// A download is a navigation to the file's link. The page stays, but the browser fires `beforeunload`
// before it knows that, so the leave question would come up for every download while a card is
// unsaved (type the solution, look at a drawing). A file link opened through `openFileLink` is let
// through.

/** How long after a file link is opened its `beforeunload` is expected (it fires at once). */
export const FILE_LINK_GRACE_MS = 1500;
let fileLinkOpenedAt = Number.NEGATIVE_INFINITY;

/** Whether `now` is within the moment after a file link was opened at `openedAt`. */
export const withinFileLinkGrace = (openedAt: number, now: number): boolean =>
  now >= openedAt && now - openedAt < FILE_LINK_GRACE_MS;

/** A file link was opened a moment ago: the `beforeunload` that follows is the download, not a leave. */
export const fileLinkJustOpened = (): boolean => withinFileLinkGrace(fileLinkOpenedAt, Date.now());

/** Open a file's download link. Use this, not `window.location.assign`, so the leave question stays quiet. */
export function openFileLink(url: string): void {
  fileLinkOpenedAt = Date.now();
  window.location.assign(url);
}
