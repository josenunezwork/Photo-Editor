import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { shadow } from '@/lib/automation/programBox/kit/setting';
import { encodeLinear } from '@/lib/marketplace/color';

import { ownShadow } from './ownShadow';

const WIDE = 600, LEFT = 240, TOP = 120, RIGHT = 360, FOOT = 280;
type Light = (x: number, y: number) => number;
const isThing = (x: number, y: number): boolean => x >= LEFT && x < RIGHT && y >= TOP && y < FOOT;

/** Falls toward the lower right, darkest at the foot: the share of light that is lost. */
const slanted: Light = (x, y) => 0.8 * Math.exp(-(((x - 300 - (y - FOOT) * 1.5) / 60) ** 2) - ((y - FOOT) / 12) ** 2);
const none: Light = () => 0;

/** A dark red box on a warm floor that grows lighter to the right. */
function photoWith(lost: Light, high = 500, pattern: Light = () => 1): Pixels {
  const data = new Uint8ClampedArray(WIDE * high * 4);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < WIDE; x += 1) {
    const light = (0.7 + 0.0003 * x) * pattern(x, y) * (1 - lost(x, y));
    data.set(isThing(x, y) ? [150, 40, 40, 255] : [encodeLinear(light), encodeLinear(light * 0.95), encodeLinear(light * 0.88), 255], (y * WIDE + x) * 4);
  }
  return { width: WIDE, height: high, data };
}
function box(): Pixels & { left: number; top: number } {
  const width = RIGHT - LEFT, height = FOOT - TOP, data = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set([150, 40, 40, 255], at);
  return { width, height, left: LEFT, top: TOP, data };
}
const alphaOf = ({ data, height, width }: Pixels, left: number, top: number): Light => (x, y) => (x < left || y < top || x >= left + width || y >= top + height ? 0 : data[((y - top) * width + x - left) * 4 + 3]!);
const truth: Light = (x, y) => 255 - encodeLinear(1 - slanted(x, y));
function overFloor(value: Light): number {
  let sum = 0;
  for (let y = 60; y < 370; y += 1) for (let x = 150; x < 450; x += 1) if (!isThing(x, y)) sum += value(x, y);
  return sum;
}

describe('ownShadow', () => {
  it('takes the slanted shadow of the photo, without the color and the slope of its floor', () => {
    const own = ownShadow(photoWith(slanted), box())!, alpha = alphaOf(own.pixels, own.box.left, own.box.top);
    expect(overFloor((x, y) => Math.min(alpha(x, y), truth(x, y))) / overFloor(truth)).toBeGreaterThan(0.85);
    for (let y = FOOT; y < 320; y += 1) expect(alpha(320, y + 1)).toBeLessThanOrEqual(alpha(320, y) + 1);
    // Beside the thing no light line is left, and far away there is nothing.
    expect(alpha(310, FOOT)).toBeGreaterThan(100);
    expect(alpha(160, 200)).toBe(0);
  });

  it('comes much nearer to the real one than the made shadow of the kit', () => {
    const own = ownShadow(photoWith(slanted), box())!, today = shadow(box());
    const off = (alpha: Light): number => overFloor((x, y) => Math.abs(alpha(x, y) - truth(x, y)));
    expect(off(alphaOf(own.pixels, own.box.left, own.box.top))).toBeLessThan(off(alphaOf(today, today.left, today.top)) / 3);
  });

  it('finds none where there is none, and changes no pixel', () => {
    const photo = photoWith(none), was = photo.data.slice();
    expect(ownShadow(photo, box())).toBeNull();
    expect(photo.data).toEqual(was);
  });

  it('does not take a black strap for a shadow', () => {
    expect(ownShadow(photoWith((x, y) => (x >= 290 && x < 310 && y >= FOOT ? 0.98 : 0)), box())).toBeNull();
  });

  it('gives none that the end of the photo cuts, and none with the pattern of its floor in it', () => {
    expect(ownShadow(photoWith(slanted, FOOT + 10), box())).toBeNull();
    expect(ownShadow(photoWith(slanted, 500, (x) => (x % 20 < 10 ? 1 : 0.7)), box())).toBeNull();
  });
});
