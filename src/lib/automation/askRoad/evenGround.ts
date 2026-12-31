/**
 * Whether a place lies on a smooth surface: a glaze, a wall, a sheet of paper. There is nothing beside it that could be copied into
 * it, only light that goes on; pieces of the surroundings laid into it show there as blocks. A place drawn by eye often ends a
 * little too early: the rim that is left of the thing would run into the filling, so it goes, too.
 */
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import type { Pixels } from '@/lib/automation/askChain/types';
import { crossingOf } from '@/lib/automation/programBox/kit/crossed';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** The light is reckoned on so many cells at the long side of the place; the ring around it is as wide as this share of its short side. */
const CELLS = 72, RING = 0.16, LEAST_RING = 8;
/** The ring must lie around so much of the place, or its light is guessed and not carried. */
const ROUND = 0.9;
/** In steps of 255: so far a cell of the ring may lie from a smooth surface, on the whole and at the worst. */
const OFF = 1.6, WORST = 6;
/** Cells that show something else than the surface are left out, up to this share of the ring; a pixel is something else from so many steps on, with the soft pixels round it. */
const ELSE = 0.25, UNLIKE = 8, SOFT = 2;
/** Two directions that lie farther apart than this (their cosine) face each other. */
const FACING = -0.5;

/** Up and down in halves, across in thirds: light on something round bends more across. */
const formsOf = (u: number, v: number): number[] => [1, u, u * u, u * u * u, v, v * v, u * v, u * u * v];
/** Least squares; null where the cells do not tell. */
function solved(rows: readonly (readonly number[])[], values: readonly number[]): number[] | null {
  const many = rows[0]!.length, all = Array.from({ length: many }, () => new Array<number>(many + 1).fill(0));
  rows.forEach((row, n) => { for (let i = 0; i < many; i += 1) { for (let j = 0; j < many; j += 1) all[i]![j]! += row[i]! * row[j]!; all[i]![many]! += row[i]! * values[n]!; } });
  for (let i = 0; i < many; i += 1) all[i]![i]! += 1e-6 * rows.length;
  for (let i = 0; i < many; i += 1) {
    let top = i;
    for (let j = i + 1; j < many; j += 1) if (Math.abs(all[j]![i]!) > Math.abs(all[top]![i]!)) top = j;
    [all[i], all[top]] = [all[top]!, all[i]!];
    if (Math.abs(all[i]![i]!) < 1e-9) return null;
    for (let j = 0; j < many; j += 1) if (j !== i) { const by = all[j]![i]! / all[i]![i]!; for (let k = i; k <= many; k += 1) all[j]![k]! -= by * all[i]![k]!; }
  }
  return all.map((row, i) => row[many]! / row[i]!);
}

/** What lies in the ring and is not the surface: where it ends there it is a rest of the thing and goes; where it runs on it stays, and no light is taken from it.
 * What runs on at two sides that face each other, or at many places, is a line of the ground itself, and light alone does not draw those: null. */
function withRim({ data, height, width }: Pixels, roles: Uint8Array<ArrayBuffer>, far: ArrayLike<number>, ring: number, lightAt: (x: number, y: number) => number[]): Uint8Array<ArrayBuffer> | null {
  const other = new Uint8Array(roles.length), out = roles.slice();
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_KNOWN && far[p]! <= ring) { const light = lightAt(p % width, Math.floor(p / width)); if (light.some((one, k) => Math.abs(one - data[p * 4 + k]!) > UNLIKE)) other[p] = 1; }
  const soft = stepsTo((p) => other[p] === 1, width, height, SOFT + 1);
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_KNOWN && far[p]! <= ring && soft[p]! <= SOFT) other[p] = 1;
  const { components, labels } = labelComponents(other, width, height), beside = new Uint8Array(components.length + 1), runs = new Uint8Array(components.length + 1);
  other.forEach((is, p) => { if (!is) return; if (far[p]! <= 1) beside[labels[p]!] = 1; if (far[p]! >= ring) runs[labels[p]!] = 1; });
  // From the middle of the place to where each of them touches it.
  const on = components.filter(({ id }) => beside[id] && runs[id]).map(({ id }) => id), touch = new Map(on.map((id) => [id, [0, 0, 0] as [number, number, number]])), middle: [number, number, number] = [0, 0, 0];
  if (on.length > 2) return null;
  const add = (to: [number, number, number], p: number): void => { to[0] += p % width; to[1] += Math.floor(p / width); to[2] += 1; };
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) add(middle, p); else if (other[p] && far[p]! <= 1) { const to = touch.get(labels[p]!); if (to) add(to, p); }
  const ways = [...touch.values()].map(([x, y, n]) => { const u = x / n - middle[0] / middle[2], v = y / n - middle[1] / middle[2], long = Math.hypot(u, v) || 1; return [u / long, v / long] as const; });
  if (ways.length === 2 && ways[0]![0] * ways[1]![0] + ways[0]![1] * ways[1]![1] < FACING) return null;
  other.forEach((is, p) => { if (is && beside[labels[p]!]) out[p] = runs[labels[p]!] ? FILL_IGNORED : FILL_HOLE; });
  return out;
}

/** The cells that show any of the place. */
function holeCells(roles: Uint8Array, width: number, { by, high, l, t, wide }: { readonly l: number; readonly t: number; readonly by: number; readonly wide: number; readonly high: number }): Uint8Array {
  const out = new Uint8Array(wide * high);
  for (let p = roles.indexOf(FILL_HOLE); p >= 0; p = roles.indexOf(FILL_HOLE, p + 1)) { const x = Math.floor((p % width - l) / by), y = Math.floor((Math.floor(p / width) - t) / by); if (x >= 0 && y >= 0 && x < wide && y < high) out[y * wide + x] = 1; }
  return out;
}

/** The place as it is to be filled with light that goes on, its left rim with it; null where the ground is not smooth. */
export function evenHole(image: Pixels, roles: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null {
  const { data, height, width } = image;
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  if (right <= left) return null;
  const ring = Math.max(LEAST_RING, Math.round(Math.min(right - left, bottom - top) * RING)), far = stepsTo((p) => roles[p] === FILL_HOLE, width, height, ring + 1);
  // How much of the way round the place has ground beside it.
  let rim = 0, open = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (roles[y * width + x] === FILL_HOLE) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) { const u = x + dx, v = y + dy, role = u < 0 || v < 0 || u >= width || v >= height ? -1 : roles[v * width + u]; if (role !== FILL_HOLE) { rim += 1; open += Number(role === FILL_KNOWN); } }
  if (open < rim * ROUND) return null;
  const l = Math.max(0, left - ring), t = Math.max(0, top - ring), r = Math.min(width, right + ring), b = Math.min(height, bottom + ring), by = Math.max(1, Math.ceil(Math.max(r - l, b - t) / CELLS)), wide = Math.ceil((r - l) / by), high = Math.ceil((b - t) / by), sums = new Float64Array(wide * high * 4);
  for (let y = t; y < b; y += 1) for (let x = l; x < r; x += 1) { const p = y * width + x; if (roles[p] !== FILL_KNOWN || far[p]! > ring) continue; const c = (Math.floor((y - t) / by) * wide + Math.floor((x - l) / by)) * 4; for (let k = 0; k < 3; k += 1) sums[c + k]! += data[p * 4 + k]!; sums[c + 3]! += 1; }
  const known: number[] = [];
  for (let c = 0; c < wide * high; c += 1) if (sums[c * 4 + 3]! >= Math.max(1, by * by * 0.4)) known.push(c);
  if (known.length < 40) return null;
  // A table's back edge is faint in a photo with little depth, and a smooth surface nearly follows it.
  const isKnown = Uint8Array.from({ length: wide * high }, (_, c) => Number(sums[c * 4 + 3]! > 0));
  if (crossingOf({ width: wide, height: high, data: Float32Array.from({ length: wide * high * 3 }, (_, n) => sums[Math.floor(n / 3) * 4 + n % 3]! / Math.max(1, sums[Math.floor(n / 3) * 4 + 3]!)) }, holeCells(roles, width, { l, t, by, wide, high }), isKnown.map((is) => 1 - is))) return null;
  let kept = known.map((_, n) => n);
  const rows = known.map((c) => formsOf((c % wide) / wide * 2 - 1, Math.floor(c / wide) / high * 2 - 1)), values = [0, 1, 2].map((k) => known.map((c) => sums[c * 4 + k]! / sums[c * 4 + 3]!));
  const at = (row: readonly number[], by3: readonly number[]): number => row.reduce((sum, one, i) => sum + one * by3[i]!, 0);
  for (;;) {
    const found = values.map((all) => solved(kept.map((n) => rows[n]!), kept.map((n) => all[n]!)));
    if (!found.every((one) => one !== null)) return null;
    const off = kept.map((n) => found.map((by3, k) => Math.abs(values[k]![n]! - at(rows[n]!, by3)))), worst = off.map((one) => Math.max(...one)), most = worst.reduce((a, b) => Math.max(a, b), 0);
    if (most <= WORST) {
      if (found.some((_, k) => Math.sqrt(off.reduce((sum, one) => sum + one[k]! * one[k]!, 0) / off.length) > OFF)) return null;
      return kept.length === known.length ? roles : withRim(image, roles, far, ring, (x, y) => { const row = formsOf((x - l) / by / wide * 2 - 1, (y - t) / by / high * 2 - 1); return found.map((by3) => at(row, by3)); });
    }
    // The worst first: what shows something else pulls the surface to itself.
    kept = kept.filter((_, n) => worst[n]! <= Math.max(WORST, most / 2));
    if (kept.length < known.length * (1 - ELSE) || kept.length < 40) return null;
  }
}
