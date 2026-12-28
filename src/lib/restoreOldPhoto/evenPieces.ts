import { calmBeside, nearestOf, type LineHole } from './bridgeLine';
import type { RestoreImage } from './restoreTypes';

/** How far beside the strip its ground is read, and how far along it the pieces are compared to each side, in pixels of a print 2500 long. */
const GROUND = 6;
const ALONG = 45;
/** The least part of a stretch on which a step has to be read. */
const LEAST = 0.3;
/** What differs from the ground by more levels is a thing in the photo, not a step between two pieces. On calm ground there is no such thing, and steps are taken out up to the second. */
const STEP = 16;
const CALM_STEP = 45;

/**
 * Takes the steps of light out between the pieces of a mended strip: its white, its two rims and the ground. Such a step lies at the same distance
 * from the scratch on a long part of its way, which nothing in the photo does. What each distance has in common there, beside the light that
 * goes over from one side to the other, is taken off. `isDamage` tells of other lines, which are not read.
 */
export function evenPieces(picture: RestoreImage, hole: LineHole, isDamage: (x: number, y: number) => boolean): RestoreImage {
  const { width, height, way, side, left, right, white, unit } = hole;
  const { data } = picture, count = way.length, outer = white ? white.whole : { left, right }, deep = Math.max(3, Math.round(GROUND * unit)), reach = Math.round(ALONG * unit);
  const middleOf = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1] ?? 1;
  // The width changes along the way: each piece is laid over its usual width, so that its edges come to lie on each other.
  const knotsAt = (i: number): number[] => [-outer.left[i]! - deep, -outer.left[i]!, -Math.min(left[i]!, outer.left[i]!), Math.min(right[i]!, outer.right[i]!), outer.right[i]!, outer.right[i]! + deep];
  const wide = [deep, middleOf(way.map((_, i) => outer.left[i]! - left[i]!)), middleOf(way.map((_, i) => left[i]! + right[i]!)), middleOf(way.map((_, i) => outer.right[i]! - right[i]!)), deep].map((value) => Math.max(0, Math.round(value)));
  const starts = wide.map((_, k) => wide.slice(0, k).reduce((sum, value) => sum + value, 0)), across = starts[4]! + wide[4]!, first = starts[1]!, last = starts[4]!;
  const off = new Float32Array(count * across * 3), has = new Uint8Array(count * across), light = new Float32Array(across * 3);
  for (let i = 0; i < count; i += 1) {
    const knots = knotsAt(i), row = i * across;
    for (let k = 0; k < 5; k += 1) for (let b = 0; b < wide[k]!; b += 1) {
      const t = knots[k]! + ((b + 0.5) / wide[k]!) * (knots[k + 1]! - knots[k]!), x = Math.floor(way[i]!.x + side[i]!.x * t), y = Math.floor(way[i]!.y + side[i]!.y * t), at = starts[k]! + b;
      if (x < 0 || y < 0 || x >= width || y >= height || isDamage(x, y)) continue;
      has[row + at] = 1;
      for (let c = 0; c < 3; c += 1) light[at * 3 + c] = data[(y * width + x) * 4 + c]!;
    }
    const mean = (from: number, to: number, c: number): number => { let sum = 0, n = 0; for (let at = from; at < to; at += 1) if (has[row + at]) { sum += light[at * 3 + c]!; n += 1; } return n ? sum / n : NaN; };
    for (let c = 0; c < 3; c += 1) {
      const one = mean(0, first, c), two = mean(last, across, c);
      for (let at = 0; at < across; at += 1) { const value = light[at * 3 + c]! - (one + (two - one) * Math.max(0, Math.min(1, (at + 0.5 - first) / Math.max(1, last - first)))); if (Number.isNaN(value)) has[row + at] = 0; else off[(row + at) * 3 + c] = value; }
    }
  }
  const step = new Float32Array(off.length), most = white ? calmBeside(picture, hole, isDamage).map((calm) => STEP + (CALM_STEP - STEP) * calm) : null;
  for (let at = 0; at < across; at += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0, n = 0;
    const add = (i: number, sign: 1 | -1): void => { if (i < 0 || i >= count || !has[i * across + at]) return; const value = off[(i * across + at) * 3 + c]!; if (Math.abs(value) < (most ? most[i]! : STEP)) { sum += sign * value; n += sign; } };
    for (let i = -reach; i < count; i += 1) { add(i + reach, 1); add(i - reach - 1, -1); if (i >= 0) step[(i * across + at) * 3 + c] = n > LEAST * (2 * reach + 1) ? sum / n : 0; }
  }
  const out = new Uint8Array(data), nearest = nearestOf({ width, height, way }, Math.max(...outer.left, ...outer.right) + 1);
  nearest.forEach((i, p) => {
    if (i < 0) return;
    const t = ((p % width) + 0.5 - way[i]!.x) * side[i]!.x + (Math.floor(p / width) + 0.5 - way[i]!.y) * side[i]!.y, knots = knotsAt(i);
    if (t <= knots[1]! || t >= knots[4]!) return;
    const k = t < knots[2]! ? 1 : t < knots[3]! ? 2 : 3;
    const at = Math.max(first, Math.min(last - 1, Math.floor(starts[k]! + ((t - knots[k]!) / Math.max(1e-6, knots[k + 1]! - knots[k]!)) * wide[k]!)));
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = Math.max(0, Math.min(255, Math.round(data[p * 4 + c]! - step[(i * across + at) * 3 + c]!)));
  });
  return { width, height, data: out };
}
