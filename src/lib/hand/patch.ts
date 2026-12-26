import type { HandRect } from './shape';
import type { HandPhoto } from './snapPath';

/** Pixels to lay over the photo: straight-alpha sRGB bytes, see-through where a stroke changed nothing. */
export interface HandPatch { readonly rect: HandRect; readonly data: Uint8ClampedArray }

export const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
export const toByte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255));

/** Lays a patch over the photo, in place. */
export function layPatch(photo: HandPhoto, { rect, data }: HandPatch, amount = 1): void {
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const from = (y * rect.w + x) * 4, a = data[from + 3]! / 255 * amount;
    if (!(a > 0)) continue;
    const to = ((y + rect.y) * photo.width + x + rect.x) * 4, da = photo.data[to + 3]! / 255, outA = a + da * (1 - a);
    if (!(outA > 0)) continue;
    for (let c = 0; c < 3; c += 1) photo.data[to + c] = Math.round((data[from + c]! * a + photo.data[to + c]! * da * (1 - a)) / outA);
    photo.data[to + 3] = Math.round(outA * 255);
  }
}

/** The part of the photo in `rect`, packed. */
export function cutOut(photo: HandPhoto, rect: HandRect): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) { const at = ((y + rect.y) * photo.width + rect.x) * 4; out.set(photo.data.subarray(at, at + rect.w * 4), y * rect.w * 4); }
  return out;
}

/** `pixels` of `rect` with only those that differ from the photo, or null when none does. */
export function changedPatch(photo: HandPhoto, rect: HandRect, pixels: ArrayLike<number>, inPlace = false): HandPatch | null {
  const bytes = rect.w * rect.h * 4;
  const reuse = inPlace && (pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray) && pixels.byteOffset === 0 && pixels.byteLength === bytes && pixels.buffer.byteLength === bytes;
  const data = reuse ? new Uint8ClampedArray(pixels.buffer) : new Uint8ClampedArray(bytes);
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, p = ((y + rect.y) * photo.width + x + rect.x) * 4, srcA = photo.data[p + 3]!;
    if (srcA === 0 || (pixels[i] === photo.data[p] && pixels[i + 1] === photo.data[p + 1] && pixels[i + 2] === photo.data[p + 2])) {
      if (reuse) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 0; }
      continue;
    }
    if (!reuse) for (let c = 0; c < 3; c += 1) data[i + c] = pixels[i + c]!;
    data[i + 3] = srcA; any = true;
  }
  return any ? { rect, data } : null;
}
