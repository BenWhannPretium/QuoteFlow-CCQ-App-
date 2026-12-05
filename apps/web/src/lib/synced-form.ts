import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

/** Two flat sets of form values are the same. */
export const sameFormValues = <T extends object>(a: T, b: T): boolean =>
  (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k]);

/**
 * The form after the server's values moved under it (`base` is what they were, `server` what they are
 * now). A field the user has not touched follows the server; a field they have typed in keeps what they
 * typed. Returns `form` itself when nothing changes.
 */
export function adoptServerValues<T extends object>(form: T, base: T, server: T): T {
  let next = form;
  for (const k of Object.keys(server) as (keyof T)[]) {
    if (form[k] === base[k] && form[k] !== server[k]) {
      if (next === form) next = { ...form };
      next[k] = server[k];
    }
  }
  return next;
}

/**
 * Form state for a card whose saved values can change while it is open: the same person saving in
 * another browser tab, or a lead who may also edit. `server` is the form as the latest read of the
 * quote gives it.
 *
 * A card that kept its own copy and compared it with the live values read every such change as the
 * user's own unsaved edit (UX-001 then held "Submit to lead" back for someone who had typed nothing),
 * and its Save sent the old values back over the other person's. Here an untouched field follows the
 * server and only what was typed differs from it, so "differs from `server`" means "typed and not
 * saved", and a save sends only that.
 */
export function useSyncedForm<T extends object>(
  server: T,
  /**
   * FB-43 (N1204-19): keep what was typed when the card leaves the screen (another item shown), under
   * this key in the page's `FormDraftStore`, and pick it up again when the card comes back. Use the
   * card's unsaved-changes id (`solution:<item id>`). Without a store on the page, nothing is kept.
   */
  draftKey?: string,
): [T, Dispatch<SetStateAction<T>>] {
  const drafts = useContext(FormDraftContext);
  const key = drafts && draftKey ? draftKey : null;
  const [state, setState] = useState<FormDraft<T>>(
    () => (key ? drafts?.get<T>(key) : undefined) ?? { form: server, base: server },
  );
  let current = state;
  if (!sameFormValues(state.base, server)) {
    current = { form: adoptServerValues(state.form, state.base, server), base: server };
    setState(current);
  }
  useEffect(() => {
    if (key) drafts?.set(key, current);
  }, [drafts, key, current]);
  const setForm = useCallback<Dispatch<SetStateAction<T>>>(
    (action) =>
      setState((s) => ({
        ...s,
        form: typeof action === 'function' ? action(s.form) : action,
      })),
    [],
  );
  return [current.form, setForm];
}

// ── Drafts kept per item (FB-43, N1204-19) ───────────────────────────────────────────────────────────
//
// On a multi-item quote the Engineering tab shows one item's cards at a time; showing another item takes
// the first item's cards off the screen. Before FB-43 that lost what was typed, so the switcher asked
// first. Now each card's form (what was typed and the saved values it was typed over) is kept in a store
// that lives as long as the quote page, keyed by card and item, and a card that comes back picks it up:
// still unsaved, with fields nobody typed in following anything saved meanwhile. Nothing is saved by
// this; each card still saves its own item. Leaving the quote page drops the store (after the leave
// question, `UnsavedChangesGuard`).
//
// Chosen over keeping every item's cards mounted and hidden: with up to `quote_items_max` items that is
// many copies of every card, field id and test id on one page, all re-rendering on each refetch.

/** One card's form as `useSyncedForm` holds it: what is on screen and the saved values under it. */
export interface FormDraft<T> {
  form: T;
  base: T;
}

export interface FormDraftStore {
  get: <T>(key: string) => FormDraft<T> | undefined;
  set: <T>(key: string, draft: FormDraft<T>) => void;
  /**
   * Whether a card keeps its typed values under `key` (it has shown with a draft key on this page). False
   * once the store is closed.
   */
  has: (key: string) => boolean;
  keys: () => string[];
  /**
   * The page that holds the store opens it when it shows and closes it when it goes (React may do both
   * twice in development). A closed store keeps nothing, so a card leaving with the page is forgotten.
   */
  open: () => void;
  close: () => void;
}

/** A store of card drafts: no React, no globals. */
export function createFormDraftStore(): FormDraftStore {
  const drafts = new Map<string, FormDraft<unknown>>();
  let closed = false;
  return {
    get: <T>(key: string) => drafts.get(key) as FormDraft<T> | undefined,
    set: (key, draft) => {
      if (!closed) drafts.set(key, draft);
    },
    has: (key) => !closed && drafts.has(key),
    keys: () => [...drafts.keys()],
    open: () => {
      closed = false;
    },
    close: () => {
      closed = true;
    },
  };
}

/** The page's store (the quote page's `EngineeringItemProvider`); null where nothing is kept. */
export const FormDraftContext = createContext<FormDraftStore | null>(null);

/** The page's draft store, or null. */
export const useFormDrafts = (): FormDraftStore | null => useContext(FormDraftContext);
