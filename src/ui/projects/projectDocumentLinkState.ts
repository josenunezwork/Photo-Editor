import { photoProject } from '@/lib/export/photoProject';
import { subscribeLocalProjectWrites } from '@/lib/library/libraryNotifications';
import { matchesProjectPhotoHead, projectPhotoHead, type ProjectPhotoConflictOrigin, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import { unseenLosses } from '@/lib/project/layersLeftOut';
import type { Document } from '@/model/Document';
import { DocumentIdentityWeakMap } from '@/model/selectionMask8';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { create } from 'zustand';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';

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
  projectName?: string;
  refId: string;
  revisionAtOpen?: number;
  tileDocumentIdAtOpen?: string;
  head?: ProjectPhotoHead;
  projectCreatedAt?: number;
}

export const projectDocumentLinks = new Map<string, ProjectDocumentLink>();
photoProject.of = documentId => projectDocumentLinks.get(documentId)?.projectId;
export const projectDocumentsAtOpen = new DocumentIdentityWeakMap<ProjectDocumentLink>();

export function projectDocumentMatchesOpenHead(document: Document, project: LibraryProject, ref: LibraryDocumentRef): boolean {
  const opened = projectDocumentsAtOpen.get(document);
  return !!opened?.head && opened.projectId === project.id && opened.refId === ref.id
    && opened.projectCreatedAt === project.createdAt && matchesProjectPhotoHead(ref, opened.head);
}
export const detachedProjectPhotos = new Map<string, ProjectDocumentLink & { projectName: string }>();
export const useProjectDocumentLinkStore = create<{ epoch: number; fileCopyRequest: Document | null;
  /** The open photo that is just going to the version the person put in front (`openPhotoFollowsProject.ts`). */
  followingId: string | null }>(() => ({
  epoch: 0, fileCopyRequest: null, followingId: null,
}));
const toldOfLoss = new Set<string>();

/** What a project's copy of this photo holds less than its own file, though both look the same. */
export function unseenLossNotes({ bitDepth, id }: Document, keptDepth = false): string[] {
  const loss = unseenLosses.get(id), notes: string[] = [];
  if (loss?.bits) notes.push(PROJECT_LINKED_COPY.runSavedIn8Bit(loss.bits));
  else if (bitDepth === 16 && !keptDepth) notes.push(PROJECT_LINKED_COPY.savedIn8Bit);
  if (loss?.editing) notes.push(PROJECT_LINKED_COPY.savedLessEditable);
  if (loss?.firstPictureNote) notes.push(loss.firstPictureNote);
  return notes;
}

/** Says that on the first project save of each open photo: the save itself looks complete. */
export function tellOfUnseenLoss(document: Document, showToast: CanvasActions['showToast'] | undefined, keptDepth = false): void {
  const notes = unseenLossNotes(document, keptDepth);
  if (notes.length === 0 || !showToast || toldOfLoss.has(document.id)) return;
  toldOfLoss.add(document.id);
  // The photo of a run closes at once, and a notice that belongs to it would go with it.
  const policy = unseenLosses.has(document.id) && shownEverywhere(operationNotificationPolicy(null, 'info'), 'saved-by-run');
  for (const note of notes) {
    if (policy) showToast(note, 'info', undefined, undefined, policy);
    else showToast(note, 'info');
  }
}

const localHeads = new WeakMap<ProjectDocumentLink, { head: ProjectPhotoHead; versionIds: string[] }>();
let observingLocalWrites = false;

/**
 * Starts recording this tab's own photo-head writes; idempotent. Called when the first link is
 * remembered, never at import: a top-level call reads libraryNotifications' listener set, and when
 * Rollup places this module in a chunk that editor-core imports back, that read hits the set before
 * it is initialized and production fails to boot (TDZ). Before any link exists the listener is a no-op.
 */
export function observeLocalProjectWrites(): void {
  if (observingLocalWrites) return;
  observingLocalWrites = true;
  subscribeLocalProjectWrites(recordLocalProjectWrite);
}

function recordLocalProjectWrite(project: LibraryProject, previous: LibraryProject): void {
  if (project.createdAt !== previous.createdAt) return;
  for (const link of projectDocumentLinks.values()) {
    if (link.projectId !== project.id || link.projectCreatedAt !== project.createdAt) continue;
    const ref = project.documents.find(item => item.id === link.refId);
    const before = previous.documents.find(item => item.id === link.refId);
    const head = ref && projectPhotoHead(ref);
    if (ref && head && before && !matchesProjectPhotoHead(before, head)) {
      localHeads.set(link, { head, versionIds: ref.versions?.map(version => version.id) ?? [] });
    }
  }
}

export function projectPhotoConflictOrigin(project: LibraryProject, ref: LibraryDocumentRef, document: Document | null): ProjectPhotoConflictOrigin {
  const link = document && getProjectDocumentLink(document.id);
  if (!link || link.projectId !== project.id || link.refId !== ref.id || project.createdAt !== link.projectCreatedAt) return 'peer';
  const local = localHeads.get(link);
  // Project metadata can move independently. A restore also changes the version identities,
  // so a peer restoring the same snapshot later does not inherit this tab's attribution.
  const versions = ref.versions ?? [];
  return local && matchesProjectPhotoHead(ref, local.head) && versions.length === local.versionIds.length
    && versions.every((version, index) => version.id === local.versionIds[index]) ? 'local' : 'peer';
}

/**
 * Returns the project/ref the live document `documentId` was opened from, or
 * `undefined` when the document has no known project linkage (opened from a
 * file, a new document, or an unrelated source that was never recorded).
 */
export function getProjectDocumentLink(documentId: string): ProjectDocumentLink | undefined {
  return projectDocumentLinks.get(documentId);
}

export function linkedProjectPhoto(project: LibraryProject | null | undefined, link: ProjectDocumentLink): LibraryDocumentRef | undefined {
  if (!project || project.deletedAt !== undefined
    || (link.projectCreatedAt !== undefined && project.createdAt !== link.projectCreatedAt)) return undefined;
  return project.documents.find(ref => ref.id === link.refId);
}

export function projectPhotoIsStale(document: Document | null, project: LibraryProject, ref: LibraryDocumentRef): boolean {
  const link = document && getProjectDocumentLink(document.id);
  return !!link?.head && link.projectId === project.id && link.refId === ref.id
    && (link.projectCreatedAt !== undefined && project.createdAt !== link.projectCreatedAt
      || !matchesProjectPhotoHead(ref, link.head));
}
