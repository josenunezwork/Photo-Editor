import { describe, expect, it } from 'vitest';
import { regionComplementMaskV1, regionMaskSupportV1, regionRectangleMaskV1, regionRingMaskV1 } from './regionMaskAlgebra';

describe('detached region geometry and support', () => {
  it('uses top-left document space and preserves fractional rectangle coverage', () => {
    const mask = regionRectangleMaskV1({ x: 0.5, y: 0, w: 1, h: 1 }, 3, 2)!;
    expect([...mask]).toEqual([128, 128, 0, 0, 0, 0]);
    expect(regionMaskSupportV1(mask)).toEqual({ edited: 2, protected: 4, feathered: 2 });
  });
  it('agrees on ring and rectangle for the same hard-edged geometry', () => {
    expect(regionRingMaskV1([{ x: 1, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 1, y: 2 }], 4, 3))
      .toEqual(regionRectangleMaskV1({ x: 1, y: 0, w: 2, h: 2 }, 4, 3));
  });
  it('refuses oversized, nonfinite, empty and out-of-grid geometry before rasterization', () => {
    expect(regionRectangleMaskV1({ x: 0, y: 0, w: 1, h: 1 }, 3001, 1000)).toBeNull();
    for (const rect of [{ x: NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: 2, y: 0, w: 2, h: 1 }]) {
      expect(regionRectangleMaskV1(rect, 3, 3)).toBeNull();
    }
    expect(regionRingMaskV1([{ x: 0, y: 0 }, { x: 1, y: 1 }], 3, 3)).toBeNull();
  });
  it('inverts canonical protection once with exact endpoints and no caller mutation', () => {
    const mask = new Uint8Array([0, 1, 127, 128, 254, 255]);
    expect([...regionComplementMaskV1(mask)]).toEqual([255, 254, 128, 127, 1, 0]);
    expect(regionComplementMaskV1(regionComplementMaskV1(mask))).toEqual(mask);
    expect([...mask]).toEqual([0, 1, 127, 128, 254, 255]);
  });
});
