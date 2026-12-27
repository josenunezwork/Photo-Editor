import { useSyncExternalStore } from 'react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { requestShopReady } from '@/lib/shell/shopReadyState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink, useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';
import { projectUnsavedPhotoIds } from './projectEditorSession';

/**
 * The left-over photos a person is going through after Make Shop-Ready. Kept apart from the shown order
 * (`projectShownOrder.ts`), which the project page rewrites whenever a photo is opened. In memory only.
 */
interface GoThroughOrder {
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

function setGoThrough(next: GoThroughOrder | null): void {
  goThrough = next;
  notifyGoThrough();
}

const subscribeGoThrough = (listener: () => void) => {
  goThroughListeners.add(listener);
  return () => { goThroughListeners.delete(listener); };
};

/** Re-renders callers such as AskProjectSave whenever the go-through list advances or ends. */
export const useProjectGoThroughVersion = (): number => useSyncExternalStore(subscribeGoThrough, () => goThroughVersion);

function cancelUnlinkedCheck(): void {
  if (unlinkedCheckTimer !== null) {
    clearTimeout(unlinkedCheckTimer);
    unlinkedCheckTimer = null;
  }
}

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

function watchGoThroughDeparture(): void {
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

/** The next photo of the list, null after its last one, undefined for a photo outside it. */
export function goThroughAfter(project: LibraryProject, active: GoThroughOrder, refId: string): LibraryDocumentRef | null | undefined {
  const byId = new Map(project.documents.map(ref => [ref.id, ref]));
  const list = active.refIds.flatMap(id => {
    const ref = byId.get(id);
    return ref && (ref.source.kind !== 'placeholder' || ref.id === refId) ? [ref] : [];
  });
  const at = list.findIndex(ref => ref.id === refId);
  if (at >= 0) return list[at + 1] ?? null;
  if (active.detourRefId === refId) return list[0] ?? null;
  return undefined;
}

/**
 * Advances the go-through list ahead of switching/opening the next photo so the arriving tab never renders a stale next
 * photo and an unsaved same-project detour does not wipe the remaining list. Reverts if the open/switch fails.
 */
export function stepProjectGoThrough(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  fromRefId: string,
  toRefId: string,
): { readonly inGoThrough: boolean; readonly settle: (opened: boolean) => void } {
  const active = matchingGoThrough(project);
  if (!active || (!active.refIds.includes(fromRefId) && active.detourRefId !== fromRefId)) {
    return { inGoThrough: false, settle: () => {} };
  }
  const previous = active;
  const inGoThrough = active.refIds.includes(toRefId);
  const remaining = active.refIds.filter(id => id !== fromRefId);
  let stepped: GoThroughOrder | null = null;
  let clearedVersion = -1;
  if (!remaining.length) {
    clearProjectGoThrough();
    clearedVersion = goThroughVersion;
  } else {
    stepped = {
      ...active,
      refIds: remaining,
      detourRefId: inGoThrough ? null : toRefId,
      departingRefId: fromRefId,
    };
    setGoThrough(stepped);
  }
  return {
    inGoThrough,
    settle: (opened: boolean) => {
      if (opened) {
        if (stepped && goThrough === stepped) setGoThrough({ ...stepped, departingRefId: null });
        return;
      }
      if (stepped ? goThrough === stepped : goThrough === null && goThroughVersion === clearedVersion) {
        setGoThrough(previous);
        watchGoThroughDeparture();
      }
    },
  };
}

/** Ends the go-through list when saving its last photo without stepping onward. */
export function finishPhotoInProjectGoThrough(project: LibraryProject, refId: string): void {
  const active = matchingGoThrough(project);
  if (!active || (!active.refIds.includes(refId) && active.detourRefId !== refId)) return;
  if (goThroughAfter(project, active, refId) === null) clearProjectGoThrough();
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
