/**
 * Takes the white shine of a lamp or a flash off a thing. In linear light a shining pixel is the thing's own color under a white
 * veil, (1 - a) * color + a; so the veil is measured and taken off, and color and print under it come back. Only where it is burned out
 * the color around it is laid in. White paint looks alike: a bright spot must pass every test of a reflection, or no pixel changes.
 */
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import { between, soft, under } from '@/lib/automation/imagine/plane';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

export interface Unglared<T extends Pixels = Pixels> {
  /** The very same object when nothing was done. */
  readonly photo: T;
  /** Where shine was taken off, in pixels of the photo. */
  readonly places: readonly Box[];
  /** 0 to 1: how much of what changed was burned out, so that the color around it was laid in. Print that was there is gone. */
  readonly guessed: number;
  /** Why nothing was done; null when something was. */
  readonly why: string | null;
}

/** Measured at this long edge and laid on at full size. The limits below that count pixels were tuned on parts of about a million pixels: another edge needs them anew. */
const EDGE = 1024;
/** Around a named box so many times its long side is read, too: the thing's own color must be seen on all sides of the shine. */
const ROOM = 1;

/** All in linear light, 0 to 1. A spot must rise over what surrounds it by this share of the way to white, and by this much, and by four sigmas of the grain. */
const LEAST_VEIL = 0.05, LEAST_RISE = 0.02, OF_GRAIN = 4;
/** Its faint end is followed outward down to this, or three sigmas; else it brightens the color that is taken for the thing's own. */
const TAIL = 0.002, TAIL_GRAIN = 3, TAIL_ROUNDS = 8;
/** A pixel this far below the veil around it is dark print under it. */
const PRINT = 0.015;
const LEAST_PEAK = 0.12, LEAST_PIXELS = 8;
/** What is this bright is white already. */
const WHITE = 0.5;
/** Shine comes in over many pixels, by a few hundredths each; paint in one or two. */
const MOST_STEP = 0.06;
/** Where the veil is this thick a lamp burns out; a white surface mostly does not. */
const THICK = 0.8, BURNED = 0.85, LEAST_BURNED = 0.6;
/** How far the color may be from the thing's own under white, as a share of that color; asked only where there is enough color, on enough pixels. */
const OTHER_COLOR = 0.35, LEAST_COLOR = 0.03, LEAST_ASKED = 6;
/** A veil thinner than twice this counts less and less, down to nothing: no step at its end, and no grain lifted. */
const FAINT = 0.01;
/** Between these the color around it takes over from what can still be read; past MOST_VEIL one step of 255 would become twenty. */
const GUESS_FROM = 0.6, GUESS_TO = 0.85, MOST_VEIL = 0.95;
const LEVELS = 4096;

const WHY = {
  white: 'what lies under it is nearly white itself, so shine cannot be told from it',
  edge: 'it ends in a sharp edge, as white paint or a label does',
  flat: 'it is white but not burned out, as a white surface is',
  color: 'its color is not that of the thing under white light, so it is printed or painted',
} as const;
type Verdict = 'glare' | 'small' | keyof typeof WHY;

interface Scene {
  readonly width: number; readonly height: number;
  readonly linear: Float32Array; readonly solid: Uint8Array;
  /** The least of the three colors, which holds the veil; and the same without thin strokes. */
  readonly least: Float32Array; readonly level: Float32Array;
  /** 1 in a bright spot; `out` with its faint end. */
  readonly spot: Uint8Array; readonly out: Uint8Array;
  /** Of the thing itself, under the spots, too: its least color, and all three. */
  readonly base: Float32Array; readonly own: Float32Array;
  readonly veil: Float32Array;
}

export function withoutGlare<T extends Pixels>(photo: T, at?: Box): Unglared<T> {
  const nothing = (why: string): Unglared<T> => ({ photo, places: [], guessed: 0, why });
  const none = nothing('No shine was found there: nothing bright stands out from a darker thing around it. The box must hold all of the shine.');
  const asked = at ?? { left: 0, top: 0, right: photo.width, bottom: photo.height }, room = at ? Math.max(at.right - at.left, at.bottom - at.top) * ROOM : 0;
  const part: Box = { left: Math.max(0, Math.floor(asked.left - room)), top: Math.max(0, Math.floor(asked.top - room)), right: Math.min(photo.width, Math.ceil(asked.right + room)), bottom: Math.min(photo.height, Math.ceil(asked.bottom + room)) };
  const wide = part.right - part.left, high = part.bottom - part.top, by = Math.max(1, Math.max(wide, high) / EDGE), width = Math.round(wide / by), height = Math.round(high / by);
  if (!(width >= 8 && height >= 8)) return none;
  const kx = wide / width, ky = high / height, scene = sceneOf(photo, part, width, height);
  if (!scene) return none;

  const { out, spot, veil } = scene, seen = new Uint8Array(width * height), places: Box[] = [], taken: number[] = [];
  const isAsked = (p: number): boolean => { const x = part.left + (p % width + 0.5) * kx, y = part.top + (Math.floor(p / width) + 0.5) * ky; return x >= asked.left && x < asked.right && y >= asked.top && y < asked.bottom; };
  let refused: keyof typeof WHY | null = null, largest = 0;
  for (let start = 0; start < spot.length; start += 1) {
    if (!spot[start] || seen[start]) continue;
    const mine = reached([start], seen, width, (p) => spot[p] === 1);
    let all = 0, inside = 0;
    for (const p of mine) { all += veil[p]!; if (isAsked(p)) inside += veil[p]!; }
    if (inside < all / 2) continue;
    const verdict = judged(mine, scene);
    if (verdict === 'glare') {
      const box = boxAround(mine, width);
      for (const p of mine) taken.push(p);
      places.push({ left: part.left + Math.floor(box.left * kx), top: part.top + Math.floor(box.top * ky), right: Math.min(part.right, part.left + Math.ceil(box.right * kx)), bottom: Math.min(part.bottom, part.top + Math.ceil(box.bottom * ky)) });
    } else if (verdict !== 'small' && mine.length > largest) { largest = mine.length; refused = verdict; }
  }
  if (!taken.length) return refused ? nothing(`This is no shine that can be taken off: ${WHY[refused]}.`) : none;

  // Ended where the spot ends, a veil of 2 % would leave a visible step on anything dark.
  const zone = reached(taken, Uint8Array.from(spot), width, (p) => out[p] === 1), { gain, guessed, plus } = liftOf(zone, scene);
  const data = photo.data.slice(), box = boxAround(zone, width);
  const x1 = Math.min(wide, Math.ceil((box.right + 1) * kx)), y1 = Math.min(high, Math.ceil((box.bottom + 1) * ky));
  for (let y = Math.max(0, Math.floor((box.top - 1) * ky)); y < y1; y += 1) for (let x = Math.max(0, Math.floor((box.left - 1) * kx)); x < x1; x += 1) {
    const u = (x + 0.5) / kx - 0.5, v = (y + 0.5) / ky - 0.5, times = between(gain, width, height, 1, 0, u, v), to = ((y + part.top) * photo.width + x + part.left) * 4;
    for (let c = 0; c < 3; c += 1) {
      const more = between(plus, width, height, 3, c, u, v);
      if (Math.abs(times - 1) > 1e-6 || Math.abs(more) > 1e-6) data[to + c] = encodeLinear(times * SRGB8_TO_LINEAR[data[to + c]!]! + more);
    }
  }
  return { photo: { ...photo, data }, places, guessed, why: null };
}

function sceneOf(photo: Pixels, part: Box, width: number, height: number): Scene | null {
  const count = width * height, { linear, solid } = smallOf(photo, part, width, height);
  const least = Float32Array.from({ length: count }, (_, p) => (solid[p] ? Math.min(linear[p * 3]!, linear[p * 3 + 1]!, linear[p * 3 + 2]!) : 0)), level = withoutStrokes(least, width, height), floor = floorOf(level, solid, width, height);
  // 1.4826 makes a sigma of the median distance.
  const grain = 1.4826 * under(least.map((value, p) => Math.abs(value - level[p]!)), 0.5, (p) => solid[p] === 1), rise = Math.max(LEAST_RISE, OF_GRAIN * grain), tail = Math.max(TAIL, TAIL_GRAIN * grain);
  const spot = Uint8Array.from(level, (value, p) => { const over = value - floor[p]!; return solid[p] && floor[p]! <= WHITE && over > rise && over / (1 - floor[p]!) > LEAST_VEIL ? 1 : 0; });
  if (!spot.includes(1)) return null;
  const out = grown(spot, width, height, 2), known = new Uint8Array(count);
  let base = level;
  for (let round = 0, isMore = true; isMore && round < TAIL_ROUNDS; round += 1) {
    for (let p = 0; p < count; p += 1) known[p] = solid[p] && !out[p] ? 1 : 0;
    base = filledIn(level, 1, known, width, height);
    const wider = grown(out.map((is, p) => (is && solid[p] && level[p]! - base[p]! > tail ? 1 : 0)), width, height, 3);
    isMore = false;
    for (let p = 0; p < count; p += 1) if (wider[p] && !out[p]) { out[p] = 1; isMore = true; }
  }
  const veil = withoutStrokes(level.map((value, p) => (out[p] && solid[p] ? veilOf(value, base[p]!) : 0)), width, height);
  return { width, height, linear, solid, least, level, spot, out, base, own: filledIn(linear, 3, known, width, height), veil };
}
const veilOf = (value: number, base: number): number => Math.min(1, Math.max(0, (value - base) / Math.max(1e-3, 1 - base)));

function judged(mine: readonly number[], { base, height, linear, own, solid, spot, veil, width }: Scene): Verdict {
  let peak = 0, bright = 0, thick = 0, burned = 0;
  for (const p of mine) { peak = Math.max(peak, veil[p]!); bright += base[p]!; }
  if (mine.length < LEAST_PIXELS || peak < LEAST_PEAK) return 'small';
  if (bright / mine.length > WHITE) return 'white';
  const steps: number[] = [], off: number[] = [];
  for (const p of mine) {
    if (beside(p, width).some((q) => q >= 0 && q < spot.length && solid[q] === 1 && !spot[q])) {
      const x = p % width, y = (p - x) / width, row = y * width;
      steps.push(Math.hypot(veil[row + Math.min(width - 1, x + 1)]! - veil[row + Math.max(0, x - 1)]!, veil[Math.min(height - 1, y + 1) * width + x]! - veil[Math.max(0, y - 1) * width + x]!) / 2);
    }
    const a = veil[p]!, at = p * 3, low = Math.min(linear[at]!, linear[at + 1]!, linear[at + 2]!);
    if (a > THICK) { thick += 1; if (low >= BURNED) burned += 1; continue; }
    if (a < LEAST_PEAK) continue;
    // White light leaves the differences between the three colors as they are, only (1 - a) times as large.
    const ownLow = Math.min(own[at]!, own[at + 1]!, own[at + 2]!);
    let miss = 0, all = 0;
    for (let c = 0; c < 3; c += 1) { const s = own[at + c]! - ownLow; all += s * s; miss += (linear[at + c]! - low - (1 - a) * s) ** 2; }
    if (Math.sqrt(all) >= LEAST_COLOR) off.push(Math.sqrt(miss / all));
  }
  if (steps.length && under(steps, 0.5) > MOST_STEP) return 'edge';
  if (thick >= 4 && burned < thick * LEAST_BURNED) return 'flat';
  return off.length >= LEAST_ASKED && under(off, 0.5) > OTHER_COLOR ? 'color' : 'glare';
}

/** What each pixel is multiplied by, and what is then added to its three colors. */
function liftOf(zone: readonly number[], { base, least, out, own, solid, veil, width, height }: Scene): { readonly gain: Float32Array; readonly plus: Float32Array; readonly guessed: number } {
  // A veil is smooth and print is not: it is read beside the print and goes on over it, so the print keeps its contrast.
  const raw = least.map((value, p) => (out[p] && solid[p] ? veilOf(value, base[p]!) : 0)), known = Uint8Array.from(raw, (a, p) => (solid[p] && !(out[p] && a < veil[p]! - PRINT) ? 1 : 0));
  const smooth = soft({ width, height, of: filledIn(raw, 1, known, width, height) }, 2).of, gain = new Float32Array(raw.length).fill(1), plus = new Float32Array(raw.length * 3);
  let all = 0, guessed = 0;
  for (const p of zone) {
    const read = smooth[p]!, a = Math.min(MOST_VEIL, read >= 2 * FAINT ? read : read * read / (2 * FAINT));
    if (!solid[p] || a <= 0) continue;
    const t = Math.min(1, Math.max(0, (a - GUESS_FROM) / (GUESS_TO - GUESS_FROM))), guess = t * t * (3 - 2 * t), times = (1 - guess) / (1 - a);
    gain[p] = times;
    for (let c = 0; c < 3; c += 1) plus[p * 3 + c] = guess * own[p * 3 + c]! - a * times;
    all += 1; guessed += guess;
  }
  return { gain, plus, guessed: all ? guessed / all : 0 };
}

/** The part in linear light, each new pixel the mean of those under it; solid only where all of them are. */
function smallOf({ data, width: across }: Pixels, part: Box, width: number, height: number): { readonly linear: Float32Array; readonly solid: Uint8Array } {
  const linear = new Float32Array(width * height * 3), solid = new Uint8Array(width * height).fill(1), many = new Uint32Array(width * height), wide = part.right - part.left, high = part.bottom - part.top;
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const p = Math.min(height - 1, Math.floor((y + 0.5) * height / high)) * width + Math.min(width - 1, Math.floor((x + 0.5) * width / wide)), from = ((y + part.top) * across + x + part.left) * 4;
    for (let c = 0; c < 3; c += 1) linear[p * 3 + c]! += SRGB8_TO_LINEAR[data[from + c]!]!;
    many[p]! += 1;
    if (data[from + 3]! < 250) solid[p] = 0;
  }
  for (let at = 0; at < linear.length; at += 1) linear[at]! /= Math.max(1, many[Math.floor(at / 3)]!);
  return { linear, solid };
}

const beside = (p: number, width: number): readonly number[] => { const x = p % width; return [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]; };
/** `from` and all that hangs together with it; marks them in `seen`. */
function reached(from: readonly number[], seen: Uint8Array, width: number, may: (p: number) => boolean): number[] {
  const all = [...from];
  for (const p of all) seen[p] = 1;
  for (let n = 0; n < all.length; n += 1) for (const q of beside(all[n]!, width)) if (q >= 0 && q < seen.length && !seen[q] && may(q)) { seen[q] = 1; all.push(q); }
  return all;
}
function boxAround(all: readonly number[], width: number): Box {
  let left = Infinity, top = Infinity, right = 0, bottom = 0;
  for (const p of all) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return { left, top, right, bottom };
}

/** The median of five along the rows, then along the columns: strokes of up to two pixels go, edges stay. */
function withoutStrokes(of: Float32Array, width: number, height: number): Float32Array {
  const oneWay = (from: Float32Array, long: number, many: number, step: number, next: number): Float32Array => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < many; l += 1) for (let i = 0; i < long; i += 1) {
      const start = l * next, a = from[start + Math.max(0, i - 2) * step]!, b = from[start + Math.max(0, i - 1) * step]!, c = from[start + Math.min(long - 1, i + 1) * step]!, d = from[start + Math.min(long - 1, i + 2) * step]!;
      const low = Math.max(Math.min(a, b), Math.min(c, d)), high = Math.min(Math.max(a, b), Math.max(c, d));
      to[start + i * step] = Math.max(Math.min(low, high), Math.min(Math.max(low, high), from[start + i * step]!));
    }
    return to;
  };
  return oneWay(oneWay(of, width, height, 1, width), height, width, width, 1);
}

/** For each pixel the brightest level on which one can come to it from the border: what is as bright as a white ground it hangs together with is no spot. */
function floorOf(level: Float32Array, solid: Uint8Array, width: number, height: number): Float32Array {
  const steps = Uint16Array.from(level, (value) => Math.min(LEVELS - 1, Math.max(0, Math.round(value * (LEVELS - 1))))), first = new Int32Array(LEVELS).fill(-1), next = new Int32Array(level.length), floor = new Int32Array(level.length).fill(-1);
  const put = (p: number, value: number): void => { floor[p] = value; next[p] = first[value]!; first[value] = p; };
  for (let p = 0; p < level.length; p += 1) { const x = p % width, y = (p - x) / width; if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || !solid[p]) put(p, steps[p]!); }
  for (let now = LEVELS - 1; now >= 0;) {
    const p = first[now]!;
    if (p < 0) { now -= 1; continue; }
    first[now] = next[p]!;
    for (const q of beside(p, width)) if (q >= 0 && q < floor.length && floor[q]! < 0) put(q, Math.min(now, steps[q]!));
  }
  return Float32Array.from(floor, (value) => value / (LEVELS - 1));
}

/** Where nothing is `known`, a smooth way between what is known around it: means of ever larger squares, then back from the coarse to the fine. */
function filledIn(values: Float32Array, channels: number, known: Uint8Array, width: number, height: number): Float32Array {
  interface Step { readonly width: number; readonly height: number; readonly sum: Float32Array; readonly many: Float32Array }
  let fine: Step = { width, height, sum: values.map((value, at) => value * known[Math.floor(at / channels)]!), many: Float32Array.from(known) };
  const steps: Step[] = [fine];
  while (fine.width > 1 || fine.height > 1) {
    const w = Math.ceil(fine.width / 2), h = Math.ceil(fine.height / 2), next: Step = { width: w, height: h, sum: new Float32Array(w * h * channels), many: new Float32Array(w * h) };
    for (let y = 0; y < fine.height; y += 1) for (let x = 0; x < fine.width; x += 1) {
      const p = y * fine.width + x, to = (y >> 1) * w + (x >> 1);
      next.many[to]! += fine.many[p]!;
      for (let c = 0; c < channels; c += 1) next.sum[to * channels + c]! += fine.sum[p * channels + c]!;
    }
    steps.push(next);
    fine = next;
  }
  let coarse = fine, now = coarse.sum.map((value) => value / Math.max(1, coarse.many[0]!));
  for (const step of steps.slice(0, -1).reverse()) {
    const to = new Float32Array(step.sum.length);
    for (let y = 0; y < step.height; y += 1) for (let x = 0; x < step.width; x += 1) {
      const p = y * step.width + x, many = step.many[p]!;
      for (let c = 0; c < channels; c += 1) to[p * channels + c] = many > 0 ? step.sum[p * channels + c]! / many : between(now, coarse.width, coarse.height, channels, c, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5);
    }
    coarse = step; now = to;
  }
  return now;
}
