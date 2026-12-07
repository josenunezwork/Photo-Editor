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

describe('OpExecutor effect-stack cleanup', () => {
  type ApplyEffects = (
    this: unknown,
    source: { label: string },
    effects: unknown[],
    width: number,
    height: number,
    selectionClip?: unknown,
  ) => unknown;
  const applyEffects = (OpExecutor.prototype as unknown as { applyEffects: ApplyEffects }).applyEffects;
  const node = (id: string, opacity = 1) => ({ id, type: 'invert', enabled: true, opacity, params: {} });
  const fault = () => { throw new Error('simulated GPU draw failure'); };

  it('releases the previous node result when a later node faults', () => {
    const first: FramebufferStub = { texture: { label: 'first' } };
    const release = vi.fn();
    const executor = {
      pool: { release },
      activeEffectInputContext: null,
      applyNode: vi.fn().mockReturnValueOnce(first).mockImplementationOnce(fault),
    };

    expect(() => applyEffects.call(executor, { label: 'source' }, [node('a'), node('b')], 4, 4)).toThrow('simulated GPU draw failure');
    expect(release.mock.calls).toEqual([[first]]);
  });

  it('releases the node result when its fade or selection clip faults', () => {
    const adjusted: FramebufferStub = { texture: { label: 'adjusted' } };
    const faded: FramebufferStub = { texture: { label: 'faded' } };
    const fadeRelease = vi.fn();
    const fading = {
      pool: { release: fadeRelease },
      activeEffectInputContext: null,
      applyNode: vi.fn(() => adjusted),
      mixTextures: vi.fn(fault),
    };
    expect(() => applyEffects.call(fading, { label: 'source' }, [node('a', 0.5)], 4, 4)).toThrow('simulated GPU draw failure');
    expect(fadeRelease.mock.calls).toEqual([[adjusted]]);

    const clipRelease = vi.fn();
    const clipping = {
      pool: { release: clipRelease },
      activeEffectInputContext: null,
      applyNode: vi.fn(() => adjusted),
      mixTextures: vi.fn(() => faded),
      applySelectionClip: vi.fn(fault),
    };
    expect(() => applyEffects.call(clipping, { label: 'source' }, [node('a', 0.5)], 4, 4, { mask: {} })).toThrow('simulated GPU draw failure');
    expect(clipRelease.mock.calls).toEqual([[adjusted], [faded]]);
  });
});
