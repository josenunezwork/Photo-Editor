/** What a small model is shown of a photo with a hole in it, so that it can say what may have stood there. */
import { FILL_HOLE, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** The model looks at squares of so many pixels, whatever part of the photo they show. */
export const VIEW_SIZE = 512;

/** The part of the photo a view shows; the model sees it stretched to a square. */
export interface HoleView { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/**
 * The hole with half its length to every side: with more around it the model draws the edges that run in less clearly,
 * with less it cannot tell what they belong to. All there is where that is hardly more.
 */
export function viewOf(width: number, height: number, hole: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }): HoleView {
  const side = Math.max(VIEW_SIZE, 2 * Math.max(hole.x1 - hole.x0, hole.y1 - hole.y0));
  const w = Math.min(width, side), h = Math.min(height, side);
  if (w * h > 0.8 * width * height) return { x: 0, y: 0, w: width, h: height };
  const from = (start: number, end: number, length: number, all: number): number => Math.min(all - length, Math.max(0, Math.round((start + end - length) / 2)));
  return { x: from(hole.x0, hole.x1, w, width), y: from(hole.y0, hole.y1, h, height), w, h };
}

/** The view's pixels, each the mean of the photo's that it covers, with what stands in the hole now; clear where it covers any of the hole. */
export function pictureOf({ width, height, data }: TextureFillImage, roles: Uint8Array, view: HoleView): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(VIEW_SIZE * VIEW_SIZE * 4);
  const spans = (from: number, length: number, all: number): (readonly [number, number])[] => Array.from({ length: VIEW_SIZE }, (_, n) => {
    const start = Math.min(all - 1, Math.floor(from + (n * length) / VIEW_SIZE));
    return [start, Math.min(all, Math.max(start + 1, Math.ceil(from + ((n + 1) * length) / VIEW_SIZE)))] as const;
  });
  const across = spans(view.x, view.w, width), down = spans(view.y, view.h, height);
  for (let j = 0, k = 0; j < VIEW_SIZE; j += 1) for (let i = 0; i < VIEW_SIZE; i += 1, k += 4) {
    let r = 0, g = 0, b = 0, n = 0, whole = true;
    for (let y = down[j]![0]; y < down[j]![1]; y += 1) for (let x = across[i]![0]; x < across[i]![1]; x += 1) {
      const p = y * width + x, role = roles[p];
      if (role !== FILL_KNOWN) whole = false;
      if (role !== FILL_KNOWN && role !== FILL_HOLE) continue;
      r += data[p * 4]!; g += data[p * 4 + 1]!; b += data[p * 4 + 2]!;
      n += 1;
    }
    if (n > 0) { out[k] = r / n; out[k + 1] = g / n; out[k + 2] = b / n; }
    out[k + 3] = whole ? 255 : 0;
  }
  return out;
}
