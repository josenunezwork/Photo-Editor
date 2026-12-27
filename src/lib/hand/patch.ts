import type { HandRect } from './shape';
import type { HandPhoto } from './snapPath';

/** Pixels to lay over the photo: straight-alpha sRGB bytes, see-through where a stroke changed nothing. */
export interface HandPatch { readonly rect: HandRect; readonly data: Uint8ClampedArray }

export const OUTSIDE = 'The path lies outside the photo.';
export const rounded = (value: number, digits = 2): number => Number(value.toFixed(digits));

export const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
export const toByte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255));
/** Linear-light 0..1 to sRGB byte lookup table (8192 steps, <0.5 level max error). */
export const SRGB_BYTE = Uint8Array.from({ length: 8193 }, (_, i) => toByte(i / 8192));
export const toByteFast = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : SRGB_BYTE[(v * 8192 + 0.5) | 0]!);
/** Median of an array of numbers without mutating the caller's list when `inPlace` is false. */
export const middleOfList = (values: number[]): number => (values.length ? values.sort((a, b) => a - b)[values.length >> 1]! : 0);

/** Lays a patch over the photo, in place. */
export function layPatch(photo: HandPhoto, { rect, data }: HandPatch, amount = 1): void {
  const dst = photo.data, pw = photo.width, rw = rect.w, rh = rect.h, rx = rect.x, ry = rect.y, scale = amount / 255;
  for (let y = 0; y < rh; y += 1) {
    let from = y * rw * 4, to = ((y + ry) * pw + rx) * 4;
    for (let x = 0; x < rw; x += 1, from += 4, to += 4) {
      const alphaByte = data[from + 3]!;
      if (alphaByte === 0) continue;
      const a = alphaByte * scale;
      if (a >= 1) {
        dst[to] = data[from]!; dst[to + 1] = data[from + 1]!; dst[to + 2] = data[from + 2]!; dst[to + 3] = 255;
        continue;
      }
      const da = dst[to + 3]! / 255, inv = da * (1 - a), outA = a + inv;
      if (!(outA > 0)) continue;
      const invOut = 1 / outA;
      dst[to] = Math.round((data[from]! * a + dst[to]! * inv) * invOut);
      dst[to + 1] = Math.round((data[from + 1]! * a + dst[to + 1]! * inv) * invOut);
      dst[to + 2] = Math.round((data[from + 2]! * a + dst[to + 2]! * inv) * invOut);
      dst[to + 3] = Math.round(outA * 255);
    }
  }
}

/** The part of the photo in `rect`, packed. */
export function cutOut(photo: HandPhoto, rect: HandRect): Uint8ClampedArray {
  const { w, h, x, y: ry } = rect, rowBytes = w * 4, out = new Uint8ClampedArray(rowBytes * h);
  if (x === 0 && w === photo.width) {
    out.set(photo.data.subarray(ry * rowBytes, (ry + h) * rowBytes));
    return out;
  }
  for (let y = 0; y < h; y += 1) { const at = ((y + ry) * photo.width + x) * 4; out.set(photo.data.subarray(at, at + rowBytes), y * rowBytes); }
  return out;
}

/** `pixels` of `rect` with only those that differ from the photo, or null when none does. */
export function changedPatch(photo: HandPhoto, rect: HandRect, pixels: ArrayLike<number>, inPlace = false): HandPatch | null {
  const { w, h, x: rx, y: ry } = rect, bytes = w * h * 4, src = photo.data, pw = photo.width;
  const reuse = inPlace && (pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray) && pixels.byteOffset === 0 && pixels.byteLength === bytes && pixels.buffer.byteLength === bytes;
  const data = reuse ? new Uint8ClampedArray(pixels.buffer) : new Uint8ClampedArray(bytes);
  let any = false;
  for (let y = 0; y < h; y += 1) {
    let i = y * w * 4, p = ((y + ry) * pw + rx) * 4;
    for (let x = 0; x < w; x += 1, i += 4, p += 4) {
      const srcA = src[p + 3]!, r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
      if (srcA === 0 || (r === src[p] && g === src[p + 1] && b === src[p + 2])) {
        if (reuse) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 0; }
        continue;
      }
      if (!reuse) { data[i] = r; data[i + 1] = g; data[i + 2] = b; }
      data[i + 3] = srcA; any = true;
    }
  }
  return any ? { rect, data } : null;
}

/** A part of the photo made `k` times smaller: the size at which a program saw it. */
export function shrunk(photo: HandPhoto, rect: HandRect, k: number): { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray } {
  const width = Math.max(1, Math.round(rect.w / k)), height = Math.max(1, Math.round(rect.h / k)), data = new Uint8ClampedArray(width * height * 4);
  const src = photo.data, pw = photo.width, rx = rect.x, ry = rect.y, rw = rect.w, rh = rect.h;
  const xStart = new Int32Array(width + 1);
  for (let x = 0; x <= width; x += 1) xStart[x] = rx + Math.floor(x * rw / width);
  for (let y = 0; y < height; y += 1) {
    const y0 = ry + Math.floor(y * rh / height), y1 = Math.max(y0 + 1, ry + Math.floor((y + 1) * rh / height)), rows = y1 - y0;
    let out = y * width * 4;
    for (let x = 0; x < width; x += 1, out += 4) {
      const x0 = xStart[x]!, x1 = Math.max(x0 + 1, xStart[x + 1]!), inv = 1 / ((x1 - x0) * rows);
      let r = 0, g = 0, b = 0;
      for (let v = y0; v < y1; v += 1) {
        let p = (v * pw + x0) * 4;
        for (let u = x0; u < x1; u += 1, p += 4) { r += src[p]!; g += src[p + 1]!; b += src[p + 2]!; }
      }
      data[out] = r * inv; data[out + 1] = g * inv; data[out + 2] = b * inv; data[out + 3] = 255;
    }
  }
  return { width, height, data };
}
