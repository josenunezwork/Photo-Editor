import type { Compositor } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SnapshotFidelity } from '@/lib/library/types';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { reportLostMasks, settleMissingMasks } from '@/ui/canvas/missingLayerMasks';
import { assertSnapshotFits, type PhotoAtSavePorts } from './photoAtSave';

/**
 * Stores the open photo as a library snapshot, reading its pixels as it goes: once the photo changes or leaves the editor
 * it refuses. Cmd+S does not come here; it takes the photo first (`capturePhotoAtSave`).
 */
export async function captureOpenPhoto(document: Document, { compositor, fidelity, isCurrent, noteMaskLeftOut, ownedFresh, showToast, tabId }: {
  readonly compositor: Compositor;
  readonly fidelity: SnapshotFidelity;
  readonly isCurrent: () => boolean;
  readonly noteMaskLeftOut: PhotoAtSavePorts['noteMaskLeftOut'];
  readonly ownedFresh: boolean;
  readonly showToast: ShowNotification;
  readonly tabId: string;
}): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  // Fences every GPU readback and the durable write entry point.
  const assertCaptureStillMatches = (): void => {
    if (!isCurrent()) throw new Error('The document changed while it was being saved to the project. Save it again to keep the latest changes.');
  };
  // Never store a progressive open's 2048 px preview as the full-size layer.
  if (fullResolutionBlockReason(document.id) !== null) {
    try { await awaitPendingFullResolutionUpgrade(document.id); }
    catch { throw new Error(FULL_RESOLUTION_COPY.failed); }
  }

  const library = await loadProjectDocuments();
  const { saveProjectDocumentSnapshotDetailed, saveProjectDocumentSnapshotAtIdV1, discardFreshProjectDocumentSnapshotV1 } = library;

  assertCaptureStillMatches();

  // The capacity gate deliberately comes before *any* readback. In particular,
  // an editable request must never silently become a flattened one just because
  // the exact capture would exceed this device's snapshot limits.
  await assertSnapshotFits(library, document, fidelity);

  const stored = await settleMissingMasks({ document, tabId, masks: compositor, isCurrent });

  assertCaptureStillMatches();
  const composite = readPixelOnlyDocumentOutput(
    'library-flattened-snapshot',
    document,
    (target) => compositor.readCompositePixelsSrgb(target),
  );
  assertCaptureStillMatches();
  const saveSnapshot = ownedFresh
    ? (input: Parameters<typeof saveProjectDocumentSnapshotDetailed>[0]) => saveProjectDocumentSnapshotAtIdV1(input, createId('library-doc'))
    : saveProjectDocumentSnapshotDetailed;
  const saved = await saveSnapshot({
    document: stored.document,
    fidelity,
    composite,
    readLayerPixels: (layer) => {
      assertCaptureStillMatches();
      return compositor.readLayerPixelsSrgb(layer);
    },
    readMaskPixels: (layer) => {
      assertCaptureStillMatches();
      return compositor.readMaskPixelsSrgb(layer);
    },
  });

  try { assertCaptureStillMatches(); }
  catch (error) {
    if (ownedFresh) await discardFreshProjectDocumentSnapshotV1(saved as AuthoritativeSavedProjectDocumentSnapshot);
    throw error;
  }

  // The storage boundary computes and persists the classification. Keep this
  // assertion at the Canvas boundary so a future storage regression cannot
  // turn an explicit editable capture into a misleading flattened reference.
  if (saved.fidelity !== fidelity) {
    throw new Error('Library snapshot storage did not preserve the requested fidelity.');
  }

  noteMaskLeftOut(document, stored.unreadable.length > 0);
  reportLostMasks(stored, 'saved', showToast);

  return saved as AuthoritativeSavedProjectDocumentSnapshot;
}
