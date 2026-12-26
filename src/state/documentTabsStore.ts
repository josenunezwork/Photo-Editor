import { create } from 'zustand';

import type { DocumentSaveDestination, DocumentTabSession } from '@/lib/document/documentTabs';
import { assignDocumentTabLabels } from '@/lib/document/documentTabLabels';
import { withoutProjectFileExtension } from '@/lib/project/projectFileKinds';
import type { Document } from '@/model/Document';

/**
 * The authoritative tab timeline.  CanvasView deliberately keeps only short
 * lived pointer/render refs; open-document residency belongs here so async
 * saves and transitions always address the same tab record.
 */
export interface DocumentTabsState {
  tabs: DocumentTabSession[];
  activeTabId: string | null;
  busy: boolean;
  /**
   * The tab a switch is on its way to, null at rest. While it is set, that photo is the one in front: the strip, the canvas
   * and the window title show it, and what still tells of the photo being left says that it waits (`PhotoOnItsWay`).
   */
  arrivingTabId: string | null;
  /** The photo a person asked for last; null while a switch belongs to other work, which nobody may send elsewhere. */
  askedTabId: string | null;
  transitioning: boolean;
  /** Opaque transient authority; its concrete shape remains local to canvas automation. */
  automationLease: unknown;
  automationIsolation: unknown;
  /** Exact savepoint objects, not revisions: undo may return to one and branches may reuse a revision. */
  savedDocumentByTabId: ReadonlyMap<string, Document>;
  initialize: (tab: DocumentTabSession) => void;
  publish: (tabs: DocumentTabSession[], activeTabId?: string | null) => void;
  /** Puts a tab in front of `beforeId`, or last for null. False when nothing moved or the strip is changing documents. */
  moveBefore: (tabId: string, beforeId: string | null) => boolean;
  setBusy: (busy: boolean) => void;
  /**
   * A person asks for a photo; call it before the switch. True when a switch they asked for is under way: it goes to this
   * photo instead, and there is nothing more to start.
   */
  askForTab: (tabId: string) => boolean;
  setTransitioning: (transitioning: boolean) => void;
  setAutomationLease: (lease: unknown) => void;
  setAutomationIsolation: (isolation: unknown) => void;
  /** Records delivery for this exact document; only a completed file write clears dirty. */
  markSavedDocument: (tabId: string, document: Document, projectName: string, destination?: DocumentSaveDestination, complete?: boolean) => boolean;
  /** The tab's file now holds another document, so its own work is saved nowhere. */
  markTabUnsaved: (tabId: string) => void;
}

/**
 * True only when the currently published editor object is the object that was
 * saved for the active tab. Revisions deliberately do not participate: undo
 * can return to this object while a divergent branch can reuse its revision.
 */
export function activeTabSavepointMatches(
  state: Pick<DocumentTabsState, 'activeTabId' | 'savedDocumentByTabId'>,
  document: Document | null,
): boolean {
  return document !== null
    && state.activeTabId !== null
    && state.savedDocumentByTabId.get(state.activeTabId) === document;
}

/** The one answer to which photo is in front: the one on its way, or else the open one. */
export const tabInFront = (state: Pick<DocumentTabsState, 'activeTabId' | 'arrivingTabId'>): string | null => state.arrivingTabId ?? state.activeTabId;

export const useDocumentTabsStore = create<DocumentTabsState>((set, get) => ({
  tabs: [],
  activeTabId: null,
  busy: false,
  arrivingTabId: null,
  askedTabId: null,
  transitioning: false,
  automationLease: null,
  automationIsolation: null,
  savedDocumentByTabId: new Map(),
  initialize: (tab) => {
    if (get().tabs.length === 0) set({ tabs: [tab], activeTabId: tab.id });
  },
  publish: (tabs, activeTabId = get().activeTabId) => {
    const saved = get().savedDocumentByTabId;
    const liveIds = new Set(tabs.map((tab) => tab.id));
    const retainedSaved = new Map([...saved].filter(([tabId]) => liveIds.has(tabId)));
    set({
      tabs: assignDocumentTabLabels(tabs, get().tabs).map((tab) => tab.session !== null && saved.get(tab.id) === tab.session.document
        ? { ...tab, dirty: false, session: { ...tab.session, dirty: false } as NonNullable<typeof tab.session> }
        : tab),
      activeTabId,
      savedDocumentByTabId: retainedSaved,
    });
  },
  moveBefore: (tabId, beforeId) => {
    const { automationIsolation, automationLease, busy, publish, tabs, transitioning } = get();
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (!tab || busy || transitioning || automationLease !== null || automationIsolation !== null) return false;
    const rest = tabs.filter((candidate) => candidate !== tab);
    const at = beforeId === null ? rest.length : rest.findIndex((candidate) => candidate.id === beforeId);
    if (at < 0 || at === tabs.indexOf(tab)) return false;
    publish([...rest.slice(0, at), tab, ...rest.slice(at)]);
    return true;
  },
  // The one place that ends a switch, whether it worked or not.
  setBusy: (busy) => set({ busy, arrivingTabId: null, ...(busy ? {} : { askedTabId: null }) }),
  askForTab: (tabId) => {
    const { arrivingTabId, askedTabId, tabs } = get();
    if (arrivingTabId === null) {
      set({ askedTabId: tabId });
      return false;
    }
    if (askedTabId === null || !tabs.some((tab) => tab.id === tabId)) return false;
    if (tabId !== arrivingTabId) set({ arrivingTabId: tabId, askedTabId: tabId });
    return true;
  },
  setTransitioning: (transitioning) => set({ transitioning }),
  setAutomationLease: (automationLease) => set({ automationLease }),
  setAutomationIsolation: (automationIsolation: unknown) => set({ automationIsolation }),
  // An incomplete save left something of the document out, so the tab still holds unsaved work.
  markSavedDocument: (tabId, document, projectName, destination = 'downloaded', complete = true) => {
    const tab = get().tabs.find((candidate) => candidate.id === tabId);
    if (!tab || tab.session?.document !== document) return false;
    const session = {
      ...tab.session,
      dirty: !complete || (destination === 'on-disk' ? false : tab.session.dirty),
      savedProjectName: projectName,
      savedProjectDestination: destination,
    } as NonNullable<typeof tab.session>;
    const savedDocumentByTabId = new Map(get().savedDocumentByTabId);
    if (!complete) savedDocumentByTabId.delete(tabId);
    else if (destination === 'on-disk') savedDocumentByTabId.set(tabId, document);
    set({
      tabs: assignDocumentTabLabels(get().tabs.map((candidate) => candidate.id === tabId ? {
        ...candidate,
        dirty: session.dirty,
        saveDestination: destination,
        title: document.name.trim() || withoutProjectFileExtension(projectName) || 'Untitled',
        session,
      } : candidate), get().tabs),
      savedDocumentByTabId,
    });
    return true;
  },
  markTabUnsaved: (tabId) => {
    const savedDocumentByTabId = new Map(get().savedDocumentByTabId);
    savedDocumentByTabId.delete(tabId);
    set({
      tabs: get().tabs.map((tab) => tab.id === tabId ? {
        ...tab,
        dirty: true,
        saveDestination: undefined,
        session: tab.session && { ...tab.session, dirty: true, savedProjectDestination: null },
      } : tab),
      savedDocumentByTabId,
    });
  },
}));
