/** Small copies of a part of a photo and of what is covered in it, each made once: every way of cutting a thing asks for them. */
import { blank, cut, scaledPart } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import { wordsOf } from './runs';

/** A part of a photo at full size, and smaller. */
export interface PartView { readonly part: Pixels; small(edge: number): Pixels }
/** The small copies stay; of the parts at full size only the last one, because each is as heavy as the photo. */
interface Views { last: { readonly key: string; readonly part: Pixels } | null; readonly small: Map<string, Pixels> }
const VIEWS = new WeakMap<Pixels, Views>();

/** Nobody may write into what this gives. */
export function viewOf(photo: Pixels, area: Box): PartView {
  let kept = VIEWS.get(photo);
  if (!kept) { kept = { last: null, small: new Map() }; VIEWS.set(photo, kept); }
  const views = kept, key = [area.left, area.top, area.right, area.bottom].join(' '), partOf = (): Pixels => {
    if (views.last?.key !== key) views.last = { key, part: cut(photo, area) };
    return views.last.part;
  };
  return {
    get part() { return partOf(); },
    small: (edge) => { const at = `${key} ${edge.toString()}`, had = views.small.get(at); if (had) return had; const made = scaledPart(photo, area, edge); views.small.set(at, made); return made; },
  };
}

const ALPHAS = new WeakMap<Pixels, Uint8Array>();
/** What is covered of a cut. */
export function alphaOf(pixels: Pixels): Uint8Array {
  const had = ALPHAS.get(pixels);
  if (had) return had;
  const { data, height, width } = pixels, out = new Uint8Array(width * height);
  for (let p = 0, at = 3; p < out.length; p += 1, at += 4) out[p] = data[at]!;
  ALPHAS.set(pixels, out);
  return out;
}
/** The same in a part of the photo with all of the cut in it. */
export function alphaIn({ left, pixels, top }: { readonly left: number; readonly top: number; readonly pixels: Pixels }, area: Box): Uint8Array {
  const mine = alphaOf(pixels), wide = area.right - area.left, out = new Uint8Array(wide * (area.bottom - area.top));
  for (let y = 0; y < pixels.height; y += 1) out.set(mine.subarray(y * pixels.width, (y + 1) * pixels.width), (y + top - area.top) * wide + left - area.left);
  return out;
}

/** What `scaled` makes of a cover: the mean of what each pixel of the copy holds. */
export function shrunk(cover: Uint8Array, { height, width }: Size, edge: number): Uint8Array {
  const by = Math.min(1, edge / Math.max(width, height)), w = Math.max(1, Math.round(width * by)), h = Math.max(1, Math.round(height * by));
  if (w === width && h === height) return cover;
  const out = new Uint8ClampedArray(w * h), kx = width / w, ky = height / h, left = new Int32Array(w), right = new Int32Array(w), sums = new Float64Array(w), words = wordsOf(cover);
  for (let x = 0; x < w; x += 1) { left[x] = Math.floor(x * kx); right[x] = Math.max(left[x]! + 1, Math.min(width, Math.floor((x + 1) * kx))); }
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(height, Math.floor((y + 1) * ky)));
    sums.fill(0);
    for (let v = y0; v < y1; v += 1) for (let x = 0, row = v * width; x < w; x += 1) {
      const from = row + left[x]!, end = row + right[x]!, word = words ? words[from >> 2] : 1;
      // Up to five pixels lie in two words at the most.
      if ((word === 0 || word === 0xffffffff) && words![(end - 1) >> 2] === word && end - from <= 5) { if (word) sums[x]! += 255 * (end - from); continue; }
      let sum = 0;
      for (let p = from; p < end; p += 1) sum += cover[p]!;
      sums[x]! += sum;
    }
    for (let x = 0; x < w; x += 1) out[y * w + x] = sums[x]! / ((right[x]! - left[x]!) * (y1 - y0));
  }
  return new Uint8Array(out.buffer);
}

/** What `enlarged` makes of a cover: soft between the pixels. */
export function grownTo(cover: Uint8Array, from: Size, { height, width }: Size): Uint8Array {
  if (from.width === width && from.height === height) return cover;
  const out = new Uint8ClampedArray(width * height), dx = from.width / width, dy = from.height / height, us = Float64Array.from({ length: width }, (_, x) => Math.min(from.width - 1, Math.max(0, (x + 0.5) * dx - 0.5)));
  for (let y = 0; y < height; y += 1) {
    const v = Math.min(from.height - 1, Math.max(0, (y + 0.5) * dy - 0.5)), y0 = Math.floor(v), top = y0 * from.width, low = Math.min(from.height - 1, y0 + 1) * from.width, far = v - y0, near = 1 - v + y0;
    for (let x = 0; x < width; x += 1) {
      const u = us[x]!, x0 = Math.floor(u), x1 = Math.min(from.width - 1, x0 + 1), a = cover[top + x0]!, b = cover[top + x1]!, c = cover[low + x0]!, d = cover[low + x1]!;
      if (a === b && a === c && a === d && (a === 0 || a === 255)) { if (a) out[y * width + x] = a; continue; }
      const right = u - x0, left = 1 - u + x0;
      out[y * width + x] = a * left * near + b * right * near + c * left * far + d * right * far;
    }
  }
  return new Uint8Array(out.buffer);
}
/** The photo under a cover, as large as `box`. */
export function covered(photo: Pixels, { left, top }: Pick<Box, 'left' | 'top'>, cover: Uint8Array, width: number, box: Box): Pixels {
  const out = blank(box.right - box.left, box.bottom - box.top);
  for (let y = 0; y < out.height; y += 1) {
    const from = ((box.top + y + top) * photo.width + box.left + left) * 4, to = y * out.width * 4, row = (box.top + y) * width + box.left;
    out.data.set(photo.data.subarray(from, from + out.width * 4), to);
    for (let x = 0; x < out.width; x += 1) { const share = cover[row + x]!; if (share < 255) { const at = to + x * 4 + 3; out.data[at] = share && Math.round(out.data[at]! * share / 255); } }
  }
  return out;
}
