import { expect, it } from 'vitest';

import { labelComponents as pixelByPixel } from '@/lib/pixelOps/connectedComponents';

import { grown } from './grown';
import { labelComponents } from './labelled';

let seed = 11;
const lot = (): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) / 2 ** 24; };
/** Noise of every thickness, blocks, stripes; also of one row, of one column, empty and full. */
function masks(): { readonly mask: Uint8Array; readonly width: number; readonly height: number }[] {
  const all = [];
  for (let n = 0; n < 240; n += 1) {
    const width = 1 + Math.floor(lot() * 41), height = 1 + Math.floor(lot() * 37), share = [0, 0.05, 0.3, 0.5, 0.6, 0.9, 1][n % 7]!, cell = 1 + n % 4, coarse = Uint8Array.from({ length: 42 * 38 }, () => Number(lot() < share));
    all.push({ width, height, mask: Uint8Array.from({ length: width * height }, (_, p) => coarse[Math.floor(p / width / cell) * 42 + Math.floor(p % width / cell)]!) });
  }
  return all;
}
/** Told by its rule: a pixel is on when one is on so near to it in its row, and then the same in its column. */
function stepByStep(one: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const near = (at: (k: number) => number, long: number, reach: number): number[] => Array.from({ length: long }, (_, i) => { for (let k = 0; k < long; k += 1) if (at(k) && Math.abs(k - i) <= reach) return 1; return 0; }), wide = new Uint8Array(one.length), out = new Uint8Array(one.length);
  for (let y = 0; y < height; y += 1) near((k) => one[y * width + k]!, width, Math.ceil(by)).forEach((value, x) => { wide[y * width + x] = value; });
  for (let x = 0; x < width; x += 1) near((k) => wide[k * width + x]!, height, Math.floor(by)).forEach((value, y) => { out[y * width + x] = value; });
  return out;
}

it('numbers, measures and marks the parts of a mask just as the walk from pixel to pixel does', () => {
  for (const { height, mask, width } of masks()) for (const connectivity of [4, 8] as const) expect(labelComponents(mask, width, height, connectivity)).toEqual(pixelByPixel(mask, width, height, connectivity));
});
it('makes a mask wider by just so many pixels on all sides', () => {
  for (const [n, { height, mask, width }] of masks().entries()) { const by = [0, 1, 2, 3, 7, 60, 2.5][n % 7]!; expect(Buffer.compare(grown(mask, width, height, by), stepByStep(mask, width, height, by))).toBe(0); }
});
