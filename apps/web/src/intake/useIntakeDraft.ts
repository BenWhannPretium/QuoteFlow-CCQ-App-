import type { IntakeDraft, IntakeDraftData } from '@ccq/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { onlyKnownServerChanges } from '@/intake/draft-merge';
import { oneAtATime } from '@/intake/draft-save';
import { saveProblemIssues, type SaveIssue } from '@/intake/model';
import { api, isApiError } from '@/lib/api';

/** Autosave cadence while the KAM types (plus a save on every step change and on leaving). */
export const AUTOSAVE_MS = 5_000;

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

/**
 * FB-15 (W13-01): `flush()` rejects with this when the latest change is not on the server (the save failed,
 * or the draft was changed in another tab). Submit then shows it instead of submitting an older copy.
 */
export class DraftNotSavedError extends Error {
  constructor(
    message: string,
    readonly conflict: boolean,
  ) {
    super(message);
    this.name = 'DraftNotSavedError';
  }
}

/** One empty list, so "no refused fields" never re-renders the wizard. */
const NO_ISSUES: readonly SaveIssue[] = [];

export const CONFLICT_MESSAGE =
  'This draft was changed in another tab or window. Reload to see the latest; your latest change here is not saved.';

/**
 * Local draft state with autosave. Edits mark the draft dirty; every 5 s a dirty draft is PATCHed,
 * and `flush()` saves immediately (step changes, submit). Edits made while a save is in flight stay
 * dirty and go out with the next save.
 */
export function useIntakeDraft(initial: IntakeDraft) {
  const [data, setData] = useState<IntakeDraftData>(initial.data);
  const [step, setStepState] = useState<number>(initial.step);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [activeQuote, setActiveQuote] = useState(initial.activeQuote);
  // FB-19 (W13-33): every active quote on the opportunity (number and KAM) and the configured warning.
  const [openQuotes, setOpenQuotes] = useState({
    quotes: initial.openQuotes,
    warning: initial.openQuoteWarning,
    mode: initial.openQuotesMode,
  });
  // FB-02 (T-009): the SF close date as of the latest sync; refreshed by every save (re-picks too).
  const [sfCloseDate, setSfCloseDate] = useState(initial.sfCloseDate);
  // MCP-04 (P0-4): the answers an assistant filled, as the latest save returned them (a person's change
  // clears its source on the server, so the marker goes when that save returns).
  const [sources, setSources] = useState(initial.sources);

  // What the next save sends; kept in step with every edit (never written during render).
  const latest = useRef({ data: initial.data, step: initial.step });
  const revision = useRef(0);
  const savedRevision = useRef(0);
  // One save at a time (see oneAtATime): autosave, step changes and Submit's flush all go through it.
  const [oneSaveAtATime] = useState(oneAtATime);
  // DR-kam-sales-leader-05: the version this copy is based on; a save from an older copy is refused.
  const version = useRef(initial.updatedAt);
  // FB-15 (W13-01): the data as the server last returned it, to tell its own changes from another tab's.
  const base = useRef<IntakeDraftData>(initial.data);
  const conflicted = useRef(false);
  // FB-15 (W13-01): why the last save failed (e.g. a 422 "Pick a resin from the list"), until one succeeds.
  const lastError = useRef<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // UX-017: the fields the server refused on the last save (a 400 naming them), until the next edit or
  // a save that goes through.
  const [saveIssues, setSaveIssues] = useState<readonly SaveIssue[]>(NO_ISSUES);

  // Starts a save of the latest copy when one is due (null: nothing to send), once no save is in flight.
  const save = useCallback(
    (): Promise<void> =>
      oneSaveAtATime(() => {
        if (revision.current === savedRevision.current || conflicted.current) return null;
        const target = revision.current;
        setSaveState('saving');
        const send = () =>
          api.patchDraft(initial.id, {
            data: latest.current.data,
            step: latest.current.step,
            expectedUpdatedAt: version.current,
          });
        // FB-15 (W13-01): a refused save (409) whose newer server copy holds only changes this copy already
        // has is not a conflict. Uploading a drawing on the review step sets the drawing status on the
        // server and the wizard mirrors it; without this, Submit said "changed in another tab".
        const takeNewerVersion = async (): Promise<boolean> => {
          try {
            const fresh = await api.getDraft(initial.id);
            if (!onlyKnownServerChanges(fresh.data, base.current, latest.current.data))
              return false;
            version.current = fresh.updatedAt;
            base.current = fresh.data;
            return true;
          } catch {
            return false;
          }
        };
        const run = send()
          .catch(async (err: unknown) => {
            if (isApiError(err, 409) && (await takeNewerVersion())) return send();
            throw err;
          })
          .then((saved) => {
            version.current = saved.updatedAt;
            base.current = saved.data;
            savedRevision.current = target;
            setActiveQuote(saved.activeQuote);
            setOpenQuotes({
              quotes: saved.openQuotes,
              warning: saved.openQuoteWarning,
              mode: saved.openQuotesMode,
            });
            setSfCloseDate(saved.sfCloseDate);
            setSources(saved.sources);
            setSavedAt(new Date());
            lastError.current = null;
            setSaveError(null);
            setSaveIssues(NO_ISSUES);
            setSaveState(revision.current === target ? 'saved' : 'dirty');
          })
          .catch((err: unknown) => {
            // Saved in another tab since: stop autosaving here and say so (no silent overwrite).
            if (isApiError(err, 409)) {
              conflicted.current = true;
              setSaveState('conflict');
            } else {
              // UX-017: a value the API refuses (400) names its field; say that, on the field too.
              const refused = isApiError(err, 400)
                ? saveProblemIssues(err.problem, latest.current.data)
                : NO_ISSUES;
              lastError.current =
                refused.length > 0
                  ? `${refused.map((i) => i.message).join('; ')}.`
                  : isApiError(err)
                    ? err.message
                    : 'the connection failed. Check your network and try again.';
              setSaveError(lastError.current);
              setSaveIssues(refused.length > 0 ? refused : NO_ISSUES);
              setSaveState('error');
            }
          });
        return run;
      }),
    [oneSaveAtATime, initial.id],
  );

  const update = useCallback((patch: Partial<IntakeDraftData>) => {
    revision.current += 1;
    const next = { ...latest.current.data, ...patch };
    latest.current = { ...latest.current, data: next };
    setData(next);
    setSaveState('dirty');
    // UX-017: the refusal was about the copy that was sent; the next save says whether it still holds.
    setSaveIssues(NO_ISSUES);
  }, []);

  /**
   * FB-19: an edit computed from the latest local copy (an item's change replaces `items` as a whole, so
   * two edits in one tick must not start from the same stale copy).
   */
  const updateWith = useCallback(
    (fn: (current: IntakeDraftData) => Partial<IntakeDraftData>) => {
      update(fn(latest.current.data));
    },
    [update],
  );

  const setStep = useCallback(
    async (next: number) => {
      revision.current += 1;
      latest.current = { ...latest.current, step: next };
      setStepState(next);
      await save();
    },
    [save],
  );

  /**
   * Save now and resolve only when the server has every change (step changes, submit). FB-15 (W13-01):
   * rejects with `DraftNotSavedError` when the save failed or the draft is in conflict, so a submit never
   * runs against an older server copy.
   */
  const flush = useCallback(async (): Promise<void> => {
    await save();
    if (conflicted.current) throw new DraftNotSavedError(CONFLICT_MESSAGE, true);
    if (revision.current !== savedRevision.current) {
      throw new DraftNotSavedError(lastError.current ?? 'it could not be saved.', false);
    }
  }, [save]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (revision.current !== savedRevision.current) void save();
    }, AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [save]);

  // Leaving the page: one last best-effort save.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && revision.current !== savedRevision.current) {
        void save();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      if (revision.current !== savedRevision.current) void save();
    };
  }, [save]);

  return {
    id: initial.id,
    data,
    step,
    update,
    updateWith,
    setStep,
    flush,
    saveState,
    saveError,
    saveIssues,
    savedAt,
    activeQuote,
    openQuotes,
    sfCloseDate,
    sources,
  };
}

export type IntakeDraftState = ReturnType<typeof useIntakeDraft>;
