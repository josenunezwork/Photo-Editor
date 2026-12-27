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
let goThrough: GoThroughOrder | null = null;
let goThroughVersion = 0;
const goThroughListeners = new Set<() => void>();
let stopWatchingGoThrough: (() => void) | null = null;
let unlinkedCheckTimer: ReturnType<typeof setTimeout> | null = null;

function notifyGoThrough(): void {
  goThroughVersion += 1;
  for (const listener of [...goThroughListeners]) listener();
}

export function setGoThrough(next: GoThroughOrder | null): void {
  goThrough = next;
  notifyGoThrough();
}

export const subscribeGoThrough = (listener: () => void) => {
  goThroughListeners.add(listener);
  return () => { goThroughListeners.delete(listener); };
};

function cancelUnlinkedCheck(): void {
  if (unlinkedCheckTimer !== null) {
    clearTimeout(unlinkedCheckTimer);
    unlinkedCheckTimer = null;
  }
}

export const readGoThrough = (): GoThroughOrder | null => goThrough;
/** Counts every change of the list. */
export const readGoThroughVersion = (): number => goThroughVersion;

export function clearProjectGoThrough(): void {
  const had = goThrough !== null;
  goThrough = null;
  cancelUnlinkedCheck();
  stopWatchingGoThrough?.();
  stopWatchingGoThrough = null;
  if (had) notifyGoThrough();
}

function linkMatchesGoThrough(link: ProjectDocumentLink): boolean {
  return Boolean(
    goThrough
    && link.projectId === goThrough.projectId
    && (link.projectCreatedAt === undefined || link.projectCreatedAt === goThrough.createdAt)
    && (goThrough.refIds.includes(link.refId)
      || goThrough.detourRefId === link.refId
      || goThrough.departingRefId === link.refId),
  );
}

function scheduleUnlinkedCheck(docId: string): void {
  cancelUnlinkedCheck();
  // Opening the next project photo finishes its tab transition just before linking the document; check on the next turn.
  unlinkedCheckTimer = setTimeout(() => {
    unlinkedCheckTimer = null;
    if (!goThrough || useDocumentTabsStore.getState().transitioning) return;
    const live = useEditorStore.getState();
    if (live.hubOpen || live.document?.id !== docId) return;
    const latestLink = getProjectDocumentLink(docId);
    if (!latestLink || !linkMatchesGoThrough(latestLink)) clearProjectGoThrough();
  }, 0);
}

function checkActiveEditorDocument(): void {
  if (!goThrough) return;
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
    if (!goThrough || state.hubOpen || !state.document) return;
    const link = getProjectDocumentLink(state.document.id);
    if (link && !linkMatchesGoThrough(link)) clearProjectGoThrough();
  });
  const unsubEditor = useEditorStore.subscribe((state, previous) => {
    if (!goThrough || (state.document === previous.document && state.hubOpen === previous.hubOpen)) return;
    checkActiveEditorDocument();
  });
  const unsubTabs = useDocumentTabsStore.subscribe((state, previous) => {
    if (!goThrough || state.transitioning === previous.transitioning || state.transitioning) return;
    checkActiveEditorDocument();
  });
  stopWatchingGoThrough = () => {
    unsubLinks();
    unsubEditor();
    unsubTabs();
  };
}

export function matchingGoThrough(project: Pick<LibraryProject, 'id' | 'createdAt'>): GoThroughOrder | null {
  return goThrough && goThrough.projectId === project.id && goThrough.createdAt === project.createdAt ? goThrough : null;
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

export function isInProjectGoThrough(project: Pick<LibraryProject, 'id' | 'createdAt'>, refId: string): boolean {
  return Boolean(matchingGoThrough(project)?.refIds.includes(refId));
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
  const own = goThrough;
  let opened = false;
  try {
    opened = await open(ref);
  } finally {
    if (!opened && goThrough === own) clearProjectGoThrough();
  }
  // Never auto-run Make Shop-Ready over unsaved edits already open in a tab.
  if (opened && !alreadyUnsaved) requestShopReady();
  return opened;
}
