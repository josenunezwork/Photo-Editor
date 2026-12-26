import { findLine, type FoundLine, type Point, type ScratchCover } from './healScratch';
import type { SpotHealImage } from './spotHeal';

/**
 * Finds the soft shade along a fold. Where paper was folded it stands up a little: one side of the crease catches the
 * light, the other loses it. The picture under that shade is whole, so it is not filled in. Each pixel is only brought
 * back to the brightness and color it had, and rails, grain and faces stay what they are.
 *
 * The pixels are laid out straight beside the line, one row for each pixel of its length, and the way is looked at in
 * pieces. A shade is a slope in tone that nearly every piece has at the same place; an edge of the picture is in some
 * pieces only, or steeper than a shade can be. The shade is the softest profile that agrees with what the pieces have
 * in common. It gets weaker away from the line, and where it ends there is nothing left of it.
 */

/** What the pixels of a rectangle are to be multiplied with, three factors for each; 0 where the shade does not reach. */
interface ShadeFactors {
  readonly rect: ScratchCover['rect'];
  readonly factors: Float32Array;
}

/** How far beyond the ring the photo is looked at, and from where on it shows the slope that the picture has of its own. */
const BESIDE = 56;
const PLAIN = 22;
/** Rows taken together, and the pixels across which one step in tone is measured. */
const ROWS = 3;
const LAG = 4;
/** Length of one piece of the way, and how many it takes to tell a shade from the picture. */
const PIECE = 60;
const LEAST_PIECES = 5;
/** The usual slope of a shade under a ring of one pixel, and how much the slope changes from pixel to pixel. */
const SLOPE = 0.76;
const BEND = 2.2;
/** A place whose slope is this far off the soft profile shows an edge of the picture. */
const EDGE = 0.076;
/** A slope ends where it is less than this share of its steepest, and belongs to the shade from this share of the longest up. */
const DIES_OUT = 0.12;
const LONG = 0.4;
/** The least that the slope in one piece may be off, and how far off a slope counts at all, in times of that. */
const LEAST_ROUGH = 0.0006;
const FAR_OFF = 3.5;
/** How much the strength of a shade differs along the way and from one piece to the next, and how far off one piece may be. */
const VARIES = 0.4;
const CHANGES = 0.2;
const LEAST_OFF = 0.1;
/** A shade lighter or darker than its surroundings by less than this share is not seen; a narrower one than this share of the line is its rim. */
const LEAST_DEPTH = 0.015;
const LEAST_WIDTH = 0.6;
/** Share of the way along which a shade must be there, at a strength of at least this much of the usual one. */
const MOST_OF_WAY = 0.6;
const STILL_THERE = 0.4;
/**
 * Folded paper bends sharply: right at the line the tone jumps, or its slope turns round, by this share of the depth. A
 * round vase and a wall in soft light are shaded too, but that goes on under a scratch as if there were none.
 */
const LEAST_BENT = 0.6;
/** How much of the slopes that were measured the soft profile may miss, and how far it must stand out from what is uncertain. */
const MOST_MISSED = 0.85;
const LEAST_CLEAR = 2;
/** The pieces that can tell must find the shade about as strong as it was found from all of them together: this share of it, up to the reverse. */
const LEAST_USUAL = 0.7;
/** The shade is evened out up to this many times its middle strength, and runs out over so many pixels before and after an end of the line. */
const STRONGEST = 2;
const RUN_OUT = 10;
/** Tones outside these say nothing about a shade: burned out, or lost in black. */
const BLACK = 6;
const WHITE = 251;

/** The middle one of the first `count` values, which end up sorted. */
export const middleOf = (values: Float32Array, count = values.length): number => count ? values.subarray(0, count).sort()[count >> 1]! : NaN;

interface Said { readonly value: number; readonly rough: number }

/**
 * What the values agree on, and how far off it may be. Each value comes with how far off it usually is itself: plain
 * ground tells more than a hedge. Values far from the others do not count.
 */
function agreedOn(said: readonly Said[], least: number): { readonly middle: number; readonly error: number } {
  const known = said.filter(({ value }) => !Number.isNaN(value)).sort((a, b) => a.value - b.value);
  if (known.length < least) return { middle: NaN, error: Infinity };
  const all = known.reduce((sum, { rough }) => sum + rough ** -2, 0);
  let sum = 0;
  let middle = known.find(({ rough }) => (sum += rough ** -2) >= all / 2)!.value;
  /** How much further off the values are than expected. */
  const further = Math.max(1, middleOf(Float32Array.from(known, ({ value, rough }) => Math.abs(value - middle) / rough)) * 1.5);
  let counted = 0;
  for (let round = 0; round < 4; round += 1) {
    sum = 0;
    counted = 0;
    for (const { value, rough } of known) {
      const off = (value - middle) / (rough * further * FAR_OFF);
      const weight = Math.abs(off) < 1 ? ((1 - off * off) / rough) ** 2 : 0;
      sum += value * weight;
      counted += weight;
    }
    if (!counted) return { middle, error: Infinity };
    middle = sum / counted;
  }
  return { middle, error: further / Math.sqrt(counted) };
}

/**
 * The row of values nearest to `wanted`, as far as each is trusted, that is held back towards 0 by `firm` and changes
 * little from one to the next where `bend` is high. With `closed` they add up to 0.
 */
function softest(wanted: ArrayLike<number>, trust: ArrayLike<number>, firm: ArrayLike<number>, bend: (between: number) => number, closed: boolean): Float64Array<ArrayBuffer> {
  const count = wanted.length;
  const next = new Float64Array(count);
  const values = new Float64Array(count);
  const same = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    const before = k ? bend(k - 1) : 0;
    const after = k < count - 1 ? bend(k) : 0;
    const all = trust[k]! + firm[k]! + before + after - before * (next[k - 1] ?? 0);
    next[k] = after / all;
    values[k] = (trust[k]! * (wanted[k]! || 0) + before * (values[k - 1] ?? 0)) / all;
    same[k] = (1 + before * (same[k - 1] ?? 0)) / all;
  }
  for (let k = count - 2; k >= 0; k -= 1) {
    values[k] = values[k]! + next[k]! * values[k + 1]!;
    same[k] = same[k]! + next[k]! * same[k + 1]!;
  }
  const over = closed ? values.reduce((a, b) => a + b, 0) / same.reduce((a, b) => a + b, 0) : 0;
  return values.map((value, k) => value - over * same[k]!);
}

/** Each value replaced by the mean of the `reach` before and after it. */
export function evened(values: readonly number[], reach: number): number[] {
  const sums = new Float64Array(values.length + 1);
  values.forEach((value, index) => { sums[index + 1] = sums[index]! + value; });
  return values.map((_, index) => {
    const half = Math.min(reach, index, values.length - 1 - index);
    return (sums[index + half + 1]! - sums[index - half]!) / (half * 2 + 1);
  });
}

/** One pixel to the side, for each point of a way; its direction is that of the `reach` points before and after. */
export function sideOf(way: readonly Point[], reach: number): Point[] {
  return way.map((_, index) => {
    const from = way[Math.max(0, index - reach)]!;
    const to = way[Math.min(way.length - 1, index + reach)]!;
    const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: -(to.y - from.y) / far, y: (to.x - from.x) / far };
  });
}

/** `line` lies on the image, one point for each pixel of its length. Null when nothing beside it is shaded all along. */
function findShade(image: SpotHealImage, line: FoundLine, radius: number): ShadeFactors | null {
  const { width, height, data } = image;
  const length = line.middle.length;
  const rows = Math.floor(length / ROWS);
  const pieces = Math.round(length / PIECE);
  // What an earlier stroke healed has its shade evened out already.
  const shaded = Math.round(line.middle.filter((point) => point.there).length / PIECE);
  if (shaded < LEAST_PIECES) return null;
  const reach = Math.round(radius) + BESIDE;
  const across = reach * 2 + 1;
  const steady = Math.max(4, Math.round(radius / 3));
  const middleX = evened(line.middle.map((point) => point.x), steady);
  const middleY = evened(line.middle.map((point) => point.y), steady);
  const normal = sideOf(middleX.map((x, index) => ({ x, y: middleY[index]! })), Math.round(radius));

  /** The logarithm of the tones, laid out straight: there a shade adds the same to light and dark. NaN where nothing is known. */
  const tones = new Float32Array(rows * across * 3);
  const count = new Uint8Array(rows * across);
  for (let index = 0; index < rows * ROWS; index += 1) {
    if (!line.middle[index]!.there) continue;
    const row = Math.floor(index / ROWS);
    for (let t = 0; t < across; t += 1) {
      const x = Math.floor(middleX[index]! + normal[index]!.x * (t - reach));
      const y = Math.floor(middleY[index]! + normal[index]!.y * (t - reach));
      const offset = (y * width + x) * 4;
      if (x < 0 || y < 0 || x >= width || y >= height || data[offset + 3] !== 255) continue;
      const [r, g, b] = [data[offset]!, data[offset + 1]!, data[offset + 2]!];
      if (Math.min(r, g, b) < BLACK || Math.max(r, g, b) > WHITE) continue;
      const at = row * across + t;
      count[at] = count[at]! + 1;
      tones[at * 3] = tones[at * 3]! + r;
      tones[at * 3 + 1] = tones[at * 3 + 1]! + g;
      tones[at * 3 + 2] = tones[at * 3 + 2]! + b;
    }
  }
  for (let at = 0; at < rows * across; at += 1) for (let c = 0; c < 3; c += 1) tones[at * 3 + c] = count[at] ? Math.log(tones[at * 3 + c]! / count[at]!) : NaN;

  const spread = LAG / 2;
  /** Half the width that the line itself and its soft edge take up. */
  const core = Math.min(reach - BESIDE / 2, Math.ceil(line.reach) + 2 + spread);
  /** The places where a slope is measured, from side to side. The one at the line stands for the whole step across it. */
  const places: number[] = [];
  for (let t = spread; t < across - spread; t += 1) if (Math.abs(t - reach) > core || t === reach) places.push(t);
  const n = places.length;
  const crease = places.indexOf(reach);
  const stepAt = (row: number, k: number, c: number): number => {
    const at = (row * across + places[k]!) * 3 + c;
    const [near, far, by] = k === crease ? [core, core + 1, 2] : [spread - 1, spread, 2 * (LAG - 1)];
    return (tones[at + far * 3]! + tones[at + near * 3]! - tones[at - far * 3]! - tones[at - near * 3]!) / by;
  };

  /** Stretches of places beyond the shade, where the picture shows how much its own slope changes. */
  const beyond: (readonly number[])[] = [];
  const long = Math.max(LAG, Math.min((BESIDE - PLAIN) / 2, Math.round(radius / 2)));
  for (let k = 0; k + long <= n; k += Math.ceil(long / 2)) {
    const some = Array.from({ length: long }, (_, i) => k + i);
    if (some.every((one) => Math.abs(places[one]! - reach) > radius + PLAIN)) beyond.push(some);
  }

  /**
   * What each piece shows at each place, less the slope that the picture itself has there from side to side, how rough it
   * is there, and how much that slope changes. Among reflections or tree tops a piece agrees with itself and is still wrong.
   */
  const seen = Array.from({ length: pieces }, (_, piece) => [0, 1, 2].map((c) => {
    const [from, to] = [Math.floor(rows * piece / pieces), Math.floor(rows * (piece + 1) / pieces)];
    const steps = new Float32Array(n);
    const known = new Float32Array(to - from);
    for (let k = 0; k < n; k += 1) {
      let some = 0;
      for (let row = from; row < to; row += 1) { const step = stepAt(row, k, c); if (!Number.isNaN(step)) { known[some] = step; some += 1; } }
      steps[k] = middleOf(known, some > (to - from) / 3 ? some : 0);
    }
    const near = new Float32Array(n);
    /** The middle one of the values around place `k`, which are fewer at the ends and beside the line. */
    const around = (values: Float32Array, k: number, half: number): number => {
      let some = 0;
      for (let other = Math.max(0, k - half); other <= Math.min(n - 1, k + half); other += 1) if (other !== crease && !Number.isNaN(values[other]!)) { near[some] = values[other]!; some += 1; }
      return middleOf(near, some);
    };
    const jumps = steps.map((step, k) => Math.abs(step - around(steps, k, 6)));
    const rough = steps.map((_, k) => (LEAST_ROUGH + 1.5 * (around(jumps, k, 12) || 0)) * (k === crease ? 2 * Math.sqrt(core * 2 + 1) : 1));
    let some = 0;
    places.forEach((t, k) => { if (Math.abs(t - reach) > radius + PLAIN && !Number.isNaN(steps[k]!)) { near[some] = steps[k]!; some += 1; } });
    const own = middleOf(near, some) || 0;
    const means = beyond.map((stretch) => stretch.reduce((sum, k) => sum + steps[k]!, 0) / stretch.length).filter((mean) => !Number.isNaN(mean));
    const uneven = Math.sqrt(means.reduce((sum, mean) => sum + (mean - own) ** 2, 0) / means.length);
    return { steps: steps.map((step, k) => step - own * (k === crease ? core * 2 + 1 : 1)), rough, uneven };
  }));

  /** The slope of the shade at each place, for each color. */
  const colors = [0, 1, 2].map((c) => {
    const agreed = places.map((_, k) => agreedOn(seen.map((piece) => ({ value: piece[c]!.steps[k]!, rough: piece[c]!.rough[k]! })), LEAST_PIECES));
    const wanted = Float32Array.from(agreed, ({ middle }) => middle || 0);
    const start = wanted.map((value, k) => k === crease ? value : middleOf(wanted.slice(Math.max(k > crease ? crease + 1 : 0, k - 6), Math.min(k < crease ? crease : n, k + 7))));
    return { agreed, wanted, slopes: Float64Array.from(start) };
  });
  const fit = (first: number, last: number): void => {
    const usual = SLOPE / radius;
    const soft = (BEND / radius ** 2) ** -2;
    const past = (k: number): boolean => k < first || k > last;
    const firm = places.map((t, k) => k === crease ? 25 : past(k) ? 1e14 : ((1 + (Math.abs(t - reach) / (radius * 1.2 + 10)) ** 4) / usual) ** 2);
    for (const color of colors) for (let round = 0; round < 6; round += 1) {
      const { agreed, wanted, slopes } = color;
      const trust = agreed.map(({ error }, k) => past(k) ? 0 : 1 / (error * error + 1e-7) / (k === crease ? 1 : 1 + ((wanted[k]! - slopes[k]!) / EDGE * radius) ** 2));
      color.slopes = softest(wanted, trust, firm, (between) => between === crease || between + 1 === crease ? 0 : soft, true);
    }
  };
  fit(0, n - 1);
  /** The first and the last place where there is any shade: where the last long slope that begins under the ring turns or dies out. */
  const all = places.map((_, k) => colors.reduce((sum, { slopes }) => sum + slopes[k]!, 0));
  const endOf = (side: 1 | -1): number => {
    let end = crease + side;
    let longest = 0;
    for (let k = crease + side; k >= 0 && k < n && Math.abs(places[k]! - reach) <= radius + 8;) {
      const sign = Math.sign(all[k]!);
      let fall = 0;
      let steepest = 0;
      do {
        fall += Math.abs(all[k]!);
        steepest = Math.max(steepest, Math.abs(all[k]!));
        k += side;
      } while (k >= 0 && k < n && all[k]! * sign > steepest * DIES_OUT);
      if (fall > longest * LONG) end = k - side;
      longest = Math.max(longest, fall);
    }
    return end;
  };
  const ends = [endOf(-1), endOf(1)] as const;
  fit(...ends);
  /** The shade itself, the slopes added up. Each side goes on as it came up to the middle of the line, and there the tone jumps. */
  const shade = new Float32Array(across * 3);
  colors.forEach(({ slopes }, c) => {
    let level = 0;
    slopes.forEach((slope, k) => {
      if (k === crease) for (let u = -core; u <= core; u += 1) {
        const left = level + (slopes[k - 1] ?? 0) * (core + 1 + u);
        const right = level + slope - (slopes[k + 1] ?? 0) * (core + 1 - u);
        shade[(reach + u) * 3 + c] = u ? (u < 0 ? left : right) : (left + right) / 2;
      }
      level += slope;
      if (k !== crease) shade[places[k]! * 3 + c] = level;
    });
  });

  /**
   * How deep the shade is on one side of the line, whether it is there on most of the way, and how strong in each piece as
   * a share of that depth. Null when the pieces that can tell do not agree.
   */
  const lookAt = (from: number, to: number): { readonly depth: number; readonly isAllAlong: boolean; readonly strengths: Float64Array | null } => {
    let depth = 0;
    for (let k = from; k <= to; k += 1) { const t = places[k]! * 3; depth = Math.max(depth, Math.abs(shade[t]! + shade[t + 1]! + shade[t + 2]!) / 3); }
    if (depth < LEAST_DEPTH || to - from + 1 < core * LEAST_WIDTH) return { depth, isAllAlong: false, strengths: null };
    const shares = seen.map((piece) => agreedOn(colors.flatMap(({ slopes }, c) => Array.from({ length: to - from + 1 }, (_, i) => ({
      value: piece[c]!.steps[from + i]! / slopes[from + i]!, rough: piece[c]!.rough[from + i]! / Math.max(1e-6, Math.abs(slopes[from + i]!)),
    }))), LAG * 3));
    // Neighbors in place and color say the same thing twice. Where a piece cannot tell, the ones beside it do.
    const steep = depth / (to - from + 1);
    const trust = shares.map(({ error }, piece) => {
      const uneven = seen[piece]!.reduce((sum, color) => sum + color.uneven, 0) / 3 / steep;
      return 1 / (error * error * LAG * 3 + LEAST_OFF ** 2 + (Number.isNaN(uneven) ? 1 : uneven ** 2));
    });
    const all = trust.reduce((a, b) => a + b, 0);
    const usual = shares.reduce((sum, { middle }, piece) => sum + (middle || 0) * trust[piece]!, 0) / all;
    const isAllAlong = shares.filter(({ middle }) => middle >= STILL_THERE).length >= shaded * MOST_OF_WAY;
    const saying = shares.reduce((sum, { middle }, piece) => sum + (middle >= STILL_THERE ? trust[piece]! : 0), 0);
    if (!(usual > LEAST_USUAL && usual < 1 / LEAST_USUAL) || saying < all * MOST_OF_WAY) return { depth, isAllAlong, strengths: null };
    const held = softest(shares.map(({ middle }) => middle - usual), trust, shares.map(() => VARIES ** -2), () => CHANGES ** -2, false);
    return { depth, isAllAlong, strengths: held.map((off) => Math.max(0, Math.min(STRONGEST, usual + off))) };
  };
  const sides = [lookAt(ends[0], crease - 1), lookAt(crease + 1, ends[1])] as const;
  // The deeper side tells whether this is a shade at all.
  const [deeper, from, to] = sides[0].depth > sides[1].depth ? [sides[0], ends[0], crease - 1] : [sides[1], crease + 1, ends[1]];
  if (!deeper.strengths || !deeper.isAllAlong) return null;
  type Color = (typeof colors)[number];
  const gray = (k: number, of: (color: Color, k: number) => number): number => colors.reduce((sum, color) => sum + of(color, k), 0) / 3;
  const slopeAt = ({ slopes }: Color, k: number): number => slopes[k]!;
  const missedAt = ({ wanted, slopes }: Color, k: number): number => Math.abs(wanted[k]! - slopes[k]!);
  let [fall, missed, noise] = [0, gray(crease, missedAt), 0];
  for (let k = from; k <= to; k += 1) {
    fall += Math.abs(gray(k, slopeAt));
    missed += gray(k, missedAt);
    noise += gray(k, ({ agreed }) => Math.min(1, agreed[k]!.error)) ** 2;
  }
  let turn = 0;
  for (let k = 1; k <= LAG; k += 1) turn += (gray(crease + k, slopeAt) - gray(crease - k, slopeAt)) * (core * 2 + 1) / LAG;
  const bent = Math.abs(gray(crease, slopeAt)) + Math.abs(turn);
  if (bent < deeper.depth * LEAST_BENT || missed > fall * MOST_MISSED || fall < LEAST_CLEAR * Math.sqrt(noise * LAG * 2)) return null;

  const x0 = Math.max(0, Math.floor(Math.min(...middleX) - reach));
  const y0 = Math.max(0, Math.floor(Math.min(...middleY) - reach));
  const w = Math.min(width, Math.ceil(Math.max(...middleX) + reach)) - x0;
  const h = Math.min(height, Math.ceil(Math.max(...middleY) + reach)) - y0;
  if (w <= 0 || h <= 0) return null;
  const factors = new Float32Array(w * h * 3);
  const weight = new Uint16Array(w * h);
  // Where the line ends the shade runs out: half of it is evened there, and the stroke that goes on from there does the
  // other half. At the edge of the photo there is no going on, and all of it is evened.
  const [before = 0, after = 0] = [0, length - 1].map((index, end) => {
    const on = end ? RUN_OUT / 2 : -RUN_OUT / 2;
    const x = Math.floor(middleX[index]! + normal[index]!.y * on);
    const y = Math.floor(middleY[index]! - normal[index]!.x * on);
    return x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] === 255 ? line.past[end]! : RUN_OUT * 2;
  });
  const run = (count: number, value: boolean): number[] => Array<number>(count).fill(Number(value));
  const there = evened([
    ...run(RUN_OUT, false), ...run(before, line.middle[0]!.there), ...line.middle.map((point) => Number(point.there)),
    ...run(after, line.middle[length - 1]!.there), ...run(RUN_OUT, false),
  ], RUN_OUT);
  // Half pixels in both directions, so that none is left out where the line turns.
  for (let half = -(before + RUN_OUT) * 2; half <= (length - 1 + after + RUN_OUT) * 2; half += 1) {
    const index = Math.max(0, Math.min(length - 1, half / 2));
    const [here, next] = [Math.floor(index), Math.ceil(index)];
    const { x: nx, y: ny } = normal[here]!;
    const px = (middleX[here]! + middleX[next]!) / 2 + ny * (half / 2 - index);
    const py = (middleY[here]! + middleY[next]!) / 2 - nx * (half / 2 - index);
    const share = there[Math.floor(half / 2) + before + RUN_OUT]!;
    if (!share) continue;
    const place = Math.max(0, Math.min(pieces - 1, index / length * pieces - 0.5));
    const strong = sides.map(({ strengths: side }) => side ? share * (side[Math.floor(place)]! + (side[Math.ceil(place)]! - side[Math.floor(place)]!) * (place % 1)) : 0);
    for (let u = -reach * 2; u <= reach * 2; u += 1) {
      const x = Math.floor(px + nx * u / 2) - x0;
      const y = Math.floor(py + ny * u / 2) - y0;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const at = y * w + x;
      weight[at] = weight[at]! + 1;
      const t = (reach + Math.round(u / 2)) * 3;
      for (let c = 0; c < 3; c += 1) factors[at * 3 + c] = factors[at * 3 + c]! - shade[t + c]! * strong[u < 0 ? 0 : 1]!;
    }
  }
  for (let at = 0; at < w * h; at += 1) if (weight[at]) for (let c = 0; c < 3; c += 1) factors[at * 3 + c] = Math.exp(factors[at * 3 + c]! / weight[at]!);
  return { rect: { x: x0, y: y0, w, h }, factors };
}

/** A copy of the photo's pixels with the shade evened out. */
function evenOut({ data, width }: SpotHealImage, { rect, factors }: ShadeFactors): Uint8Array {
  const out = new Uint8Array(data);
  for (let i = 0; i < rect.w * rect.h; i += 1) {
    if (!factors[i * 3]) continue;
    const at = ((rect.y + Math.floor(i / rect.w)) * width + rect.x + i % rect.w) * 4;
    for (let c = 0; c < 3; c += 1) out[at + c] = Math.max(0, Math.min(255, Math.round(out[at + c]! * factors[i * 3 + c]!)));
  }
  return out;
}

/**
 * The scratch or fold a stroke was drawn along. For a fold also the photo with the shade beside it evened out, and
 * where. Null when there is no such line.
 */
export function findFold(image: SpotHealImage, points: readonly Point[], radius: number): {
  readonly line: ScratchCover;
  readonly evened?: { readonly rect: ScratchCover['rect']; readonly data: Uint8Array };
} | null {
  const found = findLine(image, points, radius);
  if (!found) return null;
  /** The photo without the shade beside `line`, and what the line is then. */
  const without = (line: FoundLine) => {
    const shade = findShade(image, line, radius);
    const data = shade && evenOut(image, shade);
    const bare = data && findLine({ ...image, data }, points, radius);
    // With its shade a fold may look like part of something larger, a spoon or a strap. Without it, it is a plain line.
    const cover = bare && !bare.partOfMore ? bare.cover() : null;
    return cover && { bare: bare!, line: cover, evened: { rect: shade!.rect, data: data! } };
  };
  const first = without(found);
  // The lit side of a fold passes for a part of the line. Without its shade the line shows where it is, and from there the shade is found better.
  const fold = (first && without(first.bare)) ?? first;
  if (fold) return { line: fold.line, evened: fold.evened };
  const line = found.partOfMore ? null : found.cover();
  return line && { line };
}
