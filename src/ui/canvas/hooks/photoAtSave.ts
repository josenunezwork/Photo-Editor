import type { Compositor } from '@/engine/Compositor';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { fullResolutionBlockReason, awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { assessProjectSnapshotCapacity, AuthoritativeSavedProjectDocumentSnapshot, ProjectSnapshotCapacityError } from '@/lib/library/projectDocuments';
import { packDeepHalfPixelsAsRgba8 } from '@/lib/library/deepHalfPixelPack';
import { MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES } from '@/lib/library/projectSnapshotLimits';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import type { SnapshotFidelity } from '@/lib/library/types';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { ShowNotification } from '@/lib/platform/notifications';
import { PhotoLeftAloneError, TOO_LARGE_MESSAGE } from '@/lib/project/layersLeftOut';
import type { Document } from '@/model/Document';
import { createId, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { reportLostMasks, settleMissingMasks, type SettledMasks } from '@/ui/canvas/missingLayerMasks';
import { encodeStoredPicture } from '@/ui/canvas/snapshot/photoThumbnailEncode';
import { prepareBoundedPngSource } from '@/ui/canvas/snapshot/snapshotEncode';
import { SNAPSHOT_CAPACITY_COPY } from './projectSaveCopy';

/** One photo to be written to a project: what it is, its small picture, and the write of its layers. */
export interface PhotoToSave {
  readonly document: Document;
  readonly thumbnail: () => Promise<string | null>;
  /** Writes a new editable version that no project names yet. */
  readonly store: () => Promise<AuthoritativeSavedProjectDocumentSnapshot>;
}

/** The photo could not be taken as it was at Save. `projectLinkedFailureMessage` has the words for each reason. */
export class PhotoNotTakenError extends Error {
  constructor(readonly reason: 'changed' | 'not-drawn' | 'not-loaded') {
    super(`The photo could not be taken for its save: ${reason}.`);
    this.name = 'PhotoNotTakenError';
  }
}

/** True once the renderer submits a whole read before it returns to its caller, so no edit can slip in between. */
let readsSubmitAtOnce = false;

/** Fetches the reader that keeps Cmd+S from holding the page. Until it is here a save reads its pixels synchronously. */
export async function warmPhotoReads(compositor: Compositor | null): Promise<void> {
  if (readsSubmitAtOnce || typeof compositor?.loadAsyncReadback !== 'function') return;
  readsSubmitAtOnce = await compositor.loadAsyncReadback();
}

interface PhotoPixels {
  readonly settled: SettledMasks;
  readonly composite: PixelBuffer;
  readonly layers: ReadonlyMap<string, PixelBuffer | null>;
  readonly deepLayers: ReadonlyMap<string, PixelBuffer | null>;
  readonly masks: ReadonlyMap<string, PixelBuffer | null>;
}

function readBytes(document: Document): number {
  const rasterMultiplier = document.bitDepth === 16 ? 3 : 1;
  return document.layers.reduce((bytes, layer) => {
    const { w, h } = layerSourceSize(layer);
    return bytes + w * h * 4 * ((layer.type === 'raster' ? rasterMultiplier : 0) + (layer.hasMask ? 1 : 0));
  }, document.width * document.height * 4);
}

const isTooLargeToRead = (document: Document): boolean => readBytes(document) > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES;

function readThumbnail(compositor: Compositor, document: Document): PixelBuffer | null {
  try {
    return readPixelOnlyDocumentOutput('bounded-composite-snapshot', document,
      (target) => compositor.captureCompositeSample(target, STORED_PICTURE_EDGE, true));
  } catch { return null; }
}

/**
 * Submits every read before its first await. Layer textures are painted in place, so a read submitted after an await
 * could hold the next stroke, or a photo half of each.
 */
async function readPhoto(compositor: Compositor, settled: SettledMasks): Promise<PhotoPixels> {
  const { document } = settled;
  const composite = readPixelOnlyDocumentOutput('library-flattened-snapshot', document, (target) => readsSubmitAtOnce
    ? compositor.readCompositePixelsSrgbAsync(target) : compositor.readCompositePixelsSrgb(target));
  const layers = document.layers.filter((layer) => layer.type === 'raster').map((layer) => ({
    id: layer.id, read: readsSubmitAtOnce ? compositor.readLayerPixelsSrgbAsync(layer) : compositor.readLayerPixelsSrgb(layer),
  }));
  const captureDeep = document.bitDepth === 16 && Boolean(compositor.caps?.colorBufferFloat);
  const deepReads = captureDeep
    ? document.layers.filter((layer) => layer.type === 'raster').map((layer) => ({
        id: layer.id,
        read: Promise.resolve(readsSubmitAtOnce ? compositor.readLayerHalfPixelsAsync(layer) : compositor.readLayerHalfPixels(layer))
          .then((half) => (half ? packDeepHalfPixelsAsRgba8(half) : null)),
      }))
    : [];
  const masks = document.layers.filter((layer) => layer.hasMask).map((layer) => ({
    id: layer.id, read: readsSubmitAtOnce ? compositor.readMaskPixelsSrgbAsync(layer) : compositor.readMaskPixelsSrgb(layer),
  }));
  const settle = async (reads: readonly { readonly id: string; readonly read: PixelBuffer | null | Promise<PixelBuffer | null> }[]) =>
    new Map(await Promise.all(reads.map(async ({ id, read }) => [id, await read] as const)));
  const [pixels, layerPixels, deepLayerPixels, maskPixels] = await Promise.all([composite, settle(layers), settle(deepReads), settle(masks)]);
  // The async read answers null where the synchronous one throws: the graphics card would not draw the photo.
  if (!pixels) throw new PhotoNotTakenError('not-drawn');
  return { settled, composite: pixels, layers: layerPixels, deepLayers: deepLayerPixels, masks: maskPixels };
}

export interface PhotoAtSavePorts {
  readonly compositor: Compositor;
  readonly tabId: string;
  /** The photo still holds `document` in an open tab, with no edit under way on its pixels. */
  readonly holdsUnchanged: (document: Document) => boolean;
  /** Whether the stored version lacks a mask that could not be read. */
  readonly noteMaskLeftOut: (document: Document, leftOut: boolean) => void;
  readonly showToast: ShowNotification;
}

/**
 * The photo as it stands now. Its pixels are on their way to memory when this returns, so painting on, another tab, the
 * Projects screens or closing the tab cannot change what is saved.
 */
export function capturePhotoAtSave(document: Document, { compositor, tabId, holdsUnchanged, noteMaskLeftOut, showToast }: PhotoAtSavePorts): PhotoToSave {
  // Freeze saved selections synchronously at Save time so later edits or closing the tab cannot change them.
  const savedSelections = [...useEditorStore.getState().savedSelectionsForDocument(document.id)];
  const isWhole = fullResolutionBlockReason(document.id) === null
    && !document.layers.some((layer) => layer.hasMask && compositor.maskIsGone(layer));
  // `store` refuses this size with its own words; reading it first could exhaust memory.
  const isTooLarge = isTooLargeToRead(document);
  const readLater = async (): Promise<{ thumbnail: PixelBuffer | null; pixels: PhotoPixels }> => {
    // Never store a progressive open's 2048 px preview as the full-size layer. The pixels are not here to take yet, so
    // this one kind of save needs the photo left alone until they are.
    if (fullResolutionBlockReason(document.id) !== null) {
      try { await awaitPendingFullResolutionUpgrade(document.id); }
      catch { throw new PhotoNotTakenError('not-loaded'); }
    }
    const settled = await settleMissingMasks({ document, tabId, masks: compositor, isCurrent: () => holdsUnchanged(document) });
    if (!holdsUnchanged(document)) throw new PhotoNotTakenError('changed');
    return { thumbnail: readThumbnail(compositor, settled.document), pixels: await readPhoto(compositor, settled) };
  };
  const readNow = async () => {
    const thumbnail = readThumbnail(compositor, document);
    return { thumbnail, pixels: await readPhoto(compositor, { document, lost: [], unreadable: [], older: [] }) };
  };
  const read = isTooLarge ? null : isWhole ? readNow() : readLater();
  read?.catch(() => undefined);
  void warmPhotoReads(compositor).catch(() => undefined);

  return {
    document,
    thumbnail: async () => {
      const pixels = (await read)?.thumbnail;
      return pixels ? encodeStoredPicture(prepareBoundedPngSource(pixels)) : null;
    },
    store: async () => {
      const library = await loadProjectDocuments();
      await assertSnapshotFits(library, document, 'editable');
      if (!read) throw new library.ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.offerFlattened);
      const { settled, composite, layers, deepLayers, masks } = (await read).pixels;
      const saved = await library.saveProjectDocumentSnapshotAtIdV1({
        document: settled.document,
        savedSelections,
        fidelity: 'editable',
        composite,
        readLayerPixels: (layer) => layers.get(layer.id) ?? null,
        ...(deepLayers.size > 0 ? { readLayerDeepPixels: (layer) => deepLayers.get(layer.id) ?? null } : {}),
        readMaskPixels: (layer) => masks.get(layer.id) ?? null,
      }, createId('library-doc'));
      noteMaskLeftOut(document, settled.unreadable.length > 0);
      reportLostMasks(settled, 'saved', showToast);
      return saved;
    },
  };
}

/** The same for a photo on a canvas nobody sees. One that is too large is left alone. */
export function captureOffscreenPhoto(document: Document, compositor: Compositor): PhotoToSave {
  if (isTooLargeToRead(document)) throw new PhotoLeftAloneError(TOO_LARGE_MESSAGE);
  return capturePhotoAtSave(document, { compositor, tabId: '', holdsUnchanged: () => true, noteMaskLeftOut: () => undefined, showToast: () => undefined });
}

/** Refuses a snapshot this device has no room for; an editable one never silently becomes a flattened one. */
export async function assertSnapshotFits(
  library: { assessProjectSnapshotCapacity: typeof assessProjectSnapshotCapacity; ProjectSnapshotCapacityError: typeof ProjectSnapshotCapacityError },
  document: Document, fidelity: SnapshotFidelity,
): Promise<void> {
  const { blockedMessage, decision, requested } = await library.assessProjectSnapshotCapacity(document, fidelity);
  if (decision === 'save-requested') return;
  if (decision === 'storage-unavailable') throw new library.ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.storageUnavailable());
  const message = decision === 'offer-flattened' ? SNAPSHOT_CAPACITY_COPY.offerFlattened : blockedMessage
    ?? 'There isn’t room on this device to save this version. Free space on this device, or use Save Project As to keep it as a file.';
  // One picture would still fit, or no device would take this photo: a run leaves it out, because smaller ones can be saved.
  const isOwnSize = decision === 'offer-flattened' || requested.transientLimitExceeded || requested.recordLimitExceeded;
  throw new library.ProjectSnapshotCapacityError(message, isOwnSize ? { cause: new PhotoLeftAloneError(TOO_LARGE_MESSAGE) } : undefined);
}
