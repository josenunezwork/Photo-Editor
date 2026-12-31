/**
 * A filling copies its grain from somewhere else and brings the light of that place along: a faint patch, darker or lighter than what
 * lies around it. So the grain stays, and the light, slowly as it changes, is carried on from the ground all around.
 */
import { surfaceOf } from '@/lib/automation/programBox/kit/lightBack';
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { boxOfValue } from '@/lib/pixelOps/stepsToValue';

/** The place is read in so many cells at its narrow side; the light of a cell is that of so many cells around it, and the ground is read so far from the place. */
const CELLS = 7, AROUND = 2, RING = 4;
/** With ground that varies more than that from cell to cell, as steps of a logarithm, nobody knows the light of the place: from here on less is changed, and from there on nothing. */
const CALM = 0.05, WILD = 0.2;
/** What lies so far off the light of the ground, or so many times what that varies, or that far off its color, is something else. */
const OTHER = 0.1, TIMES = 3, COLOR = 0.14;
/** Never more than that. */
const MOST = 0.35;
/** The light of each value, as a logarithm. */
const LOG = Float64Array.from({ length: 256 }, (_, value) => Math.log(value + 2));

/** Changes `filled`, pixels as large as `image`, inside of the hole. `image`: the photo it was filled from. */
export function carryLight(image: Pixels, filled: Uint8Array | Uint8ClampedArray, roles: Uint8Array): void {
  const { data, height, width } = image, box = boxOfValue(roles, FILL_HOLE, width);
  if (!box) return;
  const [left, top, right, bottom] = box;
  let area = 0;
  for (let y = top; y < bottom; y += 1) for (let p = y * width + left, end = y * width + right; p < end; p += 1) if (roles[p] === FILL_HOLE) area += 1;
  const by = Math.max(3, Math.round(area / Math.max(right - left, bottom - top) / CELLS)), l = Math.max(0, left - by * RING), t = Math.max(0, top - by * RING), wide = Math.ceil((Math.min(width, right + by * RING) - l) / by), high = Math.ceil((Math.min(height, bottom + by * RING) - t) / by), size = wide * high;
  if (size < 60) return;
  const sums = [new Float32Array(size * 3), new Float32Array(size * 3)] as const, counts = [new Float32Array(size), new Float32Array(size)] as const;
  /** The light of one row of a cell, where the pixels have this role, on top of the rows before. */
  const add = (role: number, from: Uint8Array | Uint8ClampedArray, sum: Float32Array, count: Float32Array, q: number, first: number, last: number): void => {
    let r = sum[q * 3]!, g = sum[q * 3 + 1]!, b = sum[q * 3 + 2]!, many = 0;
    for (let p = first, at = first * 4; p < last; p += 1, at += 4) if (roles[p] === role) { many += 1; r = Math.fround(r + LOG[from[at]!]!); g = Math.fround(g + LOG[from[at + 1]!]!); b = Math.fround(b + LOG[from[at + 2]!]!); }
    if (many) { count[q]! += many; sum[q * 3] = r; sum[q * 3 + 1] = g; sum[q * 3 + 2] = b; }
  };
  for (let y = t; y < Math.min(height, t + high * by); y += 1) for (let p = y * width + l, end = y * width + Math.min(width, l + wide * by), q = Math.floor((y - t) / by) * wide; p < end; p += by, q += 1) {
    const last = Math.min(end, p + by), isNear = y >= top && y < bottom && last > y * width + left && p < y * width + right;
    add(FILL_KNOWN, data, sums[0], counts[0], q, p, last);
    if (isNear) add(FILL_HOLE, filled, sums[1], counts[1], q, p, last);
  }
  const shares = Array.from({ length: (2 * AROUND + 1) ** 2 }, (_, n) => Math.exp(-((n % (2 * AROUND + 1) - AROUND) ** 2 + (Math.floor(n / (2 * AROUND + 1)) - AROUND) ** 2) / AROUND / 1.2));
  /** The light right around each cell, from the one side alone; NaN where there is none of it. */
  const calm = (is: 0 | 1): Float32Array => {
    const out = new Float32Array(size * 3).fill(NaN), sum = sums[is], count = counts[is];
    for (let q = 0; q < size; q += 1) {
      const x = q % wide, y = (q - x) / wide;
      let share = 0, r = 0, g = 0, b = 0;
      for (let v = Math.max(0, y - AROUND); v <= Math.min(high - 1, y + AROUND); v += 1) for (let u = Math.max(0, x - AROUND); u <= Math.min(wide - 1, x + AROUND); u += 1) { const o = v * wide + u; if (!count[o]) continue; const w = shares[(v - y + AROUND) * (2 * AROUND + 1) + u - x + AROUND]!; share += w * count[o]!; r += w * sum[o * 3]!; g += w * sum[o * 3 + 1]!; b += w * sum[o * 3 + 2]!; }
      if (share > by * by * 0.5) { out[q * 3] = r / share; out[q * 3 + 1] = g / share; out[q * 3 + 2] = b / share; }
    }
    return out;
  };
  const open = Uint8Array.from(counts[0], (many) => Number(many > by * by * 0.6)), cells = new Float32Array(size * 3);
  for (let q = 0; q < size; q += 1) if (open[q]) for (let c = 0; c < 3; c += 1) cells[q * 3 + c] = sums[0][q * 3 + c]! / counts[0][q]!;
  // Another thing beside the place, or a hem, lends it neither its light nor its color.
  const { off, spread } = surfaceOf(cells, open, wide, high, 1), tintOf = (q: number, c: number): number => cells[q * 3 + c]! - cells[q * 3 + c + 1]!, tints = [0, 1].map((c) => { const all = [...open.keys()].filter((q) => open[q]).map((q) => tintOf(q, c)).sort((one, other) => one - other); return all[all.length >> 1] ?? 0; });
  for (let q = 0; q < size; q += 1) if (open[q] && (Math.abs(off(q)) > Math.max(OTHER, TIMES * spread) || tints.some((tint, c) => Math.abs(tintOf(q, c) - tint) > COLOR))) { open[q] = 0; counts[0][q] = 0; for (let c = 0; c < 3; c += 1) sums[0][q * 3 + c] = 0; }
  const ground = calm(0), inside = calm(1), share = Math.min(1, Math.max(0, (WILD - spread) / (WILD - CALM)));
  if (!share || open.reduce((sum, is) => sum + is, 0) < 20) return;
  // From the ground on, evenly through the place: only the cells that are not open change, each to the mean of its four neighbors.
  const more = new Float32Array(size * 3), closed: number[] = [];
  for (let q = 0; q < size; q += 1) if (!open[q]) closed.push(q);
  const beside = Int32Array.from(closed.flatMap((q) => { const x = q % wide; return [x ? q - 1 : q, x < wide - 1 ? q + 1 : q, q >= wide ? q - wide : q, q + wide < size ? q + wide : q]; })), cellsIn = Int32Array.from(closed);
  for (let c = 0; c < 3; c += 1) {
    let mean = 0, many = 0;
    for (let q = 0; q < size; q += 1) if (open[q]) { mean += ground[q * 3 + c]!; many += 1; }
    let now = Float32Array.from({ length: size }, (_, q) => (open[q] ? ground[q * 3 + c]! : mean / many)), next = now.slice();
    for (let round = 0, isMoving = true; isMoving && round < 40 + 4 * Math.max(wide, high); round += 1) {
      isMoving = false;
      for (let n = 0, from = 0; n < cellsIn.length; n += 1, from += 4) { const q = cellsIn[n]!, one = Math.fround((now[beside[from]!]! + now[beside[from + 1]!]! + now[beside[from + 2]!]! + now[beside[from + 3]!]!) / 4); if (one !== now[q]) isMoving = true; next[q] = one; }
      const last = now; now = next; next = last;
    }
    for (let q = 0; q < size; q += 1) { const is = inside[q * 3 + c]!; more[q * 3 + c] = Number.isNaN(is) ? NaN : Math.max(-MOST, Math.min(MOST, now[q]! - is)) * share; }
  }
  // Where a pixel lies between two cells is the same in every row.
  const across = Float64Array.from({ length: right - left }, (_, n) => (n + left - l + 0.5) / by - 0.5), befores = Int32Array.from(across, (u) => Math.min(wide - 1, Math.max(0, Math.floor(u)))), afters = Int32Array.from(across, (u) => Math.min(wide - 1, Math.max(0, Math.floor(u) + 1)));
  for (let y = top; y < bottom; y += 1) {
    const v = (y - t + 0.5) / by - 0.5, j = Math.floor(v), b = v - j, over = Math.min(high - 1, Math.max(0, j)) * wide, under = Math.min(high - 1, Math.max(0, j + 1)) * wide;
    for (let x = left, p = y * width + left; x < right; x += 1, p += 1) {
      if (roles[p] !== FILL_HOLE) continue;
      const u = across[x - left]!, a = u - Math.floor(u), i0 = befores[x - left]!, i1 = afters[x - left]!;
      let weight = 0, r = 0, g = 0, blue = 0;
      for (let n = 0; n < 4; n += 1) { const q = ((n < 2 ? over : under) + (n % 2 ? i1 : i0)) * 3, w = (n % 2 ? a : 1 - a) * (n < 2 ? 1 - b : b); if (Number.isNaN(more[q]!)) continue; weight += w; r += w * more[q]!; g += w * more[q + 1]!; blue += w * more[q + 2]!; }
      if (weight) { const to = p * 4; filled[to] = (filled[to]! + 2) * Math.exp(r / weight) - 2; filled[to + 1] = (filled[to + 1]! + 2) * Math.exp(g / weight) - 2; filled[to + 2] = (filled[to + 2]! + 2) * Math.exp(blue / weight) - 2; }
    }
  }
}
