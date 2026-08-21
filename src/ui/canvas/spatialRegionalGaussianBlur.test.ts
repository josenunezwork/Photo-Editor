import { describe, expect, it, vi } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { sourceToDocumentPoint } from '@/lib/layerTransform';
import { Compositor } from '@/engine/Compositor';
import { OpExecutor } from '@/engine/ops/executor';
import { regionalGaussianBlurMixFragmentShader } from '@/engine/shaders/ops/regionalGaussianBlur';
import { createCanvasActionOutcome } from './CanvasActionsContext';
import {
  commitSpatialRegionalGaussianBlurResourceTransaction,
  regionalGaussianBlurCoverageAtSourcePixel,
  regionalGaussianBlurMaskCoordinatesAtSourcePixel,
  regionalGaussianBlurMaskOverlapsSource,
  regionalGaussianBlurOutsideMaskBytesMatch,
  regionalGaussianBlurSourceFitsBound,
  validateRegionalGaussianBlurMask,
  SpatialRegionalGaussianBlurIntegrityError,
  parseSpatialRegionalGaussianBlurApprovedRequest,
} from './spatialRegionalGaussianBlur';
import type { SpatialRegionalGaussianBlurRequestSnapshot } from './spatialRegionalGaussianBlur';

const lease = Object.freeze({ documentId: 'document-1', assertActive: () => undefined });
function request(alpha8: Uint8Array, width: number, height: number): SpatialRegionalGaussianBlurRequestSnapshot {
  return { alpha8, width, height, expectedDocumentId: 'document-1', expectedDocumentRevision: 7, activeRasterLayerId: 'layer-1', lease };
}
function pixels(width: number, height: number, data = Uint8Array.from({ length: width * height * 4 }, (_v, i) => i + 3)) {
  return { width, height, data };
}
function approvedRequest(overrides: Record<string, unknown> = {}) {
  return { alpha8: Uint8Array.of(0, 255, 0, 0), width: 2, height: 2, expectedDocumentId: 'document-1', expectedDocumentRevision: 7, activeRasterLayerId: 'layer-1', lease, approvedMaskAuthority: { capability: {}, context: { project: {}, document: {}, generation: 1, revision: 2, targetDigest: 'a'.repeat(64), sourceDigest: 'b'.repeat(64), previewDigest: 'c'.repeat(64), acceptedProvenanceDigest: 'd'.repeat(64) }, hashMask: async () => 'a'.repeat(64) }, ...overrides };
}

describe('reviewed Regional Blur canvas safety', () => {
  it('strictly detaches the approved eight-key request without invoking hostile fields', () => {
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(approvedRequest())).not.toBeNull();
    const accessor = approvedRequest(); Object.defineProperty(accessor, 'alpha8', { enumerable: true, get: () => { throw new Error('read'); } });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(accessor)).toBeNull();
    expect(parseSpatialRegionalGaussianBlurApprovedRequest({ ...approvedRequest(), extra: true })).toBeNull();
    // Polarity is not a request-level input; only consumed V2 capability state
    // may select the internal complement branch in CanvasView.
    expect(parseSpatialRegionalGaussianBlurApprovedRequest({ ...approvedRequest(), invertStoredMask: true })).toBeNull();
    const missing = approvedRequest(); delete (missing as { approvedMaskAuthority?: unknown }).approvedMaskAuthority;
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(missing)).toBeNull();
    let reads = 0;
    const proxy = new Proxy(approvedRequest(), { getOwnPropertyDescriptor() { reads += 1; throw new Error('stateful proxy'); }, get() { throw new Error('must not get'); } });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(proxy)).toBeNull();
    expect(reads).toBeGreaterThan(0);
    const nestedGetter = approvedRequest(); Object.defineProperty((nestedGetter.approvedMaskAuthority as { context: unknown }), 'context', { enumerable: true, get: () => { throw new Error('nested'); } });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(nestedGetter)).toBeNull();
    const nestedContextGetter = approvedRequest(); Object.defineProperty((nestedContextGetter.approvedMaskAuthority as { context: object }).context, 'revision', { enumerable: true, get: () => 2 });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(nestedContextGetter)).toBeNull();
    const malformedContext = approvedRequest({ approvedMaskAuthority: { capability: {}, context: null, hashMask: async () => 'a'.repeat(64) } });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(malformedContext)).toBeNull();
  });
  it('rejects oversized or malformed source metadata before a caller can read back pixels', () => {
    let readbacks = 0;
    const readLayerPixelsSrgb = () => { readbacks += 1; return pixels(1, 1); };
    const run = (width: unknown, height: unknown) => {
      if (!regionalGaussianBlurSourceFitsBound(width, height)) return null;
      return readLayerPixelsSrgb();
    };
    expect(run(12_582_913, 1)).toBeNull();
    expect(run(1, 12_582_913)).toBeNull();
    expect(run(Number.MAX_SAFE_INTEGER, 2)).toBeNull();
    expect(readbacks).toBe(0);
    expect(run(4032, 3024)).not.toBeNull();
    expect(run(4096, 3072)).not.toBeNull();
    expect(run(4608, 3456)).toBeNull();
    expect(readbacks).toBe(2);
    expect(run(2, 2)).not.toBeNull();
    expect(readbacks).toBe(3);
  });

  it('cannot assimilate a polluted inherited then for every reviewed async outcome boundary', async () => {
    const inheritedThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    let thenCalls = 0;
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      value: (resolve: (value: unknown) => void) => { thenCalls += 1; resolve({ status: 'substituted' }); },
    });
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
      expect(thenCalls).toBe(0);
    } finally {
      if (inheritedThen) Object.defineProperty(Object.prototype, 'then', inheritedThen);
      else delete (Object.prototype as { then?: unknown }).then;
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

  it('maps source centres through identity, offset, rotation, and non-uniform scale', () => {
    const cases = [
      createRasterLayer({ id: 'layer-1', name: 'Identity', width: 3, height: 2 }),
      createRasterLayer({ id: 'layer-1', name: 'Offset scale', width: 6, height: 3, sourceSize: { w: 3, h: 2 }, offset: { x: 2, y: 1 } }),
      createRasterLayer({ id: 'layer-1', name: 'Rotate', width: 3, height: 2, offset: { x: 3, y: 3 }, rotation: Math.PI / 2 }),
    ];
    for (const layer of cases) {
      const alpha8 = new Uint8Array(12 * 12);
      const mapped = sourceToDocumentPoint(layer, { x: 1.5, y: 0.5 });
      alpha8[Math.floor(mapped.y) * 12 + Math.floor(mapped.x)] = 223;
      expect(regionalGaussianBlurCoverageAtSourcePixel(layer, request(alpha8, 12, 12), 1, 0)).toBe(223);
    }
  });

  it('keeps asymmetric top-down reviewed mask authority in parity with the shader texture coordinate', () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Top down', width: 2, height: 2 });
    const reviewed = request(Uint8Array.from([11, 22, 33, 44]), 2, 2);
    expect(regionalGaussianBlurMaskCoordinatesAtSourcePixel(layer, reviewed, 0, 0)).toEqual({ documentX: 0, documentY: 0, textureX: 0, textureY: 0 });
    expect(regionalGaussianBlurMaskCoordinatesAtSourcePixel(layer, reviewed, 0, 1)).toEqual({ documentX: 0, documentY: 1, textureX: 0, textureY: 1 });
    // CPU authority is top-down (11 then 33); shader converts only the GL
    // texel address, never the underlying selected source centre.
    expect(regionalGaussianBlurCoverageAtSourcePixel(layer, reviewed, 0, 0)).toBe(11);
    expect(regionalGaussianBlurCoverageAtSourcePixel(layer, reviewed, 0, 1)).toBe(33);
  });

  it('rejects full or over-budget reviewed footprint and requires an overlap before GPU work', () => {
    expect(validateRegionalGaussianBlurMask(request(Uint8Array.from([255, 255, 255, 255]), 2, 2))).toMatchObject({ ok: false, reason: expect.stringContaining('entire') });
    expect(validateRegionalGaussianBlurMask(request(Uint8Array.from([1, 1, 1, 0]), 2, 2))).toMatchObject({ ok: false, reason: expect.stringContaining('too much') });
    expect(validateRegionalGaussianBlurMask(request(Uint8Array.from([1, 0, 0, 0]), 2, 2))).toMatchObject({ ok: true, selectedPixels: 1 });
    const outside = createRasterLayer({ id: 'layer-1', name: 'Outside', width: 2, height: 2, offset: { x: 20, y: 20 } });
    expect(regionalGaussianBlurMaskOverlapsSource(outside, 2, 2, request(Uint8Array.from([1, 0, 0, 0]), 2, 2))).toBe(false);
  });

  it('uses allocation-free numeric stepping for a large no-overlap scan while preserving transformed overlap parity', () => {
    const transformed = createRasterLayer({
      id: 'layer-1', name: 'Transformed', width: 8, height: 3, sourceSize: { w: 4, h: 6 }, offset: { x: 3, y: 2 }, rotation: Math.PI / 3,
    });
    const alpha8 = new Uint8Array(24 * 24);
    const point = sourceToDocumentPoint(transformed, { x: 2.5, y: 4.5 });
    alpha8[Math.floor(point.y) * 24 + Math.floor(point.x)] = 1;
    expect(regionalGaussianBlurMaskOverlapsSource(transformed, 4, 6, request(alpha8, 24, 24))).toBe(true);

    const noOverlap = createRasterLayer({ id: 'layer-1', name: 'Large outside', width: 2048, height: 2048, offset: { x: 10_000, y: 10_000 } });
    const start = performance.now();
    expect(regionalGaussianBlurMaskOverlapsSource(noOverlap, 2048, 2048, request(Uint8Array.of(1), 1, 1))).toBe(false);
    expect(performance.now() - start).toBeLessThan(1_500);

  });

  it('proves zero coverage bytes exact while allowing partial alpha pixels to be GPU mixed', () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 2, height: 1 });
    const original = pixels(2, 1, Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80]));
    const actual = pixels(2, 1, Uint8Array.from([10, 20, 30, 40, 90, 91, 92, 93]));
    expect(regionalGaussianBlurOutsideMaskBytesMatch(layer, original, actual, request(Uint8Array.from([0, 128]), 2, 1))).toBe(true);
    expect(regionalGaussianBlurOutsideMaskBytesMatch(layer, original, actual, request(Uint8Array.from([0, 0]), 2, 1))).toBe(false);
  });

  it('requires exact rollback proof after a post-upload fault', () => {
    const original = pixels(1, 1, Uint8Array.from([1, 2, 3, 4]));
    const expected = pixels(1, 1, Uint8Array.from([4, 3, 2, 1]));
    expect(() => commitSpatialRegionalGaussianBlurResourceTransaction({
      backupId: 'before', finalId: 'after', layerId: 'layer', original, expected,
      copyLayer: () => true, upload: () => undefined, readback: () => null,
      restoreLayer: () => true, disposeBackup: () => undefined, commit: () => undefined,
    })).toThrow(SpatialRegionalGaussianBlurIntegrityError);
  });

});
