/**
 * Snapshot/PNG encode and resource-checkpoint helpers lifted out of CanvasView.
 *
 * Every function here is pure module scope: no hooks, no component closure, no
 * store subscription. They take their inputs as arguments (readback pixels, tab
 * sessions, blobs) and return values, so living outside the component cannot
 * change what CanvasView renders or when it renders it.
 *
 * The checkpoint identity map is deliberately module-level and process-wide:
 * `checkpointObjectId` hands out a stable id per object for the lifetime of the
 * tab, and moving it into a component would reset those ids on remount.
 */

import type { ReadbackPixels } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { encodeBoundedCompositeSnapshot } from './boundedCompositeSnapshot';

export const CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES = 384 * 1024 * 1024;
const checkpointObjectIds = new WeakMap<object, number>();
let nextCheckpointObjectId = 1;

function checkpointObjectId(value: object | null): number {
  if (!value) {
    return 0;
  }

  const existing = checkpointObjectIds.get(value);

  if (existing) {
    return existing;
  }

  const id = nextCheckpointObjectId;
  nextCheckpointObjectId += 1;
  checkpointObjectIds.set(value, id);
  return id;
}

export function resourceCheckpointSignature(tabs: readonly DocumentTabSession[]): string {
  return tabs.map((tab) => {
    const session = tab.session;

    if (!session?.document) {
      return `${tab.id}:empty`;
    }

    return [
      tab.id,
      checkpointObjectId(session.document),
      session.document.revision,
      checkpointObjectId(session.history),
      session.history.undoStack.length,
      session.history.redoStack.length,
      session.history.estimatedMemoryBytes,
    ].join(':');
  }).join('|');
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.addEventListener('error', () => reject(new Error('The browser could not read the snapshot image.')));
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
        return;
      }

      reject(new Error('The browser returned an invalid snapshot image.'));
    });
    reader.readAsDataURL(blob);
  });
}

type SnapshotEncodeCanvas = HTMLCanvasElement | OffscreenCanvas;

export interface PreparedBoundedPngSource {
  canvas: SnapshotEncodeCanvas;
  height: number;
  width: number;
}

function createSnapshotEncodeCanvas(width: number, height: number): SnapshotEncodeCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function snapshotCanvas2dContext(
  canvas: SnapshotEncodeCanvas,
  options: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.getContext('2d', options);
  }
  return (canvas as HTMLCanvasElement).getContext('2d', options);
}

function snapshotCanvasToPngBlob(canvas: SnapshotEncodeCanvas): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: 'image/png' });
  }

  return new Promise((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error('The browser could not encode the snapshot image.'));
    }, 'image/png');
  });
}

/** Prepares the full-resolution ImageData and source canvas once for bounded preview retries. */
export function prepareBoundedPngSource(pixels: ReadbackPixels): PreparedBoundedPngSource {
  const canvas = createSnapshotEncodeCanvas(pixels.width, pixels.height);
  const context = snapshotCanvas2dContext(canvas, { alpha: true });

  if (!context) {
    throw new Error('Unable to encode snapshot: 2D canvas context is unavailable.');
  }

  // Keep the compositor readback buffer as the ImageData backing store. Unlike
  // encodePixelsToBlob, bounded retries never recreate a full-size ImageData.
  const data = new Uint8ClampedArray(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength);
  context.putImageData(new ImageData(data, pixels.width, pixels.height), 0, 0);
  return { canvas, height: pixels.height, width: pixels.width };
}

export function encodePreparedBoundedPng(
  source: PreparedBoundedPngSource,
  scale: number,
  matte: readonly [number, number, number],
  flattenAlpha: boolean,
): Promise<Blob> {
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));

  if (!flattenAlpha && width === source.width && height === source.height) {
    return snapshotCanvasToPngBlob(source.canvas);
  }

  const canvas = createSnapshotEncodeCanvas(width, height);
  const context = snapshotCanvas2dContext(canvas, { alpha: !flattenAlpha });

  if (!context) {
    return Promise.reject(new Error('Unable to encode snapshot: 2D canvas context is unavailable.'));
  }

  if (flattenAlpha) {
    context.fillStyle = `rgb(${matte[0].toString()} ${matte[1].toString()} ${matte[2].toString()})`;
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source.canvas, 0, 0, width, height);
  return snapshotCanvasToPngBlob(canvas);
}

/**
 * Encodes one already-computed checkpoint-diff raster (mask or heatmap) into a
 * bounded PNG data URL. This produces a standalone diagnostic image from CPU
 * bytes — it is not document compositing — and reuses the bounded snapshot
 * encoder so the output honors the same byte budget as preview captures.
 */
export async function encodeAgentCheckpointDiffRaster(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  isCurrent: () => boolean,
  maxBytes: number,
): Promise<{ dataUrl: string; byteLength: number } | null> {
  const pixels: ReadbackPixels = {
    width,
    height,
    data: new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength),
  };
  const snapshot = await encodeBoundedCompositeSnapshot({
    includeDataUrl: true,
    isCurrent,
    maxBytes,
    maxEdge: Math.max(width, height),
    minEdge: Math.min(64, Math.max(width, height)),
    readPixels: () => pixels,
    prepareSource: prepareBoundedPngSource,
    // Never flatten: transparency is the "unchanged" signal in both rasters.
    encode: (source, candidateScale) => encodePreparedBoundedPng(source, candidateScale, [255, 255, 255], false),
    toDataUrl: blobToDataUrl,
  });
  return snapshot ? { dataUrl: snapshot.dataUrl, byteLength: snapshot.blob.size } : null;
}

export function recoveryRgbaToMask(pixels: Uint8Array, width: number, height: number): Float32Array {
  if (pixels.byteLength !== width * height * 4) {
    throw new Error('A recovery mask tile set has an invalid byte length.');
  }

  const mask = new Float32Array(width * height);

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = (pixels[index * 4] ?? 0) / 255;
  }

  return mask;
}

/** Snapshot mask resources are RGBA8 for tile-store uniformity; only red is coverage. */
export function snapshotRgbaToMask(pixels: Uint8Array, width: number, height: number): Float32Array {
  return recoveryRgbaToMask(pixels, width, height);
}

export function assertSnapshotResourcePixels(
  pixels: ReadbackPixels,
  width: number,
  height: number,
  label: string,
): void {
  if (pixels.width !== width || pixels.height !== height || pixels.data.byteLength !== width * height * 4) {
    throw new Error(`Library snapshot ${label} dimensions do not match its document metadata.`);
  }
}
