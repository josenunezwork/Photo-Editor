import { describe, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import * as rimPath from '@/lib/automation/programBox/kit/rimPath';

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

  it('gives two things that stand close each its own pixels, up to the seam', async () => {
    const isLeft = (x: number, y: number): boolean => x >= 90 && x < 238 && y >= 140 && y < 330, isRight = (x: number, y: number): boolean => x >= 241 && x < 390 && y >= 140 && y < 330, one = photo();
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) one.data.set(isLeft(x, y) ? [200, 60, 60] : isRight(x, y) ? [60, 60, 200] : [128, 128, 126], (y * W + x) * 4);
    const two = (await findThings(one, () => Promise.resolve(Uint8Array.from({ length: W * H }, (_, p) => (isLeft(p % W, Math.floor(p / W)) || isRight(p % W, Math.floor(p / W)) ? 255 : 0))), signal)).filter(({ partOf }) => partOf === null);
    expect(two).toHaveLength(2);
    expect(two[0]!.cover.some((value, p) => value > 0 && two[1]!.cover[p]! > 0)).toBe(false);
    for (const is of [isLeft, isRight]) expect(Math.max(...two.map(({ cover }) => share(cover, is)))).toBeGreaterThan(0.99);
  });

  it('finds the thin thing that stands on another one without a finder too, down to its foot in front of it, and takes no gap between boards for one', async () => {
    const one = photo();
    // The gap between two boards runs up to the mug from the side.
    for (let y = 230; y < 234; y += 1) for (let x = 0; x < 150; x += 1) one.data.set([40, 40, 40, 255], (y * W + x) * 4);
    const thin = (await findThings(one, undefined, signal)).filter(({ isThin }) => isThin);
    expect(thin).toHaveLength(1);
    expect(share(thin[0]!.cover, inStick)).toBeGreaterThan(0.7);
    expect(thin[0]!.box.bottom).toBeGreaterThan(178);
  });

  it('keeps the numbers of the finder to the last row and column of a photo whose small copy does not divide it evenly, and the box of each cover', async () => {
    const width = 1337, height = 911, inThing = (x: number, y: number): boolean => x >= 700 && y >= 400, data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(inThing(x, y) ? [40, 90, 160] : [200, 200, 196], (y * width + x) * 4);
    const seen = Uint8Array.from({ length: width * height }, (_, p) => (inThing(p % width, Math.floor(p / width)) ? 200 + p % 56 : 0)), things = await findThings({ width, height, data }, () => Promise.resolve(seen), signal);
    expect(things[0]!.cover).toEqual(seen);
    for (const { box, cover } of things) {
      const set = [...cover.keys()].filter((p) => cover[p]! > 127), across = set.map((p) => p % width), down = set.map((p) => Math.floor(p / width)), end = (all: number[], is: (a: number, b: number) => number): number => all.reduce((a, b) => is(a, b));
      expect(box).toEqual({ left: end(across, Math.min), top: end(down, Math.min), right: end(across, Math.max) + 1, bottom: end(down, Math.max) + 1 });
    }
  });

  it('looks through the photo by itself where there is no finder, and finds nothing on an even ground', async () => {
    expect(Math.max(...(await findThings(photo(), undefined, signal)).map(({ cover }) => share(cover, (x, y) => inMug(x, y) || inStick(x, y))))).toBeGreaterThan(0.9);
    const even = { width: 60, height: 40, data: new Uint8ClampedArray(9600).fill(200) };
    expect(await findThings(even, undefined, signal)).toEqual([]);
    expect(await findThings(even, () => Promise.reject(new Error('not here')), signal)).toEqual(Object.assign([], { lacksFinder: true }));
  });

  it('shows each thing on a tile of its own', async () => {
    const one = photo();
    expect(sheetOf(one, await findThings(one, finder, signal)).width).toBeGreaterThan(900);
  });

  it('draws no part in full size that is the whole once more, and still draws the others', async () => {
    const drawn = vi.spyOn(rimPath, 'alongEdge'), width = 900, height = 700, inBox = (x: number, y: number): boolean => x >= 190 && x < 710 && y >= 110 && y < 590, data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(!inBox(x, y) ? [128, 128, 126] : y < 190 ? [60, 90, 150] : [236, 232, 220], (y * width + x) * 4);
    const things = await findThings({ width, height, data }, () => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => (inBox(p % width, Math.floor(p / width)) ? 255 : 0))), signal), calls = drawn.mock.calls.length;
    drawn.mockRestore();
    // The box without its lid is four fifths of the box; the lid is new.
    expect([things.map(({ box }) => Math.round(box.bottom / 10)), calls]).toEqual([[59, 19], 1]);
  });

  it('keeps a piece that hangs on by a neck so thin that it breaks only in full size', async () => {
    const width = 1284, height = 1156, inArms = (x: number, y: number): boolean => x >= 304 && x < 980 && y >= 240 && y < 916 && (x < 546 || y >= 674), inNotch = (x: number, y: number): boolean => x >= 563 && x < 980 && y >= 240 && y < 657, inNeck = (x: number, y: number): boolean => x >= 545 && x < 564 && y >= 386 && y < 391;
    const data = new Uint8ClampedArray(width * height * 4).fill(255), seen = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const is = inArms(x, y) || inNotch(x, y) || inNeck(x, y), p = y * width + x; if (is) seen[p] = 255; data.set((is ? [49, 18, 58] : [181, 163, 213]).map((one) => one + (x * 7 + y * 13) % 3), p * 4); }
    const things = await findThings({ width, height, data }, () => Promise.resolve(seen), signal);
    expect(things.map(({ box, partOf }) => [partOf, Math.round(box.left / 10), Math.round(box.bottom / 10)])).toEqual([[null, 30, 92], [1, 30, 92], [1, 56, 66]]);
  });

  it('goes on with the others where a part is too thin to be drawn', async () => {
    const width = 277, height = 225, data = new Uint8ClampedArray(width * height * 4).fill(255), seen = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const deep = (1 - Math.hypot((x - 142.5) / 120, (y - 116.5) / 86)) * 86, share = Math.min(1, Math.max(0, deep / 2 + 0.5)), grain = ((x * 7919 + y * 104729) % 97 / 97 - 0.5) * 12, own = deep < 3 ? [72, 97, 128] : y < 105 ? [156, 55, 220] : [1, 87, 129];
      seen[y * width + x] = share * 255; data.set([174, 9, 127].map((one, c) => one * (1 - share) + own[c]! * share + grain), (y * width + x) * 4);
    }
    const things = await findThings({ width, height, data }, () => Promise.resolve(seen), signal);
    expect(things.map(({ box, partOf }) => [partOf, Math.round(box.top / 10), Math.round(box.bottom / 10)])).toEqual([[null, 3, 20], [1, 10, 20], [1, 3, 11]]);
  });

  it('takes the light on a glossy thing for no thing, with a finder and without, and keeps a label and a ball that is out of focus', async () => {
    const width = 600, height = 450, isBall = (x: number, y: number): boolean => Math.hypot(x - 300, y - 225) < 160, seen = Uint8Array.from({ length: width * height }, (_, p) => (isBall(p % width, Math.floor(p / width)) ? 255 : 0));
    const partsWith = async (white: (x: number, y: number) => number, finds = true): Promise<number> => {
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const share = white(x, y); data.set((isBall(x, y) ? [30, 70, 60] : [200, 196, 190]).map((one) => one + (245 - one) * share), (y * width + x) * 4); }
      return (await findThings({ width, height, data }, finds ? () => Promise.resolve(seen) : undefined, signal)).length - 1;
    };
    const gleam = (x: number, y: number): number => Math.exp(-(((x - 250) / 24) ** 2) - ((y - 190) / 70) ** 2), lamp = (x: number, y: number): number => 1 / (1 + Math.exp((Math.hypot(x - 260, y - 180) - 36) / 8));
    expect([await partsWith(gleam), await partsWith(lamp), await partsWith(gleam, false)]).toEqual([0, 0, 0]);
    const label = (x: number, y: number): number => Number(x >= 250 && x < 350 && y >= 190 && y < 260), blurred = (x: number, y: number): number => 1 / (1 + Math.exp((Math.hypot(x - 300, y - 225) - 50) / 2.5));
    expect([await partsWith(label), await partsWith(blurred)]).toEqual([1, 1]);
  });

  it('keeps a thing that is lit from one side, as light as what is behind it all in all', async () => {
    const width = 600, height = 450, big = [194, 176, 100], isBig = (x: number, y: number): boolean => x >= 90 && x < 510 && y >= 50 && y < 400, seen = Uint8Array.from({ length: width * height }, (_, p) => (isBig(p % width, Math.floor(p / width)) ? 255 : 0));
    const partsWith = async (own: readonly number[], lit: readonly [number, number], shine: number): Promise<number> => {
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const across = (x - 290) / 60, down = (y - 215) / 60, far = Math.hypot(across, down), up = Math.sqrt(Math.max(0, 1 - far * far)), share = Math.min(1, Math.max(0, (1 - far) * 30 + 0.5)), falls = Math.max(0, up * 0.7 - across * 0.45 - down * 0.55), gleam = shine * Math.max(0, up * 0.86 - across * 0.22 - down * 0.27) ** 30;
        data.set((isBig(x, y) ? big : [44, 64, 58]).map((one, c) => one * (1 - share) + (own[c]! * (lit[0] + lit[1] * falls) + gleam) * share), (y * width + x) * 4);
      }
      return (await findThings({ width, height, data }, () => Promise.resolve(seen), signal)).length - 1;
    };
    expect([await partsWith([238, 224, 205], [0.45, 0.58], 0), await partsWith(big, [0.7, 0.9], 230)]).toEqual([1, 1]);
  });
});
