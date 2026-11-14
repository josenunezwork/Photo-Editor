import { describe, expect, it } from 'vitest';
import { createCreativePartnerTileCoverageV1 } from './tileCoverage';

describe('complete bounded native tile coverage', () => {
  it('covers partial edges once with explicit lower-left readback coordinates', () => {
    const coverage = createCreativePartnerTileCoverageV1(257, 259)!;
    const rectangles = [];
    while (coverage.next()) { const tile = coverage.next()!; rectangles.push(tile); expect(coverage.accept(tile)).toBe(true); }
    expect(rectangles).toEqual([
      { index: 0, x: 0, y: 0, width: 256, height: 256, glY: 3 },
      { index: 1, x: 256, y: 0, width: 1, height: 256, glY: 3 },
      { index: 2, x: 0, y: 256, width: 256, height: 3, glY: 0 },
      { index: 3, x: 256, y: 256, width: 1, height: 3, glY: 0 },
    ]);
    expect(coverage.examinedPixels()).toBe(257 * 259); expect(coverage.complete()).toBe(true);
    expect(coverage.accept(rectangles[0])).toBe(false); expect(coverage.complete()).toBe(false);
  });
  it('fails closed on repeats, missing tiles, altered placement and accessors', () => {
    const partial = createCreativePartnerTileCoverageV1(257, 259)!;
    const tile = partial.next()!; expect(partial.accept(tile)).toBe(true); expect(partial.complete()).toBe(false);
    expect(partial.accept(tile)).toBe(false); expect(partial.next()).toBeNull();
    for (const value of [{ ...tile, glY: 0 }, { ...tile, extra: 1 }, { ...tile, get x() { throw new Error('getter'); } }]) {
      const coverage = createCreativePartnerTileCoverageV1(257, 259)!;
      expect(coverage.accept(value)).toBe(false); expect(coverage.complete()).toBe(false);
    }
  });
  it('admits bounded extents without allocating a list or qualifying a device', () => {
    expect(createCreativePartnerTileCoverageV1(6000, 4000)?.tileCount).toBe(384);
    for (const [width, height] of [[0, 1], [1.1, 3], [6001, 4000], [65537, 1], [Infinity, 1]]) expect(createCreativePartnerTileCoverageV1(width!, height!)).toBeNull();
  });
});

it('keeps legacy extent limits while a trusted local stream covers a phone photograph', () => {
  expect(createCreativePartnerTileCoverageV1(8064, 6048)).toBeNull();
  const coverage = createCreativePartnerTileCoverageV1(8064, 6048, 8064 * 6048)!;
  while (coverage.next()) expect(coverage.accept(coverage.next())).toBe(true);
  expect(coverage.complete()).toBe(true);
  expect(coverage.examinedPixels()).toBe(8064 * 6048);
});
