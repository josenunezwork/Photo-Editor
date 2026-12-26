/** What a small model is shown of a photo with a hole in it, so that it can say what may have stood there. */
import { FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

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
export function pictureOf({ width, data }: TextureFillImage, roles: Uint8Array, view: HoleView): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(VIEW_SIZE * VIEW_SIZE * 4);
  /** The first of the photo's pixels that each of the view's covers along one side, and the one after the last. */
  const covered = (from: number, length: number): (readonly [number, number])[] => Array.from({ length: VIEW_SIZE }, (_, n) => {
    const at = from + (n * length) / VIEW_SIZE;
    return [Math.floor(at), Math.ceil(at + length / VIEW_SIZE)] as const;
  });
  const across = covered(view.x, view.w);
  let k = 0;
  for (const [top, bottom] of covered(view.y, view.h)) for (const [left, right] of across) {
    let r = 0, g = 0, b = 0, n = 0;
    out[k + 3] = 255;
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
      const p = y * width + x;
      if (roles[p] !== FILL_KNOWN) out[k + 3] = 0;
      if (roles[p] === FILL_IGNORED) continue;
      r += data[p * 4]!; g += data[p * 4 + 1]!; b += data[p * 4 + 2]!;
      n += 1;
    }
    if (n > 0) { out[k] = r / n; out[k + 1] = g / n; out[k + 2] = b / n; }
    k += 4;
  }
  return out;
}
