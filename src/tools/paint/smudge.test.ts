import { describe, expect, it } from 'vitest';

import { applySmudgeDab, beginSmudgeStroke } from './smudge';

const geometry = {
  offset: { x: 0, y: 0 },
  rotation: 0,
  size: { w: 3, h: 1 },
  sourceSize: { w: 3, h: 1 },
};

describe('Smudge paint', () => {
  it('persists the pickup buffer and compounds successive dabs', () => {
    const pixels = new Uint8Array([
      255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255,
    ]);
    const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, geometry, { x: 0.5, y: 0.5, pressure: 1 }, options, null);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
    expect(stroke.pixels.slice(4, 8)).toEqual(new Uint8Array([255, 0, 0, 255]));
    applySmudgeDab(stroke, { x: 2.5, y: 0.5, pressure: 1 }, options);
    expect(stroke.pixels.slice(8, 12)).toEqual(new Uint8Array([255, 0, 0, 255]));
  });

  it('rate zero picks up current pixels and a zero selection clips the dab', () => {
    const pixels = new Uint8Array([10, 20, 30, 255, 200, 210, 220, 255, 1, 2, 3, 255]);
    const selection = { id: 'selection', width: 3, height: 1, data: new Float32Array([1, 0, 1]), bounds: { x: 0, y: 0, w: 3, h: 1 }, feather: 0 };
    const options = { size: 1, hardness: 100, spacing: 100, rate: 0 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, geometry, { x: 0.5, y: 0.5, pressure: 1 }, options, selection);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, { ...options, rate: 100 });
    expect(stroke.pixels.slice(4, 8)).toEqual(pixels.slice(4, 8));
  });
});
