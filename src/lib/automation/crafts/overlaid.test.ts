import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { leftOf, overlaidIn, type Overlaid } from './overlaid';

type Paint = (x: number, y: number) => readonly [number, number, number];
const WIDE = 240, HIGH = 160, AT = { left: 20, top: 50, right: 210, bottom: 114 };

/** The same noise each time, alike in all three colors. */
function picture(sigma: number, paint: Paint): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  let seed = 7;
  const any = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; };
  for (let p = 0; p < WIDE * HIGH; p += 1) {
    const noise = sigma * Math.sqrt(-2 * Math.log(any())) * Math.cos(2 * Math.PI * any()), [r, g, b] = paint(p % WIDE, Math.floor(p / WIDE));
    data.set([r + noise, g + noise, b + noise, 255], p * 4);
  }
  return { width: WIDE, height: HIGH, data };
}
const gray = (value: number): readonly [number, number, number] => [value, value, value];

/** Seven upright strokes. */
const isStroke = (x: number, y: number, wide = 6): boolean => y >= 60 && y < 100 && x >= 30 && x < 212 && (x - 30) % 26 < wide;
const isShade = (x: number, y: number): boolean => isStroke(x - 4, y - 4);
/** White, half see-through, with a shadow 4 pixels to the right and down. */
const marked = (hasInk: (x: number) => boolean, hasShade: (x: number) => boolean): Pixels => picture(3, (x, y) => {
  const ground = 112 + x / 15, under = isShade(x, y) && hasShade(x) ? ground * 0.67 : ground;
  return gray(isStroke(x, y) && hasInk(x) ? ground + (255 - ground) * 0.45 : under);
});
const all = (): boolean => true, none = (): boolean => false;

function overlap(is: (x: number, y: number) => boolean, truth: (x: number, y: number) => boolean): number {
  let both = 0, either = 0;
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) { const a = is(x, y), b = truth(x, y); if (a && b) both += 1; if (a || b) either += 1; }
  return both / either;
}
const inMasks = ({ area, height, letters, shadow, width }: Overlaid) => (x: number, y: number): boolean => {
  const u = x - area.left, v = y - area.top;
  return u >= 0 && v >= 0 && u < width && v < height && (letters[v * width + u] === 1 || shadow[v * width + u] === 1);
};

describe('overlaidIn', () => {
  it('finds a white mark with its shadow, where no threshold of light does', () => {
    const photo = marked(all, all), truth = (x: number, y: number): boolean => isStroke(x, y) || isShade(x, y), found = overlaidIn(photo, AT)!;
    const byLight = Array.from({ length: 25 }, (_, n) => overlap((x, y) => photo.data[(y * WIDE + x) * 4]! > 100 + n * 5, truth));
    expect(Math.max(...byLight)).toBeLessThan(0.7);
    expect(overlap(inMasks(found), truth)).toBeGreaterThan(0.85);
    expect(Math.abs(found.shift!.x - 4)).toBeLessThanOrEqual(1);
    expect(Math.abs(found.shift!.y - 4)).toBeLessThanOrEqual(1);
  });

  it('finds embossed lettering, light on one side and dark on the other', () => {
    const photo = picture(0.8, (x, y) => gray(isStroke(x, y, 2) ? 140 : isStroke(x, y, 4) ? 116 : 128));
    expect(overlap(inMasks(overlaidIn(photo, AT)!), (x, y) => isStroke(x, y, 4))).toBeGreaterThan(0.8);
  });

  it('finds red lettering that is as light as its gray ground', () => {
    const photo = picture(2, (x, y) => (isStroke(x, y) ? [200, 60, 60] : gray(90)));
    expect(overlap(inMasks(overlaidIn(photo, AT)!), isStroke)).toBeGreaterThan(0.85);
  });

  it('takes neither the edge of a product nor a seam for lettering, and changes no pixel', () => {
    const photo = picture(2, (x, y) => gray((x < 120 ? 90 : 170) - (y >= 80 && y < 83 ? 40 : 0))), was = photo.data.slice();
    expect(overlaidIn(photo, AT)).toBeNull();
    expect(photo.data).toEqual(was);
  });
});

describe('leftOf', () => {
  it('tells a shadow or a letter that stayed, and is silent when all is gone or nothing was done', () => {
    const photo = marked(all, all), found = overlaidIn(photo, AT)!, isLast = (x: number): boolean => x >= 180;
    expect(leftOf(found, marked(none, none))).toEqual([]);
    expect(leftOf(found, photo)).toEqual([]);
    const shade = leftOf(found, marked(none, all));
    expect(shade.length).toBeGreaterThan(0);
    expect(shade.every(({ what }) => what === 'shadow')).toBe(true);
    const letter = leftOf(found, marked(isLast, none)).filter(({ what }) => what === 'letters');
    expect(letter.length).toBeGreaterThan(0);
    expect(letter.every(({ box }) => box.left >= 180)).toBe(true);
  });
});
