import { useSyncExternalStore } from 'react';

/**
 * FB-41 (N1204-05; Ben Whann with Bailey Schmitt, Dec 4): "Terms checked" never clears without saying so.
 * When a save's change clears it (the server sets `terms.checkClearedBySave` on that save's response), the
 * Commercial terms tab and Final Review say so beside the check until someone ticks it again.
 *
 * The flag lives outside the forms (like `useSaved`): the terms editor and the capital-terms form are
 * re-keyed by their own save, and the review screen reloads, so state inside them would be lost. It keeps
 * the "Terms checked" time the change cleared, so a render that still holds the quote from before the save
 * is not taken for a new tick.
 */
const cleared = new Map<string, string | null>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const checkClearedStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** The "Terms checked" time a change cleared, `null` if unknown; `undefined` when nothing was cleared. */
  clearedAt: (quoteNumber: string) => cleared.get(quoteNumber),
  mark(quoteNumber: string, previousCheckedAt: string | null) {
    if (cleared.get(quoteNumber) === previousCheckedAt) return;
    cleared.set(quoteNumber, previousCheckedAt);
    emit();
  },
  forget(quoteNumber: string) {
    if (cleared.delete(quoteNumber)) emit();
  },
};

/**
 * After a save: remember whether its change cleared "Terms checked". `previousCheckedAt` is the check the
 * screen showed before the save.
 */
export function noteCheckCleared(
  quoteNumber: string,
  next: { commercial: { terms: { checkClearedBySave?: boolean | undefined } } },
  previousCheckedAt: string | null,
): void {
  if (next.commercial.terms.checkClearedBySave) {
    checkClearedStore.mark(quoteNumber, previousCheckedAt);
  }
}

/**
 * Whether to say "Your change cleared 'Terms checked'" for this quote: a save cleared it and it has not
 * been ticked again since (`checkedAt` is the quote's current "Terms checked").
 */
export function useCheckCleared(quoteNumber: string, checkedAt: string | null): boolean {
  const clearedAt = useSyncExternalStore(
    checkClearedStore.subscribe,
    () => checkClearedStore.clearedAt(quoteNumber),
    () => undefined,
  );
  const state = checkClearedState(clearedAt, checkedAt);
  if (state === 'forget') queueMicrotask(() => checkClearedStore.forget(quoteNumber));
  return state === 'show';
}

/**
 * What the notice does, from the check a change cleared (`undefined`: none) and the check on screen: show
 * it while the check is clear; hide it while the screen still holds the quote from before the save (the
 * same check); forget it once a new check is given.
 */
export function checkClearedState(
  clearedAt: string | null | undefined,
  checkedAt: string | null,
): 'show' | 'hide' | 'forget' {
  if (clearedAt === undefined) return 'hide';
  if (checkedAt === null) return 'show';
  return checkedAt === clearedAt ? 'hide' : 'forget';
}

/** The words, the same on the tab and on Final Review. */
export const CHECK_CLEARED_TEXT =
  'Your change cleared “Terms checked”. Tick it again once the terms are right.';
/** For a reader who cannot tick it (Engineering, the approver): who does. */
export const CHECK_CLEARED_OTHERS_TEXT =
  'Your change cleared “Terms checked”. Sales or Pricing ticks it again once the terms are right.';
