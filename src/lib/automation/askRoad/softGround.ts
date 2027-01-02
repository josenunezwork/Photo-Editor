/**
 * Much of a large photo is soft: a table out of focus shows nothing at full size that half of its pixels do not show as well. There a
 * thing is taken away on a smaller copy, and only what changed there goes back into the photo; what is finer than that stays the photo's
 * own, and the place gets such grain back from beside it. Sharp ground, as sand or cloth, is worked on in full.
 */
import { scaledCells } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { boxOfValue } from '@/lib/pixelOps/stepsToValue';

import { grainBack } from './grainBack';

/** Ground so far around the place is looked at, in shares of its longer side; every so many pixels each way. */
const AROUND = 0.4, EVERY = 7;
/** Off the smaller copy by so much, of 255, on the whole, and by so much in the worst hundredth, the ground is soft: that is noise and no thread. */
const MEAN = 2.5, WORST = 9;
/** Where not even so many pixels could be looked at, nobody knows. */
const LEAST = 400;
/** Grain for the place is looked for no farther from it than that, in pixels. */
const BESIDE = 400;

type Mark = Uint8Array;
/** The place in the photo, some more with it: left, top, right, bottom. */
function placeOf({ height, width }: Pixels, mark: Mark, across: number, more: number, pixels = 0): readonly [number, number, number, number] | null {
  const box = boxOfValue(mark, 1, across);
  if (!box) return null;
  const by = width / across, room = more * Math.max(box[2] - box[0], box[3] - box[1]) + pixels / by;
  return [Math.max(0, Math.floor((box[0] - room) * by)), Math.max(0, Math.floor((box[1] - room) * by)), Math.min(width, Math.ceil((box[2] + room) * by)), Math.min(height, Math.ceil((box[3] + room) * by))];
}
/** Between the pixels of a copy, for one row or column of the photo: the first of the two, and how far on. */
function betweens(from: number, to: number, long: number, short: number): { readonly first: Int32Array; readonly share: Float32Array } {
  const first = new Int32Array(to - from), share = new Float32Array(to - from);
  for (let n = 0; n < first.length; n += 1) { const at = Math.min(short - 1.0001, Math.max(0, (n + from + 0.5) * short / long - 0.5)); first[n] = Math.min(short - 2, Math.floor(at)); share[n] = at - first[n]!; }
  return { first, share };
}

function checkSoft(
  photo: Pixels,
  copyData: Uint8ClampedArray,
  copyStride: number,
  offX: number,
  offY: number,
  place: readonly [number, number, number, number],
  us: { readonly first: Int32Array; readonly share: Float32Array },
  vs: { readonly first: Int32Array; readonly share: Float32Array },
  mark: Mark,
  across: number,
): boolean {
  const [left, top, right, bottom] = place, offs = new Uint32Array(256), down = mark.length / across;
  const stride4 = copyStride * 4;
  let many = 0, sum = 0;
  for (let y = top; y < bottom; y += EVERY) for (let x = left; x < right; x += EVERY) {
    if (mark[Math.min(down - 1, Math.floor((y + 0.5) * down / photo.height)) * across + Math.min(across - 1, Math.floor((x + 0.5) * across / photo.width))]) continue;
    const p = (y * photo.width + x) * 4, a = us.share[x - left]!, b = vs.share[y - top]!, q = ((vs.first[y - top]! - offY) * copyStride + (us.first[x - left]! - offX)) * 4, r = q + stride4;
    let off = 0;
    for (let c = 0; c < 3; c += 1) off += Math.abs(photo.data[p + c]! - (copyData[q + c]! * (1 - a) + copyData[q + 4 + c]! * a) * (1 - b) - (copyData[r + c]! * (1 - a) + copyData[r + 4 + c]! * a) * b) / 3;
    many += 1; sum += off; offs[Math.min(255, Math.round(off))]! += 1;
  }
  if (many < LEAST || sum > MEAN * many) return false;
  let past = many * 0.01, worst = 255;
  while (worst > 0 && past >= offs[worst]!) { past -= offs[worst]!; worst -= 1; }
  return worst <= WORST;
}

/** Whether `copy` shows the ground around the place as well as `photo` does. `mark`: the place, `across` pixels to a row. */
export function isSoft(photo: Pixels, copy: Pixels, mark: Mark, across: number): boolean {
  const place = placeOf(photo, mark, across, AROUND);
  if (!place || copy.width < 2 || copy.height < 2) return false;
  const [left, top, right, bottom] = place, us = betweens(left, right, photo.width, copy.width), vs = betweens(top, bottom, photo.height, copy.height);
  return checkSoft(photo, copy.data, copy.width, 0, 0, place, us, vs, mark, across);
}

/** Whether `scaled(photo, edge)` shows the ground around the place as well as `photo` does, computing only the cells it reads. */
export function isSoftAt(photo: Pixels, edge: number, mark: Mark, across: number): boolean {
  const place = placeOf(photo, mark, across, AROUND);
  if (!place) return false;
  const [left, top, right, bottom] = place;
  if (right <= left || bottom <= top) return false;
  const by = Math.min(1, edge / Math.max(photo.width, photo.height));
  const copyW = Math.max(1, Math.round(photo.width * by)), copyH = Math.max(1, Math.round(photo.height * by));
  if (copyW < 2 || copyH < 2) return false;
  const us = betweens(left, right, photo.width, copyW), vs = betweens(top, bottom, photo.height, copyH);
  const region = scaledCells(photo, edge, {
    left: us.first[0]!,
    top: vs.first[0]!,
    right: Math.min(copyW, us.first[right - left - 1]! + 2),
    bottom: Math.min(copyH, vs.first[bottom - top - 1]! + 2),
  });
  return checkSoft(photo, region.data, region.width, region.left, region.top, place, us, vs, mark, across);
}

/** Around all that is not 0: left, top, right, bottom. */
function boxOfChanged(changed: Uint8Array, wide: number): readonly [number, number, number, number] {
  let l = wide, t = Infinity, r = 0, b = 0;
  for (let q = 0; q < changed.length; q += 1) if (changed[q]) { const x = q % wide, y = (q - x) / wide; if (x < l) l = x; if (x >= r) r = x + 1; if (y < t) t = y; b = y + 1; }
  return [l, t, r, b];
}

/** `photo` with what `made` changed on `copy`; `filled`: what was filled there, `across` pixels to a row. */
export function broughtBack(photo: Pixels, copy: Pixels, made: Pixels, filled: Mark, across: number): Pixels {
  const { height, width } = photo, wide = copy.width, high = copy.height, down = filled.length / across, out = photo.data.slice(), changed = new Uint8Array(wide * high), columns = Int32Array.from({ length: wide }, (_, x) => Math.min(across - 1, Math.floor((x + 0.5) * across / wide)));
  // 1: other light; 3: filled.
  for (let y = 0, q = 0; y < high; y += 1) { const row = Math.min(down - 1, Math.floor((y + 0.5) * down / high)) * across; for (let x = 0; x < wide; x += 1, q += 1) changed[q] = filled[row + columns[x]!] ? 3 : Number(made.data[q * 4] !== copy.data[q * 4] || made.data[q * 4 + 1] !== copy.data[q * 4 + 1] || made.data[q * 4 + 2] !== copy.data[q * 4 + 2]); }
  const us = betweens(0, width, width, wide), vs = betweens(0, height, height, high), was = copy.data, is = made.data, fine = photo.data;
  // The pixels of the photo that lie between two columns of the copy.
  const starts = new Int32Array(wide + 1).fill(width);
  for (let x = width - 1; x >= 0; x -= 1) starts[us.first[x]!] = x;
  for (let i = wide - 1; i >= 0; i -= 1) if (starts[i]! > starts[i + 1]!) starts[i] = starts[i + 1]!;
  // The rest of a large photo is many times as much: it is not walked through.
  const [l, t, r, b1] = boxOfChanged(changed, wide), begin = Math.max(0, l - 1), stop = Math.min(wide - 1, r), more = new Int16Array(wide * high * 4);
  for (let y = t; y < b1; y += 1) for (let n = (y * wide + l) * 4, end = (y * wide + r) * 4; n < end; n += 1) more[n] = is[n]! - was[n]!;
  for (let y = 0; y < height; y += 1) {
    if (vs.first[y]! < t - 1 || vs.first[y]! >= b1) continue;
    const over = vs.first[y]! * wide, under = over + wide, b = vs.share[y]!, line = y * width;
    for (let i = begin; i < stop; i += 1) {
      const q0 = over + i, r0 = under + i, c0 = changed[q0]!, c1 = changed[q0 + 1]!, d0 = changed[r0]!, d1 = changed[r0 + 1]!, any = c0 | c1 | d0 | d1;
      if (!any) continue;
      for (let x = starts[i]!, end = starts[i + 1]!; x < end; x += 1) {
        const a = us.share[x]!, w0 = (1 - a) * (1 - b), w1 = a * (1 - b), w2 = (1 - a) * b, w3 = a * b, at = (line + x) * 4, q = q0 * 4, r = r0 * 4, gone = any < 2 ? 0 : Math.min(1, 2 * ((c0 >> 1) * w0 + (c1 >> 1) * w1 + (d0 >> 1) * w2 + (d1 >> 1) * w3));
        // What is finer than the copy stays, but none of it from the thing that is gone.
        for (let c = 0; c < 3; c += 1) out[at + c] = gone === 1 ? is[q + c]! * w0 + is[q + 4 + c]! * w1 + is[r + c]! * w2 + is[r + 4 + c]! * w3
          : fine[at + c]! + more[q + c]! * w0 + more[q + 4 + c]! * w1 + more[r + c]! * w2 + more[r + 4 + c]! * w3 - (gone ? gone * (fine[at + c]! - was[q + c]! * w0 - was[q + 4 + c]! * w1 - was[r + c]! * w2 - was[r + 4 + c]! * w3) : 0);
      }
    }
  }
  const place = placeOf(photo, filled, across, 0, BESIDE);
  if (place) {
    // Its grain comes from the ground beside it, read in no more of the photo than that.
    const [left, top, right, bottom] = place, w = right - left, h = bottom - top, part = new Uint8ClampedArray(w * h * 4), roles = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const from = ((y + top) * width + left) * 4, row = Math.min(down - 1, Math.floor((y + top + 0.5) * down / height)) * across;
      part.set(out.subarray(from, from + w * 4), y * w * 4);
      for (let x = 0; x < w; x += 1) roles[y * w + x] = filled[row + Math.min(across - 1, Math.floor((x + left + 0.5) * across / width))] ? FILL_HOLE : photo.data[from + x * 4 + 3]! < 8 ? FILL_IGNORED : FILL_KNOWN;
    }
    const grained = part.slice();
    grainBack({ width: w, height: h, data: part }, grained, roles);
    for (let y = 0; y < h; y += 1) out.set(grained.subarray(y * w * 4, (y + 1) * w * 4), ((y + top) * width + left) * 4);
  }
  return { ...photo, data: out };
}
