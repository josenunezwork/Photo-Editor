/** A cloth, a wall or a ground gets a new color by its place alone: what in that place has its main color changes, and things of another color that lie there need no cut. */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { boxIn, isOutline } from './places';
import { checkedPicture, cut } from './pictures';
import type { Named } from './setting';
import { traced } from './traced';

type Lab = readonly [number, number, number];
/** From so much color for its light on, a pixel counts as colored; with fewer than this share of them it is a white, gray or black place with something on it, and nobody can tell which of both is meant. */
const COLORED = 0.015, FEW = 0.35;
const HUES = 24, BESIDE = 2, NOISE = 0.2;
/** Of the strength of the main color, a pixel with less than the first has none of it and one with more than the second is all of it. One stronger than the main color itself varies is a thing of its own, like a brown boot on pink paper: so much above it at least, and so many times what nine of ten pixels stay within. */
const NONE = 0.15, ALL = 0.45, ABOVE = 0.35, TIMES = 1.6, WITHIN = 0.9;

/** A ground hangs together. An island of its color that is smaller than this share of it lies on a thing, as print or a flower does; its soft rim is so wide. */
const ISLAND = 0.05, RIM = 2;

/** The picture in a place of a photo, or null when this is no place. */
export function pictureIn(photo: Named, place: unknown): Named | null {
  const box = boxIn(place);
  if (box) { const { left, top } = checkedPicture(photo), [l, t, r, b] = box as [number, number, number, number]; return cut(photo, { left: left + l, top: top + t, right: left + r, bottom: top + b }); }
  return isOutline(place) ? traced(photo, 'this place', place) : null;
}

/** What has the main color of it. */
export function ofMainColor(part: Named, labOf: (r: number, g: number, b: number) => Lab): Named {
  const { data } = part, weights = new Float64Array(HUES), all: { readonly hue: number; readonly a: number; readonly b: number }[] = [];
  const colorAt = (at: number): { readonly a: number; readonly b: number } => { const [l, a, b] = labOf(data[at]!, data[at + 1]!, data[at + 2]!), light = Math.max(l, NOISE); return { a: a / light, b: b / light }; };
  let seen = 0;
  const step = Math.max(1, Math.floor(data.length / 4 / 40_000)) * 4;
  for (let at = 0; at < data.length; at += step) {
    if (data[at + 3]! < 200) continue;
    seen += 1;
    const { a, b } = colorAt(at);
    if (Math.hypot(a, b) < COLORED) continue;
    const hue = Math.floor((Math.atan2(b, a) / Math.PI + 1) / 2 * HUES) % HUES;
    weights[hue]! += 1; all.push({ hue, a, b });
  }
  if (all.length < seen * FEW) throw new Error('recolor(photo, box, color): most of this box is white, gray or black, so it has no main color to change. Give a box that holds mostly the colored cloth or wall, or cut the thing out with `cutOut` and recolor that.');
  const around = (hue: number): number => { let sum = 0; for (let by = -BESIDE; by <= BESIDE; by += 1) sum += weights[(hue + by + HUES) % HUES]!; return sum; };
  let main = 0;
  for (let hue = 1; hue < HUES; hue += 1) if (around(hue) > around(main)) main = hue;
  const own = all.filter(({ hue }) => { const off = Math.abs(hue - main); return Math.min(off, HUES - off) <= BESIDE; }), a = own.reduce((sum, one) => sum + one.a, 0) / own.length, b = own.reduce((sum, one) => sum + one.b, 0) / own.length, strong = a * a + b * b, out = data.slice();
  const shares = own.map((one) => (one.a * a + one.b * b) / strong).sort((one, other) => one - other), most = 1 + Math.max(ABOVE, (shares[Math.floor(shares.length * WITHIN)]! - 1) * TIMES);
  const is = new Float32Array(out.length / 4);
  for (let at = 0; at < out.length; at += 4) {
    if (!out[at + 3]) continue;
    const one = colorAt(at), share = (one.a * a + one.b * b) / strong;
    is[at / 4] = Math.min(1, Math.max(0, (share - NONE) / (ALL - NONE)), Math.max(0, 1 + (most - share) / ABOVE));
  }
  const kept = groundOf(is, part.width, part.height);
  for (let p = 0; p < is.length; p += 1) out[p * 4 + 3] = out[p * 4 + 3]! * is[p]! * kept[p]!;
  return { ...part, data: out };
}
/** 1 where the ground and its rim are, 0 on islands. */
function groundOf(is: Float32Array, width: number, height: number): Uint8Array {
  const { labels } = labelComponents(Uint8Array.from(is, (one) => Number(one > 0.5)), width, height, 4), sizes = new Map<number, number>(), out = new Uint8Array(is.length);
  for (const label of labels) if (label) sizes.set(label, (sizes.get(label) ?? 0) + 1);
  const least = [...sizes.values()].reduce((most, one) => Math.max(most, one), 0) * ISLAND;
  for (let p = 0; p < out.length; p += 1) out[p] = Number(labels[p]! > 0 && sizes.get(labels[p]!)! >= least);
  for (let turn = 0; turn < RIM; turn += 1) {
    const was = out.slice();
    for (let p = 0; p < out.length; p += 1) if (!was[p] && is[p]! > 0 && is[p]! <= 0.5 && ((p % width && was[p - 1]) || (p % width < width - 1 && was[p + 1]) || was[p - width] || was[p + width])) out[p] = 1;
  }
  return out;
}
