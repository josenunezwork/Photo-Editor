import { describe, expect, it } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';

import { keepTileCoverage } from './keepCoverage';

const tile = (storage: RawTextureTileSnapshot['storage'], data: RawTextureTileSnapshot['data']): RawTextureTileSnapshot => ({
  role: 'layer' as RawTextureTileSnapshot['role'], storage, x: 0, y: 0, width: data.length / 4, height: 1, glY: 0, data,
});
const alphas = (data: RawTextureTileSnapshot['data']) => Array.from(data).filter((_, i) => i % 4 === 3);

describe('keepTileCoverage', () => {
  // Pixels: solid, half-covered edge, empty, and a covered pixel the tool emptied (Smudge pulling in the surroundings).
  const cases = [
    ['rgba16f-half', new Uint16Array([0x3c00, 0x3800, 0x3400, 0x3c00, 0x3c00, 0x3c00, 0x3c00, 0x3801, 0x1111, 0x2222, 0x3333, 0, 0x3a00, 0x3a00, 0x3a00, 0x2e66]),
      new Uint16Array([0x3000, 0x3000, 0x3000, 0x3a00, 0x3500, 0x3500, 0x3500, 0x3c00, 0x3c00, 0, 0, 0x3555, 0, 0, 0, 0x8000])],
    ['rgba8', new Uint8Array([255, 128, 64, 255, 200, 200, 200, 129, 1, 2, 3, 0, 90, 90, 90, 31]),
      new Uint8Array([10, 20, 30, 140, 50, 50, 50, 255, 9, 9, 9, 77, 0, 0, 0, 0])],
  ] as const;

  it.each(cases)('keeps %s coverage to the last bit and the tool’s color where it painted', (storage, before, after) => {
    const kept = keepTileCoverage(tile(storage, before), tile(storage, after))!;
    expect(alphas(kept.data)).toEqual(alphas(before));
    expect(Array.from(kept.data.slice(0, 3))).toEqual(Array.from(after.slice(0, 3)));
    expect(Array.from(kept.data.slice(4, 7))).toEqual(Array.from(after.slice(4, 7)));
    // Empty before, or emptied by the tool: the old pixel stays whole, so no black creeps in.
    expect(Array.from(kept.data.slice(8))).toEqual(Array.from(before.slice(8)));
  });

  it('changes nothing when the tool kept the coverage', () => {
    const before = new Uint16Array([0x3c00, 0, 0, 0x3800]);
    expect(keepTileCoverage(tile('rgba16f-half', before), tile('rgba16f-half', new Uint16Array([0, 0x3c00, 0, 0x3800])))?.data)
      .toBeUndefined();
  });
});
