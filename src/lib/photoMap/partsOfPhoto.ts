import { rgbToOklab } from '@/lib/hand/naturalTint';

/**
 * A photo as numbered parts, for whoever calculates better than they aim: each part is one piece of the photo with one
 * color or one gentle run of it, told from its neighbors by an edge. The same pixels give the same numbers.
 *
 * Small cells grow from the calmest pixel of an even grid until they meet, so that every edge of the photo lies between two
 * of them. Then the two neighbors that differ least become one, again and again, until so many are left as somebody can read.
 */
export interface MapPicture { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }

/** The parts at the size they were looked for in. `labels` holds a part's number for each pixel, from 1. */
export interface PartMap {
  readonly width: number;
  readonly height: number;
  readonly labels: Uint8Array;
  /** The numbers 1 to `parts` are parts; those from `parts + 1` on are things, each made of the parts listed. */
  readonly parts: number;
  readonly things: readonly (readonly number[])[];
}

/** The longer side of the picture in which parts are looked for, and the most numbers a map has. */
export const PART_MAP_EDGE = 768;
export const MOST_PARTS = 60;

/** Distance of the grid's cells; the smallest part, as a share of the photo; the difference below which two neighbors are one; and the width in pixels of the map below which a piece is only the blur of an edge. */
const CELL = 7, LEAST_SHARE = 0.0006, SAME = 2.6, SLIVER = 2;
/** Color says more of what a part is than its light does. */
const TINT = 2.4;

const linear = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });

/** Light and two tints of each pixel in steps an eye tells apart, with grain and weave smoothed away and edges kept. */
function calmColors({ width, height, data }: MapPicture): Float32Array {
  const n = width * height;
  let from = new Float32Array(n * 3), to = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const [l, a, b] = rgbToOklab(linear[data[i * 4]!]!, linear[data[i * 4 + 1]!]!, linear[data[i * 4 + 2]!]!);
    from[i * 3] = l * 100; from[i * 3 + 1] = a * 100 * TINT; from[i * 3 + 2] = b * 100 * TINT;
  }
  for (let pass = 0; pass < 4; pass += 1) {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3, l = from[at]!, a = from[at + 1]!, b = from[at + 2]!;
      let sum = 1, sl = l, sa = a, sb = b;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const u = x + dx, v = y + dy;
        if ((!dx && !dy) || u < 0 || v < 0 || u >= width || v >= height) continue;
        const i = (v * width + u) * 3, dl = from[i]! - l, da = from[i + 1]! - a, db = from[i + 2]! - b, w = 1 / (1 + (dl * dl + da * da + db * db) / 12);
        sum += w; sl += w * from[i]!; sa += w * from[i + 1]!; sb += w * from[i + 2]!;
      }
      to[at] = sl / sum; to[at + 1] = sa / sum; to[at + 2] = sb / sum;
    }
    [from, to] = [to, from];
  }
  return from;
}

/** Cells that grow from the calmest pixel of each square of the grid, the calmest places first, until they cover the photo. */
function growCells(colors: Float32Array, width: number, height: number): { readonly cells: Int32Array; readonly count: number } {
  const n = width * height, steep = new Uint8Array(n), cells = new Int32Array(n).fill(-1), waiting: number[][] = Array.from({ length: 256 }, () => []);
  const between = (i: number, j: number) => Math.hypot(colors[i * 3]! - colors[j * 3]!, colors[i * 3 + 1]! - colors[j * 3 + 1]!, colors[i * 3 + 2]! - colors[j * 3 + 2]!);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    steep[i] = Math.min(255, 8 * Math.max(between(x ? i - 1 : i, x < width - 1 ? i + 1 : i), between(y ? i - width : i, y < height - 1 ? i + width : i)));
  }
  let count = 0;
  for (let top = 0; top < height; top += CELL) for (let left = 0; left < width; left += CELL) {
    let best = top * width + left;
    for (let y = top; y < Math.min(height, top + CELL); y += 1) for (let x = left; x < Math.min(width, left + CELL); x += 1) if (steep[y * width + x]! < steep[best]!) best = y * width + x;
    cells[best] = count; count += 1; waiting[steep[best]!]!.push(best);
  }
  for (let level = 0; level < 256;) {
    const list = waiting[level]!;
    if (list.length === 0) { level += 1; continue; }
    // Whoever waits on one level goes in turn, or one cell would run ahead over a calm wall.
    waiting[level] = [];
    let lowest = level;
    for (const i of list) {
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= n || cells[j] !== -1) continue;
        cells[j] = cells[i]!;
        const next = Math.max(level, steep[j]!);
        waiting[next]!.push(j); if (next < lowest) lowest = next;
      }
    }
    level = lowest;
  }
  return { cells, count };
}

/** A heap of pairs of neighbors, the least different on top. */
class Pairs {
  private readonly cost: number[] = [];
  private readonly pair: (readonly [number, number, number, number])[] = [];
  get size() { return this.cost.length; }
  push(cost: number, pair: readonly [number, number, number, number]): void {
    let i = this.cost.length;
    this.cost.push(cost); this.pair.push(pair);
    while (i > 0) { const up = (i - 1) >> 1; if (this.cost[up]! <= cost) break; this.cost[i] = this.cost[up]!; this.pair[i] = this.pair[up]!; i = up; }
    this.cost[i] = cost; this.pair[i] = pair;
  }
  pop(): { readonly cost: number; readonly pair: readonly [number, number, number, number] } {
    const cost = this.cost[0]!, pair = this.pair[0]!, lastCost = this.cost.pop()!, lastPair = this.pair.pop()!, n = this.cost.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let next = 2 * i + 1;
        if (next >= n) break;
        if (next + 1 < n && this.cost[next + 1]! < this.cost[next]!) next += 1;
        if (this.cost[next]! >= lastCost) break;
        this.cost[i] = this.cost[next]!; this.pair[i] = this.pair[next]!; i = next;
      }
      this.cost[i] = lastCost; this.pair[i] = lastPair;
    }
    return { cost, pair };
  }
}

/** Which piece each cell belongs to after joining. Cells of different things (`owner`) stay apart. */
function joinCells(colors: Float32Array, { cells, count }: { readonly cells: Int32Array; readonly count: number }, owner: Int32Array, width: number, height: number, most: number): Int32Array {
  const n = width * height, size = new Float64Array(count), sums = new Float64Array(count * 3), parent = Int32Array.from({ length: count }, (_, i) => i), version = new Int32Array(count), rim = new Float64Array(count);
  const beside: Map<number, { length: number; step: number }>[] = Array.from({ length: count }, () => new Map());
  for (let i = 0; i < n; i += 1) { const c = cells[i]!; size[c]! += 1; for (let k = 0; k < 3; k += 1) sums[c * 3 + k]! += colors[i * 3 + k]!; }
  const meet = (i: number, j: number, before: number, after: number) => {
    const a = cells[i]!, b = cells[j]!;
    if (a === b) return;
    // The step is read a little to each side of the edge, where the lens has not mixed the two.
    const step = Math.hypot(colors[before * 3]! - colors[after * 3]!, colors[before * 3 + 1]! - colors[after * 3 + 1]!, colors[before * 3 + 2]! - colors[after * 3 + 2]!);
    let known = beside[a]!.get(b);
    if (!known) { known = { length: 0, step: 0 }; beside[a]!.set(b, known); beside[b]!.set(a, known); }
    known.length += 1; known.step += step; rim[a]! += 1; rim[b]! += 1;
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (x < width - 1) meet(i, i + 1, x > 0 ? i - 1 : i, x < width - 2 ? i + 2 : i + 1);
    if (y < height - 1) meet(i, i + width, y > 0 ? i - width : i, y < height - 2 ? i + 2 * width : i + width);
  }
  const differ = (a: number, b: number): number => {
    const { length, step } = beside[a]!.get(b)!, mean = Math.hypot(...[0, 1, 2].map((k) => sums[a * 3 + k]! / size[a]! - sums[b * 3 + k]! / size[b]!));
    // A long calm run of light is one wall, so what counts most is the step where the two meet.
    return 0.4 * mean + 0.6 * step / length;
  };
  // A speck has to stand out more than a wall to stay by itself.
  const cost = (a: number, b: number): number => differ(a, b) * ((size[a]! * size[b]!) / (size[a]! + size[b]!) / n) ** 0.2;
  const pairs = new Pairs(), least = Math.max(40, LEAST_SHARE * n);
  // A speck, or the sliver of mixed color between two things.
  const isLost = (a: number): boolean => size[a]! < least || 2 * size[a]! < SLIVER * rim[a]!;
  const offer = (a: number, b: number) => { if (owner[a] === owner[b]) pairs.push(isLost(a) || isLost(b) ? cost(a, b) * 0.01 : cost(a, b), [a, b, version[a]!, version[b]!]); };
  for (let a = 0; a < count; a += 1) for (const b of beside[a]!.keys()) if (a < b) offer(a, b);
  let left = count;
  while (pairs.size > 0) {
    const { pair: [a, b, va, vb] } = pairs.pop();
    if (version[a] !== va || version[b] !== vb) continue;
    if (left <= most && !isLost(a) && !isLost(b) && differ(a, b) > SAME) continue;
    const [into, gone] = size[a]! >= size[b]! ? [a, b] : [b, a];
    parent[gone] = into; size[into]! += size[gone]!; rim[into]! += rim[gone]! - 2 * beside[into]!.get(gone)!.length; for (let k = 0; k < 3; k += 1) sums[into * 3 + k]! += sums[gone * 3 + k]!;
    version[into]! += 1; version[gone] = -1; left -= 1;
    beside[into]!.delete(gone);
    for (const [other, edge] of beside[gone]!) {
      if (other === into) continue;
      const known = beside[into]!.get(other);
      if (known) { known.length += edge.length; known.step += edge.step; } else { beside[into]!.set(other, edge); beside[other]!.set(into, edge); }
      beside[other]!.delete(gone);
    }
    beside[gone]!.clear();
    for (const other of beside[into]!.keys()) offer(into, other);
  }
  const root = (c: number): number => { let r = c; while (parent[r] !== r) r = parent[r]!; parent[c] = r; return r; };
  return Int32Array.from({ length: count }, (_, c) => root(c));
}

/** `things`: outlines the object finder drew on this picture, 1 inside; the first ones count most. */
export function partsOfPhoto(picture: MapPicture, things: readonly Uint8Array[] = []): PartMap {
  const { width, height } = picture, n = width * height, colors = calmColors(picture), grown = growCells(colors, width, height);
  const owner = new Int32Array(grown.count).fill(-1);
  if (things.length > 0) {
    const inside = new Int32Array(grown.count * things.length), size = new Int32Array(grown.count);
    for (let i = 0; i < n; i += 1) { const c = grown.cells[i]!; size[c]! += 1; const t = things.findIndex((thing) => thing[i]); if (t >= 0) inside[c * things.length + t]! += 1; }
    for (let c = 0; c < grown.count; c += 1) for (let t = 0; t < things.length; t += 1) if (inside[c * things.length + t]! * 2 > size[c]!) owner[c] = t;
  }
  const pieces = joinCells(colors, grown, owner, width, height, MOST_PARTS - things.length), found = new Map<number, { n: number; x: number; y: number; piece: number; owner: number }>();
  for (let i = 0; i < n; i += 1) {
    const cell = grown.cells[i]!, piece = pieces[cell]!, one = found.get(piece) ?? { n: 0, x: 0, y: 0, piece, owner: owner[piece]! };
    one.n += 1; one.x += i % width; one.y += Math.floor(i / width); found.set(piece, one);
  }
  // Numbered as one reads: from the top down in broad rows, and from left to right in each.
  const row = (one: { n: number; y: number }) => Math.floor(one.y / one.n / height * 6);
  let order = [...found.values()].sort((a, b) => row(a) - row(b) || a.x / a.n - b.x / b.n || a.piece - b.piece);
  // Where things kept the pieces apart, more may be left than numbers: the smallest go without one and count to the piece before them.
  if (order.length > MOST_PARTS - things.length) {
    const kept = new Set([...order].sort((a, b) => b.n - a.n).slice(0, MOST_PARTS - things.length));
    order = order.filter((one) => kept.has(one));
  }
  const numbers = new Uint8Array(grown.count), labels = new Uint8Array(n);
  order.forEach(({ piece }, i) => { numbers[piece] = i + 1; });
  let before = 1;
  for (let i = 0; i < n; i += 1) { const number = numbers[pieces[grown.cells[i]!]!]!; if (number) before = number; labels[i] = number || before; }
  return { width, height, labels, parts: order.length, things: things.map((_, t) => order.flatMap((one, i) => (one.owner === t ? [i + 1] : []))).filter((parts) => parts.length > 0) };
}
