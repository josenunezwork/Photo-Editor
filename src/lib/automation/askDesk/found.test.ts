import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { findThings, sheetOf } from './found';

/** A white mug with a thin stick standing in it, on a gray table. */
const W = 480, H = 400, inMug = (x: number, y: number): boolean => x >= 150 && x < 330 && y >= 140 && y < 330, inPlate = (x: number, y: number): boolean => ((x - 240) / 170) ** 2 + ((y - 320) / 45) ** 2 < 1, inStick = (x: number, y: number): boolean => x >= 234 && x < 243 && y >= 105 && y < 190;
function photo(): Pixels {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const tone = inStick(x, y) ? [120, 80, 40] : inMug(x, y) ? [236, 232, 220] : inPlate(x, y) ? [60, 90, 150] : [128, 128, 126]; data.set(tone.map((one) => one + (x * 7 + y * 13) % 3), (y * W + x) * 4); }
  return { width: W, height: H, data };
}
const finder = (): Promise<Uint8Array> => Promise.resolve(Uint8Array.from({ length: W * H }, (_, p) => (inStick(p % W, Math.floor(p / W)) || inMug(p % W, Math.floor(p / W)) || inPlate(p % W, Math.floor(p / W)) ? 255 : 0)));
const share = (cover: Uint8Array, is: (x: number, y: number) => boolean): number => { let both = 0, any = 0; for (let p = 0; p < cover.length; p += 1) { const a = cover[p]! > 127, b = is(p % W, Math.floor(p / W)); if (a && b) both += 1; if (a || b) any += 1; } return both / any; };
const { signal } = new AbortController();

describe('what is found before anybody is asked', () => {
  it('gives the whole of the finder, its parts, and the thin thing that stands out of it', async () => {
    const things = await findThings(photo(), finder, signal), [whole, ...parts] = things;
    expect(share(whole!.cover, (x, y) => inMug(x, y) || inPlate(x, y) || inStick(x, y))).toBeGreaterThan(0.97);
    expect(parts.every(({ partOf }) => partOf === 1)).toBe(true);
    expect(Math.max(...parts.map(({ cover }) => share(cover, (x, y) => inMug(x, y) || inStick(x, y))))).toBeGreaterThan(0.93);
    expect(Math.max(...parts.map(({ cover }) => share(cover, (x, y) => inPlate(x, y) && !inMug(x, y))))).toBeGreaterThan(0.85);
    const thin = things.find(({ isThin }) => isThin)!;
    // Also where it stands in front of the mug.
    expect(share(thin.cover, inStick)).toBeGreaterThan(0.7);
    expect(thin.box.bottom).toBeGreaterThan(178);
  });

  it('looks through the photo by itself where there is no finder, and finds nothing on an even ground', async () => {
    expect(Math.max(...(await findThings(photo(), undefined, signal)).map(({ cover }) => share(cover, (x, y) => inMug(x, y) || inStick(x, y))))).toBeGreaterThan(0.9);
    expect(await findThings({ width: 60, height: 40, data: new Uint8ClampedArray(9600).fill(200) }, () => Promise.reject(new Error('not here')), signal)).toEqual([]);
  });

  it('searches a photo once, and shows each thing on a tile of its own', async () => {
    let asked = 0;
    const one = photo(), counting = (): Promise<Uint8Array> => { asked += 1; return finder(); }, things = await findThings(one, counting, signal);
    expect(await findThings(one, counting, signal)).toBe(things);
    expect(asked).toBe(1);
    expect(sheetOf(one, things).width).toBeGreaterThan(900);
  });
});
