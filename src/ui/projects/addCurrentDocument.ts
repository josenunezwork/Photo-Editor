/**
 * "Add current document" for the IMP7 Projects-browser detail view. Captures the
 * active editor {@link Document} as a durable tile snapshot and appends a
 * {@link LibraryDocumentRef} to a project.
 *
 * This deliberately duplicates the shape of {@link ProjectPanel}'s `handleAddCurrent`
 * (dedup across the two Projects surfaces is intentional this wave — the panel
 * keeps its own flow). The one addition here is that the built ref carries the v2
 * analytics fields — `revisionAtAdd` (the document's live revision) and
 * `storageBytes` (the tile store's recorded `estimatedBytes`) — so the detail
 * view's analytics strip can report honest megapixel/size figures without
 * re-reading the snapshot. Canvas owns the direct GPU resource capture and
 * returns the authoritative tile id, byte estimate, and fidelity.
 */

import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, SnapshotFidelity } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { saveProjectEdit } from './saveProjectEdit';
import { useLibraryStore } from '@/state/libraryStore';
import { noteProjectSnapshotStoredDepth } from '@/ui/projects/projectCollectionSaveState';
import { getProjectDocumentLink, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

export interface AddCurrentDocumentDeps {
  projectId: string;
  document: Document;
  actions: CanvasActions;
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
  fidelity?: SnapshotFidelity;
}

/**
 * Snapshots the active document and adds it to `projectId`, returning the created
 * ref. Throws with a user-facing message when the composite cannot be captured or
 * the snapshot fails a byte budget — the caller surfaces it via a toast.
 */
export async function addCurrentDocument({
  projectId,
  document,
  actions,
  addDocumentToProject,
  fidelity = 'editable',
}: AddCurrentDocumentDeps): Promise<LibraryDocumentRef> {
  const link = getProjectDocumentLink(document.id);
  const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
  const existing = link?.projectId === projectId ? project?.documents.find(item => item.id === link.refId) : undefined;
  if (existing) return saveProjectEdit(projectId, existing, document, actions, fidelity);

  // Both captures are identity- and revision-bound. A same-ID replacement is
  // still a different document: never combine its pixels with this metadata.
  const captureRequest = {
    documentId: document.id,
    expectedDocument: document,
    expectedRevision: document.revision,
  };
  const thumbnail = await captureFittingLibraryThumbnail(async () => {
    const thumb = await actions.snapshotComposite({ maxEdge: STORED_PICTURE_EDGE, ...captureRequest });
    return thumb?.dataUrl ?? null;
  });
  if (!thumbnail) {
    throw new Error('The photo changed before it could be added. Review it and try again.');
  }
  const saved = await actions.captureLibrarySnapshot(fidelity, captureRequest);

  const title = document.name.trim().length > 0 ? document.name.trim() : 'Untitled';
  const ref: LibraryDocumentRef = {
    id: createId('library-doc-ref'),
    title,
    width: document.width,
    height: document.height,
    layerCount: document.layers.length,
    thumbnail,
    source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
    addedAt: Date.now(),
    // v2 analytics fields — the honest, local inputs to the detail analytics strip.
    revisionAtAdd: document.revision,
    storageBytes: saved.estimatedBytes,
  };

  await addDocumentToProject(projectId, ref);
  // Link the live document to the snapshot ref it was just captured into, so the
  // Pro dock's "Save version" action lights up immediately without a reopen.
  rememberProjectDocumentLink(document.id, projectDocumentLink(projectId, ref, document.revision, project?.createdAt), false);
  const committedProject = useLibraryStore.getState().projects.find(item => item.id === projectId);
  const committedRef = committedProject?.documents.find(item => item.id === ref.id);
  noteProjectSnapshotStoredDepth(saved.tileDocumentId, saved.storedDepth);
  if (committedProject && committedRef) recordProjectDocumentCommit(document, committedProject, committedRef);
  return ref;
}
