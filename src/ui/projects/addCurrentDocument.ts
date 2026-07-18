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
 * re-reading the snapshot. It therefore uses `saveProjectDocumentSnapshotDetailed`
 * (which returns the byte count) rather than the legacy byte-dropping wrapper.
 */

import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import type { PixelBuffer } from '@/lib/export/encode';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from '@/lib/library/libraryDb';
import { saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

export interface AddCurrentDocumentDeps {
  projectId: string;
  document: Document;
  actions: CanvasActions;
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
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
}: AddCurrentDocumentDeps): Promise<LibraryDocumentRef> {
  // Two composite snapshots: a small one for the stored thumbnail, and a
  // full-resolution one whose pixels back the durable tile snapshot.
  const thumb = await actions.snapshotComposite({ maxEdge: 192 });
  const full = await actions.snapshotComposite({
    maxEdge: Math.max(document.width, document.height),
  });

  if (!full) {
    throw new Error('Could not capture the current document.');
  }

  const composite = await decodeCompositePixels(full.blob);
  const { tileDocumentId, estimatedBytes } = await saveProjectDocumentSnapshotDetailed({
    document,
    composite,
    // Composite-only snapshot: reopening flattens to a single layer, so the
    // per-layer pixels are not persisted here.
    readLayerPixels: () => null,
  });

  const thumbnail = thumb && thumb.dataUrl.length <= MAX_LIBRARY_THUMBNAIL_BYTES ? thumb.dataUrl : null;
  const title = document.name.trim().length > 0 ? document.name.trim() : 'Untitled';
  const ref: LibraryDocumentRef = {
    id: createId('library-doc-ref'),
    title,
    width: document.width,
    height: document.height,
    layerCount: document.layers.length,
    thumbnail,
    source: { kind: 'snapshot', tileDocumentId },
    addedAt: Date.now(),
    // v2 analytics fields — the honest, local inputs to the detail analytics strip.
    revisionAtAdd: document.revision,
    storageBytes: estimatedBytes,
  };

  await addDocumentToProject(projectId, ref);
  // Link the live document to the snapshot ref it was just captured into, so the
  // Pro dock's "Save version" action lights up immediately without a reopen.
  rememberProjectDocumentLink(document.id, { projectId, refId: ref.id });
  return ref;
}

/**
 * Decode an encoded composite {@link Blob} (from `snapshotComposite`) back into a
 * straight-alpha RGBA {@link PixelBuffer} so it can seed a durable tile snapshot.
 * A one-off IO decode via a throwaway 2D canvas (not layer compositing) — mirrors
 * the private helper in {@link ProjectPanel}; the dedup is deliberate this wave.
 */
async function decodeCompositePixels(blob: Blob): Promise<PixelBuffer> {
  const bitmap = await createImageBitmap(blob);

  try {
    const { width, height } = bitmap;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });

    if (!context) {
      throw new Error('A 2D canvas context is required to capture the document.');
    }

    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, data: new Uint8Array(data.buffer.slice(0)) };
  } finally {
    bitmap.close();
  }
}
