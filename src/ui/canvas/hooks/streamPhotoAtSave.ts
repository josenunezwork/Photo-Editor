import type { PixelBuffer } from '@/lib/export/exportFormats';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { packDeepHalfPixelsAsRgba8 } from '@/lib/library/deepHalfPixelPack';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import { saveStreamingProjectDocumentSnapshotAtIdV1 } from '@/lib/library/streamProjectDocument';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { reportLostMasks, settleMissingMasks } from '@/ui/canvas/missingLayerMasks';

import { PhotoNotTakenError, type PhotoAtSavePorts } from './photoAtSave';

/**
 * Stores a photo whose layers together are too large to hold: each is read, written and dropped before the next.
 * `assertSnapshotFits` has already refused it wherever this device has no room for that.
 */
export async function streamPhotoAtSave(
  document: Document, { compositor, savedSelections, tabId, holdsUnchanged, noteStoredVersion, showToast }: PhotoAtSavePorts,
  { isWhole, readsSubmitAtOnce }: { readonly isWhole: boolean; readonly readsSubmitAtOnce: boolean },
): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  if (fullResolutionBlockReason(document.id) !== null) {
    try { await awaitPendingFullResolutionUpgrade(document.id); }
    catch { throw new PhotoNotTakenError('not-loaded'); }
  }
  const settled = isWhole
    ? { document, lost: [], unreadable: [], older: [] }
    : await settleMissingMasks({ document, tabId, masks: compositor, isCurrent: () => holdsUnchanged(document) });
  const assertStillValid = () => {
    if (!holdsUnchanged(document)) throw new PhotoNotTakenError('changed');
  };
  assertStillValid();
  const requirePixels = async (promise: Promise<PixelBuffer | null> | PixelBuffer | null): Promise<PixelBuffer> => {
    const pixels = await promise;
    if (!pixels) throw new PhotoNotTakenError('not-drawn');
    return pixels;
  };
  const saved = await saveStreamingProjectDocumentSnapshotAtIdV1({
    document: settled.document,
    ...(savedSelections ? { savedSelections } : {}),
    fidelity: 'editable',
    assertStillValid,
    readComposite: () => requirePixels(readPixelOnlyDocumentOutput('library-flattened-snapshot', settled.document, (target) => readsSubmitAtOnce
      ? compositor.readCompositePixelsSrgbAsync(target) : compositor.readCompositePixelsSrgb(target))),
    readLayerPixels: (layer) => requirePixels(readsSubmitAtOnce
      ? compositor.readLayerPixelsSrgbAsync(layer) : compositor.readLayerPixelsSrgb(layer)),
    readMaskPixels: (layer) => requirePixels(readsSubmitAtOnce
      ? compositor.readMaskPixelsSrgbAsync(layer) : compositor.readMaskPixelsSrgb(layer)),
    ...(settled.document.bitDepth === 16 ? {
      readLayerDeepPixels: async (layer) => {
        const half = await (readsSubmitAtOnce ? compositor.readLayerHalfPixelsAtOnce(layer) : compositor.readLayerHalfPixels(layer));
        return half ? packDeepHalfPixelsAsRgba8(half) : null;
      },
    } : {}),
  }, createId('library-doc'));
  noteStoredVersion(document, { leftMaskOut: settled.unreadable.length > 0, storedDepth: saved.storedDepth, savedSelections });
  reportLostMasks(settled, 'saved', showToast);
  return saved;
}
