import { describe, expect, it } from 'vitest';

import { lowPoly } from './lowPoly';
import type { RgbaImage } from './rgbaImage';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

const rgbKey = (d: Uint8ClampedArray, p: number): number => (d[p * 4] << 16) | (d[p * 4 + 1] << 8) | d[p * 4 + 2];

describe('lowPoly frame edges', () => {
  it('paints the last column and row with flat facets (no raw pixels)', () => {
    // Every input pixel has a unique colour, so a raw (unpainted) pixel is detectable.
    const img = makeImage(80, 80, (x, y) => [x * 3, y * 3, 100, 255]);
    const out = lowPoly(img, { cellSize: 40, seed: 1 });
    const w = out.width;
    const h = out.height;
    for (let i = 0; i < w; i += 1) {
      const pRow = (h - 1) * w + i;
      expect(rgbKey(out.data, pRow), `row ${h - 1} col ${i}`).not.toBe(rgbKey(img.data, pRow));
      const pCol = i * w + (w - 1);
      expect(rgbKey(out.data, pCol), `col ${w - 1} row ${i}`).not.toBe(rgbKey(img.data, pCol));
    }
    // Flat facets: every pixel matches its left or top neighbour, or its colour
    // is a facet colour shared by other pixels.
    const counts = new Map<number, number>();
    for (let p = 0; p < w * h; p += 1) counts.set(rgbKey(out.data, p), (counts.get(rgbKey(out.data, p)) ?? 0) + 1);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = y * w + x;
        const k = rgbKey(out.data, p);
        const left = x > 0 && rgbKey(out.data, p - 1) === k;
        const top = y > 0 && rgbKey(out.data, p - w) === k;
        expect(left || top || (counts.get(k) ?? 0) > 1, `pixel ${x},${y} is raw`).toBe(true);
      }
    }
    expect(counts.size).toBeLessThan(80);
  });

  it('never paints hidden RGB into opaque pixels, and leaves alpha-0 RGB alone', () => {
    const img = makeImage(100, 100, (x) => (x < 50 ? [0, 0, 0, 0] : [255, 0, 0, 255]));
    const out = lowPoly(img, { cellSize: 40, seed: 1 });
    let dark = 0;
    for (let p = 0; p < 100 * 100; p += 1) {
      const a = out.data[p * 4 + 3];
      expect(a).toBe(img.data[p * 4 + 3]);
      if (a === 255 && out.data[p * 4] < 200) dark += 1;
      if (a === 0) {
        expect(out.data[p * 4]).toBe(0);
        expect(out.data[p * 4 + 1]).toBe(0);
        expect(out.data[p * 4 + 2]).toBe(0);
      }
    }
    expect(dark).toBe(0);
  });

  it.each([
    [2, 2],
    [1, 9],
    [9, 1],
    [1, 60],
    [3, 2],
  ])('paints every opaque pixel of a %ix%i layer without throwing', (w, h) => {
    const fill = (x: number, y: number): [number, number, number, number] => [10 + x * 20, 10 + y * 4, 77, 255];
    // Default options (edge points on) must not throw.
    expect(() => lowPoly(makeImage(w, h, fill), { seed: 2 })).not.toThrow();
    // With edgePoints 0 the facet geometry ignores colour, so a probe can tell
    // painted from raw: recolour one input pixel q. If q is painted by a facet
    // sampled elsewhere its output does not move; if q is its facet's own sample
    // the whole facet moves with it. A raw (unpainted) q moves alone; so does a
    // one-pixel sliver facet that samples itself, which output alone cannot tell
    // apart, so allow a few. Before the pixel-edge hull, at least half were raw.
    const opts = { cellSize: 6, seed: 2, edgePoints: 0, jitter: 0 };
    const base = lowPoly(makeImage(w, h, fill), opts);
    const raw: number[] = [];
    for (let q = 0; q < w * h; q += 1) {
      const probe = makeImage(w, h, fill);
      probe.data[q * 4 + 2] = 222;
      const out = lowPoly(probe, opts);
      let moved = 0;
      for (let p = 0; p < w * h; p += 1) if (rgbKey(out.data, p) !== rgbKey(base.data, p)) moved += 1;
      const qMoved = rgbKey(out.data, q) !== rgbKey(base.data, q);
      if (qMoved && moved === 1 && w * h > 1) raw.push(q);
    }
    expect(raw.length).toBeLessThanOrEqual(Math.floor((w * h) / 4));
  });
});

