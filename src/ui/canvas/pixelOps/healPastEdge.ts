import type { ReadbackPixels } from '@/engine/Compositor';
import type { PixelRegionRect } from './regionTileHistory';

/**
 * Healing with the brush hanging over the edge of the photo. The dab keeps its whole square, and what lies past the
 * edge is see-through in it: healing takes no tone from see-through pixels, so the repair runs up to the edge.
 */

interface ImageSize { readonly width: number; readonly height: number }

/** The part of `rect` that lies on the image, or null when none of it does. */
export function rectOnImage(rect: PixelRegionRect, { width, height }: ImageSize): PixelRegionRect | null {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const w = Math.min(width, rect.x + rect.w) - x;
  const h = Math.min(height, rect.y + rect.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** Whether `part` of `rect`, moved along with it to `moved`, still lies on the image. */
export function partFitsWhenMoved(part: PixelRegionRect, rect: PixelRegionRect, moved: PixelRegionRect, { width, height }: ImageSize): boolean {
  const x = part.x + moved.x - rect.x;
  const y = part.y + moved.y - rect.y;
  return x >= 0 && y >= 0 && x + part.w <= width && y + part.h <= height;
}

/** The pixels of `rect`, see-through past the edge of the image. */
export function readPastEdge(
  rect: PixelRegionRect,
  image: ImageSize,
  read: (rect: PixelRegionRect) => ReadbackPixels | null,
): ReadbackPixels | null {
  const part = rectOnImage(rect, image);
  if (!part || (part.w === rect.w && part.h === rect.h)) return read(rect);
  const pixels = read(part);
  if (!pixels) return null;
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let y = 0; y < part.h; y += 1) {
    data.set(pixels.data.subarray(y * part.w * 4, (y + 1) * part.w * 4), ((part.y - rect.y + y) * rect.w + part.x - rect.x) * 4);
  }
  return { width: rect.w, height: rect.h, data };
}

/** Whether every pixel of `rect` that belongs to `part` is solid. */
export function isSolidWithin(pixels: ReadbackPixels, rect: PixelRegionRect, part: PixelRegionRect): boolean {
  for (let y = part.y - rect.y; y < part.y - rect.y + part.h; y += 1) {
    for (let x = part.x - rect.x; x < part.x - rect.x + part.w; x += 1) if (pixels.data[(y * rect.w + x) * 4 + 3] !== 255) return false;
  }
  return true;
}

/** `pixels` of `rect`, see-through outside `part`. */
export function clearOutside(pixels: ReadbackPixels, rect: PixelRegionRect, part: PixelRegionRect): ReadbackPixels {
  const data = new Uint8Array(pixels.data);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (!isWithin(x + rect.x, y + rect.y, part)) data[(y * rect.w + x) * 4 + 3] = 0;
  }
  return { width: rect.w, height: rect.h, data };
}

export function isWithin(x: number, y: number, part: PixelRegionRect): boolean {
  return x >= part.x && y >= part.y && x < part.x + part.w && y < part.y + part.h;
}
