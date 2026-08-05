import { describe, expect, it } from 'vitest';

import { decodeTipFromImageData, followDirectionAngle, getStarterBrushTips, rotateUV, sampleTip, type BrushTip } from './brushTip';

describe('brush tip decoding', () => {
  it('converts grayscale luminance and alpha to GIMP-style coverage', () => {
    const tip = decodeTipFromImageData({
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([
        0, 0, 0, 255,
        255, 255, 255, 255,
        0, 0, 0, 128,
      ]),
    }, { id: 'test', name: 'Test' });
    expect(tip.mask[0]).toBe(1);
    expect(tip.mask[1]).toBe(0);
    expect(tip.mask[2]).toBeCloseTo(128 / 255, 7);
  });

  it('downscales proportionally to the configured cap', () => {
    const tip = decodeTipFromImageData({ width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) }, { id: 'test', name: 'Test', maxEdge: 4 });
    expect([tip.width, tip.height]).toEqual([4, 2]);
  });

  it('rejects source images over 4096 pixels on either edge', () => {
    expect(() => decodeTipFromImageData({ width: 4097, height: 1, data: new Uint8ClampedArray(4097 * 4) }, { id: 'test', name: 'Test' })).toThrow('4096 × 4096');
  });
});

describe('brush tip sampling and rotation', () => {
  const tip: BrushTip = { id: 'sample', name: 'Sample', width: 2, height: 2, mask: new Float32Array([0, 1, 1, 0]) };

  it('bilinearly samples corners, center, and transparent outside edges', () => {
    expect(sampleTip(tip, 0, 0)).toBe(0);
    expect(sampleTip(tip, 1, 0)).toBe(1);
    expect(sampleTip(tip, 0.5, 0.5)).toBeCloseTo(0.5, 7);
    expect(sampleTip(tip, -0.01, 0.5)).toBe(0);
  });

  it('rotates UV coordinates around the center', () => {
    expect(rotateUV(1, 0.5, Math.PI / 2)[0]).toBeCloseTo(0.5, 7);
    expect(rotateUV(1, 0.5, Math.PI / 2)[1]).toBeCloseTo(1, 7);
  });

  it('derives a stable follow-direction angle', () => {
    expect(followDirectionAngle(0, 1)).toBeCloseTo(Math.PI / 2, 7);
    expect(followDirectionAngle(-1, 0)).toBeCloseTo(Math.PI, 7);
    expect(followDirectionAngle(0, 0)).toBe(0);
  });
});

describe('starter brush tips', () => {
  it('are deterministic across calls and contain useful coverage', () => {
    const first = getStarterBrushTips();
    const second = getStarterBrushTips();
    expect(first).toHaveLength(4);
    expect(second).toBe(first);
    expect(first.map((tip) => [tip.id, tip.mask[4096], tip.mask[8191]])).toEqual(second.map((tip) => [tip.id, tip.mask[4096], tip.mask[8191]]));
    expect(first.every((tip) => tip.mask.some((value) => value > 0))).toBe(true);
  });
});
