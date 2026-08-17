import { describe, expect, it } from 'vitest';

import { createLutAsset, cloneLutAssets } from './LutAsset';

describe('document LUT assets', () => {
  it('uses a stable content digest and clones the binary payload', async () => {
    const cube = {
      title: 'Identity', size: 2,
      domainMin: [0, 0, 0] as const,
      domainMax: [1, 1, 1] as const,
      data: new Float32Array(24).fill(0.5),
    };
    const first = await createLutAsset('lut-a', cube);
    const second = await createLutAsset('lut-b', cube);
    expect(first.digest).toBe(second.digest);
    const copy = cloneLutAssets({ [first.id]: first });
    expect(copy[first.id]!.data).not.toBe(first.data);
    expect(copy[first.id]!.data).toEqual(first.data);
  });
});
