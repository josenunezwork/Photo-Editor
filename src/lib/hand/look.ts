import { shrunk } from './patch';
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
  const k = Math.min(MOST_ENLARGED, LOOK_EDGE / Math.max(w, h));
  if (k < 1) {
    const small = shrunk(photo, { x, y, w, h }, 1 / k);
    return { seen: { box: [x, y, w, h], size: [small.width, small.height] }, pixels: small.data as Uint8ClampedArray };
  }
  const width = Math.max(1, Math.round(w * k)), height = Math.max(1, Math.round(h * k)), pixels = new Uint8ClampedArray(width * height * 4);
  const kx = w / width, ky = h / height, src = photo.data, pw = photo.width;
  for (let v = 0; v < height; v += 1) {
    const py = Math.min(h - 1, Math.max(0, (v + 0.5) * ky - 0.5)), y0 = py | 0, ty = py - y0, down = y0 < h - 1 ? pw * 4 : 0;
    for (let u = 0; u < width; u += 1) {
      const to = (v * width + u) * 4, px = Math.min(w - 1, Math.max(0, (u + 0.5) * kx - 0.5)), x0 = px | 0, tx = px - x0;
      const a = ((y + y0) * pw + x + x0) * 4, right = x0 < w - 1 ? 4 : 0, w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      pixels[to] = src[a]! * w00 + src[a + right]! * w10 + src[a + down]! * w01 + src[a + down + right]! * w11;
      pixels[to + 1] = src[a + 1]! * w00 + src[a + right + 1]! * w10 + src[a + down + 1]! * w01 + src[a + down + right + 1]! * w11;
      pixels[to + 2] = src[a + 2]! * w00 + src[a + right + 2]! * w10 + src[a + down + 2]! * w01 + src[a + down + right + 2]! * w11;
      pixels[to + 3] = 255;
    }
  }
  return { seen: { box: [x, y, w, h], size: [width, height] }, pixels };
}
