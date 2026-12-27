/**
 * Carries the laid-in part of an image model's picture to the photo's full size. The model painted a small copy, every
 * pixel anew, so enlarged it is soft where nothing but a color changed. Where the edges of both pictures still agree, the
 * photo's own pixels are taken and only their color follows the reply; the reply's pixels stand only where something is new.
 */
import type { RgbaImage } from '@/lib/marketplace/types';
import { sliceRgbaRect } from './areaEdit';
import type { WrittenPixels } from './layerProgramAdjustments';
import type { GeneralImageMaskedPatchStep } from './operationPlanRunner';

/** Lengths are pixels of the small copy, halved until its long side is under `side`; levels are 0 to 255. */
const CARRY = Object.freeze({
  side: 1800,
  cell: 4,
  /** A redrawn contour is looked for this far away, in squares of `block` cells; one that fits less well than `alike` says nothing. */
  drift: 4,
  block: 2,
  alike: 0.6,
  /** Reach, in cells, of one color rule, and of the seam, which has to see both sides of an edge. */
  reach: 1.6,
  seamReach: 5,
  /** Variance (three channels together) from which a place has edges that can tell something. */
  edges: 60,
  /** A rule leaves contrasts below this many levels as the photo has them. */
  quiet: 6,
  /**
   * Color comes from the reply itself, light only by rule: light would redraw a face. Levels of color finer than the reply's
   * pixels that a rule may add where it changes a color, since small dots lie past everything it was read from.
   */
  fineColor: 5,
  /** How much a place without edges asks its neighbors, near ones first. */
  spread: [1.2, 4, 12, 36],
  spreadFade: 0.08,
  /** Levels by which the colors may differ where a place without edges is the photo still. */
  sameColor: 5,
  /** Agreement from which a place is the photo's own. */
  own: 0.55,
  /**
   * Levels of light between rule and reply from which a pixel is not the photo's after all, so nothing taken away shines
   * through: few where one of the two is plain, more where both are full of detail, which a model never repeats exactly.
   */
  missed: 1.2,
  missedMost: 14,
  missedPerDetail: 1.2,
  /** What is new was painted small: this much of its finest detail is added before it is enlarged. */
  crisp: 0.6,
  /** Grain is taken from the plainest square of the photo with this side; below `leastGrain` levels the photo has none to speak of. */
  grainSide: 48,
  leastGrain: 0.5,
  mostGrain: 9,
});

/** Alpha from which a pixel is solid, as in `laidInReply.ts`. */
const SOLID = 250;

type Field = Float32Array;

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;
const within = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));
const ramp = (value: number, from: number, to: number): number => { const t = within((value - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };

/** Three box passes along both axes, near a Gaussian of `sigma`; the border repeats. */
function smooth(field: Field, width: number, height: number, sigma: number): Field {
  const radius = Math.max(1, Math.round(Math.sqrt(sigma * sigma + 0.25) - 0.49)), span = 2 * radius + 1;
  let from = field, to: Field = new Float32Array(field.length);
  const spare = new Float32Array(field.length), sums = new Float64Array(width);
  for (let round = 0; round < 3; round += 1) {
    for (let y = 0; y < height; y += 1) {
      const start = y * width, last = start + width - 1;
      let sum = from[start]! * (radius + 1);
      for (let i = 1; i <= radius; i += 1) sum += from[Math.min(last, start + i)]!;
      for (let i = start; i <= last; i += 1) {
        spare[i] = sum / span;
        sum += from[Math.min(last, i + radius + 1)]! - from[Math.max(start, i - radius)]!;
      }
    }
    // Down the picture a whole row at a time, or every step would miss the cache.
    const rowAt = (y: number) => within(y, 0, height - 1) * width;
    for (let x = 0; x < width; x += 1) sums[x] = spare[x]! * (radius + 1);
    for (let i = 1; i <= radius; i += 1) for (let x = 0, at = rowAt(i); x < width; x += 1) sums[x]! += spare[at + x]!;
    for (let y = 0; y < height; y += 1) {
      const row = y * width, comes = rowAt(y + radius + 1), goes = rowAt(y - radius);
      for (let x = 0; x < width; x += 1) { to[row + x] = sums[x]! / span; sums[x]! += spare[comes + x]! - spare[goes + x]!; }
    }
    if (round === 0) { from = to; to = new Float32Array(field.length); } else [from, to] = [to, from];
  }
  return from;
}

/** The three channels of a picture as means of `by` x `by` pixels, one after the other, softened a little so that grain is no edge. */
function smallPlanes({ width: w, height: h, data }: RgbaImage, by: number, width: number, height: number): Field[] {
  const planes = [0, 1, 2].map(() => new Float32Array(width * height)), [r, g, b] = planes as [Field, Field, Field], count = new Float32Array(width * height);
  for (let y = 0, at = 0; y < h; y += 1) {
    const row = Math.floor(y / by) * width;
    for (let x = 0; x < w; x += 1, at += 4) { const i = row + Math.floor(x / by); r[i]! += data[at]!; g[i]! += data[at + 1]!; b[i]! += data[at + 2]!; count[i]! += 1; }
  }
  return planes.map(plane => { for (let i = 0; i < plane.length; i += 1) plane[i]! /= count[i]!; return smooth(plane, width, height, 1); });
}

/** One line of a grid with `per` numbers in each cell, between its rows. */
function readRow(field: Field, per: number, width: number, height: number, at: number, into: Field): void {
  const y = within(at, 0, height - 1), y0 = Math.floor(y), t = y - y0, upper = y0 * width * per, lower = Math.min(height - 1, y0 + 1) * width * per;
  for (let i = 0; i < width * per; i += 1) into[i] = field[upper + i]! * (1 - t) + field[lower + i]! * t;
}

/** A grid of small cells read at any point, between them. */
interface Drift { readonly width: number; readonly height: number; readonly size: number; readonly moves: Field }

/** How far the reply drew each contour from where the photo has it: x and y for each square, smooth, since a model shifts whole things. */
function driftOf(own: Field, reply: Field, w: number, h: number): Drift {
  const { drift: far, cell, block } = CARRY, size = cell * block, width = Math.ceil(w / size), height = Math.ceil(h / size), side = 2 * far + 1;
  const x3 = new Float32Array(width * height), y3 = new Float32Array(width * height), sure = new Float32Array(width * height), fits = new Float64Array(side * side), half = size;
  for (let gy = 0, i = 0; gy < height; gy += 1) for (let gx = 0; gx < width; gx += 1, i += 1) {
    const cx = gx * size + size / 2, cy = gy * size + size / 2, x0 = Math.max(far, cx - half), x1 = Math.min(w - far, cx + half), y0 = Math.max(far, cy - half), y1 = Math.min(h - far, cy + half);
    let n = 0, a = 0, aa = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const v = own[y * w + x]!; n += 1; a += v; aa += v * v; }
    const spread = aa - a * a / n;
    if (n < 40 || spread < n * CARRY.edges / 3) continue;
    let best = 0;
    for (let k = 0; k < fits.length; k += 1) {
      const by = (Math.floor(k / side) - far) * w + k % side - far;
      let b = 0, bb = 0, ab = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0, at = y * w + x0; x < x1; x += 2, at += 2) { const v = reply[at + by]!; b += v; bb += v * v; ab += own[at]! * v; }
      const theirs = bb - b * b / n;
      fits[k] = theirs < n ? 0 : (ab - a * b / n) / Math.sqrt(spread * theirs);
      if (fits[k]! > fits[best]!) best = k;
    }
    const fit = fits[best]!, bx = best % side, by = Math.floor(best / side);
    if (fit < CARRY.alike) continue;
    const peak = (before: number, after: number) => { const bend = 2 * fit - before - after; return bend > 1e-6 ? within((after - before) / (2 * bend), -0.5, 0.5) : 0; };
    // At an edge every place along it fits alike, so what counts is how much better than the photo's own place.
    const weight = ((fit - CARRY.alike) / (1 - CARRY.alike)) * Math.min(1, spread / n / 400);
    sure[i] = weight;
    x3[i] = weight * (bx - far + (bx > 0 && bx < side - 1 ? peak(fits[best - 1]!, fits[best + 1]!) : 0));
    y3[i] = weight * (by - far + (by > 0 && by < side - 1 ? peak(fits[best - side]!, fits[best + side]!) : 0));
  }
  const [mx, my, all] = [x3, y3, sure].map(field => smooth(field, width, height, 2)) as [Field, Field, Field], moves = new Float32Array(width * height * 2);
  for (let i = 0; i < all.length; i += 1) { moves[i * 2] = mx[i]! / (all[i]! + 0.02); moves[i * 2 + 1] = my[i]! / (all[i]! + 0.02); }
  return { width, height, size, moves };
}

/** `plane` with every contour back where the photo has it. */
function straightened(plane: Field, w: number, h: number, drift: Drift): Field {
  const out = new Float32Array(plane.length), row = new Float32Array(drift.width * 2);
  for (let y = 0, i = 0; y < h; y += 1) {
    readRow(drift.moves, 2, drift.width, drift.height, (y + 0.5) / drift.size - 0.5, row);
    for (let x = 0; x < w; x += 1, i += 1) {
      const fx = within((x + 0.5) / drift.size - 0.5, 0, drift.width - 1), g0 = Math.floor(fx), t = fx - g0, g1 = Math.min(drift.width - 1, g0 + 1);
      const sx = within(x + row[g0 * 2]! * (1 - t) + row[g1 * 2]! * t, 0, w - 1), sy = within(y + row[g0 * 2 + 1]! * (1 - t) + row[g1 * 2 + 1]! * t, 0, h - 1);
      const x0 = Math.floor(sx), y0 = Math.floor(sy), u = sx - x0, v = sy - y0, a = y0 * w + x0, right = x0 + 1 < w ? 1 : 0, below = y0 + 1 < h ? w : 0;
      out[i] = (plane[a]! * (1 - u) + plane[a + right]! * u) * (1 - v) + (plane[a + below]! * (1 - u) + plane[a + below + right]! * u) * v;
    }
  }
  return out;
}

/** Where the pair of channels lies in the six numbers of a symmetric 3 x 3 matrix. */
const SYMMETRIC = [[0, 1, 2], [1, 3, 4], [2, 4, 5]] as const;

function invert(m: readonly number[], ridge: number): readonly number[] {
  const a = m[0]! + ridge, b = m[1]!, c = m[2]!, d = m[3]! + ridge, e = m[4]!, f = m[5]! + ridge;
  const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, det = a * A + b * B + c * C;
  return [A / det, B / det, C / det, (a * f - c * c) / det, (b * c - a * e) / det, (a * d - b * b) / det];
}

/** Share of what varies in `own` that a linear reading of `other` explains; both as covariances of three channels. */
function explained(own: readonly number[], other: readonly number[], cross: readonly number[], ridge: number): number {
  const [p, q, r, s, t, u] = invert(other, ridge) as [number, number, number, number, number, number], total = own[0]! + own[3]! + own[5]!;
  let read = 0;
  for (let c = 0; c < 3; c += 1) {
    const x = cross[c]!, y = cross[c + 3]!, z = cross[c + 6]!;
    read += x * (p * x + q * y + r * z) + y * (q * x + s * y + t * z) + z * (r * x + t * y + u * z);
  }
  return total <= 0 ? 1 : within(read / total, 0, 1);
}

/** Solves a small symmetric system in place; `m` holds its rows. */
function solve(m: Float64Array, right: Float64Array, n: number): void {
  for (let k = 0; k < n; k += 1) {
    const pivot = m[k * n + k]!;
    for (let r = k + 1; r < n; r += 1) {
      const by = m[r * n + k]! / pivot;
      for (let c = k; c < n; c += 1) m[r * n + c]! -= by * m[k * n + c]!;
      right[r]! -= by * right[k]!;
    }
  }
  for (let k = n - 1; k >= 0; k -= 1) {
    for (let c = k + 1; c < n; c += 1) right[k]! -= m[k * n + c]! * right[c]!;
    right[k]! /= m[k * n + k]!;
  }
}

interface CarriedReply {
  /** The grid of the rules, and how many of its cells a pixel of the pair is wide. */
  readonly width: number;
  readonly height: number;
  readonly perPixel: number;
  /** For each cell, for each channel its share of the photo's three and what is added, then by how many levels fine color may leave the reply's. */
  readonly rules: Field;
  readonly drift: Drift;
  /** On a finer grid: red and blue without the light, as the reply has them and as the rules give them (green follows), and 0 to 1, how much is the photo's own. */
  readonly fine: Readonly<{ width: number; height: number; perPixel: number; points: Field }>;
}

const RULE = 13, FINE = 5;
/** The products of the six planes, three of the photo and three of the reply, each pair once. */
const PAIRS = [0, 1, 2, 3, 4, 5].flatMap(a => [0, 1, 2, 3, 4, 5].slice(a).map(b => [a, b] as const));
const PAIR = Array.from({ length: 36 }, (_, i) => PAIRS.findIndex(([a, b]) => a === Math.min(i % 6, Math.floor(i / 6)) && b === Math.max(i % 6, Math.floor(i / 6))));

/** What six planes have in common around one cell: the photo's three among themselves, the reply's, and the photo's with the reply's. */
interface Common { readonly mean: readonly number[]; readonly oo: readonly number[]; readonly nn: readonly number[]; readonly on: readonly number[] }

const THREE = [0, 1, 2], SIX = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const, NINE = THREE.flatMap(a => THREE.map(b => [a, b] as const));

function commonAt(mean: readonly Field[], product: readonly Field[], weight: Field | null, i: number): Common {
  const by = weight ? 1 / weight[i]! : 1, m = mean.map(field => field[i]! * by), varies = (a: number, b: number) => product[PAIR[a * 6 + b]!]![i]! * by - m[a]! * m[b]!;
  return { mean: m, oo: SIX.map(([a, b]) => varies(a, b)), nn: SIX.map(([a, b]) => varies(a + 3, b + 3)), on: NINE.map(([a, b]) => varies(a, b + 3)) };
}

/** The color rule of one cell. */
function writeRule({ mean: m, oo, on }: Common, rules: Field, at: number): void {
  // Where the photo is plain its own grain stays, as strong as the light there.
  const lit = within((m[3]! + 2 * m[4]! + m[5]! + 32) / (m[0]! + 2 * m[1]! + m[2]! + 32), 0.3, 1.5), inverse = invert(oo, CARRY.quiet ** 2);
  let turned = 0;
  for (let c = 0; c < 3; c += 1) {
    const gap = THREE.map(a => on[a * 3 + c]! - lit * oo[SYMMETRIC[a]![c]!]!);
    let added = m[c + 3]!;
    for (let a = 0; a < 3; a += 1) {
      const change = gap.reduce((sum, value, b) => sum + inverse[SYMMETRIC[a]![b]!]! * value, 0), share = (a === c ? lit : 0) + change;
      rules[at + c * 4 + a] = share;
      turned += change ** 2;
      added -= share * m[a]!;
    }
    rules[at + c * 4 + 3] = added;
  }
  rules[at + 12] = CARRY.fineColor / within(Math.sqrt(turned), 0.03, 1);
}

/** Reads the small pair once: a color rule for each place, and where the reply shows something new. */
function readReply({ before, after }: Pick<OwnDetailJob, 'before' | 'after'>): CarriedReply {
  const { cell } = CARRY, by = Math.max(1, Math.ceil(Math.max(before.width, before.height) / CARRY.side)), w = Math.ceil(before.width / by), h = Math.ceil(before.height / by);
  const width = Math.ceil(w / cell), height = Math.ceil(h / cell), cells = width * height;
  const own = smallPlanes(before, by, w, h), drawn = smallPlanes(after, by, w, h), light = (planes: Field[]) => planes[0]!.map((r, i) => luma(r, planes[1]![i]!, planes[2]![i]!));
  const drift = driftOf(light(own), light(drawn), w, h), planes = [...own, ...drawn.map(plane => straightened(plane, w, h, drift))];
  const perCell = (left: Field, right: Field | null, third: Field | null = null) => {
    const into = new Float32Array(cells);
    for (let y = 0, i = 0; y < h; y += 1) {
      const row = Math.floor(y / cell) * width;
      for (let x = 0; x < w; x += 1, i += 1) into[row + Math.floor(x / cell)]! += (right ? left[i]! * right[i]! : left[i]!) * (third ? third[i]! : 1);
    }
    for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) into[i]! /= Math.min(cell, w - x * cell) * Math.min(cell, h - y * cell);
    return into;
  };
  const means = planes.map(plane => perCell(plane, null)), products = PAIRS.map(([a, b]) => perCell(planes[a]!, planes[b]!)), near = (fields: Field[], sigma: number) => fields.map(field => smooth(field, width, height, sigma));
  const mean = near(means, CARRY.reach), product = near(products, CARRY.reach);

  const rules = new Float32Array(cells * RULE), said = new Float32Array(cells), sure = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const common = commonAt(mean, product, null, i), { mean: m, oo, nn, on } = common, no = NINE.map(([a, b]) => on[b * 3 + a]!);
    writeRule(common, rules, i * RULE);
    const edges = Math.max(oo[0]! + oo[3]! + oo[5]!, nn[0]! + nn[3]! + nn[5]!), seen = edges * edges / (edges * edges + CARRY.edges ** 2);
    const apart = Math.max(Math.abs(m[0]! - m[3]!), Math.abs(m[1]! - m[4]!), Math.abs(m[2]! - m[5]!)), same = Math.max(0, 1 - apart / CARRY.sameColor) * (1 - seen) * 0.5;
    sure[i] = seen + same + 1e-6;
    said[i] = seen * Math.min(explained(nn, oo, on, 4), explained(oo, nn, no, 4)) + same + 0.5e-6;
  }
  const agree = new Float32Array(cells), weight = new Float32Array(cells);
  CARRY.spread.forEach((sigma, step) => {
    const fade = CARRY.spreadFade ** step, a = smooth(said, width, height, sigma), b = smooth(sure, width, height, sigma);
    for (let i = 0; i < cells; i += 1) { agree[i]! += fade * a[i]!; weight[i]! += fade * b[i]!; }
  });
  const isOwn = agree.map((value, i) => (value > CARRY.own * weight[i]! ? 1 : 0));

  // The seam: which colors, in both pictures, lie on which side of it nearby. So it runs along edges and not in blocks.
  const wideMean = near(means, CARRY.seamReach), wideProduct = near(products, CARRY.seamReach), side = smooth(isOwn, width, height, CARRY.seamReach);
  const wideSide = near(means.map(field => field.map((value, i) => value * isOwn[i]!)), CARRY.seamReach), seam = new Float32Array(cells * 7), matrix = new Float64Array(36), right = new Float64Array(6);
  for (let i = 0; i < cells; i += 1) {
    const all = side[i]!;
    let rest = all;
    if (all > 0.002 && all < 0.998) {
      for (let a = 0; a < 6; a += 1) {
        for (let b = 0; b < 6; b += 1) matrix[a * 6 + b] = wideProduct[PAIR[a * 6 + b]!]![i]! - wideMean[a]![i]! * wideMean[b]![i]! + (a === b ? 25 : 0);
        right[a] = wideSide[a]![i]! - all * wideMean[a]![i]!;
      }
      solve(matrix, right, 6);
      for (let a = 0; a < 6; a += 1) { seam[i * 7 + a] = right[a]!; rest -= right[a]! * wideMean[a]![i]!; }
    }
    seam[i * 7 + 6] = rest;
  }

  const points = new Float32Array(w * h * FINE), missed = new Float32Array(w * h), row = new Float32Array(width * RULE), sides = new Float32Array(width * 7), ownSide = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y += 1) {
    readRow(seam, 7, width, height, (y + 0.5) / cell - 0.5, sides);
    for (let x = 0; x < w; x += 1, i += 1) {
      const fx = within((x + 0.5) / cell - 0.5, 0, width - 1), x0 = Math.floor(fx), t = fx - x0, a = x0 * 7, b = Math.min(width - 1, x0 + 1) * 7;
      let on = sides[a + 6]! * (1 - t) + sides[b + 6]! * t;
      for (let k = 0; k < 6; k += 1) on += (sides[a + k]! * (1 - t) + sides[b + k]! * t) * planes[k]![i]!;
      ownSide[i] = ramp(on, 0.35, 0.65);
    }
  }
  // Detail is what is finer than the shading: the soft border of a shadow earns no patience.
  const detail = [own, planes.slice(3)].map(three => {
    const plane = light(three), level = smooth(plane, w, h, 2);
    return smooth(plane.map((value, i) => (value - level[i]!) ** 2), w, h, 2);
  }) as [Field, Field];
  const allowed = detail[0].map((value, i) => within(CARRY.missed + CARRY.missedPerDetail * Math.sqrt(Math.min(value, detail[1][i]!)), CARRY.missed, CARRY.missedMost));
  /** What the rules make of the photo, and which of its pixels they get right enough to stay. */
  const readRules = (): Field => {
    for (let y = 0, i = 0; y < h; y += 1) {
      readRow(rules, RULE, width, height, (y + 0.5) / cell - 0.5, row);
      for (let x = 0; x < w; x += 1, i += 1) {
        const fx = within((x + 0.5) / cell - 0.5, 0, width - 1), x0 = Math.floor(fx), t = fx - x0, a = x0 * RULE, b = Math.min(width - 1, x0 + 1) * RULE;
        const p0 = planes[0]![i]!, p1 = planes[1]![i]!, p2 = planes[2]![i]!, r = planes[3]![i]!, bl = planes[5]![i]!, light = luma(r, planes[4]![i]!, bl);
        const ruled = (k: number) => (row[a + k]! * p0 + row[a + k + 1]! * p1 + row[a + k + 2]! * p2 + row[a + k + 3]!) * (1 - t) + (row[b + k]! * p0 + row[b + k + 1]! * p1 + row[b + k + 2]! * p2 + row[b + k + 3]!) * t;
        const r2 = ruled(0), b2 = ruled(8), light2 = luma(r2, ruled(4), b2), at = i * FINE;
        points[at] = r - light; points[at + 1] = bl - light; points[at + 2] = r2 - light2; points[at + 3] = b2 - light2;
        missed[i] = Math.abs(light - light2);
      }
    }
    return smooth(missed, w, h, 1).map((lost, i) => ownSide[i]! * (1 - ramp(lost, allowed[i]!, allowed[i]! * 2)));
  };
  let stays = readRules();
  if (isOwn.includes(0)) {
    // What is new has colors of its own, and beside it a rule read from both would fit neither. So only what stays is read again.
    const weight = smooth(perCell(stays, null), width, height, CARRY.reach), means2 = near(planes.map(plane => perCell(plane, null, stays)), CARRY.reach);
    const products2 = PAIRS.map(([a, b], k) => (a < 3 ? smooth(perCell(planes[a]!, planes[b]!, stays), width, height, CARRY.reach) : product[k]!));
    for (let i = 0; i < cells; i += 1) if (weight[i]! > 0.03 && weight[i]! < 0.99) writeRule(commonAt(means2, products2, weight, i), rules, i * RULE);
    stays = readRules();
  }
  const share = smooth(stays, w, h, 1);
  for (let i = 0; i < share.length; i += 1) points[i * FINE + 4] = ramp(share[i]!, 0.2, 0.8);
  return { width, height, perPixel: 1 / (cell * by), rules, drift: { ...drift, size: drift.size * by, moves: drift.moves.map(move => move * by) }, fine: { width: w, height: h, perPixel: 1 / by, points } };
}

/** The reply with its finest detail raised, never past its neighbors, so no edge gets a rim. */
function crisp({ width, height, data }: RgbaImage): RgbaImage {
  const out = new Uint8Array(data);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1, at = (y * width + 1) * 4; x < width - 1; x += 1, at += 4) for (let c = at; c < at + 3; c += 1) {
    const here = data[c]!, a = data[c - 4]!, b = data[c + 4]!, up = data[c - width * 4]!, down = data[c + width * 4]!;
    out[c] = within(Math.round(here + CARRY.crisp * (here - (a + b + up + down) / 4)), Math.min(here, a, b, up, down), Math.max(here, a, b, up, down));
  }
  return { width, height, data: out };
}

/** The photo's own grain: what is left of its plainest square without its shading. Null where it has none, or only burnt-out squares are plain. */
function grainOf({ width, height, data }: RgbaImage): Field | null {
  const side = CARRY.grainSide, hop = Math.max(side, Math.floor(Math.max(width, height) / 60)), level = (x: number, y: number) => { const at = (y * width + x) * 4; return luma(data[at]!, data[at + 1]!, data[at + 2]!); };
  const read = (left: number, top: number, step: number) => {
    const grain = new Float32Array(side * side), looked = Math.ceil(side / step) ** 2;
    let sum = 0, rough = 0;
    for (let y = 0; y < side; y += step) for (let x = 0; x < side; x += step) {
      let around = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) around += level(left + x + dx, top + y + dy);
      const here = level(left + x, top + y), over = here - around / 25;
      grain[y * side + x] = over;
      sum += here;
      rough += over * over;
    }
    return { grain, mean: sum / looked, rough: Math.sqrt(rough / looked) };
  };
  const squares: { left: number; top: number; rough: number }[] = [];
  for (let top = 2; top + side + 2 <= height; top += hop) for (let left = 2; left + side + 2 <= width; left += hop) {
    const { mean, rough } = read(left, top, 6);
    if (mean > 40 && mean < 225) squares.push({ left, top, rough });
  }
  if (squares.length < 4) return null;
  // The very plainest may be a surface without grain, so a square from the plainest tenth speaks for the photo.
  const { left, top } = squares.sort((a, b) => a.rough - b.rough)[Math.floor(squares.length * 0.1)]!, { grain, rough } = read(left, top, 1);
  return rough < CARRY.leastGrain || rough > CARRY.mostGrain ? null : grain;
}

/** That grain without end: every square of it is turned and moved by its own place, so none repeats. */
function grainAt(grain: Field, x: number, y: number): number {
  const side = CARRY.grainSide, mix = Math.imul(Math.floor(x / side) * 73856093 ^ Math.floor(y / side) * 19349663, 0x5bd1e995) >>> 0;
  const dx = (x + (mix & 63)) % side, dy = (y + (mix >> 6 & 63)) % side, a = mix & 4096 ? side - 1 - dx : dx, b = mix & 8192 ? side - 1 - dy : dy;
  return grain[mix & 16384 ? a * side + b : b * side + a]!;
}

/** One part of the photo at full size, for a worker: everything in it is plain data. */
export interface OwnDetailJob {
  /** The part as it was, at full size, and how much of the reply shows, 0 to 255 for each of its pixels. */
  readonly photo: RgbaImage;
  readonly cover: Uint8Array;
  /** The same part of the small photo, and as the reply shows it. */
  readonly before: RgbaImage;
  readonly after: RgbaImage;
  readonly grain: Field | null;
}

/** What is left to do once `step` was laid over `photo` and gave `laid`; null for any other step, or when nothing was written. */
export function ownDetailJob(photo: RgbaImage, laid: RgbaImage, step: GeneralImageMaskedPatchStep, written: readonly WrittenPixels[]): OwnDetailJob | null {
  const [part] = written, { workingSource: before, patch: after } = step;
  if (!step.ownDetail || !part || !before || before.width !== after.width || before.height !== after.height || photo === laid) return null;
  const { roi: { width, height }, roi, alpha: cover } = part;
  return { photo: { width, height, data: sliceRgbaRect(photo.data, photo.width, roi) }, cover, before, after, grain: photo.width > step.sourceSize.width ? grainOf(photo) : null };
}

/** `laid` with the finished part in its place, but for the pixels it left out. */
export function withOwnDetail(laid: RgbaImage, { roi: { x, y, width, height } }: WrittenPixels, part: RgbaImage): RgbaImage {
  const data = laid.data.slice();
  for (let row = 0, from = 0; row < height; row += 1) for (let i = 0, to = ((y + row) * laid.width + x) * 4; i < width; i += 1, from += 4, to += 4) {
    if (part.data[from + 3] === 0) continue;
    data[to] = part.data[from]!; data[to + 1] = part.data[from + 1]!; data[to + 2] = part.data[from + 2]!;
  }
  return { ...laid, data };
}

/** Catmull-Rom weights of the four samples around a point `t` past the second. */
function weights(t: number, into: Float64Array): void {
  into[0] = ((-0.5 * t + 1) * t - 0.5) * t; into[1] = (1.5 * t - 2.5) * t * t + 1; into[2] = ((-1.5 * t + 2) * t + 0.5) * t; into[3] = (0.5 * t - 0.5) * t * t;
}

/**
 * The part finished: wherever the reply agrees with the photo, the photo stands in the reply's colors; what is new is the
 * reply, enlarged, with the photo's grain. Pixels it has nothing to say to come back with alpha 0.
 */
export function renderOwnDetail(job: OwnDetailJob): RgbaImage {
  const { photo, cover, grain, before } = job, { width: wide, height: high, data: own } = photo, out = new Uint8Array(own.length), larger = wide > before.width;
  const { width, height, perPixel, rules, drift, fine } = readReply(job), scaleX = before.width / wide, scaleY = before.height / high, { width: sw, height: sh, data: small } = larger ? crisp(job.after) : job.after;
  const row = new Float32Array(width * RULE), points = new Float32Array(fine.width * FINE), moves = new Float32Array(drift.width * 2), wx = new Float64Array(4), wy = new Float64Array(4), drawn = new Float64Array(3);
  for (let y = 0; y < high; y += 1) {
    const at = (y + 0.5) * scaleY;
    readRow(rules, RULE, width, height, at * perPixel - 0.5, row);
    readRow(fine.points, FINE, fine.width, fine.height, at * fine.perPixel - 0.5, points);
    readRow(drift.moves, 2, drift.width, drift.height, at / drift.size - 0.5, moves);
    for (let x = 0; x < wide; x += 1) {
      const to = (y * wide + x) * 4, shown = cover[to >> 2]! / 255;
      // The color under a see-through place is nobody's photo.
      if (shown === 0 || own[to + 3]! < SOLID) continue;
      const across = (x + 0.5) * scaleX, tx = within(across * fine.perPixel - 0.5, 0, fine.width - 1), t0 = Math.floor(tx), v = tx - t0, w = 1 - v, p = t0 * FINE, q = Math.min(fine.width - 1, t0 + 1) * FINE;
      const share = points[p + 4]! * w + points[q + 4]! * v, r = own[to]!, g = own[to + 1]!, b = own[to + 2]!;
      let red = 0, green = 0, blue = 0;
      if (share < 1) {
        const mx = within(across / drift.size - 0.5, 0, drift.width - 1), m0 = Math.floor(mx), t = mx - m0, m1 = Math.min(drift.width - 1, m0 + 1);
        const sx = across - 0.5 + moves[m0 * 2]! * (1 - t) + moves[m1 * 2]! * t, sy = at - 0.5 + moves[m0 * 2 + 1]! * (1 - t) + moves[m1 * 2 + 1]! * t, x0 = Math.floor(sx), y0 = Math.floor(sy);
        weights(sx - x0, wx); weights(sy - y0, wy);
        drawn.fill(0);
        for (let j = 0; j < 4; j += 1) {
          const line = within(y0 + j - 1, 0, sh - 1) * sw;
          for (let i = 0; i < 4; i += 1) { const k = (line + within(x0 + i - 1, 0, sw - 1)) * 4, f = wx[i]! * wy[j]!; drawn[0]! += small[k]! * f; drawn[1]! += small[k + 1]! * f; drawn[2]! += small[k + 2]! * f; }
        }
        const more = grain ? grainAt(grain, x, y) : 0;
        red = (drawn[0]! + more) * (1 - share); green = (drawn[1]! + more) * (1 - share); blue = (drawn[2]! + more) * (1 - share);
      }
      if (share > 0) {
        const fx = within(across * perPixel - 0.5, 0, width - 1), x0 = Math.floor(fx), t = fx - x0, u = 1 - t, l = x0 * RULE, m = Math.min(width - 1, x0 + 1) * RULE;
        const r2 = (row[l]! * r + row[l + 1]! * g + row[l + 2]! * b + row[l + 3]!) * u + (row[m]! * r + row[m + 1]! * g + row[m + 2]! * b + row[m + 3]!) * t;
        const g2 = (row[l + 4]! * r + row[l + 5]! * g + row[l + 6]! * b + row[l + 7]!) * u + (row[m + 4]! * r + row[m + 5]! * g + row[m + 6]! * b + row[m + 7]!) * t;
        const b2 = (row[l + 8]! * r + row[l + 9]! * g + row[l + 10]! * b + row[l + 11]!) * u + (row[m + 8]! * r + row[m + 9]! * g + row[m + 10]! * b + row[m + 11]!) * t;
        const light = luma(r2, g2, b2), most = row[l + 12]! * u + row[m + 12]! * t;
        const cr = points[p]! * w + points[q]! * v + within(r2 - light - points[p + 2]! * w - points[q + 2]! * v, -most, most);
        const cb = points[p + 1]! * w + points[q + 1]! * v + within(b2 - light - points[p + 3]! * w - points[q + 3]! * v, -most, most);
        red += (light + cr) * share; green += (light - (0.299 * cr + 0.114 * cb) / 0.587) * share; blue += (light + cb) * share;
      }
      out[to] = Math.round(r + (within(red, 0, 255) - r) * shown);
      out[to + 1] = Math.round(g + (within(green, 0, 255) - g) * shown);
      out[to + 2] = Math.round(b + (within(blue, 0, 255) - b) * shown);
      out[to + 3] = 255;
    }
  }
  return { width: wide, height: high, data: out };
}
