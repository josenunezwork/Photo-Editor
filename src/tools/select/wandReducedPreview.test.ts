import { describe, expect, it } from 'vitest';

import { computeReducedWandPreview } from './wandReducedPreview';
import { rasterizeRectangle } from '@/model/Selection';

const options = { antialias: false, contiguous: true, criterion: 'composite', diagonal: false, threshold: 10 } as const;

describe('a reduced preview clipped to a selection', () => {
  const pixels = { width: 200, height: 100, data: new Uint8ClampedArray(200 * 100 * 4).fill(255) };
  const clip = rasterizeRectangle({ x: 40, y: 20, w: 60, h: 40 }, { width: 200, height: 100, antialias: false });

  it('stops at the selection', () => {
    const open = computeReducedWandPreview(pixels, 50, 30, options, null, 0, 50);
    const clipped = computeReducedWandPreview(pixels, 50, 30, options, null, 0, 50, clip);
    expect(open?.bounds).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(clipped?.bounds).toEqual({ x: 40, y: 20, w: 60, h: 40 });
  });

  it('has no outline when the selection misses the area', () => {
    const nothing = { ...clip, data: new Float32Array(clip.data.length), bounds: null };
    expect(computeReducedWandPreview(pixels, 50, 30, options, null, 0, 50, nothing)?.bounds ?? null).toBeNull();
  });
});
