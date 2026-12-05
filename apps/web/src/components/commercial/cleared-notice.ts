import { useSyncExternalStore } from 'react';

/**
 * FB-41 (N1204-05; Ben Whann with Bailey Schmitt, Dec 4): "Terms checked" never clears without saying so.
 * When a save's change clears it (the server sets `terms.checkClearedBySave` on that save's response), the
 * Commercial terms tab and Final Review say so beside the check until someone ticks it again.
 *
 * The flag lives outside the forms (like `useSaved`): the terms editor and the capital-terms form are
 * re-keyed by their own save, and the review screen reloads, so state inside them would be lost.
 */
const cleared = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const checkClearedStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  isCleared: (quoteNumber: string) => cleared.has(quoteNumber),
  mark(quoteNumber: string) {
    if (cleared.has(quoteNumber)) return;
    cleared.add(quoteNumber);
    emit();
  },
  forget(quoteNumber: string) {
    if (cleared.delete(quoteNumber)) emit();
  },
};

/** After a save: remember whether its change cleared "Terms checked". */
export function noteCheckCleared(
  quoteNumber: string,
  next: { commercial: { terms: { checkClearedBySave?: boolean | undefined } } },
): void {
  if (next.commercial.terms.checkClearedBySave) checkClearedStore.mark(quoteNumber);
}

/**
 * Whether to say "Your change cleared 'Terms checked'" for this quote: a save cleared it and it has not
 * been ticked again since (`checkedAt` is the quote's current "Terms checked").
 */
export function useCheckCleared(quoteNumber: string, checkedAt: string | null): boolean {
  const flagged = useSyncExternalStore(
    checkClearedStore.subscribe,
    () => checkClearedStore.isCleared(quoteNumber),
    () => false,
  );
  if (flagged && checkedAt) {
    // Ticked again: the line has said what it needed to.
    queueMicrotask(() => checkClearedStore.forget(quoteNumber));
    return false;
  }
  return flagged;
}

/** The words, the same on the tab and on Final Review. */
export const CHECK_CLEARED_TEXT =
  'Your change cleared “Terms checked”. Tick it again once the terms are right.';
/** For a reader who cannot tick it (Engineering, the approver): who does. */
export const CHECK_CLEARED_OTHERS_TEXT =
  'Your change cleared “Terms checked”. Sales or Pricing ticks it again once the terms are right.';
