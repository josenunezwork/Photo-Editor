import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { PhotoToSave } from '@/ui/canvas/hooks/photoAtSave';

/** Reads the open photo while the save runs: both reads refuse once the photo changes or leaves the editor. */
export function photoWhileOpen(document: Document, actions: Pick<CanvasActions, 'snapshotComposite' | 'captureLibrarySnapshot'>,
  fidelity: SnapshotFidelity = 'editable'): PhotoToSave {
  const request = { documentId: document.id, expectedDocument: document, expectedRevision: document.revision };
  return {
    document,
    thumbnail: async () => (await actions.snapshotComposite({ maxEdge: STORED_PICTURE_EDGE, ...request }))?.dataUrl ?? null,
    store: () => actions.captureLibrarySnapshot(fidelity, { ...request, ownedFresh: true }),
  };
}
