/**
 * A filling copies its grain from somewhere else and brings the light of that place along: a faint patch, darker or lighter than what
 * lies around it. So the grain stays, and the light, slowly as it changes, is carried on from the ground all around.
 */
import { surfaceOf } from '@/lib/automation/programBox/kit/lightBack';
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';

/** The place is read in so many cells at its narrow side; the light of a cell is that of so many cells around it, and the ground is read so far from the place. */
const CELLS = 7, AROUND = 2, RING = 4;
/** With ground that varies more than that from cell to cell, as steps of a logarithm, nobody knows the light of the place: from here on less is changed, and from there on nothing. */
const CALM = 0.05, WILD = 0.14;
/** What lies so far off the light of the ground, or so many times what that varies, or that far off its color, is something else. */
const OTHER = 0.1, TIMES = 3, COLOR = 0.09;
/** Never more than that. */
const MOST = 0.35;

/** Changes `filled`, pixels as large as `image`, inside of the hole. `image`: the photo it was filled from. */
export function carryLight(image: Pixels, filled: Uint8Array | Uint8ClampedArray, roles: Uint8Array): void {
  const { height, width } = image;
  let left = width, top = height, right = 0, bottom = 0, area = 0;
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) { const x = p % width, y = (p - x) / width; area += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  if (!area) return;
  const by = Math.max(3, Math.round(area / Math.max(right - left, bottom - top) / CELLS)), l = Math.max(0, left - by * RING), t = Math.max(0, top - by * RING), wide = Math.ceil((Math.min(width, right + by * RING) - l) / by), high = Math.ceil((Math.min(height, bottom + by * RING) - t) / by), size = wide * high;
  if (size < 60) return;
  const sums = [new Float32Array(size * 3), new Float32Array(size * 3)] as const, counts = [new Float32Array(size), new Float32Array(size)] as const;
  for (let y = t; y < Math.min(height, t + high * by); y += 1) for (let x = l; x < Math.min(width, l + wide * by); x += 1) {
    const p = y * width + x, q = Math.floor((y - t) / by) * wide + Math.floor((x - l) / by), is = roles[p] === FILL_HOLE ? 1 : roles[p] === FILL_KNOWN ? 0 : -1;
    if (is < 0) continue;
    const from = is ? filled : image.data;
    counts[is as 0 | 1][q]! += 1;
    for (let c = 0; c < 3; c += 1) sums[is as 0 | 1][q * 3 + c]! += Math.log(from[p * 4 + c]! + 2);
  }
  /** The light right around each cell, from the one side alone; NaN where there is none of it. */
  const calm = (is: 0 | 1): Float32Array => {
    const out = new Float32Array(size * 3).fill(NaN), sum = sums[is], count = counts[is];
    for (let q = 0; q < size; q += 1) {
      const x = q % wide, y = (q - x) / wide, all = [0, 0, 0];
      let share = 0;
      for (let v = Math.max(0, y - AROUND); v <= Math.min(high - 1, y + AROUND); v += 1) for (let u = Math.max(0, x - AROUND); u <= Math.min(wide - 1, x + AROUND); u += 1) { const w = Math.exp(-((u - x) ** 2 + (v - y) ** 2) / AROUND / 1.2), o = v * wide + u; share += w * count[o]!; for (let c = 0; c < 3; c += 1) all[c]! += w * sum[o * 3 + c]!; }
      if (share > by * by * 0.5) for (let c = 0; c < 3; c += 1) out[q * 3 + c] = all[c]! / share;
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
  // From the ground on, evenly through the place.
  const more = new Float32Array(size * 3);
  for (let c = 0; c < 3; c += 1) {
    let mean = 0, many = 0;
    for (let q = 0; q < size; q += 1) if (open[q]) { mean += ground[q * 3 + c]!; many += 1; }
    let now = Float32Array.from({ length: size }, (_, q) => (open[q] ? ground[q * 3 + c]! : mean / many));
    for (let round = 0; round < 40 + 4 * Math.max(wide, high) ; round += 1) {
      const next = now.slice();
      for (let q = 0; q < size; q += 1) if (!open[q]) { const x = q % wide; next[q] = (now[x ? q - 1 : q]! + now[x < wide - 1 ? q + 1 : q]! + now[q >= wide ? q - wide : q]! + now[q + wide < size ? q + wide : q]!) / 4; }
      now = next;
    }
    for (let q = 0; q < size; q += 1) { const is = inside[q * 3 + c]!; more[q * 3 + c] = Number.isNaN(is) ? NaN : Math.max(-MOST, Math.min(MOST, now[q]! - is)) * share; }
  }
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
    const p = y * width + x;
    if (roles[p] !== FILL_HOLE) continue;
    const u = (x - l + 0.5) / by - 0.5, v = (y - t + 0.5) / by - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, sum = [0, 0, 0];
    let weight = 0;
    for (const [m, n, w] of [[i, j, (1 - a) * (1 - b)], [i + 1, j, a * (1 - b)], [i, j + 1, (1 - a) * b], [i + 1, j + 1, a * b]] as const) { const q = Math.min(high - 1, Math.max(0, n)) * wide + Math.min(wide - 1, Math.max(0, m)); if (Number.isNaN(more[q * 3]!)) continue; weight += w; for (let c = 0; c < 3; c += 1) sum[c]! += w * more[q * 3 + c]!; }
    if (weight) for (let c = 0; c < 3; c += 1) filled[p * 4 + c] = (filled[p * 4 + c]! + 2) * Math.exp(sum[c]! / weight) - 2;
  }
}
