import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { allowedStep, grainOf } from './grain';

const WIDE = 256, HIGH = 192;

/** Gray, the same noise in all three colors, the same again each time. */
function picture(sigma: number, light: (x: number, y: number) => number, alpha = 255): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  let seed = 7;
  const any = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed + 0.5) / 2147483648; };
  for (let p = 0; p < WIDE * HIGH; p += 1) {
    const noise = sigma * Math.sqrt(-2 * Math.log(any())) * Math.cos(2 * Math.PI * any()), value = light(p % WIDE, Math.floor(p / WIDE)) + noise;
    data.set([value, value, value, alpha], p * 4);
  }
  return { width: WIDE, height: HIGH, data };
}
const ramp = (x: number): number => 100 + Math.floor(x / 8);

describe('grainOf', () => {
  it('follows the true noise within a fifth, and what is allowed grows with it', () => {
    const found = [3, 6, 12].map((sigma) => grainOf(picture(sigma, ramp))!);
    [3, 6, 12].forEach((sigma, n) => { expect(Math.abs(found[n]! / sigma - 1)).toBeLessThan(0.2); });
    const allowed = found.map((grain) => allowedStep(grain, 10));
    expect(allowed[0]!).toBeLessThan(allowed[1]!);
    expect(allowed[1]!).toBeLessThan(allowed[2]!);
  });

  it('does not take a pattern for grain', () => {
    const grain = grainOf(picture(6, (x) => (x < WIDE * 0.6 ? (x % 4 < 2 ? 60 : 190) : 120)))!;
    expect(Math.abs(grain / 6 - 1)).toBeLessThan(0.2);
  });

  it('tells an even ground under noise, where the fixed 7 steps of signs.ts do not, and leaves a clean photo at 7', () => {
    const noisy = picture(6, () => 120), limit = (photo: Pixels): number => Math.max(7, 3.5 * grainOf(photo)!);
    const like = (most: number): number => { let n = 0; for (let at = 0; at < noisy.data.length; at += 4) if (Math.abs(noisy.data[at]! - 120) <= most) n += 1; return n / (WIDE * HIGH); };
    expect(like(7)).toBeLessThan(0.9);
    expect(like(limit(noisy))).toBeGreaterThan(0.9);
    expect(limit(picture(0, ramp))).toBe(7);
  });

  it('sees a smooth patch in a noisy photo when asked about that place', () => {
    const photo = picture(6, () => 120), patch = { left: 80, top: 60, right: 160, bottom: 120 };
    const filled: Pixels = { ...photo, data: photo.data.slice() };
    for (let y = patch.top; y < patch.bottom; y += 1) for (let x = patch.left; x < patch.right; x += 1) filled.data.set([120, 120, 120, 255], (y * WIDE + x) * 4);
    expect(grainOf(photo, patch)!).toBeGreaterThan(4);
    expect(grainOf(filled, patch)!).toBeLessThan(0.5);
  });

  it('finds none on a clean photo, changes no pixel, and says null where it cannot tell', () => {
    const clean = picture(0, ramp), was = clean.data.slice();
    expect(grainOf(clean)!).toBeLessThan(0.2);
    expect(clean.data).toEqual(was);
    expect(grainOf(picture(6, ramp, 0))).toBeNull();
    expect(grainOf(clean, { left: 0, top: 0, right: 9, bottom: 9 })).toBeNull();
  });
});
