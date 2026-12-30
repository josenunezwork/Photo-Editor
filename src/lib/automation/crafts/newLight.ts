/**
 * A thing that was cut out of a photo, in the light an image model drew it in: the pixels and the print stay the photo's own, and only
 * the slow light is taken over, as a ratio in linear light. The drawing is first laid on the thing by its lines (shift, width, height);
 * where they do not fit, the model drew another thing, and its light is worth nothing.
 */
import { cut, sized, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { away, between, made, softer, type Plane, type Planes } from '@/lib/automation/imagine/plane';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

import { lumaAt } from './grain';

/** The long side of the thing where all is measured. */
const EDGE = 512;
/** Solid from here on (0.95), and so many pixels in from there: nearer to its outline the old ground is still in the colors. */
const SOLID = 242, RIM = 3;
/** Steps of 255 to the next pixel that make a line; the second for dark, matte things, whose lines are only 6 to 11. Fewer lines than `LEAST` say nothing. */
const STEPS = [12, 6], LEAST = 16;
/** So far a model draws a thing beside its place, in pixels of the small copy, and so much larger or smaller. */
const SHIFT = 16, STRETCH = 0.06;
/** The search grows finer: steps of the shift, and of the size. */
const FINER = [[2, 0.02], [1, 0.008], [0.5, 0.003], [0.25, 0.001]] as const;
/** So much of the lines must lie inside of the drawing. */
const INSIDE = 0.7;
/** Lines are what stands out over so many pixels; `DARK` (linear) keeps black from counting as one. */
const LINES = 6, DARK = 0.02;
/** `SOME` of imagine/real.ts, read off real drawings: under it lines do not lie on each other. */
const SAME = 0.62;
/** The light changes over a bell of at least 12 pixels, or 4 % of the short side: narrower, and drawn letters come along as light. `softer` over 2.4 sigma is that bell. */
const SIGMA = 12, SIGMA_SHARE = 0.04, OF_SIGMA = 2.4;
/** The light may go to so many times, linear; `NIGHT` keeps the ratio calm in black. */
const LEAST_LIGHT = 0.45, MOST_LIGHT = 2.2, NIGHT = 0.005;
/** `LEAST_TINT` and `MOST_TINT` of imagine/real.ts, times 2.2 because here it is linear: a black label must not turn blue. */
const LEAST_TINT = 0.066, MOST_TINT = 0.264, TINT_FROM = 120;
/** Under this it is the model's drift and no other light: 9 steps of 255 on white, where imagine/changed.ts begins to count. */
const DRIFT = 0.08;

export type Lit =
  | { readonly ok: true; /** False: the light is the same, and `pixels` are the given ones. */ readonly isLit: boolean; readonly pixels: Pixels; /** How well the drawn lines fit, up to 1. */ readonly alike: number; /** How far beside its place it was drawn at most, in pixels of the photo. */ readonly off: number }
  | { readonly ok: false; readonly why: 'plain' | 'other'; readonly say: string };
/** Shift across and down, then size across and down. */
type Way = readonly [number, number, number, number];

const held = (v: number, least: number, most: number): number => Math.min(most, Math.max(least, v));
const linear = (from: Pixels): Planes => [0, 1, 2].map((c) => made(from, (p) => SRGB8_TO_LINEAR[from.data[p * 4 + c]!]!)) as unknown as Planes;
const brightness = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const lightOf = ([r, g, b]: Planes): Plane => made(r, (p) => brightness(r.of[p]!, g.of[p]!, b.of[p]!));

/** 1 for what is the thing for sure; thin things get a thinner rim. */
function coreOf({ data, height, width }: Pixels): Plane | null {
  const far = away((p) => data[p * 4 + 3]! < SOLID, width, height, RIM + 2);
  for (const rim of [RIM, 1, 0]) {
    let count = 0;
    const core = made({ width, height }, (p) => { const x = p % width, y = (p - x) / width; if (Math.min(far[p]!, x + 1, y + 1, width - x, height - y) <= rim) return 0; count += 1; return 1; });
    if (count >= LEAST) return core;
  }
  return null;
}

/** The mean around each pixel, of the core alone where one is given. */
function meanIn(of: Plane, by: number, core?: Plane): Plane {
  if (!core) return softer(of, by);
  const all = softer(core, by), sum = softer(made(of, (p) => of.of[p]! * core.of[p]!), by);
  return made(of, (p) => sum.of[p]! / Math.max(1e-6, all.of[p]!));
}
/** What stands out from the light around it, as a share of that light: the same under any slow light. */
function linesIn(of: Plane, core?: Plane): Plane {
  const fine = meanIn(of, 1, core), slow = meanIn(of, LINES, core);
  return made(of, (p) => (fine.of[p]! - slow.of[p]!) / (slow.of[p]! + DARK));
}

/** Where the thing has lines to be found by. */
function linedPlaces({ data, width }: Pixels, core: Plane): number[] {
  let found: number[] = [];
  for (const least of STEPS) {
    found = [];
    core.of.forEach((is, p) => {
      if (!is) return;
      const own = lumaAt(data, p * 4), x = p % width;
      if ([x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width].some((q) => q >= 0 && q < core.of.length && core.of[q]! > 0 && Math.abs(lumaAt(data, q * 4) - own) >= least)) found.push(p);
    });
    if (found.length >= LEAST) break;
  }
  return found;
}

/** How alike pairs of values run, -1 to 1; -1 when too many of them are missing. */
function alikeIn(count: number, pair: (k: number) => readonly [number, number] | null): number {
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
  for (let k = 0; k < count; k += 1) { const one = pair(k); if (!one) continue; const [a, b] = one; n += 1; sa += a; sb += b; aa += a * a; bb += b * b; ab += a * b; }
  if (n === 0 || n < count * INSIDE) return -1;
  const spread = (aa - sa * sa / n) * (bb - sb * sb / n);
  return spread > 0 ? (ab - sa * sb / n) / Math.sqrt(spread) : -1;
}

/** The way that lays the lines best, first over all shifts and three sizes, then finer. */
function wayOf(fit: (way: Way, most: number) => number): Way {
  // A pattern fits at many places: of equals the nearest counts.
  const worth = (way: Way, most: number): number => fit(way, most) - 0.001 * Math.hypot(way[0], way[1]);
  let best: Way = [0, 0, 1, 1], top = worth(best, 256);
  const test = (way: Way, most: number): boolean => { const now = worth(way, most); if (now <= top + 1e-6) return false; top = now; best = way; return true; };
  for (const size of [1, 0.97, 1.03]) for (let dy = -SHIFT; dy <= SHIFT; dy += 1) for (let dx = -SHIFT; dx <= SHIFT; dx += 1) test([dx, dy, size, size], 256);
  top = worth(best, 1024);
  for (const [shift, size] of FINER) for (let round = 0; round < 4; round += 1) {
    let isBetter = false;
    for (let k = 0; k < 4; k += 1) for (const sign of [-1, 1]) {
      const next = best.map((v, n) => (n !== k ? v : k < 2 ? held(v + sign * shift, -SHIFT, SHIFT) : held(v + sign * size, 1 - STRETCH, 1 + STRETCH))) as unknown as Way;
      if (test(next, 1024)) isBetter = true;
    }
    if (!isBetter) break;
  }
  return best;
}

/** How many times brighter each place of the thing became, for each color, linear. */
function ratiosOf(was: Planes, now: Planes, core: Plane): Planes {
  const by = Math.round(OF_SIGMA * Math.max(SIGMA, SIGMA_SHARE * Math.min(core.width, core.height))), near = softer(core, by), old = was.map((of) => meanIn(of, by, core));
  const raw = now.map((of, c) => {
    const slow = meanIn(of, by, core), from = was[c]!;
    let before = 0, after = 0;
    core.of.forEach((is, p) => { if (is) { before += from.of[p]!; after += of.of[p]!; } });
    const all = before > 1e-4 ? held(after / before, LEAST_LIGHT, MOST_LIGHT) : 1;
    return made(of, (p) => (near.of[p]! > 1e-4 ? held((slow.of[p]! + NIGHT * all) / (old[c]!.of[p]! + NIGHT), LEAST_LIGHT, MOST_LIGHT) : all));
  });
  const mean = made(core, (p) => brightness(raw[0]!.of[p]!, raw[1]!.of[p]!, raw[2]!.of[p]!));
  const tint = made(core, (p) => LEAST_TINT + MOST_TINT * Math.min(1, encodeLinear(brightness(old[0]!.of[p]!, old[1]!.of[p]!, old[2]!.of[p]!)) / TINT_FROM));
  return raw.map((of) => made(of, (p) => mean.of[p]! * held(of.of[p]! / mean.of[p]!, 1 - tint.of[p]!, 1 + tint.of[p]!))) as unknown as Planes;
}

/** `box`: where the thing lies in the photo, as large as its pixels. `drawn`: the model's reply as it came, of the whole photo, in any size. */
export function inNewLight({ box, pixels }: { readonly box: Box; readonly pixels: Pixels }, photo: Size, drawn: Pixels): Lit {
  const { height, width } = pixels, kx = drawn.width / photo.width, ky = drawn.height / photo.height, by = Math.min(1, EDGE / Math.max(width, height), kx);
  const small = sized(pixels, { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }), core = coreOf(small), lined = core ? linedPlaces(small, core) : [];
  if (!core || lined.length < LEAST) return { ok: false, why: 'plain', say: 'It has no print or lines by which the drawn one could be told to be the same, so it keeps its own light.' };

  const w = small.width, h = small.height, fx = w / width, fy = h / height, room = SHIFT * 2 / by;
  const area = within({ left: (box.left - room) * kx, top: (box.top - room) * ky, right: (box.right + room) * kx, bottom: (box.bottom + room) * ky }, drawn), wide = area.right - area.left, high = area.bottom - area.top;
  const near = sized(cut(drawn, area), { width: Math.max(1, Math.round(wide / kx * fx)), height: Math.max(1, Math.round(high / ky * fy)) }), gx = near.width / wide, gy = near.height / high;
  /** From a pixel of the small thing to its place in `near`. */
  const at = (x: number, y: number, [dx, dy, sx, sy]: Way): readonly [number, number] => {
    const u = w / 2 + (x + 0.5 - w / 2) * sx + dx, v = h / 2 + (y + 0.5 - h / 2) * sy + dy;
    return [((u / fx + box.left) * kx - area.left) * gx - 0.5, ((v / fy + box.top) * ky - area.top) * gy - 0.5];
  };

  const was = linear(small), drew = linear(near), own = linesIn(lightOf(was), core), theirs = linesIn(lightOf(drew));
  const way = wayOf((one, most) => {
    const every = Math.max(1, Math.ceil(lined.length / most));
    return alikeIn(Math.ceil(lined.length / every), (k) => {
      const p = lined[k * every]!, x = p % w, [u, v] = at(x, (p - x) / w, one);
      return u < 0 || v < 0 || u > near.width - 1 || v > near.height - 1 ? null : [own.of[p]!, between(theirs.of, near.width, near.height, 1, 0, u, v)];
    });
  });
  const now = drew.map((of) => made(core, (p) => { if (!core.of[p]) return 0; const x = p % w, [u, v] = at(x, (p - x) / w, way); return between(of.of, near.width, near.height, 1, 0, u, v); })) as unknown as Planes;
  const inside: number[] = [];
  core.of.forEach((is, p) => { if (is) inside.push(p); });
  const laid = linesIn(lightOf(now), core), alike = alikeIn(inside.length, (k) => [own.of[inside[k]!]!, laid.of[inside[k]!]!]);
  if (alike < SAME) return { ok: false, why: 'other', say: 'The image model drew another thing in its place, or drew it elsewhere, so it keeps its own light.' };

  const off = Math.hypot((Math.abs(way[0]) + Math.abs(way[2] - 1) * w / 2) / fx, (Math.abs(way[1]) + Math.abs(way[3] - 1) * h / 2) / fy), ratios = ratiosOf(was, now, core);
  if (inside.every((p) => ratios.every(({ of }) => Math.abs(of[p]! - 1) <= DRIFT))) return { ok: true, isLit: false, pixels, alike, off };
  const data = pixels.data.slice();
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const to = (y * width + x) * 4;
    if (data[to + 3] === 0) continue;
    const u = (x + 0.5) * fx - 0.5, v = (y + 0.5) * fy - 0.5;
    for (let c = 0; c < 3; c += 1) data[to + c] = encodeLinear(SRGB8_TO_LINEAR[data[to + c]!]! * between(ratios[c]!.of, w, h, 1, 0, u, v));
  }
  return { ok: true, isLit: true, pixels: { width, height, data }, alike, off };
}
