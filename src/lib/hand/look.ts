import type { HandRect } from './shape';
import type { HandPhoto } from './snapPath';

/**
 * A close-up for a program that is about to place points, or wants to see what its strokes did. `seen` goes back with
 * the strokes unchanged: the app then knows where each point lies in the photo.
 */
export interface HandLook {
  readonly seen: { readonly box: readonly [number, number, number, number]; readonly size: readonly [number, number] };
  readonly pixels: Uint8ClampedArray;
}

/** Long side of a close-up. Larger pictures cost the program more and are shrunk again by most of them. */
export const LOOK_EDGE = 1024;
/** A small place is enlarged, but no more than this: beyond it there is nothing more to see. */
const MOST_ENLARGED = 4;

/** The part of the photo in `box`, at most 1024 pixels long; the whole photo without a box. */
export function lookAt(photo: HandPhoto, box?: HandRect): HandLook {
  const x = Math.min(photo.width - 1, Math.max(0, Math.round(box?.x ?? 0))), y = Math.min(photo.height - 1, Math.max(0, Math.round(box?.y ?? 0)));
  const w = Math.max(1, Math.min(photo.width - x, Math.round(box?.w ?? photo.width))), h = Math.max(1, Math.min(photo.height - y, Math.round(box?.h ?? photo.height)));
  const k = Math.min(MOST_ENLARGED, LOOK_EDGE / Math.max(w, h)), width = Math.max(1, Math.round(w * k)), height = Math.max(1, Math.round(h * k)), pixels = new Uint8ClampedArray(width * height * 4);
  const kx = w / width, ky = h / height;
  for (let v = 0; v < height; v += 1) for (let u = 0; u < width; u += 1) {
    const to = (v * width + u) * 4;
    if (k >= 1) {
      const px = Math.min(w - 1, Math.max(0, (u + 0.5) * kx - 0.5)), py = Math.min(h - 1, Math.max(0, (v + 0.5) * ky - 0.5)), x0 = px | 0, y0 = py | 0, tx = px - x0, ty = py - y0;
      const a = ((y + y0) * photo.width + x + x0) * 4, right = x0 < w - 1 ? 4 : 0, down = y0 < h - 1 ? photo.width * 4 : 0;
      for (let c = 0; c < 3; c += 1) pixels[to + c] = (photo.data[a + c]! * (1 - tx) + photo.data[a + right + c]! * tx) * (1 - ty) + (photo.data[a + down + c]! * (1 - tx) + photo.data[a + down + right + c]! * tx) * ty;
    } else {
      const x0 = Math.floor(u * kx), x1 = Math.max(x0 + 1, Math.floor((u + 1) * kx)), y0 = Math.floor(v * ky), y1 = Math.max(y0 + 1, Math.floor((v + 1) * ky)), n = (x1 - x0) * (y1 - y0);
      let r = 0, g = 0, b = 0;
      for (let py = y0; py < y1; py += 1) for (let px = x0; px < x1; px += 1) { const p = ((y + py) * photo.width + x + px) * 4; r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!; }
      pixels[to] = r / n; pixels[to + 1] = g / n; pixels[to + 2] = b / n;
    }
    pixels[to + 3] = 255;
  }
  return { seen: { box: [x, y, w, h], size: [width, height] }, pixels };
}
