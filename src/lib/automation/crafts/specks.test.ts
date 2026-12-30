import { describe, expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { healSpots, specksOf } from './specks';

type Rgb = readonly [number, number, number];
const gray = (value: number): Rgb => [value, value, value];

/** Gray under a little noise, the same again each time. */
function ground(width: number, height: number, light: (x: number, y: number) => number, sigma = 1): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const any = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed + 0.5) / 2147483648; };
  for (let p = 0; p < width * height; p += 1) {
    const value = light(p % width, Math.floor(p / width)) + sigma * Math.sqrt(-2 * Math.log(any())) * Math.cos(2 * Math.PI * any());
    data.set([value, value, value, 255], p * 4);
  }
  return { width, height, data };
}
const square = (left: number, top: number, size: number): Box => ({ left, top, right: left + size, bottom: top + size });
function painted(photo: Pixels, boxes: readonly Box[], color: Rgb): Pixels {
  const out: Pixels = { ...photo, data: photo.data.slice() };
  for (const { bottom, left, right, top } of boxes) for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) out.data.set(color, (y * photo.width + x) * 4);
  return out;
}
function farthest(one: Pixels, other: Pixels): number {
  let most = 0;
  for (let at = 0; at < one.data.length; at += 1) most = Math.max(most, Math.abs(one.data[at]! - other.data[at]!));
  return most;
}
const inOrder = (boxes: readonly Box[]): Box[] => [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);

const product = (): Pixels => ground(320, 240, (x, y) => (x >= 90 && x < 230 && y >= 60 && y < 200 ? 120 : 205));
const DARK = [square(30, 30, 4), square(280, 40, 4), square(40, 200, 4)], LIGHT = [square(120, 90, 4), square(200, 100, 4), square(160, 170, 4)];

describe('specks', () => {
  it('finds dark and light specks on a product and its ground, nothing on the edges, and takes them away', () => {
    const clean = product(), dirty = painted(painted(clean, DARK, gray(150)), LIGHT, gray(175)), { isTexture, spots } = specksOf(dirty);
    expect(isTexture).toBe(false);
    expect(inOrder(spots)).toEqual(inOrder([...DARK, ...LIGHT]));
    const healed = healSpots(dirty, spots);
    expect(healed.left).toEqual([]);
    expect(farthest(dirty, clean)).toBeGreaterThan(45);
    expect(farthest(healed.photo, clean)).toBeLessThan(12);
  });

  it('lays no speck of a cluster over another one', () => {
    const clean = ground(200, 160, () => 200), spots = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => square(86 + c * 12, 66 + r * 12, 4)));
    const healed = healSpots(painted(clean, spots, gray(90)), spots);
    expect(healed.left).toEqual([]);
    expect(farthest(healed.photo, clean)).toBeLessThan(12);
  });

  it('leaves a clean photo alone, and of a dirty one all that is not beside a speck', () => {
    const clean = product();
    expect(specksOf(clean)).toEqual({ spots: [], isTexture: false });
    expect(healSpots(clean, []).photo.data).toEqual(clean.data);
    const dirty = painted(clean, DARK, gray(150)), { photo } = healSpots(dirty, DARK);
    let far = 0;
    for (let p = 0; p < 320 * 240; p += 1) {
      const x = p % 320, y = Math.floor(p / 320);
      if (!DARK.some((one) => x >= one.left - 6 && x < one.right + 6 && y >= one.top - 6 && y < one.bottom + 6) && [0, 1, 2, 3].some((c) => photo.data[p * 4 + c] !== dirty.data[p * 4 + c])) far += 1;
    }
    expect(far).toBe(0);
  });

  it('sees a brown crumb as bright as its gray table, and none on what is to be kept', () => {
    const clean = ground(240, 180, () => 150, 0), crumb = square(100, 80, 5), dirty = painted(clean, [crumb, square(30, 30, 5)], [200, 140, 104]), keep = new Uint8Array(240 * 180);
    for (let y = 26; y < 40; y += 1) keep.fill(1, y * 240 + 26, y * 240 + 40);
    const { spots } = specksOf(dirty, { keep });
    expect(spots).toEqual([crumb]);
    expect(farthest(healSpots(dirty, spots, keep).photo, painted(clean, [square(30, 30, 5)], [200, 140, 104]))).toBeLessThan(3);
  });

  it('takes no pattern for specks, and says which spots it cannot heal', () => {
    const dots = ground(240, 180, (x, y) => (x % 8 < 2 && y % 8 < 2 ? 120 : 205));
    expect(specksOf(dots)).toEqual({ spots: [], isTexture: true });
    const plain = ground(240, 180, () => 200), spots = [square(0, 0, 4), square(80, 50, 80)], { left, photo } = healSpots(plain, spots);
    expect(left).toEqual([{ box: spots[0], why: 'edge' }, { box: spots[1], why: 'large' }]);
    expect(photo.data).toEqual(plain.data);
  });
});
