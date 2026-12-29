import type { Compositor } from '@/engine/Compositor';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { fullResolutionBlockReason, awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type {
  assessProjectSnapshotCapacity, AuthoritativeSavedProjectDocumentSnapshot, ProjectDocumentSnapshotInput, ProjectSnapshotCapacityError,
} from '@/lib/library/projectDocuments';
import { deepCopiesBytes, packDeepHalfPixelsAsRgba8 } from '@/lib/library/deepHalfPixelPack';
import {
  editableSnapshotTransientLimitBytes,
  hasExpandedSnapshotRoom,
  MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES,
  projectSnapshotRecordLimitBytes,
} from '@/lib/library/projectSnapshotLimits';
import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import type { SnapshotFidelity } from '@/lib/library/types';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { ShowNotification } from '@/lib/platform/notifications';
import { PhotoLeftAloneError, TOO_LARGE_MESSAGE } from '@/lib/project/layersLeftOut';
import type { Document } from '@/model/Document';
import { createId, layerSourceSize } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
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
  /** The 16-bit copy of every pixel layer, or nothing: the photo is then saved in 8 bits. */
  readonly deepLayers: ReadonlyMap<string, PixelBuffer>;
  readonly masks: ReadonlyMap<string, PixelBuffer | null>;
}

/** The 8-bit pictures of an editable version. The 16-bit copies are not counted: they give way before a photo is refused. */
function readBytes(document: Document): number {
  return document.layers.reduce((bytes, layer) => {
    const { w, h } = layerSourceSize(layer);
    return bytes + w * h * 4 * ((layer.type === 'raster' ? 1 : 0) + (layer.hasMask ? 1 : 0));
  }, document.width * document.height * 4);
}

/** Peak 8-bit bytes held when streaming one plane at a time (composite, layer source, or mask). */
function maxReadPlaneBytes(document: Document): number {
  return document.layers.reduce((largest, layer) => {
    if (layer.type !== 'raster' && !layer.hasMask) return largest;
    const { w, h } = layerSourceSize(layer);
    return Math.max(largest, w * h * 4);
  }, document.width * document.height * 4);
}

const isTooLargeToRead = (document: Document): boolean => readBytes(document) > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES;

function canStreamEditableCapture(document: Document): boolean {
  const ramBytes = readHostDeviceMemoryBytes();
  return hasExpandedSnapshotRoom(ramBytes)
    && maxReadPlaneBytes(document) <= editableSnapshotTransientLimitBytes(ramBytes)
    && readBytes(document) <= projectSnapshotRecordLimitBytes(ramBytes);
}

function readThumbnail(compositor: Compositor, document: Document): PixelBuffer | null {
  try {
    return readPixelOnlyDocumentOutput('bounded-composite-snapshot', document,
      (target) => compositor.captureCompositeSample(target, STORED_PICTURE_EDGE, true));
  } catch { return null; }
}

/** Never fails: a photo whose 16-bit copies cannot be read or would not fit is saved in 8 bits, and the caller says so. */
async function readDeepLayers(compositor: Compositor, document: Document): Promise<PhotoPixels['deepLayers']> {
  if (document.bitDepth !== 16 || deepCopiesBytes(document.layers, readBytes(document)) === null) return new Map();
  try {
    const copies = await Promise.all(document.layers.filter((layer) => layer.type === 'raster').map(async (layer) => {
      const half = await (readsSubmitAtOnce ? compositor.readLayerHalfPixelsAtOnce(layer) : compositor.readLayerHalfPixels(layer));
      return half && [layer.id, packDeepHalfPixelsAsRgba8(half)] as const;
    }));
    return new Map(copies.every((copy) => copy !== null) ? copies : []);
  } catch { return new Map(); }
}

/**
 * Submits every read before its first await. Layer textures are painted in place, so a read submitted after an await
 * could hold the next stroke, or a photo half of each.
 */
export async function readPhoto(compositor: Compositor, settled: SettledMasks, fidelity: SnapshotFidelity): Promise<PhotoPixels> {
  const { document } = settled;
  const composite = readPixelOnlyDocumentOutput('library-flattened-snapshot', document, (target) => readsSubmitAtOnce
    ? compositor.readCompositePixelsSrgbAsync(target) : compositor.readCompositePixelsSrgb(target));
  const stored = fidelity === 'editable' ? document.layers : [];
  const layers = stored.filter((layer) => layer.type === 'raster').map((layer) => ({
    id: layer.id, read: readsSubmitAtOnce ? compositor.readLayerPixelsSrgbAsync(layer) : compositor.readLayerPixelsSrgb(layer),
  }));
  const masks = stored.filter((layer) => layer.hasMask).map((layer) => ({
    id: layer.id, read: readsSubmitAtOnce ? compositor.readMaskPixelsSrgbAsync(layer) : compositor.readMaskPixelsSrgb(layer),
  }));
  const deep = fidelity === 'editable' ? readDeepLayers(compositor, document) : new Map<string, PixelBuffer>();
  const settle = async (reads: typeof layers) => new Map(await Promise.all(reads.map(async ({ id, read }) => [id, await read] as const)));
  const [pixels, layerPixels, maskPixels, deepLayers] = await Promise.all([composite, settle(layers), settle(masks), deep]);
  // The async read answers null where the synchronous one throws: the graphics card would not draw the photo.
  if (!pixels) throw new PhotoNotTakenError('not-drawn');
  return { settled, composite: pixels, layers: layerPixels, masks: maskPixels, deepLayers };
}

/** What the store is given for a photo that was read. */
export function snapshotOf(
  { settled, composite, layers, deepLayers, masks }: PhotoPixels, fidelity: SnapshotFidelity, savedSelections: readonly SavedSelection[] | undefined,
): ProjectDocumentSnapshotInput {
  return {
    document: settled.document,
    ...(savedSelections ? { savedSelections } : {}),
    fidelity,
    composite,
    readLayerPixels: (layer) => layers.get(layer.id) ?? null,
    readLayerDeepPixels: (layer) => deepLayers.get(layer.id) ?? null,
    readMaskPixels: (layer) => masks.get(layer.id) ?? null,
  };
}

/** What a stored version lacks and holds, in the words of the capture that made it. */
export interface StoredVersion {
  /** It lacks a mask, whatever a later capture of the same document could read. */
  readonly leftMaskOut?: boolean;
  /** It holds the 16 bits of a 16-bit photo. */
  readonly storedDepth?: 16;
  /** The named selections it holds; absent when the capture did not say, and then nobody may rely on it for them. */
  readonly savedSelections?: readonly SavedSelection[];
}

export interface PhotoAtSavePorts {
  readonly compositor: Compositor;
  /** The photo's saved selections; undefined when they are not known, and then the version says nothing about them. */
  readonly savedSelections: readonly SavedSelection[] | undefined;
  readonly tabId: string;
  /** The photo still holds `document` in an open tab, with no edit under way on its pixels. */
  readonly holdsUnchanged: (document: Document) => boolean;
  readonly noteStoredVersion: (document: Document, version: StoredVersion) => void;
  readonly showToast: ShowNotification;
}

/**
 * The photo as it stands now. Its pixels are on their way to memory when this returns, so painting on, another tab, the
 * Projects screens or closing the tab cannot change what is saved.
 */
export function capturePhotoAtSave(
  document: Document, { compositor, savedSelections, tabId, holdsUnchanged, noteStoredVersion, showToast }: PhotoAtSavePorts,
): PhotoToSave {
  const isWhole = fullResolutionBlockReason(document.id) === null
    && !document.layers.some((layer) => layer.hasMask && compositor.maskIsGone(layer));
  // Large layered photos on >= 16 GB desktop hosts stream one layer at a time during `store` so all layers are never
  // held in memory at once; browsers and 8 GB machines keep the 640 MiB immediate ceiling and refuse without reading.
  const exceedsImmediate = isTooLargeToRead(document);
  const streamsOneByOne = exceedsImmediate && canStreamEditableCapture(document);
  const isTooLarge = exceedsImmediate && !streamsOneByOne;
  const readLater = async (): Promise<{ thumbnail: PixelBuffer | null; pixels: PhotoPixels }> => {
    // Never store a progressive open's 2048 px preview as the full-size layer. The pixels are not here to take yet, so
    // this one kind of save needs the photo left alone until they are.
    if (fullResolutionBlockReason(document.id) !== null) {
      try { await awaitPendingFullResolutionUpgrade(document.id); }
      catch { throw new PhotoNotTakenError('not-loaded'); }
    }
    const settled = await settleMissingMasks({ document, tabId, masks: compositor, isCurrent: () => holdsUnchanged(document) });
    if (!holdsUnchanged(document)) throw new PhotoNotTakenError('changed');
    return { thumbnail: readThumbnail(compositor, settled.document), pixels: await readPhoto(compositor, settled, 'editable') };
  };
  const readNow = async () => {
    const thumbnail = readThumbnail(compositor, document);
    return { thumbnail, pixels: await readPhoto(compositor, { document, lost: [], unreadable: [], older: [] }, 'editable') };
  };
  const read = exceedsImmediate ? null : isWhole ? readNow() : readLater();
  read?.catch(() => undefined);
  // Take the small picture synchronously when deferring or refusing so `store` can proceed (or report too-large instead
  // of blaming the graphics card for a missing thumbnail).
  const immediatePicture = exceedsImmediate && isWhole ? readThumbnail(compositor, document) : null;
  void warmPhotoReads(compositor).catch(() => undefined);

  return {
    document,
    thumbnail: async () => {
      const pixels = read
        ? (await read).thumbnail
        : immediatePicture ?? (streamsOneByOne ? readThumbnail(compositor, document) : null);
      return pixels ? encodeStoredPicture(prepareBoundedPngSource(pixels)) : null;
    },
    store: async () => {
      const library = await loadProjectDocuments();
      await assertSnapshotFits(library, document, 'editable');
      if (isTooLarge) throw new library.ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.offerFlattened, { cause: new PhotoLeftAloneError(TOO_LARGE_MESSAGE) });
      if (streamsOneByOne) {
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
        const saved = await library.saveStreamingProjectDocumentSnapshotAtIdV1({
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
      if (!read) throw new library.ProjectSnapshotCapacityError(SNAPSHOT_CAPACITY_COPY.offerFlattened, { cause: new PhotoLeftAloneError(TOO_LARGE_MESSAGE) });
      const { pixels } = await read;
      const saved = await library.saveProjectDocumentSnapshotAtIdV1(snapshotOf(pixels, 'editable', savedSelections), createId('library-doc'));
      noteStoredVersion(document, { leftMaskOut: pixels.settled.unreadable.length > 0, storedDepth: saved.storedDepth, savedSelections });
      reportLostMasks(pixels.settled, 'saved', showToast);
      return saved;
    },
  };
}

/** The same for a photo on a canvas nobody sees, with the saved selections its version holds. One that is too large is left alone. */
export function captureOffscreenPhoto(document: Document, compositor: Compositor, savedSelections: PhotoAtSavePorts['savedSelections']): PhotoToSave {
  if (isTooLargeToRead(document)) throw new PhotoLeftAloneError(TOO_LARGE_MESSAGE);
  return capturePhotoAtSave(document, {
    compositor, savedSelections, tabId: '', holdsUnchanged: () => true, noteStoredVersion: () => undefined, showToast: () => undefined,
  });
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
