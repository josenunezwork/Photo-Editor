/**
 * The look of an edited example, learned from its before and after, and laid on other photos: one fit instead of guessed numbers.
 * Only light and color that go by a pixel's own color, and a vignette; what they do not explain is told as places.
 */
import { within } from '@/lib/automation/askChain/picture';
import { places } from '@/lib/automation/askChain/places';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { lieOf } from '@/lib/automation/imagine/lay';
import { between, lightOf, made, planesOf, soft, type Plane, type Planes } from '@/lib/automation/imagine/plane';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { deltaE2000Srgb8, srgb8ToLabInto } from '@/lib/marketplace/color';

/** In the order they are laid on. */
export type StepKind = 'temperature' | 'channels' | 'light' | 'vibrance' | 'hues' | 'vignette';
export interface Step { readonly kind: StepKind; readonly values: readonly number[] }
export interface Look {
  readonly ok: true;
  /** None when both pictures look the same. */
  readonly steps: readonly Step[];
  /** How far before with the look is from after, in color steps: on average, and at the worst twentieth. */
  readonly usual: number;
  readonly worst: number;
  /** Where something else than light and color changed, in pixels of before. */
  readonly others: readonly Box[];
}
export interface NoLook { readonly ok: false; readonly say: string }

// ── The steps ──

type Rgb = [number, number, number];
/** On a color of 0 to 1 as it is stored, in place; `u` and `v` are shares of the picture. */
type Paint = (c: Rgb, u: number, v: number) => void;
/** Its limits, how far it is turned to see what it does, and how firmly it rests when nothing speaks for it. */
interface Knob { readonly rest: number; readonly min: number; readonly max: number; readonly nudge: number; readonly calm: number }

const LIGHT = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1] as const, CHANNEL = [0, 0.33, 0.67, 1] as const;
const knob = (min: number, max: number, nudge: number, calm: number, rest = 0): Knob => ({ rest, min, max, nudge, calm });
const six = (one: Knob): Knob[] => Array.from({ length: 6 }, () => one);
/** `calm` was tuned on real pairs: weaker, and a value the pair hardly shows spoils the next photo. */
const KNOBS: Readonly<Record<StepKind, readonly Knob[]>> = {
  temperature: [knob(-1, 1, 0.05, 0.02), knob(-1, 1, 0.08, 0.02)],
  channels: [0, 1, 2].flatMap(() => CHANNEL.map((x) => knob(0, 1, 0.025, 0.12, x))),
  light: LIGHT.map((x) => knob(0, 1, 0.025, 0.02, x)),
  vibrance: [knob(-1, 1, 0.08, 0.02), knob(-1, 1, 0.08, 0.015)],
  // Hue, saturation, lightness of six colors from red on. Nobody turns a color further than to its neighbor.
  hues: [...six(knob(-0.35, 0.35, 0.03, 0.3)), ...six(knob(-1, 1, 0.08, 0.08)), ...six(knob(-0.6, 0.6, 0.05, 0.16))],
  vignette: [knob(-1, 1, 0.08, 0.01), knob(0.05, 0.95, 0.06, 0.02, 0.5), knob(0.1, 1, 0.08, 0.02, 0.5)],
};
/** Three neighbors on a curve bend as little as the pair allows, so that tones it does not show go on in line. */
interface Bend { readonly at: number; readonly factors: readonly number[] }
const BEND = 0.35;
const bendsOf = (xs: readonly number[], from: number): Bend[] => xs.slice(1, -1).map((x, i) => {
  const share = (x - xs[i]!) / (xs[i + 2]! - xs[i]!);
  return { at: from + i, factors: [(share - 1) * BEND, BEND, -share * BEND] };
});
const BENDS: Readonly<Partial<Record<StepKind, readonly Bend[]>>> = { light: bendsOf(LIGHT, 0), channels: [0, 1, 2].flatMap((c) => bendsOf(CHANNEL, c * CHANNEL.length)) };

const held = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The curve of the app's Curves (`evaluateNormalizedCurve`), number for number. */
function tableOf(xs: readonly number[], ys: readonly number[]): Float32Array {
  const last = xs.length - 1, slope = (i: number, j: number): number => (ys[j]! - ys[i]!) / (xs[j]! - xs[i]!);
  let n = 0;
  return Float32Array.from({ length: 256 }, (_, index) => {
    const x = index / 255;
    while (n < last - 1 && x > xs[n + 1]!) n += 1;
    const from = ys[n]!, to = ys[n + 1]!, wide = xs[n + 1]! - xs[n]!, t = (x - xs[n]!) / wide, s = 1 - t;
    let one = from + slope(Math.max(0, n - 1), n + 1) * wide / 3, two = to - slope(n, Math.min(last, n + 2)) * wide / 3;
    if (n === 0) one = from + (two - from) / 2; else if (n === last - 1) two = to + (one - to) / 2;
    return held(s ** 3 * from + 3 * s * s * t * one + 3 * s * t * t * two + t ** 3 * to);
  });
}
const readTable = (table: Float32Array, v: number): number => { const at = held(v) * 255, n = Math.min(254, Math.floor(at)); return table[n]! + (table[n + 1]! - table[n]!) * (at - n); };

/** In sixths of the wheel, red at 0. */
function hueSixth(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
  if (!chroma) return 0;
  return (max === r ? (g - b) / chroma + 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) % 6;
}
const HSL = [0, 8, 4] as const;
function turnHues(c: Rgb, values: readonly number[]): void {
  const [r, g, b] = c, max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min, h6 = hueSixth(r, g, b), low = Math.floor(h6), t = held((h6 - low - 0.25) * 2), share = t * t * (3 - 2 * t);
  const own = low % 6, next = (low + 1) % 6, at = (from: number): number => values[from + own]! + (values[from + next]! - values[from + own]!) * share;
  // A gray has no hue. Without this it takes the lightness of red, as in the app's own tool, and a gray wall gets spots.
  const lift = at(12) * Math.min(1, chroma * 8), l = (max + min) / 2, light = lift < 0 ? l * (1 + lift) : l + lift * (1 - l);
  const sat = chroma > 1e-6 ? held(chroma / (l > 0.5 ? 2 - max - min : max + min) * (1 + at(6))) : 0, hue = h6 / 6 + at(0) / 2, h = (hue - Math.floor(hue)) * 12, a = sat * Math.min(light, 1 - light);
  for (let n = 0; n < 3; n += 1) { const k = (HSL[n]! + h) % 12; c[n] = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }
}

/** The formulas of the app's own adjustments of these names, so that a look means the same there. */
function painterOf({ kind, values }: Step, aspect: number): Paint {
  const [one = 0, two = 0, three = 1] = values;
  switch (kind) {
    case 'temperature': { const red = 1 + 0.3 * one + 0.06 * two, green = 1 - 0.12 * two, blue = 1 - 0.3 * one + 0.06 * two; return (c) => { c[0] = held(c[0] * red); c[1] = held(c[1] * green); c[2] = held(c[2] * blue); }; }
    case 'channels': { const [red, green, blue] = [0, 1, 2].map((n) => tableOf(CHANNEL, values.slice(n * CHANNEL.length, (n + 1) * CHANNEL.length))) as [Float32Array, Float32Array, Float32Array]; return (c) => { c[0] = readTable(red, c[0]); c[1] = readTable(green, c[1]); c[2] = readTable(blue, c[2]); }; }
    case 'light': { const table = tableOf(LIGHT, values); return (c) => { c[0] = readTable(table, c[0]); c[1] = readTable(table, c[1]); c[2] = readTable(table, c[2]); }; }
    case 'vibrance': return (c) => {
      const [r, g, b] = c, luma = 0.2126 * r + 0.7152 * g + 0.0722 * b, by = Math.max(0, 1 + two + one * (1 - Math.max(r, g, b) + Math.min(r, g, b)));
      c[0] = held(luma + (r - luma) * by); c[1] = held(luma + (g - luma) * by); c[2] = held(luma + (b - luma) * by);
    };
    case 'hues': return (c) => { turnHues(c, values); };
    case 'vignette': { const wide = (aspect + 1) / 2; return (c, u, v) => {
      const x = (u - 0.5) * wide, y = v - 0.5, k = held((Math.sqrt(x * x + y * y) * Math.SQRT2 - two) / three);
      if (k <= 0) return;
      const by = 1 + one * k * k * (3 - 2 * k);
      for (let n = 0; n < 3; n += 1) c[n] = linearToSrgbChannel(srgbToLinearChannel(c[n]!) * by);
    }; }
  }
}

// ── Laying the after over the before ──

/** The long edge at which both are compared: the mean of so many pixels also takes the blocks out of a JPEG. */
const EDGE = 240;
/** Squares in which the drawing is compared, and wide ones for calm grounds, to every side. */
const REACH = 4, WIDE = 16;
/** Above the first the pictures lie on each other as they are; below the second a part of the photo is another picture. */
const LIES = 0.93, REPLACED = 0.96;

interface Laid {
  readonly size: Size; readonly was: Planes; readonly now: Planes;
  /** 0 to 1: how far the same thing is drawn in both; 0.5 where neither shows any drawing. */
  readonly same: Float32Array;
  readonly agrees: number; readonly isSame: boolean;
}
const smaller = ({ height, width }: Size, edge: number): Size => { const by = Math.min(1, edge / Math.max(width, height)); return { width: Math.max(8, Math.round(width * by)), height: Math.max(8, Math.round(height * by)) }; };
const ramp = (from: number, to: number, v: number): number => { const t = held((v - from) / (to - from)); return t * t * (3 - 2 * t); };

/** An edit of light and color keeps the drawing in every small square; a thing taken away or put there does not. */
function likeness(was: Planes, now: Planes, seen: Plane): Pick<Laid, 'same' | 'agrees' | 'isSame'> {
  const a = lightOf(was), b = lightOf(now), times = (one: Plane, other: Plane): Plane => made(one, (p) => one.of[p]! * other.of[p]!);
  const around = (by: number) => {
    const [ma, mb, aa, bb] = [a, b, times(a, a), times(b, b)].map((of) => soft(of, by)) as [Plane, Plane, Plane, Plane];
    return { ma, mb, was: (p: number): number => Math.max(0, aa.of[p]! - ma.of[p]! ** 2), is: (p: number): number => Math.max(0, bb.of[p]! - mb.of[p]! ** 2) };
  };
  const near = around(REACH), wide = around(WIDE), ab = soft(times(a, b), REACH), isWhole = soft(seen, REACH);
  let good = 0, all = 0, kept = 0, shown = 0;
  const same = Float32Array.from(a.of, (_, p) => {
    if (isWhole.of[p]! < 0.999) return 0;
    const old = near.was(p), is = near.is(p), drawn = ramp(1.5, 5, Math.sqrt(Math.max(old, is))), color = now.map(({ of }) => of[p]!), isClipped = Math.max(...color) >= 252 || Math.min(...color) <= 3;
    // No light on a real ground is as even as paint: where before has some shade and after none, it was painted over.
    if (drawn < 0.3 && !isClipped && wide.is(p) < 0.3 && wide.was(p) > 0.8) return 0;
    // White that ran out flattens the drawing, and nothing was replaced.
    if (isClipped && is < 0.5) return 0.5;
    const alike = ramp(0.35, 0.8, (ab.of[p]! - near.ma.of[p]! * near.mb.of[p]!) / Math.sqrt(Math.max(old, 0.5) * Math.max(is, 0.5))), inNow = ramp(1.5, 5, Math.sqrt(is));
    good += drawn * alike; all += drawn; kept += inNow * alike; shown += inNow;
    return 0.5 + drawn * (alike - 0.5);
  });
  // The second: a busy ground gave way to a plain one, and only the thing before it is left to tell.
  const agrees = all > 0 ? good / all : 0, isSame = agrees > 0.3 || (kept > same.length * 0.03 && kept > shown * 0.6);
  if (agrees > REPLACED) return { same, agrees, isSame };
  // At the rim of a replaced place a square still sees the thing beside it, and the calm ground next to it is mostly new, too.
  const gone = made(a, (p) => (seen.of[p] && same[p]! < 0.15 ? 1 : 0)), beside = soft(gone, REACH + 1), farther = soft(gone, REACH * 2);
  return { same: same.map((share, p) => (beside.of[p]! > 1e-3 || (farther.of[p]! > 1e-3 && share <= 0.75) ? 0 : share)), agrees, isSame };
}

function laidOver(before: Pixels, after: Pixels): Laid | null {
  const size = smaller(before, EDGE), { height, width } = size, was = planesOf(before, size), plain = planesOf(after, size);
  const isSolid = (of: Pixels, u: number, v: number): boolean => u >= 0 && v >= 0 && u < 1 && v < 1 && of.data[(Math.floor(v * of.height) * of.width + Math.floor(u * of.width)) * 4 + 3]! >= 250;
  const read = (now: Planes, at: (x: number, y: number) => readonly [number, number]): Laid => ({ size, was, now, ...likeness(was, now, made(size, (p) => {
    const x = p % width, y = (p - x) / width, [u, v] = at(x, y);
    return isSolid(before, (x + 0.5) / width, (y + 0.5) / height) && isSolid(after, (u + 0.5) / width, (v + 0.5) / height) ? 1 : 0;
  })) });
  const asIs = Math.abs(after.width / after.height / (before.width / before.height) - 1) < 0.02 ? read(plain, (x, y) => [x, y]) : null;
  if (asIs && asIs.agrees > LIES) return asIs;
  const both = (edge: number): readonly [Planes, Planes] => { const to = smaller(before, edge); return [planesOf(before, to), planesOf(after, to)]; };
  const fine = both(700), lie = lieOf(both(320), fine), kx = fine[0][0].width / width, ky = fine[0][0].height / height;
  const at = (x: number, y: number): readonly [number, number] => { const [u, v] = lie.at((x + 0.5) * kx - 0.5, (y + 0.5) * ky - 0.5); return [(u + 0.5) / kx - 0.5, (v + 0.5) / ky - 0.5]; };
  const moved = read(plain.map((of) => made(of, (p) => { const x = p % width, [u, v] = at(x, (p - x) / width); return between(of.of, width, height, 1, 0, u, v); })) as unknown as Planes, at);
  if (moved.isSame && moved.agrees > (asIs?.agrees ?? 0) + 0.02) return moved;
  return asIs?.isSame ? asIs : null;
}

// ── The spots the look is fitted on ──

/** Of each square of so many pixels a side one is read; and fewer than so many spots tell nothing. */
const SQUARE = 5, LEAST = 40;
interface Spots {
  readonly aspect: number; readonly u: readonly number[]; readonly v: readonly number[];
  /** Three a spot, 0 to 1. */
  readonly before: Float32Array; readonly after: Float32Array;
  readonly trust: Float32Array;
  /** 1 where the drawing itself says that it is the same thing. */
  readonly sure: Uint8Array;
  /** The nearest of six colors, -1 for grays. */
  readonly family: Int8Array;
}
/** From every square the calmest pixel: there a slip by a pixel or a JPEG's blocks change nothing. */
function spotsOf({ now, same, size: { height, width }, was }: Laid, aspect: number): Spots {
  const at: number[] = [], trust: number[] = [];
  const unrest = (of: Planes, p: number): number => { let sum = 0; for (const { of: c } of of) for (const q of [p - 1, p + 1, p - width, p + width]) sum += Math.abs((c[q] ?? c[p]!) - c[p]!); return sum; };
  for (let top = 0; top + SQUARE <= height; top += SQUARE) for (let left = 0; left + SQUARE <= width; left += SQUARE) {
    let best = -1, calmest = Infinity;
    for (let y = 0; y < SQUARE; y += 1) for (let x = 0; x < SQUARE; x += 1) {
      const p = (top + y) * width + left + x;
      if (!same[p]) continue;
      const noise = unrest(was, p) + unrest(now, p) + (Math.abs(x - 2) + Math.abs(y - 2)) * 4;
      if (noise < calmest) { calmest = noise; best = p; }
    }
    if (best >= 0) { at.push(best); trust.push(same[best]! / (1 + calmest / 120)); }
  }
  const colors = (of: Planes): Float32Array => Float32Array.from({ length: at.length * 3 }, (_, i) => of[i % 3]!.of[at[Math.floor(i / 3)]!]! / 255), before = colors(was), after = colors(now);
  const family = Int8Array.from(at, (_, i) => {
    const [a, b] = [before, after].map((of) => [of[i * 3]!, of[i * 3 + 1]!, of[i * 3 + 2]!] as const) as [Readonly<Rgb>, Readonly<Rgb>], chroma = (c: Readonly<Rgb>): number => Math.max(...c) - Math.min(...c), one = chroma(b) > chroma(a) ? b : a;
    return chroma(one) < 40 / 255 ? -1 : Math.round(hueSixth(...one)) % 6;
  });
  return { aspect, before, after, family, trust: Float32Array.from(trust), sure: Uint8Array.from(at, (p) => (same[p]! > 0.75 ? 1 : 0)), u: at.map((p) => (p % width + 0.5) / width), v: at.map((p) => (Math.floor(p / width) + 0.5) / height) };
}

/** The value that `share` of all weight stays under. */
function under(values: readonly (readonly [number, number])[], share: number): number {
  const sorted = [...values].sort((a, b) => a[0] - b[0]), all = sorted.reduce((sum, [, weight]) => sum + weight, 0);
  let run = 0;
  for (const [value, weight] of sorted) { run += weight; if (run >= all * share) return value; }
  return 0;
}

const rest = (kind: StepKind): Step => ({ kind, values: KNOBS[kind].map((one) => one.rest) });
/** Where the search begins: the middle change of color, and of light at every place of the curve. From rest it ends in worse places. */
function firstGuess({ after, before }: Spots, trust: Float32Array): Step[] {
  const reds: [number, number][] = [], blues: [number, number][] = [], tones: [number, number, number][] = [];
  trust.forEach((weight, i) => {
    if (weight < 0.05) return;
    const [r, g, b] = before.subarray(i * 3, i * 3 + 3) as unknown as Rgb, [r2, g2, b2] = after.subarray(i * 3, i * 3 + 3) as unknown as Rgb;
    tones.push([0.2126 * r + 0.7152 * g + 0.0722 * b, 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2, weight]);
    if (Math.min(r, g, b, r2, g2, b2) < 0.1 || Math.max(r, g, b, r2, g2, b2) > 0.92) return;
    reds.push([Math.log(r2 / g2 * g / r), weight]); blues.push([Math.log(b2 / g2 * g / b), weight]);
  });
  const red = Math.exp(reds.length > 20 ? under(reds, 0.5) : 0), blue = Math.exp(blues.length > 20 ? under(blues, 0.5) : 0), most = (v: number): number => Math.min(0.9, Math.max(-0.9, v));
  // The gains of `temperature` solved for its two values.
  const tint = most((red + blue - 2) / (0.12 + 0.12 * (red + blue))), warm = most((red - blue) * (1 - 0.12 * tint) / 0.6);
  let last = 0;
  const light = LIGHT.map((x) => { const near = tones.filter(([tone]) => Math.abs(tone - x) < 0.06).map(([tone, is, weight]) => [is - tone, weight] as const); if (near.length >= 5) last = under(near, 0.5); return held(x + last); });
  return [{ kind: 'temperature', values: [warm, tint] }, rest('channels'), { kind: 'light', values: tidied('light', light) }, rest('vibrance'), rest('hues'), rest('vignette')];
}

// ── The fit ──

interface Fit { readonly steps: readonly Step[]; /** At every spot, in color steps. */ readonly left: Float32Array }
type Fitter = (start: readonly Step[], rounds: number, reach: number) => Fit;
/** What one square color step weighs against the wish for quiet values. */
const CALM = 4;

/** Inside the limits, and no curve falls. */
function tidied(kind: StepKind, values: readonly number[]): number[] {
  const out = values.map((v, i) => Math.min(KNOBS[kind][i]!.max, Math.max(KNOBS[kind][i]!.min, v))), run = kind === 'light' ? LIGHT.length : kind === 'channels' ? CHANNEL.length : 0;
  if (run) for (let i = 0; i < out.length; i += 1) if (i % run) out[i] = Math.max(out[i - 1]!, out[i]!);
  return out;
}
/** `m` is symmetric with a firm diagonal, so no rows are changed about. Both are used up. */
function solved(m: Float64Array, b: Float64Array): Float64Array {
  const n = b.length;
  for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
    const by = m[j * n + i]! / m[i * n + i]!;
    if (!by) continue;
    for (let k = i; k < n; k += 1) m[j * n + k]! -= by * m[i * n + k]!;
    b[j]! -= by * b[i]!;
  }
  for (let i = n - 1; i >= 0; i -= 1) { for (let k = i + 1; k < n; k += 1) b[i]! -= m[i * n + k]! * b[k]!; b[i]! /= m[i * n + i]!; }
  return b;
}

/** Levenberg-Marquardt over all values at once. Past `reach` color steps a spot counts as another picture and pulls less and less. */
function fitterOf({ after, aspect, before, u, v }: Spots, trust: Float32Array): Fitter {
  const count = trust.length, all = trust.reduce((sum, one) => sum + one, 0), lab = new Float64Array(3), want = new Float64Array(count * 3), room = new Float64Array(count * 3);
  const labAt = (of: Float32Array, q: number): void => { srgb8ToLabInto(of[q]! * 255, of[q + 1]! * 255, of[q + 2]! * 255, lab); };
  // As the eye weighs it (CIEDE2000 without its turn of blue): a strong color hides more than a gray.
  for (let q = 0; q < want.length; q += 3) { labAt(after, q); want.set(lab, q); const light = (lab[0]! - 50) ** 2; room[q] = 1 / (1 + 0.015 * light / Math.sqrt(20 + light)); room[q + 1] = room[q + 2] = 1 / (1 + 0.04 * Math.hypot(lab[1]!, lab[2]!)); }
  const offOf = (drawn: Float32Array): Float64Array => { const out = new Float64Array(count * 3); for (let q = 0; q < out.length; q += 3) { labAt(drawn, q); for (let n = 0; n < 3; n += 1) out[q + n] = (lab[n]! - want[q + n]!) * room[q + n]!; } return out; };
  /** After each step from the first on. */
  const drawFrom = (steps: readonly Step[], base: Float32Array): Float32Array[] => {
    let last = base;
    return steps.map((step) => {
      const paint = painterOf(step, aspect), out = new Float32Array(count * 3), c: Rgb = [0, 0, 0];
      for (let i = 0, q = 0; i < count; i += 1, q += 3) { c[0] = last[q]!; c[1] = last[q + 1]!; c[2] = last[q + 2]!; paint(c, u[i]!, v[i]!); out[q] = c[0]; out[q + 1] = c[1]; out[q + 2] = c[2]; }
      last = out;
      return out;
    });
  };
  const square = (rows: Float64Array, q: number): number => rows[q]! ** 2 + rows[q + 1]! ** 2 + rows[q + 2]! ** 2;

  return (start, rounds, reach) => {
    const firsts = start.map((_, s) => start.slice(0, s).reduce((sum, { kind }) => sum + KNOBS[kind].length, 0)), knobs = start.flatMap(({ kind }) => KNOBS[kind]), size = knobs.length, far = reach * reach;
    const bends = start.flatMap(({ kind }, s) => (BENDS[kind] ?? []).map(({ at, factors }): Bend => ({ at: at + firsts[s]!, factors }))), bentBy = ({ at, factors }: Bend, values: readonly number[]): number => factors.reduce((sum, factor, i) => sum + factor * values[at + i]!, 0);
    const costOf = (rows: Float64Array, values: readonly number[]): number => {
      let sum = 0;
      for (let i = 0; i < count; i += 1) { const off = square(rows, i * 3); sum += trust[i]! * far * off / (far + off); }
      return sum / all + CALM * (knobs.reduce((cost, one, k) => cost + one.calm * (values[k]! - one.rest) ** 2, 0) + bends.reduce((cost, bend) => cost + bentBy(bend, values) ** 2, 0));
    };
    let steps = start, drawn = drawFrom(steps, before), rows = offOf(drawn.at(-1) ?? before), values = steps.flatMap((step) => step.values), cost = costOf(rows, values), damping = 0.003;
    for (let round = 0; round < (size ? rounds : 0); round += 1) {
      const slopes: Float32Array[] = [];
      for (const [s, step] of steps.entries()) {
        const base = s ? drawn[s - 1]! : before;
        for (const [k, { max, nudge }] of KNOBS[step.kind].entries()) {
          const way = step.values[k]! + nudge > max ? -nudge : nudge, moved: Step = { kind: step.kind, values: step.values.map((old, i) => (i === k ? old + way : old)) }, off = offOf(drawFrom([moved, ...steps.slice(s + 1)], base).at(-1)!);
          slopes.push(Float32Array.from(off, (one, q) => (one - rows[q]!) / way));
        }
      }
      const m = new Float64Array(size * size), pull = new Float64Array(size), counts = Float64Array.from(trust, (share, i) => share / (1 + square(rows, i * 3) / far) ** 2 / all), weighed = new Float64Array(count * 3);
      for (let a = 0; a < size; a += 1) {
        const mine = slopes[a]!, one = knobs[a]!;
        let toward = 0;
        for (let q = 0; q < weighed.length; q += 1) { weighed[q] = mine[q]! * counts[Math.floor(q / 3)]!; toward -= weighed[q]! * rows[q]!; }
        pull[a] = toward - (values[a]! - one.rest) * one.calm * CALM;
        for (let b = a; b < size; b += 1) { const other = slopes[b]!; let sum = 0; for (let q = 0; q < weighed.length; q += 1) sum += weighed[q]! * other[q]!; m[a * size + b] = sum; m[b * size + a] = sum; }
        m[a * size + a]! += one.calm * CALM;
      }
      for (const bend of bends) { const by = bentBy(bend, values); bend.factors.forEach((f, i) => { pull[bend.at + i]! -= f * by * CALM; bend.factors.forEach((g, j) => { m[(bend.at + i) * size + bend.at + j]! += f * g * CALM; }); }); }
      let gain = 0;
      for (let tries = 0; tries < 5; tries += 1) {
        const firm = m.slice();
        for (let a = 0; a < size; a += 1) firm[a * (size + 1)] = firm[a * (size + 1)]! * (1 + damping) + 1e-7;
        const move = solved(firm, pull.slice()), next = steps.map(({ kind, values: old }, s): Step => ({ kind, values: tidied(kind, old.map((one, k) => one + move[firsts[s]! + k]!)) }));
        const nextDrawn = drawFrom(next, before), nextRows = offOf(nextDrawn.at(-1)!), nextValues = next.flatMap((step) => step.values), nextCost = costOf(nextRows, nextValues);
        if (nextCost < cost) { gain = (cost - nextCost) / cost; steps = next; drawn = nextDrawn; rows = nextRows; values = nextValues; cost = nextCost; damping = Math.max(1e-4, damping * 0.3); break; }
        damping = Math.min(1e3, damping * 8);
      }
      if (gain < 0.004) break;
    }
    return { steps, left: Float32Array.from({ length: count }, (_, i) => Math.sqrt(square(rows, i * 3))) };
  };
}

// ── As few steps as do it ──

interface Left { readonly usual: number; readonly worst: number; readonly families: readonly number[] }
function leftOf(left: Float32Array, weights: Float32Array, family: Int8Array): Left {
  const mean = (of: number | null): number => { let sum = 0, all = 0; left.forEach((one, i) => { if (of === null || family[i] === of) { sum += one * weights[i]!; all += weights[i]!; } }); return all >= (of === null ? 1e-6 : 5) ? sum / all : 0; };
  return { usual: mean(null), worst: under(Array.from(left, (one, i) => [one, weights[i]!] as const), 0.95), families: [0, 1, 2, 3, 4, 5].map(mean) };
}
/** Whether a person would see that `poorer` is further from the after; each family by itself, or a red sign that is wrong drowns in a gray wall. */
const looksWorse = (poorer: Left, richer: Left): boolean => poorer.usual > richer.usual + 0.45 || poorer.worst > richer.worst + 1.4 || poorer.families.some((one, n) => one > richer.families[n]! + 1.3);

/** Steps that only follow this pair's chance would spoil the next photo: each goes when nobody sees it missing. */
function fewest(spots: Spots, trust: Float32Array, start: readonly Step[]): Fit & { readonly seen: Left } {
  const fit = fitterOf(spots, trust), full = fit(fit(start, 4, 14).steps, 5, 6), weights = trust.map((share, i) => share / (1 + (full.left[i]! / 6) ** 4)), read = (one: Fit): Left => leftOf(one.left, weights, spots.family), without = (steps: readonly Step[], kind: StepKind): Step[] => steps.filter((one) => one.kind !== kind);
  let chosen = full, best = read(full);
  // The eighteen values of the hues first: they can imitate every other step, and then break up smooth grays.
  const needed = (kind: StepKind): number => (kind === 'hues' ? -1e9 : read(fit(without(full.steps, kind), 0, 6)).usual - (kind === 'channels' || kind === 'light' ? 0.5 : 0));
  for (const { kind } of full.steps.map((step) => ({ kind: step.kind, by: needed(step.kind) })).sort((a, b) => a.by - b.by)) {
    let tried = fit(without(chosen.steps, kind), 2, 6), left = read(tried);
    if (left.usual > best.usual + (kind === 'hues' ? 5 : 2)) continue;
    if (looksWorse(left, best)) { tried = fit(tried.steps, 4, 6); left = read(tried); }
    if (looksWorse(left, best)) continue;
    chosen = tried;
    if (left.usual < best.usual && left.worst <= best.worst) best = left;
  }
  const last = fit(chosen.steps, 4, 6);
  return { ...last, seen: read(last) };
}

/** From here a difference stands out, in color steps; more where the same is drawn, half of it where another thing is. */
const STANDS_OUT = 9, SMALLEST = 0.004;
function othersIn({ now, same, size, was }: Laid, steps: readonly Step[], before: Pixels): Box[] {
  const { height, width } = size, paints = steps.map((step) => painterOf(step, before.width / before.height)), c: Rgb = [0, 0, 0], isAfter = soft(made(size, (p) => {
    const x = p % width, y = (p - x) / width;
    for (let n = 0; n < 3; n += 1) c[n] = was[n]!.of[p]! / 255;
    for (const paint of paints) paint(c, (x + 0.5) / width, (y + 0.5) / height);
    return deltaE2000Srgb8(c[0] * 255, c[1] * 255, c[2] * 255, now[0].of[p]!, now[1].of[p]!, now[2].of[p]!) > STANDS_OUT * (same[p]! > 0.8 ? 1.6 : same[p]! < 0.15 ? 0.5 : 1) ? 1 : 0;
  }), 2);
  // Thin lines come from a slip by a pixel: a place is where 17 of 25 are off.
  const is = Uint8Array.from(isAfter.of, (share) => (share > 0.67 ? 1 : 0)), kx = before.width / width, ky = before.height / height;
  const isLarge = ({ bottom, left, right, top }: Box): boolean => { let sum = 0; for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) sum += is[y * width + x]!; return sum >= is.length * SMALLEST; };
  return places(is, width, 6).filter(isLarge).slice(0, 3).map(({ bottom, left, right, top }) => within({ left: left * kx, top: top * ky, right: right * kx, bottom: bottom * ky }, before));
}

/** Of any size; `after` may be another size, and lie a little off. */
export function learnLook(before: Pixels, after: Pixels): Look | NoLook {
  const laid = laidOver(before, after), spots = laid && spotsOf(laid, before.width / before.height);
  if (!laid || !spots || spots.trust.length < LEAST) return { ok: false, say: 'These two do not show the same photo, or one is cut much smaller: a look is learned from one photo before and after its edit.' };
  const { sure } = spots, whole = spots.trust;
  let trust = whole, start: readonly Step[] = firstGuess(spots, trust);
  // Where a part is another picture, a calm ground may be another one, too, and no drawing tells. So the sure spots are asked alone, and a calm one joins once their look explains it.
  if (laid.agrees <= REPLACED && sure.reduce((sum, one) => sum + one, 0) >= LEAST) {
    const alone = whole.map((share, i) => share * sure[i]!);
    let now: Fit = fewest(spots, alone, firstGuess(spots, alone));
    for (let round = 0; round < 3; round += 1) { const { left } = now; trust = whole.map((share, i) => (sure[i] ? share : share / (1 + (left[i]! / 3) ** 6))); now = fitterOf(spots, trust)(now.steps, 2, 6); }
    start = now.steps;
  }
  const { seen, steps: found } = fewest(spots, trust, start), steps = found.map(({ kind, values }): Step => ({ kind, values: values.map((one) => Math.round(one * 1000) / 1000) }));
  return { ok: true, steps, usual: seen.usual, worst: seen.worst, others: othersIn(laid, steps, before) };
}

const BY_CHANNEL: ReadonlySet<StepKind> = new Set(['temperature', 'channels', 'light']);
/** The photo in that look, at its own size. Clear stays clear. */
export function withLook<T extends Pixels>(photo: T, { steps }: Pick<Look, 'steps'>): T {
  const data = photo.data.slice(), { height, width } = photo, paintsOf = (some: readonly Step[]): Paint[] => some.map((step) => painterOf(step, width / height)), c: Rgb = [0, 0, 0];
  if (!steps.length) return { ...photo, data };
  // The first steps take each channel by itself: 256 answers are enough for them.
  const table = new Float32Array(768), heads = paintsOf(steps.filter(({ kind }) => BY_CHANNEL.has(kind))), others = paintsOf(steps.filter(({ kind }) => !BY_CHANNEL.has(kind)));
  for (let value = 0; value < 256; value += 1) { c.fill(value / 255); for (const paint of heads) paint(c, 0, 0); table.set(c, value * 3); }
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 4) {
    if (!data[p + 3]) continue;
    c[0] = table[data[p]! * 3]!; c[1] = table[data[p + 1]! * 3 + 1]!; c[2] = table[data[p + 2]! * 3 + 2]!;
    for (const paint of others) paint(c, (x + 0.5) / width, (y + 0.5) / height);
    data[p] = c[0] * 255; data[p + 1] = c[1] * 255; data[p + 2] = c[2] * 255;
  }
  return { ...photo, data };
}
