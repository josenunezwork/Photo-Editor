import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { signsOf } from '@/lib/automation/askLook/signs';

import { partSigns } from './partDone';

type Rgb = readonly [number, number, number];
const gray = (value: number): Rgb => [value, value, value];
function painted(width: number, height: number, color: (x: number, y: number) => Rgb): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([...color(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
}
const isIn = (x: number, y: number, left: number, top: number, right: number, bottom: number): boolean => x >= left && x < right && y >= top && y < bottom;

/** A sofa, lighter toward the right, with a white label; `by` makes it darker, but for a patch. */
const sofa = (by: number, hasPatch = false): Pixels => painted(900, 600, (x, y) => {
  if (!isIn(x, y, 60, 60, 840, 540)) return gray(20);
  if (isIn(x, y, 440, 280, 480, 320)) return gray(250);
  const light = 100 + (x - 60) * 100 / 780;
  return gray(light * (hasPatch && isIn(x, y, 90, 280, 130, 320) ? 1 : by));
});
/** A box on a dark ground. */
const thing = (color: Rgb, dx = 0, old = 0): Pixels => painted(480, 360, (x, y) => (!isIn(x, y, 200 + dx, 150, 360 + dx, 310) ? gray(60) : y < 150 + old ? gray(150) : color));
const RED: Rgb = [220, 60, 60];

describe('partSigns', () => {
  it('finds a patch that was left out, where the colors of the whole picture tell nothing', () => {
    const before = sofa(1), after = sofa(0.6, true);
    expect(signsOf(before, after).filter(({ kind }) => kind === 'rest' || kind === 'edge')).toEqual([]);
    expect(partSigns(before, after).map(({ box, kind }) => ({ box, kind }))).toEqual([{ kind: 'left', box: { left: 90, top: 280, right: 130, bottom: 320 } }]);
  });

  it('says nothing of a whole change, of a label that kept its color, or of no change', () => {
    expect(partSigns(sofa(1), sofa(0.6))).toEqual([]);
    expect(partSigns(sofa(1), sofa(1))).toEqual([]);
    expect(partSigns(thing(gray(150)), thing(RED))).toEqual([]);
  });

  it('finds a line in the old color along the edge', () => {
    const [sign, ...more] = partSigns(thing(gray(150)), thing(RED, 0, 2));
    expect(more).toEqual([]);
    expect(sign?.kind).toBe('left');
    expect(sign!.box.top).toBeLessThan(150);
    expect(sign!.box.bottom).toBeGreaterThan(152);
  });

  it('tells how far a thing slid while it got another color', () => {
    const signs = partSigns(thing(gray(150)), thing(RED, 8));
    expect(signs.map(({ kind }) => kind)).toEqual(['moved']);
    expect(signs[0]!.words).toContain('8 to the right, in pixels');
  });
});
