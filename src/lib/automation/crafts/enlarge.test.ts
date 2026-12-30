import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { resample } from '@/lib/automation/programBox/kit/resample';

import { enlarge, isEnlargeModel, TILE, whyNotEnlarged, type RunTile } from './enlarge';

const never = new AbortController().signal, WIDE = TILE * 4;
function picture(width: number, height: number, light: (x: number, y: number) => number, alpha: (x: number) => number = () => 255): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { const x = p % width, value = light(x, Math.floor(p / width)); data.set([value, value, value, alpha(x)], p * 4); }
  return { width, height, data };
}
const plainly = ({ data, height, width }: Pixels, by: number): Uint8Array => resample({ width, height, data: new Uint8Array(data) }, width * by, height * by).data;
const times4 = ({ height, width }: Pixels) => ({ width: width * 4, height: height * 4 });
/** Stands in for the model: every pixel four by four times, so an edge stays an edge. */
const hard: RunTile = (light) => Promise.resolve(Float32Array.from({ length: WIDE * WIDE }, (_, p) => light[(Math.floor(p / WIDE) >> 2) * TILE + ((p % WIDE) >> 2)]!));

describe('enlarge', () => {
  it('keeps an edge sharp where resize makes it soft, also where two tiles meet, and goes back to the same photo', async () => {
    const photo = picture(140, 40, (x) => (x < 128 ? 100 : 160)), large = await enlarge(photo, times4(photo), hard, never), soft = plainly(photo, 4);
    const steepest = (data: ArrayLike<number>): number => { let most = 0; for (let x = 1; x < 560; x += 1) most = Math.max(most, Math.abs(data[(80 * 560 + x) * 4]! - data[(80 * 560 + x - 1) * 4]!)); return most; };
    expect([large.width, large.height]).toEqual([560, 160]);
    expect(steepest(soft)).toBeLessThan(25);
    expect(steepest(large.data)).toBeGreaterThan(50);
    for (let x = 0; x < 140; x += 1) { let sum = 0; for (let v = 80; v < 84; v += 1) for (let u = x * 4; u < x * 4 + 4; u += 1) sum += large.data[(v * 560 + u) * 4]!; expect(Math.abs(sum / 16 - photo.data[x * 4]!)).toBeLessThanOrEqual(1); }
  });

  it('leaves a smooth photo as resize makes it, whatever the model draws, and the same size untouched', async () => {
    const photo = picture(96, 40, (x) => 100 + Math.floor(x / 8)), was = photo.data.slice(), wild: RunTile = () => Promise.resolve(Float32Array.from({ length: WIDE * WIDE }, (_, p) => (p * 7 % 11 < 5 ? 0 : 1)));
    const large = await enlarge(photo, times4(photo), wild, never), plain = plainly(photo, 4);
    expect(large.data.every((value, at) => Math.abs(value - plain[at]!) <= 1)).toBe(true);
    expect(await enlarge(photo, photo, wild, never)).toBe(photo);
    expect(photo.data).toEqual(was);
  });

  it('changes nothing where it is half clear, and no alpha anywhere', async () => {
    const photo = picture(80, 24, (x) => (x % 8 < 4 ? 90 : 150), (x) => (x < 40 ? 128 : 255)), large = await enlarge(photo, times4(photo), hard, never), plain = plainly(photo, 4);
    let isSame = true, moved = 0;
    for (let p = 0; p < 320 * 96; p += 1) { if (large.data[p * 4 + 3] !== plain[p * 4 + 3]) isSame = false; if (large.data[p * 4] !== plain[p * 4]) { if (p % 320 < 156) isSame = false; else moved += 1; } }
    expect(isSame).toBe(true);
    expect(moved).toBeGreaterThan(0);
  });

  it('refuses a broken tile and a size it cannot give, and asks no model about one even color', async () => {
    const photo = picture(20, 20, (x) => x * 10), size = times4(photo), white = picture(20, 20, () => 255);
    await expect(enlarge(photo, size, () => Promise.resolve(new Float32Array(WIDE * WIDE)), never)).rejects.toThrow('no usable picture');
    await expect(enlarge(photo, size, () => Promise.resolve(new Float32Array(WIDE * WIDE).fill(NaN)), never)).rejects.toThrow('no usable picture');
    expect(whyNotEnlarged(photo, { width: 100, height: 100 })).toContain('at most 4 times');
    expect(whyNotEnlarged(photo, { width: 40, height: 60 })).toContain('shape');
    expect(whyNotEnlarged({ width: 6000, height: 4000 }, { width: 9000, height: 6000 })).toContain('small pictures');
    expect((await enlarge(white, size, () => Promise.reject(new Error('asked')), never)).data.every((value) => value === 255)).toBe(true);
  });

  it('knows its model file, and one wrong byte in it', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('../../../assets/models/fsrcnn-x4-160.tflite', import.meta.url)));
    expect(await isEnlargeModel(bytes)).toBe(true);
    bytes[1000]! ^= 1;
    expect(await isEnlargeModel(bytes)).toBe(false);
  });
});
