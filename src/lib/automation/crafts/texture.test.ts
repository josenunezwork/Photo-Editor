import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { textured } from './texture';

const WIDE = 320, HIGH = 240, LEFT = 120, TOP = 80, EDGE = 80;

function picture(width: number, height: number, light: (x: number, y: number) => number, sigma: (x: number) => number = () => 0): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = 7;
  const any = (): number => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return ((state >>> 0) + 0.5) / 0x100000000; };
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width, noise = Math.sqrt(-2 * Math.log(any())) * Math.cos(2 * Math.PI * any()), value = light(x, Math.floor(p / width)) + sigma(x) * noise;
    data.set([value, value, value, 255], p * 4);
  }
  return { width, height, data };
}
const smooth = (light: (x: number) => number): Pixels => picture(EDGE, EDGE, (x) => light(x + LEFT));
const cutFrom = (photo: Pixels): Pixels => {
  const out = smooth(() => 0);
  for (let y = 0; y < EDGE; y += 1) out.data.set(photo.data.subarray(((y + TOP) * WIDE + LEFT) * 4, ((y + TOP) * WIDE + LEFT + EDGE) * 4), y * EDGE * 4);
  return out;
};
const lay = (photo: Pixels, layer: Pixels, drawn = new Uint8Array(EDGE * EDGE).fill(255)): Pixels => textured({ photo, layer, left: LEFT, top: TOP, drawn });

/** Variance of what is left without the mean of 3 by 3, between two columns. */
function fine({ data, width, height }: Pixels, from = 1, to = width - 1): number {
  let sum = 0, n = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = from; x < to; x += 1) {
    let around = 0;
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) around += data[((y + v) * width + x + u) * 4]!;
    sum += (data[(y * width + x) * 4]! - around / 9) ** 2; n += 1;
  }
  return sum / n;
}

describe('textured', () => {
  it('gives a smooth patch the grain that was there, within a quarter', () => {
    const photo = picture(WIDE, HIGH, () => 120, () => 4), patch = smooth(() => 120), was = fine(cutFrom(photo)), now = fine(lay(photo, patch));
    expect(fine(patch)).toBe(0);
    expect(now / was).toBeGreaterThan(0.75);
    expect(now / was).toBeLessThan(1.25);
  });

  it('gives each of two grounds its own', () => {
    const half = LEFT + EDGE / 2, light = (x: number): number => (x < half ? 70 : 170), photo = picture(WIDE, HIGH, light, (x) => (x < half ? 5 : 2)), was = cutFrom(photo), now = lay(photo, smooth(light));
    for (const [from, to] of [[2, EDGE / 2 - 2], [EDGE / 2 + 2, EDGE - 2]] as const) {
      const share = fine(now, from, to) / fine(was, from, to);
      expect(share).toBeGreaterThan(0.7);
      expect(share).toBeLessThan(1.3);
    }
  });

  it('gives back the same object where nothing is missing: grain is there, or the photo is clean', () => {
    const photo = picture(WIDE, HIGH, () => 120, () => 4), real = cutFrom(photo), patch = smooth(() => 120);
    expect(lay(photo, real)).toBe(real);
    expect(lay(picture(WIDE, HIGH, () => 120), patch)).toBe(patch);
  });

  it('leaves the photo, its own pixels in the layer, clear ones and all alpha as they were', () => {
    const photo = picture(WIDE, HIGH, () => 120, () => 4), before = photo.data.slice(), patch = smooth(() => 120), drawn = Uint8Array.from({ length: EDGE * EDGE }, (_, p) => (p % EDGE < EDGE / 2 ? 0 : 255));
    for (let x = 0; x < EDGE; x += 1) patch.data[x * 4 + 3] = 0;
    const now = lay(photo, patch, drawn);
    let kept = 0, changed = 0;
    for (let p = 0; p < EDGE * EDGE; p += 1) {
      const isSame = [0, 1, 2].every((c) => now.data[p * 4 + c] === patch.data[p * 4 + c]);
      expect(now.data[p * 4 + 3]).toBe(patch.data[p * 4 + 3]);
      if (p < EDGE || !drawn[p]) kept += isSame ? 0 : 1; else if (!isSame) changed += 1;
    }
    expect(kept).toBe(0);
    expect(changed).toBeGreaterThan(1000);
    expect(photo.data).toEqual(before);
  });

  it('borrows nothing from a ground of another light', () => {
    const patch = smooth(() => 230);
    expect(lay(picture(WIDE, HIGH, () => 120, () => 4), patch)).toBe(patch);
  });
});
