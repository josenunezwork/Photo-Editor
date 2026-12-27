import { wayUnder, type Point, type ScratchCover } from './healScratch';
import { evened, sideOf } from './healShade';
import type { SpotHealImage } from './spotHeal';

/**
 * Finds the stain a healing stroke was drawn along: the ring of a coffee cup, spilled wine, the mark of old tape. Such a
 * stain is a film of color, and the picture under it is whole. So nothing is painted over it: each pixel gets back what
 * the film took, and posts, grain and faces stay what they are.
 *
 * The pixels are laid out straight beside the stroke. The light and shadow of a picture hardly change its color, so how
 * far the color is off what lies beside the ring shows how dense the film is. One law for the whole stroke then says what
 * a film that dense takes from each tone. A strap, a cord, writing or a shadow keeps to no such law, and on plain ground
 * a patch from beside it looks better: those strokes keep their dabs.
 */

/** Tones darker than this say nothing about a color. */
const BLACK = 6;
const LOG = Float32Array.from({ length: 256 }, (_, tone) => Math.log(Math.max(tone, BLACK)));
/** Pixels of the way taken together as one row, and rows as one piece of the way. */
const ROWS = 3;
const PIECE = 20;
/** How far beyond the ring the photo is looked at, and how far a stain is followed out from under it. */
const BESIDE = 20;
const PAST = 8;
/** The ring is round: at the sides of a stain it ends this share of its radius past the end of the way. */
const LED_ON = 0.8;
/** How far off the color must be to count as a film, and on which share of the way it must be, in the same direction. */
const LEAST = 0.02;
const MOST_OF_WAY = 0.6;
/** The rows before and after a place that show how dense the film is there, and how its rim may run: pixels aside for each row. */
const ALONG = 7;
const SLOPES = [-1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8];
/** A step in the light is measured across twice this many pixels, where the film changes by at least so much. */
const LAG = 2;
const LEAST_STEP = 0.004;
/** What a film takes where it is densest: no tone becomes lighter, and beyond so much on average no picture is left under it. */
const LIGHTER = -0.05;
const DARKEST = 1;
/** A film takes at most this many times as much light as color. A shadow takes more, and its color hardly tells how much. */
const GRAYEST = 2.5;
/** How rough the ground may be once it is evened, in times of the ground beside it. */
const SMOOTHEST = 0.62;
const ROUGHEST = 1.75;
/** How far light and color may miss the law, as shares of what it takes. */
const LIGHT_MISSES = 1.45;
const COLOR_MISSES = 0.36;
/** How much more than the law a piece of the way may take, or less: the middle one, and most of them. */
const USUAL = 1.25;
const UNUSUAL = 2.2;
/** Pixels over which the evening runs out at both ends. */
const RUN_OUT = 4;

/** The pixels beside a stroke, row by row along the way and in each row from side to side. */
interface Strip {
  readonly way: readonly Point[];
  readonly side: readonly Point[];
  readonly rows: number;
  /** Radius of the ring, pixels on each side of the way, and from side to side. */
  readonly half: number;
  readonly reach: number;
  readonly across: number;
  /** Logarithms: the light, red against green and blue against green. NaN where nothing is known. */
  readonly tones: readonly Float32Array[];
}

/** For the light and both colors: factors for how dense the film is, for its square, and for how much denser than right beside. */
type Law = readonly (readonly number[])[];
interface Film { readonly dense: Float32Array; readonly crisp: Float32Array; readonly law: Law }

const takenBy = (factors: readonly number[], dense: number, crisp = 0): number => factors[0]! * dense + factors[1]! * dense * dense + (factors[2] ?? 0) * crisp;

/** What the film takes from the logarithms of red, green and blue. */
function takenFrom([light, red, blue]: Law, dense: number, crisp: number): [number, number, number] {
  const [r, b] = [takenBy(red!, dense), takenBy(blue!, dense)];
  const green = takenBy(light!, dense, crisp) + (r + b) / 3;
  return [green - r, green, green - b];
}

/** O(n) median matching `Float32Array.prototype.sort()[count >> 1]`, placing `NaN`s at the end. */
function medianOf(values: Float32Array, count: number): number {
  if (!count) return NaN;
  const target = count >> 1;
  let lo = 0, hi = count - 1;
  for (let i = 0; i <= hi;) if (values[i]! === values[i]!) i += 1; else { values[i] = values[hi]!; values[hi] = NaN; hi -= 1; }
  if (target > hi) return NaN;
  while (lo < hi) {
    let a = values[lo]!, b = values[(lo + hi) >> 1]!;
    const c = values[hi]!;
    if (a > b) { const t = a; a = b; b = t; }
    if (b > c) b = a > c ? a : c;
    let i = lo, j = hi;
    while (i <= j) {
      while (values[i]! < b) i += 1;
      while (values[j]! > b) j -= 1;
      if (i <= j) { const tmp = values[i]!; values[i] = values[j]!; values[j] = tmp; i += 1; j -= 1; }
    }
    if (target <= j) hi = j; else if (target >= i) lo = i; else return values[target]!;
  }
  return values[target]!;
}

/** Trimmed mean dropping 30% from each end, sorting `values[0..n-1]` in place with `NaN`s kept at the end. */
function trimMean(values: Float32Array, n: number): number {
  for (let i = 1; i < n; i += 1) if (values[i]! === values[i]!) {
    const v = values[i]!;
    let j = i - 1;
    while (j >= 0 && !(values[j]! <= v)) { values[j + 1] = values[j]!; j -= 1; }
    values[j + 1] = v;
  }
  const cut = Math.floor(n * 0.3);
  let sum = 0; for (let i = cut; i < n - cut; i += 1) sum += values[i]!;
  return sum / (n - cut * 2);
}

/** A factor for each column that makes them add up to the last one. Lines far off the others do not count; `hold` keeps a factor small. */
function factorsOf(lines: Float32Array, hold: readonly number[]): number[] {
  const dims = hold.length, wide = dims + 1, count = lines.length / wide, sparse = Math.ceil(count / 4000);
  const weights = new Float32Array(count).fill(1), off = new Float32Array(count);
  const sample = new Float32Array(sparse ? Math.ceil(count / sparse) : 0), sums = hold.map(() => new Float64Array(wide));
  let factors = hold.map(() => 0);
  for (let round = 0; round < 10; round += 1) {
    if (dims === 2) {
      let s00 = 0, s01 = 0, s02 = 0, s11 = 0, s12 = 0;
      for (let i = 0, b = 0; i < count; i += 1, b += 3) if (weights[i]) {
        const w = weights[i]!, x0 = lines[b]!, x1 = lines[b + 1]!, y = lines[b + 2]!, w0 = w * x0, w1 = w * x1;
        s00 += w0 * x0; s01 += w0 * x1; s02 += w0 * y; s11 += w1 * x1; s12 += w1 * y;
      }
      sums[0]!.set([s00, s01, s02]); sums[1]!.set([s01, s11, s12]);
    } else if (dims === 3) {
      let s00 = 0, s01 = 0, s02 = 0, s03 = 0, s11 = 0, s12 = 0, s13 = 0, s22 = 0, s23 = 0;
      for (let i = 0, b = 0; i < count; i += 1, b += 4) if (weights[i]) {
        const w = weights[i]!, x0 = lines[b]!, x1 = lines[b + 1]!, x2 = lines[b + 2]!, y = lines[b + 3]!;
        const w0 = w * x0, w1 = w * x1, w2 = w * x2;
        s00 += w0 * x0; s01 += w0 * x1; s02 += w0 * x2; s03 += w0 * y;
        s11 += w1 * x1; s12 += w1 * x2; s13 += w1 * y; s22 += w2 * x2; s23 += w2 * y;
      }
      sums[0]!.set([s00, s01, s02, s03]); sums[1]!.set([s01, s11, s12, s13]); sums[2]!.set([s02, s12, s22, s23]);
    } else {
      let s00 = 0, s01 = 0;
      for (let i = 0, b = 0; i < count; i += 1, b += 2) if (weights[i]) { const w0 = weights[i]! * lines[b]!; s00 += w0 * lines[b]!; s01 += w0 * lines[b + 1]!; }
      sums[0]!.set([s00, s01]);
    }
    const all = sums[0]![0]!;
    for (let p = 0; p < dims; p += 1) sums[p]![p] = sums[p]![p]! + all * hold[p]! + 1e-9;
    for (let p = 0; p < dims; p += 1) for (let other = 0; other < dims; other += 1) if (other !== p) {
      const share = sums[other]![p]! / sums[p]![p]!;
      for (let q = p; q < wide; q += 1) sums[other]![q] = sums[other]![q]! - share * sums[p]![q]!;
    }
    factors = sums.map((sum, p) => sum[dims]! / sum[p]!);
    if (round === 9) break;
    const f0 = factors[0] ?? 0, f1 = factors[1] ?? 0, f2 = factors[2] ?? 0;
    if (dims === 2) for (let i = 0, b = 0; i < count; i += 1, b += 3) off[i] = Math.abs(lines[b + 2]! - f0 * lines[b]! - f1 * lines[b + 1]!);
    else if (dims === 3) for (let i = 0, b = 0; i < count; i += 1, b += 4) off[i] = Math.abs(lines[b + 3]! - f0 * lines[b]! - f1 * lines[b + 1]! - f2 * lines[b + 2]!);
    else for (let i = 0, b = 0; i < count; i += 1, b += 2) off[i] = Math.abs(lines[b + 1]! - f0 * lines[b]!);
    let m = 0;
    if (sparse) for (let i = 0; i < count; i += sparse) { sample[m] = off[i]!; m += 1; }
    const far = medianOf(sample, m) * 4 + 1e-6, invFar = 1 / far;
    for (let i = 0; i < count; i += 1) { const o = off[i]!; if (o < far) { const r = o * invFar, u = 1 - r * r; weights[i] = u * u; } else weights[i] = 0; }
  }
  return factors;
}

function layOut({ width, height, data }: SpotHealImage, points: readonly Point[], half: number): Strip | null {
  const way = wayUnder(points, half, Math.round(half * LED_ON), Math.max(ROWS * 12, half * 2));
  if (!way.length) return null;
  const side = sideOf(way, half), rows = Math.floor(way.length / ROWS), reach = half + BESIDE, across = reach * 2 + 1, total = rows * across;
  const t0 = new Float32Array(total), t1 = new Float32Array(total), t2 = new Float32Array(total), count = new Uint8Array(total);
  for (let index = 0; index < rows * ROWS; index += 1) {
    const { x: wx, y: wy } = way[index]!, { x: sx, y: sy } = side[index]!, rowOff = Math.floor(index / ROWS) * across;
    for (let t = 0; t < across; t += 1) {
      const off = t - reach, x = Math.floor(wx + sx * off), y = Math.floor(wy + sy * off), offset = (y * width + x) * 4;
      if (x < 0 || y < 0 || x >= width || y >= height || data[offset + 3] !== 255) continue;
      const red = LOG[data[offset]!]!, green = LOG[data[offset + 1]!]!, blue = LOG[data[offset + 2]!]!, at = rowOff + t;
      count[at] = count[at]! + 1; t0[at] = t0[at]! + (red + green + blue) / 3; t1[at] = t1[at]! + (red - green); t2[at] = t2[at]! + (blue - green);
    }
  }
  for (let at = 0; at < total; at += 1) {
    const n = count[at]!;
    if (n) { t0[at] = t0[at]! / n; t1[at] = t1[at]! / n; t2[at] = t2[at]! / n; } else { t0[at] = NaN; t1[at] = NaN; t2[at] = NaN; }
  }
  return { way, side, rows, half, reach, across, tones: [t0, t1, t2] };
}

/** Picks the slope with smallest 3x5-smoothed variance via three 5-row chunks (`5 * slope` is integer, `2 * ALONG + 1 = 15`). */
function findSlopes(colored: Float32Array, rows: number, across: number, first: number, last: number): Float32Array {
  const total = rows * across, maxLeft = across - 1, f2 = first - 2, l2 = last + 2, padCols = across + 20, colOff = 10;
  const slopes = new Float32Array(total), leastSum = new Float64Array(total).fill(Infinity), rowSum = new Float64Array(total), change = new Float32Array(across);
  const chunkN = new Uint8Array(16 * padCols), chunkS = new Float64Array(16 * padCols), chunkQ = new Float64Array(16 * padCols);
  for (let k = 0; k < SLOPES.length; k += 1) {
    const slope = SLOPES[k]!, dt5 = Math.round(5 * slope), tMinC = f2 - Math.abs(dt5), tMaxC = l2 + Math.abs(dt5);
    for (let pr = 0; pr < rows + 10; pr += 1) {
      const r = pr - 5, cOff = (pr & 15) * padCols + colOff;
      chunkN.fill(0, cOff + tMinC, cOff + tMaxC + 1); chunkS.fill(0, cOff + tMinC, cOff + tMaxC + 1); chunkQ.fill(0, cOff + tMinC, cOff + tMaxC + 1);
      for (let d = Math.max(-2, -r), de = Math.min(2, rows - 1 - r); d <= de; d += 1) {
        const off = slope * d, dl = Math.floor(off), df = off - dl, otherOff = (r + d) * across + dl;
        for (let t = Math.max(tMinC, -dl), te = Math.min(tMaxC, maxLeft - 1 - dl); t <= te; t += 1) {
          const at = otherOff + t, v0 = colored[at]!, v = v0 + (colored[at + 1]! - v0) * df;
          if (v === v) { const ci = cOff + t; chunkN[ci] = chunkN[ci]! + 1; chunkS[ci] = chunkS[ci]! + v; chunkQ[ci] = chunkQ[ci]! + v * v; }
        }
      }
      if (pr < 10) continue;
      const row = pr - 10, c0 = (row & 15) * padCols + colOff - dt5, c1 = ((row + 5) & 15) * padCols + colOff, c2 = ((row + 10) & 15) * padCols + colOff + dt5;
      for (let t = f2; t <= l2; t += 1) {
        const i0 = c0 + t, i1 = c1 + t, i2 = c2 + t, n = chunkN[i0]! + chunkN[i1]! + chunkN[i2]!;
        if (n > 3) { const mean = (chunkS[i0]! + chunkS[i1]! + chunkS[i2]!) / n; change[t] = (chunkQ[i0]! + chunkQ[i1]! + chunkQ[i2]!) / n - mean * mean; }
        else change[t] = 1e3;
      }
      for (let t = first, rowOff = row * across; t <= last; t += 1) rowSum[rowOff + t] = change[t - 2]! + change[t - 1]! + change[t]! + change[t + 1]! + change[t + 2]!;
    }
    for (let row = 0; row < rows; row += 1) {
      const rp = (row > 0 ? row - 1 : 0) * across, rc = row * across, rn = (row + 1 < rows ? row + 1 : rows - 1) * across;
      for (let t = first; t <= last; t += 1) {
        const sum = rowSum[rp + t]! + rowSum[rc + t]! + rowSum[rn + t]!, at = rc + t;
        if (sum < leastSum[at]!) { leastSum[at] = sum; slopes[at] = slope; }
      }
    }
  }
  return slopes;
}

/** The film under the ring. Null when there is none, or something else. */
function filmOn({ rows, half, reach, across, tones }: Strip): Film | null {
  const total = rows * across, tone0 = tones[0]!, tone1 = tones[1]!, tone2 = tones[2]!, some = new Float32Array(128);
  /** The usual tone beside the ring in each row, on one side of it. */
  const beside = (tone: Float32Array, side: 1 | -1): number[] => Array.from({ length: rows }, (_, row) => {
    let n = 0;
    for (let other = Math.max(0, row - 2); other <= Math.min(rows - 1, row + 2); other += 1) for (let out = 2; out < BESIDE; out += 2) {
      const value = tone[other * across + reach + side * (half + out)]!;
      if (value === value) { some[n] = value; n += 1; }
    }
    return n > 6 ? medianOf(some, n) : NaN;
  });
  const ground = tones.map((tone) => {
    const [left, right] = [beside(tone, -1), beside(tone, 1)];
    // Past the edge of the photo there is one side only.
    return { left: Float64Array.from(left, (v, r) => Number.isNaN(v) ? right[r]! : v), more: Float64Array.from(evened(left.map((v, r) => (right[r]! - v) || 0), ALONG)) };
  });
  const g0L = ground[0]!.left, g0M = ground[0]!.more, g1L = ground[1]!.left, g1M = ground[1]!.more, g2L = ground[2]!.left, g2M = ground[2]!.more;
  /** That share as far as only the place tells it. */
  const between = Float64Array.from({ length: across }, (_, t) => Math.max(0, Math.min(1, (t - reach) / (half * 2 + BESIDE) + 0.5)));

  type Color = readonly [red: number, blue: number];
  const pieces = Math.max(3, Math.round(rows / PIECE)), startOf = (piece: number): number => Math.floor(rows * piece / pieces);
  const pieceOff = (tone: Float32Array, gl: Float64Array, gm: Float64Array, p0: number, p1: number, t: number): number => {
    let n = 0;
    for (let row = p0; row < p1; row += 1) for (let u = t - 2, rowOff = row * across, l = gl[row]!, m = gm[row]!; u <= t + 2; u += 2) {
      const value = tone[rowOff + u]! - l - m * between[u]!;
      if (value === value) { some[n] = value; n += 1; }
    }
    return medianOf(some, n) || 0;
  };
  /** Which way the color of each piece is off, where it is that most. */
  const leans = Array.from({ length: pieces }, (_, piece): Color => {
    let mostRed = 0, mostBlue = 0, mostLen = 0;
    for (let t = reach - half + 2, p0 = startOf(piece), p1 = startOf(piece + 1); t <= reach + half - 2; t += 3) {
      const red = pieceOff(tone1, g1L, g1M, p0, p1, t), blue = pieceOff(tone2, g2L, g2M, p0, p1, t), len = red * red + blue * blue;
      if (len > mostLen) { mostRed = red; mostBlue = blue; mostLen = len; }
    }
    return [mostRed, mostBlue];
  });
  /** How far one color goes the way of another; 0 when it goes elsewhere. */
  const goesWith = ([red, blue]: Color, [otherRed, otherBlue]: Color): number => {
    const far = Math.hypot(red, blue) || 1, along = (red * otherRed + blue * otherBlue) / far;
    return Math.abs(red * otherBlue - blue * otherRed) / far < along / 2 ? along : 0;
  };
  const support = (lean: Color): number => leans.reduce((sum, other) => sum + goesWith(lean, other), 0);
  let lean = leans.reduce((best, one) => support(one) > support(best) ? one : best);
  for (let round = 0; round < 3; round += 1) lean = leans.filter((one) => goesWith(lean, one)).reduce<Color>(([r, b], one) => [r + one[0], b + one[1]], [0, 0]);
  if (leans.filter((one) => goesWith(lean, one) > LEAST).length < pieces * MOST_OF_WAY) return null;
  const [toRed, toBlue] = lean.map((value) => value / Math.hypot(...lean)) as [number, number];

  const [first, last] = [reach - half - PAST, reach + half + PAST], colored = new Float32Array(total);
  for (let row = 0; row < rows; row += 1) for (let t = 0, rowOff = row * across, l1 = g1L[row]!, m1 = g1M[row]!, l2 = g2L[row]!, m2 = g2M[row]!; t < across; t += 1) {
    const b = between[t]!;
    colored[rowOff + t] = (tone1[rowOff + t]! - l1 - m1 * b) * toRed + (tone2[rowOff + t]! - l2 - m2 * b) * toBlue;
  }
  // The rims of a stain wander under the ring. Each place is evened along the line on which the color changes least.
  const slopes = findSlopes(colored, rows, across, first, last), maxLeft = across - 1;
  const levels0 = new Float32Array(total), levels1 = new Float32Array(total), levels2 = new Float32Array(total);
  const b0 = new Float32Array(16), b1 = new Float32Array(16), b2 = new Float32Array(16);
  for (let row = 0; row < rows; row += 1) {
    const r0 = Math.max(0, row - ALONG), r1 = Math.min(rows - 1, row + ALONG), rowOff = row * across;
    for (let t = first; t <= last; t += 1) {
      const slope = slopes[rowOff + t]!; let n = 0;
      for (let other = r0, otherOff = r0 * across; other <= r1; other += 1, otherOff += across) {
        const place = t + slope * (other - row), left = Math.floor(place);
        if (left < 0 || left >= maxLeft) continue;
        const at = otherOff + left, frac = place - left, a0 = tone0[at]!, v0 = a0 + (tone0[at + 1]! - a0) * frac;
        if (v0 !== v0) continue;
        const a1 = tone1[at]!, a2 = tone2[at]!;
        b0[n] = v0 - g0L[other]!; b1[n] = a1 + (tone1[at + 1]! - a1) * frac - g1L[other]!; b2[n] = a2 + (tone2[at + 1]! - a2) * frac - g2L[other]!; n += 1;
      }
      if (n >= 4) { levels0[rowOff + t] = trimMean(b0, n); levels1[rowOff + t] = trimMean(b1, n); levels2[rowOff + t] = trimMean(b2, n); }
    }
  }

  const shares = new Float32Array(total), dense = new Float32Array(total), crisp = new Float32Array(total), lineBuf = new Float32Array(rows * (last - first + 7) * 4);
  for (let row = 0; row < rows; row += 1) for (let t = 0, rowOff = row * across; t < across; t += 1) shares[rowOff + t] = between[t]!;
  /** What the light loses where the film gets denser, beside how much denser it gets. */
  const steps = (from: number, to: number): Float32Array => {
    let len = 0;
    for (let row = from; row < to; row += 1) for (let t = first - 3, rowOff = row * across; t <= last + 3; t += 1) {
      const a = rowOff + t - LAG, b = rowOff + t + LAG, da = dense[a]!, db = dense[b]!, diff = db - da, loss = tone0[a]! - tone0[b]!;
      if (Math.abs(diff) >= LEAST_STEP && loss === loss) {
        lineBuf[len] = diff; lineBuf[len + 1] = db * db - da * da; lineBuf[len + 2] = crisp[b]! - crisp[a]!; lineBuf[len + 3] = loss; len += 4;
      }
    }
    return lineBuf.subarray(0, len);
  };
  /** Works out how dense the film is everywhere, and its law from all of that. */
  const settle = (): Law => {
    dense.fill(0); crisp.fill(0);
    for (let row = 0; row < rows; row += 1) {
      const rowOff = row * across, m1 = g1M[row]!, m2 = g2M[row]!;
      for (let side = -1; side <= 1; side += 2) for (let t = side < 0 ? reach : reach + 1; t >= first && t <= last; t += side) {
        const at = rowOff + t, sh = shares[at]!, film = (levels1[at]! - m1 * sh) * toRed + (levels2[at]! - m2 * sh) * toBlue;
        // Beyond the ring only what hangs together with the film under it.
        if (Math.abs(t - reach) > half && film < LEAST) break;
        dense[at] = film * Math.max(0, Math.min(1, film / LEAST - 0.5));
      }
    }
    // Photos keep light at twice the size of color, so a thin rim is sharper in the light than its color says.
    for (let at = 3; at < dense.length - 3; at += 1) if (dense[at]) {
      crisp[at] = dense[at]! - (dense[at - 3]! + dense[at - 2]! + dense[at - 1]! + dense[at + 1]! + dense[at + 2]! + dense[at + 3]!) / 6;
    }
    const colorFactors = (tone: Float32Array, gl: Float64Array, gm: Float64Array): number[] => {
      let len = 0;
      for (let row = 0; row < rows; row += 1) for (let t = first, rowOff = row * across, l = gl[row]!, m = gm[row]!; t <= last; t += 1) {
        const at = rowOff + t, film = dense[at]!;
        if (film <= 0) continue;
        const value = tone[at]! - l - m * shares[at]!;
        if (value === value) { lineBuf[len] = film; lineBuf[len + 1] = film * film; lineBuf[len + 2] = value; len += 3; }
      }
      return factorsOf(lineBuf.subarray(0, len), [0, 0.02]);
    };
    return [factorsOf(steps(0, rows), [0, 0.05, 0.02]), colorFactors(tone1, g1L, g1M), colorFactors(tone2, g2L, g2M)];
  };
  const [light, red, blue] = settle() as [readonly number[], readonly number[], readonly number[]];
  const l0 = light[0]!, l1 = light[1]!, r0 = red[0]!, r1 = red[1]!, b0f = blue[0]!, b1f = blue[1]!;
  // Where the two sides differ, light and color together tell which of them goes on under the film.
  for (let row = 0; row < rows; row += 1) for (let t = first, rowOff = row * across, m0 = g0M[row]!, m1 = g1M[row]!, m2 = g2M[row]!; t <= last; t += 1) {
    const at = rowOff + t, lv0 = levels0[at]!, lv1 = levels1[at]!, lv2 = levels2[at]!, bt = between[t]!;
    let least = Infinity;
    for (let share = 0; share <= 1; share += 0.125) {
      const lit = lv0 - m0 * share, reds = lv1 - m1 * share, blues = lv2 - m2 * share;
      const film = Math.max(0, reds * toRed + blues * toBlue), f2 = film * film;
      const dr = reds - (r0 * film + r1 * f2), db = blues - (b0f * film + b1f * f2);
      const dl = (lit + (l0 * film + l1 * f2)) * 12.5, ds = (share - bt) * 2;
      const misses = (dr * dr + db * db) * 2500 + dl * dl + ds * ds;
      if (misses < least) { least = misses; shares[at] = share; }
    }
  }
  const law = settle();
  let densest = 0; for (let i = 0; i < total; i += 1) if (dense[i]! > densest) densest = dense[i]!;
  const taken = takenFrom(law, densest, 0), darker = (taken[0] + taken[1] + taken[2]) / 3;
  if (!(Math.min(...taken) > LIGHTER && darker < DARKEST && darker < densest * GRAYEST)) return null;
  const lw00 = law[0]![0]!, lw01 = law[0]![1]!, lw02 = law[0]![2]!, lw10 = law[1]![0]!, lw11 = law[1]![1]!, lw20 = law[2]![0]!, lw21 = law[2]![1]!;
  const litBuf = new Float32Array(total);
  for (let at = 0; at < total; at += 1) { const d = dense[at]!; litBuf[at] = d ? tone0[at]! + lw00 * d + lw01 * d * d + lw02 * crisp[at]! : tone0[at]!; }
  const pieceCap = (Math.ceil(rows / pieces) + 1) * across, stepCap = (Math.ceil(rows / pieces) + 1) * (last - first + 7);
  const [insideBuf, outsideBuf, missedBuf, offBuf] = [0, 1, 2, 3].map(() => new Float32Array(pieceCap)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  const lossesBuf = new Float32Array(stepCap * 2), wantedBuf = new Float32Array(stepCap), unlikeBuf = new Float32Array(stepCap);
  /** How the pieces look once the film is taken off: how rough against beside it, how far off the law, and how strong. */
  const seen = Array.from({ length: pieces }, (_, piece) => {
    let insideN = 0, outsideN = 0, missedN = 0, offN = 0;
    const p0 = startOf(piece), p1 = startOf(piece + 1);
    for (let row = p0; row < p1; row += 1) {
      const rowOff = row * across, l1 = g1L[row]!, m1 = g1M[row]!, l2 = g2L[row]!, m2 = g2M[row]!;
      let most = 0;
      for (let t = 0; t < across; t += 1) if (dense[rowOff + t]! > most) most = dense[rowOff + t]!;
      for (let t = 1, cut = most * 0.35, hasNext = row + 1 < rows; t < across - 1; t += 1) {
        const at = rowOff + t, d = dense[at]!, under = d > cut;
        if (!under && Math.abs(t - reach) <= half + 2) continue;
        const hDiff = Math.abs(litBuf[at + 1]! - litBuf[at - 1]!), vDiff = hasNext ? Math.abs(litBuf[at + across]! - litBuf[at]!) || 0 : 0;
        const rough = hDiff > vDiff ? hDiff : vDiff;
        if (rough !== rough) continue;
        if (under) {
          insideBuf[insideN] = rough; insideN += 1;
          const sh = shares[at]!, reds = tone1[at]! - l1 - m1 * sh, blues = tone2[at]! - l2 - m2 * sh;
          const dr = reds - (lw10 * d + lw11 * d * d), db = blues - (lw20 * d + lw21 * d * d);
          missedBuf[missedN] = Math.sqrt(dr * dr + db * db); missedN += 1; offBuf[offN] = Math.sqrt(reds * reds + blues * blues); offN += 1;
        } else { outsideBuf[outsideN] = rough; outsideN += 1; }
      }
    }
    const lines = steps(p0, p1);
    let lossesN = 0, wantedN = 0;
    for (let i = 0; i < lines.length; i += 4) {
      const loss = lw00 * lines[i]! + lw01 * lines[i + 1]! + lw02 * lines[i + 2]!, actual = lines[i + 3]!;
      lossesBuf[lossesN] = loss; lossesBuf[lossesN + 1] = actual; lossesN += 2;
      if (Math.abs(loss) > LEAST * 1.5) { wantedBuf[wantedN] = Math.abs(loss); unlikeBuf[wantedN] = Math.abs(actual - loss); wantedN += 1; }
    }
    return {
      rough: medianOf(insideBuf, insideN) / medianOf(outsideBuf, outsideN), color: medianOf(missedBuf, missedN) / medianOf(offBuf, offN),
      light: medianOf(unlikeBuf, wantedN) / medianOf(wantedBuf, wantedN), strong: lossesN ? factorsOf(lossesBuf.subarray(0, lossesN), [0])[0]! : NaN,
    };
  });
  /** The middle one of what the pieces show, or the one at another share of them. */
  const usual = (what: keyof (typeof seen)[number], at = 0.5): number => {
    const known = seen.map((piece) => piece[what]).filter((value) => !Number.isNaN(value)).sort((a, b) => a - b);
    return known[Math.min(known.length - 1, Math.floor(known.length * at))] ?? NaN;
  };
  const rough = usual('rough');
  const isFilm = rough > SMOOTHEST && rough < ROUGHEST && usual('light') < LIGHT_MISSES && usual('color') < COLOR_MISSES
    && usual('strong') > 1 / USUAL && usual('strong') < USUAL && usual('strong', 0.15) > 1 / UNUSUAL && usual('strong', 0.85) < UNUSUAL;
  return isFilm ? { dense, crisp, law } : null;
}

/** A copy of the photo's pixels with what the film took given back, and where. */
function giveBack({ width, height, data }: SpotHealImage, { way, side, rows, reach, across }: Strip, { dense, crisp, law }: Film): { rect: ScratchCover['rect']; data: Uint8Array } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < way.length; i += 1) { const { x, y } = way[i]!; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const x0 = Math.max(0, Math.floor(minX) - reach), y0 = Math.max(0, Math.floor(minY) - reach);
  const rect = { x: x0, y: y0, w: Math.min(width, Math.ceil(maxX) + reach) - x0, h: Math.min(height, Math.ceil(maxY) + reach) - y0 }, area = rect.w * rect.h;
  // A stroke may come back over its own beginning, as round a ring: there both ways count, and the stronger one says how much.
  const [film, sharp, weight, most] = [0, 1, 2, 3].map(() => new Float32Array(area)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  // Half pixels in both directions, so that none is left out where the way turns.
  for (let index = 0; index <= way.length - 1; index += 0.5) {
    const here = way[Math.floor(index)]!, next = way[Math.ceil(index)]!, aside = side[Math.floor(index)]!;
    const mx = (here.x + next.x) / 2, my = (here.y + next.y) / 2, share = Math.min(1, (index + 0.5) / RUN_OUT, (way.length - 0.5 - index) / RUN_OUT);
    const row = Math.max(0, Math.min(rows - 1, (index - 1) / ROWS)), rowFrac = row % 1, invRow = 1 - rowFrac;
    const above = Math.floor(row) * across, below = Math.ceil(row) * across;
    for (let u = -reach; u < reach; u += 0.5) {
      const x = Math.floor(mx + aside.x * u) - x0, y = Math.floor(my + aside.y * u) - y0;
      if (x < 0 || y < 0 || x >= rect.w || y >= rect.h) continue;
      const left = Math.floor(u) + reach, right = Math.ceil(u) + reach, at = y * rect.w + x;
      film[at] = film[at]! + share * (((dense[above + left]! + dense[above + right]!) * invRow + (dense[below + left]! + dense[below + right]!) * rowFrac) / 2);
      sharp[at] = sharp[at]! + share * (((crisp[above + left]! + crisp[above + right]!) * invRow + (crisp[below + left]! + crisp[below + right]!) * rowFrac) / 2);
      weight[at] = weight[at]! + share; most[at] = Math.max(most[at]!, share);
    }
  }
  const out = new Uint8Array(data);
  for (let i = 0; i < area; i += 1) if (film[i]) {
    const w = weight[i]!, m = most[i]!, taken = takenFrom(law, film[i]! / w, sharp[i]! / w), at = ((y0 + Math.floor(i / rect.w)) * width + x0 + i % rect.w) * 4;
    for (let c = 0; c < 3; c += 1) out[at + c] = Math.max(0, Math.min(255, Math.round(out[at + c]! * Math.exp(taken[c]! * m))));
  }
  return { rect, data: out };
}

/** The photo without the stain a stroke was drawn along, and where it changed. Null when there is no such stain. */
export function findStain(image: SpotHealImage, points: readonly Point[], radius: number): { readonly rect: ScratchCover['rect']; readonly data: Uint8Array } | null {
  const strip = layOut(image, points, Math.ceil(radius));
  const film = strip && filmOn(strip);
  return film && giveBack(image, strip, film);
}
