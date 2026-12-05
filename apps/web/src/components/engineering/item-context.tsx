import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { FormDraftContext, createFormDraftStore, useFormDrafts } from '@/lib/synced-form';
import {
  SWITCH_ITEM_UNSAVED_TEXT,
  forgetKeptDrafts,
  itemHasUnsaved,
  unsavedRegistry,
} from '@/lib/unsaved-changes';

/**
 * FB-30 (N19-28): the item shown on the Engineering and Capacity tabs of a multi-item quote. Each tab has
 * its own item switcher, kept in step: picking item 2 on one tab shows item 2 on the other, so the
 * engineer's solution and the capacity rows on screen are always for the same item. The state lives on
 * the quote page (both tabs stay mounted, UX-001); it starts again on another quote.
 *
 * FB-43 (N1204-19): the provider also holds the page's card drafts (`FormDraftStore`), so what was typed
 * on one item's Engineering cards is kept while another item is shown, until it is saved or the quote
 * page is left.
 */
interface ItemState {
  quoteNumber: string;
  active: number;
}

const ItemContext = createContext<{
  state: ItemState;
  setState: (next: ItemState) => void;
} | null>(null);

export function EngineeringItemProvider({
  quoteNumber,
  children,
}: {
  quoteNumber: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<ItemState>({ quoteNumber, active: 0 });
  const [drafts] = useState(createFormDraftStore);
  // Leaving the quote page drops the drafts (the leave question has been asked), and their unsaved marks.
  useEffect(() => {
    drafts.open();
    return () => {
      drafts.close();
      forgetKeptDrafts(quoteNumber, drafts.keys());
    };
  }, [quoteNumber, drafts]);
  return (
    <ItemContext.Provider value={{ state, setState }}>
      <FormDraftContext.Provider value={drafts}>{children}</FormDraftContext.Provider>
    </ItemContext.Provider>
  );
}

/**
 * The item index both tabs show (clamped to the items there are), and `select`. Switching takes the
 * item's cards off both tabs. FB-43 (N1204-19): a card that keeps its typed values per item (the
 * Engineering tab's, in the provider's draft store) loses nothing, so `select` asks first only when the
 * item on screen has unsaved changes on a card that does not (the Capacity tab's rows). Without a
 * provider (a tab rendered on its own) the index is the tab's own and nothing is kept, as before.
 */
export function useEngineeringItem(
  quoteNumber: string,
  itemIds: readonly string[],
): { index: number; select: (next: number) => void } {
  const shared = useContext(ItemContext);
  const drafts = useFormDrafts();
  const [own, setOwn] = useState<ItemState>({ quoteNumber, active: 0 });
  const state = shared?.state ?? own;
  const setState = shared?.setState ?? setOwn;
  const active = state.quoteNumber === quoteNumber ? state.active : 0;
  const index = Math.min(active, Math.max(0, itemIds.length - 1));
  const select = (next: number) => {
    if (
      next !== index &&
      itemHasUnsaved(
        unsavedRegistry.cards(quoteNumber).filter((card) => !drafts?.has(card)),
        itemIds[index],
      ) &&
      !window.confirm(SWITCH_ITEM_UNSAVED_TEXT)
    ) {
      return;
    }
    setState({ quoteNumber, active: next });
  };
  return { index, select };
}

/**
 * FB-43 (N1204-19): the quote whose items the page's switchers show (the provider's), for the item
 * switcher's "Unsaved" marks; null without a provider.
 */
export function useEngineeringItemQuote(): string | null {
  return useContext(ItemContext)?.state.quoteNumber ?? null;
}
