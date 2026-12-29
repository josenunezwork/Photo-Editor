import { photoProject } from '@/lib/export/photoProject';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { observeProjectAskPhotoMemory } from './projectAskPhotoHistory';
import { followPhotoEdits } from './photoEditedStep';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from '@/lib/library/projectPhotoOpenLock';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { readProjectCollectionSaveReceipt, recordProjectCollectionSave } from './projectCollectionSaveState';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';

import { detachedProjectPhotos, getProjectDocumentLink, observeLocalProjectWrites, projectDocumentLinks as links, projectDocumentsAtOpen, projectDocumentMatchesOpenHead,
  useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';

export { getProjectDocumentLink, projectPhotoIsStale, type ProjectDocumentLink } from './projectDocumentLinkState';

// A photo can stay open after its project was deleted for good: its export settings then no longer go under that project.
photoProject.of = documentId => {
  const link = links.get(documentId);
  return link && useLibraryStore.getState().projects.some(({ id, createdAt }) => id === link.projectId
    && (link.projectCreatedAt === undefined || createdAt === link.projectCreatedAt)) ? link.projectId : undefined;
};

let observingPhotoHistory = false;
/** The link a photo had before a save gave it a newer one: an Undo of that save goes back to it, and to no older one. */
const linkBeforeSave = new WeakMap<ProjectDocumentLink, ProjectDocumentLink>();

function earlierLink(link: ProjectDocumentLink, project: LibraryProject, ref: LibraryDocumentRef): ProjectDocumentLink | undefined {
  const earlier = linkBeforeSave.get(link);
  return earlier?.head && earlier.projectCreatedAt === project.createdAt && matchesProjectPhotoHead(ref, earlier.head) ? earlier : undefined;
}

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
export function rememberProjectDocumentLink(documentId: string, link: ProjectDocumentLink, atOpen = true): void {
  const document = useEditorStore.getState().document;
  const projectName = link.projectName ?? useLibraryStore.getState().projects.find(project => project.id === link.projectId)?.name;
  detachedProjectPhotos.delete(documentId);
  const remembered = { ...link, ...(projectName ? { projectName } : {}), ...(link.head ? { head: { ...link.head } } : {}) };
  if (atOpen && !links.has(documentId) && document?.id === documentId) projectDocumentsAtOpen.set(document, remembered);
  observeLocalProjectWrites();
  links.set(documentId, remembered);
  useProjectDocumentLinkStore.setState(state => ({ epoch: state.epoch + 1 }));
  if (!observingPhotoHistory) {
    observeProjectAskPhotoMemory(id => links.has(id));
    useDocumentTabsStore.subscribe((state, previous) => {
      if (state.tabs !== previous.tabs || state.activeTabId !== previous.activeTabId || state.transitioning !== previous.transitioning
        || state.automationIsolation !== previous.automationIsolation || state.automationLease !== previous.automationLease) syncPhotoPresence();
    });
    useEditorStore.subscribe((state, previous) => {
      if (state.document?.id !== previous.document?.id) syncPhotoPresence();
      followPhotoEdits(state, previous);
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

/** Call with the committed postimage and the exact document captured for its head. */
export function recordProjectDocumentCommit(
  document: Document, project: LibraryProject, ref: LibraryDocumentRef, kind: 'capture' | 'restore' = 'capture',
): void {
  const link = getProjectDocumentLink(document.id);
  if (link?.projectId === project.id && link.refId === ref.id) {
    if (kind === 'restore' && !projectDocumentMatchesOpenHead(document, project, ref)) {
      const receipt = readProjectCollectionSaveReceipt(document, project.id, ref.id);
      // Undo can return to edits that were never captured in the restored head.
      if (!receipt || !matchesProjectPhotoHead(ref, { tileDocumentId: receipt.tileDocumentId })) {
        // They were made on this very version, before the save that was undone, so they can be saved over it again.
        const earlier = earlierLink(link, project, ref);
        if (earlier) links.set(document.id, earlier);
        if (earlier) useProjectDocumentLinkStore.setState(state => ({ epoch: state.epoch + 1 }));
        return;
      }
    }
    rememberProjectDocumentLink(document.id, { ...projectDocumentLink(project.id, ref, document.revision, project.createdAt),
      projectName: project.name }, false);
    const saved = links.get(document.id);
    if (saved && kind === 'capture') linkBeforeSave.set(saved, link);
  }
  if (kind === 'capture' && ref.source.kind === 'snapshot' && ref.source.fidelity) {
    recordProjectCollectionSave(document, {
      projectId: project.id, projectName: project.name, refId: ref.id,
      tileDocumentId: ref.source.tileDocumentId, fidelity: ref.source.fidelity, savedAt: project.updatedAt,
    });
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
  detachedProjectPhotos.clear();
  useProjectDocumentLinkStore.setState(state => ({ epoch: state.epoch + 1, fileCopyRequest: null }));
  syncOpenProjectPhotoLocks(new Set());
}
