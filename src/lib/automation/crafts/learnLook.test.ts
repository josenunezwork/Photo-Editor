import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { deltaE2000Srgb8 } from '@/lib/marketplace/color';

import { learnLook, withLook, type Look, type NoLook } from './learnLook';

const WIDTH = 240, HEIGHT = 160;
type Color = readonly [number, number, number];

function painted(color: (x: number, y: number) => Color): Pixels {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) data.set([...color(x, y), 255], (y * WIDTH + x) * 4);
  return { width: WIDTH, height: HEIGHT, data };
}
/** Patches of many colors with a fine wave over them. */
const photo = (seed: number): Pixels => painted((x, y) => {
  const patch = Math.floor(x / 20) + Math.floor(y / 20) * 12, wave = 9 * Math.sin(x / 2 + seed) * Math.cos(y / 2.5);
  const channel = (c: number): number => 60 + (patch * 53 + seed * 31 + c * c * 47 + patch * c * 29) % 120 + wave;
  return [channel(0), channel(1), channel(2)];
});

const held = (v: number): number => Math.min(1, Math.max(0, v));
const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toStored = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** Exposure +0.6, temperature +0.15, contrast +0.12, as the app's own adjustments reckon them. */
function graded(from: Pixels): Pixels {
  const gains = [1.045, 1, 0.955], slant = Math.tan(1.12 * Math.PI / 4), data = from.data.slice();
  for (let at = 0; at < data.length; at += 1) if (at % 4 < 3) data[at] = 255 * held((held(toStored(held(toLinear(data[at]! / 255) * 2 ** 0.6)) * gains[at % 4]!) - 0.5) * slant + 0.5);
  return { ...from, data };
}
function apart(one: Pixels, other: Pixels, counts: (x: number, y: number) => boolean = () => true): number {
  let sum = 0, all = 0;
  for (let p = 0; p < WIDTH * HEIGHT; p += 7) {
    if (!counts(p % WIDTH, Math.floor(p / WIDTH))) continue;
    const at = p * 4;
    sum += deltaE2000Srgb8(one.data[at]!, one.data[at + 1]!, one.data[at + 2]!, other.data[at]!, other.data[at + 1]!, other.data[at + 2]!); all += 1;
  }
  return sum / all;
}
function found(look: Look | NoLook): Look {
  if (!look.ok) throw new Error(look.say);
  return look;
}

describe('learnLook', () => {
  it('learns an edit from one pair and lays it on another photo', () => {
    const before = photo(1), after = graded(before), look = found(learnLook(before, after)), next = photo(5);
    expect(apart(before, after)).toBeGreaterThan(6);
    expect(apart(withLook(before, look), after)).toBeLessThan(1.5);
    expect(look.others).toEqual([]);
    expect(apart(withLook(next, look), graded(next))).toBeLessThan(2.5);
  });

  it('finds nothing to do between two equal pictures, and changes no pixel', () => {
    const before = photo(2), look = found(learnLook(before, before));
    expect(look.steps).toEqual([]);
    expect(look.others).toEqual([]);
    expect(withLook(before, look).data).toEqual(before.data);
  });

  it('names a place where something else was put, and does not let it spoil the look', () => {
    const isIn = (x: number, y: number): boolean => x >= 100 && x < 140 && y >= 60 && y < 100;
    const before = photo(3), after = graded(before);
    for (let p = 0; p < WIDTH * HEIGHT; p += 1) if (isIn(p % WIDTH, Math.floor(p / WIDTH))) after.data.set([240, 30, 200], p * 4);
    const look = found(learnLook(before, after)), [place] = look.others;
    expect(place).toBeDefined();
    expect(place!.left).toBeLessThan(120);
    expect(place!.right).toBeGreaterThan(120);
    expect(place!.right - place!.left).toBeLessThan(80);
    expect(apart(withLook(before, look), after, (x, y) => !isIn(x, y))).toBeLessThan(2);
  });

  it('refuses two photos of different things', () => {
    const other = painted((x, y) => { const light = 120 + 40 * Math.sin((x + y) / 1.7); return [light, light, light]; });
    expect(learnLook(photo(4), other).ok).toBe(false);
  });
});
