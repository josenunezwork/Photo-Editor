/**
 * Whether a place lies on a smooth surface: a glaze, a wall, a sheet of paper. There is nothing beside it that could be copied into
 * it, only light that goes on; pieces of the surroundings laid into it show there as blocks. A place drawn by eye often ends a
 * little too early: the rim that is left of the thing would run into the filling, so it goes, too.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { crossingOf } from '@/lib/automation/programBox/kit/crossed';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { boxOfValue, stepsToValue } from '@/lib/pixelOps/stepsToValue';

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

/** The part of the photo that is looked at: the place with its ring. `own`: its roles; `far`: steps to the place. */
interface Part { readonly l: number; readonly t: number; readonly wide: number; readonly high: number; readonly own: Uint8Array; readonly far: Uint16Array; readonly ring: number }

/** What lies in the ring and is not the surface: where it ends there it is a rest of the thing and goes; where it runs on it stays, and no light is taken from it.
 * What runs on at two sides that face each other, or at many places, is a line of the ground itself, and light alone does not draw those: null. */
function withRim({ width }: Pixels, roles: Uint8Array<ArrayBuffer>, { far, high, l, own, ring, t, wide }: Part, isSurface: (x: number, y: number, from: number) => boolean): Uint8Array<ArrayBuffer> | null {
  const other = new Uint8Array(own.length), out = roles.slice();
  for (let y = 0, q = 0; y < high; y += 1) for (let x = 0, p = (y + t) * width + l; x < wide; x += 1, p += 1, q += 1) if (own[q] === FILL_KNOWN && far[q]! <= ring && !isSurface(x, y, p * 4)) other[q] = 1;
  const soft = stepsToValue(other, 1, wide, high, SOFT + 1);
  for (let q = 0; q < own.length; q += 1) if (own[q] === FILL_KNOWN && far[q]! <= ring && soft[q]! <= SOFT) other[q] = 1;
  const { components, labels } = labelComponents(other, wide, high), beside = new Uint8Array(components.length + 1), runs = new Uint8Array(components.length + 1);
  for (let q = 0; q < own.length; q += 1) if (other[q]) { if (far[q]! <= 1) beside[labels[q]!] = 1; if (far[q]! >= ring) runs[labels[q]!] = 1; }
  // From the middle of the place to where each of them touches it.
  const on = components.filter(({ id }) => beside[id] && runs[id]).map(({ id }) => id), touch = new Map(on.map((id) => [id, [0, 0, 0] as [number, number, number]])), middle: [number, number, number] = [0, 0, 0];
  if (on.length > 2) return null;
  const add = (to: [number, number, number], q: number): void => { to[0] += q % wide; to[1] += Math.floor(q / wide); to[2] += 1; };
  for (let q = 0; q < own.length; q += 1) if (own[q] === FILL_HOLE) add(middle, q); else if (other[q] && far[q]! <= 1) { const to = touch.get(labels[q]!); if (to) add(to, q); }
  const ways = [...touch.values()].map(([x, y, n]) => { const u = x / n - middle[0] / middle[2], v = y / n - middle[1] / middle[2], long = Math.hypot(u, v) || 1; return [u / long, v / long] as const; });
  if (ways.length === 2 && ways[0]![0] * ways[1]![0] + ways[0]![1] * ways[1]![1] < FACING) return null;
  for (let y = 0, q = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, q += 1) if (other[q] && beside[labels[q]!]) out[(y + t) * width + x + l] = runs[labels[q]!] ? FILL_IGNORED : FILL_HOLE;
  return out;
}

/** The place as it is to be filled with light that goes on, its left rim with it; null where the ground is not smooth. */
export function evenHole(image: Pixels, roles: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null {
  const { data, height, width } = image, box = boxOfValue(roles, FILL_HOLE, width);
  if (!box) return null;
  const [left, top, right, bottom] = box, ring = Math.max(LEAST_RING, Math.round(Math.min(right - left, bottom - top) * RING));
  // How much of the way round the place has ground beside it.
  let rim = 0, open = 0;
  const count = (role: number | undefined): void => { if (role !== FILL_HOLE) { rim += 1; if (role === FILL_KNOWN) open += 1; } };
  for (let y = top; y < bottom; y += 1) for (let x = left, p = y * width + left; x < right; x += 1, p += 1) if (roles[p] === FILL_HOLE && !(x > 0 && x < width - 1 && y > 0 && y < height - 1 && roles[p - 1] === FILL_HOLE && roles[p + 1] === FILL_HOLE && roles[p - width] === FILL_HOLE && roles[p + width] === FILL_HOLE)) { count(x > 0 ? roles[p - 1] : -1); count(x < width - 1 ? roles[p + 1] : -1); count(y > 0 ? roles[p - width] : -1); count(y < height - 1 ? roles[p + width] : -1); }
  if (open < rim * ROUND) return null;
  const l = Math.max(0, left - ring), t = Math.max(0, top - ring), r = Math.min(width, right + ring), b = Math.min(height, bottom + ring), across = r - l, by = Math.max(1, Math.ceil(Math.max(across, b - t) / CELLS)), wide = Math.ceil(across / by), high = Math.ceil((b - t) / by), sums = new Float64Array(wide * high * 4), own = new Uint8Array(across * (b - t)), gone = new Uint8Array(wide * high);
  for (let y = t; y < b; y += 1) own.set(roles.subarray(y * width + l, y * width + r), (y - t) * across);
  const far = stepsToValue(own, FILL_HOLE, across, b - t, ring + 1);
  for (let y = t, q = 0; y < b; y += 1) for (let x = l, p = (y * width + l) * 4, c = Math.floor((y - t) / by) * wide * 4, n = 0; x < r; x += 1, p += 4, q += 1) {
    if (own[q] === FILL_HOLE) gone[c / 4] = 1; else if (own[q] === FILL_KNOWN && far[q]! <= ring) { sums[c]! += data[p]!; sums[c + 1]! += data[p + 1]!; sums[c + 2]! += data[p + 2]!; sums[c + 3]! += 1; }
    n += 1; if (n === by) { n = 0; c += 4; }
  }
  const known: number[] = [];
  for (let c = 0; c < wide * high; c += 1) if (sums[c * 4 + 3]! >= Math.max(1, by * by * 0.4)) known.push(c);
  if (known.length < 40) return null;
  // A table's back edge is faint in a photo with little depth, and a smooth surface nearly follows it.
  const isKnown = Uint8Array.from({ length: wide * high }, (_, c) => Number(sums[c * 4 + 3]! > 0));
  if (crossingOf({ width: wide, height: high, data: Float32Array.from({ length: wide * high * 3 }, (_, n) => sums[Math.floor(n / 3) * 4 + n % 3]! / Math.max(1, sums[Math.floor(n / 3) * 4 + 3]!)) }, gone, isKnown.map((is) => 1 - is))) return null;
  let kept = known.map((_, n) => n);
  const rows = known.map((c) => formsOf((c % wide) / wide * 2 - 1, Math.floor(c / wide) / high * 2 - 1)), values = [0, 1, 2].map((k) => known.map((c) => sums[c * 4 + k]! / sums[c * 4 + 3]!));
  const at = (row: readonly number[], by3: readonly number[]): number => { let sum = 0; for (let i = 0; i < row.length; i += 1) sum += row[i]! * by3[i]!; return sum; };
  for (;;) {
    const found = values.map((all) => solved(kept.map((n) => rows[n]!), kept.map((n) => all[n]!)));
    if (!found.every((one) => one !== null)) return null;
    const off = kept.map((n) => found.map((by3, k) => Math.abs(values[k]![n]! - at(rows[n]!, by3)))), worst = off.map((one) => Math.max(...one)), most = worst.reduce((a, b) => Math.max(a, b), 0);
    if (most <= WORST) {
      if (found.some((_, k) => Math.sqrt(off.reduce((sum, one) => sum + one[k]! * one[k]!, 0) / off.length) > OFF)) return null;
      const isSurface = (x: number, y: number, from: number): boolean => {
        const u = x / by / wide * 2 - 1, v = y / by / high * 2 - 1;
        for (let k = 0; k < 3; k += 1) { const one = found[k]!; if (Math.abs(one[0]! + u * one[1]! + u * u * one[2]! + u * u * u * one[3]! + v * one[4]! + v * v * one[5]! + u * v * one[6]! + u * u * v * one[7]! - data[from + k]!) > UNLIKE) return false; }
        return true;
      };
      return kept.length === known.length ? roles : withRim(image, roles, { l, t, wide: across, high: b - t, own, far, ring }, isSurface);
    }
    // The worst first: what shows something else pulls the surface to itself.
    kept = kept.filter((_, n) => worst[n]! <= Math.max(WORST, most / 2));
    if (kept.length < known.length * (1 - ELSE) || kept.length < 40) return null;
  }
}
