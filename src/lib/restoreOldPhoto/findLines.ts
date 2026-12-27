import type { Point } from '@/model/types';

import { followFold, followScratch } from './followFold';
import type { RestoreImage } from './restoreTypes';

/**
 * A scratch or the crack of a fold, in the pixels of the picture it was looked for in. Both go down to the white of the paper,
 * so only light lines are looked for: a dark one is far more often a wire, a cable or a seam.
 */
export interface FoundLine {
  readonly points: readonly Point[];
  readonly halfWidth: number;
  /** 0 to 1: how much it looks like damage on the print and how little like a thing in the photo. */
  readonly certainty: number;
  /** The same on a print that is known to be scratched: there a faint line is far more often one scratch more than a thing in the photo. */
  readonly among: number;
  /** Both weighed together with its length and its width, for a print that is known to be scratched: from `LINE.weighed` on it is a scratch. */
  readonly weighed: number;
  /** Whether light and shade lie along it, as beside the crack of a fold. */
  readonly isFold?: boolean;
  /** Whether it shows what no wire or mast has: a dark rim pushed up on both sides of white paper, or the shade of a fold along a line from edge to edge. */
  readonly isPlain?: boolean;
  /** Whether its width changes all along as that of torn paper does. */
  readonly isFrayed?: boolean;
  /** Whether it looks like a deep scratch where the print is known to have one: white paper between dark rims, however lively the ground. */
  readonly isDeep?: boolean;
}

/** Slopes tried on each side of straight down and of straight across. */
const SLOPES = 10;
/** Half the length over which the evidence of a line is summed. */
const HALF_RUN = 10;
/** Mean evidence at which a line is started, and at which it is followed. */
const START = 0.3;
const FOLLOW = 0.14;
const STEP = 4;
/** Steps without evidence that a line may cross: a scratch is patchy. */
const MOST_GAPS = 4;
/** How far to each side a found line keeps others from starting. */
const TAKEN = 3;
const SHORTEST = 0.05;
/** The same for a hair-short scratch, which only a print that is known to be scratched has. */
const SHORT = 0.018;
/** The shortest piece that may be part of a longer line, the widest gap between two of them, and how many points back the way of an end is read. */
const PIECE = 0.025;
const GAP = 0.16;
const REACH_BACK = 8;
/** Levels by which the end of a line still stands out on average. */
const FAINT = 1.5;

interface Evidence { readonly best: Float32Array; readonly slope: Int8Array }

/**
 * How white each pixel is, with rows and columns swapped for the lines that run across. The weakest color counts: on a yellowed
 * print the white of a scratch stands out in blue alone.
 */
function whitenessOf(image: RestoreImage, across: boolean): Float32Array {
  const { width, height, data } = image, white = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4;
    white[across ? x * height + y : y * width + x] = Math.min(data[at]!, data[at + 1]!, data[at + 2]!);
  }
  return white;
}

/**
 * How much each pixel looks like the middle of a thin line running down: by how far it lies over the higher of its two
 * sides, in units of the noise around it. An edge has a side as light as itself, so it gives nothing, and noise gives less
 * than nothing, so it adds up to no line.
 */
function thinness(light: Float32Array, width: number, height: number): Float32Array {
  const raw = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 5; x < width - 5; x += 1) {
    const i = y * width + x, three = (light[i - 1]! + light[i]! + light[i + 1]!) / 3;
    const left = light[i - 2]! + light[i - 3]!, right = light[i + 2]! + light[i + 3]!, farLeft = light[i - 4]! + light[i - 5]!, farRight = light[i + 4]! + light[i + 5]!;
    raw[i] = Math.max(light[i]! - Math.max(left, right) / 2, three - Math.max(farLeft, farRight) / 2);
  }
  // Mean size of the response around each pixel, from sums over blocks.
  const BLOCK = 16, columns = Math.ceil(width / BLOCK), rows = Math.ceil(height / BLOCK), sums = new Float32Array(columns * rows), counts = new Float32Array(columns * rows);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const block = Math.floor(y / BLOCK) * columns + Math.floor(x / BLOCK);
    sums[block]! += Math.min(24, Math.abs(raw[y * width + x]!)); counts[block]! += 1;
  }
  const noise = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
    let sum = 0, count = 0;
    for (let down = -1; down <= 1; down += 1) for (let right = -1; right <= 1; right += 1) {
      const r = row + down, c = column + right;
      if (r < 0 || c < 0 || r >= rows || c >= columns) continue;
      sum += sums[r * columns + c]!; count += counts[r * columns + c]!;
    }
    noise[row * columns + column] = sum / Math.max(1, count);
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, unit = 2.2 * noise[Math.floor(y / BLOCK) * columns + Math.floor(x / BLOCK)]! + 3;
    raw[i] = Math.max(-0.5, Math.min(1, raw[i]! / unit));
  }
  return raw;
}

/** Half the size, for speed. Each cell keeps the stronger of its two columns, so a line one pixel wide loses nothing. */
function halved(thin: Float32Array, width: number, height: number): Float32Array {
  // The stronger of two is over nothing also where there is only noise.
  const NOISE = 0.14, w = width >> 1, h = height >> 1, out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const top = 2 * y * width + 2 * x, under = top + width;
    out[y * w + x] = (Math.max(thin[top]!, thin[top + 1]!) + Math.max(thin[under]!, thin[under + 1]!)) / 2 - NOISE;
  }
  return out;
}

/** The best mean of the evidence along a straight run through each pixel, over all slopes up to 45 degrees off straight down. */
function alongRuns(thin: Float32Array, width: number, height: number): Evidence {
  const best = new Float32Array(width * height).fill(-1), slope = new Int8Array(width * height);
  const sums = new Float32Array((height + 1));
  for (let tried = -SLOPES; tried <= SLOPES; tried += 1) {
    const shift = Int32Array.from({ length: height }, (_, y) => Math.round((tried * y) / SLOPES));
    const from = -Math.max(0, shift[height - 1]!), to = width - Math.min(0, shift[height - 1]!);
    for (let start = from; start < to; start += 1) {
      for (let y = 0; y < height; y += 1) {
        const x = start + shift[y]!;
        sums[y + 1] = sums[y]! + (x >= 0 && x < width ? thin[y * width + x]! : 0);
      }
      for (let y = 0; y < height; y += 1) {
        const x = start + shift[y]!;
        if (x < 0 || x >= width) continue;
        const low = Math.max(0, y - HALF_RUN), high = Math.min(height, y + HALF_RUN + 1), mean = (sums[high]! - sums[low]!) / (2 * HALF_RUN + 1), i = y * width + x;
        if (mean > best[i]!) { best[i] = mean; slope[i] = tried; }
      }
    }
  }
  return { best, slope };
}

interface Seed { readonly at: number; readonly across: boolean; readonly value: number }

/** Follows lines through the evidence, strongest first, and takes what lies along each one out of the search. */
function trace(width: number, height: number, down: Evidence, across: Evidence): Point[][] {
  // One picture for both: `across` is stored with rows and columns swapped.
  const valueAt = (x: number, y: number, isAcross: boolean): number => (isAcross ? across.best[x * height + y]! : down.best[y * width + x]!);
  const directionAt = (x: number, y: number, isAcross: boolean): Point => {
    const s = (isAcross ? across.slope[x * height + y]! : down.slope[y * width + x]!) / SLOPES, length = Math.hypot(1, s);
    return isAcross ? { x: 1 / length, y: s / length } : { x: s / length, y: 1 / length };
  };
  const seeds: Seed[] = [];
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) {
    const a = valueAt(x, y, false), b = valueAt(x, y, true), isAcross = b > a, value = Math.max(a, b);
    if (value < START) continue;
    // Only the crest of the evidence starts a line.
    if (isAcross ? value < valueAt(x, y - 1, true) || value < valueAt(x, y + 1, true) : value < valueAt(x - 1, y, false) || value < valueAt(x + 1, y, false)) continue;
    seeds.push({ at: y * width + x, across: isAcross, value });
  }
  seeds.sort((a, b) => b.value - a.value);
  const taken = new Uint8Array(width * height), lines: Point[][] = [];
  const take = (points: readonly Point[]) => points.forEach((p, i) => {
    const q = points[i + 1] ?? p, steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 2));
    for (let k = 0; k <= steps; k += 1) {
      const cx = Math.round(p.x + ((q.x - p.x) * k) / steps), cy = Math.round(p.y + ((q.y - p.y) * k) / steps);
      for (let dy = -TAKEN; dy <= TAKEN; dy += 1) for (let dx = -TAKEN; dx <= TAKEN; dx += 1) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < width && y < height) taken[y * width + x] = 1;
      }
    }
  });
  /** Which seed's path went over each pixel last: a path that comes back to itself, round a plate or a lamp, ends there. */
  const passed = new Int32Array(width * height).fill(-1);
  const follow = (from: Point, heading: Point, seed: number): Point[] => {
    const points: Point[] = [];
    let at = from, way = heading, gaps = 0;
    while (points.length < width + height) {
      const ahead = { x: at.x + way.x * STEP, y: at.y + way.y * STEP };
      let best = FOLLOW, next: Point | null = null, nextWay = way;
      for (let side = -2; side <= 2; side += 0.5) {
        const x = Math.round(ahead.x - way.y * side), y = Math.round(ahead.y + way.x * side);
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1 || taken[y * width + x]) continue;
        for (const isAcross of [false, true]) {
          const found = directionAt(x, y, isAcross), turn = found.x * way.x + found.y * way.y, straight = Math.abs(turn);
          if (straight < 0.965) continue;
          const value = valueAt(x, y, isAcross) - 0.02 * Math.abs(side) - 2 * (1 - straight);
          if (value > best) { best = value; next = { x, y }; nextWay = turn < 0 ? { x: -found.x, y: -found.y } : found; }
        }
      }
      if (next) {
        if (passed[next.y * width + next.x] === seed) return points;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) passed[(next.y + dy) * width + next.x + dx] = seed;
        gaps = 0; points.push(next); at = next;
        const x = way.x * 0.6 + nextWay.x * 0.4, y = way.y * 0.6 + nextWay.y * 0.4, length = Math.hypot(x, y);
        way = { x: x / length, y: y / length };
      } else {
        gaps += 1; at = ahead;
        if (gaps > MOST_GAPS || at.x < 0 || at.y < 0 || at.x >= width || at.y >= height) return points;
      }
    }
    return points;
  };
  for (const seed of seeds) {
    if (taken[seed.at]) continue;
    const from = { x: seed.at % width, y: Math.floor(seed.at / width) }, heading = directionAt(from.x, from.y, seed.across);
    const points = [...follow(from, { x: -heading.x, y: -heading.y }, seed.at).reverse(), from, ...follow(from, heading, seed.at)];
    take(points);
    lines.push(points);
  }
  const longEdge = Math.max(width, height), from = (least: number) => (points: readonly Point[]): boolean => lengthOf(points) >= least * longEdge;
  return [...joined(lines.filter(from(PIECE)), GAP * longEdge).filter(from(SHORTEST)), ...lines.filter((points) => from(SHORT)(points) && !from(SHORTEST)(points))];
}

/**
 * A fold or a long scratch is lost where the ground is as light as itself, and comes in pieces. Pieces that go on in each
 * other's way are one line.
 */
function joined(pieces: readonly Point[][], most: number): Point[][] {
  const lines = pieces.map((points) => points.slice());
  const wayOut = (points: readonly Point[]): Point => {
    const end = points.at(-1)!, from = points[Math.max(0, points.length - 1 - REACH_BACK)]!, far = Math.hypot(end.x - from.x, end.y - from.y) || 1;
    return { x: (end.x - from.x) / far, y: (end.y - from.y) / far };
  };
  // Every pair of ends that face each other, nearest first; each end is taken once.
  const ends = lines.flatMap((points, line) => [points, points.slice().reverse()].map((way, side) => ({ line, side, at: way.at(-1)!, out: wayOut(way), long: lengthOf(way) })));
  const pairs: { readonly gap: number; readonly one: number; readonly other: number }[] = [];
  ends.forEach((one, i) => ends.forEach((other, j) => {
    if (j <= i || one.line === other.line || one.out.x * other.out.x + one.out.y * other.out.y > -0.985) return;
    const dx = other.at.x - one.at.x, dy = other.at.y - one.at.y, gap = Math.hypot(dx, dy);
    if (gap > Math.min(most, 12 + 0.6 * Math.min(one.long, other.long)) || dx * one.out.x + dy * one.out.y < -4) return;
    if (Math.max(Math.abs(dx * one.out.y - dy * one.out.x), Math.abs(dx * other.out.y - dy * other.out.x)) <= 3 + 0.05 * gap) pairs.push({ gap, one: i, other: j });
  }));
  const isTaken = new Set<number>(), whole = lines.map((_, line) => line);
  for (const { one, other } of pairs.sort((a, b) => a.gap - b.gap)) {
    const from = whole[ends[one]!.line]!, to = whole[ends[other]!.line]!;
    if (from === to || isTaken.has(one) || isTaken.has(other)) continue;
    isTaken.add(one).add(other);
    const first = lines[from]!.at(-1) === ends[one]!.at ? lines[from]! : lines[from]!.reverse(), last = lines[to]![0] === ends[other]!.at ? lines[to]! : lines[to]!.reverse();
    lines[from] = [...first, ...last];
    lines[to] = [];
    whole.forEach((line, i) => { if (line === to) whole[i] = from; });
  }
  return lines.filter((points) => points.length);
}

export const lengthOf = (points: readonly Point[]): number => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y) : 0), 0);
const middleOf = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** What a line shows at one place: its own light and the most of it, how many pixels wide it is there, that of the ground on each side, and that farther out, past the shade of a fold. */
interface Place {
  readonly x: number; readonly y: number; readonly own: number; readonly most: number; readonly wide: number;
  readonly left: number; readonly right: number; readonly farLeft: number; readonly farRight: number;
  /** How much darker the darkest pixel right beside it is than the ground behind that, on each side. */
  readonly rimLeft: number; readonly rimRight: number;
}

const FAR = [27, 31, 35, 39] as const;

const PLACE_STEP = 2;

/** In how many parts a line is looked at when the whole of it convinces nobody, and how sure one of them has to be. */
const PARTS = 8;
const PLAIN_PART = 0.67;

/** Walks a rough path over the full picture, finds the middle of the line at each place, and measures how wide it is. */
function readAlong(light: Float32Array, width: number, height: number, points: readonly Point[]): { readonly places: Place[]; readonly halfWidth: number } {
  const REACH = 14;
  const at = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(width - 1.001, x)), cy = Math.max(0, Math.min(height - 1.001, y)), x0 = Math.floor(cx), y0 = Math.floor(cy), fx = cx - x0, fy = cy - y0, i = y0 * width + x0;
    return (light[i]! * (1 - fx) + light[i + 1]! * fx) * (1 - fy) + (light[i + width]! * (1 - fx) + light[i + width + 1]! * fx) * fy;
  };
  const path: { x: number; y: number; nx: number; ny: number }[] = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const p = points[i]!, q = points[i + 1]!, length = Math.hypot(q.x - p.x, q.y - p.y), before = points[Math.max(0, i - 1)]!, after = points[Math.min(points.length - 1, i + 2)]!;
    const wx = after.x - before.x, wy = after.y - before.y, w = Math.hypot(wx, wy) || 1;
    for (let d = 0; d < length; d += PLACE_STEP) path.push({ x: p.x + ((q.x - p.x) * d) / length, y: p.y + ((q.y - p.y) * d) / length, nx: -wy / w, ny: wx / w });
  }
  const cuts = path.map((p) => Float32Array.from({ length: 2 * REACH + 1 }, (_, k) => at(p.x + p.nx * (k - REACH), p.y + p.ny * (k - REACH))));
  // At each place the lightest spot, over a mean of its neighbors, at most three pixels off the path; then smoothed along it.
  const spots = cuts.map((_, i) => {
    let best = -Infinity, spot = REACH;
    for (let k = REACH - 3; k <= REACH + 3; k += 1) {
      let sum = -1.5 * Math.abs(k - REACH);
      for (let near = -3; near <= 3; near += 1) { const cut = cuts[Math.max(0, Math.min(cuts.length - 1, i + near))]!; sum += cut[k]! - 0.5 * (cut[k - 3]! + cut[k + 3]!); }
      if (sum > best) { best = sum; spot = k; }
    }
    return spot;
  });
  const middles = spots.map((_, i) => { const near = spots.slice(Math.max(0, i - 4), i + 5); return near.reduce((sum, k) => sum + k, 0) / near.length; });
  const mean = new Float64Array(13);
  cuts.forEach((cut, i) => { for (let k = -6; k <= 6; k += 1) { const s = Math.max(0, Math.min(2 * REACH - 0.001, middles[i]! + k)), low = Math.floor(s); mean[k + 6]! += (cut[low]! * (1 - s + low) + cut[low + 1]! * (s - low)) / cuts.length; } });
  // Each side against its own ground: a fold has light on one and shade on the other.
  const peak = Math.max(mean[5]!, mean[6]!, mean[7]!), reachOf = (way: 1 | -1): number => {
    const base = (mean[6 + 5 * way]! + mean[6 + 6 * way]!) / 2;
    let reach = 0.5;
    while (reach < 5 && mean[6 + way * Math.ceil(reach)]! > base + 0.35 * (peak - base)) reach += 1;
    return reach;
  };
  const halfWidth = Math.max(reachOf(1), reachOf(-1));
  const off = Math.min(REACH - 4, Math.ceil(halfWidth) + 2);
  const rimOf = (light: (k: number) => number): number => {
    const from = Math.ceil(halfWidth), ground = (light(from + 5) + light(from + 6) + light(from + 7)) / 3;
    return ground - Math.min(light(from), light(from + 1), light(from + 2), light(from + 3));
  };
  return {
    halfWidth,
    places: path.map((p, i) => {
      const cut = cuts[i]!, m = Math.round(middles[i]!), side = (k: number): number => cut[Math.max(0, Math.min(2 * REACH, k))]!, most = Math.max(side(m), side(m - 1), side(m + 1));
      const far = (way: 1 | -1): number => FAR.reduce((sum, d) => sum + at(p.x + way * d * p.nx, p.y + way * d * p.ny), 0) / FAR.length;
      const ground = Math.max(side(m - off), side(m + off));
      let wide = 0;
      for (let k = -off; k <= off; k += 1) wide += Math.max(0, Math.min(1, (4 * side(m + k) - 2 * (ground + most)) / Math.max(4, most - ground) + 0.5));
      return {
        x: p.x + p.nx * (middles[i]! - REACH), y: p.y + p.ny * (middles[i]! - REACH),
        own: (side(m) + most) / 2, most, wide, rimLeft: rimOf((k) => side(m - k)), rimRight: rimOf((k) => side(m + k)),
        left: (side(m - off) + side(m - off - 1)) / 2, right: (side(m + off) + side(m + off + 1)) / 2, farLeft: far(-1), farRight: far(1),
      };
    }),
  };
}

const over = (place: Place): number => place.own - Math.max(place.left, place.right);
const standsOut = (place: Place): number => place.own - (place.left + place.right) / 2;

/**
 * Cuts off what a path runs on past the ends of the line itself: `clear` is where the line is plain, `whole` also where it goes
 * on faintly. Places are compared by how far the line goes toward white: on pale ground a crack has little room to stand out,
 * and is there all the same.
 */
function withoutTails(places: readonly Place[]): { readonly clear: Place[]; readonly whole: Place[] } {
  const WINDOW = 9, room = (place: Place): number => Math.max(12, 255 - (place.left + place.right) / 2);
  const cover = middleOf(places.map((place) => standsOut(place) / room(place)).sort((a, b) => b - a).slice(0, Math.ceil(places.length / 2)));
  const isThere = places.map((place) => over(place) > Math.max(2, 0.3 * cover * room(place)));
  const share = (from: number): number => { let count = 0; for (let i = from; i < from + WINDOW; i += 1) count += Number(isThere[i] ?? false); return count / WINDOW; };
  let from = 0, to = places.length;
  while (from < to - WINDOW && (share(from) < 0.6 || !isThere[from])) from += 1;
  while (to > from + WINDOW && (share(to - WINDOW) < 0.6 || !isThere[to - 1])) to -= 1;
  const goesOn = (near: readonly Place[]): boolean => near.length > 0 && near.reduce((sum, place) => sum + over(place), 0) > FAINT * near.length;
  let start = from, end = to;
  while (goesOn(places.slice(Math.max(0, start - WINDOW), start))) start -= 1;
  while (goesOn(places.slice(end, end + WINDOW))) end += 1;
  return { clear: places.slice(from, to), whole: places.slice(start, end) };
}

/** What tells damage on a print from a thin thing in the photo. */
interface LineLook {
  /** Part of the long edge. */
  readonly length: number;
  readonly contrast: number;
  readonly halfWidth: number;
  /** How far its two sides lie apart, close by and farther out, as part of its contrast: the shine on an edge has much of it. */
  readonly uneven: number;
  /** How rough the ground is along it. */
  readonly rough: number;
  /** 0 to 1: its own light. Paper is nearly white, the shine on a cable is not. */
  readonly white: number;
  /** How much its light and its width change within a few steps: paper is torn open unevenly, a mast or a wire is made even. */
  readonly flicker: number;
  readonly fray: number;
  /** 0 to 1: a dark rim on both sides, which a deep scratch pushes up. */
  readonly rim: number;
  /** By how much more the ground is lighter on one side than on the other close by than farther out, as a logarithm. */
  readonly bend: number;
  /** The same with its sign: over 0 where the left side is lighter. */
  readonly bendLeft: number;
  /** How clear it is where it is faintest, as part of its contrast: a chance row of light spots has gaps. */
  readonly steady: number;
  /** The part of its way on which it is there at all. */
  readonly there: number;
  /** How much the light of the ground changes along it, as a logarithm: a scratch does not care about the picture and runs on across its edges. */
  readonly across: number;
  /** How much longer it is than the straight way between its ends. */
  readonly bow: number;
  /** 0 to 1: how much it looks like the crack of a fold, with light on one side and shade on the other that are gone farther out. */
  readonly fold: number;
}

const ramp = (value: number, from: number, to: number): number => Math.max(0, Math.min(1, (value - from) / (to - from)));
const meanOf = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
/** The middle of how far values lie apart that are `apart` places from each other, each one the mean of `near` before and after it. */
const changeOf = (values: readonly number[], near: number, apart: number): number => {
  const calm = values.map((_, i) => meanOf(values.slice(Math.max(0, i - near), i + near + 1)));
  return middleOf(calm.slice(apart).map((value, i) => Math.abs(value - calm[i]!)));
};
/** The least fraying of a scratch: a drawn or a stretched line has half of it. */
const FRAYED = 0.25;
/** The fraying of a wire from edge to edge, which is no fold whatever lies above and below it. */
const SMOOTH_EDGE = 0.18;
/** The stretch of the way over which the shade of a fold is averaged: hair and stripes hide it from place to place. */
const STRETCH = 20;
/** The part of its places that may be fainter than what counts as the faintest of a line. */
const FAINTEST = 0.15;

/** `span` is how much of the picture's width or height the line runs over. */
function lookOf(places: readonly Place[], halfWidth: number, longEdge: number, span: number): LineLook {
  const clear = places.map(standsOut).sort((a, b) => a - b), contrast = middleOf(clear), length = lengthOf(places) / longEdge, white = middleOf(places.map(({ most }) => most)) / 255;
  const ground = places.map((place) => (place.left + place.right) / 2), grounds = ground.map((_, i) => meanOf(ground.slice(Math.max(0, i - 4), i + 5))).sort((a, b) => a - b);
  const step = middleOf(places.map((place) => Math.abs(place.left - place.right))), farStep = middleOf(places.map((place) => Math.abs(place.farLeft - place.farRight)));
  // Shade takes a share of the light, so that sides are compared as logarithms.
  const far = places.map((place) => Math.log((place.farLeft + 8) / (place.farRight + 8))), bends = places.map((place, i) => Math.log((place.left + 8) / (place.right + 8)) - far[i]!);
  const middle = middleOf(bends), bend = Math.abs(middle), way = Math.sign(middle);
  const stretches = Array.from({ length: Math.max(1, Math.floor(bends.length / STRETCH)) }, (_, i) => way * meanOf(bends.slice(i * STRETCH, (i + 1) * STRETCH))).sort((a, b) => a - b);
  // A frayed white line from edge to edge is no edge of a thing, so that its shade may be deeper.
  const fray = changeOf(places.map(({ wide }) => wide), 2, 8), isTorn = span > 0.98 && fray > FRAYED && white >= 0.7;
  const isThrough = ramp(span, 0.7, 0.85), chord = Math.hypot(places[0]!.x - places.at(-1)!.x, places[0]!.y - places.at(-1)!.y), isAllAlong = Math.max(ramp(stretches[Math.floor(stretches.length / 4)]!, 0, 0.2), isThrough);
  return {
    length, contrast, halfWidth, white, bend, bendLeft: middle, steady: Math.max(-1, clear[Math.floor(clear.length * FAINTEST)]! / Math.max(4, contrast)), bow: Math.min(0.2, 1 - chord / lengthOf(places)),
    there: places.filter((place) => over(place) > Math.max(2, 0.3 * contrast)).length / places.length,
    across: Math.min(2.5, Math.log((grounds[Math.floor(grounds.length * 0.9)]! + 8) / (grounds[Math.floor(grounds.length * 0.1)]! + 8))),
    uneven: Math.min(step, farStep) / Math.max(4, contrast),
    rough: middleOf(places.slice(2).map((place, i) => (Math.abs(place.left - places[i]!.left) + Math.abs(place.right - places[i]!.right)) / 2)),
    flicker: changeOf(places.map(({ most }) => most), 1, 6), fray,
    rim: ramp(Math.min(middleOf(places.map(({ rimLeft }) => rimLeft)), middleOf(places.map(({ rimRight }) => rimRight))), 0, 8),
    // Paper folds in a straight line.
    fold: isAllAlong * ramp(fray, SMOOTH_EDGE, FRAYED) * ramp(chord / lengthOf(places), 0.9, 0.97) * ramp(bend, 0.1, 0.25) * (isTorn ? 1 - ramp(bend, 1.05, 1.25) : 1 - ramp(bend, 0.55, 0.75)) * ramp(length, 0.12, 0.35) * (1 - (isTorn ? ramp(Math.abs(middleOf(far)), 0.7, 1) : ramp(Math.abs(middleOf(far)), 0.12 + 0.15 * isThrough, 0.35 + 0.15 * isThrough))) * ramp(white, 0.6, 0.75),
  };
}

/**
 * How much a line looks like damage. The first question is whether it looks like a scratch or a fold: long, clear against the
 * roughness of its ground, alone, thin or with a dark rim, as light as paper, and with the same light on both sides or the
 * shade of a fold. The second is asked of what is no fold: whether it is as uneven as torn paper, or a mast, a wire or a
 * railing. The lower answer counts. The weights were fitted on 224 prints made of 28 photos, a third of them without damage and
 * some of those with masts and wires drawn in; each photo was judged by weights fitted without it. `company` is how many
 * lines of its kind run beside it, on average: wood grain, hair and spokes come in packs.
 */
function certaintyOf(look: LineLook, company: number): number {
  const wide = look.halfWidth - 1.5, flicker = Math.log((1 + look.flicker) / 4);
  const damage = 0.26 + 1.26 * Math.log(look.length / 0.1) + 0.92 * Math.log(Math.max(1, look.contrast) / (5 + 5 * look.rough)) - 1.2 * Math.min(3, company)
    - 1.6 * wide + 1.01 * wide * look.rim - 4.23 * Math.min(2, look.uneven) * (1 - look.fold) - 1.6 * Math.max(0, 0.7 - look.white) + 0.82 * flicker + 2.11 * look.fold - 2.17 * ramp(look.bend, 0.5, 0.9) * (1 - look.fold);
  const paper = 1.18 + 0.63 * Math.log(0.1 + look.fray) + 2.36 * flicker - 1.44 * Math.log(Math.max(8, look.contrast) / 40) + 8 * look.fold;
  return 1 / (1 + Math.exp(-Math.min(damage, paper)));
}

/**
 * The same for a print that is known to be scratched, by weights fitted on the same prints with each photo judged by weights
 * fitted without it. At as many false lines it finds a tenth more of the fine scratches and a third more of those in grain.
 * `company` counts only what runs side by side with it, within six degrees: a scratch often crosses a pattern at a small angle.
 */
function amongOf(look: LineLook, company: number): number {
  const wide = look.halfWidth - 1.5;
  const sum = -1.38 - 1.83 * Math.min(3, company) - 2.15 * wide + 1.9 * wide * look.rim - 6.69 * Math.min(2, look.uneven) * (1 - look.fold) - 3 * Math.max(0, 0.7 - look.white)
    + 2.11 * Math.log((1 + look.flicker) / 4) + 4.84 * look.fold - 2.66 * ramp(look.bend, 0.5, 0.9) * (1 - look.fold) - 1.38 * Math.log(Math.max(8, look.contrast) / 40)
    + 0.78 * look.across + 2.62 * look.there + 3.99 * look.steady - 57.8 * look.bow - 43.6 * Math.max(0, 0.15 - look.length);
  return 1 / (1 + Math.exp(-sum));
}

/** The same for a line shorter than `SHORTEST`, fitted in the same way on the short ones: at one false line in ten prints it finds nearly half of them. */
function amongShort(look: LineLook): number {
  const sum = -2.31 + 1.77 * Math.log(Math.max(1, look.contrast) / (5 + 5 * look.rough)) - 0.38 * (look.halfWidth - 1.5) - 0.77 * Math.min(2, look.uneven) - 1.15 * Math.max(0, 0.7 - look.white)
    + 0.55 * Math.log((1 + look.flicker) / 4) - 1.02 * Math.log(Math.max(8, look.contrast) / 40) + 0.72 * look.steady + 11.55 * look.bow;
  return 1 / (1 + Math.exp(-sum));
}

/** `certainty` and `among` as one number for a print that is known to be scratched. Fitted on 105 prints by two hands, each photo judged by weights fitted without it. */
function weighedOf(certainty: number, among: number, { length, halfWidth, fold }: LineLook): number {
  return 1 / (1 + Math.exp(-(2.92 * certainty + 6.16 * among + 0.56 * Math.log(length / 0.1) - 0.95 * Math.min(8, halfWidth) - 2.33 * Number(fold > 0.3) - 2.04)));
}

/** Of 84 clean photos, some with wires and masts drawn in, none has such a line, and half of the prints with deep scratches have one. */
const isPlain = (look: LineLook, among: number): boolean => look.rim >= 0.95 && look.white >= 0.8 && look.steady > 0.4 && look.length >= 0.3 && among >= 0.75;

/** A line that ends right before the edge of the picture goes on to it: there was no evidence left to sum up. */
function toTheEdge(points: readonly Point[], width: number, height: number): Point[] {
  const last = points.length - 1, reach = Math.min(4, last);
  const onward = (from: Point, to: Point): Point[] => {
    const far = Math.hypot(to.x - from.x, to.y - from.y) || 1, dx = (to.x - from.x) / far, dy = (to.y - from.y) / far;
    const left = Math.min(dx ? ((dx > 0 ? width - 1 : 0) - to.x) / dx : Infinity, dy ? ((dy > 0 ? height - 1 : 0) - to.y) / dy : Infinity);
    return left > 0 && left <= 4 * HALF_RUN ? [{ x: to.x + dx * left, y: to.y + dy * left }] : [];
  };
  return [...onward(points[reach]!, points[0]!), ...points, ...onward(points[last - reach]!, points[last]!)];
}

/** All thin light lines of a picture. */
export function thinLines(image: RestoreImage): FoundLine[] {
  const { width, height } = image, down = whitenessOf(image, false), across = whitenessOf(image, true), w = width >> 1, h = height >> 1, longEdge = Math.max(width, height);
  const pointsOf = (places: readonly Place[]): Point[] => places.filter((_, i) => i % 4 === 0 || i === places.length - 1).map(({ x, y }) => ({ x, y }));
  const isThrough = (points: readonly Point[]): boolean => [points[0]!, points.at(-1)!].every(({ x, y }) => Math.min(x, y, width - 1 - x, height - 1 - y) < 0.5);
  const paths = trace(w, h, alongRuns(halved(thinness(down, width, height), width, height), w, h), alongRuns(halved(thinness(across, height, width), height, width), h, w));
  const seenLines = paths.flatMap((half) => {
    const read = readAlong(down, width, height, half.map((p) => ({ x: 2 * p.x + 0.5, y: 2 * p.y + 0.5 }))), { clear, whole } = withoutTails(read.places);
    if (clear.length <= 12 || lengthOf(clear) < SHORT * longEdge) return [];
    const seen = (places: readonly Place[], halfWidth: number, points: readonly Point[], parts: readonly (readonly Place[])[] = []) => {
      const from = points[0]!, to = points.at(-1)!;
      return { look: lookOf(places, halfWidth, longEdge, Math.max(Math.abs(from.x - to.x) / width, Math.abs(from.y - to.y) / height)), clear: pointsOf(places), points, parts: parts.map((part) => ({ look: lookOf(part, halfWidth, longEdge, 0), points: pointsOf(part) })) };
    };
    const line = { ...seen(clear, read.halfWidth, toTheEdge(pointsOf(whole), width, height), partsOf(clear, SHORTEST * longEdge)), plainest: plainestOf(down, width, height, clear, longEdge) }, { bendLeft, white } = line.look;
    if (line.look.fold < 0.1 || white < 0.6) return [line];
    const middle = pointsOf(clear), after = followFold(down, width, height, middle, bendLeft, white * 255), before = followFold(down, width, height, middle.slice().reverse(), -bendLeft, white * 255);
    if (lengthOf(after) + lengthOf(before) < SHORTEST * longEdge) return [line];
    const longer = readAlong(down, width, height, [...before.reverse(), ...middle, ...after]), points = toTheEdge(pointsOf(longer.places), width, height);
    // A fold runs through the whole print. What ends on the way is the edge of a thing.
    return [isThrough(points) ? { ...seen(longer.places, read.halfWidth, points), plainest: null } : line];
  });
  const isShort = ({ look }: { readonly look: LineLook }): boolean => look.length < SHORTEST, found = seenLines.filter((line) => !isShort(line));
  const all = found.map(({ look, clear }) => ({ points: clear, contrast: look.contrast })), beside = linesBeside(all, longEdge / 40, 0.95), along = linesBeside(all, longEdge / 40, 0.995);
  const withEnds = (points: readonly Point[], contrast: number): readonly Point[] =>
    [...followScratch(down, width, height, points.slice().reverse(), contrast).reverse(), ...points, ...followScratch(down, width, height, points, contrast)];
  const stretches = found.flatMap(({ plainest }, line) => (plainest ? [{ ...plainest, contrast: plainest.look.contrast, line }] : []));
  const besideStretch = linesBeside(all, longEdge / 40, 0.95, stretches), alongStretch = linesBeside(all, longEdge / 40, 0.995, stretches);
  const long = found.map(({ points: seen, look, parts }, i) => {
    const company = along[i]!, certainty = certaintyOf(look, beside[i]!), among = amongOf(look, company), line = { look, points: seen, certainty, among, weighed: weighedOf(certainty, among, look) };
    if (Math.max(certainty, among) >= 0.5) return line;
    // A path that runs on along a thing of the photo is two lines. What the scratch in it shows by itself counts on a scratched print only.
    const k = stretches.findIndex((stretch) => stretch.line === i), stretch = stretches[k];
    if (stretch) {
      const own = weighedOf(certaintyOf(stretch.look, besideStretch[k]!), amongOf(stretch.look, alongStretch[k]!), stretch.look);
      if (own > Math.max(line.weighed, LINE.weighed)) return { ...stretch, certainty, among, weighed: own };
    }
    // The way of a scratch may run on along a hair or an edge of the photo. Then its best part tells of it.
    const best = parts.map((part) => ({ ...part, among: amongOf(part.look, company) })).reduce((most, part) => (part.among > most.among ? part : most), { look, points: seen, among: 0 });
    return best.among >= PLAIN_PART ? { ...best, certainty, among: 0.5, weighed: weighedOf(certainty, best.among, best.look) } : line;
  });
  const short = seenLines.filter(isShort).map(({ points, look }) => ({ look, points, certainty: 0, among: amongShort(look), weighed: 0 })).filter(({ among }) => among >= 0.5);
  return [...long, ...short]
    .map(({ look, points, certainty, among, weighed }) => ({ points: Math.max(certainty, among, weighed) < 0.5 || isThrough(points) ? points : withEnds(points, look.contrast), certainty, among, weighed, look }))
    .map(({ points, look, certainty, among, weighed }) => ({ points, halfWidth: look.halfWidth, certainty, among, weighed, isFold: look.fold > 0.3 && isThrough(points), isPlain: isPlain(look, among), isFrayed: look.fray >= FRAYED, isDeep: look.rim >= 0.95 && look.white >= 0.75 && look.length >= 0.2 && look.fray >= FRAYED && look.uneven < 0.5 }));
}

/** Everything from one eighth of a line to another, at least two of them and `least` long. */
function partsOf(places: readonly Place[], least: number): Place[][] {
  const cut = (part: number): number => Math.round((places.length * part) / PARTS), parts: Place[][] = [];
  for (let from = 0; from < PARTS; from += 1) for (let to = from + 2; to <= PARTS; to += 1) if (to - from < PARTS) parts.push(places.slice(cut(from), cut(to)));
  return parts.filter((part) => part.length > 20 && lengthOf(part) >= least);
}

/** How much fainter than its plainest places a path may become and still be the same line, the most of a path that is taken for a part of it, and the shortest one. */
const FAINTER = 0.5;
const WHOLE = 0.85;
const SHORTEST_STRETCH = 0.03;

/** The stretch of a path on which it stands out far more than on the rest: a scratch whose path ran on along the edge of a thing. Null when it is one line all the way. */
function plainestOf(light: Float32Array, width: number, height: number, places: readonly Place[], longEdge: number): { readonly look: LineLook; readonly points: readonly Point[] } | null {
  const NEAR = 6, stands = places.map(standsOut), calm = stands.map((_, i) => meanOf(stands.slice(Math.max(0, i - NEAR), i + NEAR + 1)));
  const least = FAINTER * calm.slice().sort((a, b) => a - b)[Math.floor(0.9 * calm.length)]!;
  let from = 0, to = 0, most = 0, start = 0, sum = 0;
  calm.forEach((value, i) => {
    if (sum <= 0) { sum = 0; start = i; }
    sum += value - least;
    if (sum > most) { most = sum; from = start; to = i + 1; }
  });
  const stretch = places.slice(from, to);
  if (stretch.length < 12 || stretch.length > WHOLE * places.length || lengthOf(stretch) < SHORTEST_STRETCH * longEdge) return null;
  const read = readAlong(light, width, height, stretch.filter((_, i) => i % 4 === 0 || i === stretch.length - 1));
  return { look: lookOf(read.places, read.halfWidth, longEdge, 0), points: read.places.filter((_, i) => i % 4 === 0 || i === read.places.length - 1).map(({ x, y }) => ({ x, y })) };
}

interface Compared { readonly points: readonly Point[]; readonly contrast: number }

/**
 * For each line how many others run beside it in its own direction, on average over its length. `turn` is the cosine of how far theirs may differ. Much fainter ones
 * are not of its kind. `asked` are stretches of some of the lines, asked about instead of the lines themselves.
 */
function linesBeside(lines: readonly Compared[], reach: number, turn: number, asked: readonly (Compared & { readonly line: number })[] = lines.map((one, line) => ({ ...one, line }))): number[] {
  interface Directed { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number; readonly line: number }
  const directedOf = ({ points }: Compared, line: number): Directed[] => points.map((p, i) => {
    const q = points[Math.min(points.length - 1, i + 2)]!, o = points[Math.max(0, i - 2)]!, length = Math.hypot(q.x - o.x, q.y - o.y) || 1;
    return { x: p.x, y: p.y, dx: (q.x - o.x) / length, dy: (q.y - o.y) / length, line };
  });
  // Points by cell, so that each line looks only around itself.
  const cells = new Map<string, Directed[]>(), cellOf = (column: number, row: number): string => `${String(column)},${String(row)}`;
  for (const p of lines.flatMap(directedOf)) { const key = cellOf(Math.floor(p.x / reach), Math.floor(p.y / reach)), cell = cells.get(key); if (cell) cell.push(p); else cells.set(key, [p]); }
  return asked.map((one) => {
    const { line, contrast } = one, points = directedOf(one, line);
    let sum = 0, count = 0;
    points.forEach((p, i) => {
      if (i % 3) return;
      const beside = new Set<number>(), column = Math.floor(p.x / reach), row = Math.floor(p.y / reach);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) for (const other of cells.get(cellOf(column + dx, row + dy)) ?? []) {
        if (other.line === line || lines[other.line]!.contrast < 0.4 * contrast) continue;
        if (Math.hypot(other.x - p.x, other.y - p.y) <= reach && Math.abs(other.dx * p.dx + other.dy * p.dy) > turn) beside.add(other.line);
      }
      sum += beside.size; count += 1;
    });
    return sum / Math.max(1, count);
  });
}

/**
 * Lines that may be damage on the print, most certain first. Of two that run along each other only the surer one stays, and
 * the other keeps what of its way is its own: scratches run into each other. With `isOldPrint` also those that count only where a print is known to be scratched.
 */
export function findLines(image: RestoreImage, least = 0.5, isOldPrint = false): FoundLine[] {
  const sure = ({ certainty, among, weighed }: FoundLine): number => Math.max(certainty, among, isOldPrint ? weighed : 0), longEdge = Math.max(image.width, image.height), kept: FoundLine[] = [];
  const all = thinLines(image), isDeep = isOldPrint && all.some(({ isPlain }) => isPlain);
  for (const line of all.filter((one) => sure(one) > least || (isDeep && one.isDeep)).sort((a, b) => sure(b) - sure(a))) {
    let own: readonly Point[] = line.points;
    for (const other of kept) {
      // A wide line and a fold have flanks. Thin scratches lie side by side.
      const isWide = Boolean(other.isFold) || other.halfWidth > 2, reach = longEdge / (isWide ? 130 : 260);
      const isNear = own.map((p) => other.points.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < reach)), near = isNear.filter(Boolean).length;
      if (near <= own.length / 2) continue;
      own = isWide ? [] : own.slice(Math.max(0, isNear.indexOf(false)), isNear.lastIndexOf(false) + 1);
      if (own.length < 2 || lengthOf(own) < SHORTEST * longEdge) { own = []; break; }
    }
    if (own.length) kept.push(own === line.points ? line : { ...line, points: own });
  }
  return kept;
}

/**
 * Certainty of a line. A print is scratched when one line is plain and long, as part of the long edge, or a fold from edge to edge, or when what several
 * lines have over `besideDamage` adds up to `together`. Of 28 clean photos, as they are and with grain, none has either.
 * These belong to the weights in `certaintyOf`: whoever fits those anew fits these anew.
 */
export const LINE = { alone: 0.832, fold: 0.69, long: 0.2, together: 0.6, besideDamage: 0.5, wide: 0.6, faint: 0.35, among: 0.5, atOdds: 0.15, weighed: 0.5, short: SHORTEST, amongShort: 0.7 } as const;

/** So many lines that all look like scratches make a scratched print as well: each alone may be a wire. Of the same clean photos none has them. */
const SEVERAL = { lines: 3, among: 0.82, long: 0.1 } as const;
/** Half the width of a thin line. */
export const THIN = 2;

/** Whether the lines, each at least `besideDamage` certain, tell by themselves that a print is scratched. One alone with smooth edges is a wire. */
export const showsScratches = (seen: readonly FoundLine[], longEdge: number): boolean =>
  seen.some(({ certainty, points, isFold, isFrayed }) => (isFold || isFrayed) && certainty >= (isFold ? LINE.fold : LINE.alone) && lengthOf(points) >= LINE.long * longEdge)
  || seen.reduce((sum, { certainty }) => sum + certainty - LINE.besideDamage, 0) >= LINE.together
  || seen.filter(({ among, points }) => among >= SEVERAL.among && lengthOf(points) >= SEVERAL.long * longEdge).length >= SEVERAL.lines;

/** A line that is as often a seam or an edge of the photo as damage. A thin one is mended all the same: little is lost if it was none. */
export const isDoubtful = ({ certainty, halfWidth }: FoundLine): boolean => certainty < LINE.wide && halfWidth > THIN;
