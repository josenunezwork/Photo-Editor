/**
 * Like things in rows and columns, also seen from the side: doors, drawers, windows, tiles, cards. A person or a model reads the
 * outer corners and the counts off a small picture; here the cells are laid on each other until they lie as one. The middle value of all
 * of them, place by place, shows what repeats and leaves out what stands in only one of them, so a full shelf counts like an empty one.
 */
import type { Part } from './partOf';
import { blankPicture, checkedPicture, cut, type Box, type Picture } from './pictures';

type Point = readonly [x: number, y: number];
export interface Cell extends Box {
  /** Row by row from the upper left, from 1. */ readonly number: number; readonly column: number; readonly row: number;
  readonly width: number; readonly height: number; readonly box: Box;
  /** Upper left, upper right, lower right, lower left. */ readonly place: readonly Point[];
}
export interface Grid {
  readonly cells: readonly Cell[];
  /** The same spot in every cell, read off one of them. */ same(spot: readonly Point[]): Cell[];
  /** These as one cut thing, open where `without` lies. */ cut(cells: Cell | readonly Cell[], how?: { readonly without?: Cell | readonly Cell[] }): Part;
}

/** x and y of a point from columns and rows: eight numbers, with the view from the side in the last two. */
type View = readonly number[];
const at = (v: View, x: number, y: number): Point => { const w = v[6]! * x + v[7]! * y + 1; return [(v[0]! * x + v[1]! * y + v[2]!) / w, (v[3]! * x + v[4]! * y + v[5]!) / w]; };
const far = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const lumaOf = (data: Uint8ClampedArray, n: number): number => data[n * 4]! * 0.3 + data[n * 4 + 1]! * 0.59 + data[n * 4 + 2]! * 0.11;

/** The view that lays `from` on `to`, as near as one view can. */
function fitted(from: readonly Point[], to: readonly Point[], weights: readonly number[]): View {
  const size = 8, m = Array.from({ length: size }, () => new Float64Array(size + 1));
  from.forEach(([x, y], n) => {
    const [u, v] = to[n]!, weight = weights[n]!;
    for (const [row, value] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]] as const) for (let i = 0; i < size; i += 1) { for (let j = 0; j < size; j += 1) m[i]![j]! += weight * row[i]! * row[j]!; m[i]![size]! += weight * row[i]! * value; }
  });
  for (let i = 0; i < size; i += 1) {
    const best = m.slice(i).reduce((most, row, n) => (Math.abs(row[i]!) > Math.abs(m[most]![i]!) ? i + n : most), i);
    [m[i], m[best]] = [m[best]!, m[i]!];
    for (let row = 0; row < size; row += 1) if (row !== i) { const by = m[row]![i]! / m[i]![i]!; for (let j = i; j <= size; j += 1) m[row]![j]! -= by * m[i]![j]!; }
  }
  return m.map((row, i) => row[size]! / row[i]!);
}
/** From a point of the photo back to columns and rows. */
function back(view: View): View {
  const [a, b, c, d, e, f, g, h] = view as [number, number, number, number, number, number, number, number];
  return [e - f * h, c * h - b, b * f - c * e, f * g - d, a - c * g, c * d - a * f, d * h - e * g, b * g - a * h].map((value) => value / (a * e - b * d));
}
/** The same view, begun u columns and v rows further on. */
const further = (m: View, u: number, v: number): View => { const w = m[6]! * u + m[7]! * v + 1; return [m[0]!, m[1]!, m[0]! * u + m[1]! * v + m[2]!, m[3]!, m[4]!, m[3]! * u + m[4]! * v + m[5]!, m[6]!, m[7]!].map((value) => value / w); };
const cornersOf = (columns: number, rows: number): readonly Point[] => [[0, 0], [columns, 0], [columns, rows], [0, rows]];

/** A cell is compared at this size at most, with a rim of so much of its shorter side to be moved in. */
const EDGE = 90, RIM = 0.22;
/** From this share of the usual likeness on a cell has a say in where the others lie. */
const HAS_SAY = 0.7;
/** Less alike than this nothing repeats; another count that fits better by this much is the right one. */
const LEAST_LIKE = 0.3, BETTER = 0.03;
/** The corners may lie so far inside of the things or outside of them, in cells; and so much of a cell may be a gap. */
const INSIDE = 0.35, OUTSIDE = 0.65, MOST_GAP = 0.3;
/** Corners this near to the edge of the photo only say that the things go on there, not where one begins: shares of the photo. */
const AT_EDGE = 0.015;
interface Size { readonly wide: number; readonly high: number; readonly pad: number }

/** The steps of light in one cell and its rim, seen from the front; -1 beyond the photo. */
function stepsOf({ data, height, width }: Picture, view: View, column: number, row: number, { high, pad, wide }: Size): Float32Array {
  const W = wide + pad * 2, H = high + pad * 2, light = new Float32Array((W + 1) * (H + 1)), out = new Float32Array(W * H);
  for (let y = 0; y <= H; y += 1) for (let x = 0; x <= W; x += 1) {
    const [px, py] = at(view, column + (x - pad) / wide, row + (y - pad) / high), l = Math.floor(px - 0.5), t = Math.floor(py - 0.5), fx = px - 0.5 - l, fy = py - 0.5 - t, n = t * width + l;
    light[y * (W + 1) + x] = l < 0 || t < 0 || l + 1 >= width || t + 1 >= height ? -1 : Math.sqrt((lumaOf(data, n) * (1 - fx) + lumaOf(data, n + 1) * fx) * (1 - fy) + (lumaOf(data, n + width) * (1 - fx) + lumaOf(data, n + width + 1) * fx) * fy);
  }
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const n = y * (W + 1) + x, a = light[n]!, b = light[n + 1]!, c = light[n + W + 1]!; out[y * W + x] = a < 0 || b < 0 || c < 0 ? -1 : Math.min(1.6, Math.hypot(b - a, c - a)); }
  return out;
}
/** How well a cell lies on the usual one when it is moved by x and y: 1 is the same. */
function likeness(one: Float32Array, usual: Float32Array, { high, pad, wide }: Size, x: number, y: number): number {
  const W = wide + pad * 2; let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let v = pad; v < pad + high; v += 1) for (let u = pad; u < pad + wide; u += 1) { const p = usual[v * W + u]!, q = one[(v + y) * W + u + x]!; if (p < 0 || q < 0) continue; n += 1; a += p; b += q; aa += p * p; bb += q * q; ab += p * q; }
  const own = aa / n - (a / n) ** 2, other = bb / n - (b / n) ** 2;
  return n < wide * high * 0.35 ? -1 : own < 1e-6 || other < 1e-6 ? 0 : (ab / n - a * b / n / n) / Math.sqrt(own * other);
}

/** Across and down: does the photo cut off what lies at the first side, and at the last? */
type Cuts = readonly [across: readonly [boolean, boolean], down: readonly [boolean, boolean]];
function cutsOf({ height, width }: Picture, corners: readonly Point[]): Cuts {
  const all = (which: readonly number[], isThere: (point: Point) => boolean): boolean => which.every((n) => isThere(corners[n]!));
  return [[all([0, 3], ([x]) => x < width * AT_EDGE), all([1, 2], ([x]) => x > width * (1 - AT_EDGE))], [all([0, 1], ([, y]) => y < height * AT_EDGE), all([2, 3], ([, y]) => y > height * (1 - AT_EDGE))]];
}

interface Laid { readonly view: View; readonly likes: readonly number[]; readonly like: number; /** How many columns and rows lie between the given corners. */ readonly room: Point; /** Where a column or a row lies beside its place in even steps. */ readonly byColumn: readonly number[]; readonly byRow: readonly number[] }
function laid(photo: Picture, corners: readonly Point[], columns: number, rows: number, begin?: View): Laid {
  const [a, b, c, d] = corners as readonly [Point, Point, Point, Point], realWide = (far(a, b) + far(d, c)) / 2 / columns, realHigh = (far(a, d) + far(b, c)) / 2 / rows, scale = Math.min(1.5, EDGE / Math.max(realWide, realHigh)), cuts = cutsOf(photo, corners);
  const wide = Math.max(12, Math.round(realWide * scale)), high = Math.max(12, Math.round(realHigh * scale)), pad = Math.round(Math.min(wide, high) * RIM), size: Size = { wide, high, pad };
  const spots = Array.from({ length: rows * columns }, (_, n) => [n % columns, Math.floor(n / columns)] as const);
  let view = begin ?? fitted(cornersOf(columns, rows), corners, [1, 1, 1, 1]), room: Point = [columns, rows], likes: number[] = [], moves: Point[] = [];
  const hasSay = (n: number): boolean => likes[n]! >= Math.max(0.2, median(likes) * HAS_SAY);
  for (let round = 0; round < 6; round += 1) {
    const all = spots.map(([column, row]) => stepsOf(photo, view, column, row, size)), usual = new Float32Array(all[0]!.length);
    for (let n = 0; n < usual.length; n += 1) { const some = all.map((one) => one[n]!).filter((value) => value >= 0); usual[n] = some.length < Math.max(2, all.length * 0.3) ? -1 : median(some); }
    likes = []; moves = [];
    const reach = round < 2 ? pad : Math.max(3, pad >> 1);
    for (const one of all) {
      let best = -1, x = 0, y = 0;
      const look = (u: number, v: number): void => { const like = likeness(one, usual, size, u, v) - 0.0015 * Math.hypot(u, v); if (like > best) { best = like; x = u; y = v; } };
      for (let v = -reach; v <= reach; v += 2) for (let u = -reach; u <= reach; u += 2) look(u, v);
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) if (Math.max(Math.abs(u), Math.abs(v)) <= pad) look(u, v);
      likes.push(Math.max(0, best)); moves.push([x / wide, y / high]);
    }
    const from: Point[] = [], to: Point[] = [], weights: number[] = [];
    spots.forEach(([column, row], n) => { if (hasSay(n)) for (const [u, v] of cornersOf(1, 1)) { from.push([column + u, row + v]); to.push(at(view, column + u + moves[n]![0], row + v + moves[n]![1])); weights.push(likes[n]! ** 2); } });
    if (from.length < 8) break;
    // Alike is alike wherever a cell begins: only the given corners say where that is.
    const next = fitted(from, to, weights), there = back(next), ends = cornersOf(columns, rows), given = corners.map((one) => at(there, one[0], one[1])) as [Point, Point, Point, Point], off = given.map(([x, y], n) => [x - ends[n]![0], y - ends[n]![1]] as const);
    const shift = (key: 0 | 1, first: readonly number[], last: readonly number[]): number => { const [isCutFirst, isCutLast] = cuts[key], sure = isCutFirst === isCutLast ? [...first, ...last] : isCutFirst ? last : first; return sure.reduce((sum, n) => sum + off[n]![key] / sure.length, 0); };
    const now = further(next, shift(0, [0, 3], [1, 2]), shift(1, [0, 1], [3, 2])), moved = Math.max(...ends.map(([x, y]) => far(at(now, x, y), at(view, x, y))));
    view = now; room = [(given[1][0] + given[2][0] - given[0][0] - given[3][0]) / 2, (given[2][1] + given[3][1] - given[0][1] - given[1][1]) / 2];
    if (moved < 0.3) break;
  }
  const lineOf = (count: number, key: 0 | 1): number[] => Array.from({ length: count }, (_, line) => { const some = moves.filter((__, n) => spots[n]![key] === line && hasSay(n)).map((move) => move[key]); return some.length < 2 ? 0 : median(some); });
  return { view, room, likes, like: median(likes), byColumn: lineOf(columns, 0), byRow: lineOf(rows, 1) };
}

/** All of them are drawn this large to be counted. What comes back only once says so much less than what comes back again and again. */
const COUNTED = 480, ONCE = 0.3;
/** How many the picture itself speaks for, across and down: the step after which it looks like itself again. */
function countedIn({ data, height, width }: Picture, corners: readonly Point[]): readonly [columns: number, rows: number] {
  const [a, b, c, d] = corners as readonly [Point, Point, Point, Point], realWide = (far(a, b) + far(d, c)) / 2, realHigh = (far(a, d) + far(b, c)) / 2, scale = Math.min(1, COUNTED / Math.max(realWide, realHigh)), wide = Math.round(realWide * scale), high = Math.round(realHigh * scale), view = fitted(cornersOf(wide, high), corners, [1, 1, 1, 1]);
  const light = Float32Array.from({ length: wide * high }, (_, n) => { const [x, y] = at(view, n % wide + 0.5, Math.floor(n / wide) + 0.5), l = Math.floor(x), t = Math.floor(y); return l < 0 || t < 0 || l >= width || t >= height ? -1 : Math.sqrt(lumaOf(data, t * width + l)); });
  const along = (size: number, others: number, next: number, line: number): number => {
    // Only the steps across this way: a line that runs along it is the same after any step.
    const blur = Math.max(1, Math.round(size / 160)), steps = new Float32Array(size * others), last = Math.floor(size * 0.72);
    for (let o = 0; o < others; o += 1) {
      const own = Array.from({ length: size - 1 }, (_, i) => { const p = light[o * line + i * next]!, q = light[o * line + (i + 1) * next]!; return p < 0 || q < 0 ? 0 : Math.min(1.2, Math.abs(q - p)); });
      for (let i = 0; i < size; i += 1) for (let j = Math.max(0, i - blur); j <= Math.min(size - 2, i + blur); j += 1) steps[o * size + i] = steps[o * size + i]! + own[j]!;
    }
    const alike = Array.from({ length: last + 1 }, (_, lag) => { let p = 0, q = 0, pp = 0, qq = 0, pq = 0; const n = others * (size - lag); for (let o = 0; o < others; o += 1) for (let i = o * size; i < (o + 1) * size - lag; i += 1) { const one = steps[i]!, other = steps[i + lag]!; p += one; q += other; pp += one * one; qq += other * other; pq += one * other; } return (pq / n - p * q / n / n) / Math.sqrt(Math.max(1e-9, (pp / n - (p / n) ** 2) * (qq / n - (q / n) ** 2))); });
    const near = (lag: number): number => Math.max(...alike.slice(Math.max(0, Math.round(lag) - 2), Math.round(lag) + 3)), mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
    const worth = (lag: number): number => { const times = Array.from({ length: Math.min(6, Math.floor(last / lag)) }, (_, n) => n + 1); return (mean(times.map((n) => near(n * lag))) - mean(times.map((n) => alike[Math.round((n - 0.5) * lag)]!))) * (1 - ONCE / times.length); };
    const peaks = alike.flatMap((value, lag) => (lag >= Math.max(4, size / 40) && lag < last && alike.slice(lag - 4, lag + 5).every((one) => one <= value) ? [[Math.round(size / lag), worth(lag)]] : [])) as [number, number][];
    return peaks.reduce((best, peak) => (peak[1] > best[1] ? peak : best), [1, 0])[0];
  };
  return [along(wide, high, 1, wide), along(high, wide, wide, 1)];
}
/** Every pixel that a cell lies on, with its share. */
function over({ height, width }: Picture, { bottom, left, place, right, top }: Cell, tell: (n: number, share: number) => void): void {
  const turned = Math.sign(place.reduce((sum, [x, y], n) => { const [u, v] = place[(n + 1) % place.length]!; return sum + x * v - u * y; }, 0));
  const sides = place.map(([x, y], n) => { const [u, v] = place[(n + 1) % place.length]!, long = Math.max(1e-6, Math.hypot(u - x, v - y)); return [-(v - y) / long * turned, (u - x) / long * turned, x, y] as const; });
  for (let y = Math.max(0, top - 1); y < Math.min(height, bottom + 1); y += 1) for (let x = Math.max(0, left - 1); x < Math.min(width, right + 1); x += 1) {
    const share = Math.min(1, ...sides.map(([nx, ny, px, py]) => (x + 0.5 - px) * nx + (y + 0.5 - py) * ny + 0.5));
    if (share > 0) tell(y * width + x, share);
  }
}

/** The usual cell is drawn this large at most, with so much of its neighbors around it. */
const DRAWN = 240, AROUND = 0.16;
/** What was read off by eye may lie so far from the line it means, in shares of a cell: a corner of all of them, and a side of a spot. */
const OFF = 0.12, SPOT_OFF = 0.2;

export function gridOf(given: Picture, corners: readonly Point[], columns: number, rows: number): Grid {
  const photo = checkedPicture(given), counts = [columns, rows] as const, cuts = cutsOf(photo, corners), isCut = cuts.map(([first, last]) => first || last);
  let found = laid(photo, corners, columns, rows);
  const fits = ([c, r]: readonly [number, number], least: number): boolean => c > 0 && r > 0 && (c !== columns || r !== rows) && c * r > 1 && laid(photo, corners, c, r).like >= least;
  const isNear = ({ room }: Laid, key: 0 | 1): boolean => { const extra = room[key] - counts[key]; return extra >= (isCut[key] ? -1 : -INSIDE) && extra <= (isCut[key] ? 1 : OUTSIDE); };
  let right: readonly [number, number] | undefined;
  if (found.like >= LEAST_LIKE && columns * rows > 3) for (const key of [0, 1] as const) for (const more of [1, -1]) {
    const other = [columns + (key ? 0 : more), rows + (key ? more : 0)] as const;
    if (right || counts[key] < 2) continue;
    const beside = laid(photo, corners, ...other);
    if (beside.like <= found.like + BETTER) continue;
    // The step is now known. Corners that lie rough, or where the photo cuts things off, may still mean the given count at that step.
    const [isCutFirst, isCutLast] = cuts[key], start = isCutFirst === isCutLast ? more / 2 : isCutFirst ? more : 0, again = laid(photo, corners, columns, rows, further(beside.view, key ? 0 : start, key ? start : 0));
    if (again.like > found.like && isNear(again, key)) found = again; else right = other;
  }
  if (right || found.like < LEAST_LIKE) right = [countedIn(photo, corners)].find((one) => fits(one, Math.max(LEAST_LIKE, found.like))) ?? right;
  if (right) throw new Error(`gridOf: between these four corners there are ${right[0].toString()} across and ${right[1].toString()} down, not ${columns.toString()} and ${rows.toString()}. Look at them once more, count, and give the outer corners of just those.`);
  if (found.like < LEAST_LIKE) throw new Error('gridOf: nothing repeats like that between these four corners. It is for things of one kind, one like the other, in straight rows; give the outer corners of all of them: upper left, upper right, lower right, lower left.');
  const extra = counts.map((count, key) => found.room[key]! - count);
  for (const key of [0, 1] as const) if (!isNear(found, key)) throw new Error(`gridOf: these four corners take in ${found.room[key].toFixed(1)} ${key ? 'down' : 'across'}, not ${counts[key].toString()}. Give the outer corners of just the ${counts[key].toString()}, or count one more, also one that the edge of the photo cuts off.`);
  const { byColumn, byRow, likes } = found, spots = likes.map((like, n) => ({ column: n % columns, row: Math.floor(n / columns), like })), sure = spots.filter(({ like }) => like >= found.like * HAS_SAY), size = Math.max(...corners.map((one, n) => far(one, corners[(n + 1) % 4]!) / (n % 2 ? rows : columns)));
  let view = found.view;
  const on = ({ column, row }: { readonly column: number; readonly row: number }, u: number, v: number): Point => at(view, column + byColumn[column]! + u, row + byRow[row]! + v);
  // What repeats, in light alone: the lines a side can lie on.
  const side = Math.max(24, Math.min(DRAWN, Math.round(size))), full = Math.round(side * (1 + AROUND * 2)), usual = new Float32Array(full * full);
  for (let y = 0; y < full; y += 1) for (let x = 0; x < full; x += 1) usual[y * full + x] = Math.sqrt(median(sure.flatMap((spot) => { const [px, py] = on(spot, (x + 0.5) / side - AROUND, (y + 0.5) / side - AROUND), l = Math.floor(px), t = Math.floor(py); return l < 0 || t < 0 || l >= photo.width || t >= photo.height ? [] : [lumaOf(photo.data, t * photo.width + l)]; })));
  /** Where a cell begins on that drawing. */
  let begins: Point = [0, 0];
  /** How far the nearest line that runs along all of a side lies from where it was read. */
  const lineBy = (isUpright: boolean, read: number, from: number, to: number, [before, after]: readonly [number, number]): number => {
    const first = -Math.round(before * side), last = Math.round(after * side), farthest = Math.max(1, -first, last), begin = Math.round((AROUND + begins[isUpright ? 1 : 0] + from + (to - from) * 0.15) * side), many = Math.max(3, Math.round((to - from) * 0.7 * side));
    const stepAt = (x: number): number => { if (x < 1 || x >= full - 1) return 0; const some = Array.from({ length: many }, (_, n) => { const y = Math.min(full - 1, Math.max(0, begin + n)); return Math.abs(isUpright ? usual[y * full + x + 1]! - usual[y * full + x]! : usual[(x + 1) * full + y]! - usual[x * full + y]!); }).sort((p, q) => p - q); return some[Math.floor(some.length * 0.3)]!; };
    const nearness = (n: number): number => 1 - Math.abs(n + first) / farthest * 0.9;
    const steps = Array.from({ length: last - first + 1 }, (_, n) => stepAt(Math.round((AROUND + begins[isUpright ? 0 : 1] + read) * side) - 1 + n + first)), best = steps.reduce((most, step, n) => (step * nearness(n) > steps[most]! * nearness(most) ? n : most), -first);
    return steps[best]! > Math.max(0.12, median(steps) * 2.5) ? (best + first) / side : 0;
  };
  // The corners are those of the first and the last thing, so what is missing to full steps is the gap between two of them.
  const [across, down] = ([0, 1] as const).map((key) => {
    // Corners that lie well outside of the things leave open where the first one begins.
    const half = isCut[key] ? 0 : Math.min(MOST_GAP, Math.max(0, -extra[key]!)) / 2, off = Math.max(OFF, isCut[key] ? 0 : extra[key]! / 2), from = half + lineBy(!key, half, 0, 1, [off, off]), to = 1 - half + lineBy(!key, 1 - half, 0, 1, [off, off]);
    return { from, long: Math.min(1, to - from) };
  }) as [{ from: number; long: number }, { from: number; long: number }];
  begins = [across.from, down.from];
  view = further(view, begins[0], begins[1]);
  const cellsOf = (l: number, t: number, r: number, b: number): Cell[] => spots.map((spot, n) => {
    const place = [on(spot, l, t), on(spot, r, t), on(spot, r, b), on(spot, l, b)], xs = place.map(([x]) => x), ys = place.map(([, y]) => y), box: Box = { left: Math.round(Math.min(...xs)), top: Math.round(Math.min(...ys)), right: Math.round(Math.max(...xs)), bottom: Math.round(Math.max(...ys)) };
    return { number: n + 1, column: spot.column + 1, row: spot.row + 1, ...box, width: box.right - box.left, height: box.bottom - box.top, box, place };
  });
  const cells = cellsOf(0, 0, across.long, down.long);
  return {
    cells,
    same(spot) {
      const there = back(view), of = spot.map(([x, y]) => at(there, x, y)), [x, y] = [0, 1].map((c) => of.reduce((sum, point) => sum + point[c]! / of.length, 0)) as [number, number], column = Math.floor(x), row = Math.floor(y);
      if (!spots.some((one) => one.column === column && one.row === row)) throw new Error('same(spot): that spot lies in none of the cells. Read it off one of them: seen(photo, [left, top, right, bottom]).');
      // Upper left, upper right, lower right, lower left: each side by the middle of its two ends.
      const own = of.map(([u, v]) => [u - column - byColumn[column]!, v - row - byRow[row]!] as const), us = own.map(([u]) => u), vs = own.map(([, v]) => v), four = own.length === 4;
      const l = four ? (us[0]! + us[3]!) / 2 : Math.min(...us), r = four ? (us[1]! + us[2]!) / 2 : Math.max(...us), t = four ? (vs[0]! + vs[1]!) / 2 : Math.min(...vs), b = four ? (vs[2]! + vs[3]!) / 2 : Math.max(...vs);
      /** The line that a side means lies in the cell, unless it was read off at its very border. */
      const out = (toBorder: number): number => (toBorder > 0.06 ? Math.min(SPOT_OFF, toBorder - 0.04) : OFF), wide = Math.min(SPOT_OFF, (r - l) * 0.45), high = Math.min(SPOT_OFF, (b - t) * 0.45);
      return cellsOf(l + lineBy(true, l, t, b, [out(l), wide]), t + lineBy(false, t, l, r, [out(t), high]), r + lineBy(true, r, t, b, [wide, out(across.long - r)]), b + lineBy(false, b, l, r, [high, out(down.long - b)]));
    },
    cut(some, { without = [] } = {}) {
      const cover = new Float32Array(photo.width * photo.height), listOf = (cells: Cell | readonly Cell[]): readonly Cell[] => (Array.isArray(cells) ? cells as readonly Cell[] : [cells as Cell]), list = listOf(some), open = listOf(without);
      if (!list.length || [...list, ...open].some((one) => !Array.isArray(one?.place))) throw new Error('cut(cells, {without}) takes cells of this grid: grid.cells, some of them, or what grid.same(spot) gave.');
      for (const one of list) over(photo, one, (n, share) => { cover[n] = Math.max(cover[n]!, share); });
      for (const one of open) over(photo, one, (n, share) => { cover[n] = Math.min(cover[n]!, 1 - share); });
      const out = blankPicture(photo.width, photo.height, photo.left, photo.top);
      for (let n = 0; n < cover.length; n += 1) if (cover[n]! > 0.02) { out.data.set(photo.data.subarray(n * 4, n * 4 + 3), n * 4); out.data[n * 4 + 3] = Math.round(photo.data[n * 4 + 3]! * cover[n]!); }
      const thing = cut(out);
      return { ...thing, name: 'these cells', foot: thing.top + thing.height, isPart: true };
    },
  };
}
