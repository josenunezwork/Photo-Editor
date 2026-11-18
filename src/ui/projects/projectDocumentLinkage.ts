import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { observeProjectAskPhotoMemory } from './projectAskPhotoHistory';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from '@/lib/library/projectPhotoOpenLock';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { getProjectDocumentLink, projectDocumentLinks as links, projectDocumentsAtOpen,
  useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';

export { getProjectDocumentLink, projectPhotoIsStale, type ProjectDocumentLink } from './projectDocumentLinkState';

let observingPhotoHistory = false;

function syncPhotoPresence(): void {
  const { tabs, activeTabId, transitioning, automationIsolation, automationLease } = useDocumentTabsStore.getState();
  // Keep the user's existing locks while automation borrows and restores the editor.
  if (transitioning || automationIsolation || automationLease) return;
  const liveId = useEditorStore.getState().document?.id;
  const keys = new Set<string>();
  for (const tab of tabs) {
    const documentId = tab.id === activeTabId ? liveId : tab.session?.document?.id;
    const link = documentId === undefined ? undefined : links.get(documentId);
    if (link) keys.add(projectPhotoLockKey(link.projectId, link.refId));
  }
  syncOpenProjectPhotoLocks(keys);
}

/**
 * Records that the live document `documentId` was opened from `link` (a
 * `{ projectId, refId }` pair). Overwrites any prior entry for the same id.
 */
export function rememberProjectDocumentLink(documentId: string, link: ProjectDocumentLink): void {
  const document = useEditorStore.getState().document;
  if (!links.has(documentId) && document?.id === documentId) projectDocumentsAtOpen.add(document);
  links.set(documentId, { ...link, ...(link.head ? { head: { ...link.head } } : {}) });
  useProjectDocumentLinkStore.setState(state => ({ epoch: state.epoch + 1 }));
  if (!observingPhotoHistory) {
    observeProjectAskPhotoMemory(id => links.has(id));
    useDocumentTabsStore.subscribe((state, previous) => {
      if (state.tabs !== previous.tabs || state.activeTabId !== previous.activeTabId || state.transitioning !== previous.transitioning
        || state.automationIsolation !== previous.automationIsolation || state.automationLease !== previous.automationLease) syncPhotoPresence();
    });
    useEditorStore.subscribe((state, previous) => {
      if (state.document?.id !== previous.document?.id) syncPhotoPresence();
    });
    observingPhotoHistory = true;
  }
  syncPhotoPresence();
}

export function projectDocumentLink(projectId: string, ref: LibraryDocumentRef, revision?: number, projectCreatedAt?: number): ProjectDocumentLink {
  const head = projectPhotoHead(ref);
  return { projectId, refId: ref.id, revisionAtOpen: revision,
    tileDocumentIdAtOpen: head?.tileDocumentId ?? undefined, head, projectCreatedAt };
}

export function advanceProjectDocumentLink(document: Document, project: LibraryProject, ref: LibraryDocumentRef): void {
  const link = getProjectDocumentLink(document.id);
  if (link?.projectId === project.id && link.refId === ref.id) {
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
  }
}

/** Drops the linkage for `documentId` (e.g. when its tab closes). */
export function forgetProjectDocumentLink(documentId: string): void {
  if (links.delete(documentId)) useProjectDocumentLinkStore.setState(state => ({ epoch: state.epoch + 1 }));
  syncPhotoPresence();
}

/** Test-only: clears every recorded linkage. */
export function clearProjectDocumentLinks(): void {
  links.clear();
  useProjectDocumentLinkStore.setState(state => ({ epoch: state.epoch + 1 }));
  syncOpenProjectPhotoLocks(new Set());
}
