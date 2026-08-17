import { describe, expect, it } from 'vitest';

import { findSpotHealSource } from './spotHeal';

function image(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const rgba = fill(x, y);
    data.set(rgba, (y * width + x) * 4);
  }
  return { width, height, data };
}

describe('findSpotHealSource', () => {
  it('chooses a deterministic non-overlapping source from the closest suitable ring', () => {
    const pixels = image(25, 25, (x, y) => [x * 4, y * 4, (x + y) * 2, 255]);
    const first = findSpotHealSource(pixels, { x: 12, y: 12 }, { radius: 3 });
    const second = findSpotHealSource(pixels, { x: 12, y: 12 }, { radius: 3 });
    expect(first).toEqual(second);
    expect(first).not.toBeNull();
    expect(Math.max(Math.abs(first!.x - 12), Math.abs(first!.y - 12))).toBeGreaterThan(4);
  });

  it('refuses target points whose comparison ring does not fit the drawable', () => {
    const pixels = image(8, 8, () => [100, 100, 100, 255]);
    expect(findSpotHealSource(pixels, { x: 0, y: 0 }, { radius: 3 })).toBeNull();
  });

  it('rejects transparent candidate sources', () => {
    const pixels = image(20, 20, (x, y) => [120, 120, 120, x > 11 ? 0 : 255]);
    const result = findSpotHealSource(pixels, { x: 8, y: 10 }, { radius: 2, maxSearchRadius: 8 });
    expect(result).not.toBeNull();
    expect(result!.x).toBeLessThanOrEqual(11);
  });
});
