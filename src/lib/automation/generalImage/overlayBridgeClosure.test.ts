import { expect, it } from 'vitest';
import { bridgeCloseAcross } from './overlayBridgeClosure';

const side = 12;
const mask = (points: readonly (readonly [number, number])[]) => {
  const alpha = new Uint8Array(side * side);
  for (const [x, y] of points) alpha[y * side + x] = 255;
  return alpha;
};

it.each([
  [[2, 6], [10, 6], [6, 6]],
  [[6, 2], [6, 10], [6, 6]],
  [[2, 2], [10, 10], [6, 6]],
  [[10, 2], [2, 10], [6, 6]],
] as const)('bridges a two-pixel-dilated run bounded along the line from %j to %j', (from, to, centre) => {
  const product = mask([from, to]);
  const dx = Math.sign(to[0] - from[0]), dy = Math.sign(to[1] - from[1]);
  const overlay = mask(Array.from({ length: 5 }, (_, i) => [from[0] + (i + 2) * dx, from[1] + (i + 2) * dy] as const));
  const closed = bridgeCloseAcross(product, overlay, side, side);
  expect(closed[centre[1] * side + centre[0]]).toBe(255);
  expect(product[centre[1] * side + centre[0]]).toBe(0);
  expect(closed[side + 1]).toBe(0);
});

it('fills an enclosed hole after closing the cut without changing exterior or excluded pixels', () => {
  const product = new Uint8Array(side * side);
  for (let i = 2; i < 10; i++) {
    product[2 * side + i] = product[9 * side + i] = 255;
    product[i * side + 2] = product[i * side + 9] = 255;
  }
  product[2 * side + 5] = 0;
  const overlay = mask([[5, 0], [5, 1], [5, 2]]);
  expect(bridgeCloseAcross(product, overlay, side, side, mask([[5, 2]]))).toBe(product);
  const closed = bridgeCloseAcross(product, overlay, side, side, mask([[4, 4]]));
  expect(closed[5 * side + 5]).toBe(255);
  expect(closed[4 * side + 4]).toBe(0);
  expect(closed[5]).toBe(0);
});

it('keeps product coverage identical without a bridge, even if the product already has a hole', () => {
  const product = mask([[5, 6], [6, 5], [6, 7], [7, 6]]);
  expect(bridgeCloseAcross(product, mask([]), side, side)).toBe(product);
  expect(bridgeCloseAcross(product, mask([[0, 0]]), side, side)).toBe(product);
});
