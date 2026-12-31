import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { otherColors } from './foundColors';

const W = 400, H = 300, box = { left: 0, top: 0, right: W, bottom: H }, all = new Uint8Array(W * H).fill(255);
/** In light that falls off to the right. */
const photo = (colorAt: (x: number, y: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(colorAt(x, y).map((one) => one * (1.1 - (x / W) * 0.4)), (y * W + x) * 4); return { width: W, height: H, data }; };
const GREEN = [118, 124, 104], WOOD = [188, 150, 112], BEIGE = [186, 168, 150];

it('names the wood and the cloth that were found together with a sofa, and nothing on a thing of one stuff in light and shade', () => {
  const others = otherColors(photo((x, y) => (y > 220 ? WOOD : x > 260 && y > 60 ? BEIGE : GREEN)), all, box);
  expect(others).toHaveLength(2);
  const [red, , blue] = [1, 3, 5].map((at) => parseInt(others[0]!.slice(at, at + 2), 16));
  expect(red! - blue!).toBeGreaterThan(40);
  expect(otherColors(photo(() => GREEN), all, box)).toEqual([]);
});
it('takes thin strokes and the warm light of a table on a glaze for no other stuff', () => {
  expect(otherColors(photo((x, y) => (y % 40 < 4 ? WOOD : GREEN)), all, box)).toEqual([]);
  expect(otherColors(photo((_x, y) => (y > 220 ? [122, 118, 97] : GREEN)), all, box)).toEqual([]);
});
