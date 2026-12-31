import { expect, it } from 'vitest';

import { withFibers } from './fiberRim';
import { maskOf } from './maskOf';
import type { Picture } from './pictures';

const SIDE = 480, HALF = SIDE / 2, OLD = [236, 230, 220] as const, NEW = [50, 90, 120] as const, FUR = [110, 72, 45] as const;
const drawn = (at: (p: number) => readonly number[]): Uint8ClampedArray<ArrayBuffer> => { const data = new Uint8ClampedArray(SIDE * SIDE * 4); for (let p = 0; p < SIDE * SIDE; p += 1) data.set(at(p), p * 4); return data; };
/** A round thing, with hairs all around it or none; and the line that a finder would draw through the hairs. */
function scene(hairs: number): { readonly truth: Float32Array; readonly tone: Float32Array; readonly photo: Picture; readonly line: Uint8Array } {
  let seed = 7;
  const next = (): number => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32; }, truth = new Float32Array(SIDE * SIDE), tone = new Float32Array(SIDE * SIDE), line = new Uint8Array(SIDE * SIDE), wide = hairs ? 124 : 120;
  for (let p = 0; p < truth.length; p += 1) { const far = Math.hypot(p % SIDE - HALF, Math.floor(p / SIDE) - HALF); truth[p] = Math.min(1, Math.max(0, 120.5 - far)); line[p] = Math.round(255 * Math.min(1, Math.max(0, wide + 0.5 - far))); }
  for (let n = 0; n < hairs; n += 1) {
    const turn = next() * Math.PI * 2, from = 96 + next() * 22, long = 122 - from + next() * 16, light = (next() - 0.5) * 70;
    for (let s = 0; s < long; s += 0.4) {
      const u = HALF + Math.cos(turn) * (from + s), v = HALF + Math.sin(turn) * (from + s), ends = Math.min(1, (long - s) / 8);
      for (let y = Math.floor(v); y <= v + 1; y += 1) for (let x = Math.floor(u); x <= u + 1; x += 1) { const p = y * SIDE + x, much = Math.max(0, 1 - Math.hypot(x - u, y - v)) * ends * 0.7, is = truth[p]!; truth[p] = is + (1 - is) * much; tone[p] = (tone[p]! * is * (1 - much) + light * much) / Math.max(0.001, is * (1 - much) + much); }
    }
  }
  return { truth, tone, line, photo: { width: SIDE, height: SIDE, left: 0, top: 0, data: drawn((p) => [...OLD.map((b, c) => (FUR[c]! + tone[p]!) * truth[p]! + b * (1 - truth[p]!) + next() * 2 - 1), 255]) } };
}

it('keeps the single hairs that a finder cuts off, without the old ground in them', () => {
  const { line, photo, tone, truth } = scene(900), mask = maskOf(photo, { width: SIDE, height: SIDE, left: 0, top: 0, data: drawn((p) => [0, 0, 0, line[p]!]) });
  const off = ({ data, height, left, top, width }: Picture): number => {
    let sum = 0, many = 0;
    for (let p = 0; p < truth.length; p += 1) {
      const x = p % SIDE, y = Math.floor(p / SIDE), far = Math.hypot(x - HALF, y - HALF);
      if (far < 116 || far > 140) continue;
      const u = x - left, v = y - top, at = u < 0 || v < 0 || u >= width || v >= height ? -1 : (v * width + u) * 4, is = at < 0 ? 0 : data[at + 3]! / 255;
      for (let c = 0; c < 3; c += 1) sum += Math.abs((at < 0 ? 0 : data[at + c]! * is) + NEW[c]! * (1 - is) - (FUR[c]! + tone[p]!) * truth[p]! - NEW[c]! * (1 - truth[p]!));
      many += 3;
    }
    return sum / many;
  };
  const asLine = off(mask.cut('fur', true)), withHairs = off(mask.cut('fur'));
  expect(asLine).toBeGreaterThan(8);
  expect(withHairs).toBeLessThan(asLine * 0.7);
  // Taken as a mask and cut again, also with a piece taken off, it does not creep outward.
  const once = mask.cut('fur'), again = maskOf(photo, once).cut('fur'), less = maskOf(photo, once).without([0, 0, HALF, HALF / 2]).cut('fur');
  expect(off(again)).toBeCloseTo(withHairs, 1);
  expect(less.left + less.width).toBeLessThanOrEqual(once.left + once.width);
});

it('gives back the very same thing where the rim is an even one', () => {
  const { line, photo } = scene(0), thing = { ...photo, name: 'ball', data: photo.data.map((value, n) => (n % 4 === 3 ? line[n >> 2]! : value)) };
  expect(withFibers(photo, thing, line)).toBe(thing);
});
