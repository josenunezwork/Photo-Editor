import { describe, expect, it } from 'vitest';
import { boundsFromMask } from '@/model/Selection';
import { selectionCoverageV1 } from './creativePartnerCanvasHost';

/** The count the Selected Area status used before (every pixel, rounded to 8-bit alpha), reduced to its decision. */
function exactDecision(data: Float32Array): { edited: boolean; protected: boolean } {
  let edited = 0, protectedPixels = 0;
  for (let i = 0; i < data.length; i += 1) { if (data[i]! * 255 < 0.5) protectedPixels++; else edited++; }
  return { edited: edited > 0, protected: protectedPixels > 0 };
}

const selectionOf = (width: number, height: number, data: Float32Array, bounds = boundsFromMask(width, height, data)) =>
  ({ width, height, data, bounds });

function cases(width: number, height: number): Array<[string, Float32Array]> {
  const make = (fill: (data: Float32Array) => void) => { const data = new Float32Array(width * height); fill(data); return data; };
  return [
    ['empty', make(() => {})],
    ['full', make((d) => d.fill(1))],
    ['near-full (one protected pixel, last)', make((d) => { d.fill(1); d[d.length - 1] = 0; })],
    ['near-full (one protected pixel, middle)', make((d) => { d.fill(1); d[(height >> 1) * width + (width >> 1) + 1] = 0; })],
    ['1 px horizontal line', make((d) => d.fill(1, 7 * width, 8 * width))],
    ['1 px vertical line', make((d) => { for (let y = 0; y < height; y += 1) d[y * width + 5] = 1; })],
    ['3x3 square at the far corner', make((d) => { for (let y = height - 3; y < height; y += 1) d.fill(1, y * width + width - 3, (y + 1) * width); })],
    ['one pixel just over 0.5/255', make((d) => { d[(height >> 1) * width + 3] = 0.5 / 255 + 1e-6; })],
    ['one pixel just under 0.5/255', make((d) => { d[(height >> 1) * width + 3] = 0.5 / 255 - 1e-6; })],
    ['full but one just under 0.5/255', make((d) => { d.fill(1); d[width + 1] = 0.0019; })],
    ['ordinary marquee', make((d) => { for (let y = height >> 2; y < (3 * height) >> 2; y += 1) d.fill(1, y * width + (width >> 3), y * width + (width >> 1)); })],
    ['feathered marquee', make((d) => { for (let i = 0; i < d.length; i += 1) d[i] = Math.max(0, Math.min(1, ((i % width) - width * 0.3) / 40)); })],
  ];
}

describe('selectionCoverageV1', () => {
  it('decides covers-nothing, covers-everything and partial as the exact per-pixel count does', () => {
    for (const [width, height] of [[37, 23], [640, 480], [1500, 1001]] as const) {
      for (const [name, data] of cases(width, height)) {
        expect({ name, width, ...selectionCoverageV1(selectionOf(width, height, data), width, height) })
          .toEqual({ name, width, ...exactDecision(data) });
      }
    }
  });

  it('stays exact when the selection bounds are stale', () => {
    const width = 900, height = 700;
    for (const [name, data] of cases(width, height)) {
      const coverage = selectionCoverageV1(selectionOf(width, height, data, { x: 400, y: 300, w: 2, h: 2 }), width, height);
      expect({ name, ...coverage }).toEqual({ name, ...exactDecision(data) });
    }
  });

  it('is null for a selection that is not the photo size', () => {
    expect(selectionCoverageV1(selectionOf(10, 10, new Float32Array(100)), 10, 11)).toBeNull();
  });

  it('reads at most about 1 MP of a 24 MP marquee, lasso or wand selection on release', () => {
    const width = 6000, height = 4000;
    const data = new Float32Array(width * height);
    for (let y = 1200; y < 2800; y += 1) data.fill(1, y * width + 1200, y * width + 3600);
    const stats = { sampled: 0, scanned: 0 };
    expect(selectionCoverageV1(selectionOf(width, height, data), width, height, stats)).toEqual({ edited: true, protected: true });
    expect(stats.scanned).toBe(0);
    expect(stats.sampled).toBeGreaterThan(0);
    expect(stats.sampled).toBeLessThanOrEqual(1 << 20);
  });

  it('settles a tiny selection with an exact scan that starts at its bounds', () => {
    const width = 6000, height = 4000;
    const data = new Float32Array(width * height);
    // Off the sample grid (step 5, offset 2 at 24 MP), so the sample misses it and the exact scan must find it.
    for (let y = 3003; y < 3006; y += 1) data.fill(1, y * width + 5003, y * width + 5006);
    const stats = { sampled: 0, scanned: 0 };
    expect(selectionCoverageV1(selectionOf(width, height, data), width, height, stats)).toEqual({ edited: true, protected: true });
    expect(stats.sampled).toBe(800 * 1200); // the whole grid: the sample never saw the square
    expect(stats.scanned).toBe(1);
  });
});
