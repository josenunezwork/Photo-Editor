import { describe, expect, it } from 'vitest';
import type { CropPair, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideCropChange, refuseHeldOut, refusalText } from './reviewRequestSize';

function flat(width: number, height: number, value: number): Raster {
  const data = new Uint8Array(width * height * 4).fill(value);
  return { width, height, data };
}

function set(raster: Raster, x: number, y: number, channel: number, value: number): Raster {
  const data = new Uint8Array(raster.data);
  data[(y * raster.width + x) * 4 + channel] = value;
  return { ...raster, data };
}

const cropAt = (x: number, y: number, size: number, reason: CropPair['reason'] = 'peak-change') =>
  ({ id: `c-${x}-${y}`, layerId: 'l1', reason, roi: { x, y, width: size, height: size } }) as unknown as CropPair;

describe('reviewRequestSize refusal diagnosis', () => {
  const before = flat(64, 64, 100);

  it('counts changed pixels outside non-control crops with their largest channel difference', () => {
    let after = set(before, 5, 5, 0, 130); // inside the crop
    after = set(after, 40, 40, 1, 101); // outside, level 1
    after = set(after, 50, 10, 2, 140); // outside a control crop only, level 40
    const result = outsideCropChange(before, after, [cropAt(0, 0, 16), cropAt(48, 8, 8, 'control')]);
    expect(result).toEqual({ pixels: 2, maxLevel: 40 });
  });

  it('reports zero for a change the crops contain', () => {
    expect(outsideCropChange(before, set(before, 3, 3, 0, 0), [cropAt(0, 0, 8)])).toEqual({ pixels: 0, maxLevel: 0 });
  });

  it('names each refusing condition', () => {
    expect(refusalText({ fired: true, uncovered: 0, outsideChangedPixels: 0, outsideMaxLevel: 0, nestedCrops: 0 })).toBe('fired');
    expect(refusalText({ fired: false, uncovered: 2, outsideChangedPixels: 12749, outsideMaxLevel: 165, nestedCrops: 0 }))
      .toBe('refused: uncovered=2 outside=12749px max=165');
  });

  it('refuses held-out paths', () => {
    expect(() => refuseHeldOut('/x/heldout/a.png')).toThrow(/held-out/);
  });
});
