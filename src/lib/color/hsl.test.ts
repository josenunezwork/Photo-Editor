import { describe, expect, it } from 'vitest';

import { hsvToRgb, rgbToHsv } from './color';
import { colorChannels, colorFromChannels } from './hsl';

const rounded = (values: readonly number[]) => values.map(Math.round);

describe('color channels', () => {
  it('reads the CSS values of known colors', () => {
    // #336699 is rgb(51, 102, 153) and hsl(210, 50%, 40%).
    const color = { h: 210, s: 2 / 3, v: 0.6 };
    expect(rounded(colorChannels(color, 'rgb'))).toEqual([51, 102, 153]);
    expect(rounded(colorChannels(color, 'hsl'))).toEqual([210, 50, 40]);
    expect(rounded(colorChannels({ h: 0, s: 0, v: 1 }, 'hsl'))).toEqual([0, 0, 100]);
    expect(rounded(colorChannels({ h: 0, s: 0, v: 0 }, 'hsl'))).toEqual([0, 0, 0]);
  });

  it.each(['rgb', 'hsl', 'lab'] as const)('goes to %s and back to the same color', (format) => {
    for (const h of [0, 30, 95, 180, 210, 300]) for (const s of [0.2, 1]) for (const v of [0.2, 0.6, 1]) {
      const back = colorFromChannels(colorChannels({ h, s, v }, format), format, { h, s, v });
      // RGB channels are whole bytes, so a dark color can move by a couple of degrees.
      const before = rounded(colorChannels({ h, s, v }, 'rgb'));
      const after = rounded(colorChannels(back, 'rgb'));
      // Lab arrives a hair to either side of a half byte.
      if (format === 'lab') after.forEach((value, index) => { expect(Math.abs(value - before[index]!)).toBeLessThanOrEqual(1); });
      else expect(after).toEqual(before);
    }
  });

  it('gives Lab as Photoshop and CSS do, and holds a color outside sRGB at its edge', () => {
    const labOf = (r: number, g: number, b: number) => rounded(colorChannels(rgbToHsv(r, g, b), 'lab')).map((value) => value + 0);
    expect(labOf(1, 0, 0)).toEqual([54, 81, 70]);
    expect(labOf(0, 0, 1)).toEqual([30, 68, -112]);
    expect(labOf(1, 1, 1)).toEqual([100, 0, 0]);
    const vivid = colorFromChannels([50, 127, -128], 'lab', { h: 0, s: 0, v: 0 });
    const { b, g, r } = hsvToRgb(vivid.h, vivid.s, vivid.v);
    for (const channel of [r, g, b]) expect(channel >= 0 && channel <= 1).toBe(true);
  });

  it('keeps the hue when the result is grey', () => {
    expect(colorFromChannels([128, 128, 128], 'rgb', { h: 210, s: 1, v: 1 }).h).toBe(210);
    expect(colorFromChannels([210, 0, 50], 'hsl', { h: 210, s: 1, v: 1 })).toEqual({ h: 210, s: 0, v: 0.5 });
  });
});
