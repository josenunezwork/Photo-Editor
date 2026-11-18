import { matchesProjectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';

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

export const projectDocumentLinks = new Map<string, ProjectDocumentLink>();

/**
 * Returns the project/ref the live document `documentId` was opened from, or
 * `undefined` when the document has no known project linkage (opened from a
 * file, a new document, or an unrelated source that was never recorded).
 */
export function getProjectDocumentLink(documentId: string): ProjectDocumentLink | undefined {
  return projectDocumentLinks.get(documentId);
}

export function projectPhotoIsStale(document: Document | null, project: LibraryProject, ref: LibraryDocumentRef): boolean {
  const link = document && getProjectDocumentLink(document.id);
  return !!link?.head && link.projectId === project.id && link.refId === ref.id
    && (link.projectCreatedAt !== undefined && project.createdAt !== link.projectCreatedAt
      || !matchesProjectPhotoHead(ref, link.head));
}
