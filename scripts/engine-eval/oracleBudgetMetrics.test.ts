import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { compareTruth, gapRecovered, scoreTruth, visibleFailure } from './oracleBudgetMetrics';

const grid = { width: 5, height: 5 };
const roi = { x: 0, y: 0, ...grid };
function raster(defaultValue: number, overrides: Readonly<Record<number, number>> = {}): Raster {
  return { ...grid, data: Uint8Array.from({ length: 100 }, (_, i) =>
    i % 4 === 3 ? 255 : overrides[Math.floor(i / 4)] ?? defaultValue) };
}

describe('planted removal error budget', () => {
  const clean = raster(100);
  const ink = raster(0, { 12: 255 });
  const shadow = raster(0, { 12: 50, 13: 100 });
  const marked = raster(100, { 12: 200, 13: 60, 18: 98 });

  it('scores refusals, overlapping shadow, codec spill and a one-byte neighbour edit', () => {
    const refused = scoreTruth(clean, marked, marked, ink, shadow, roi);
    expect(refused).toMatchObject({
      ink: 100, shadow: 40, loss: 70, outsideChanged: 0, outsidePixels: 22, alphaChanged: 0,
    });
    expect(refused.ghost).toBeCloseTo(1, 12);
    const healed = scoreTruth(clean, marked, clean, ink, shadow, roi);
    expect(healed).toMatchObject({ ink: 0, shadow: 0, loss: 0, ghost: 0, outsideChanged: 0 });
    const collateral = raster(100);
    collateral.data[4 * 11] = 101;
    const damaged = scoreTruth(clean, marked, collateral, ink, shadow, roi);
    expect(damaged.outsideChanged).toBe(1);
    expect(compareTruth(healed, damaged)).toBeLessThan(0);
  });

  it('keeps bright and dark ghosts and signed ablations visible', () => {
    const inverted = raster(100, { 12: 0, 13: 140, 18: 102 });
    expect(scoreTruth(clean, marked, inverted, ink, shadow, roi).ghost).toBeCloseTo(1, 12);
    expect(visibleFailure(scoreTruth(clean, marked, raster(100, { 13: 94 }), ink, shadow, roi))).toBe(true);
    expect(gapRecovered(10, 5, 12)).toBe(-0.4);
    expect(gapRecovered(10, 5, 4)).toBe(1.2);
    expect(gapRecovered(10, 10, 4)).toBeNull();
  });
});
