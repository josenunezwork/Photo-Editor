import type { StrokeDirtyRect } from './brush';

/**
 * The mending brush follows edges: a stroke says where, and which way; the photo says how far.
 *
 * Inside the ring every place goes to one of two sides. One spreads from the line the hand drew, the other comes in from
 * what lies outside the ring and is to stay. Each pays for the color steps it crosses and for color that looks more like the
 * other side, and the cheaper one takes the place. It is worked out on a small map whose cells follow the brush size, so a
 * large brush on a large photo costs no more than a small one, and the edge is then placed on the photo's own pixels.
 */

export interface MendPhoto {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB bytes, top row first. */
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface MendPoint { readonly x: number; readonly y: number }

/** What a stroke that follows edges goes by. */
export interface MendGuide {
  readonly photo: MendPhoto;
  /** The middle of the stroke so far. It grows with the stroke. */
  readonly path: readonly MendPoint[];
  readonly radius: number;
}

export interface MendTrace extends MendGuide {
  /** The pixels to decide, inside the photo. */
  readonly rect: StrokeDirtyRect;
  /** How much of a pixel the ring covers, and how much of it was kept before the stroke. Read a cell at a time. */
  readonly covered: (x: number, y: number) => number;
  readonly keptBefore: (x: number, y: number) => number;
  readonly keeps: boolean;
  /** The last look, on release: finer cells, and the edge placed pixel by pixel. */
  readonly settled: boolean;
}

/** Cells from the middle of the ring to its rim. */
const RING_CELLS = 14;
const RING_CELLS_SETTLED = 26;
/** The most cells one look may take: a long stroke of a small brush gets larger cells instead of a longer wait. */
const MOST_CELLS = 60_000;
const MOST_CELLS_SETTLED = 220_000;
/** How far outside the ring the photo is looked at for what is to stay, in ring radii. */
const LOOK_ROUND = 0.8;
/** The part of the ring round its middle line that surely lies on what the person means. */
const SURE_MIDDLE = 0.14;

/** Color steps up to this are grain; one this much larger is a whole edge. In ΔE. */
const GRAIN = 2;
const EDGE_STEP = 14;
/** What a live cell of the way costs for color that belongs to the other side, and for distance alone; a smaller cell costs less. */
const COLOR_COST = 0.5;
const STEP_COST = 0.012;
/** What is to stay starts this far behind: without an edge in between, everything in the ring goes with the stroke. */
const HOLD_BACK = 1.4;
/**
 * A stroke belongs to the thing it began on, which its first stretch shows, in ring radii. Where the line then runs over
 * color more at home in what is to stay and comes back within the slip, that is a neighbour the hand only crossed. Where
 * it stays longer than it needs to overshoot, or does not come back, the person means that too: hair first, then the shirt.
 */
const BEGINNING = 1;
const SLIP = 12;
const OVERSHOOT = 0.6;
const FOREIGN = 0.4;
/**
 * A neighbour begins and ends at an edge: right there the color changes this much, in ΔE, and by most of what it changes at all.
 * Where it changes little or slowly, the hand is still on the same thing, in another light.
 */
const OTHER_THING = 12;
const AT_ONCE = 0.6;
/** How much of the line on either side of that edge is looked at, in ring radii. */
const BESIDE = 0.2;
/** A neighbour goes on over a spot this short that could belong to either, a fold in the shade, but not over the stroke's own thing. */
const SPOT = 0.5;
const OWN = 0.7;
/** Under the rest of the line, color this much more at home in what is to stay is no start either. */
const SLIPPED = 0.22;
const BUCKETS_PER_COST = 24;
const FARTHEST = 40;
/** A cheaper way must be this much cheaper to be followed again; without it, rounding alone keeps equal ways going for ever. */
const WORTH_IT = 1 / 256;

/** Color bins: lightness in steps of 6, a and b in steps of 8. */
const BIN_L = 18, BIN_AB = 24;
const BINS = BIN_L * BIN_AB * BIN_AB;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => {
  const c = code / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const labCurve = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

function binOf(lab: Float32Array, at: number): number {
  const l = Math.min(BIN_L - 1, Math.max(0, Math.floor(lab[at]! / 6)));
  const a = Math.min(BIN_AB - 1, Math.max(0, Math.floor(lab[at + 1]! / 8) + BIN_AB / 2));
  const b = Math.min(BIN_AB - 1, Math.max(0, Math.floor(lab[at + 2]! / 8) + BIN_AB / 2));
  return (l * BIN_AB + a) * BIN_AB + b;
}

/** How common each color is among some cells, softened over the neighbouring bins so near colors count as one. */
function colorShares(counts: Float32Array): Float32Array {
  let from = counts, total = 0;
  for (const count of counts) total += count;
  if (total === 0) return counts;
  for (const step of [1, BIN_AB, BIN_AB * BIN_AB]) {
    const to = new Float32Array(BINS), length = step === BIN_AB * BIN_AB ? BIN_L : BIN_AB;
    for (let at = 0; at < BINS; at += 1) {
      const value = from[at]!;
      if (value === 0) continue;
      const place = Math.floor(at / step) % length;
      to[at] = to[at]! + value * 0.5;
      if (place > 0) to[at - step] = to[at - step]! + value * 0.25;
      if (place < length - 1) to[at + step] = to[at + step]! + value * 0.25;
    }
    from = to;
  }
  for (let at = 0; at < BINS; at += 1) from[at] = from[at]! / total;
  return from;
}

interface Map {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly cell: number;
  readonly lab: Float32Array;
  /** Mean sRGB, 0 to 255. */
  readonly mean: Float32Array;
  readonly covered: Float32Array;
  readonly opposed: Float32Array;
}

function readMap({ photo, rect, radius, covered, keptBefore, keeps, settled }: MendTrace): Map {
  const look = Math.ceil(radius * LOOK_ROUND) + 2;
  const x0 = Math.max(0, rect.x - look), y0 = Math.max(0, rect.y - look);
  const x1 = Math.min(photo.width, rect.x + rect.w + look), y1 = Math.min(photo.height, rect.y + rect.h + look);
  const most = settled ? MOST_CELLS_SETTLED : MOST_CELLS;
  const cell = Math.max(1, Math.round(radius / (settled ? RING_CELLS_SETTLED : RING_CELLS)), Math.ceil(Math.sqrt((x1 - x0) * (y1 - y0) / most)));
  const w = Math.ceil((x1 - x0) / cell), h = Math.ceil((y1 - y0) / cell), size = w * h;
  const lab = new Float32Array(size * 3), mean = new Float32Array(size * 3), inRing = new Float32Array(size), opposed = new Float32Array(size);
  const { data, width } = photo;
  // Every pixel of a small cell; of a large one about four by four, spread over it.
  const stride = Math.max(1, Math.floor(cell / 4));
  for (let cy = 0, index = 0; cy < h; cy += 1) {
    const top = y0 + cy * cell, bottom = Math.min(y1, top + cell);
    for (let cx = 0; cx < w; cx += 1, index += 1) {
      const left = x0 + cx * cell, right = Math.min(x1, left + cell);
      let r = 0, g = 0, b = 0, count = 0;
      for (let y = top; y < bottom; y += stride) {
        for (let at = (y * width + left) * 4, end = (y * width + right) * 4; at < end; at += 4 * stride) {
          r += data[at]!; g += data[at + 1]!; b += data[at + 2]!; count += 1;
        }
      }
      r /= count; g /= count; b /= count;
      mean[index * 3] = r; mean[index * 3 + 1] = g; mean[index * 3 + 2] = b;
      const lr = LINEAR[Math.round(r)]!, lg = LINEAR[Math.round(g)]!, lb = LINEAR[Math.round(b)]!;
      const fx = labCurve((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047);
      const fy = labCurve(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
      const fz = labCurve((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883);
      lab[index * 3] = 116 * fy - 16; lab[index * 3 + 1] = 500 * (fx - fy); lab[index * 3 + 2] = 200 * (fy - fz);
      const mx = Math.min(right - 1, left + (cell >> 1)), my = Math.min(bottom - 1, top + (cell >> 1));
      inRing[index] = covered(mx, my);
      const kept = keptBefore(mx, my);
      opposed[index] = keeps ? 1 - kept : kept;
    }
  }
  return { x: x0, y: y0, w, h, cell, lab, mean, covered: inRing, opposed };
}

/** The line of the hand in steps of a cell: in cells of the map, and how far along it is, in ring radii. */
function alongPath({ x, y, cell }: Map, path: readonly MendPoint[], radius: number): readonly Step[] {
  const steps: Step[] = [];
  let far = 0;
  path.forEach((point, index) => {
    const from = path[index - 1] ?? point, length = Math.hypot(point.x - from.x, point.y - from.y), count = Math.max(1, Math.ceil(length / cell));
    for (let step = 1; step <= count; step += 1) {
      steps.push({
        x: (from.x + (point.x - from.x) * step / count - x) / cell - 0.5, y: (from.y + (point.y - from.y) * step / count - y) / cell - 0.5,
        far: (far + length * step / count) / radius,
      });
    }
    far += length;
  });
  return steps;
}

/** The cells round some steps of that line, which surely lie on what the person means. */
function middleCells({ w, h, cell }: Map, steps: readonly MendPoint[], radius: number): Uint8Array {
  const middle = new Uint8Array(w * h), reach = Math.max(0.75, radius * SURE_MIDDLE / cell);
  for (const { x: cx, y: cy } of steps) {
    for (let ny = Math.max(0, Math.ceil(cy - reach)); ny <= Math.min(h - 1, cy + reach); ny += 1) {
      for (let nx = Math.max(0, Math.ceil(cx - reach)); nx <= Math.min(w - 1, cx + reach); nx += 1) {
        if ((nx - cx) ** 2 + (ny - cy) ** 2 <= reach * reach) middle[ny * w + nx] = 1;
      }
    }
  }
  return middle;
}

type Step = MendPoint & { readonly far: number };
type Color = readonly [number, number, number];

/** The steps of the line without the neighbours it only crossed. `shareOf` says how much more a cell looks like the thing itself, 1, than like what is to stay, 0. */
function withoutSlips(steps: readonly Step[], shareOf: (step: Step) => number, colorOf: (some: readonly Step[]) => Color): Step[] {
  const shares = steps.map((step) => (step.far > BEGINNING ? shareOf(step) : 1));
  const kept: Step[] = [];
  const differ = (one: Color, other: Color) => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
  /** The color of the line from one step on, one way, between two distances from it. */
  const beside = (at: number, way: 1 | -1, near: number, distant: number) => {
    const some: Step[] = [], away = (index: number) => Math.abs(steps[index]!.far - steps[at]!.far);
    for (let index = at; index >= 0 && index < steps.length && away(index) <= distant; index += way) if (away(index) >= near) some.push(steps[index]!);
    return colorOf(some.length > 0 ? some : [steps[at]!]);
  };
  const isEdge = (at: number, inward: 1 | -1, whole: Color) => {
    const outside = beside(at - inward, inward === 1 ? -1 : 1, 0, BESIDE), inside = beside(at, inward, BESIDE / 4, BESIDE * 1.25);
    return differ(outside, inside) >= Math.max(OTHER_THING, AT_ONCE * differ(outside, whole));
  };
  for (let at = 0; at < steps.length; at += 1) {
    if (shares[at]! >= FOREIGN) { kept.push(steps[at]!); continue; }
    let last = at;
    for (let next = at + 1; next < steps.length && shares[next]! < OWN && steps[next]!.far - steps[last]!.far <= SPOT; next += 1) if (shares[next]! < FOREIGN) last = next;
    const whole = colorOf(steps.slice(at, last + 1)), back = last < steps.length - 1;
    // A speck of its color just before or after a neighbour does not hide the edge.
    let first = at, end = last;
    while (first < last && steps[first]!.far - steps[at]!.far <= SPOT && !isEdge(first, 1, whole)) first += 1;
    while (back && end > first && steps[last]!.far - steps[end]!.far <= SPOT && !isEdge(end, -1, whole)) end -= 1;
    const crossed = steps[end]!.far - steps[first]!.far <= (back ? SLIP : OVERSHOOT) && isEdge(first, 1, whole) && (!back || isEdge(end, -1, whole));
    kept.push(...(crossed ? [...steps.slice(at, first), ...steps.slice(end + 1, last + 1)] : steps.slice(at, last + 1)));
    at = last;
  }
  return kept;
}

/** The cheapest way to every cell from the marked ones. */
function spread({ w, h, lab }: Map, from: Uint8Array, start: number, step: Float32Array): Float32Array {
  const cost = new Float32Array(w * h).fill(FARTHEST);
  const queue: number[][] = Array.from({ length: FARTHEST * BUCKETS_PER_COST }, () => []);
  for (let at = 0; at < from.length; at += 1) if (from[at]) { cost[at] = start; queue[Math.floor(start * BUCKETS_PER_COST)]!.push(at); }
  for (let bucket = 0; bucket < queue.length; bucket += 1) {
    const cells = queue[bucket]!;
    for (let index = 0; index < cells.length; index += 1) {
      const at = cells[index]!, paid = cost[at]!;
      if (Math.floor(paid * BUCKETS_PER_COST) !== bucket) continue;
      const x = at % w, y = (at - x) / w;
      for (let side = 0; side < 4; side += 1) {
        if (side === 0 ? x === 0 : side === 1 ? x === w - 1 : side === 2 ? y === 0 : y === h - 1) continue;
        const next = side === 0 ? at - 1 : side === 1 ? at + 1 : side === 2 ? at - w : at + w;
        if (cost[next]! <= paid) continue;
        const dl = lab[at * 3]! - lab[next * 3]!, da = lab[at * 3 + 1]! - lab[next * 3 + 1]!, db = lab[at * 3 + 2]! - lab[next * 3 + 2]!;
        const total = paid + Math.max(0, Math.sqrt(dl * dl + da * da + db * db) - GRAIN) / EDGE_STEP + step[next]!;
        if (total > cost[next]! - WORTH_IT || total >= FARTHEST) continue;
        cost[next] = total;
        queue[Math.floor(total * BUCKETS_PER_COST)]!.push(next);
      }
    }
    cells.length = 0;
  }
  return cost;
}

/** 1 for each cell that goes the way of the stroke. */
function decide(map: Map, path: readonly MendPoint[], radius: number): Uint8Array {
  const { covered, lab, opposed, w, h, cell } = map, size = w * h;
  const already = new Float32Array(BINS), staying = new Float32Array(BINS), bins = new Int32Array(size);
  for (let at = 0; at < size; at += 1) {
    const bin = bins[at] = binOf(lab, at * 3);
    if (opposed[at]! < 0.1) already[bin] = already[bin]! + 1;
    else if (covered[at]! <= 0.02 && opposed[at]! > 0.9) staying[bin] = staying[bin]! + 1;
  }
  const alreadyShare = colorShares(already), stayingShare = colorShares(staying);
  const sharesUnder = (cells: Uint8Array) => {
    const under = new Float32Array(BINS);
    for (let at = 0; at < size; at += 1) if (cells[at]) under[bins[at]!] = under[bins[at]!]! + 1;
    return colorShares(under);
  };
  const line = alongPath(map, path, radius);
  const beganShare = sharesUnder(middleCells(map, line.filter(({ far }) => far <= BEGINNING), radius));
  const cellUnder = (step: MendPoint) => {
    const x = Math.round(step.x), y = Math.round(step.y);
    return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x;
  };
  const meantSteps = new Set(withoutSlips(line, (step) => {
    const at = cellUnder(step);
    if (at < 0) return 1;
    const bin = bins[at]!, mine = 0.65 * beganShare[bin]! + 0.35 * alreadyShare[bin]!, other = stayingShare[bin]!;
    return (mine + 1e-4) / (mine + other + 2e-4);
  }, (some) => {
    const cells = some.map(cellUnder).filter((at) => at >= 0), share = 1 / Math.max(1, cells.length);
    const mean = (channel: number) => cells.reduce((sum, at) => sum + lab[at * 3 + channel]! * share, 0);
    return [mean(0), mean(1), mean(2)];
  }));
  const middle = middleCells(map, line.filter((step) => meantSteps.has(step)), radius);
  // The round spot under the last step before a neighbour reaches into it.
  const crossed = middleCells(map, line.filter((step) => !meantSteps.has(step)), radius);
  for (let at = 0; at < size; at += 1) if (crossed[at]) middle[at] = 0;
  const drawnShare = sharesUnder(middle);
  // On one even surface the stroke and what lies round it look alike, whatever is already done elsewhere: then nothing stays.
  const own = (bin: number) => Math.max(drawnShare[bin]!, 0.65 * drawnShare[bin]! + 0.35 * alreadyShare[bin]!);
  // The same way costs the same in the small cells of the last look, so that letting go of the button changes nothing.
  const length = RING_CELLS * cell / radius;
  const stays = new Uint8Array(size), unlikeStroke = new Float32Array(size), unlikeStaying = new Float32Array(size);
  let anything = false, meant = false;
  for (let at = 0; at < size; at += 1) {
    const bin = bins[at]!, mine = own(bin), other = stayingShare[bin]!;
    const share = (mine + 1e-4) / (mine + other + 2e-4);
    unlikeStroke[at] = length * (STEP_COST + COLOR_COST * (1 - share));
    unlikeStaying[at] = length * (STEP_COST + COLOR_COST * share);
    // More of what the stroke is on lies outside the ring too. It says nothing about what is to stay.
    if (covered[at]! <= 0.02 && opposed[at]! > 0.9 && share < 0.4 && !middle[at]) { stays[at] = 1; anything = true; }
    if (middle[at] && share < SLIPPED) middle[at] = 0; else if (middle[at]) meant = true;
  }
  const goes = new Uint8Array(size);
  if (!anything) return goes.fill(1);
  if (!meant) return goes;
  const toStroke = spread(map, middle, 0, unlikeStroke), toStaying = spread(map, stays, HOLD_BACK, unlikeStaying);
  for (let at = 0; at < size; at += 1) goes[at] = toStroke[at]! <= toStaying[at]! ? 1 : 0;
  takeCrumbs(map, goes, radius);
  return goes;
}

/** A crumb the stroke would leave standing alone goes with it: smaller than this share of the ring, and joined to nothing. */
const CRUMB_SHARE = 0.12;

function takeCrumbs({ w, h, cell, opposed }: Map, goes: Uint8Array, radius: number): void {
  const most = CRUMB_SHARE * Math.PI * (radius / cell) ** 2;
  const seen = new Uint8Array(w * h), patch: number[] = [];
  const left = (at: number) => goes[at] === 0 && opposed[at]! >= 0.3;
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] || !left(start)) continue;
    patch.length = 0;
    patch.push(start);
    seen[start] = 1;
    let open = false;
    for (let next = 0; next < patch.length; next += 1) {
      const at = patch[next]!, x = at % w, y = (at - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { open = true; continue; }
      for (const other of [at - 1, at + 1, at - w, at + w]) if (!seen[other] && left(other)) { seen[other] = 1; patch.push(other); }
    }
    if (!open && patch.length <= most) for (const at of patch) goes[at] = 1;
  }
}

/** How near the rim of the ring a soft brush still acts in full: an edge inside the ring is the photo's, not the brush's. */
export function mendRingAmount(coverage: number): number {
  return coverage <= 0.04 ? 0 : Math.min(1, (coverage - 0.04) / 0.3);
}

/** Cells round an edge cell whose colors stand for its two sides, and how wide the edge itself is taken to be, to each side. */
const SIDE_REACH = 6;
const EDGE_CELLS = 2;

/** Which way each pixel of `rect` goes: 1 the way of the stroke, 0 stays, row by row. */
export function traceMend(trace: MendTrace): Float32Array {
  const { photo, rect, path, radius, settled } = trace;
  const map = readMap(trace), goes = decide(map, path, radius);
  const { w, h, cell } = map;
  const out = new Float32Array(rect.w * rect.h);
  // How much of the square round a cell goes: neither none nor all is on the edge.
  const around = meanAround(goes, w, h, cell > 2 ? 1 : EDGE_CELLS);
  const slope = cell > 2 ? 1.6 * cell : 2.2;
  const { data, width } = photo;
  const near: Sides = { going: [], staying: [] };
  for (let cy = 0; cy < h; cy += 1) {
    const top = Math.max(rect.y, map.y + cy * cell), bottom = Math.min(rect.y + rect.h, map.y + (cy + 1) * cell);
    if (bottom <= top) continue;
    for (let cx = 0; cx < w; cx += 1) {
      const left = Math.max(rect.x, map.x + cx * cell), right = Math.min(rect.x + rect.w, map.x + (cx + 1) * cell);
      if (right <= left) continue;
      const level = around[cy * w + cx]!;
      if (level <= 0) continue;
      const known = settled && level < 1 && readSides(map, around, cx, cy, near);
      for (let y = top; y < bottom; y += 1) {
        const row = (y - rect.y) * rect.w - rect.x;
        if (level >= 1) { out.fill(1, row + left, row + right); continue; }
        for (let x = left; x < right; x += 1) {
          const drawn = Math.min(1, Math.max(0, (levelAt(around, map, x, y) - 0.5) * slope + 0.5));
          out[row + x] = known ? placePixel(data, (y * width + x) * 4, near, drawn) : drawn;
        }
      }
    }
  }
  return out;
}

function meanAround(goes: Uint8Array, w: number, h: number, reach: number): Float32Array {
  const across = new Float32Array(w * h), out = new Float32Array(w * h), span = 2 * reach + 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let d = -reach; d <= reach; d += 1) sum += goes[y * w + Math.min(w - 1, Math.max(0, x + d))]!;
      across[y * w + x] = sum;
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let d = -reach; d <= reach; d += 1) sum += across[Math.min(h - 1, Math.max(0, y + d)) * w + x]!;
      out[y * w + x] = sum / (span * span);
    }
  }
  return out;
}

function levelAt(around: Float32Array, { x: x0, y: y0, w, h, cell }: Map, x: number, y: number): number {
  const u = (x - x0 + 0.5) / cell - 0.5, v = (y - y0 + 0.5) / cell - 0.5;
  const left = Math.max(0, Math.floor(u)), top = Math.max(0, Math.floor(v)), right = Math.min(w - 1, left + 1), bottom = Math.min(h - 1, top + 1);
  const fx = Math.max(0, u - left), fy = Math.max(0, v - top);
  return (around[top * w + left]! * (1 - fx) + around[top * w + right]! * fx) * (1 - fy) + (around[bottom * w + left]! * (1 - fx) + around[bottom * w + right]! * fx) * fy;
}

/** Colors clear of the edge near one of its cells, three values each. */
interface Sides { readonly going: number[]; readonly staying: number[] }

function readSides({ w, h, mean }: Map, around: Float32Array, cx: number, cy: number, { going, staying }: Sides): boolean {
  going.length = 0;
  staying.length = 0;
  for (let y = Math.max(0, cy - SIDE_REACH); y <= Math.min(h - 1, cy + SIDE_REACH); y += 1) {
    for (let x = Math.max(0, cx - SIDE_REACH); x <= Math.min(w - 1, cx + SIDE_REACH); x += 1) {
      const at = y * w + x, level = around[at]!;
      // A checkerboard of them is enough, and half the work.
      if ((level > 0 && level < 1) || ((x + y) & 1) === 1) continue;
      (level >= 1 ? going : staying).push(mean[at * 3]!, mean[at * 3 + 1]!, mean[at * 3 + 2]!);
    }
  }
  return going.length > 0 && staying.length > 0;
}

/** The color among `colors` nearest to a pixel: its place in the list. */
function nearestColor(colors: readonly number[], r: number, g: number, b: number): number {
  let best = 0, distance = Infinity;
  for (let at = 0; at < colors.length; at += 3) {
    const own = (colors[at]! - r) ** 2 + (colors[at + 1]! - g) ** 2 + (colors[at + 2]! - b) ** 2;
    if (own < distance) { distance = own; best = at; }
  }
  return best;
}

/**
 * How far a pixel on the edge goes: where its color lies between the nearest color on either side. A photo's edge is a mix
 * of the two, so the share comes out soft where the photo is soft. Sides that look alike say nothing, and the drawn line stays.
 */
function placePixel(data: MendPhoto['data'], at: number, { going, staying }: Sides, drawn: number): number {
  const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
  const to = nearestColor(going, r, g, b), from = nearestColor(staying, r, g, b);
  const dr = going[to]! - staying[from]!, dg = going[to + 1]! - staying[from + 1]!, db = going[to + 2]! - staying[from + 2]!;
  const span = dr * dr + dg * dg + db * db;
  const trust = Math.min(1, Math.max(0, (Math.sqrt(span) - 12) / 24));
  if (trust === 0) return drawn;
  const along = ((r - staying[from]!) * dr + (g - staying[from + 1]!) * dg + (b - staying[from + 2]!) * db) / span;
  return drawn + trust * (Math.min(1, Math.max(0, (along - 0.06) / 0.88)) - drawn);
}
