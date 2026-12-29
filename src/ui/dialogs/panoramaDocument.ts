/** Reads the chosen photos for Join into a Panorama, and opens the finished picture as a document of one layer. */

import { documentByteAdmissionCeilingBytes } from '@/lib/document/documentByteAdmission';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { PanoramaLimits, PanoramaPhotoInput, PanoramaView } from '@/lib/panorama/panoramaProtocol';
import type { PanoramaProgress, PanoramaWorkerClient } from '@/lib/panorama/panoramaWorkerClient';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { encodePixelsToPngFile, openTransactionalNewDocument, preparePhotoFile, shortName, type ChosenPhoto } from './multiPhotoDocument';
import { PANORAMA_COPY as COPY } from './panoramaCopy';
import { createPanoramaBorderCollector } from './panoramaEdgeFill';

export interface PanoramaPhoto extends ChosenPhoto {
  /** A photo that was chosen in a project. */
  readonly projectRef?: LibraryDocumentRef;
}

async function readProjectPhoto(ref: LibraryDocumentRef, signal: AbortSignal): Promise<File | null> {
  const { source, title } = ref;
  if (source.kind === 'handle' || source.kind === 'folder') {
    const read = await readLinkedFile(source, { mustBe: ref, prompt: true, stillWanted: () => !signal.aborted });
    return read.ok ? read.file : null;
  }
  if (source.kind !== 'snapshot') return null;
  const composite = await loadProjectDocumentComposite(source.tileDocumentId);
  return composite && encodePixelsToPngFile(composite, `${shortName(title)}.png`, signal);
}

/** The photo as a file the worker can open, or null when it is not there or cannot be read. */
export async function readPanoramaPhoto(photo: PanoramaPhoto, actions: CanvasActions, signal: AbortSignal): Promise<PanoramaPhotoInput | null> {
  try {
    const file = photo.file
      ?? (photo.projectRef && await readProjectPhoto(photo.projectRef, signal))
      ?? (photo.tabId && (await actions.photoLayouts?.readPhotos([photo.tabId]))?.files[0]);
    if (file) {
      const prepared = await preparePhotoFile(file, signal, { captureExifHeader: true });
      const dims = await probeImageDimensionsFast(prepared.file);
      return {
        name: photo.name,
        ...prepared,
        ...(dims ? { fullWidth: dims.width, fullHeight: dims.height } : {}),
      };
    }
  } catch { /* The window names it, as it names one that is gone. */ }
  signal.throwIfAborted();
  return null;
}

/** The largest picture this computer can open as one layer: 16 bytes a pixel, in a little less than half of what is allowed. */
export async function readPanoramaLimits(actions: CanvasActions): Promise<PanoramaLimits> {
  await actions.ensureRendererReady?.();
  const maxTextureSize = useEditorStore.getState().resourceBridge?.maxTextureSize;
  if (!maxTextureSize) throw new Error(COPY.rendererUnavailable);
  return {
    maxTextureSize: Math.min(16_384, maxTextureSize),
    maxOutputPixels: Math.max(4_000_000, Math.min(64_000_000, Math.floor(documentByteAdmissionCeilingBytes() * 0.45 / 16))),
  };
}

const TILE_FRAME_BUDGET_MS = 6;
const PROGRESS_INTERVAL_MS = 60;

/** Yields one macrotask to the browser so paint, timers, and Cancel stay responsive during large tiled uploads. */
function yieldToFrame(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timerId); reject(new DOMException('Cancelled', 'AbortError')); };
    const timerId = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, 0);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Builds the picture straight onto the new layer, tile by tile. False when no tab could be opened; a cancel or an error leaves nothing behind. */
export async function createPanoramaDocument({ actions, client, fillBorder = false, name, onProgress, signal, view }: {
  readonly actions: CanvasActions;
  readonly client: PanoramaWorkerClient;
  readonly fillBorder?: boolean;
  readonly name: string;
  readonly onProgress: (progress: PanoramaProgress) => void;
  readonly signal: AbortSignal;
  readonly view: PanoramaView;
}): Promise<boolean> {
  const { sizeInfo: { finalHeight: height, finalWidth: width } } = await client.preview(view, false, signal);
  const layer = createRasterLayer({ name: 'Panorama', width, height });
  const title = COPY.documentTitle(name);
  const collector = fillBorder && !view.cropToRectangle ? createPanoramaBorderCollector(width, height) : null;
  return openTransactionalNewDocument({
    actions,
    signal,
    title,
    nextDocument: createDocument({ name: title, width, height, layers: [layer], activeLayerId: layer.id }),
    messages: { ...COPY, openingStep: COPY.creating },
    closeHubOnSuccess: true,
    install: async (bridge, registerLayer) => {
      await yieldToFrame(signal);
      bridge.createLayer(layer, [0, 0, 0, 0]);
      registerLayer(layer.id);
      await yieldToFrame(signal);
      let frameStart = performance.now();
      let lastProgressAt = 0;
      const tileScale = collector ? 0.78 : 1;
      await client.build(view, ({ h, tileCount, tileIndex, w, x, y }, rgba) => {
        const deferred = collector?.recordTile({ x, y, w, h }, rgba) ?? false;
        if (!deferred) {
          const drawn = bridge.applyImageRegion?.(layer.id, 'layer', layer.id, width, height, { x, y, w, h }, rgba, 1, true);
          if (!drawn) throw new Error(COPY.installFailed);
        }
        const now = performance.now();
        if (tileIndex === 0 || tileIndex + 1 === tileCount || now - lastProgressAt >= PROGRESS_INTERVAL_MS) {
          lastProgressAt = now;
          onProgress({ fraction: ((tileIndex + 1) / tileCount) * tileScale, step: COPY.creating });
        }
        if (tileIndex + 1 < tileCount && now - frameStart >= TILE_FRAME_BUDGET_MS) {
          return yieldToFrame(signal).then(() => { frameStart = performance.now(); });
        }
        return undefined;
      }, signal);
      if (collector?.hasEmptyBorder()) {
        onProgress({ fraction: tileScale, step: COPY.fillingBorder });
        await collector.fillIntoLayer(bridge, layer.id, signal, (f) => {
          onProgress({ fraction: tileScale + f * (1 - tileScale), step: COPY.fillingBorder });
        });
      }
    },
  });
}
