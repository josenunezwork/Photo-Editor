import type { PixelBuffer } from '@/lib/export/exportFormats';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { packDeepHalfPixelsAsRgba8 } from '@/lib/library/deepHalfPixelPack';
import type { AuthoritativeSavedProjectDocumentSnapshot, ProjectSnapshotCapacityError } from '@/lib/library/projectDocuments';
import { editableSnapshotTransientLimitBytes, hasExpandedSnapshotRoom, projectSnapshotRecordLimitBytes } from '@/lib/library/projectSnapshotRoom';
import { saveStreamingProjectDocumentSnapshotAtIdV1 } from '@/lib/library/streamProjectDocument';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';
import { PhotoLeftAloneError, TOO_LARGE_MESSAGE } from '@/lib/project/layersLeftOut';
import type { Document } from '@/model/Document';
import { createId, layerSourceSize } from '@/model/Layer';
import { reportLostMasks, settleMissingMasks } from '@/ui/canvas/missingLayerMasks';

import { PhotoNotTakenError, readBytes, type PhotoAtSavePorts } from './photoAtSave';
import { SNAPSHOT_CAPACITY_COPY } from './projectSaveCopy';

/** Peak 8-bit bytes held when streaming one plane at a time (composite, layer source, or mask). */
function maxReadPlaneBytes(document: Document): number {
  return document.layers.reduce((largest, layer) => {
    if (layer.type !== 'raster' && !layer.hasMask) return largest;
    const { w, h } = layerSourceSize(layer);
    return Math.max(largest, w * h * 4);
  }, document.width * document.height * 4);
}

function canStreamEditableCapture(document: Document): boolean {
  const ramBytes = readHostDeviceMemoryBytes();
  return hasExpandedSnapshotRoom(ramBytes)
    && maxReadPlaneBytes(document) <= editableSnapshotTransientLimitBytes(ramBytes)
    && readBytes(document) <= projectSnapshotRecordLimitBytes(ramBytes);
}

/** Stores a photo whose layers together are too large to hold: each is read, written and dropped before the next. */
export async function streamPhotoAtSave(
  document: Document, { compositor, savedSelections, tabId, holdsUnchanged, noteStoredVersion, showToast }: PhotoAtSavePorts,
  { isWhole, library, readsSubmitAtOnce }: {
    readonly isWhole: boolean;
    readonly library: { readonly ProjectSnapshotCapacityError: typeof ProjectSnapshotCapacityError };
    readonly readsSubmitAtOnce: boolean;
  },
): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  if (!canStreamEditableCapture(document)) {
    throw new library.ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.offerFlattened, { cause: new PhotoLeftAloneError(TOO_LARGE_MESSAGE) });
  }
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
