import { wayUnder, type Point, type ScratchCover } from './healScratch';
import { evened, middleOf, sideOf } from './healShade';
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

interface Film {
  readonly dense: Float32Array;
  readonly crisp: Float32Array;
  readonly law: Law;
}

const takenBy = (factors: readonly number[], dense: number, crisp = 0): number => factors[0]! * dense + factors[1]! * dense * dense + (factors[2] ?? 0) * crisp;

/** What the film takes from the logarithms of red, green and blue. */
function takenFrom([light, red, blue]: Law, dense: number, crisp: number): [number, number, number] {
  const [r, b] = [takenBy(red!, dense), takenBy(blue!, dense)];
  const green = takenBy(light!, dense, crisp) + (r + b) / 3;
  return [green - r, green, green - b];
}

/** A factor for each column that makes them add up to the last one. Lines far off the others do not count; `hold` keeps a factor small. */
function factorsOf(lines: Float32Array, hold: readonly number[]): number[] {
  const m = hold.length, wide = m + 1, count = lines.length / wide, weights = new Float32Array(count).fill(1), off = new Float32Array(count);
  const sparse = Math.ceil(count / 4000), sample = new Float32Array(Math.ceil(count / sparse)), sums = new Float64Array(m * wide), factors = new Array<number>(m).fill(0);
  for (let round = 0; round < 10; round += 1) {
    sums.fill(0);
    for (let i = 0; i < count; i += 1) if (weights[i]) for (let p = 0; p < m; p += 1) {
      const share = weights[i]! * lines[i * wide + p]!;
      for (let q = 0; q < wide; q += 1) sums[p * wide + q] = sums[p * wide + q]! + share * lines[i * wide + q]!;
    }
    const all = sums[0]!;
    for (let p = 0; p < m; p += 1) sums[p * wide + p] = sums[p * wide + p]! + all * hold[p]! + 1e-9;
    for (let p = 0; p < m; p += 1) for (let other = 0; other < m; other += 1) if (other !== p) {
      const share = sums[other * wide + p]! / sums[p * wide + p]!;
      for (let q = p; q < wide; q += 1) sums[other * wide + q] = sums[other * wide + q]! - share * sums[p * wide + q]!;
    }
    for (let p = 0; p < m; p += 1) factors[p] = sums[p * wide + m]! / sums[p * wide + p]!;
    for (let i = 0; i < count; i += 1) {
      let rest = lines[i * wide + m]!;
      for (let p = 0; p < m; p += 1) rest -= factors[p]! * lines[i * wide + p]!;
      off[i] = Math.abs(rest);
    }
    let sLen = 0;
    for (let i = 0; i < count; i += sparse) sample[sLen++] = off[i]!;
    const far = middleOf(sample, sLen) * 4 + 1e-6;
    for (let i = 0; i < count; i += 1) { const u = 1 - (off[i]! / far) ** 2; weights[i] = u > 0 ? u * u : 0; }
  }
  return factors;
}

function layOut({ width, height, data }: SpotHealImage, points: readonly Point[], half: number): Strip | null {
  const way = wayUnder(points, half, Math.round(half * LED_ON), Math.max(ROWS * 12, half * 2));
  if (!way.length) return null;
  const side = sideOf(way, half);
  const rows = Math.floor(way.length / ROWS);
  const reach = half + BESIDE;
  const across = reach * 2 + 1;
  const t0 = new Float32Array(rows * across), t1 = new Float32Array(rows * across), t2 = new Float32Array(rows * across);
  const tones = [t0, t1, t2];
  const count = new Uint8Array(rows * across);
  for (let index = 0; index < rows * ROWS; index += 1) {
    const wx = way[index]!.x, wy = way[index]!.y, sx = side[index]!.x, sy = side[index]!.y, rowBase = Math.floor(index / ROWS) * across;
    for (let t = 0; t < across; t += 1) {
      const dt = t - reach, x = Math.floor(wx + sx * dt), y = Math.floor(wy + sy * dt);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const offset = (y * width + x) * 4;
      if (data[offset + 3] !== 255) continue;
      const red = LOG[data[offset]!]!, green = LOG[data[offset + 1]!]!, blue = LOG[data[offset + 2]!]!;
      const at = rowBase + t;
      count[at] = count[at]! + 1;
      t0[at] = t0[at]! + (red + green + blue) / 3;
      t1[at] = t1[at]! + red - green;
      t2[at] = t2[at]! + blue - green;
    }
  }
  for (let at = 0; at < count.length; at += 1) {
    const c = count[at]!;
    if (c) { const inv = 1 / c; t0[at] = t0[at]! * inv; t1[at] = t1[at]! * inv; t2[at] = t2[at]! * inv; }
    else { t0[at] = NaN; t1[at] = NaN; t2[at] = NaN; }
  }
  return { way, side, rows, half, reach, across, tones };
}

/** The film under the ring. Null when there is none, or something else. */
function filmOn({ rows, half, reach, across, tones }: Strip): Film | null {
  /** Room for the values of which the middle one is asked. */
  const some = new Float32Array(128);
  /** The usual tone beside the ring in each row, on one side of it. */
  const beside = (tone: Float32Array, side: 1 | -1): number[] => Array.from({ length: rows }, (_, row) => {
    let n = 0;
    for (let other = Math.max(0, row - 2); other <= Math.min(rows - 1, row + 2); other += 1) for (let out = 2; out < BESIDE; out += 2) {
      const value = tone[other * across + reach + side * (half + out)]!;
      if (!Number.isNaN(value)) { some[n] = value; n += 1; }
    }
    return n > 6 ? middleOf(some, n) : NaN;
  });
  const ground = tones.map((tone) => {
    const [left, right] = [beside(tone, -1), beside(tone, 1)];
    // Past the edge of the photo there is one side only.
    return { left: left.map((value, row) => Number.isNaN(value) ? right[row]! : value), more: evened(left.map((value, row) => (right[row]! - value) || 0), ALONG) };
  });
  /** How far a place is off its ground, which has `share` of what the right side has more than the left one. */
  const offGround = (c: number, row: number, t: number, share: number): number => tones[c]![row * across + t]! - ground[c]!.left[row]! - ground[c]!.more[row]! * share;
  /** That share as far as only the place tells it. */
  const between = Array.from({ length: across }, (_, t) => Math.max(0, Math.min(1, (t - reach) / (half * 2 + BESIDE) + 0.5)));

  type Color = readonly [red: number, blue: number];
  const pieces = Math.max(3, Math.round(rows / PIECE));
  const startOf = (piece: number): number => Math.floor(rows * piece / pieces);
  /** Which way the color of each piece is off, where it is that most. */
  const leans = Array.from({ length: pieces }, (_, piece): Color => {
    let most: Color = [0, 0];
    for (let t = reach - half + 2; t <= reach + half - 2; t += 3) {
      const [red, blue] = [1, 2].map((c) => {
        let n = 0;
        for (let row = startOf(piece); row < startOf(piece + 1); row += 1) for (let u = t - 2; u <= t + 2; u += 2) {
          const value = offGround(c, row, u, between[u]!);
          if (!Number.isNaN(value)) { some[n] = value; n += 1; }
        }
        return middleOf(some, n) || 0;
      }) as [number, number];
      if (Math.hypot(red, blue) > Math.hypot(...most)) most = [red, blue];
    }
    return most;
  });
  /** How far one color goes the way of another; 0 when it goes elsewhere. */
  const goesWith = ([red, blue]: Color, [otherRed, otherBlue]: Color): number => {
    const far = Math.hypot(red, blue) || 1;
    const along = (red * otherRed + blue * otherBlue) / far;
    return Math.abs(red * otherBlue - blue * otherRed) / far < along / 2 ? along : 0;
  };
  const support = (lean: Color): number => leans.reduce((sum, other) => sum + goesWith(lean, other), 0);
  let lean = leans.reduce((best, one) => support(one) > support(best) ? one : best);
  for (let round = 0; round < 3; round += 1) {
    lean = leans.filter((one) => goesWith(lean, one)).reduce<Color>(([red, blue], one) => [red + one[0], blue + one[1]], [0, 0]);
  }
  if (leans.filter((one) => goesWith(lean, one) > LEAST).length < pieces * MOST_OF_WAY) return null;
  const [toRed, toBlue] = lean.map((value) => value / Math.hypot(...lean)) as [number, number];

  const [first, last] = [reach - half - PAST, reach + half + PAST];
  const colored = new Float32Array(rows * across);
  for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) {
    colored[row * across + t] = offGround(1, row, t, between[t]!) * toRed + offGround(2, row, t, between[t]!) * toBlue;
  }
  // The rims of a stain wander under the ring. Each place is evened along the line on which the color changes least.
  const changes = SLOPES.map((slope) => {
    const out = new Float32Array(rows * across).fill(1e3);
    for (let row = 0; row < rows; row += 1) {
      const r0 = Math.max(0, row - ALONG), r1 = Math.min(rows - 1, row + ALONG), rOff = row * across;
      for (let t = first - 2; t <= last + 2; t += 1) {
        let n = 0, sum = 0, squares = 0;
        for (let other = r0; other <= r1; other += 1) {
          const place = t + slope * (other - row), left = Math.floor(place);
          if (left < 0 || left >= across - 1) continue;
          const at = other * across + left, value = colored[at]! + (colored[at + 1]! - colored[at]!) * (place - left);
          if (value === value) { n += 1; sum += value; squares += value * value; }
        }
        if (n > 3) out[rOff + t] = squares / n - (sum / n) ** 2;
      }
    }
    return out;
  });
  const slopes = new Float32Array(rows * across), nSlopes = SLOPES.length;
  for (let row = 0; row < rows; row += 1) {
    const rPrev = Math.max(0, row - 1) * across, rCur = row * across, rNext = Math.min(rows - 1, row + 1) * across;
    for (let t = first; t <= last; t += 1) {
      let least = Infinity, bestSlope = 0;
      for (let k = 0; k < nSlopes; k += 1) {
        const change = changes[k]!;
        let sum = 0;
        for (let u = t - 2; u <= t + 2; u += 1) sum += change[rPrev + u]! + change[rCur + u]! + change[rNext + u]!;
        if (sum < least) { least = sum; bestSlope = SLOPES[k]!; }
      }
      slopes[rCur + t] = bestSlope;
    }
  }
  const levels = tones.map((tone, c) => {
    const out = new Float32Array(rows * across), leftGround = ground[c]!.left;
    for (let row = 0; row < rows; row += 1) {
      const r0 = Math.max(0, row - ALONG), r1 = Math.min(rows - 1, row + ALONG), rOff = row * across;
      for (let t = first; t <= last; t += 1) {
        const slope = slopes[rOff + t]!;
        let n = 0;
        for (let other = r0; other <= r1; other += 1) {
          const place = t + slope * (other - row), left = Math.floor(place);
          if (left < 0 || left >= across - 1) continue;
          const at = other * across + left, value = tone[at]! + (tone[at + 1]! - tone[at]!) * (place - left);
          if (value === value) some[n++] = value - leftGround[other]!;
        }
        if (n < 4) continue;
        for (let i = 1; i < n; i += 1) {
          const v = some[i]!; let j = i - 1;
          while (j >= 0 && some[j]! > v) { some[j + 1] = some[j]!; j -= 1; }
          some[j + 1] = v;
        }
        const cut = Math.floor(n * 0.3);
        let sum = 0;
        for (let i = cut; i < n - cut; i += 1) sum += some[i]!;
        out[rOff + t] = sum / (n - cut * 2);
      }
    }
    return out;
  });

  const shares = new Float32Array(rows * across);
  for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) shares[row * across + t] = between[t]!;
  const dense = new Float32Array(rows * across);
  const crisp = new Float32Array(rows * across);
  /** What the light loses where the film gets denser, beside how much denser it gets. */
  const steps = (from: number, to: number): Float32Array => {
    const lines: number[] = [], litTone = tones[0]!;
    for (let row = from; row < to; row += 1) {
      const rOff = row * across;
      for (let t = first - 3; t <= last + 3; t += 1) {
        const a = rOff + t - LAG, b = rOff + t + LAG, dd = dense[b]! - dense[a]!;
        if (Math.abs(dd) < LEAST_STEP) continue;
        const loss = litTone[a]! - litTone[b]!;
        if (loss === loss) lines.push(dd, dense[b]! * dense[b]! - dense[a]! * dense[a]!, crisp[b]! - crisp[a]!, loss);
      }
    }
    return Float32Array.from(lines);
  };
  /** Works out how dense the film is everywhere, and its law from all of that. */
  const settle = (): Law => {
    dense.fill(0);
    crisp.fill(0);
    const l1 = levels[1]!, l2 = levels[2]!, m1 = ground[1]!.more, m2 = ground[2]!.more;
    for (let row = 0; row < rows; row += 1) {
      const rOff = row * across, mr = m1[row]!, mb = m2[row]!;
      for (const side of [-1, 1]) for (let t = side < 0 ? reach : reach + 1; t >= first && t <= last; t += side) {
        const at = rOff + t, sh = shares[at]!;
        const film = (l1[at]! - mr * sh) * toRed + (l2[at]! - mb * sh) * toBlue;
        // Beyond the ring only what hangs together with the film under it.
        if (Math.abs(t - reach) > half && film < LEAST) break;
        dense[at] = film * Math.max(0, Math.min(1, film / LEAST - 0.5));
      }
    }
    // Photos keep light at twice the size of color, so a thin rim is sharper in the light than its color says.
    for (let at = 3; at < dense.length - 3; at += 1) if (dense[at]) {
      crisp[at] = dense[at]! - (dense[at - 3]! + dense[at - 2]! + dense[at - 1]! + dense[at + 1]! + dense[at + 2]! + dense[at + 3]!) / 6;
    }
    const colors = [1, 2].map((c) => {
      const lines: number[] = [];
      for (let row = 0; row < rows; row += 1) {
        const rOff = row * across;
        for (let t = first; t <= last; t += 1) {
          const at = rOff + t, film = dense[at]!;
          if (!(film > 0)) continue;
          const value = offGround(c, row, t, shares[at]!);
          if (value === value) lines.push(film, film * film, value);
        }
      }
      return factorsOf(Float32Array.from(lines), [0, 0.02]);
    });
    return [factorsOf(steps(0, rows), [0, 0.05, 0.02]), ...colors];
  };
  const [light, red, blue] = settle() as [readonly number[], readonly number[], readonly number[]];
  // Where the two sides differ, light and color together tell which of them goes on under the film.
  const lv0 = levels[0]!, lv1 = levels[1]!, lv2 = levels[2]!, gm0 = ground[0]!.more, gm1 = ground[1]!.more, gm2 = ground[2]!.more;
  for (let row = 0; row < rows; row += 1) {
    const rOff = row * across, m0 = gm0[row]!, m1 = gm1[row]!, m2 = gm2[row]!;
    for (let t = first; t <= last; t += 1) {
      const at = rOff + t, a0 = lv0[at]!, a1 = lv1[at]!, a2 = lv2[at]!, bt = between[t]!;
      let least = Infinity, bestShare = bt;
      for (let share = 0; share <= 1; share += 0.125) {
        const lit = a0 - m0 * share, reds = a1 - m1 * share, blues = a2 - m2 * share;
        const film = Math.max(0, reds * toRed + blues * toBlue);
        const dr = reds - takenBy(red, film), db = blues - takenBy(blue, film), dl = (lit + takenBy(light, film)) / 0.08, ds = (share - bt) / 0.5;
        const misses = (dr * dr + db * db) * 2500 + dl * dl + ds * ds;
        if (misses < least) { least = misses; bestShare = share; }
      }
      shares[at] = bestShare;
    }
  }
  const law = settle();
  const densest = dense.reduce((most, film) => Math.max(most, film), 0);
  const taken = takenFrom(law, densest, 0);
  const darker = (taken[0] + taken[1] + taken[2]) / 3;
  if (!(Math.min(...taken) > LIGHTER && darker < DARKEST && darker < densest * GRAYEST)) return null;

  /** How the pieces look once the film is taken off: how rough against beside it, how far off the law, and how strong. */
  const seen = Array.from({ length: pieces }, (_, piece) => {
    const lit = (at: number): number => tones[0]![at]! + takenBy(law[0]!, dense[at]!, crisp[at]);
    const [inside, outside, missed, off]: [number[], number[], number[], number[]] = [[], [], [], []];
    for (let row = startOf(piece); row < startOf(piece + 1); row += 1) {
      const densestRow = dense.subarray(row * across, (row + 1) * across).reduce((most, film) => Math.max(most, film), 0);
      for (let t = 1; t < across - 1; t += 1) {
        const at = row * across + t;
        const under = dense[at]! > densestRow * 0.35;
        if (!under && Math.abs(t - reach) <= half + 2) continue;
        const rough = Math.max(Math.abs(lit(at + 1) - lit(at - 1)), row + 1 < rows ? Math.abs(lit(at + across) - lit(at)) || 0 : 0);
        if (Number.isNaN(rough)) continue;
        (under ? inside : outside).push(rough);
        if (!under) continue;
        const [reds, blues] = [1, 2].map((c) => offGround(c, row, t, shares[at]!)) as [number, number];
        missed.push(Math.hypot(reds - takenBy(law[1]!, dense[at]!), blues - takenBy(law[2]!, dense[at]!)));
        off.push(Math.hypot(reds, blues));
      }
    }
    const lines = steps(startOf(piece), startOf(piece + 1));
    const [losses, wanted, unlike]: [number[], number[], number[]] = [[], [], []];
    for (let i = 0; i < lines.length; i += 4) {
      const loss = law[0]!.reduce((sum, factor, k) => sum + factor * lines[i + k]!, 0);
      losses.push(loss, lines[i + 3]!);
      if (Math.abs(loss) > LEAST * 1.5) { wanted.push(Math.abs(loss)); unlike.push(Math.abs(lines[i + 3]! - loss)); }
    }
    const shareOf = (part: readonly number[], whole: readonly number[]): number => middleOf(Float32Array.from(part)) / middleOf(Float32Array.from(whole));
    return { rough: shareOf(inside, outside), color: shareOf(missed, off), light: shareOf(unlike, wanted), strong: losses.length ? factorsOf(Float32Array.from(losses), [0])[0]! : NaN };
  });
  /** The middle one of what the pieces show, or the one at another share of them. */
  const usual = (what: keyof (typeof seen)[number], at = 0.5): number => {
    const known = seen.map((piece) => piece[what]).filter((value) => !Number.isNaN(value)).sort((a, b) => a - b);
    return known[Math.min(known.length - 1, Math.floor(known.length * at))] ?? NaN;
  };
  const isFilm = usual('rough') > SMOOTHEST && usual('rough') < ROUGHEST && usual('light') < LIGHT_MISSES && usual('color') < COLOR_MISSES
    && usual('strong') > 1 / USUAL && usual('strong') < USUAL && usual('strong', 0.15) > 1 / UNUSUAL && usual('strong', 0.85) < UNUSUAL;
  return isFilm ? { dense, crisp, law } : null;
}

/** A copy of the photo's pixels with what the film took given back, and where. */
function giveBack({ width, height, data }: SpotHealImage, { way, side, rows, reach, across }: Strip, { dense, crisp, law }: Film): { rect: ScratchCover['rect']; data: Uint8Array } {
  const [xs, ys] = [way.map((point) => point.x), way.map((point) => point.y)];
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - reach);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - reach);
  const rect = { x: x0, y: y0, w: Math.min(width, Math.ceil(Math.max(...xs)) + reach) - x0, h: Math.min(height, Math.ceil(Math.max(...ys)) + reach) - y0 };
  // A stroke may come back over its own beginning, as round a ring: there both ways count, and the stronger one says how much.
  const [film, sharp, weight, most] = [0, 1, 2, 3].map(() => new Float32Array(rect.w * rect.h)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  // Half pixels in both directions, so that none is left out where the way turns.
  for (let index = 0; index <= way.length - 1; index += 0.5) {
    const [here, next] = [way[Math.floor(index)]!, way[Math.ceil(index)]!];
    const aside = side[Math.floor(index)]!;
    const share = Math.min(1, (index + 0.5) / RUN_OUT, (way.length - 0.5 - index) / RUN_OUT);
    const row = Math.max(0, Math.min(rows - 1, (index - 1) / ROWS));
    const [above, below] = [Math.floor(row) * across, Math.ceil(row) * across];
    for (let u = -reach; u < reach; u += 0.5) {
      const x = Math.floor((here.x + next.x) / 2 + aside.x * u) - x0;
      const y = Math.floor((here.y + next.y) / 2 + aside.y * u) - y0;
      if (x < 0 || y < 0 || x >= rect.w || y >= rect.h) continue;
      const [left, right] = [Math.floor(u) + reach, Math.ceil(u) + reach];
      const valueIn = (values: Float32Array): number =>
        ((values[above + left]! + values[above + right]!) * (1 - row % 1) + (values[below + left]! + values[below + right]!) * (row % 1)) / 2;
      const at = y * rect.w + x;
      film[at] = film[at]! + share * valueIn(dense);
      sharp[at] = sharp[at]! + share * valueIn(crisp);
      weight[at] = weight[at]! + share;
      most[at] = Math.max(most[at]!, share);
    }
  }
  const out = new Uint8Array(data);
  film.forEach((sum, i) => {
    if (!sum) return;
    const at = ((y0 + Math.floor(i / rect.w)) * width + x0 + i % rect.w) * 4;
    takenFrom(law, sum / weight[i]!, sharp[i]! / weight[i]!).forEach((taken, c) => {
      out[at + c] = Math.max(0, Math.min(255, Math.round(out[at + c]! * Math.exp(taken * most[i]!))));
    });
  });
  return { rect, data: out };
}

/** The photo without the stain a stroke was drawn along, and where it changed. Null when there is no such stain. */
export function findStain(image: SpotHealImage, points: readonly Point[], radius: number): { readonly rect: ScratchCover['rect']; readonly data: Uint8Array } | null {
  const strip = layOut(image, points, Math.ceil(radius));
  const film = strip && filmOn(strip);
  return film && giveBack(image, strip, film);
}
