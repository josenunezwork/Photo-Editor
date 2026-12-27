/** Compares an opened OpenRaster document against its stored `mergedimage.png` preview. */
import type { Compositor } from '@/engine/Compositor';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { operationNotificationPolicy, type NotificationAction, type ShowNotification } from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';

import { contextReopenSourceFor } from './contextReopenSources';
import {
  OPEN_RASTER_OPEN_FINISHED_PICTURE_LABEL,
  OPEN_RASTER_OPEN_REPLACE_KEY,
  openRasterFinishedPictureFileName,
  openRasterLooksDifferentMessage,
} from './openImportCopy';
import type { OpenRasterCompareWorkerReply, OpenRasterCompareWorkerRequest } from './openRasterLooksDifferent.worker';
import {
  LinearDownsampleAccumulator,
  measureOpenRasterPixelDifference,
  openRasterBandRows,
  type OpenRasterDifferenceMetrics,
} from './openRasterPixelDiff';
import { savedRevertFileFor } from './savedRevertSource';

export { LinearDownsampleAccumulator, downsampleRgbaLinear, measureOpenRasterPixelDifference, openRasterBandRows } from './openRasterPixelDiff';
export type { OpenRasterDifferenceMetrics };

const COMPARE_MAX_EDGE = 256;
const BROWSER_DECODE = {
  colorSpaceConversion: 'default',
  imageOrientation: 'from-image',
  premultiplyAlpha: 'none',
} as const;

function blobPartFromBytes(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return uint8ArrayToArrayBuffer(bytes);
}

function createSurface(width: number, height: number): OffscreenCanvas | HTMLCanvasElement | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width, height });
  return null;
}

function yieldTurn(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/**
 * Fallback linear-light downsampler for environments without Web Workers (such as jsdom unit tests).
 * Uses the exact same fractional area weights as the worker and `DraftDownsampler`.
 */
export async function downsampleBitmapLinear(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<Uint8ClampedArray | null> {
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  if (srcW <= 0 || srcH <= 0) return null;

  if (srcW <= width && srcH <= height) {
    const surface = createSurface(width, height);
    if (!surface) return null;
    try {
      const ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    } finally {
      surface.width = 0;
      surface.height = 0;
    }
  }

  const bandRows = openRasterBandRows(srcW, srcH);
  const surface = createSurface(srcW, bandRows);
  if (!surface) return null;
  const ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) {
    surface.width = 0;
    surface.height = 0;
    return null;
  }

  const accumulator = new LinearDownsampleAccumulator(srcW, srcH, width, height);
  try {
    for (let srcY0 = 0; srcY0 < srcH; srcY0 += bandRows) {
      if (signal?.aborted) return null;
      const rows = Math.min(bandRows, srcH - srcY0);
      ctx.clearRect(0, 0, srcW, rows);
      ctx.drawImage(bitmap, 0, srcY0, srcW, rows, 0, 0, srcW, rows);
      const pixels = ctx.getImageData(0, 0, srcW, rows).data;
      accumulator.addBand(pixels, srcY0, rows);
      if (srcY0 + rows < srcH) await yieldTurn();
    }
    return signal?.aborted ? null : accumulator.finish();
  } finally {
    surface.width = 0;
    surface.height = 0;
  }
}

async function compareInFallback(
  mergedBytes: Uint8Array,
  rendered: ScopeSourceData,
  signal?: AbortSignal,
): Promise<boolean> {
  const blob = new Blob([blobPartFromBytes(mergedBytes)], { type: 'image/png' });
  let bitmap: ImageBitmap | null = null;
  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob, BROWSER_DECODE).catch(() => null);
    }
    if (!bitmap) {
      const { decodeBlobToSrgbBitmap } = await import('@/lib/image/open');
      bitmap = await decodeBlobToSrgbBitmap(blob, mergedBytes);
    }
    if (signal?.aborted) return false;
    const mergedRgba = await downsampleBitmapLinear(bitmap, rendered.width, rendered.height, signal);
    if (!mergedRgba || signal?.aborted) return false;
    return measureOpenRasterPixelDifference(mergedRgba, rendered.data, rendered.width, rendered.height).different;
  } finally {
    bitmap?.close();
  }
}

function compareInWorker(
  mergedBytes: Uint8Array,
  rendered: ScopeSourceData,
  signal?: AbortSignal,
  transferMergedBytes = false,
): Promise<boolean | null> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') {
    return Promise.resolve(null);
  }
  if (signal?.aborted) return Promise.resolve(false);

  return new Promise<boolean | null>((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./openRasterLooksDifferent.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }

    let settled = false;
    const finish = (value: boolean | null): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      resolve(value);
    };
    const onAbort = (): void => { finish(false); };
    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<OpenRasterCompareWorkerReply>) => {
      const reply = event.data;
      if ('error' in reply) finish(null);
      else finish(reply.different);
    };
    worker.onerror = () => { finish(null); };
    worker.onmessageerror = () => { finish(null); };

    const request: OpenRasterCompareWorkerRequest = {
      mergedBytes,
      renderedRgba: rendered.data,
      width: rendered.width,
      height: rendered.height,
    };
    const canTransfer = transferMergedBytes
      && mergedBytes.buffer instanceof ArrayBuffer
      && mergedBytes.byteOffset === 0
      && mergedBytes.byteLength === mergedBytes.buffer.byteLength;
    try {
      if (canTransfer) worker.postMessage(request, [mergedBytes.buffer]);
      else worker.postMessage(request);
    } catch {
      finish(null);
    }
  });
}

/** Answers whether `mergedimage.png` looks noticeably different from a small sample of the opened document. */
export async function openRasterLooksDifferent(
  mergedBytes: Uint8Array,
  rendered: ScopeSourceData,
  signal?: AbortSignal,
  options?: { readonly transferMergedBytes?: boolean },
): Promise<boolean> {
  if (rendered.width <= 0 || rendered.height <= 0 || signal?.aborted) return false;
  const workerResult = await compareInWorker(mergedBytes, rendered, signal, options?.transferMergedBytes === true);
  if (workerResult !== null) return workerResult;
  if (signal?.aborted || mergedBytes.byteLength === 0) return false;
  return compareInFallback(mergedBytes, rendered, signal);
}

/**
 * Extracts only `mergedimage.png` from the document's recorded `.ora` `File` on demand so
 * notification history never retains multi-megabyte preview buffers across a session.
 */
async function readFinishedPictureFromOpenRasterSource(documentId: string, fileName: string): Promise<File | null> {
  const source = savedRevertFileFor(documentId) ?? contextReopenSourceFor(documentId)?.source ?? null;
  if (!source || source.kind !== 'openraster') return null;
  const { limitedUnzipSync } = await import('@/lib/platform/archiveLimits');
  const archiveBytes = new Uint8Array(await source.file.arrayBuffer());
  const entries = limitedUnzipSync(archiveBytes, 'OpenRaster file', {}, {
    include: (entryName) => entryName === 'mergedimage.png',
  });
  const merged = entries['mergedimage.png'];
  if (!merged) return null;
  return new File([blobPartFromBytes(merged)], openRasterFinishedPictureFileName(fileName), { type: 'image/png' });
}

export interface OpenRasterAppearanceCheckInput {
  readonly documentId: string;
  readonly revision: number;
  readonly fileName: string;
  readonly warningSummary: string | null;
  readonly mergedBytes: Uint8Array;
  readonly showToast: ShowNotification;
  readonly compositor?: Pick<Compositor, 'captureCompositeSampleAsync' | 'caps'> | null;
  readonly openFinishedPicture?: (pngFile: File) => void;
}

function waitForNextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => { setTimeout(resolve, 0); });
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Runs after an OpenRaster document is on screen without delaying open. Stops silently if
 * the document is edited, closed, switched away from, lacks linear GPU box-averaging, or fails.
 */
export function scheduleOpenRasterAppearanceCheck(input: OpenRasterAppearanceCheckInput): void {
  const { documentId, revision, fileName, warningSummary, mergedBytes, showToast, compositor, openFinishedPicture } = input;
  const controller = new AbortController();
  const stillSame = (): boolean => {
    if (controller.signal.aborted) return false;
    const { document: live, automationDocumentIsolationActive } = useEditorStore.getState();
    return !automationDocumentIsolationActive && live !== null && live.id === documentId && live.revision === revision;
  };
  const unsubscribe = useEditorStore.subscribe((state) => {
    if (state.automationDocumentIsolationActive || state.document?.id !== documentId || state.document.revision !== revision) {
      controller.abort();
      unsubscribe();
    }
  });

  const run = async (): Promise<void> => {
    try {
      await waitForNextFrame();
      if (!stillSame()) return;
      const live = useEditorStore.getState().document;
      if (!live || !compositor || typeof compositor.captureCompositeSampleAsync !== 'function') return;
      // When downscaling is needed, skip silently unless the GPU can box-average in linear light
      // (`DraftDownsampler` requires `colorBufferFloat`); unaveraged bilinear readbacks false-positive on real photos.
      const needsDownscale = live.width > COMPARE_MAX_EDGE || live.height > COMPARE_MAX_EDGE;
      if (needsDownscale && !compositor.caps?.colorBufferFloat) return;

      const rendered = await compositor.captureCompositeSampleAsync(live, COMPARE_MAX_EDGE, controller.signal, stillSame, true);
      if (!rendered || !stillSame()) return;
      const different = await openRasterLooksDifferent(mergedBytes, rendered, controller.signal, { transferMergedBytes: true });
      if (!different || !stillSame()) return;
      const action: NotificationAction | undefined = openFinishedPicture
        ? {
            label: OPEN_RASTER_OPEN_FINISHED_PICTURE_LABEL,
            run: () => {
              void readFinishedPictureFromOpenRasterSource(documentId, fileName)
                .then((pngFile) => { if (pngFile) openFinishedPicture(pngFile); })
                .catch(() => undefined);
            },
          }
        : undefined;
      showToast(
        openRasterLooksDifferentMessage(fileName, warningSummary),
        'info',
        action,
        undefined,
        { ...operationNotificationPolicy(documentId, 'info'), replaceKey: OPEN_RASTER_OPEN_REPLACE_KEY },
      );
    } catch {
      // Comparison is advisory; any decode or readback failure stays silent.
    } finally {
      unsubscribe();
    }
  };

  void run();
}
