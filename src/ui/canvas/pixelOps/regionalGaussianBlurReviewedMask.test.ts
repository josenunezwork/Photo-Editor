import { describe, expect, it, vi } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { Compositor } from '@/engine/Compositor';
import { OpExecutor } from '@/engine/ops/executor';
import { regionalGaussianBlurMixFragmentShader } from '@/engine/shaders/ops/regionalGaussianBlur';
import { installPrototypePoison } from '@/test/prototypePoison';
import { createCanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';

describe('the blur inside a reviewed mask', () => {
  it('cannot assimilate a polluted inherited then for every reviewed async outcome boundary', async () => {
    const poison = installPrototypePoison();
    const contentAware = async () => createCanvasActionOutcome({ documentRevisionAfter: 1, documentRevisionBefore: 1, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
    const opaqueCover = async () => createCanvasActionOutcome({ documentRevisionAfter: 2, documentRevisionBefore: 2, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
    const regionalBlur = async () => createCanvasActionOutcome({ documentRevisionAfter: 3, documentRevisionBefore: 3, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
    try {
      for (const boundary of [contentAware, opaqueCover, regionalBlur]) {
        const outcome = await boundary();
        expect(outcome.status).toBe('no-op');
        expect(Object.getPrototypeOf(outcome)).toBeNull();
        expect(Object.isFrozen(outcome)).toBe(true);
      }
      expect(poison.productThenReads()).toHaveLength(0);
    } finally {
      poison.restore();
    }
  });

  it('releases every acquired blur framebuffer when a pass or fixed-mix program faults', () => {
    const direct = (OpExecutor.prototype as unknown as {
      applyGaussianBlurDirect: (source: unknown, width: number, height: number, sx: number, sy: number, premultiply: boolean, unpremultiply: boolean) => unknown;
    }).applyGaussianBlurDirect;
    const firstPass = { texture: { width: 2, height: 2 } };
    const directReleases: unknown[] = [];
    const directExecutor = {
      pool: { release: (value: unknown) => directReleases.push(value) },
      applyGaussianPass: (() => { let calls = 0; return () => { calls += 1; if (calls === 1) return firstPass; throw new Error('second pass fault'); }; })(),
      copyToTemp: () => { throw new Error('not reached'); },
    };
    expect(() => direct.call(directExecutor, {}, 2, 2, 8, 8, true, true)).toThrow('second pass fault');
    expect(directReleases).toEqual([firstPass]);

    const fixed = (OpExecutor.prototype as unknown as {
      applyFixedRegionalGaussianBlur: (source: { width: number; height: number }, mask: unknown, document: readonly [number, number], offset: readonly [number, number], size: readonly [number, number], rotation: number, invertStoredMask?: boolean) => unknown;
    }).applyFixedRegionalGaussianBlur;
    const blurred = { texture: {} };
    const target = { bind: () => undefined };
    const releases: unknown[] = [];
    const fixedExecutor = {
      applyGaussianBlurDirect: () => blurred,
      pool: { acquire: () => target, release: (value: unknown) => releases.push(value) },
      program: () => { throw new Error('program fault'); },
    };
    expect(() => fixed.call(fixedExecutor, { width: 2, height: 2 }, {}, [2, 2], [0, 0], [2, 2], 0)).toThrow('program fault');
    expect(releases).toEqual([target, blurred]);
  });

  it('runs the fixed sigma-8 premultiplied blur with exact reviewed-mask uniforms and releases only its intermediate', () => {
    const fixed = (OpExecutor.prototype as unknown as {
      applyFixedRegionalGaussianBlur: (source: { width: number; height: number; bind: (unit: number) => void }, mask: { bind: (unit: number) => void }, document: readonly [number, number], offset: readonly [number, number], size: readonly [number, number], rotation: number, invertStoredMask?: boolean) => unknown;
    }).applyFixedRegionalGaussianBlur;
    const source = { width: 7, height: 5, bind: vi.fn() };
    const mask = { bind: vi.fn() };
    const blurred = { texture: { bind: vi.fn() } };
    const target = { bind: vi.fn() };
    const setUniform = vi.fn();
    const drawFullscreen = vi.fn();
    const release = vi.fn();
    const executor = {
      applyGaussianBlurDirect: vi.fn(() => blurred),
      pool: { acquire: vi.fn(() => target), release },
      program: vi.fn(() => ({ use: vi.fn(), setUniform })),
      quad: { drawFullscreen },
    };

    expect(fixed.call(executor, source, mask, [13, 11], [2, 3], [9, 8], 0.25)).toBe(target);
    expect(executor.applyGaussianBlurDirect).toHaveBeenCalledWith(source, 7, 5, 8, 8, true, true);
    expect(executor.pool.acquire).toHaveBeenCalledWith(7, 5);
    expect(setUniform).toHaveBeenCalledWith('uMask', { kind: 'sampler2D', value: 2 });
    expect(setUniform).toHaveBeenCalledWith('uInvertMask', { kind: 'int', value: 0 });
    expect(setUniform).toHaveBeenCalledWith('uDocumentSize', [13, 11]);
    expect(setUniform).toHaveBeenCalledWith('uLayerOffset', [2, 3]);
    expect(setUniform).toHaveBeenCalledWith('uLayerSize', [9, 8]);
    expect(setUniform).toHaveBeenCalledWith('uLayerRotation', 0.25);
    expect(drawFullscreen).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(blurred);

    setUniform.mockClear();
    expect(fixed.call(executor, source, mask, [13, 11], [2, 3], [9, 8], 0.25, true)).toBe(target);
    expect(setUniform).toHaveBeenCalledWith('uInvertMask', { kind: 'int', value: 1 });
  });

  it('keeps the exported reviewed shader on direct mask coordinates and premultiplied linear mixing', () => {
    expect(regionalGaussianBlurMixFragmentShader).toContain('texelFetch(uMask, maskCoord, 0)');
    expect(regionalGaussianBlurMixFragmentShader).toContain('ivec2(floor(documentPoint))');
    expect(regionalGaussianBlurMixFragmentShader).toContain('(1.0 - vUv.y) * uSourceSize.y');
    expect(regionalGaussianBlurMixFragmentShader).toContain('original.rgb * original.a');
    expect(regionalGaussianBlurMixFragmentShader).toContain('blurred.rgb * blurred.a');
    expect(regionalGaussianBlurMixFragmentShader).not.toContain('int(uDocumentSize.y) - 1 - maskCoord.y');
  });

  it('uses one-byte unpack alignment for an odd-width reviewed mask and restores the caller alignment', () => {
    const gl = {
      CLAMP_TO_EDGE: 0x812f, NEAREST: 0x2600, R8: 0x8229, RED: 0x1903,
      TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
      UNPACK_ALIGNMENT: 0x0cf5, UNSIGNED_BYTE: 0x1401,
      activeTexture: vi.fn(), bindTexture: vi.fn(), createTexture: vi.fn(() => ({})),
      deleteTexture: vi.fn(), getParameter: vi.fn(() => 4), pixelStorei: vi.fn(),
      texImage2D: vi.fn(), texParameteri: vi.fn(),
    } as unknown as WebGL2RenderingContext;
    const source = { width: 3, height: 2 };
    const applyFixedRegionalGaussianBlur = vi.fn(() => ({ texture: {} }));
    const release = vi.fn();
    const compositor = Object.create(Compositor.prototype) as {
      gl: WebGL2RenderingContext;
      resources: { getTexture: (id: string) => typeof source };
      ops: { applyFixedRegionalGaussianBlur: typeof applyFixedRegionalGaussianBlur; release: typeof release };
      readTextureSrgb: ReturnType<typeof vi.fn>;
      regionalGaussianBlurReviewedMask: (layer: ReturnType<typeof createRasterLayer>, alpha8: Uint8Array, width: number, height: number, invertStoredMask?: boolean) => unknown;
    };
    Reflect.set(compositor, 'gl', gl);
    compositor.resources = { getTexture: vi.fn(() => source) };
    compositor.ops = { applyFixedRegionalGaussianBlur, release };
    compositor.readTextureSrgb = vi.fn(() => ({ width: 3, height: 2, data: new Uint8Array(24) }));
    const layer = createRasterLayer({ id: 'layer-1', name: 'Odd-width', width: 3, height: 2 });

    expect(compositor.regionalGaussianBlurReviewedMask(layer, Uint8Array.of(0, 1, 2, 3, 4, 5), 3, 2)).toEqual({ width: 3, height: 2, data: new Uint8Array(24) });
    expect(gl.pixelStorei).toHaveBeenNthCalledWith(1, gl.UNPACK_ALIGNMENT, 1);
    expect(gl.pixelStorei).toHaveBeenNthCalledWith(2, gl.UNPACK_ALIGNMENT, 4);
    expect(applyFixedRegionalGaussianBlur).toHaveBeenCalledWith(source, expect.objectContaining({ width: 3, height: 2, format: gl.RED, type: gl.UNSIGNED_BYTE }), [3, 2], [0, 0], [3, 2], 0);
    expect(release).toHaveBeenCalledOnce();
    applyFixedRegionalGaussianBlur.mockClear();
    compositor.regionalGaussianBlurReviewedMask(layer, Uint8Array.of(0, 1, 2, 3, 4, 5), 3, 2, true);
    expect(applyFixedRegionalGaussianBlur).toHaveBeenCalledWith(source, expect.anything(), [3, 2], [0, 0], [3, 2], 0, true);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
