/**
 * Boards, grain, folds and stripes run on under a thing. A filling copies pieces of them from somewhere else, and then none of them meets
 * its own end at the rim. So where the ground on both sides is striped in one direction, each stripe is carried across from the one rim to the
 * other, and the filling keeps only what is finer than that. Ground that is not striped, as sand or a wall, stays as it was filled.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { boxOfValue } from '@/lib/pixelOps/stepsToValue';

/** So many cells across the narrow side of the place, each at least and at most so many pixels. */
const CELLS = 50, LEAST = 2, MOST = 8;
/** What lies next to the place on a line is its end there; a stripe has to be seen again in what lies behind that. In cells. */
const NEAR = 4, BEHIND = 9, SKIP = 1;
/** So many lines must have both; and so well, as a correlation, what lies behind must repeat what lies near, on the whole and at the weaker side. */
const LINES = 14, STRIPED = 0.85, WEAKER = 0.6;
/** And so well both sides must show the same stripes: folds that end, or grain that wanders, do not go across. */
const MEET = 0.5;
/** A stripe keeps its light along its length. Where that changes by more, as a step of a logarithm, light and shade lie across the ground, and they end where they end. */
const STEADY = 0.1;
/** A stripe is what stands out from so many lines around it, in shares of all; fainter than that, in steps of a logarithm, none is seen. */
const WIDE = 0.12, FAINT = 0.008;
/** Directions, in degrees: first every so many, then finer around the best. */
const EVERY = 6, FINER = 1.5;
/** The filling's own stripes are told over so many cells to each side along the line. */
const OWN = 10;
/** A piece whose light is farther off than that, as a step of a logarithm, was copied from other ground: brought to the right light it would show its noise much too strongly, so less of it stays. */
const ALIKE = 0.25;
const LOG = Float64Array.from({ length: 256 }, (_, value) => Math.log(value + 2));

/** The cells: the mean light of what is known in each (NaN where that is too little), and of what was filled. */
interface Grid { readonly wide: number; readonly high: number; readonly known: Float32Array; readonly made: Float32Array; readonly hole: Uint8Array }
/** One line through the place: where it goes in and out, in cells from the middle, and the light at both ends. */
interface Line { readonly from: number; readonly to: number; readonly ends: readonly (readonly [number, number, number] | null)[]; readonly behind: readonly (number | null)[] }

function gridOf({ data, height, width }: Pixels, filled: Uint8Array | Uint8ClampedArray, roles: Uint8Array, by: number, l: number, t: number, wide: number, high: number): Grid {
  const known = new Float32Array(wide * high * 3).fill(NaN), made = known.slice(), hole = new Uint8Array(wide * high);
  for (let j = 0, q = 0; j < high; j += 1) for (let i = 0; i < wide; i += 1, q += 1) {
    const sums = [0, 0, 0, 0, 0, 0], counts = [0, 0];
    for (let y = t + j * by, end = Math.min(height, y + by); y < end; y += 1) for (let x = l + i * by, last = Math.min(width, x + by); x < last; x += 1) {
      const p = y * width + x, role = roles[p], is = role === FILL_HOLE ? 1 : 0;
      if (!is && role !== FILL_KNOWN) continue;
      const of = is ? filled : data;
      counts[is]! += 1;
      for (let c = 0; c < 3; c += 1) sums[is * 3 + c]! += LOG[of[p * 4 + c]!]!;
    }
    if (counts[1]) hole[q] = 1;
    for (let c = 0; c < 3; c += 1) { if (counts[0]! >= by * by * 0.6 && !counts[1]) known[q * 3 + c] = sums[c]! / counts[0]!; if (counts[1]) made[q * 3 + c] = sums[3 + c]! / counts[1]!; }
  }
  return { wide, high, known, made, hole };
}
/** The three colors at a place between the cells, of those that are there; false where none is. */
function read(of: Float32Array, { high, wide }: Grid, x: number, y: number, out: Float64Array): boolean {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j;
  let share = 0;
  out.fill(0);
  for (let n = 0; n < 4; n += 1) {
    const u = i + (n % 2), v = j + (n >> 1), w = (n % 2 ? a : 1 - a) * (n > 1 ? b : 1 - b);
    if (u < 0 || v < 0 || u >= wide || v >= high || !w) continue;
    const q = (v * wide + u) * 3;
    if (Number.isNaN(of[q]!)) continue;
    share += w;
    for (let c = 0; c < 3; c += 1) out[c]! += w * of[q + c]!;
  }
  if (share < 0.4) return false;
  for (let c = 0; c < 3; c += 1) out[c]! /= share;
  return true;
}

/** All lines in this direction, one for each cell across. */
function linesAt(grid: Grid, dx: number, dy: number, reach: number): (Line | null)[] {
  const { high, hole, wide } = grid, mx = (wide - 1) / 2, my = (high - 1) / 2, color = new Float64Array(3), lines: (Line | null)[] = [];
  for (let v = -reach; v <= reach; v += 1) {
    const at = (u: number): readonly [number, number] => [mx + u * dx - v * dy, my + u * dy + v * dx], isHole = (u: number): boolean => { const [x, y] = at(u), i = Math.round(x), j = Math.round(y); return i >= 0 && j >= 0 && i < wide && j < high && hole[j * wide + i] === 1; };
    let from = -reach, to = reach;
    while (from <= reach && !isHole(from)) from += 1;
    while (to > from && !isHole(to)) to -= 1;
    if (from > reach) { lines.push(null); continue; }
    const mean = (start: number, step: number, count: number): readonly [number, number, number] | null => { let n = 0, r = 0, g = 0, b = 0; for (let k = 0; k < count; k += 1) { const [x, y] = at(start + k * step); if (read(grid.known, grid, x, y, color)) { n += 1; r += color[0]!; g += color[1]!; b += color[2]!; } } return n * 2 >= count ? [r / n, g / n, b / n] : null; };
    const gray = (one: readonly [number, number, number] | null): number | null => one && (one[0] + one[1] + one[2]) / 3;
    lines.push({ from, to, ends: [mean(from - 1 - SKIP, -1, NEAR), mean(to + 1 + SKIP, 1, NEAR)], behind: [gray(mean(from - 1 - SKIP - NEAR, -1, BEHIND)), gray(mean(to + 1 + SKIP + NEAR, 1, BEHIND))] });
  }
  return lines;
}

/** What of a row of lights stands out from those around it; null where there is none. */
function standing(row: readonly (number | null)[], room: number): (number | null)[] {
  return row.map((value, n) => { if (value === null) return null; let sum = 0, count = 0; for (let k = Math.max(0, n - room); k <= Math.min(row.length - 1, n + room); k += 1) { const other = row[k]; if (other !== null && other !== undefined) { sum += other; count += 1; } } return value - sum / count; });
}
/** How alike two rows are, as a correlation, and how much the first one varies; none where too few lines have both. */
function alike(one: readonly (number | null)[], other: readonly (number | null)[]): { readonly by: number; readonly much: number } {
  let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  one.forEach((x, at) => { const y = other[at]; if (x === null || y === null || y === undefined) return; n += 1; a += x; b += y; aa += x * x; bb += y * y; ab += x * y; });
  if (n < LINES) return { by: 0, much: 0 };
  const va = aa / n - (a / n) ** 2, vb = bb / n - (b / n) ** 2;
  return { by: va > 0 && vb > 0 ? (ab / n - (a / n) * (b / n)) / Math.sqrt(va * vb) : 0, much: Math.sqrt(Math.max(0, va)) };
}
/** How far the light behind is off that at the rim, on the whole. */
function unsteady(near: readonly (number | null)[], behind: readonly (number | null)[]): number {
  let n = 0, sum = 0;
  near.forEach((one, at) => { const other = behind[at]; if (one === null || other === null || other === undefined) return; n += 1; sum += (one - other) ** 2; });
  return n ? Math.sqrt(sum / n) : 0;
}
/** How clearly the ground is striped in the direction of these lines, and the same on both sides; 0 where it is not. */
function stripes(lines: readonly (Line | null)[]): number {
  const room = Math.max(3, Math.round(lines.filter(Boolean).length * WIDE)), [one, other] = [0, 1].map((side) => lines.map((line) => { const end = line?.ends[side]; return end ? (end[0] + end[1] + end[2]) / 3 : null; })), behind = [0, 1].map((side) => lines.map((line) => line?.behind[side] ?? null)), [a, b] = [one!, other!].map((near, side) => alike(standing(near, room), standing(behind[side]!, room)));
  if (Math.min(a!.much, b!.much) < FAINT || Math.min(a!.by, b!.by) < WEAKER || a!.by + b!.by < 2 * STRIPED || Math.max(unsteady(one!, behind[0]!), unsteady(other!, behind[1]!)) > STEADY) return 0;
  const { by } = alike(one!, other!);
  return by < MEET ? 0 : by + (a!.by + b!.by) / 2;
}

/** Changes `filled`, pixels as large as `image`, inside of the hole. `image`: the photo it was filled from. Whether there were stripes to carry on. */
export function alongGrain(image: Pixels, filled: Uint8Array | Uint8ClampedArray, roles: Uint8Array): boolean {
  const { height, width } = image, box = boxOfValue(roles, FILL_HOLE, width);
  if (!box) return false;
  const [left, top, right, bottom] = box, by = Math.min(MOST, Math.max(LEAST, Math.round(Math.min(right - left, bottom - top) / CELLS))), room = (NEAR + BEHIND + SKIP + 2) * by, l = Math.max(0, left - room), t = Math.max(0, top - room), wide = Math.ceil((Math.min(width, right + room) - l) / by), high = Math.ceil((Math.min(height, bottom + room) - t) / by);
  const grid = gridOf(image, filled, roles, by, l, t, wide, high), reach = Math.ceil(Math.hypot(wide, high) / 2);
  let best = { clear: 0, degrees: 0 };
  const look = (degrees: number): void => { const a = degrees * Math.PI / 180, clear = stripes(linesAt(grid, Math.cos(a), Math.sin(a), reach)); if (clear > best.clear) best = { clear, degrees }; };
  for (let degrees = 0; degrees < 180; degrees += EVERY) look(degrees);
  if (!best.clear) return false;
  for (const middle = best.degrees, off = [-3, -2, -1, 1, 2, 3]; off.length;) look(middle + off.pop()! * FINER);
  const angle = best.degrees * Math.PI / 180, dx = Math.cos(angle), dy = Math.sin(angle), lines = linesAt(grid, dx, dy, reach), long = 2 * reach + 1, change = new Float32Array(long * lines.length * 3).fill(NaN), wanted = change.slice(), mx = (wide - 1) / 2, my = (high - 1) / 2, color = new Float64Array(3);
  lines.forEach((line, row) => {
    if (!line || !(line.ends[0] || line.ends[1])) return;
    const v = row - reach, [one, other] = line.ends, count = line.to - line.from + 1, sums = new Float64Array((count + 1) * 4);
    for (let n = 0; n < count; n += 1) { const u = line.from + n, is = read(grid.made, grid, mx + u * dx - v * dy, my + u * dy + v * dx, color); for (let c = 0; c < 3; c += 1) sums[(n + 1) * 4 + c] = sums[n * 4 + c]! + (is ? color[c]! : 0); sums[(n + 1) * 4 + 3] = sums[n * 4 + 3]! + Number(is); }
    for (let n = 0; n < count; n += 1) {
      const first = Math.max(0, n - OWN) * 4, last = Math.min(count, n + OWN + 1) * 4, many = sums[last + 3]! - sums[first + 3]!, share = (n + 0.5) / count;
      if (many) for (let c = 0, to = (row * long + line.from + n + reach) * 3; c < 3; c += 1) { wanted[to + c] = (one ? one[c]! : other![c]!) * (1 - share) + (other ? other[c]! : one![c]!) * share; change[to + c] = wanted[to + c]! - (sums[last + c]! - sums[first + c]!) / many; }
    }
  });
  for (let y = top; y < bottom; y += 1) for (let x = left, p = y * width + left; x < right; x += 1, p += 1) {
    if (roles[p] !== FILL_HOLE) continue;
    const i = (x - l + 0.5) / by - 0.5 - mx, j = (y - t + 0.5) / by - 0.5 - my, u = i * dx + j * dy + reach, v = j * dx - i * dy + reach, u0 = Math.floor(u), v0 = Math.floor(v), a = u - u0, b = v - v0;
    const now = [0, 0, 0], meant = [0, 0, 0];
    let share = 0;
    for (let n = 0; n < 4; n += 1) { const q = ((v0 + (n >> 1)) * long + u0 + (n % 2)) * 3, w = (n % 2 ? a : 1 - a) * (n > 1 ? b : 1 - b); if (Number.isNaN(change[q] ?? NaN)) continue; share += w; for (let c = 0; c < 3; c += 1) { now[c]! += w * change[q + c]!; meant[c]! += w * wanted[q + c]!; } }
    if (!share) continue;
    for (let c = 0; c < 3; c += 1) { const by = now[c]! / share, light = meant[c]! / share, fine = LOG[filled[p * 4 + c]!]! + by - light; filled[p * 4 + c] = Math.exp(light + fine * Math.min(1, ALIKE / Math.max(ALIKE, Math.abs(by)))) - 2; }
  }
  return true;
}
