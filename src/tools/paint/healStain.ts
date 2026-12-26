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
const LEAST = 0.015;
const MOST_OF_WAY = 0.5;
/** The rows before and after a place that show how dense the film is there, and how its rim may run: pixels aside for each row. */
const ALONG = 7;
const SLOPES = [-1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8];
/** A step in the light is measured across twice this many pixels, where the film changes by at least so much. */
const LAG = 2;
const LEAST_STEP = 0.004;
/** What a film takes where it is densest: no tone becomes lighter, and beyond so much on average no picture is left under it. */
const LIGHTER = -0.06;
const DARKEST = 1.25;
/** A film takes at most this many times as much light as color. A shadow takes more, and its color hardly tells how much. */
const GRAYEST = 6.5;
/** How rough the ground may be once it is evened, in times of the ground beside it. */
const SMOOTHEST = 0.52;
const ROUGHEST = 1.95;
/** How far light and color may miss the law, as shares of what it takes. */
const LIGHT_MISSES = 1.85;
const COLOR_MISSES = 0.52;
/** How much more than the law a piece of the way may take, or less: the middle one, and most of them. */
const USUAL = 1.55;
const UNUSUAL = 2.8;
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
  const wide = hold.length + 1;
  const count = lines.length / wide;
  const weights = new Float32Array(count).fill(1);
  const off = new Float32Array(count);
  const sparse = Math.ceil(count / 4000);
  let factors = hold.map(() => 0);
  for (let round = 0; round < 10; round += 1) {
    const sums = hold.map(() => new Float64Array(wide));
    for (let i = 0; i < count; i += 1) if (weights[i]) for (let p = 0; p < hold.length; p += 1) {
      const share = weights[i]! * lines[i * wide + p]!;
      for (let q = 0; q < wide; q += 1) sums[p]![q] = sums[p]![q]! + share * lines[i * wide + q]!;
    }
    const all = sums[0]![0]!;
    hold.forEach((share, p) => { sums[p]![p] = sums[p]![p]! + all * share + 1e-9; });
    for (let p = 0; p < hold.length; p += 1) for (let other = 0; other < hold.length; other += 1) if (other !== p) {
      const share = sums[other]![p]! / sums[p]![p]!;
      for (let q = p; q < wide; q += 1) sums[other]![q] = sums[other]![q]! - share * sums[p]![q]!;
    }
    factors = sums.map((sum, p) => sum[hold.length]! / sum[p]!);
    for (let i = 0; i < count; i += 1) {
      let rest = lines[i * wide + hold.length]!;
      for (let p = 0; p < hold.length; p += 1) rest -= factors[p]! * lines[i * wide + p]!;
      off[i] = Math.abs(rest);
    }
    const far = middleOf(off.filter((_, i) => i % sparse === 0)) * 4 + 1e-6;
    for (let i = 0; i < count; i += 1) weights[i] = Math.max(0, 1 - (off[i]! / far) ** 2) ** 2;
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
  const tones = [0, 1, 2].map(() => new Float32Array(rows * across));
  const count = new Uint8Array(rows * across);
  for (let index = 0; index < rows * ROWS; index += 1) for (let t = 0; t < across; t += 1) {
    const x = Math.floor(way[index]!.x + side[index]!.x * (t - reach));
    const y = Math.floor(way[index]!.y + side[index]!.y * (t - reach));
    const offset = (y * width + x) * 4;
    if (x < 0 || y < 0 || x >= width || y >= height || data[offset + 3] !== 255) continue;
    const [red, green, blue] = [LOG[data[offset]!]!, LOG[data[offset + 1]!]!, LOG[data[offset + 2]!]!];
    const at = Math.floor(index / ROWS) * across + t;
    count[at] = count[at]! + 1;
    [(red + green + blue) / 3, red - green, blue - green].forEach((value, c) => { tones[c]![at] = tones[c]![at]! + value; });
  }
  for (const tone of tones) tone.forEach((sum, at) => { tone[at] = count[at] ? sum / count[at]! : NaN; });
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
  /** Calls `see` with the values that lie in a line with a place, `slope` pixels aside for each row. */
  const lineThrough = (values: Float32Array, row: number, t: number, slope: number, see: (value: number, row: number) => void): void => {
    for (let other = Math.max(0, row - ALONG); other <= Math.min(rows - 1, row + ALONG); other += 1) {
      const place = t + slope * (other - row);
      const left = Math.floor(place);
      if (left < 0 || left >= across - 1) continue;
      const at = other * across + left;
      const value = values[at]! + (values[at + 1]! - values[at]!) * (place - left);
      if (!Number.isNaN(value)) see(value, other);
    }
  };
  // The rims of a stain wander under the ring. Each place is evened along the line on which the color changes least.
  const changes = SLOPES.map((slope) => {
    const out = new Float32Array(rows * across).fill(1e3);
    for (let row = 0; row < rows; row += 1) for (let t = first - 2; t <= last + 2; t += 1) {
      let [n, sum, squares] = [0, 0, 0];
      lineThrough(colored, row, t, slope, (value) => { n += 1; sum += value; squares += value * value; });
      if (n > 3) out[row * across + t] = squares / n - (sum / n) ** 2;
    }
    return out;
  });
  const slopes = new Float32Array(rows * across);
  for (let row = 0; row < rows; row += 1) for (let t = first; t <= last; t += 1) {
    let least = Infinity;
    changes.forEach((change, k) => {
      let sum = 0;
      for (let near = -1; near <= 1; near += 1) for (let u = t - 2; u <= t + 2; u += 1) sum += change[Math.max(0, Math.min(rows - 1, row + near)) * across + u]!;
      if (sum < least) { least = sum; slopes[row * across + t] = SLOPES[k]!; }
    });
  }
  const levels = tones.map((tone, c) => {
    const out = new Float32Array(rows * across);
    const { left } = ground[c]!;
    for (let row = 0; row < rows; row += 1) for (let t = first; t <= last; t += 1) {
      let n = 0;
      lineThrough(tone, row, t, slopes[row * across + t]!, (value, other) => { some[n] = value - left[other]!; n += 1; });
      if (n < 4) continue;
      const cut = Math.floor(n * 0.3);
      out[row * across + t] = some.subarray(0, n).sort().subarray(cut, n - cut).reduce((sum, value) => sum + value, 0) / (n - cut * 2);
    }
    return out;
  });

  const shares = new Float32Array(rows * across).map((_, at) => between[at % across]!);
  const dense = new Float32Array(rows * across);
  const crisp = new Float32Array(rows * across);
  /** What the light loses where the film gets denser, beside how much denser it gets. */
  const steps = (from: number, to: number): Float32Array => {
    const lines: number[] = [];
    for (let row = from; row < to; row += 1) for (let t = first - 3; t <= last + 3; t += 1) {
      const [a, b] = [row * across + t - LAG, row * across + t + LAG];
      const loss = tones[0]![a]! - tones[0]![b]!;
      const stepD = Math.abs(dense[b]! - dense[a]!);
      // Skip sharp background edges (railing bars, posts, stripes) whose luma jump dwarfs the stain density change.
      if (stepD >= LEAST_STEP && !Number.isNaN(loss) && Math.abs(loss) <= Math.max(0.28, stepD * 12)) {
        lines.push(dense[b]! - dense[a]!, dense[b]! ** 2 - dense[a]! ** 2, crisp[b]! - crisp[a]!, loss);
      }
    }
    return Float32Array.from(lines);
  };
  /** Works out how dense the film is everywhere, and its law from all of that. */
  const settle = (): Law => {
    dense.fill(0);
    crisp.fill(0);
    for (let row = 0; row < rows; row += 1) for (const side of [-1, 1]) for (let t = side < 0 ? reach : reach + 1; t >= first && t <= last; t += side) {
      const at = row * across + t;
      const [red, blue] = [1, 2].map((c) => levels[c]![at]! - ground[c]!.more[row]! * shares[at]!) as [number, number];
      const film = red * toRed + blue * toBlue;
      // Beyond the ring only what hangs together with the film under it.
      if (Math.abs(t - reach) > half && film < LEAST) break;
      dense[at] = film * Math.max(0, Math.min(1, film / LEAST - 0.5));
    }
    // Photos keep light at twice the size of color, so a thin rim is sharper in the light than its color says.
    for (let at = 3; at < dense.length - 3; at += 1) if (dense[at]) {
      crisp[at] = dense[at]! - (dense[at - 3]! + dense[at - 2]! + dense[at - 1]! + dense[at + 1]! + dense[at + 2]! + dense[at + 3]!) / 6;
    }
    const colors = [1, 2].map((c) => {
      const lines: number[] = [];
      for (let row = 0; row < rows; row += 1) for (let t = first; t <= last; t += 1) {
        const film = dense[row * across + t]!;
        const value = offGround(c, row, t, shares[row * across + t]!);
        if (film > 0 && !Number.isNaN(value)) lines.push(film, film * film, value);
      }
      return factorsOf(Float32Array.from(lines), [0, 0.02]);
    });
    return [factorsOf(steps(0, rows), [0, 0.05, 0.02]), ...colors];
  };
  const [light, red, blue] = settle() as [readonly number[], readonly number[], readonly number[]];
  // Where the two sides differ, light and color together tell which of them goes on under the film.
  for (let row = 0; row < rows; row += 1) for (let t = first; t <= last; t += 1) {
    const at = row * across + t;
    let least = Infinity;
    for (let share = 0; share <= 1; share += 0.125) {
      const lit = levels[0]![at]! - ground[0]!.more[row]! * share;
      const reds = levels[1]![at]! - ground[1]!.more[row]! * share;
      const blues = levels[2]![at]! - ground[2]!.more[row]! * share;
      const film = Math.max(0, reds * toRed + blues * toBlue);
      const misses = (((reds - takenBy(red, film)) ** 2 + (blues - takenBy(blue, film)) ** 2) / 0.02 ** 2) + ((lit + takenBy(light, film)) / 0.08) ** 2 + ((share - between[t]!) / 0.5) ** 2;
      if (misses < least) { least = misses; shares[at] = share; }
    }
  }
  const law = settle();

  /** How the pieces look once the film is taken off: how rough against beside it, how far off the law, and how strong. */
  const seen = Array.from({ length: pieces }, (_, piece) => {
    const lit = (at: number): number => tones[0]![at]! + takenBy(law[0]!, dense[at]!, crisp[at]);
    const [inside, outside, missed, off]: [number[], number[], number[], number[]] = [[], [], [], []];
    for (let row = startOf(piece); row < startOf(piece + 1); row += 1) {
      const densest = dense.subarray(row * across, (row + 1) * across).reduce((most, film) => Math.max(most, film), 0);
      for (let t = 1; t < across - 1; t += 1) {
        const at = row * across + t;
        const under = dense[at]! > densest * 0.35;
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
  const densest = dense.reduce((most, film) => Math.max(most, film), 0);
  const taken = takenFrom(law, densest, 0);
  const darker = (taken[0] + taken[1] + taken[2]) / 3;
  // Underlying contrast survival: over patterned/striped ground (posts, railings), a translucent stain preserves
  // along-stroke log-luma variation, whereas an opaque strap/cable replaces it with its own uniform tone.
  const alongSpread = (insideRing: boolean): number => {
    const vals: number[] = [];
    for (let row = 0; row < rows; row += 1) {
      let n = 0;
      for (let t = insideRing ? reach - Math.max(2, half >> 1) : reach + half + 2; t <= (insideRing ? reach + Math.max(2, half >> 1) : reach + half + BESIDE - 2); t += 2) {
        const v = tones[0]![row * across + t]!;
        if (!Number.isNaN(v)) { some[n] = v; n += 1; }
      }
      if (n > 2) vals.push(middleOf(some, n));
    }
    if (vals.length < 6) return 0;
    const med = middleOf(Float32Array.from(vals));
    return middleOf(Float32Array.from(vals, (v) => Math.abs(v - med)));
  };
  const outContrast = alongSpread(false);
  const inContrast = alongSpread(true);
  const keepsPattern = outContrast < 0.08 || inContrast >= outContrast * 0.4;
  const standardFilm = keepsPattern && Math.min(...taken) > LIGHTER && darker < DARKEST && darker < densest * GRAYEST
    && usual('rough') > SMOOTHEST && usual('rough') < ROUGHEST && usual('light') < LIGHT_MISSES && usual('color') < COLOR_MISSES
    && usual('strong') > 1 / USUAL && usual('strong') < USUAL && usual('strong', 0.15) > 1 / UNUSUAL && usual('strong', 0.85) < UNUSUAL;
  if (standardFilm) return { dense, crisp, law };

  // When a chromatic stain runs right along a parallel bar or railing, the bar's own darkness inflates the
  // cross-stroke light step even though the chrominance film is clean and multiplicative. Fall back to the
  // minimum physical Beer–Lambert dye darkening implied by the chroma shift (evaluated at `densest`, never at 1),
  // strictly verifying that the stained region actually DARKENS (never white scratches/cords), is not an opaque
  // black cable/bar (`minLuma` & `luma/chroma` ratio), is wide enough to be a wash, and preserves pattern contrast.
  if (keepsPattern && densest >= LEAST * 2 && usual('color') < 0.44 && usual('rough') > SMOOTHEST) {
    let stainedPx = 0, darkPx = 0, brightPx = 0, nearBlackPx = 0, lumaDropSum = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let t = reach - half; t <= reach + half; t += 1) {
        const at = row * across + t;
        if (dense[at]! < densest * 0.25) continue;
        const luma = tones[0]![at]!;
        const bgLuma = ground[0]!.left[row]! + ground[0]!.more[row]! * shares[at]!;
        if (Number.isNaN(luma) || Number.isNaN(bgLuma)) continue;
        stainedPx += 1;
        const drop = bgLuma - luma;
        lumaDropSum += drop;
        if (drop > 0.025) darkPx += 1;
        else if (drop < -0.04) brightPx += 1;
        if (luma < Math.log(40)) nearBlackPx += 1;
      }
    }
    const avgWidth = stainedPx / Math.max(1, rows);
    const meanDrop = stainedPx > 0 ? lumaDropSum / stainedPx : 0;
    const darkens = stainedPx > 0 && darkPx > stainedPx * 0.5 && brightPx < stainedPx * 0.15;
    const notOpaqueBlack = nearBlackPx < stainedPx * 0.18 && meanDrop < Math.max(0.85, densest * 6);
    if (avgWidth >= 6.5 && darkens && notOpaqueBlack) {
      const stripVar = (fromT: number, toT: number): number => {
        let sum = 0, sq = 0, n = 0;
        for (let row = 0; row < rows; row += 1) for (let t = fromT; t <= toT; t += 2) {
          const v = tones[0]![row * across + t]!;
          if (!Number.isNaN(v)) { sum += v; sq += v * v; n += 1; }
        }
        return n > 8 ? Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) : 0;
      };
      const innerV = stripVar(reach - Math.max(2, half >> 1), reach + Math.max(2, half >> 1));
      const outerV = Math.max(stripVar(reach - half - BESIDE + 2, reach - half - 2), stripVar(reach + half + 2, reach + half + BESIDE - 2));
      // Only use this chroma-bounded fallback where high-contrast structure (e.g. railing, stripes) lies under the stain;
      // on a plain smooth wall (low innerV) texture-fill recovers the wall even more cleanly without film-rim residuals.
      if (innerV >= 0.14 && (outerV < 0.08 || innerV >= outerV * 0.45)) {
        // Evaluate chroma slopes at actual `densest` (avoiding quadratic blow-up from evaluating at 1.0).
        const rSlope = takenBy(law[1]!, densest) / densest;
        const bSlope = takenBy(law[2]!, densest) / densest;
        const minLightSlope = Math.max(0, rSlope, bSlope) - (rSlope + bSlope) / 3 + 0.85 * Math.hypot(rSlope, bSlope);
        const safeLaw: Law = [[minLightSlope, 0, 0], law[1]!, law[2]!];
        const safeTaken = takenFrom(safeLaw, densest, 0);
        const safeDarker = (safeTaken[0] + safeTaken[1] + safeTaken[2]) / 3;
        if (Math.min(...safeTaken) > LIGHTER && safeDarker < DARKEST) {
          return { dense, crisp, law: safeLaw };
        }
      }
    }
  }
  return null;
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
