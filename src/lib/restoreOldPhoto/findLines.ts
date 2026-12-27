import type { Point } from '@/model/types';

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
    if (lengthOf(points) >= SHORTEST * Math.max(width, height)) lines.push(points);
  }
  return lines;
}

export const lengthOf = (points: readonly Point[]): number => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y) : 0), 0);
const middleOf = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** What a line shows at one place: its own light and the most of it, that of the ground on each side, and that farther out, past the shade of a fold. */
interface Place {
  readonly x: number; readonly y: number; readonly own: number; readonly most: number;
  readonly left: number; readonly right: number; readonly farLeft: number; readonly farRight: number;
}

const FAR = [27, 31, 35, 39] as const;

const PLACE_STEP = 2;

/** Walks a rough path over the full picture, finds the middle of the line at each place, and measures how wide it is. */
function readAlong(light: Float32Array, width: number, height: number, points: readonly Point[]): { readonly places: Place[]; readonly halfWidth: number } {
  const REACH = 9;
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
  return {
    halfWidth,
    places: path.map((p, i) => {
      const cut = cuts[i]!, m = Math.round(middles[i]!), side = (k: number): number => cut[Math.max(0, Math.min(2 * REACH, k))]!, most = Math.max(side(m), side(m - 1), side(m + 1));
      const far = (way: 1 | -1): number => FAR.reduce((sum, d) => sum + at(p.x + way * d * p.nx, p.y + way * d * p.ny), 0) / FAR.length;
      return {
        x: p.x + p.nx * (middles[i]! - REACH), y: p.y + p.ny * (middles[i]! - REACH),
        own: (side(m) + most) / 2, most,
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
export interface LineLook {
  /** Part of the long edge. */
  readonly length: number;
  readonly contrast: number;
  readonly halfWidth: number;
  /** How far its two sides lie apart, close by and farther out, as part of its contrast: the shine on an edge has much of it. */
  readonly uneven: number;
  /** How rough the ground is along it. */
  readonly rough: number;
  /** How many lines of its kind run beside it, on average: wood grain, hair and spokes come in packs. */
  readonly company: number;
  /** 0 to 1: lighter than all but the odd spot of the photo, as the bare paper of a print is. */
  readonly paper: number;
  /** Whether it runs from one edge of the picture to another. */
  readonly isAcross: boolean;
  /** 0 to 1: its own light. Paper is nearly white, the shine on a cable is not. */
  readonly white: number;
}

export interface Candidate { readonly line: FoundLine; readonly look: LineLook }

const ramp = (value: number, from: number, to: number): number => Math.max(0, Math.min(1, (value - from) / (to - from)));

/** How much a line of this light looks like bare paper. Thin things do not count for the photo: not scratches, not dust. */
function paperOf(light: Float32Array, width: number, height: number): (own: number) => number {
  const REACH = 4, lighter = new Float64Array(257);
  let all = 0;
  for (let y = REACH; y < height - REACH; y += 2) for (let x = REACH; x < width - REACH; x += 2) {
    const i = y * width + x, broad = Math.min(light[i]!, Math.max(light[i - REACH]!, light[i + REACH]!), Math.max(light[i - REACH * width]!, light[i + REACH * width]!));
    lighter[Math.floor(broad)]! += 1; all += 1;
  }
  for (let level = 254; level >= 0; level -= 1) lighter[level]! += lighter[level + 1]!;
  return (own) => ramp(-Math.log10(Math.max(1e-6, lighter[Math.max(0, Math.min(255, Math.round(own)))]! / Math.max(1, all))), 2.4, 3) * ramp(own, 140, 180);
}

function lookOf(places: readonly Place[], halfWidth: number, longEdge: number): Omit<LineLook, 'company' | 'paper' | 'isAcross' | 'white'> {
  const contrast = middleOf(places.map(standsOut));
  const step = middleOf(places.map((place) => Math.abs(place.left - place.right))), farStep = middleOf(places.map((place) => Math.abs(place.farLeft - place.farRight)));
  return {
    length: lengthOf(places) / longEdge, contrast, halfWidth,
    // A fold has shade on one side, but farther out its sides are alike.
    uneven: Math.min(step, farStep) / Math.max(4, contrast),
    rough: middleOf(places.slice(2).map((place, i) => (Math.abs(place.left - places[i]!.left) + Math.abs(place.right - places[i]!.right)) / 2)),
  };
}

/**
 * How much a line looks like damage: long, clear against the roughness of its ground, alone, thin, as white as paper, and with
 * the same light on both sides. The weights were fitted on 42 photos, as they are and faded, on which 430 scratches and folds
 * were drawn; each photo was judged by weights fitted without it. Only the last one was set by hand: a print folds and bends
 * from edge to edge, and hardly anything in a photo runs like that. Width and whiteness were weighed again on 112 prints with deep
 * scratches as well: those are wide, and what tells them from the shine on a rim is that they are as white as paper.
 */
function certaintyOf(look: LineLook): number {
  const score = 0.6 + 1.8 * Math.log(look.length / 0.1) + Math.log(Math.max(1, look.contrast) / (5 + 5 * look.rough))
    - 2.05 * Math.min(3, look.company) - 1.6 * (look.halfWidth - 1.5) - 4.6 * Math.min(2, look.uneven) + 2.55 * look.paper + 0.8 * ramp(look.white, 0.6, 1) + 2 * Number(look.isAcross);
  return 1 / (1 + Math.exp(-score));
}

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

/** All thin light lines of a picture, with what each looks like. */
export function thinLines(image: RestoreImage): Candidate[] {
  const { width, height } = image, down = whitenessOf(image, false), across = whitenessOf(image, true), w = width >> 1, h = height >> 1;
  const longEdge = Math.max(width, height), paper = paperOf(down, width, height);
  const pointsOf = (places: readonly Place[]): Point[] => places.filter((_, i) => i % 4 === 0 || i === places.length - 1).map(({ x, y }) => ({ x, y }));
  const paths = trace(w, h, alongRuns(halved(thinness(down, width, height), width, height), w, h), alongRuns(halved(thinness(across, height, width), height, width), h, w));
  const found = paths.flatMap((half) => {
    const { places, halfWidth } = readAlong(down, width, height, half.map((p) => ({ x: 2 * p.x + 0.5, y: 2 * p.y + 0.5 }))), { clear, whole } = withoutTails(places);
    if (clear.length <= 12 || lengthOf(clear) < SHORTEST * longEdge) return [];
    const points = toTheEdge(pointsOf(whole), width, height), isAcross = [points[0]!, points.at(-1)!].every(({ x, y }) => Math.min(x, y, width - 1 - x, height - 1 - y) < 0.5);
    return [{ look: { ...lookOf(clear, halfWidth, longEdge), paper: paper(middleOf(clear.map(({ most }) => most))), white: middleOf(clear.map(({ most }) => most)) / 255, isAcross }, clear: pointsOf(clear), points }];
  });
  const beside = linesBeside(found.map(({ look, clear }) => ({ points: clear, contrast: look.contrast })), longEdge / 40);
  return found.map(({ points, ...one }, i) => {
    const look = { ...one.look, company: beside[i]! };
    return { look, line: { points, halfWidth: look.halfWidth, certainty: certaintyOf(look) } };
  });
}

/** For each line how many others run beside it, on average over its length. Much fainter ones are not of its kind. */
function linesBeside(lines: readonly { readonly points: readonly Point[]; readonly contrast: number }[], reach: number): number[] {
  interface Directed { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number; readonly line: number }
  const directed = lines.map(({ points }, line) => points.map((p, i): Directed => {
    const q = points[Math.min(points.length - 1, i + 2)]!, o = points[Math.max(0, i - 2)]!, length = Math.hypot(q.x - o.x, q.y - o.y) || 1;
    return { x: p.x, y: p.y, dx: (q.x - o.x) / length, dy: (q.y - o.y) / length, line };
  }));
  // Points by cell, so that each line looks only around itself.
  const cells = new Map<string, Directed[]>(), cellOf = (column: number, row: number): string => `${String(column)},${String(row)}`;
  for (const p of directed.flat()) { const key = cellOf(Math.floor(p.x / reach), Math.floor(p.y / reach)), cell = cells.get(key); if (cell) cell.push(p); else cells.set(key, [p]); }
  return directed.map((points, line) => {
    let sum = 0, count = 0;
    points.forEach((p, i) => {
      if (i % 3) return;
      const beside = new Set<number>(), column = Math.floor(p.x / reach), row = Math.floor(p.y / reach);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) for (const other of cells.get(cellOf(column + dx, row + dy)) ?? []) {
        if (other.line === line || lines[other.line]!.contrast < 0.4 * lines[line]!.contrast) continue;
        if (Math.hypot(other.x - p.x, other.y - p.y) <= reach && Math.abs(other.dx * p.dx + other.dy * p.dy) > 0.95) beside.add(other.line);
      }
      sum += beside.size; count += 1;
    });
    return sum / Math.max(1, count);
  });
}

/** Lines that may be damage on the print, most certain first. Of two that run along each other only the surer one stays. */
export function findLines(image: RestoreImage, least = 0.5): FoundLine[] {
  const kept: FoundLine[] = [], flank = Math.max(image.width, image.height) / 130;
  for (const { line } of thinLines(image).filter((candidate) => candidate.line.certainty > least).sort((a, b) => b.line.certainty - a.line.certainty)) {
    const isFlank = kept.some((other) => {
      const near = line.points.filter((p) => other.points.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < flank));
      return near.length > line.points.length / 2;
    });
    if (!isFlank) kept.push(line);
  }
  return kept;
}
