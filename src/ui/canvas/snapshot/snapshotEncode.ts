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

/**
 * Stored bytes a context-loss checkpoint may hold. RGBA16F colour is stored as
 * native half bits (8 B/px), or as exact 8-bit codes (4 B/px) when every value
 * is one (a photo opened from an 8-bit file and not yet filtered). That covers
 * four 12 MP half-bit colour textures with ~18 MB to spare, or eight 8-bit ones.
 * Over the cap the checkpoint is refused whole and recovery reopens from sources.
 */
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

export type SnapshotEncodeCanvas = HTMLCanvasElement | OffscreenCanvas;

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

export function snapshotCanvas2dContext(
  canvas: SnapshotEncodeCanvas,
  options: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.getContext('2d', options);
  }
  return (canvas as HTMLCanvasElement).getContext('2d', options);
}

export function snapshotCanvasToBlob(canvas: SnapshotEncodeCanvas, type: string, quality?: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type, quality });
  }

  return new Promise((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error('The browser could not encode the snapshot image.'));
    }, type, quality);
  });
}

/** Prepares the full-resolution ImageData and source canvas once for bounded preview retries. */
export function prepareBoundedPngSource(pixels: ReadbackPixels): PreparedBoundedPngSource {
  const canvas = createSnapshotEncodeCanvas(pixels.width, pixels.height);
  // Kept in memory and not on the graphics card: drawn smaller from there, Chromium picks single pixels and cloth turns into speckle.
  const context = snapshotCanvas2dContext(canvas, { alpha: true, willReadFrequently: true });

  if (!context) {
    throw new Error('Unable to encode snapshot: 2D canvas context is unavailable.');
  }

  // Keep the compositor readback buffer as the ImageData backing store. Unlike
  // encodePixelsToBlob, bounded retries never recreate a full-size ImageData.
  const data = new Uint8ClampedArray(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength);
  context.putImageData(new ImageData(data, pixels.width, pixels.height), 0, 0);
  return { canvas, height: pixels.height, width: pixels.width };
}

/** The prepared picture at `scale`, over `matte` when one is given: the source canvas itself when nothing has to be drawn. */
export function drawPreparedBoundedCanvas(
  source: PreparedBoundedPngSource,
  scale: number,
  matte?: readonly [number, number, number],
): SnapshotEncodeCanvas {
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));

  if (!matte && width === source.width && height === source.height) return source.canvas;

  const canvas = createSnapshotEncodeCanvas(width, height);
  const context = snapshotCanvas2dContext(canvas, { alpha: !matte });

  if (!context) {
    throw new Error('Unable to encode snapshot: 2D canvas context is unavailable.');
  }

  if (matte) {
    context.fillStyle = `rgb(${matte[0].toString()} ${matte[1].toString()} ${matte[2].toString()})`;
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source.canvas, 0, 0, width, height);
  return canvas;
}

export async function encodePreparedBoundedPng(
  source: PreparedBoundedPngSource,
  scale: number,
  matte: readonly [number, number, number],
  flattenAlpha: boolean,
): Promise<Blob> {
  return snapshotCanvasToBlob(drawPreparedBoundedCanvas(source, scale, flattenAlpha ? matte : undefined), 'image/png');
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
