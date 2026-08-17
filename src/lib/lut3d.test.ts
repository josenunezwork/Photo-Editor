import { describe, expect, it } from 'vitest';

import { createLutAsset } from '@/model/LutAsset';
import { sampleLut3d } from './lut3d';

describe('3D LUT CPU oracle', () => {
  it('preserves every linear RGB value through a 2³ identity cube', async () => {
    const data = new Float32Array(24);
    for (let b = 0; b < 2; b += 1) for (let g = 0; g < 2; g += 1) for (let r = 0; r < 2; r += 1) {
      const offset = ((b * 2 + g) * 2 + r) * 3;
      data.set([r, g, b], offset);
    }
    const asset = await createLutAsset('identity', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data });
    expect(sampleLut3d(asset, [0.2, 0.4, 0.8])).toEqual([0.2, 0.4, 0.8]);
  });
});
