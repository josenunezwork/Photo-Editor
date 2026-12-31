/**
 * What stays on a thing ends where its own color ends. An outline by eye runs some pixels over, a found one takes a sliver of the thing along,
 * and in the new color each of these is a rim of the old one. So inside and just outside of it every pixel goes to the side whose colors it
 * has, and its neighbors have a say; what lies well inside stays as it was named.
 */
import type { Box, Picture } from './pictures';
import { evened } from './maskEven';
import { HALF } from './maskPixels';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

/** It is worked out on a copy of this size; and the band in which the border may move is this share of how thick the part is, on that copy. */
const COPY = 520, BAND = 0.3, ROUGH_BAND = 0.62, LEAST_BAND = 2, MOST_BAND = 16;
/** Kinds of color on each side, and rounds. */
const KINDS = 5, TURNS = 8, ROUNDS = 14;
/** Light says less than color: the same stuff lies in sun and in shade. */
const LIGHT = 0.7, COLOR = 2.4;
/** How much the neighbors weigh, and how fast that falls over an edge. */
const NEIGHBORS = 1.7, EDGE = 700;
/** Less apart than this the two sides have the same colors, and nothing is moved. */
const APART = 0.05, SAME = 0.035;

type Tone = readonly [number, number, number];
const line = (value: number): number => { const one = value / 255; return one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4; };
const LINE = Float32Array.from({ length: 256 }, (_, n) => line(n));
function toneOf(r: number, g: number, b: number): Tone {
  const x = LINE[r]!, y = LINE[g]!, z = LINE[b]!, l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z), m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z), s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return [LIGHT * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), COLOR * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s), COLOR * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)];
}
const far = (one: Tone, other: Tone): number => (one[0] - other[0]) ** 2 + (one[1] - other[1]) ** 2 + (one[2] - other[2]) ** 2;
/** The colors of one side. */
function kindsOf(tones: readonly Tone[], from: readonly number[]): Tone[] {
  if (!from.length) return [];
  const some = from.filter((_, n) => n % Math.max(1, Math.floor(from.length / 2500)) === 0).map((p) => tones[p]!), kinds: Tone[] = [some[some.length >> 1]!];
  while (kinds.length < KINDS) { let best = some[0]!, most = -1; for (let n = 0; n < some.length; n += 3) { const away = Math.min(...kinds.map((one) => far(one, some[n]!))); if (away > most) { most = away; best = some[n]!; } } if (most < 1e-4) break; kinds.push(best); }
  for (let turn = 0; turn < TURNS; turn += 1) {
    const sums = kinds.map(() => [0, 0, 0, 0]);
    for (const one of some) { let at = 0; for (let k = 1; k < kinds.length; k += 1) if (far(one, kinds[k]!) < far(one, kinds[at]!)) at = k; const sum = sums[at]!; sum[0]! += one[0]; sum[1]! += one[1]; sum[2]! += one[2]; sum[3]! += 1; }
    // A kind with next to nothing in it is a speck, and would speak for whatever looks like it.
    sums.forEach((sum, k) => { if (sum[3]!) kinds[k] = [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!]; });
    if (turn === TURNS - 1) return kinds.filter((_, k) => sums[k]![3]! > some.length * 0.02);
  }
  return kinds;
}

/** The hue and how strong it is, whatever light falls on it. In the dark there is only noise in it: it goes toward gray. */
const DARK = 0.12, /** Sun and sky move a color between yellow and blue, hardly between red and green: that says more. */ WARM = 0.35;
const hueOf = ([light, a, b]: Tone): readonly [number, number] => { const by = light / LIGHT + DARK; return [a / COLOR / by, b / COLOR / by]; };
const offHue = (one: readonly [number, number], other: readonly [number, number]): number => Math.hypot(one[0] - other[0], (one[1] - other[1]) * WARM);
/** Named colors nearer to the thing's own hue than this are the same stuff to the eye. */
const ONE_HUE = 0.012, NIGHT = 0.4, /** A piece has to be so much nearer to a named hue than to the thing's own. */ SPOT = 0.6, /** Along its border it is settled pixel by pixel, so far to both sides, by the middle of so many around each. */ RIM = 6, AROUND = 2, /** So far off may a color be that somebody named by eye. */ MOST_OFF = 0.035;
/**
 * What stays, named by its colors alone (`[r, g, b]`), where these are too near the thing's for a border in one pixel: a beige cloth on a green
 * sofa, the wood in front of it. Its own is what lies within half the way from its hue to the nearest of these, in light and in shade, and all else stays; then keepOwn settles the border. Null when no hue tells them apart.
 */
export function keepHues(photo: Picture, thing: Uint8Array, box: Box, colors: readonly (readonly [number, number, number])[]): Uint8Array | null {
  const tones = colors.map(([r, g, b]) => toneOf(r, g, b)), light = tones.filter(([one]) => one > LIGHT * NIGHT), /* A dark color has hardly a hue; what is dark stays by being none of the thing's. */ named = (light.length ? light : tones).map(hueOf), hop = Math.max(1, Math.floor(Math.sqrt(((box.right - box.left) * (box.bottom - box.top)) / 40_000))), hues: (readonly [number, number])[] = [];
  const hueAt = (p: number): readonly [number, number] => hueOf(toneOf(photo.data[p * 4]!, photo.data[p * 4 + 1]!, photo.data[p * 4 + 2]!));
  for (let y = box.top; y < box.bottom; y += hop) for (let x = box.left; x < box.right; x += hop) { const p = y * photo.width + x; if (thing[p]! >= HALF) hues.push(hueAt(p)); }
  const middle = (some: readonly (readonly [number, number])[]): readonly [number, number] => { const mid = (n: 0 | 1): number => some.map((one) => one[n]).sort((a, b) => a - b)[some.length >> 1]!; return [mid(0), mid(1)]; }, nearest = (hue: readonly [number, number], some: readonly (readonly [number, number])[]): number => Math.min(...some.map((one) => offHue(hue, one)));
  // Its own hue is the middle of all that is none of the named ones; and a color named by eye is a little off: each goes to the middle of what is nearest to it, but not far.
  let own = middle(hues), kept = named;
  for (let turn = 0; turn < 8; turn += 1) {
    const groups = kept.map((): (readonly [number, number])[] => []), mine: (readonly [number, number])[] = [];
    for (const hue of hues) { const off = kept.map((one) => offHue(hue, one)), at = off.indexOf(Math.min(...off)); if (offHue(hue, own) <= off[at]!) mine.push(hue); else groups[at]!.push(hue); }
    if (mine.length < hues.length * 0.05) return null;
    own = middle(mine);
    kept = named.map((one, n) => { if (groups[n]!.length < 20) return one; const is = middle(groups[n]!), off = offHue(is, one), by = Math.min(1, MOST_OFF / Math.max(1e-6, off)); return [one[0] + (is[0] - one[0]) * by, one[1] + (is[1] - one[1]) * by]; });
  }
  const all = [...named, ...kept], half = nearest(own, all) / 2;
  if (half * 2 < ONE_HUE) return null;
  const out = new Uint8Array(thing.length);
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const p = y * photo.width + x; if (thing[p]!) { const hue = hueAt(p); if (offHue(hue, own) > half) out[p] = 255; } }
  const made = keepOwn(photo, thing, out, box, 'all'), width = box.right - box.left, height = box.bottom - box.top, part = new Uint8Array(width * height), at = (p: number): number => (Math.floor(p / width) + box.top) * photo.width + (p % width) + box.left;
  for (let p = 0; p < part.length; p += 1) part[p] = Number(made[at(p)]! >= HALF);
  // A piece of it that is nearer to the thing's own hue, taken as a whole, is a spot of the thing in stronger light.
  const { components, labels } = labelComponents(part, width, height, 8), seen = components.map((): (readonly [number, number])[] => []), first = components[0]?.id ?? 1;
  for (let p = 0; p < part.length; p += 1 + (hop > 1 ? hop : 0)) if (labels[p]) seen[labels[p]! - first]!.push(hueAt(at(p)));
  const isSpot = seen.map((some) => !some.length || ((hue) => offHue(hue, own) * SPOT < nearest(hue, all))(middle(some))), near = stepsTo((p) => labels[p]! > 0 && !isSpot[labels[p]! - first]!, width, height, 9);
  for (let p = 0; p < part.length; p += 1) if (near[p]! > 4 && made[at(p)]!) made[at(p)] = 0;
  // The copy knows the border to a few pixels only.
  const isIn = Uint8Array.from(part, (_, p) => Number(made[at(p)]! >= HALF)), inward = stepsTo((p) => !isIn[p], width, height, RIM + AROUND + 1), outward = stepsTo((p) => isIn[p] === 1, width, height, RIM + AROUND + 1), rim = Uint8Array.from(isIn, (one) => one * 255);
  // Each pixel has one vote, so that a light stuff does not outshine a dark one beside it. A crease between the two is as dark as either: it goes with the thing.
  const says = new Float32Array(rim.length).fill(-1), isRim = (p: number, by: number): boolean => inward[p]! <= RIM + by && outward[p]! <= RIM + by && thing[at(p)]! >= HALF;
  for (let p = 0; p < rim.length; p += 1) if (isRim(p, AROUND)) { const q = at(p) * 4, tone = toneOf(photo.data[q]!, photo.data[q + 1]!, photo.data[q + 2]!), hue = hueOf(tone); says[p] = tone[0] < LIGHT * NIGHT * 0.75 ? 0 : Math.min(1, Math.max(0, 0.5 + (offHue(hue, own) - nearest(hue, all)) / (half * 2))); }
  for (let p = 0; p < rim.length; p += 1) {
    if (!isRim(p, 0)) continue;
    const x = p % width, y = (p - x) / width; let sum = 0, many = 0;
    for (let v = Math.max(0, y - AROUND); v <= Math.min(height - 1, y + AROUND); v += 1) for (let u = Math.max(0, x - AROUND); u <= Math.min(width - 1, x + AROUND); u += 1) { const one = says[v * width + u]!; if (one >= 0) { many += 1; sum += one; } }
    rim[p] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (sum / many - 0.5) * 2)));
  }
  const even = evened(rim, { width, height }, 2);
  for (let p = 0; p < rim.length; p += 1) if (inward[p]! <= RIM && outward[p]! <= RIM) made[at(p)] = even[p]!;
  return made;
}

/** `stays`, as it was named, 0 to 255 over the whole photo; `thing`: what gets the new color. `isRough`: only its place is known, or `'all'`: every spot has to be settled. The same one when the colors do not tell the two apart. */
export function keepOwn(photo: Picture, thing: Uint8Array, stays: Uint8Array, box: Box, isRough: boolean | 'all' = false): Uint8Array {
  const long = Math.max(box.right - box.left, box.bottom - box.top);
  if (long < 4) return stays;
  const room = Math.max(6, Math.round(long * 0.35)), left = Math.max(0, box.left - room), top = Math.max(0, box.top - room), right = Math.min(photo.width, box.right + room), bottom = Math.min(photo.height, box.bottom + room);
  const step = Math.max(1, Math.max(right - left, bottom - top) / COPY), width = Math.max(1, Math.floor((right - left) / step)), height = Math.max(1, Math.floor((bottom - top) / step)), size = width * height;
  const at = (p: number): number => Math.min(photo.height - 1, top + Math.floor((Math.floor(p / width) + 0.5) * step)) * photo.width + Math.min(photo.width - 1, left + Math.floor((p % width + 0.5) * step));
  const tones: Tone[] = [], named = new Uint8Array(size), own = new Uint8Array(size), some = Math.max(1, Math.round(step));
  for (let p = 0; p < size; p += 1) {
    const q = at(p), sum = [0, 0, 0]; let many = 0;
    for (let v = 0; v < some; v += 1) for (let u = 0; u < some; u += 1) { const n = (q + v * photo.width + u) * 4; if (n + 2 < photo.data.length) { many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += photo.data[n + c]!; } }
    tones.push(toneOf(Math.round(sum[0]! / many), Math.round(sum[1]! / many), Math.round(sum[2]! / many)));
    named[p] = Number(stays[q]! >= HALF); own[p] = Number(thing[q]! >= HALF);
  }
  const into = stepsTo((p) => !named[p], width, height, 60_000), out = stepsTo((p) => named[p] === 1, width, height, 60_000), thick = into.reduce((most, one) => Math.max(most, one), 0);
  if (!thick || thick >= 60_000) return stays;
  const band = Math.min(isRough ? COPY : MOST_BAND, Math.max(LEAST_BAND, Math.round(thick * (isRough ? ROUGH_BAND : BAND)))), all = [...tones.keys()], say = new Float32Array(size), is = Float32Array.from(named), moves = all.filter((p) => (isRough === 'all' ? own[p] : named[p] ? into[p]! <= band : own[p] && out[p]! <= band));
  // The colors of both sides are learned again from each better border.
  for (let turn = 0; turn < (isRough ? 6 : 2); turn += 1) {
    const core = turn ? stepsTo((p) => is[p]! < 0.5, width, height, 60_000) : into, off = turn ? stepsTo((p) => is[p]! >= 0.5, width, height, 60_000) : out, most = core.reduce((sum, one, p) => (is[p]! >= 0.5 ? Math.max(sum, one) : sum), 0);
    const beside = kindsOf(tones, all.filter((p) => own[p] && is[p]! < 0.5 && off[p]! > Math.min(3, band) && off[p]! <= Math.max(band * (isRough ? 2 : 5), 12)));
    // A sliver of the thing that was named along speaks for the thing, not for what stays.
    const inside = kindsOf(tones, all.filter((p) => is[p]! >= 0.5 && core[p]! > Math.min(turn ? 4 : band, most * 0.4))).filter((one) => Math.min(...beside.map((other) => far(one, other))) > SAME ** 2);
    // Without a color of its own there is no border to find.
    if (!inside.length || !beside.length || Math.sqrt(inside.reduce((sum, one) => sum + Math.min(...beside.map((other) => far(one, other))), 0) / inside.length) < APART) { if (turn) break; return stays; }
    for (const p of moves) {
      const near = Math.sqrt(Math.min(...inside.map((one) => far(one, tones[p]!)))), other = Math.sqrt(Math.min(...beside.map((one) => far(one, tones[p]!))));
      // As it was named counts as long as the colors say little.
      say[p] = 6 * (other - near) / (other + near + 0.05) + (isRough ? 0 : named[p] ? 0.5 : -0.5);
    }
    for (let round = 0; round < ROUNDS; round += 1) for (const p of round % 2 ? [...moves].reverse() : moves) {
      const x = p % width; let pull = 0;
      for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < size) pull += (is[q]! - 0.5) * 2 * Math.exp(-EDGE * far(tones[p]!, tones[q]!) / 4);
      is[p] = 1 / (1 + Math.exp(-(say[p]! + NEIGHBORS * pull * 2)));
    }
  }
  // Its rim belongs to what lies beside it on the thing: outward each spot takes what its neighbors have.
  if (isRough === 'all') for (let turn = 0, known = Uint8Array.from(own); turn < 4; turn += 1) { const next = known.slice(); for (const p of all) { if (known[p]) continue; const x = p % width, near = [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width].filter((q) => known[q]); if (near.length) { is[p] = near.reduce((sum, q) => sum + is[q]!, 0) / near.length; next[p] = 1; } } known = next; }
  // A border drawn from pixel to pixel is ragged: it runs evenly, as an edge in a photo does.
  const even = evened(Uint8Array.from(is, (one) => Math.round(one * 255)), { width, height }, Math.min(6, Math.max(1.5, thick * 0.12)));
  for (const p of moves) is[p] = even[p]! / 255;
  // Back to full size between the places; where nothing moved it stays as fine as it was.
  const made = stays.slice();
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
    const u = Math.min(width - 1.001, Math.max(0, (x - left + 0.5) / step - 0.5)), v = Math.min(height - 1.001, Math.max(0, (y - top + 0.5) / step - 0.5)), l = Math.floor(u), t = Math.floor(v), p = t * width + l, q = y * photo.width + x, get = (n: number): number => is[Math.min(size - 1, n)]!, now = (get(p) * (1 - u + l) + get(p + 1) * (u - l)) * (1 - v + t) + (get(p + width) * (1 - u + l) + get(p + width + 1) * (u - l)) * (v - t), was = (named[p]! * (1 - u + l) + named[Math.min(size - 1, p + 1)]! * (u - l)) * (1 - v + t) + (named[Math.min(size - 1, p + width)]! * (1 - u + l) + named[Math.min(size - 1, p + width + 1)]! * (u - l)) * (v - t);
    if (Math.abs(now - was) > 0.08 || isRough === 'all') made[q] = Math.round(255 * Math.min(1, Math.max(0, (now - 0.5) * 2 + 0.5)));
  }
  return made;
}
