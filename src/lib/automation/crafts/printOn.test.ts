import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { encodeLinear } from '@/lib/marketplace/color';

import { printOn, roundOf, withoutCard, type Placed, type Point } from './printOn';

type Rgba = readonly [number, number, number, number];
function picture(width: number, height: number, paint: (x: number, y: number) => Rgba): Placed {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) data.set(paint(p % width, Math.floor(p / width)), p * 4);
  return { width, height, left: 0, top: 0, data };
}
const gray = (value: number): Rgba => [value, value, value, 255];
const at = ({ data, height, left, top, width }: Placed, x: number, y: number): number[] => (x < left || y < top || x >= left + width || y >= top + height ? [0, 0, 0, 0] : [...data.subarray(((y - top) * width + x - left) * 4, ((y - top) * width + x - left) * 4 + 4)]);
const EVEN: readonly Point[] = [[10, 10], [110, 10], [110, 70], [10, 70]];

/** Radius 60 around x 100, its sides from y 40 to 200, seen from above so that its front hangs 18 lower, with a handle at the right. */
function mug(): Placed {
  return picture(220, 240, (x, y) => {
    const share = (x + 0.5 - 100) / 60, bow = Math.sqrt(Math.max(0, 1 - share * share)), ring = Math.hypot(x + 0.5 - 160, y + 0.5 - 120);
    const isBody = Math.abs(share) <= 1 && y + 0.5 >= 40 - 18 * bow && y + 0.5 <= 200 + 18 * bow, isHandle = x >= 160 && ring <= 40 && ring >= 25;
    return isBody ? gray(encodeLinear(0.6 * (0.3 + 0.7 * bow))) : isHandle ? gray(150) : [0, 0, 0, 0];
  });
}

describe('printOn', () => {
  it('finds the body of a mug beside its handle, and bends a print around it in its light', () => {
    const thing = mug(), round = roundOf(thing)!;
    expect(Math.abs(round.radius - 60)).toBeLessThan(1);
    expect(Math.abs(round.sag - 18)).toBeLessThan(2);
    const { layer } = printOn(thing, picture(40, 20, () => gray(128)), round, { share: 1 })!;
    const first = (x: number): number => { let y = 0; while (y < 240 && at(layer, x, y)[3]! < 128) y += 1; return y; };
    // Laid on flat, its upper edge would be straight, it would be 138 wide, and gray 128 everywhere.
    expect(first(100) - first(50)).toBeGreaterThan(5);
    expect(layer.width).toBeLessThan(116);
    const middle = layer.top + Math.round(layer.height / 2);
    expect(at(layer, 100, middle)[0]! - at(layer, 50, middle)[0]!).toBeGreaterThan(15);
  });

  it('lies in the perspective and the shade of a tilted face', () => {
    const photo = picture(200, 220, (x) => gray(x < 40 || x > 160 ? 30 : 200 - (x - 40) * 100 / 120));
    const { layer } = printOn(photo, picture(122, 140, () => gray(128)), { corners: [[40, 30], [160, 50], [160, 170], [40, 190]] }, { share: 1 })!;
    expect(at(layer, 100, 36)[3]).toBe(0);
    expect(at(layer, 100, 45)[3]).toBe(255);
    expect(at(layer, 150, 165)[3]).toBe(255);
    expect(at(layer, 150, 178)[3]).toBe(0);
    expect(at(layer, 50, 110)[0]! - at(layer, 150, 110)[0]!).toBeGreaterThan(30);
  });

  it('leaves the colors of the artwork as they are on an even, clean face, and the photo untouched', () => {
    const photo = picture(120, 80, () => gray(150)), was = photo.data.slice(), art = picture(20, 10, (x) => (x < 10 ? [200, 30, 30, 255] : [20, 60, 180, 255]));
    const { isFaint, layer } = printOn(photo, art, { corners: EVEN }, { share: 1 })!;
    for (const [x, color] of [[30, [200, 30, 30, 255]], [90, [20, 60, 180, 255]]] as const) at(layer, x, 40).forEach((value, c) => { expect(Math.abs(value - color[c]!)).toBeLessThanOrEqual(1); });
    expect(isFaint).toBe(false);
    expect(photo.data).toEqual(was);
  });

  it('takes no old print for shade, and says when it can hardly be seen', () => {
    const photo = picture(120, 80, (x, y) => (x >= 50 && x < 70 && y >= 30 && y < 50 ? [200, 30, 30, 255] : gray(150)));
    const { isFaint, layer } = printOn(photo, picture(20, 10, () => gray(128)), { corners: EVEN }, { share: 1 })!;
    expect(Math.abs(at(layer, 60, 40)[0]! - at(layer, 20, 40)[0]!)).toBeLessThanOrEqual(2);
    expect(isFaint).toBe(true);
  });

  it('takes a logo off its white card, and refuses what it cannot do well', () => {
    const half = encodeLinear(0.5), logo = picture(20, 20, (x, y) => (y < 5 || y >= 15 || x < 5 || x >= 15 ? gray(255) : x === 5 ? gray(half) : gray(0))), clear: Pixels = withoutCard(logo);
    expect(clear.data[3]).toBe(0);
    expect([...clear.data.subarray((10 * 20 + 10) * 4, (10 * 20 + 10) * 4 + 4)]).toEqual([0, 0, 0, 255]);
    expect(Math.abs(clear.data[(10 * 20 + 5) * 4 + 3]! - 128)).toBeLessThan(4);
    expect(withoutCard(clear)).toBe(clear);
    const cup = picture(160, 160, (x, y) => (Math.abs(x + 0.5 - 80) <= 60 - y * 0.15 ? gray(200) : [0, 0, 0, 0]));
    expect(roundOf(cup)).toBeNull();
    expect(printOn(picture(120, 80, () => gray(150)), logo, { corners: [...EVEN].reverse() })).toBeNull();
  });
});
