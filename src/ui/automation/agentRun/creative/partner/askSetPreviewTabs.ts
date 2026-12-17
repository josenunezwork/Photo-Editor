import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** What a preview tab held when the sheet opened it: closing is allowed only while it still holds exactly this. */
export interface AskSetOpenedTab {
  readonly document: Document;
  readonly history: HistoryState | undefined;
}

/** How long a closed sheet keeps retrying tab closes another tab operation refused as busy. */
export const ASK_SET_CLOSE_RETRY_WINDOW_MS = 10_000;
const ASK_SET_CLOSE_RETRY_PAUSE_MS = 100;
/** How long a closed sheet waits for a preview still being drawn. It holds no document, so its tab can close without it. */
export const ASK_SET_PREPARATION_GRACE_MS = 2_000;

/** The document and History a tab holds now (the live editor for the active tab), or null when it is gone. */
function tabSession(tabId: string): AskSetOpenedTab | null {
  const tabs = useDocumentTabsStore.getState();
  const tab = tabs.tabs.find(item => item.id === tabId);
  if (!tab) return null;
  if (tabId === tabs.activeTabId) {
    const editor = useEditorStore.getState();
    return editor.document ? { document: editor.document, history: editor.history } : null;
  }
  return tab.session?.document ? { document: tab.session.document, history: tab.session.history } : null;
}

function sameStack(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/** True while the tab holds the opened document and no undo or redo entry was made after opening. */
function stillAsOpened(tabId: string, opened: AskSetOpenedTab) {
  const current = tabSession(tabId);
  if (!current || current.document !== opened.document) return false;
  if (current.history === opened.history) return true;
  if (!current.history || !opened.history) return false;
  return sameStack(current.history.undoStack, opened.history.undoStack) && sameStack(current.history.redoStack, opened.history.redoStack);
}

/** Resolves once no tab operation is published as busy, then after a short pause, or at the deadline. */
function waitForTabsToSettle(deadline: number) {
  return new Promise<void>(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    const pause = () => {
      unsubscribe();
      clearTimeout(timer);
      timer = setTimeout(resolve, Math.max(0, Math.min(ASK_SET_CLOSE_RETRY_PAUSE_MS, deadline - Date.now())));
    };
    if (!useDocumentTabsStore.getState().busy) { pause(); return; }
    unsubscribe = useDocumentTabsStore.subscribe(state => { if (!state.busy) pause(); });
    timer = setTimeout(() => { unsubscribe(); resolve(); }, Math.max(0, deadline - Date.now()));
  });
}

/**
 * Closes the preview tabs a sheet opened, one at a time (closes refuse while another is in flight), and forgets each
 * one it is done with. A tab stays open when it no longer holds exactly what the sheet opened (kept, edited, or edited
 * and undone) or when the person is looking at it. A close refused as busy is retried once the other tab operation
 * settles, for a bounded time; every check runs again before each attempt.
 */
export async function closeAskSetPreviewTabs(opened: Map<string, AskSetOpenedTab>, actions: CanvasActions, returnHome: () => Promise<void> = async () => {}) {
  const deadline = Date.now() + ASK_SET_CLOSE_RETRY_WINDOW_MS;
  for (const [tabId, openedTab] of [...opened]) {
    for (;;) {
      if (useDocumentTabsStore.getState().activeTabId === tabId) await returnHome();
      let busy = false as boolean;
      if (useDocumentTabsStore.getState().activeTabId === tabId) busy = useDocumentTabsStore.getState().busy;
      else if (stillAsOpened(tabId, openedTab)) {
        try {
          await actions.closeDocumentTab(tabId, observation => {
            if (observation.phase === 'settled') busy = observation.outcome.disposition === 'refused' && observation.outcome.code === 'busy';
          });
        } catch { /* A tab that refuses to close stays open for the person. */ }
      }
      if (!busy) { opened.delete(tabId); break; }
      if (Date.now() >= deadline) break;
      await waitForTabsToSettle(deadline);
    }
  }
}

/** The mounted sheet's tabs, and the point where every earlier sheet has finished with the tab strip. */
let mountedTabs: Map<string, AskSetOpenedTab> | null = null;
let earlierSheets: Promise<unknown> = Promise.resolve();

/**
 * One sheet's use of the tab strip. A preview tab has one owner, the sheet that opened it, and sheets take turns: a new
 * sheet starts only after the one before it has finished, gone back to the person's tab and closed its previews.
 * Closing without that order takes away a tab the next sheet is already previewing.
 */
export function createAskSetPreviewTabs(getActions: () => CanvasActions) {
  const tabs = new Map<string, AskSetOpenedTab>();
  /** The tab the person was on, and the tab this sheet put on screen instead. */
  let home: string | null = null;
  let shown: string | null = null;
  let preparation: Promise<unknown> = Promise.resolve();
  let run: Promise<unknown> = Promise.resolve();
  const active = () => useDocumentTabsStore.getState().activeTabId;

  /** Goes back only while the screen still shows what this sheet put there; a person who moved on stays where they are. */
  const returnHome = async () => {
    if (home === null || shown === null || active() !== shown || !useDocumentTabsStore.getState().tabs.some(tab => tab.id === home)) return;
    try { await getActions().switchDocumentTab(home); } catch { /* Opened previews remain available in their tabs. */ }
  };
  const finish = async () => {
    await returnHome();
    await closeAskSetPreviewTabs(tabs, getActions(), returnHome);
  };

  return {
    mount() { mountedTabs = tabs; },
    /** Resolves when this sheet may use the tab strip; the person's tab is read then, not before. */
    async start() {
      await earlierSheets;
      if (active() !== shown) { home = active(); shown = null; }
    },
    trackPreparation(work: Promise<unknown>) { preparation = Promise.allSettled([preparation, work]); },
    /** A run holds the photo it is saving, so nothing closes until it ends. */
    trackRun(work: Promise<unknown>) { run = Promise.allSettled([run, work]); },
    returnHome,
    async switchTo(tabId: string) {
      try { await getActions().switchDocumentTab(tabId); }
      finally { if (active() === tabId && tabId !== home) shown = tabId; }
    },
    /** Opens a photo through `load` and owns its tab if that made a new one. */
    async open<T extends { readonly id: string; readonly document: Document }>(load: () => Promise<T>): Promise<T> {
      const before = new Set(useDocumentTabsStore.getState().tabs.map(tab => tab.id));
      let left = active();
      const unsubscribe = useDocumentTabsStore.subscribe((now, was) => { if (now.activeTabId !== was.activeTabId) left = was.activeTabId; });
      let openedId = null as string | null;
      try {
        const item = await load();
        openedId = item.id;
        if (!before.has(item.id)) tabs.set(item.id, { document: item.document, history: tabSession(item.id)?.history });
        return item;
      } finally {
        unsubscribe();
        const now = active();
        // After the sheet is gone a failed open says nothing about who changed the tab, so the person's move is kept.
        if (now !== left && (openedId === now || mountedTabs === tabs)) {
          if (left !== shown) home = left;
          shown = now;
        }
      }
    },
    /** Ends this sheet's turn; `onClosed` runs after tabs it opened were dealt with. */
    leave(onClosed: () => void) {
      if (mountedTabs === tabs) mountedTabs = null;
      const close = async () => {
        const any = tabs.size > 0;
        await finish();
        if (any) onClosed();
      };
      const grace = new Promise(resolve => { setTimeout(resolve, ASK_SET_PREPARATION_GRACE_MS); });
      // This sheet's own work only: in StrictMode the next mount adds a preparation that waits for this turn to end.
      const pending = preparation;
      earlierSheets = earlierSheets.then(() => Promise.all([run, Promise.race([pending, grace])])).then(close).catch(() => undefined);
      // A preparation that outlives the grace can still open one tab. A sheet mounted by then may be using that tab,
      // so it takes it over.
      void preparation.then(() => earlierSheets).then(async () => {
        await returnHome();
        if (!tabs.size) return;
        if (mountedTabs && mountedTabs !== tabs) {
          for (const [tabId, opened] of tabs) mountedTabs.set(tabId, opened);
          tabs.clear();
        } else earlierSheets = earlierSheets.then(close).catch(() => undefined);
      });
    },
  };
}
