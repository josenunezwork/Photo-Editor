import { LINEAR } from './patch';
import type { HandRect } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';

/** A slope steeper than this between two cells is an edge of a thing, and no light is read from it. */
const EDGE = 0.45;
/** Hues farther apart than this are two stuffs. */
const HUE = 0.16;
const STOPS = [0.4, 0.7, 1, 1.3, 1.6, 1.9, 2.2] as const;

interface Slopes { readonly w: number; readonly h: number; readonly x0: number; readonly y0: number; readonly cell: number; /** Slope to the right and downwards, and how much each counts. */ readonly light: Float32Array; readonly right: Float32Array; readonly down: Float32Array; readonly byRight: Float32Array; readonly byDown: Float32Array }
export type Patch = [x: number, y: number, rx: number, ry: number, soft: number];

function slopesIn(photo: HandPhoto, { x: x0, y: y0, w: wide, h: high }: HandRect, cell: number): Slopes | null {
  const w = Math.floor(wide / cell), h = Math.floor(high / cell);
  if (w < 8 || h < 8) return null;
  const light = new Float32Array(w * h), warm = new Float32Array(w * h), cold = new Float32Array(w * h), good = new Uint8Array(w * h), step = Math.max(1, Math.floor(cell / 4));
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.floor(y0 + j * cell); y < Math.min(photo.height, y0 + (j + 1) * cell); y += step) for (let x = Math.floor(x0 + i * cell); x < Math.min(photo.width, x0 + (i + 1) * cell); x += step) {
      const p = (y * photo.width + x) * 4;
      if (!photo.data[p + 3]) continue;
      r += LINEAR[photo.data[p]!]!; g += LINEAR[photo.data[p + 1]!]!; b += LINEAR[photo.data[p + 2]!]!; n += 1;
    }
    if (!n) continue;
    const at = j * w + i, v = Math.max(0.002, (0.2126 * r + 0.7152 * g + 0.0722 * b) / n);
    light[at] = Math.log2(v);
    warm[at] = Math.log((r / n + 0.004) / (g / n + 0.004)); cold[at] = Math.log((b / n + 0.004) / (g / n + 0.004));
    good[at] = 1;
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

/** How much calmer the photo gets without the patch, for each of `STOPS`. */
function calmer(s: Slopes, [cx, cy, rx, ry, soft]: Patch, share: Float32Array): Float64Array {
  const { w, h, cell } = s, mx = (cx - s.x0) / cell - 0.5, my = (cy - s.y0) / cell - 0.5, ax = cell / rx, ay = cell / ry, gains = new Float64Array(STOPS.length);
  // Beyond its rim a patch changes nothing: only the cells that it reaches count, and one more on each side.
  const far = 1 + soft / 2, i0 = Math.max(0, Math.floor(mx - far / ax) - 1), i1 = Math.min(w - 1, Math.ceil(mx + far / ax) + 1), j0 = Math.max(0, Math.floor(my - far / ay) - 1), j1 = Math.min(h - 1, Math.ceil(my + far / ay) + 1);
  for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) { const t = Math.min(1, Math.max(0, (1 - Math.hypot((i - mx) * ax, (j - my) * ay)) / soft + 0.5)); share[j * w + i] = t * t * (3 - 2 * t); }
  const count = (slope: number, by: number, change: number) => {
    if (by < 0.02) return;
    const now = Math.min(EDGE, Math.abs(slope));
    for (let k = 0; k < STOPS.length; k += 1) gains[k]! += by * (now - Math.min(EDGE, Math.abs(slope + STOPS[k]! * change)));
  };
  for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) {
    const a = j * w + i, v = share[a]!;
    if (i < i1 && share[a + 1] !== v) count(s.right[a]!, s.byRight[a]!, share[a + 1]! - v);
    if (j < j1 && share[a + w] !== v) count(s.down[a]!, s.byDown[a]!, share[a + w]! - v);
  }
  return gains;
}

export type Rated = { readonly patch: Patch; readonly score: number; readonly stops: number };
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
const ASIDE = 0.2, LOOSE_PLACE = 0.25, LOOSE_STOPS = 0.6, NOISE = 8;

/**
 * A shade that lies on a thing, found by its light. Missing light changes how bright a stuff is, not what stuff it is. So
 * between neighbors of the same hue the photo has one slope too many all along the shade's soft rim. Of all round patches
 * the right one is the one whose removal leaves the least slopes, and how much light has to come back is found the same
 * way: it is not guessed from how bright a face ought to be. Pure: no canvas, no GPU.
 * Where the shade is expected comes from something else, a face for one: the light around it has the last word, as far as
 * it says anything.
 */
export function settleShade(photo: HandPhoto, start: Patch, expected: number): Rated {
  const radius = Math.sqrt(start[2] * start[3]), x = Math.max(0, start[0] - AROUND * radius), y = Math.max(0, start[1] - AROUND * radius), slopes = slopesIn(photo, { x, y, w: Math.min(photo.width, start[0] + AROUND * radius) - x, h: Math.min(photo.height, start[1] + AROUND * radius) - y }, Math.max(1, radius / CELLS));
  if (!slopes) return { patch: start, score: 0, stops: expected };
  const share = new Float32Array(slopes.w * slopes.h), rate = (patch: Patch): Rated => {
    const gains = calmer(slopes, patch, share), z = ((patch[0] - start[0]) / start[2]) ** 2 + ((patch[1] - start[1]) / start[3]) ** 2 + Math.log(patch[2] / start[2]) ** 2 + Math.log(patch[3] / start[3]) ** 2 + (0.5 * Math.log(patch[4] / start[4])) ** 2;
    let score = -Infinity, stops = expected;
    for (let s = STOPS[0] as number; s <= 2.21; s += 0.1) {
      const k = Math.min(STOPS.length - 2, Math.floor((s - STOPS[0]) / 0.3 + 1e-6)), t = (s - STOPS[k]!) / 0.3, gain = gains[k]! * (1 - t) + gains[k + 1]! * t, one = gain / NOISE - z / 2 / LOOSE_PLACE / LOOSE_PLACE - ((s - expected) / LOOSE_STOPS) ** 2 / 2;
      if (one > score) { score = one; stops = s; }
    }
    return { patch, score, stops };
  };
  // From the expected place and from beside it: a hairline or a jaw may lie in the way of a step at a time.
  return [[0, 0], [ASIDE, 0], [-ASIDE, 0], [0, ASIDE], [0, -ASIDE]].map(([dx, dy]) => climb(rate([start[0] + dx! * start[2], start[1] + dy! * start[3], start[2], start[3], start[4]]), rate, 0.16, 0.02, 5, (patch) => patch[4] >= 0.12 && patch[4] <= 0.7)).reduce((a, b) => (b.score > a.score ? b : a));
}

/** What is most often missing, in stops, and how well a shade must rate before its light counts for more than an outline drawn by eye: undamaged photos stay below. */
export const USUAL_STOPS = 1.2;
const SURE = 1;

/** The soft shade under a rough outline, or null where the light tells of none. */
export function shadeUnder(photo: HandPhoto, outline: readonly HandPoint[]): Rated | null {
  const side = (axis: 'x' | 'y') => { const all = outline.map((p) => p[axis]), least = Math.min(...all), most = Math.max(...all); return [(least + most) / 2, (most - least) / 2] as const; }, [x, rx] = side('x'), [y, ry] = side('y');
  if (Math.min(rx, ry) < 8) return null;
  const found = settleShade(photo, [x, y, rx, ry, 0.35], USUAL_STOPS);
  return found.score >= SURE ? found : null;
}

/** The rim of a patch as points. */
export const ovalOf = ([x, y, rx, ry]: Patch): HandPoint[] => Array.from({ length: 40 }, (_, i) => ({ x: x + rx * Math.cos(i / 20 * Math.PI), y: y + ry * Math.sin(i / 20 * Math.PI) }));
