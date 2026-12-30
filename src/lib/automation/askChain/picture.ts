/** Pictures as stacks of pieces: laid together the way the editor lays layers together, cut, made small, and told apart. */
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';

import type { Box, Picture, Piece, Pixels, Size } from './types';

export const blank = (width: number, height: number): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
export const whole = ({ height, width }: Size): Box => ({ left: 0, top: 0, right: width, bottom: height });
export const within = (box: Box, { height, width }: Size): Box => ({ left: Math.max(0, Math.floor(box.left)), top: Math.max(0, Math.floor(box.top)), right: Math.min(width, Math.ceil(box.right)), bottom: Math.min(height, Math.ceil(box.bottom)) });
export const isEmpty = ({ bottom, left, right, top }: Box): boolean => right <= left || bottom <= top;
export const wider = ({ bottom, left, right, top }: Box, by: number): Box => ({ left: left - by, top: top - by, right: right + by, bottom: bottom + by });

export function cut(from: Pixels, box: Box): Pixels {
  const out = blank(box.right - box.left, box.bottom - box.top);
  for (let y = 0; y < out.height; y += 1) { const at = ((box.top + y) * from.width + box.left) * 4; out.data.set(from.data.subarray(at, at + out.width * 4), y * out.width * 4); }
  return out;
}
export function cutCover(cover: Uint8Array, width: number, box: Box): Uint8Array {
  const wide = box.right - box.left, out = new Uint8Array(wide * (box.bottom - box.top));
  for (let y = box.top; y < box.bottom; y += 1) out.set(cover.subarray(y * width + box.left, y * width + box.right), (y - box.top) * wide);
  return out;
}

/** Where `cover` is at least `least`; null when it is nowhere. */
export function boxOf(cover: ArrayLike<number>, width: number, least = 128): Box | null {
  let left = width, top = -1, right = 0, bottom = 0;
  for (let p = 0; p < cover.length; p += 1) {
    if (cover[p]! < least) continue;
    const x = p % width, y = (p - x) / width;
    if (top < 0) top = y;
    left = Math.min(left, x); right = Math.max(right, x + 1); bottom = y + 1;
  }
  return top < 0 ? null : { left, top, right, bottom };
}

/** The finished picture. Mixed in linear light, as the compositor does; what is fully there is copied to the byte. */
const laid = new WeakMap<Picture, Pixels>();
export function flat(picture: Picture): Pixels {
  const known = laid.get(picture);
  if (known) return known;
  const out = blank(picture.width, picture.height), to = out.data;
  for (const { left, pixels: { data, height, width }, top } of picture.stack) for (let y = Math.max(0, -top); y < Math.min(height, picture.height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(width, picture.width - left); x += 1) {
    const from = (y * width + x) * 4, at = ((y + top) * picture.width + x + left) * 4, a = data[from + 3]! / 255;
    if (a === 0) continue;
    if (a === 1 || to[at + 3] === 0) { to[at] = data[from]!; to[at + 1] = data[from + 1]!; to[at + 2] = data[from + 2]!; to[at + 3] = data[from + 3]!; continue; }
    const under = to[at + 3]! / 255 * (1 - a), all = a + under;
    for (let c = 0; c < 3; c += 1) to[at + c] = encodeLinear((SRGB8_TO_LINEAR[data[from + c]!]! * a + SRGB8_TO_LINEAR[to[at + c]!]! * under) / all);
    to[at + 3] = Math.round(all * 255);
  }
  laid.set(picture, out);
  return out;
}

/** What `cover` holds of `from`, as a piece cut to its box; null when it holds nothing. */
export function pieceOf(from: Pixels, cover: Uint8Array, of: Omit<Piece, 'pixels' | 'left' | 'top'>): Piece | null {
  const box = boxOf(cover, from.width, 1);
  if (!box) return null;
  const pixels = cut(from, box), alpha = cutCover(cover, from.width, box);
  for (let p = 0; p < alpha.length; p += 1) pixels.data[p * 4 + 3] = Math.round(pixels.data[p * 4 + 3]! * alpha[p]! / 255);
  return { ...of, pixels, left: box.left, top: box.top };
}

/** As a model sees it: made smaller by the mean of what each pixel covers, or larger, at most `most` times. */
export function scaled(from: Pixels, edge: number, most = 1): Pixels {
  const by = Math.min(most, edge / Math.max(from.width, from.height));
  return meanOf(from, { width: Math.max(1, Math.round(from.width * by)), height: Math.max(1, Math.round(from.height * by)) });
}
function meanOf(from: Pixels, to: Size): Pixels {
  const out = blank(to.width, to.height);
  const kx = from.width / out.width, ky = from.height / out.height;
  for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) {
    const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.min(from.width, Math.floor((x + 1) * kx))), y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(from.height, Math.floor((y + 1) * ky)));
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) { const at = (v * from.width + u) * 4, k = from.data[at + 3]!; r += from.data[at]! * k; g += from.data[at + 1]! * k; b += from.data[at + 2]! * k; a += k; n += 1; }
    const to = (y * out.width + x) * 4;
    if (a) { out.data[to] = r / a; out.data[to + 1] = g / a; out.data[to + 2] = b / a; }
    out.data[to + 3] = a / n;
  }
  return out;
}

/** The most any channel differs, for each pixel. */
export function apart(one: Pixels, other: Pixels): Uint8Array {
  const out = new Uint8Array(one.width * one.height);
  for (let p = 0; p < out.length; p += 1) { let by = 0; for (let c = 0; c < 4; c += 1) by = Math.max(by, Math.abs(one.data[p * 4 + c]! - other.data[p * 4 + c]!)); out[p] = by; }
  return out;
}

/** FNV-1a over 32 bits, twice with other seeds: tells bytes apart here; it proves nothing to anybody else. */
export function printOf(...parts: readonly ArrayLike<number>[]): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (const part of parts) for (let i = 0; i < part.length; i += 1) { a = Math.imul(a ^ part[i]!, 0x01000193); b = Math.imul(b ^ part[i]!, 0x5bd1e995) ^ (b >>> 15); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** To a larger size, soft between the pixels; color counts as much as it is there. */
export function enlarged(from: Pixels, { height, width }: Size): Pixels {
  const out = blank(width, height), dx = from.width / width, dy = from.height / height;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = Math.min(from.width - 1, Math.max(0, (x + 0.5) * dx - 0.5)), v = Math.min(from.height - 1, Math.max(0, (y + 0.5) * dy - 0.5)), x0 = Math.floor(u), y0 = Math.floor(v), at = (y * width + x) * 4;
    let all = 0, r = 0, g = 0, b = 0;
    for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) { const p = (Math.min(from.height - 1, y0 + j) * from.width + Math.min(from.width - 1, x0 + i)) * 4, a = from.data[p + 3]! * (i ? u - x0 : 1 - u + x0) * (j ? v - y0 : 1 - v + y0); all += a; r += from.data[p]! * a; g += from.data[p + 1]! * a; b += from.data[p + 2]! * a; }
    if (all > 0) { out.data[at] = r / all; out.data[at + 1] = g / all; out.data[at + 2] = b / all; out.data[at + 3] = all; }
  }
  return out;
}
/** In just this size, whatever its shape was. */
export const sized = (from: Pixels, to: Size): Pixels => (from.width === to.width && from.height === to.height ? from : to.width * 1.5 < from.width || to.height * 1.5 < from.height ? meanOf(from, to) : enlarged(from, to));
