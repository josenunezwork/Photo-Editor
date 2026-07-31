import { describe, expect, it, vi } from 'vitest';

import { OpExecutor } from './executor';

type FramebufferStub = { texture: { label: string } };

describe('OpExecutor Gaussian pyramid cleanup', () => {
  it('releases every acquired intermediate when an upsample faults', () => {
    const downA: FramebufferStub = { texture: { label: 'down-a' } };
    const downB: FramebufferStub = { texture: { label: 'down-b' } };
    const blurred: FramebufferStub = { texture: { label: 'blurred' } };
    const release = vi.fn();
    const executor = {
      pool: { release },
      applyDownsample: vi.fn()
        .mockReturnValueOnce(downA)
        .mockReturnValueOnce(downB),
      applyGaussianBlurDirect: vi.fn(() => blurred),
      applyUpsample: vi.fn(() => {
        throw new Error('simulated GPU draw failure');
      }),
    };
    const pyramid = (OpExecutor.prototype as unknown as {
      applyGaussianBlurPyramid(this: typeof executor, source: { label: string }, plan: unknown): FramebufferStub;
    }).applyGaussianBlurPyramid;

    expect(() => pyramid.call(executor, { label: 'source' }, {
      levels: 2,
      dims: [
        { width: 16, height: 16 },
        { width: 8, height: 8 },
        { width: 4, height: 4 },
      ],
      residualSigmaX: 20,
      residualSigmaY: 20,
    })).toThrow('simulated GPU draw failure');

    expect(release).toHaveBeenCalledTimes(3);
    expect(release).toHaveBeenCalledWith(downA);
    expect(release).toHaveBeenCalledWith(downB);
    expect(release).toHaveBeenCalledWith(blurred);
  });
});
