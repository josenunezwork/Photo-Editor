import { create } from 'zustand';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { requestShopReady } from '@/lib/shell/shopReadyState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink, useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';
import { projectUnsavedPhotoIds } from './projectEditorSession';

/**
 * The left-over photos a person is going through after Make Shop-Ready. Kept apart from the shown order
 * (`projectShownOrder.ts`), which the project page rewrites whenever a photo is opened. In memory only.
 * Ask's steps through it are in `projectGoThroughSteps.ts`, which is not installed with the page.
 */
export interface GoThroughOrder {
  readonly projectId: string;
  readonly createdAt: number;
  readonly refIds: readonly string[];
  /** An unsaved open photo of the same project visited first via Save & Next Photo before resuming `refIds`. */
  readonly detourRefId: string | null;
  /** The photo being left while an async open/switch is in flight, so departure checks do not clear mid-step. */
  readonly departingRefId: string | null;
}
/** `version` counts every change of the list. */
export const useProjectGoThroughStore = create<{ readonly list: GoThroughOrder | null; readonly version: number }>(() => ({ list: null, version: 0 }));
const current = (): GoThroughOrder | null => useProjectGoThroughStore.getState().list;
let stopWatchingGoThrough: (() => void) | null = null;
let unlinkedCheckTimer: ReturnType<typeof setTimeout> | null = null;

export function setGoThrough(list: GoThroughOrder | null): void {
  useProjectGoThroughStore.setState(({ version }) => ({ list, version: version + 1 }));
}

function cancelUnlinkedCheck(): void {
  if (unlinkedCheckTimer !== null) {
    clearTimeout(unlinkedCheckTimer);
    unlinkedCheckTimer = null;
  }
}

export function clearProjectGoThrough(): void {
  const had = current() !== null;
  cancelUnlinkedCheck();
  stopWatchingGoThrough?.();
  stopWatchingGoThrough = null;
  if (had) setGoThrough(null);
}

function linkMatchesGoThrough(link: ProjectDocumentLink): boolean {
  const list = current();
  return Boolean(
    list
    && link.projectId === list.projectId
    && (link.projectCreatedAt === undefined || link.projectCreatedAt === list.createdAt)
    && (list.refIds.includes(link.refId)
      || list.detourRefId === link.refId
      || list.departingRefId === link.refId),
  );
}

function scheduleUnlinkedCheck(docId: string): void {
  cancelUnlinkedCheck();
  // Opening the next project photo finishes its tab transition just before linking the document; check on the next turn.
  unlinkedCheckTimer = setTimeout(() => {
    unlinkedCheckTimer = null;
    if (!current() || useDocumentTabsStore.getState().transitioning) return;
    const live = useEditorStore.getState();
    if (live.hubOpen || live.document?.id !== docId) return;
    const latestLink = getProjectDocumentLink(docId);
    if (!latestLink || !linkMatchesGoThrough(latestLink)) clearProjectGoThrough();
  }, 0);
}

function checkActiveEditorDocument(): void {
  if (!current()) return;
  cancelUnlinkedCheck();
  const state = useEditorStore.getState();
  if (state.hubOpen || !state.document) return;
  const link = getProjectDocumentLink(state.document.id);
  if (link) {
    if (!linkMatchesGoThrough(link)) clearProjectGoThrough();
    return;
  }
  if (!useDocumentTabsStore.getState().transitioning) scheduleUnlinkedCheck(state.document.id);
}

export function watchGoThroughDeparture(): void {
  if (stopWatchingGoThrough) return;
  const unsubLinks = useProjectDocumentLinkStore.subscribe(() => {
    const state = useEditorStore.getState();
    if (!current() || state.hubOpen || !state.document) return;
    const link = getProjectDocumentLink(state.document.id);
    if (link && !linkMatchesGoThrough(link)) clearProjectGoThrough();
  });
  const unsubEditor = useEditorStore.subscribe((state, previous) => {
    if (!current() || (state.document === previous.document && state.hubOpen === previous.hubOpen)) return;
    checkActiveEditorDocument();
  });
  const unsubTabs = useDocumentTabsStore.subscribe((state, previous) => {
    if (!current() || state.transitioning === previous.transitioning || state.transitioning) return;
    checkActiveEditorDocument();
  });
  stopWatchingGoThrough = () => {
    unsubLinks();
    unsubEditor();
    unsubTabs();
  };
}

export function rememberProjectGoThrough(project: Pick<LibraryProject, 'id' | 'createdAt'>, refs: readonly Pick<LibraryDocumentRef, 'id'>[]): void {
  const refIds = [...new Set(refs.map(ref => ref.id))];
  if (!refIds.length) {
    clearProjectGoThrough();
    return;
  }
  cancelUnlinkedCheck();
  setGoThrough({ projectId: project.id, createdAt: project.createdAt, refIds, detourRefId: null, departingRefId: null });
  watchGoThroughDeparture();
}

/** Opens one photo from Make Shop-Ready's left-over list, sets the rest to step through, and starts Make Shop-Ready once open. */
export async function goThroughProjectShopReady(
  project: LibraryProject,
  ref: LibraryDocumentRef,
  all: readonly LibraryDocumentRef[],
  open: (photo: LibraryDocumentRef) => Promise<boolean>,
): Promise<boolean> {
  const tabs = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  const alreadyUnsaved = projectUnsavedPhotoIds(project, tabs.tabs, tabs.activeTabId, editor.document, editor.dirty).has(ref.id);
  rememberProjectGoThrough(project, all);
  const own = current();
  let opened = false;
  try {
    opened = await open(ref);
  } finally {
    if (!opened && current() === own) clearProjectGoThrough();
  }
  // Never auto-run Make Shop-Ready over unsaved edits already open in a tab.
  if (opened && !alreadyUnsaved) requestShopReady();
  return opened;
}
