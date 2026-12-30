import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { evenLight, oddAmong, readLight, relight, type LightReading, type Rgb } from './evenLight';

const EDGE = 160, THING = new Uint8Array(EDGE * EDGE);
for (let y = 40; y < 120; y += 1) THING.fill(255, y * EDGE + 40, y * EDGE + 120);

interface Shot { readonly light?: Rgb; readonly paper?: Rgb; readonly body?: Rgb; readonly pale?: Rgb }
/** A square thing with a pale spot in its middle, on plain paper, all of it under one light. */
function shot({ body = [60, 90, 140], light = [1, 1, 1], pale = [225, 225, 225], paper = [230, 230, 230] }: Shot = {}): Pixels {
  const data = new Uint8ClampedArray(EDGE * EDGE * 4), lit = (color: Rgb): number[] => [...color.map((value, c) => 255 * linearToSrgbChannel(Math.min(1, srgbToLinearChannel(value / 255) * light[c]!))), 255];
  const colors = { body: lit(body), pale: lit(pale), paper: lit(paper) };
  for (let y = 0; y < EDGE; y += 1) for (let x = 0; x < EDGE; x += 1) data.set(!THING[y * EDGE + x] ? colors.paper : x >= 72 && x < 88 && y >= 72 && y < 88 ? colors.pale : colors.body, (y * EDGE + x) * 4);
  return { width: EDGE, height: EDGE, data };
}
const read = (photo: Pixels): LightReading => readLight(photo, THING);
const at = ({ data }: Pixels, x: number, y: number): number[] => [...data.subarray((y * EDGE + x) * 4, (y * EDGE + x) * 4 + 3)];
const near = (one: readonly number[], other: readonly number[], by: number): void => { one.forEach((value, c) => { expect(Math.abs(value - other[c]!)).toBeLessThanOrEqual(by); }); };
const usual = (many: number): Pixels[] => Array.from({ length: many }, () => shot());

describe('evenLight', () => {
  it('brings dark and warm photos to the others, names just them, and leaves the good ones alone', () => {
    const photos = [...usual(7), shot({ light: [0.5, 0.5, 0.5] }), shot({ light: [0.5, 0.5, 0.5] }), shot({ light: [1, 0.85, 0.6] })], was = photos[0]!.data.slice();
    const all = evenLight(photos.map(read));
    for (const one of all.slice(0, 7)) expect(one).toEqual({ light: null, isOtherPaper: false, say: [] });
    expect(photos[0]!.data).toEqual(was);
    for (const n of [7, 8, 9]) {
      const now = relight(photos[n]!, all[n]!.light!);
      near(at(now, 5, 5), [230, 230, 230], 3);
      near(at(now, 80, 80), [225, 225, 225], 3);
      near(at(now, 50, 50), [60, 90, 140], 4);
      expect(all[n]!.isOtherPaper).toBe(false);
    }
    expect(all.slice(7).map(({ say }) => say)).toEqual([["its ground is darker than the others'"], ["its ground is darker than the others'"], ["its ground is warmer than the others'"]]);
  });

  it('lights white china without cutting it off, where the same light alone turns it plain white', () => {
    const china = shot({ paper: [212, 212, 212], body: [236, 236, 236], pale: [240, 240, 240] }), { light } = evenLight([...usual(5).map(read), read(china)])[5]!;
    const plain = relight(china, { ...light!, knee: null }), now = relight(china, light!);
    expect(at(plain, 80, 80)[0]).toBe(at(plain, 50, 50)[0]);
    expect(at(now, 80, 80)[0]!).toBeLessThan(252);
    expect(at(now, 80, 80)[0]!).toBeGreaterThan(at(now, 50, 50)[0]!);
    near(at(now, 5, 5), [230, 230, 230], 2);
  });

  it('does not take a colored paper, or a darker one under white china, for light', () => {
    const cream = shot({ paper: [235, 222, 190] }), gray = shot({ paper: [190, 190, 190], body: [240, 240, 240], pale: [247, 247, 247] });
    for (const one of evenLight([...usual(5), cream, gray].map(read)).slice(5)) {
      expect(one.light).toBeNull();
      expect(one.isOtherPaper).toBe(true);
    }
  });

  it('reads the light of one product from the product when its paper is another one, too', () => {
    const photo = shot({ light: [0.6, 0.6, 0.6], paper: [150, 170, 200] }), one = evenLight([...usual(4), photo].map(read), { isOneProduct: true })[4]!;
    expect(one.light!.raise).toBeCloseTo(1 / 0.6, 1);
    expect(one.isOtherPaper).toBe(true);
    near(at(relight(photo, one.light!), 50, 50), [60, 90, 140], 4);
  });

  it('finds the odd angle across the seam, and none among few or alike', () => {
    expect(oddAmong([178, -179, 180, -178, 60], 25, true)).toEqual([false, false, false, false, true]);
    expect(oddAmong([1, 9], 2)).toEqual([false, false]);
    expect(oddAmong([1, 1.2, null, 0.9, 1.1], 2)).toEqual([false, false, false, false, false]);
  });
});
