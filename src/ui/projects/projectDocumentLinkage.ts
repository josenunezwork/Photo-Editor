import { matchesProjectPhotoHead, projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { observeProjectAskPhotoMemory } from './projectAskPhotoHistory';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from '@/lib/library/projectPhotoOpenLock';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/**
 * In-memory linkage from a live editor {@link Document} back to the project
 * document ref it was opened from. Powers ProjectPanel's "Save version" action,
 * which needs to know which project item the active document maps to so it can
 * archive the outgoing head instead of minting a sibling ref.
 *
 * Deliberately module-scoped and NEVER persisted: the mapping is keyed by the
 * in-memory `Document.id` (a fresh `createId` per open) and is only meaningful
 * for the current session. Ids are unique, so a stale entry left behind after a
 * tab closes can never be re-matched by a different document — the worst case is
 * a handful of dead keys. Photo presence follows the resident editor tabs.
 */

/** The project + document-ref a live editor document was opened from. */
export interface ProjectDocumentLink {
  projectId: string;
  refId: string;
  revisionAtOpen?: number;
  tileDocumentIdAtOpen?: string;
  head?: ProjectPhotoHead;
  projectCreatedAt?: number;
}

const links = new Map<string, ProjectDocumentLink>();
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
  links.set(documentId, { ...link, ...(link.head ? { head: { ...link.head } } : {}) });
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

export function projectPhotoIsStale(document: Document | null, project: LibraryProject, ref: LibraryDocumentRef): boolean {
  const link = document && getProjectDocumentLink(document.id);
  return !!link?.head && link.projectId === project.id && link.refId === ref.id
    && (link.projectCreatedAt !== undefined && project.createdAt !== link.projectCreatedAt
      || !matchesProjectPhotoHead(ref, link.head));
}

export function advanceProjectDocumentLink(document: Document, project: LibraryProject, ref: LibraryDocumentRef): void {
  const link = getProjectDocumentLink(document.id);
  if (link?.projectId === project.id && link.refId === ref.id) {
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
  }
}

/**
 * Returns the project/ref the live document `documentId` was opened from, or
 * `undefined` when the document has no known project linkage (opened from a
 * file, a new document, or an unrelated source that was never recorded).
 */
export function getProjectDocumentLink(documentId: string): ProjectDocumentLink | undefined {
  return links.get(documentId);
}

/** Drops the linkage for `documentId` (e.g. when its tab closes). */
export function forgetProjectDocumentLink(documentId: string): void {
  links.delete(documentId);
  syncPhotoPresence();
}

/** Test-only: clears every recorded linkage. */
export function clearProjectDocumentLinks(): void {
  links.clear();
  syncOpenProjectPhotoLocks(new Set());
}
