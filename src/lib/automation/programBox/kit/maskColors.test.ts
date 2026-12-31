import { expect, it } from 'vitest';

import { Mask } from './maskOf';
import type { Picture } from './pictures';

type Color = readonly [number, number, number];
const W = 160, H = 120;

it.each([['a pink wall', [243, 172, 152]], ['a green wall', [165, 214, 190]]] as const)('leaves the pale rim of a shade pale before %s: no more of the wall is taken out than its tint tells', (_, wall: Color) => {
  // The rim is four pixels of pale cloth, brown right behind it. Its first row shares half of its pixels with the wall, and the mask is a little soft on the next ones.
  const cloth: Color = [214, 196, 176], inside: Color = [150, 128, 98], half = cloth.map((value, c) => Math.round((value + wall[c]!) / 2)) as unknown as Color;
  const colorAt = (x: number, y: number): Color => (x < 30 || x >= 130 || y < 40 || y >= 100 ? wall : y === 40 ? half : y < 44 ? cloth : inside), cover = [128, 236, 246, 248];
  const data = new Uint8ClampedArray(W * H * 4), mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { data.set([...colorAt(x, y), 255], (y * W + x) * 4); if (x >= 30 && x < 130 && y >= 40 && y < 100) mask[y * W + x] = cover[y - 40] ?? 255; }
  const photo: Picture = { data, height: H, left: 0, top: 0, width: W }, cut = new Mask(photo, mask).cut('the shade', true), at = (y: number): number[] => { const p = ((y - cut.top) * cut.width + 80 - cut.left) * 4; return [...cut.data.subarray(p, p + 3)]; };
  const tint = ([r, g, b]: readonly number[]): number => (r! + b!) / 2 - g!;
  for (const y of [40, 41, 42, 43]) expect(Math.abs(tint(at(y)) - tint(y === 40 ? cloth : colorAt(80, y)))).toBeLessThan(8);
});
