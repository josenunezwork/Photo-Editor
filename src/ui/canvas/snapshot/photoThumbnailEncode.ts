import { drawPreparedBoundedCanvas, snapshotCanvas2dContext, snapshotCanvasToBlob, type PreparedBoundedPngSource, type SnapshotEncodeCanvas } from './snapshotEncode';

/** Tried in order at one size, so a detailed photo gives up a little quality before it gives up any size. */
const QUALITIES = [0.82, 0.7, 0.6, 0.5] as const;

/** The most image bytes whose data URL still fits a thumbnail cap counted in text: four letters carry three bytes. */
export function thumbnailImageBytes(maxTextBytes: number): number {
  return Math.floor((maxTextBytes - 'data:image/webp;base64,'.length) / 4) * 3;
}

function isOpaque(canvas: SnapshotEncodeCanvas): boolean {
  const pixels = snapshotCanvas2dContext(canvas, { alpha: true })?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!pixels) return false;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index] !== 255) return false;
  return true;
}

/**
 * A stored photo thumbnail: WebP, or where the browser cannot write it JPEG for an opaque picture and PNG for one
 * with transparency. The answer may still be over `maxBytes`; the caller then tries a smaller size.
 */
export async function encodePhotoThumbnail(source: PreparedBoundedPngSource, scale: number, maxBytes: number): Promise<Blob> {
  const canvas = drawPreparedBoundedCanvas(source, scale);
  let blob = await snapshotCanvasToBlob(canvas, 'image/webp', QUALITIES[0]);
  let type = 'image/webp';
  if (blob.type !== type) {
    if (!isOpaque(canvas)) return snapshotCanvasToBlob(canvas, 'image/png');
    type = 'image/jpeg';
    blob = await snapshotCanvasToBlob(canvas, type, QUALITIES[0]);
  }
  for (const quality of QUALITIES.slice(1)) {
    if (blob.size <= maxBytes) break;
    blob = await snapshotCanvasToBlob(canvas, type, quality);
  }
  return blob;
}
