/**
 * Lettering or a mark laid over a photo, with the shadow it throws: white, gray, colored, half see-through or embossed. A stroke
 * is what lies between two opposite steps close to each other; the edge of a product has only one. And, once somebody took it away,
 * where it still shows. For solid pictures; light and colors as stored, 0 to 255.
 */
import { stepsTo } from '@/lib/automation/askChain/maskReport';
import { cut, scaled, whole, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { between, soft } from '@/lib/automation/imagine/plane';
import { percentileSorted } from '@/lib/marketplace/color';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { grainOf, lumaAt } from './grain';

/** One channel, and what it would be there without the strokes. */
interface Channel { readonly of: Float32Array; readonly ground: Float32Array }
export interface Overlaid {
  /** Where it was looked for, in pixels of the photo; both masks are this place, at most `EDGE` long. */
  readonly area: Box; readonly width: number; readonly height: number;
  /** 1 where it is, exactly: whoever paints there goes 2 pixels further, for the soft edge. */
  readonly letters: Uint8Array; readonly shadow: Uint8Array;
  /** How far the shadow lies from the letters, in pixels of the masks; null without a soft one. */
  readonly shift: { readonly x: number; readonly y: number } | null;
  /** Smaller differences than this say nothing here. */
  readonly noise: number;
  readonly channels: readonly Channel[];
}
export interface Left { readonly what: 'letters' | 'shadow'; readonly box: Box }

/** All widths below were found on photos of about this size: a larger place is made smaller first. */
const EDGE = 1400;
/** A stroke is so many pixels wide; more, up to the last, on a long place. */
const LEAST_WIDE = 2, MOST_WIDE = 18, WIDEST = 34;
/** Measured on shop photos, all as shares of the step that counts: the step back, the pixels in between and how many of them, their peak, those that are marked, and a peak that needs no second witness. */
const BACK = 0.58, ALIKE = 0.42, MOSTLY = 0.6, PEAK = 0.85, MARKED = 0.28, SURE = 1.35;
/** Both sides of a stroke look alike: by so many levels, or this share of the larger step. */
const SIDES = 22, OF_STEP = 0.72;
/** More of the place than this is a pattern or a surface. */
const MOST_COVERED = 0.6;
/** A shadow is a darker copy of the letters: moved by at most `SHIFT`, blurred by one of `BLURS`, looked for within `BAND`. Darker than `MOST_DARK` of the ground it is a thing, a lock or a slot. */
const SHIFT = 8, BLURS = [1, 2, 3], BAND = 14, MOST_DARK = 0.5, SAMPLES = 30_000;
/** What is left is told square by square, each with enough strokes in it; from this share of its old strength on it shows. */
const TILE = 16, ENOUGH = 12, SHOWS = 0.15;
const WAYS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;

/** Medians of cells, then of nine cells: strokes fill less than half of those. */
function groundOf(of: Float32Array, width: number, height: number): Float32Array {
  const cell = Math.min(48, Math.max(6, Math.round(Math.min(width, height) / 12))), by = cell > 16 ? 2 : 1, cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const raw = new Float32Array(cols * rows), calm = new Float32Array(cols * rows), some = new Float32Array(cell * cell), out = new Float32Array(of.length), middle = (n: number): number => some.subarray(0, n).sort()[n >> 1]!;
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let n = 0;
    for (let y = r * cell; y < Math.min(height, (r + 1) * cell); y += by) for (let x = c * cell; x < Math.min(width, (c + 1) * cell); x += by) { some[n] = of[y * width + x]!; n += 1; }
    raw[r * cols + c] = middle(n);
  }
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let n = 0;
    for (let v = Math.max(0, r - 1); v <= Math.min(rows - 1, r + 1); v += 1) for (let u = Math.max(0, c - 1); u <= Math.min(cols - 1, c + 1); u += 1) { some[n] = raw[v * cols + u]!; n += 1; }
    calm[r * cols + c] = middle(n);
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out[y * width + x] = between(calm, cols, rows, 1, 0, (x + 0.5) / cell - 0.5, (y + 0.5) / cell - 0.5);
  return out;
}

/** Light, and two differences of color: red lettering can be as light as the gray it lies on. */
function channelsOf({ data, height, width }: Pixels): Channel[] {
  const all = [0, 1, 2].map(() => new Float32Array(width * height));
  for (let p = 0, at = 0; p < width * height; p += 1, at += 4) {
    const r = data[at]!, g = data[at + 1]!;
    all[0]![p] = lumaAt(data, at); all[1]![p] = r - g; all[2]![p] = data[at + 2]! - (r + g) / 2;
  }
  return all.map((of) => ({ of, ground: groundOf(of, width, height) }));
}

/** The step that counts: above the grain, and above what the photo does by itself around the named place. */
function stepOf(of: Float32Array, width: number, height: number, isAround: (x: number, y: number) => boolean, grain: number, isColor: boolean): number {
  const steps: number[] = [];
  for (let y = 1; y < height - 2; y += 1) for (let x = 1; x < width - 2; x += 1) {
    if (!isAround(x, y)) continue;
    const p = y * width + x, rise = (by: number): number => Math.abs(of[p + by]! + of[p + 2 * by]! - of[p - by]! - of[p]!) / 2;
    steps.push(Math.max(rise(1), rise(width)));
  }
  const usual = steps.length < 64 ? 0 : percentileSorted(Float32Array.from(steps).sort(), 0.85);
  return isColor ? Math.min(38, Math.max(8.5, 2.8 * grain + 1.3 * usual + 5)) : Math.min(32, Math.max(6, 2.8 * grain + 1.25 * usual + 3.5));
}

/** Adds to `votes` for each pixel between two opposite steps, along four ways: 1, or 2 for a clear one. */
function vote({ ground, of }: Channel, width: number, height: number, step: number, votes: Uint8Array): void {
  const widest = Math.min(WIDEST, Math.max(MOST_WIDE, Math.round(Math.max(width, height) / 22)));
  for (const [dx, dy] of WAYS) {
    const by = dy * width + dx, most = dx && dy ? Math.round(widest / Math.SQRT2) : widest;
    for (let y0 = 0; y0 < height; y0 += 1) for (let x0 = 0; x0 < width; x0 += 1) {
      if (x0 - dx >= 0 && y0 - dy >= 0 && y0 - dy < height) continue;
      const start = y0 * width + x0, long = Math.min(dx ? width - x0 : Infinity, dy > 0 ? height - y0 : dy < 0 ? y0 + 1 : Infinity);
      const value = (k: number): number => of[start + k * by]!, rise = (k: number): number => (value(k + 1) + value(k + 2) - value(k - 1) - value(k)) / 2, side = (k: number): number => (value(k) + value(k + 1) + value(k + 2)) / 3, off = (k: number, is: number): number => Math.abs(is - ground[start + k * by]!);
      const isTop = (k: number, here: number): boolean => { const next = rise(k + 1); return next * here <= 0 || Math.abs(next) <= Math.abs(here); };
      /** The last pixel of the stroke that begins after `k`, and its peak. */
      const strokeFrom = (k: number, first: number): { readonly end: number; readonly peak: number; readonly line: (m: number) => number } | null => {
        const sign = Math.sign(first), one = side(k - 3);
        for (let end = k + LEAST_WIDE; end <= Math.min(k + most, long - 4); end += 1) {
          const back = rise(end);
          if (back * sign >= 0 || Math.abs(back) < step * BACK || !isTop(end, back)) continue;
          const other = side(end + 1), line = (m: number): number => one + (other - one) * (m - k) / (end - k);
          if (Math.abs(one - other) > Math.max(SIDES, OF_STEP * Math.max(Math.abs(first), Math.abs(back)))) continue;
          let alike = 0, peak = 0, away = 0;
          for (let m = k + 1; m <= end; m += 1) { const much = (value(m) - line(m)) * sign; if (much >= step * ALIKE) alike += 1; peak = Math.max(peak, much); away += off(m, value(m)) / (end - k); }
          if (alike < (end - k) * MOSTLY || peak < step * PEAK) continue;
          // Between two letters lies ground: there the sides are farther from the ground than the middle is.
          const beside = (off(k - 1, one) + off(end + 1, other)) / 2;
          if (beside > step * 0.45 && away <= beside + step * 0.15) continue;
          return { end, peak, line };
        }
        return null;
      };
      for (let k = 3; k < long - LEAST_WIDE - 3;) {
        const first = rise(k), stroke = Math.abs(first) >= step && isTop(k, first) ? strokeFrom(k, first) : null;
        if (!stroke) { k += 1; continue; }
        for (let m = k + 1; m <= stroke.end; m += 1) if ((value(m) - stroke.line(m)) * Math.sign(first) >= step * MARKED) votes[start + m * by]! += stroke.peak >= step * SURE ? 2 : 1;
        // Its last step may be the first one of a hard shadow, or of the dark half of an embossed line.
        k = stroke.end;
      }
    }
  }
}

/** Finds how the soft shadow lies, and adds it to `shadow`. */
function addShadow(letters: Uint8Array, shadow: Uint8Array, { ground, of }: Channel, noise: number, width: number, height: number): Overlaid['shift'] {
  const far = stepsTo((p) => letters[p] === 1, width, height, BAND), near: number[] = [], floor = (p: number): number => Math.max(24, ground[p]!);
  // Right beside a letter its own soft edge speaks.
  far.forEach((by, p) => { if (by >= 2 && by < BAND) near.push(p); });
  const each = Math.max(1, Math.ceil(near.length / SAMPLES)), some = near.filter((_, n) => n % each === 0), xs = some.map((p) => p % width), ys = some.map((p) => Math.floor(p / width)), darker = some.map((p) => Math.max(0, ground[p]! - of[p]!) / floor(p));
  let best: { readonly x: number; readonly y: number; readonly strength: number; readonly explains: number; readonly copy: Float32Array } | null = null;
  for (const blur of BLURS) {
    const copy = soft(soft({ width, height, of: Float32Array.from(letters) }, blur), blur).of;
    for (let y = -SHIFT; y <= SHIFT; y += 1) for (let x = -SHIFT; x <= SHIFT; x += 1) {
      if (Math.abs(x) + Math.abs(y) < 2) continue;
      let cross = 0, all = 0;
      for (let n = 0; n < some.length; n += 1) {
        const u = xs[n]! - x, v = ys[n]! - y;
        if (u < 0 || v < 0 || u >= width || v >= height) continue;
        const much = copy[v * width + u]!;
        cross += darker[n]! * much; all += much * much;
      }
      if (cross > 0 && all > 0 && cross * cross / all > (best?.explains ?? 0)) best = { x, y, strength: cross / all, explains: cross * cross / all, copy };
    }
  }
  if (!best || best.strength * some.reduce((sum, p) => sum + floor(p), 0) / some.length <= noise) return null;
  const { copy, strength, x, y } = best;
  for (let p = 0; p < far.length; p += 1) {
    const u = p % width - x, v = Math.floor(p / width) - y;
    if (letters[p] || u < 0 || v < 0 || u >= width || v >= height) continue;
    const dark = ground[p]! - of[p]!;
    if (strength * copy[v * width + u]! * floor(p) > noise / 2 && dark > noise / 2 && dark <= Math.min(2 * strength * floor(p) + noise, MOST_DARK * floor(p))) shadow[p] = 1;
  }
  return { x, y };
}

/** Lettering in the place `at`; null where nothing is that looks like it. */
export function overlaidIn(photo: Pixels, at: Box): Overlaid | null {
  const inner = within(at, photo), wide = inner.right - inner.left, high = inner.bottom - inner.top, less = Math.max(1, Math.max(wide, high) / EDGE);
  if (Math.min(wide, high) < 8) return null;
  const area = within(wider(inner, Math.round(less * Math.min(20, Math.max(8, Math.min(wide, high) / less * 0.18)))), photo), part = scaled(cut(photo, area), EDGE), { height, width } = part, by = (area.right - area.left) / width;
  if (Math.min(width, height) < 16) return null;
  const channels = channelsOf(part), grain = grainOf(part, whole(part)) ?? 1.5, votes = new Uint8Array(width * height);
  const isAround = (x: number, y: number): boolean => x * by < inner.left - area.left || y * by < inner.top - area.top || x * by >= inner.right - area.left || y * by >= inner.bottom - area.top;
  channels.forEach((one, c) => { vote(one, width, height, stepOf(one.of, width, height, isAround, grain, c > 0), votes); });

  const { components, labels } = labelComponents(votes, width, height), sure = new Uint32Array(components.length + 1);
  votes.forEach((many, p) => { if (many > 1) sure[labels[p]!]! += 1; });
  // A line from side to side is a seam or a rail.
  const kept = components.filter(({ box, id, pixels }) => sure[id]! >= 4 && pixels >= 6 && !(box.width >= width && box.height <= Math.max(12, height / 4)) && !(box.height >= height && box.width <= Math.max(12, width / 4))), count = kept.reduce((sum, { pixels }) => sum + pixels, 0);
  if (count < Math.max(24, width * height * 0.0005) || count > width * height * MOST_COVERED) return null;

  const ids = new Set(kept.map(({ id }) => id)), letters = Uint8Array.from(labels, (id) => (ids.has(id) ? 1 : 0)), shadow = new Uint8Array(letters.length), light = channels[0]!, off = (c: number, p: number): number => channels[c]!.of[p]! - channels[c]!.ground[p]!;
  const steps: number[] = [];
  for (let p = 0; p < letters.length - 1; p += 1) if (p % width < width - 1 && !letters[p] && !letters[p + 1]) steps.push(Math.abs(light.of[p + 1]! - light.of[p]!));
  const noise = Math.max(6, 2.5 * percentileSorted(Float32Array.from(steps).sort(), 0.5));
  // Beside light strokes the dark ones without a color of their own are shadow.
  if (letters.reduce((sum, is, p) => sum + (is && off(0, p) > noise ? 1 : 0), 0) > count / 3) for (let p = 0; p < letters.length; p += 1) if (letters[p] && off(0, p) < -noise && Math.hypot(off(1, p), off(2, p)) < -off(0, p)) { letters[p] = 0; shadow[p] = 1; }
  const shift = addShadow(letters, shadow, light, noise, width, height);
  return { area, width, height, letters, shadow, shift, noise, channels };
}

/** Where it still shows in `after`, a picture as large as the photo, in whatever strength. Empty also when most of it is still there: then nobody took it away. */
export function leftOf({ area, channels, height, letters, noise, shadow, width }: Overlaid, after: Pixels): Left[] {
  const now = channelsOf(scaled(cut(after, area), EDGE)), across = Math.ceil(width / TILE), down = Math.ceil(height / TILE), by = (area.right - area.left) / width;
  const read = (mask: Uint8Array): { readonly t: number; readonly shows: boolean; readonly mean: readonly number[] }[] => {
    const many = new Uint32Array(across * down), cross = new Float64Array(many.length), own = new Float64Array(many.length), sums = channels.map(() => new Float64Array(many.length));
    for (let p = 0; p < mask.length; p += 1) {
      if (!mask[p]) continue;
      const t = Math.floor(Math.floor(p / width) / TILE) * across + Math.floor(p % width / TILE);
      many[t]! += 1;
      channels.forEach(({ ground, of }, c) => { const was = of[p]! - ground[p]!, is = now[c]!.of[p]! - now[c]!.ground[p]!; cross[t]! += was * is; own[t]! += was * was; sums[c]![t]! += was; });
    }
    return [...many.keys()].filter((t) => many[t]! >= ENOUGH && own[t]! > 0).map((t) => { const share = cross[t]! / own[t]!; return { t, shows: share >= SHOWS && share * Math.sqrt(own[t]! / many[t]!) >= noise, mean: sums.map((sum) => sum[t]! / many[t]!) }; });
  };
  const all = read(letters), gone = all.filter(({ shows }) => !shows);
  if (!gone.length || gone.length < all.length / 2) return [];
  // Only strokes that differ from their ground as those did that went: a slot beside the lettering was never meant.
  const ink = channels.map((_, c) => gone.reduce((sum, { mean }) => sum + mean[c]!, 0)), isInk = (mean: readonly number[]): boolean => mean.reduce((sum, one, c) => sum + one * ink[c]!, 0) > 0.5 * Math.hypot(...mean) * Math.hypot(...ink);
  const boxes = (what: Left['what'], some: readonly { readonly t: number }[]): Left[] => {
    const is = new Uint8Array(across * down);
    for (const { t } of some) is[t] = 1;
    return labelComponents(is, across, down).components.map(({ box: { height: h, width: w, x, y } }) => ({ what, box: within({ left: area.left + x * TILE * by, top: area.top + y * TILE * by, right: area.left + Math.min(width, (x + w) * TILE) * by, bottom: area.top + Math.min(height, (y + h) * TILE) * by }, after) }));
  };
  return [...boxes('letters', all.filter(({ mean, shows }) => shows && isInk(mean))), ...boxes('shadow', read(shadow).filter(({ shows }) => shows))];
}
