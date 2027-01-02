/** Pictures cut, made small and large, and told apart; places in them. */
import type { Box, Pixels, Size } from './types';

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

/** As a model sees it: made smaller by the mean of what each pixel covers, or larger, at most `most` times. */
export function scaled(from: Pixels, edge: number, most = 1): Pixels {
  return scaledPart(from, whole(from), edge, most);
}
/** The same of a part of a photo, which need not be cut out for it. */
export function scaledPart(from: Pixels, area: Box, edge: number, most = 1): Pixels {
  const width = area.right - area.left, height = area.bottom - area.top, by = Math.min(most, edge / Math.max(width, height));
  return meanOf(from, { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }, area);
}
/** `scaled(now, edge)`, where `seen` is that of `was`: only what changed since is reckoned again. */
export function scaledAgain(now: Pixels, was: Pixels, seen: Pixels, edge: number): Pixels {
  if (seen === was || now.data.byteOffset % 4 || was.data.byteOffset % 4 || now.data.length !== was.data.length) return scaled(now, edge);
  const { height, width } = now, one = new Uint32Array(now.data.buffer, now.data.byteOffset, width * height), other = new Uint32Array(was.data.buffer, was.data.byteOffset, width * height), box = { left: width, top: height, right: 0, bottom: 0 };
  for (let y = 0; y < height; y += 1) {
    const start = y * width, end = start + width;
    let p = start, q = end - 1;
    while (p < end && one[p] === other[p]) p += 1;
    if (p === end) continue;
    while (one[q] === other[q]) q -= 1;
    box.left = Math.min(box.left, p - start); box.right = Math.max(box.right, q - start + 1); box.top = Math.min(box.top, y); box.bottom = y + 1;
  }
  return box.right ? meanOf(now, seen, whole(now), { seen, box }) : { ...seen, data: seen.data.slice() };
}
export interface ScaledRegion {
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export function scaledCells(from: Pixels, edge: number, cells: Box, most = 1): ScaledRegion {
  const by = Math.min(most, edge / Math.max(from.width, from.height));
  const fullWidth = Math.max(1, Math.round(from.width * by)), fullHeight = Math.max(1, Math.round(from.height * by));
  const left = Math.max(0, Math.floor(cells.left)), top = Math.max(0, Math.floor(cells.top));
  const right = Math.min(fullWidth, Math.ceil(cells.right)), bottom = Math.min(fullHeight, Math.ceil(cells.bottom));
  const width = Math.max(0, right - left), height = Math.max(0, bottom - top), data = new Uint8ClampedArray(width * height * 4);
  if (width > 0 && height > 0) fillMean(from, whole(from), { width: fullWidth, height: fullHeight }, { left, top, right, bottom }, data, width, left, top);
  return { fullWidth, fullHeight, left, top, width, height, data };
}

function fillMean({ data, width: row }: Pixels, area: Box, to: Size, cells: Box, dst: Uint8ClampedArray, dstWidth: number, dstOffX: number, dstOffY: number): void {
  const spanX = cells.right - cells.left, spanY = cells.bottom - cells.top;
  if (spanX <= 0 || spanY <= 0) return;
  const fromW = area.right - area.left, fromH = area.bottom - area.top, kx = fromW / to.width, ky = fromH / to.height;
  const row4 = row * 4, dstRow4 = dstWidth * 4;
  const left4 = new Int32Array(spanX), right4 = new Int32Array(spanX), span = new Int32Array(spanX), sums = new Float64Array(spanX * 4);
  for (let i = 0; i < spanX; i += 1) {
    const x = cells.left + i, lx = Math.floor(x * kx), rx = Math.max(lx + 1, Math.min(fromW, Math.floor((x + 1) * kx)));
    left4[i] = (area.left + lx) * 4; right4[i] = (area.left + rx) * 4; span[i] = rx - lx;
  }
  for (let y = cells.top; y < cells.bottom; y += 1) {
    const y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(fromH, Math.floor((y + 1) * ky))), dy = y1 - y0;
    sums.fill(0);
    // Whole numbers all the way: row by row the sums are the same as square by square, and the photo is read in its own order.
    for (let v = y0; v < y1; v += 1) {
      const vOff = (v + area.top) * row4;
      for (let i = 0, s = 0; i < spanX; i += 1, s += 4) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let at = vOff + left4[i]!, end = vOff + right4[i]!; at < end; at += 4) { const k = data[at + 3]!; r += data[at]! * k; g += data[at + 1]! * k; b += data[at + 2]! * k; a += k; }
        sums[s]! += r; sums[s + 1]! += g; sums[s + 2]! += b; sums[s + 3]! += a;
      }
    }
    const outRow = (y - dstOffY) * dstRow4 + (cells.left - dstOffX) * 4;
    for (let i = 0, s = 0; i < spanX; i += 1, s += 4) {
      const a = sums[s + 3]!, at = outRow + s;
      if (a) { dst[at] = sums[s]! / a; dst[at + 1] = sums[s + 1]! / a; dst[at + 2] = sums[s + 2]! / a; }
      dst[at + 3] = a / (span[i]! * dy);
    }
  }
}

/** `had`: all outside of the box is as it was seen before. */
function meanOf(from: Pixels, to: Size, area: Box, had?: { readonly seen: Pixels; readonly box: Box }): Pixels {
  const out: Pixels = had ? { width: to.width, height: to.height, data: had.seen.data.slice() } : blank(to.width, to.height);
  const kx = (area.right - area.left) / out.width, ky = (area.bottom - area.top) / out.height;
  const cells = had ? { left: Math.max(0, Math.floor(had.box.left / kx) - 1), top: Math.max(0, Math.floor(had.box.top / ky) - 1), right: Math.min(out.width, Math.ceil(had.box.right / kx) + 1), bottom: Math.min(out.height, Math.ceil(had.box.bottom / ky) + 1) } : { left: 0, top: 0, right: out.width, bottom: out.height };
  fillMean(from, area, to, cells, out.data, out.width, 0, 0);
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
export const sized = (from: Pixels, to: Size): Pixels => (from.width === to.width && from.height === to.height ? from : to.width * 1.5 < from.width || to.height * 1.5 < from.height ? meanOf(from, to, whole(from)) : enlarged(from, to));
