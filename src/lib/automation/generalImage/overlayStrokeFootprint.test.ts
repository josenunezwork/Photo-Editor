import { expect, it } from 'vitest';
import { limitChromaticMarkFringe } from './markCollarRepair';
import { inferRequestedTextBadgeColour } from './overlayStrokeFootprint';

it.each([
  ['sticker', 'stickers'], ['badge', 'badges'], ['logo', 'logos'], ['seal', 'seals'],
  ['emblem', 'emblems'], ['mark', 'marks'], ['text', 'texts'], ['watermark', 'watermarks'],
  ['overlay', 'overlays'], ['label', 'labels'], ['stamp', 'stamps'], ['caption', 'captions'],
])('recognizes the same scoped colour for %s and %s', (singular, plural) => {
  for (const noun of [singular, plural]) {
    expect(inferRequestedTextBadgeColour([`red ${noun}`], { isText: true, isBadge: true })).toBe('red');
  }
});

it('vetoes a same-pigment continuation beyond a grounded outline', () => {
  const width = 20, height = 12;
  const data = new Uint8Array(width * height * 4).fill(255);
  const core = new Uint8Array(width * height);
  const grown = core.slice();
  for (let y = 3; y < 9; y++) {
    for (let x = 4; x < 13; x++) {
      const i = y * width + x;
      data.set([170, 52, 44, 255], i * 4);
      if (x < 8) core[i] = 255;
      if (x < 10) grown[i] = 255;
    }
  }
  expect(limitChromaticMarkFringe(data, core, grown, width, height)).toBe(true);
  expect(grown).toEqual(core);
});
