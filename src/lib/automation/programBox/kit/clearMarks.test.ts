import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import { Mask, maskOf } from './maskOf';
import { photoTools } from './photoTools';
import type { Picture } from './pictures';

const W = 160, H = 120, BLUE = [150, 170, 200], PINK = [214, 120, 170], TAN = [200, 180, 150];
type Clear = (photo: Picture, what: unknown, how?: { readonly keep?: unknown }) => Promise<Picture>;
const isPink = (x: number, y: number): boolean => x >= 90 && x < 130 && y >= 40 && y < 80, isTan = (x: number, y: number): boolean => x >= 50 && x < 90 && y >= 40 && y < 80, isShade = (x: number, y: number): boolean => x >= 88 && x < 134 && y >= 80 && y < 86;
const photo = (): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(isPink(x, y) ? PINK : isTan(x, y) ? TAN : isShade(x, y) ? [96, 108, 128] : BLUE, (y * W + x) * 4); return { width: W, height: H, data, left: 0, top: 0 }; };

it('clears a mask with an outline round its shadow beside it, and leaves what a mask says stays', async () => {
  const { names } = makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')), ask: () => Promise.reject(new Error('the app is not asked with a mask')) } as unknown as KitFolder), one = photo();
  const pink = maskOf(one, [90, 40, 130, 80]), tan = maskOf(one, [50, 40, 90, 80]), made = await (names as unknown as { clear: Clear }).clear(one, [pink, [[86, 78], [136, 78], [136, 88], [86, 88]]], { keep: [tan] }), at = (x: number, y: number): number[] => [...made.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
  expect(pink).toBeInstanceOf(Mask);
  expect(at(70, 60)).toEqual(TAN);
  for (const [x, y] of [[110, 60], [110, 83]] as const) at(x, y).forEach((value, c) => { expect(Math.abs(value - BLUE[c]!)).toBeLessThan(14); });
});

it('tells the program that a guessed place is not done, with the next step and its price, and gives no other advice on it', async () => {
  // Stripes: no even ground, so the app is asked; it fills the place with one color.
  const one = photo(), told: string[] = [], filled = one.data.slice();
  for (let p = 0; p < W * H; p += 1) if (Math.floor(p / W) % 8 < 4) one.data.set([20, 90, 40], p * 4);
  const { clear } = photoTools(() => Promise.resolve({ header: { doubt: 'clear: 1 place filled. NOT DONE: it is guessed.' }, payload: filled }), (work) => work, (line) => { told.push(line); }) as unknown as { clear: Clear };
  await clear(one, [88, 38, 132, 88]);
  expect(told).toEqual([expect.stringMatching(/NOT DONE.*`imagine`.*about 6 cents/u)]);
});
