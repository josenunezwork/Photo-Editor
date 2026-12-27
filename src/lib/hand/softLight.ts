import { LINEAR, middleOfList } from './patch';
import type { HandRect } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import type { OfferedPlace } from './placesStain';

/**
 * A patch that light has washed out. Light that is missing or too much changes how bright a stuff is, not
 * what stuff it is. So between neighbors of the same hue the photo has one slope too many all along the patch's soft rim.
 * Of all round patches the right one is the one whose removal leaves the least slopes, and how much light has to go or
 * come is found the same way: neither is guessed from how bright a face or a window ought to be. Pure: no canvas, no GPU.
 */
/** A slope steeper than this between two cells is an edge of a thing, and no light is read from it. */
const EDGE = 0.45;
/** Hues farther apart than this are two stuffs. */
const HUE = 0.16;
const STOPS = [0.4, 0.7, 1, 1.3, 1.6, 1.9, 2.2] as const;

interface Slopes { readonly w: number; readonly h: number; readonly x0: number; readonly y0: number; readonly cell: number; /** Slope to the right and downwards, and how much each counts. */ readonly light: Float32Array; readonly right: Float32Array; readonly down: Float32Array; readonly byRight: Float32Array; readonly byDown: Float32Array }
export type Patch = [x: number, y: number, rx: number, ry: number, soft: number];

/** Stops of light that made this brightness, where a photo saturates softly: twice the light is one stop more also near white. */
const exposure = (v: number): number => Math.log2(-Math.log(1 - Math.min(0.995, Math.max(0.002, v))));

function slopesIn(photo: HandPhoto, { x: x0, y: y0, w: wide, h: high }: HandRect, cell: number, washed: boolean): Slopes | null {
  const w = Math.floor(wide / cell), h = Math.floor(high / cell);
  if (w < 8 || h < 8) return null;
  const light = new Float32Array(w * h), warm = new Float32Array(w * h), cold = new Float32Array(w * h), good = new Float32Array(w * h), step = Math.max(1, Math.floor(cell / 4));
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    let r = 0, g = 0, b = 0, n = 0, white = 0;
    for (let y = Math.floor(y0 + j * cell); y < Math.min(photo.height, y0 + (j + 1) * cell); y += step) for (let x = Math.floor(x0 + i * cell); x < Math.min(photo.width, x0 + (i + 1) * cell); x += step) {
      const p = (y * photo.width + x) * 4;
      if (!photo.data[p + 3]) continue;
      r += LINEAR[photo.data[p]!]!; g += LINEAR[photo.data[p + 1]!]!; b += LINEAR[photo.data[p + 2]!]!; n += 1;
      if (Math.max(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!) >= 250) white += 1;
    }
    if (!n) continue;
    const at = j * w + i, v = Math.max(0.002, (0.2126 * r + 0.7152 * g + 0.0722 * b) / n);
    light[at] = washed ? exposure(v) : Math.log2(v);
    warm[at] = Math.log((r / n + 0.004) / (g / n + 0.004)); cold[at] = Math.log((b / n + 0.004) / (g / n + 0.004));
    good[at] = washed ? 1 - white / n : 1;
  }
  const right = new Float32Array(w * h), down = new Float32Array(w * h), byRight = new Float32Array(w * h), byDown = new Float32Array(w * h);
  const weigh = (a: number, b: number) => good[a]! * good[b]! * Math.exp(-((warm[a]! - warm[b]!) ** 2 + (cold[a]! - cold[b]!) ** 2) / (HUE * HUE));
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    const a = j * w + i;
    if (i + 1 < w) { right[a] = light[a + 1]! - light[a]!; byRight[a] = weigh(a, a + 1); }
    if (j + 1 < h) { down[a] = light[a + w]! - light[a]!; byDown[a] = weigh(a, a + w); }
  }
  return { w, h, x0, y0, cell, light, right, down, byRight, byDown };
}

/** How much calmer the photo gets without the patch, as a share of the calm it would bring if the rim lay on an even wall. */
function calmer(s: Slopes, [cx, cy, rx, ry, soft]: Patch, sign: number, share: Float32Array): { readonly gain: number; readonly stops: number; readonly rim: number; readonly gains: Float64Array } {
  const { w, h, cell } = s, mx = (cx - s.x0) / cell - 0.5, my = (cy - s.y0) / cell - 0.5, ax = cell / rx, ay = cell / ry, gains = new Float64Array(STOPS.length);
  // Beyond its rim a patch changes nothing: only the cells that it reaches count, and one more on each side.
  const far = 1 + soft / 2, i0 = Math.max(0, Math.floor(mx - far / ax) - 1), i1 = Math.min(w - 1, Math.ceil(mx + far / ax) + 1), j0 = Math.max(0, Math.floor(my - far / ay) - 1), j1 = Math.min(h - 1, Math.ceil(my + far / ay) + 1);
  for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) { const t = Math.min(1, Math.max(0, (1 - Math.hypot((i - mx) * ax, (j - my) * ay)) / soft + 0.5)); share[j * w + i] = t * t * (3 - 2 * t); }
  let rim = 0;
  const count = (slope: number, by: number, change: number) => {
    rim += Math.abs(change);
    if (by < 0.02) return;
    const now = Math.min(EDGE, Math.abs(slope));
    for (let k = 0; k < STOPS.length; k += 1) gains[k]! += by * (now - Math.min(EDGE, Math.abs(slope + STOPS[k]! * change)));
  };
  for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) {
    const a = j * w + i, v = share[a]!;
    if (i < i1 && share[a + 1] !== v) count(s.right[a]!, s.byRight[a]!, sign * (share[a + 1]! - v));
    if (j < j1 && share[a + w] !== v) count(s.down[a]!, s.byDown[a]!, sign * (share[a + w]! - v));
  }
  let best = 0;
  for (let k = 1; k < STOPS.length; k += 1) if (gains[k]! > gains[best]!) best = k;
  // Between the steps the best amount lies where a bow through three of them is highest.
  const l = gains[best - 1], m = gains[best]!, r = gains[best + 1], bend = l === undefined || r === undefined ? 0 : l - 2 * m + r;
  return { gain: gains[best]!, stops: STOPS[best]! + (bend < 0 ? 0.3 * Math.max(-0.5, Math.min(0.5, (l! - r!) / 2 / bend)) : 0), rim, gains };
}

export type Rated = { readonly patch: Patch; readonly score: number; readonly stops: number; readonly sure: number };
/** Moves, stretches and softens a patch in ever smaller steps, as long as that rates better. */
function climb(own: Rated, rate: (patch: Patch) => Rated, first: number, last: number, rounds: number, fits: (patch: Patch) => boolean): Rated {
  for (let move = first; move > last; move /= 1.8) for (let round = 0, found = true; found && round < rounds; round += 1) {
    found = false;
    for (let k = 0; k < 5; k += 1) for (const by of [1, -1]) {
      const next = [...own.patch] as Patch;
      next[k] = k < 2 ? next[k]! + by * move * next[k + 2]! : next[k]! * (1 + move) ** by;
      if (!fits(next)) continue;
      const one = rate(next);
      if (one.score > own.score) { own = one; found = true; }
    }
  }
  return own;
}

/** Cells of the grid from the middle of a shade to its rim, and how far beyond it is read, in the same measure. */
const CELLS = 15, AROUND = 2.3;
/** How far off an expected size and place may be, as a share of them, and an expected light in stops; and so much calm outweighs one step away from it. */
const ASIDE = 0.2, LOOSE_FACE = 0.16, LOOSE_STOPS = 0.6, NOISE = 8;

/** Where a shade is expected from something else than its light: the light around it has the last word, as far as it says anything. */
export function settleShade(photo: HandPhoto, start: Patch, expected: number): Rated {
  const radius = Math.sqrt(start[2] * start[3]), x = Math.max(0, start[0] - AROUND * radius), y = Math.max(0, start[1] - AROUND * radius), slopes = slopesIn(photo, { x, y, w: Math.min(photo.width, start[0] + AROUND * radius) - x, h: Math.min(photo.height, start[1] + AROUND * radius) - y }, Math.max(1, radius / CELLS), false);
  if (!slopes) return { patch: start, score: 0, stops: expected, sure: 0 };
  const share = new Float32Array(slopes.w * slopes.h), rate = (patch: Patch): Rated => {
    const { gains, rim } = calmer(slopes, patch, 1, share), z = ((patch[0] - start[0]) / start[2]) ** 2 + ((patch[1] - start[1]) / start[3]) ** 2 + Math.log(patch[2] / start[2]) ** 2 + Math.log(patch[3] / start[3]) ** 2 + (0.5 * Math.log(patch[4] / start[4])) ** 2;
    let score = -Infinity, stops = expected, sure = 0;
    for (let s = STOPS[0] as number; s <= 2.21; s += 0.1) {
      const k = Math.min(STOPS.length - 2, Math.floor((s - STOPS[0]) / 0.3 + 1e-6)), t = (s - STOPS[k]!) / 0.3, gain = gains[k]! * (1 - t) + gains[k + 1]! * t, one = gain / NOISE - z / 2 / LOOSE_FACE / LOOSE_FACE - ((s - expected) / LOOSE_STOPS) ** 2 / 2;
      if (one > score) { score = one; stops = s; sure = rim > 0 ? gain / rim / s : 0; }
    }
    return { patch, score, stops, sure };
  };
  // From the expected place and from beside it: a hairline or a jaw may lie in the way of a step at a time.
  return [[0, 0], [ASIDE, 0], [-ASIDE, 0], [0, ASIDE], [0, -ASIDE]].map(([dx, dy]) => climb(rate([start[0] + dx! * start[2], start[1] + dy! * start[3], start[2], start[3], start[4]]), rate, 0.16, 0.02, 5, (patch) => patch[4] >= 0.12 && patch[4] <= 0.7)).reduce((a, b) => (b.score > a.score ? b : a));
}

/** The rim of a patch as points. */
export const ovalOf = ([x, y, rx, ry]: Patch): HandPoint[] => Array.from({ length: 40 }, (_, i) => ({ x: x + rx * Math.cos(i / 20 * Math.PI), y: y + ry * Math.sin(i / 20 * Math.PI) }));

/** So many starts are followed, and so far apart the patches must lie that count as two. */
const FOLLOWED = 14;

/** Where light has washed a photo out: mostly from a window at its border, so that the patch reaches out of the photo and its middle may lie on the border. */
export function findGlares(photo: HandPhoto): OfferedPlace[] {
  const { width, height } = photo, long = Math.max(width, height), slopes = slopesIn(photo, { x: 0, y: 0, w: width, h: height }, long / 90, true);
  if (!slopes) return [];
  // Light that washes out makes a place light: how light it is there, against the photo's middle.
  const { w, h, cell, light } = slopes, middle = middleOfList([...light]), pale = ([x, y, rx, ry]: Patch): number => { let sum = 0, n = 0; for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) if (Math.hypot(((i + 0.5) * cell - x) / rx, ((j + 0.5) * cell - y) / ry) < 0.9) { sum += light[j * w + i]!; n += 1; } return n ? 1 / (1 + Math.exp(-(sum / n - middle - 0.7) / 0.35)) : 0; };
  const share = new Float32Array(slopes.w * slopes.h), rate = (patch: Patch): Rated => {
    const { gain, stops, rim } = calmer(slopes, patch, -1, share), sure = rim > 0 ? gain / (rim * stops) : 0, [, , rx, ry, soft] = patch;
    // Most glares are one to two stops, and their rim is not much wider than a tenth of the photo.
    return { patch, stops, sure, score: sure <= 0 ? sure : pale(patch) * sure * Math.exp(-((Math.log2(stops / 1.2) / 0.6) ** 2) / 2) * Math.min(1, 0.09 * long / (soft * Math.sqrt(rx * ry))) };
  };
  const sizes = [0.12, 0.2, 0.32, 0.5].map((k) => k * long), starts: Rated[] = [];
  for (const u of [0, 0.25, 0.5, 0.75, 1]) for (const v of [0, 0.25, 0.5, 0.75, 1]) for (const rx of sizes) for (const ry of sizes) starts.push(rate([u * width, v * height, rx, ry, Math.min(0.6, 0.06 * long / Math.sqrt(rx * ry))]));
  const fits = ([x, y, rx, ry, soft]: Patch) => Math.max(rx, ry) <= long && Math.min(rx, ry) >= 0.06 * long && soft >= 0.08 && soft <= 0.7 && x >= -0.2 * long && y >= -0.2 * long && x <= width + 0.2 * long && y <= height + 0.2 * long;
  const near = (a: Patch, b: Patch, by: number) => Math.hypot((a[0] - b[0]) / (a[2] + b[2]), (a[1] - b[1]) / (a[3] + b[3])) * 2 < by && Math.abs(Math.log(a[2] * a[3] / b[2] / b[3])) < 1.6 * by;
  const first: Rated[] = [];
  for (const one of starts.sort((a, b) => b.score - a.score)) { if (first.length >= FOLLOWED) break; if (one.score > 0 && first.every((o) => !near(o.patch, one.patch, 0.45))) first.push(one); }
  const kept: Rated[] = [];
  for (const one of first.map((own) => climb(own, rate, 0.24, 0.03, 4, fits)).sort((a, b) => b.score - a.score)) if (kept.every((o) => !near(o.patch, one.patch, 0.5))) kept.push(one);
  return kept.map(({ patch: [x, y, rx, ry, soft], score, stops }) => ({ outline: ovalOf([x, y, rx, ry, soft]), soft: soft * Math.sqrt(rx * ry), score, stops }));
}
