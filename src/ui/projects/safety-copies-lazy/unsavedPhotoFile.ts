/** An open photo with edits that were never saved, read from its crash-recovery copy and packed as a project file. */
import { encodeExactPngInWorker } from '@/lib/export/encoderWorker';
import { hydrateRecoverySavedSelections } from '@/lib/platform/recoverySavedSelections';
import { expandMask8ToRgba8 } from '@/lib/platform/recoveryResourceHash';
import {
  isTiledRecoverySession, loadTiledRecoveryDepth, loadTiledRecoveryMaskFloat32, loadTiledRecoveryPixels, loadTiledRecoverySnapshot, migrateRecoveryDocumentMetadata,
  type RecoveryTileReference, type StoredSession,
} from '@/lib/platform/lazySessionRecovery';
import type { ReadbackPixels } from '@/engine/Compositor';
import type { DeepProjectRasterPixels } from '@/lib/project/deepRasterArchive';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { restoreStoredAdjustmentAreas } from '@/model/AdjustmentArea';
import { createSelectionFromMask } from '@/model/Selection';

/** Null when a part of it cannot be read: half a photo is not carried as if it were whole. */
export async function unsavedPhotoFile(offered: StoredSession): Promise<Uint8Array | null> {
  if (!isTiledRecoverySession(offered)) return offered.archive;
  if (offered.unreadMasks?.length) return null;
  const snapshot = await loadTiledRecoverySnapshot(offered);
  if (!snapshot) return null;
  try {
    const { session } = snapshot;
    const mask = async (reference: RecoveryTileReference) => {
      const read = await loadTiledRecoveryMaskFloat32(snapshot, reference);
      if (!read) throw new Error('A mask is incomplete.');
      return read;
    };
    const savedSelections = await hydrateRecoverySavedSelections(session);
    const stored = session.document.selection;
    if (stored && !session.selectionResource) return null;
    const selection = stored ? createSelectionFromMask(stored.width, stored.height, (await mask(session.selectionResource!)).data, stored.feather) : null;
    const document = restoreStoredAdjustmentAreas({ ...migrateRecoveryDocumentMetadata(session.document), selection });
    const pixels = new Map<string, ReadbackPixels>();
    const masks = new Map<string, ReadbackPixels>();
    const deep = new Map<string, DeepProjectRasterPixels>();
    const byLayer = new Map(session.layerResources.map(references => [references.layerId, references]));
    for (const layer of document.layers) {
      const references = byLayer.get(layer.id);
      if (layer.type === 'raster') {
        const read = references?.source ? await loadTiledRecoveryPixels(snapshot, references.source) : null;
        if (!read) return null;
        pixels.set(layer.id, read);
        const depth = references?.deepSource ? await loadTiledRecoveryDepth(snapshot, references.deepSource) : null;
        if (depth) deep.set(layer.id, { ...depth, format: 'rgba16f-half' });
      }
      if (layer.hasMask) {
        if (!references?.mask) return null;
        const { data, width, height } = await mask(references.mask);
        masks.set(layer.id, { width, height, data: expandMask8ToRgba8(Uint8Array.from(data, value => Math.round(value * 255))) });
      }
    }
    return await createGimpshopArchive({
      document, viewport: session.viewport, savedSelections, sameBytesEachTime: true, encodePixels: encodeExactPngInWorker,
      readLayerPixels: layer => pixels.get(layer.id) ?? null,
      readMaskPixels: layer => masks.get(layer.id) ?? null,
      ...(deep.size > 0 ? { readLayerDeepPixels: layer => deep.get(layer.id) ?? null } : {}),
    });
  } catch { return null; } finally { snapshot.release(); }
}
