import { describe, expect, it } from 'vitest';
import type { Raster, Rgb } from './layerProgramTypes';
import { measureBackgroundReview } from './backgroundReviewMeasurements';

type Rgba = readonly [number, number, number, number];
const width = 128, height = 96;
const product: Rgba = [118, 83, 40, 255];
const clear: Rgba = [0, 0, 0, 0];

function image(fill: Rgba): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set(fill, offset);
  return { width, height, data };
}

function paint(raster: Raster, x: number, y: number, w: number, h: number, color: Rgba): void {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) raster.data.set(color, (row * raster.width + col) * 4);
  }
}

describe('background review planted controls', () => {
  it.each([
    { background: [255, 255, 255] as const, target: [232, 227, 222] as const },
    { background: [39, 41, 43] as const, target: [157, 160, 155] as const },
    { background: [184, 103, 151] as const, target: [86, 71, 148] as const },
    { background: [44, 158, 105] as const, target: [72, 51, 41] as const },
  ])('separates missed gaps from foreground and soft edges on $background', ({ background, target }) => {
    const old: Rgba = [...background, 255];
    const replacement: Rgba = [...target, 255];
    const before = image(old);
    const good = image(replacement);
    for (const raster of [before, good]) {
      paint(raster, 29, 18, 25, 61, product);
      paint(raster, 68, 18, 24, 61, product);
      paint(raster, 75, 30, 12, 12, old);
      paint(raster, 111, 20, 9, 9, [22, 48, 72, 255]);
    }
    // A thin seam is insufficient evidence for a patch of unedited background.
    paint(good, 31, 17, 20, 1, old);
    expect(measureBackgroundReview(before, good, target)).toEqual([]);
    const bad = { ...good, data: good.data.slice() };
    for (let row = 0; row < 12; row++) paint(bad, 54, 26 + row, Math.min(row + 1, 10), 1, old);
    expect(measureBackgroundReview(before, bad, target)).toEqual([
      { kind: 'background-residue', box: { x: 54, y: 26, width: 10, height: 12 } },
    ]);
    expect(measureBackgroundReview(before, good, background)).toEqual([]);
  });

  it.each([
    [251, 251, 251],
    [35, 38, 44],
    [103, 154, 174],
    [133, 87, 137],
  ] as const)('separates opacity and flat-fill defects from legitimate detached parts on %j', (...background) => {
    const old: Rgba = [...background, 255];
    const before = image(old);
    const good = image(clear);
    for (const raster of [before, good]) {
      paint(raster, 35, 22, 51, 48, product);
      paint(raster, 11, 27, 12, 10, [50, 20, 2, 255]);
    }
    // A logo still exists in the input. A clean cutout has no opacity in that corner.
    paint(before, 103, 75, 13, 8, [26, 42, 62, 255]);
    paint(good, 36, 69, 49, 1, [110, 79, 44, 130]);
    paint(good, 50, 74, 18, 7, [...background, 130]);
    paint(good, 8, 8, 2, 2, old);
    expect(measureBackgroundReview(before, good, 'transparent')).toEqual([]);

    const opaque = { ...good, data: good.data.slice() };
    paint(opaque, 87, 4, 14, 10, old);
    expect(measureBackgroundReview(before, opaque, 'transparent')).toEqual([
      { kind: 'background-alpha', box: { x: 87, y: 4, width: 14, height: 10 } },
    ]);

    const flat = { ...good, data: good.data.slice() };
    paint(flat, 99, 72, 23, 15, old);
    expect(measureBackgroundReview(before, flat, 'transparent')).toEqual([
      { kind: 'background-flat-fill', box: { x: 99, y: 72, width: 23, height: 15 } },
    ]);
  });

  it('finds opacity regrowth on an already transparent source, regardless of hidden RGB', () => {
    const before = image([120, 200, 22, 0]);
    paint(before, 35, 22, 51, 48, product);
    const after = { ...before, data: before.data.slice() };
    paint(after, 3, 4, 15, 15, [0, 0, 0, 255]);
    expect(measureBackgroundReview(before, after, 'transparent')).toEqual([
      { kind: 'background-alpha', box: { x: 3, y: 4, width: 15, height: 15 } },
    ]);
  });

  it('abstains when there is no repeatable source backdrop or matching grid', () => {
    const before = image([183, 190, 210, 255]);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        paint(before, col, row, 1, 1, [row * 2, col * 2, (row + col) % 50, 255]);
      }
    }
    const target: Rgb = [230, 231, 232];
    const after = image([...target, 255]);
    paint(after, 3, 4, 15, 15, [183, 190, 210, 255]);
    expect(measureBackgroundReview(before, after, target)).toEqual([]);
    expect(measureBackgroundReview(before, { ...after, width: 24 }, target)).toEqual([]);
  });
});
