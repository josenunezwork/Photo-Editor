/**
 * Whether a place lies on a smooth surface: a glaze, a wall, a sheet of paper. There is nothing beside it that could be copied into
 * it, only light that goes on; pieces of the surroundings laid into it show there as blocks.
 */
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';

/** The light is reckoned on so many cells at the long side of the place; the ring around it is as wide as this share of its short side. */
const CELLS = 72, RING = 0.16, LEAST_RING = 8;
/** The ring must lie around so much of the place, or its light is guessed and not carried. */
const ROUND = 0.9;
/** In steps of 255: so far a cell of the ring may lie from a smooth surface, on the whole and at the worst. */
const OFF = 1.6, WORST = 6;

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

export function isEven(image: Pixels, roles: Uint8Array): boolean {
  const { data, height, width } = image;
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  if (right <= left) return false;
  const ring = Math.max(LEAST_RING, Math.round(Math.min(right - left, bottom - top) * RING)), far = stepsTo((p) => roles[p] === FILL_HOLE, width, height, ring + 1);
  // How much of the way round the place has ground beside it.
  let rim = 0, open = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (roles[y * width + x] === FILL_HOLE) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) { const u = x + dx, v = y + dy, role = u < 0 || v < 0 || u >= width || v >= height ? -1 : roles[v * width + u]; if (role !== FILL_HOLE) { rim += 1; open += Number(role === FILL_KNOWN); } }
  if (open < rim * ROUND) return false;
  const l = Math.max(0, left - ring), t = Math.max(0, top - ring), r = Math.min(width, right + ring), b = Math.min(height, bottom + ring), by = Math.max(1, Math.ceil(Math.max(r - l, b - t) / CELLS)), wide = Math.ceil((r - l) / by), high = Math.ceil((b - t) / by), sums = new Float64Array(wide * high * 4);
  for (let y = t; y < b; y += 1) for (let x = l; x < r; x += 1) { const p = y * width + x; if (roles[p] !== FILL_KNOWN || far[p]! > ring) continue; const c = (Math.floor((y - t) / by) * wide + Math.floor((x - l) / by)) * 4; for (let k = 0; k < 3; k += 1) sums[c + k]! += data[p * 4 + k]!; sums[c + 3]! += 1; }
  const known: number[] = [];
  for (let c = 0; c < wide * high; c += 1) if (sums[c * 4 + 3]! >= Math.max(1, by * by * 0.4)) known.push(c);
  if (known.length < 40) return false;
  const rows = known.map((c) => formsOf((c % wide) / wide * 2 - 1, Math.floor(c / wide) / high * 2 - 1));
  for (let k = 0; k < 3; k += 1) {
    const values = known.map((c) => sums[c * 4 + k]! / sums[c * 4 + 3]!), by3 = solved(rows, values);
    if (!by3) return false;
    const off = rows.map((row, n) => Math.abs(values[n]! - row.reduce((sum, one, i) => sum + one * by3[i]!, 0)));
    if (Math.sqrt(off.reduce((sum, one) => sum + one * one, 0) / off.length) > OFF || off.some((one) => one > WORST)) return false;
  }
  return true;
}
