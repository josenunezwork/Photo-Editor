import { create } from 'zustand';

import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';

/** Where a pane looks: the photo point at the pane's center, as a fraction of the photo, and the zoom. */
export interface TwoUpView { readonly zoom: number; readonly x: number; readonly y: number }

/**
 * View ▸ Two Up: a second tab's preview beside the canvas. Display state only and never saved; the document, viewport and
 * selection of the editor stay single, and nothing here may hold a Document or pixels.
 */
interface TwoUpState {
  open: boolean;
  /** The pane's code is on its way: the seat is open and says so. */
  opening: boolean;
  /** Opened at least once, so a parked tab may hold a view fitted to a canvas of another width. */
  used: boolean;
  /** The tab a person chose for the pane. `twoUpTabId` says which one shows when that tab closes or becomes the canvas. */
  tabId: string | null;
  /** The pane and the canvas share one zoom and position. */
  synced: boolean;
  /** The pane's share of the stage width; the pane's own CSS limits keep both sides usable. */
  share: number;
  /** A tab without a view is fitted to the pane. */
  views: Readonly<Record<string, TwoUpView>>;
  setOpen: (open: boolean) => void;
  setOpening: (opening: boolean) => void;
  show: (tabId: string) => void;
  setSynced: (synced: boolean) => void;
  setShare: (share: number) => void;
  setView: (tabId: string, view: TwoUpView | null) => void;
}

export const TWO_UP_DEFAULT_SHARE = 0.5;
/** The pane and its splitter in px, on the root element while the pane is up. */
export const TWO_UP_WIDTH_VARIABLE = '--two-up-w';

export const useTwoUpStore = create<TwoUpState>((set) => ({
  open: false,
  opening: false,
  used: false,
  tabId: null,
  synced: false,
  share: TWO_UP_DEFAULT_SHARE,
  views: {},
  setOpen: (open) => set((state) => ({ open, used: state.used || open })),
  setOpening: (opening) => set({ opening }),
  show: (tabId) => set({ tabId }),
  setSynced: (synced) => set({ synced }),
  setShare: (share) => set({ share: Math.min(1, Math.max(0, share)) }),
  setView: (tabId, view) => set((state) => {
    const views = { ...state.views };
    if (view) views[tabId] = view;
    else delete views[tabId];
    return { views };
  }),
}));

type Tabs = Pick<DocumentTabsState, 'activeTabId' | 'tabs'>;

/** The tab the pane shows: the chosen one, else the tab beside the open one. Null when no other document is open. */
export function twoUpTabId({ activeTabId, tabs }: Tabs, chosen: string | null): string | null {
  const shows = (tab: Tabs['tabs'][number] | undefined) => tab !== undefined && tab.kind === 'document' && tab.id !== activeTabId;
  if (chosen !== null && shows(tabs.find((tab) => tab.id === chosen))) return chosen;
  const at = tabs.findIndex((tab) => tab.id === activeTabId);
  return [tabs[at + 1], tabs[at - 1], ...tabs].find(shows)?.id ?? null;
}

export const canShowTwoUp = (state: Tabs): boolean => twoUpTabId(state, null) !== null;

/**
 * The one entry for the menu, Search Commands and the key. Does nothing with a single document open. Asked again while the
 * pane is still opening, it stays wanted: a second press then means "I still see nothing", and the seat has its own Close.
 */
export function toggleTwoUp(): void {
  const { open, opening, setOpen } = useTwoUpStore.getState();
  if (open && opening) return;
  if (open) setOpen(false);
  else if (canShowTwoUp(useDocumentTabsStore.getState())) setOpen(true);
}
