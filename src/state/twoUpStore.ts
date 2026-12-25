import { create } from 'zustand';

import type { Viewport } from '@/model/EditorValueTypes';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';

export interface TwoUpShift { readonly x: number; readonly y: number }
/** Where a pane looks: the photo point at the pane's center, as a fraction of the photo, and the zoom. */
export interface TwoUpView { readonly zoom: number; readonly x: number; readonly y: number }

/**
 * View ▸ Two Up: a second open photo beside the canvas. The canvas stands on the side of the active photo and changes
 * sides with it. Display state only and never saved; the document, viewport and selection of the editor stay single, and
 * nothing here may hold a Document or pixels.
 */
interface TwoUpState {
  open: boolean;
  /** The pane's code is on its way: the seat is open and says so. */
  opening: boolean;
  /** The stage is divided: the second photo, or the place kept for it, is up. A failed load leaves the canvas whole. */
  split: boolean;
  /** Which half the canvas stands in. */
  canvasOnRight: boolean;
  /** Opened at least once, so a parked tab may hold a view fitted to a canvas of another width. */
  used: boolean;
  /** The tab a person chose for the pane. `twoUpTabId` says which one shows when that tab closes or becomes the canvas. */
  tabId: string | null;
  /** The pane and the canvas share one zoom and position, or each its own Fit: what comparing two shots needs, so it starts on. */
  synced: boolean;
  /** How far the pane looks from the canvas's place while synced, in fractions of the photo: two shots seldom stand exactly alike. */
  apart: TwoUpShift;
  /** The right half's share of the stage width; `twoUpColumns` keeps both halves usable. */
  share: number;
  /** A tab without a view is fitted to the pane. */
  views: Readonly<Record<string, TwoUpView>>;
  setOpen: (open: boolean) => void;
  setOpening: (opening: boolean) => void;
  setSplit: (split: boolean) => void;
  /** The photo in the second half became the active one: the canvas goes over to it and the photo left stays where it was. */
  changeSides: (leftTabId: string, view: TwoUpView | null) => void;
  show: (tabId: string) => void;
  setSynced: (synced: boolean) => void;
  setApart: (apart: TwoUpShift) => void;
  setShare: (share: number) => void;
  setView: (tabId: string, view: TwoUpView | null) => void;
}

export const TWO_UP_DEFAULT_SHARE = 0.5;
const TOGETHER: TwoUpShift = { x: 0, y: 0 };
/** The second half and its splitter in px, on the root element while it stands right of the canvas. */
export const TWO_UP_WIDTH_VARIABLE = '--two-up-w';
/** The same while it stands left of the canvas. */
export const TWO_UP_LEFT_WIDTH_VARIABLE = '--two-up-left-w';

export const useTwoUpStore = create<TwoUpState>((set) => ({
  open: false,
  opening: false,
  split: false,
  canvasOnRight: false,
  used: false,
  tabId: null,
  synced: true,
  apart: TOGETHER,
  share: TWO_UP_DEFAULT_SHARE,
  views: {},
  setOpen: (open) => set((state) => ({ open, used: state.used || open, canvasOnRight: open && state.canvasOnRight, apart: TOGETHER })),
  setOpening: (opening) => set({ opening }),
  setSplit: (split) => set({ split }),
  changeSides: (leftTabId, view) => set((state) => {
    const views = { ...state.views };
    if (view) views[leftTabId] = view;
    else delete views[leftTabId];
    return { tabId: leftTabId, canvasOnRight: !state.canvasOnRight, views, apart: { x: -state.apart.x, y: -state.apart.y } };
  }),
  show: (tabId) => set({ tabId, apart: TOGETHER }),
  setSynced: (synced) => set({ synced, apart: TOGETHER }),
  setApart: (apart) => set({ apart }),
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

/** Where the canvas must put a photo that comes over from the second half, so it stays where the person saw it. */
export type TwoUpArrival = Readonly<{ kind: 'fit' }> | Readonly<{ kind: 'view'; viewport: Viewport }>;
let readArrival: ((tabId: string) => TwoUpArrival | null) | null = null;

/** The second half answers while it is up; its arithmetic stays in its own chunk. */
export function provideTwoUpArrival(read: (tabId: string) => TwoUpArrival | null): () => void {
  readArrival = read;
  return () => { if (readArrival === read) readArrival = null; };
}

/** Null unless this tab is the photo in the second half. */
export const twoUpArrival = (tabId: string): TwoUpArrival | null => readArrival?.(tabId) ?? null;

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
