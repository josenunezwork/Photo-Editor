import { describe, expect, it, vi, afterEach } from 'vitest';

import { Compositor } from './Compositor';
import { LayerStyleRenderer } from './LayerStyleRenderer';
import type { Texture } from './gl/texture';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createAdjustmentLayer } from '@/model/Layer';
import { discardStaleGlErrors, setGlPerCallErrorChecks } from './gl/glErrorPolicy';

function groupLayer(id: string, parentId: string | null, hasMask = false) {
  return {
    id, parentId, type: 'group', hasMask, visible: true, opacity: 1,
    blendMode: 'normal', clipToBelow: false, offset: { x: 0, y: 0 },
    size: { w: 10, h: 10 }, rotation: 0, effects: [], styles: [],
  };
}

const c = {
  ACTIVE_TEXTURE: 0x84e0, COLOR_ATTACHMENT0: 0x8ce0, CURRENT_PROGRAM: 0x8b8d,
  FLOAT: 0x1406, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
  FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0, RGBA: 0x1908, RGBA16F: 0x881a,
  RGBA8: 0x8058, SCISSOR_BOX: 0x0c10, SCISSOR_TEST: 0x0c11, TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, UNSIGNED_BYTE: 0x1401,
  VIEWPORT: 0x0ba2,
} as const;

function compositorGl() {
  let scissorEnabled = true;
  let scissor: [number, number, number, number] = [1, 0, 1, 1];
  let activeTexture = c.TEXTURE0 + 2;
  let framebuffer: WebGLFramebuffer | null = { label: 'caller-fbo' } as unknown as WebGLFramebuffer;
  let program: WebGLProgram | null = { label: 'caller-program' } as unknown as WebGLProgram;
  let viewport: [number, number, number, number] = [4, 5, 64, 48];
  const textureBindings = new Map<number, WebGLTexture | null>([
    [c.TEXTURE0, { label: 'texture-0' } as unknown as WebGLTexture],
    [c.TEXTURE0 + 2, { label: 'texture-2' } as unknown as WebGLTexture],
  ]);
  let attached: WebGLTexture | null = null;
  const gl = {
    ...c,
    activeTexture: vi.fn((unit: number) => { activeTexture = unit; }),
    bindFramebuffer: vi.fn((_target: number, next: WebGLFramebuffer | null) => { framebuffer = next; }),
    bindTexture: vi.fn((_target: number, next: WebGLTexture | null) => { textureBindings.set(activeTexture, next); }), checkFramebufferStatus: vi.fn(() => c.FRAMEBUFFER_COMPLETE),
    createFramebuffer: vi.fn(() => ({ label: 'fbo' }) as unknown as WebGLFramebuffer),
    deleteFramebuffer: vi.fn(), disable: vi.fn((cap: number) => { if (cap === c.SCISSOR_TEST) scissorEnabled = false; }),
    enable: vi.fn((cap: number) => { if (cap === c.SCISSOR_TEST) scissorEnabled = true; }),
    framebufferTexture2D: vi.fn((_a: number, _b: number, _d: number, texture: WebGLTexture | null) => { attached = texture; }),
    getError: vi.fn(() => c.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === c.ACTIVE_TEXTURE) return activeTexture;
      if (parameter === c.FRAMEBUFFER_BINDING) return framebuffer;
      if (parameter === c.CURRENT_PROGRAM) return program;
      if (parameter === c.TEXTURE_BINDING_2D) return textureBindings.get(activeTexture) ?? null;
      if (parameter === c.VIEWPORT) return new Int32Array(viewport);
      if (parameter === c.SCISSOR_BOX) return new Int32Array(scissor);
      return null;
    }),
    isContextLost: vi.fn(() => false), isEnabled: vi.fn((cap: number) => cap === c.SCISSOR_TEST && scissorEnabled),
    readPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, _format: number, _type: number, data: Float32Array) => {
      data.set(attached === source.handle ? [0.10001, 0, 0, 1] : [0.10002, 0, 0, 1]);
    }),
    scissor: vi.fn((x: number, y: number, w: number, h: number) => { scissor = [x, y, w, h]; }),
    useProgram: vi.fn((next: WebGLProgram | null) => { program = next; }), viewport: vi.fn((x: number, y: number, w: number, h: number) => { viewport = [x, y, w, h]; }),
  } as unknown as WebGL2RenderingContext;
  const source = texture('source');
  return {
    gl,
    source,
    state: () => ({ scissorEnabled, scissor }),
    snapshot: () => ({
      activeTexture,
      framebuffer,
      program,
      scissor: [...scissor],
      scissorEnabled,
      texture0: textureBindings.get(c.TEXTURE0),
      texture2: textureBindings.get(c.TEXTURE0 + 2),
      viewport: [...viewport],
    }),
  };
}

function texture(label: string): Texture {
  return {
    bind: vi.fn(), format: c.RGBA, handle: { label } as unknown as WebGLTexture,
    height: 1, internalFormat: c.RGBA16F, type: 0x140b, width: 1,
  } as unknown as Texture;
}

describe('Compositor GPU checked-copy guards', () => {
  it('disables inherited scissor for a full-frame copy and restores it after the draw', () => {
    const { gl, source, state } = compositorGl();
    const compositor = Object.create(Compositor.prototype) as { gl: WebGL2RenderingContext; copyProgram: { setUniform: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> }; quad: { drawFullscreen: ReturnType<typeof vi.fn> }; copyTexture: (a: Texture, b: Texture) => void };
    Reflect.set(compositor, 'gl', gl);
    compositor.copyProgram = { setUniform: vi.fn(), use: vi.fn() };
    compositor.quad = { drawFullscreen: vi.fn(() => expect(state().scissorEnabled).toBe(false)) };

    compositor.copyTexture(source, texture('destination'));

    expect(state()).toEqual({ scissorEnabled: true, scissor: [1, 0, 1, 1] });
  });

  it('rejects different native float carriers even when an sRGB8 thumbnail could quantize them together', () => {
    const { gl, source } = compositorGl();
    const compositor = Object.create(Compositor.prototype) as { gl: WebGL2RenderingContext; textureStorageMatches: (a: Texture, b: Texture) => boolean };
    Reflect.set(compositor, 'gl', gl);

    expect(compositor.textureStorageMatches(source, texture('destination'))).toBe(false);
  });

  it('restores every guarded caller binding after one-pixel provenance readbacks', () => {
    const { gl, source, snapshot } = compositorGl();
    const compositor = Object.create(Compositor.prototype) as {
      caps: { colorBufferFloat: boolean };
      composite: () => { texture: Texture };
      gl: WebGL2RenderingContext;
      readback: {
        readTexturePixelSrgb: (texture: Texture, x: number, y: number) => Uint8Array;
        readTexturePixelSrgb16: (texture: Texture, x: number, y: number) => Uint16Array;
      };
      sampleCompositePixel: (document: { width: number; height: number }, x: number, y: number) => unknown;
      sampleCompositePixelSrgb16: (document: { width: number; height: number }, x: number, y: number) => unknown;
    };
    Reflect.set(compositor, 'gl', gl);
    compositor.caps = { colorBufferFloat: true };
    compositor.composite = vi.fn(() => ({ texture: source }));
    compositor.readback = {
      readTexturePixelSrgb: vi.fn(() => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.useProgram(null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.viewport(0, 0, 1, 1);
        gl.disable(gl.SCISSOR_TEST);
        return new Uint8Array([10, 20, 30, 255]);
      }),
      readTexturePixelSrgb16: vi.fn(() => new Uint16Array([10, 20, 30, 65535])),
    };
    const before = snapshot();

    expect(compositor.sampleCompositePixel({ width: 1, height: 1 }, 0, 0)).toEqual({ r: 10 / 255, g: 20 / 255, b: 30 / 255, a: 1 });
    expect(compositor.sampleCompositePixelSrgb16({ width: 1, height: 1 }, 0, 0)).toEqual(new Uint16Array([10, 20, 30, 65535]));
    expect(snapshot()).toEqual(before);
  });
});

describe('Compositor group-effect cache identity', () => {
  it('changes when a descendant adjustment changes its selection behavior', () => {
    const outer = groupLayer('outer', null);
    const adjustment = { ...groupLayer('adjustment', 'outer'), type: 'adjustment' };
    const compositor = Object.create(Compositor.prototype) as {
      sourceRevisions: Map<string, number>;
      groupEffectSourceKey: (document: { id: string; revision: number; layers: unknown[] }, group: typeof outer) => string;
    };
    compositor.sourceRevisions = new Map();
    const document = { id: 'doc', revision: 7, layers: [outer, adjustment] };
    const before = compositor.groupEffectSourceKey(document, outer);
    expect(compositor.groupEffectSourceKey({ ...document, layers: [outer, { ...adjustment, adjustmentSelection: 'ignore' }] }, outer)).not.toBe(before);
  });

  it('changes when a nested group mask generation changes without a document revision', () => {
    const outer = groupLayer('outer', null);
    const nestedMaskedGroup = groupLayer('nested', 'outer', true);
    const compositor = Object.create(Compositor.prototype) as {
      sourceRevisions: Map<string, number>;
      groupEffectSourceKey: (document: { id: string; revision: number; layers: unknown[] }, group: typeof outer) => string;
    };
    compositor.sourceRevisions = new Map([['nested', 3]]);
    const document = { id: 'doc', revision: 7, layers: [outer, nestedMaskedGroup] };

    const before = compositor.groupEffectSourceKey(document, outer);
    // This mirrors applyCoverageRegionToDrawable('nested', 'mask', ...): the
    // GPU resource changes and bumps its generation, while Document.revision
    // remains unchanged during the in-flight edit.
    compositor.sourceRevisions.set('nested', 4);

    expect(compositor.groupEffectSourceKey(document, outer)).not.toBe(before);
  });

  it('changes when only a rendered descendant quad changes', () => {
    const outer = groupLayer('outer', null);
    const child = {
      ...groupLayer('child', 'outer'),
      type: 'raster',
      quad: {
        corners: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
      },
    };
    const compositor = Object.create(Compositor.prototype) as {
      sourceRevisions: Map<string, number>;
      groupEffectSourceKey: (document: { id: string; revision: number; layers: unknown[] }, group: typeof outer) => string;
    };
    compositor.sourceRevisions = new Map();
    const document = { id: 'doc', revision: 7, layers: [outer, child] };
    const before = compositor.groupEffectSourceKey(document, outer);
    const warped = {
      ...document,
      layers: [
        outer,
        {
          ...child,
          quad: {
            corners: child.quad.corners.map((corner, index) => (
              index === 0 ? { x: 2, y: 3 } : corner
            )),
          },
        },
      ],
    };

    expect(compositor.groupEffectSourceKey(warped, outer)).not.toBe(before);
  });
});

describe('Compositor pooled allocation cleanup', () => {
  it('does not release an unacquired group target when the first acquire throws', () => {
    const release = vi.fn();
    const compositor = Object.create(Compositor.prototype) as {
      pool: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
      drawGroup: (...args: unknown[]) => boolean;
    };
    compositor.pool = { acquire: vi.fn(() => { throw new Error('first acquire'); }), release };
    const group = groupLayer('group', null);
    expect(() => compositor.drawGroup({}, {}, group, { layers: [group, groupLayer('child', 'group')], width: 10, height: 10 }, 'full', texture('clip'))).toThrow('first acquire');
    expect(release).not.toHaveBeenCalled();
  });

  it('releases an acquired isolated-group target when the later acquire throws', () => {
    const read = { texture: texture('group-read') };
    const release = vi.fn();
    const compositor = Object.create(Compositor.prototype) as {
      pool: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
      drawGroup: (base: unknown, target: unknown, group: ReturnType<typeof groupLayer>, document: { layers: unknown[]; width: number; height: number }, variant: 'full', clipBase: Texture) => boolean;
    };
    compositor.pool = { acquire: vi.fn().mockReturnValueOnce(read).mockImplementationOnce(() => { throw new Error('second acquire'); }), release };
    const group = groupLayer('group', null);
    expect(() => compositor.drawGroup({}, {}, group, { layers: [group, groupLayer('child', 'group')], width: 10, height: 10 }, 'full', texture('clip'))).toThrow('second acquire');
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(read);
  });

  it('releases the first style lease when document alignment cannot acquire its second target', () => {
    const transparent = { texture: texture('transparent') };
    const release = vi.fn();
    const renderer = Object.create(LayerStyleRenderer.prototype) as {
      pool: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
      buildDocumentAlignedStyleSource: (effected: Texture, layer: ReturnType<typeof groupLayer>, document: { width: number; height: number }) => unknown;
    };
    renderer.pool = { acquire: vi.fn().mockReturnValueOnce(transparent).mockImplementationOnce(() => { throw new Error('second acquire'); }), release };
    expect(() => renderer.buildDocumentAlignedStyleSource(texture('effected'), groupLayer('group', null), { width: 10, height: 10 })).toThrow('second acquire');
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(transparent);
  });

  it('transfers the aligned style lease to its caller without returning it to the pool early', () => {
    const transparent = { bind: vi.fn(), texture: texture('transparent') };
    const aligned = { texture: texture('aligned') };
    const release = vi.fn();
    const drawTextureLayer = vi.fn(() => {
      expect(release).not.toHaveBeenCalledWith(aligned);
      return true;
    });
    const renderer = Object.create(LayerStyleRenderer.prototype) as {
      gl: { clearColor: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn>; COLOR_BUFFER_BIT: number };
      pool: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
      drawTextureLayer: typeof drawTextureLayer;
      buildDocumentAlignedStyleSource: (effected: Texture, layer: ReturnType<typeof groupLayer>, document: { width: number; height: number }) => typeof aligned;
    };
    renderer.gl = { clearColor: vi.fn(), clear: vi.fn(), COLOR_BUFFER_BIT: 0x4000 };
    renderer.pool = { acquire: vi.fn().mockReturnValueOnce(transparent).mockReturnValueOnce(aligned), release };
    renderer.drawTextureLayer = drawTextureLayer;

    const source = renderer.buildDocumentAlignedStyleSource(texture('effected'), groupLayer('group', null), { width: 10, height: 10 });
    expect(source).toBe(aligned);
    expect(release.mock.calls).toEqual([[transparent]]);
    expect(release).not.toHaveBeenCalledWith(aligned);
    renderer.pool.release(source);
    expect(release.mock.calls).toEqual([[transparent], [aligned]]);
  });

  it('releases each earlier clipping-run lease when a later acquire throws', () => {
    const runA = { texture: texture('run-a') };
    const runB = { texture: texture('run-b') };
    const release = vi.fn();
    const compositor = Object.create(Compositor.prototype) as {
      pool: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
      drawClippingRun: (...args: unknown[]) => boolean;
    };
    compositor.pool = {
      acquire: vi.fn().mockReturnValueOnce(runA).mockReturnValueOnce(runB).mockImplementationOnce(() => { throw new Error('third acquire'); }),
      release,
    };
    expect(() => compositor.drawClippingRun({}, {}, groupLayer('base', null), [], { width: 10, height: 10 }, 'full')).toThrow('third acquire');
    expect(release.mock.calls).toEqual([[runB], [runA]]);
  });

  it('includes ops.intermediateBlurRetainedBytes() in creativeNativeAllocationStats().effectCacheBytes', () => {
    const compositor = Object.create(Compositor.prototype) as {
      disposed: boolean;
      gl: { UNSIGNED_BYTE: number };
      formats: { type: number };
      resources: { allocationStats: () => { estimatedTextureBytes: number } };
      pool: { allocationStats: () => { estimatedTextureBytes: number } };
      ops: {
        layerCacheRetainedBytes: () => number;
        prefixCacheRetainedBytes: () => number;
        intermediateBlurRetainedBytes: () => number;
      };
      creativeNativeAllocationStats: Compositor['creativeNativeAllocationStats'];
    };
    compositor.disposed = false;
    compositor.gl = { UNSIGNED_BYTE: c.UNSIGNED_BYTE };
    compositor.formats = { type: 0x140b };
    compositor.resources = { allocationStats: () => ({ estimatedTextureBytes: 0 }) };
    compositor.pool = { allocationStats: () => ({ estimatedTextureBytes: 0 }) };
    const blurBytes = 6000 * 4000 * 8;
    compositor.ops = {
      layerCacheRetainedBytes: () => blurBytes,
      prefixCacheRetainedBytes: () => blurBytes,
      intermediateBlurRetainedBytes: () => blurBytes,
    };

    const stats = compositor.creativeNativeAllocationStats();
    expect(stats.effectCacheBytes).toBe(3 * blurBytes);
    expect(stats.estimatedMainTextureBytes).toBe(3 * blurBytes);
  });

  it('builds display pyramid lazily in presentTexture when footprint > 6, accounts it in creativeNativeAllocationStats, and releases on invalidate/destroyCompositeTargets', () => {
    let nextTexId = 1;
    let nextFboId = 1;
    const deletedTextures: unknown[] = [];
    const deletedFbos: unknown[] = [];
    const gl = {
      ...c,
      TEXTURE0: 0x84c0,
      ACTIVE_TEXTURE: 0x84e0,
      TEXTURE_BINDING_2D: 0x8069,
      FRAMEBUFFER: 0x8d40,
      FRAMEBUFFER_BINDING: 0x8ca6,
      COLOR_ATTACHMENT0: 0x8ce0,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      RGBA16F: 0x881a,
      HALF_FLOAT: 0x140b,
      NEAREST: 0x2600,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      COLOR_BUFFER_BIT: 0x4000,
      SCISSOR_TEST: 0x0c11,
      BLEND: 0x0be2,
      isContextLost: () => false,
      getExtension: () => null,
      isEnabled: () => false,
      enable: vi.fn(),
      disable: vi.fn(),
      getParameter: () => null,
      activeTexture: vi.fn(),
      createTexture: vi.fn(() => ({ id: nextTexId++ })),
      deleteTexture: vi.fn((t: unknown) => { deletedTextures.push(t); }),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D: vi.fn(),
      createFramebuffer: vi.fn(() => ({ id: nextFboId++ })),
      deleteFramebuffer: vi.fn((f: unknown) => { deletedFbos.push(f); }),
      bindFramebuffer: vi.fn(),
      framebufferTexture2D: vi.fn(),
      checkFramebufferStatus: () => 0x8cd5,
      viewport: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: () => true,
      getProgramInfoLog: () => '',
      deleteProgram: vi.fn(),
      useProgram: vi.fn(),
      getUniformLocation: vi.fn(() => ({})),
      uniform1i: vi.fn(),
      uniform2f: vi.fn(),
    };
    const presentProgram = { use: vi.fn(), setUniform: vi.fn() };
    const quad = { drawFullscreen: vi.fn() };
    const sourceTex = {
      width: 8688,
      height: 5792,
      storageMutationGeneration: 1,
      bind: vi.fn(),
      setFilter: vi.fn(),
    } as unknown as Texture;
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      disposed: false,
      gl,
      formats: { internalFormat: 0x881a, format: c.RGBA, type: 0x140b },
      backdrop: [0.1, 0.1, 0.1],
      channelView: 'all',
      maskView: null,
      quickMaskView: false,
      contentGeneration: 1,
      placedGeneration: 0,
      presentProgram,
      quad,
      homographyScratch: new Float32Array(9),
      resources: {
        allocationStats: () => ({ estimatedTextureBytes: 0 }),
        getTexture: (id: string) => (id === 'direct-layer' ? sourceTex : null),
      },
      sourceRevisions: new Map<string, number>(),
      cachedLayers: [{ id: 'other-doc-layer' }],
      pool: { allocationStats: () => ({ estimatedTextureBytes: 0 }) },
      ops: {
        layerCacheRetainedBytes: () => 0,
        prefixCacheRetainedBytes: () => 0,
        intermediateBlurRetainedBytes: () => 0,
        markLayerStale: vi.fn(),
      },
      invalidateComparisonCapture: vi.fn(),
    }) as unknown as Compositor;
    const doc = { id: 'big', width: 8688, height: 5792, revision: 1, layers: [], selection: null } as unknown as Parameters<Compositor['present']>[3];
    const fb = { texture: sourceTex } as unknown as Parameters<Compositor['present']>[0];

    // At 100% zoom (footprint = 1.0 <= 6.0): exact base path, uAccumulatorPremul = 0, zero pyramid VRAM.
    compositor.present(fb, { zoom: 1, panX: 0, panY: 0 }, { width: 1440, height: 900, dpr: 1 }, doc);
    expect(presentProgram.setUniform).toHaveBeenCalledWith('uAccumulatorPremul', { kind: 'int', value: 0 });
    expect(presentProgram.setUniform).toHaveBeenCalledWith('uFootprint', [1, 1]);
    expect(compositor.creativeNativeAllocationStats().displayPyramidBytes).toBe(0);

    // At Fit zoom (zoom = 0.14 -> footprint ~7.14): pyramid level 1 (4344x2896) bound with uAccumulatorPremul = 1 and footprint <= 4.0.
    presentProgram.setUniform.mockClear();
    compositor.present(fb, { zoom: 0.14, panX: 0, panY: 0 }, { width: 1440, height: 900, dpr: 1 }, doc);
    expect(presentProgram.setUniform).toHaveBeenCalledWith('uAccumulatorPremul', { kind: 'int', value: 1 });
    const footprintCall = presentProgram.setUniform.mock.calls.find(([name]) => name === 'uFootprint');
    expect(footprintCall).toBeDefined();
    const [fx, fy] = footprintCall![1] as [number, number];
    expect(Math.max(fx, fy)).toBeLessThanOrEqual(4.0);
    expect(Math.max(fx, fy)).toBeGreaterThan(2.0);
    const expectedPyramidBytes = 4344 * 2896 * 8;
    const statsAfterZoomOut = compositor.creativeNativeAllocationStats();
    expect(statsAfterZoomOut.displayPyramidBytes).toBe(expectedPyramidBytes);
    expect(statsAfterZoomOut.estimatedMainTextureBytes).toBe(expectedPyramidBytes);

    // Panning at Fit zoom reuses the cached pyramid without allocating new FBOs.
    const fbosBeforePan = gl.createFramebuffer.mock.calls.length;
    compositor.present(fb, { zoom: 0.14, panX: 40, panY: -25 }, { width: 1440, height: 900, dpr: 1 }, doc);
    expect(gl.createFramebuffer.mock.calls.length).toBe(fbosBeforePan);

    // Ordinary zoom (zoom = 0.3 -> footprint ~3.33) keeps the exact base texture even with a cached pyramid.
    presentProgram.setUniform.mockClear();
    compositor.present(fb, { zoom: 0.3, panX: 0, panY: 0 }, { width: 1440, height: 900, dpr: 1 }, doc);
    expect(presentProgram.setUniform).toHaveBeenCalledWith('uAccumulatorPremul', { kind: 'int', value: 0 });
    const ordinaryFootprint = presentProgram.setUniform.mock.calls.find(([name]) => name === 'uFootprint')![1] as [number, number];
    expect(ordinaryFootprint[0]).toBeCloseTo(1 / 0.3, 6);

    // Composite invalidation releases pyramid targets cleanly.
    compositor.invalidate();
    expect(compositor.creativeNativeAllocationStats().displayPyramidBytes).toBe(0);
    expect(deletedFbos).toHaveLength(1);
    expect(deletedTextures).toHaveLength(1);

    // Rebuild and verify destroyCompositeTargets releases them as well.
    compositor.present(fb, { zoom: 0.14, panX: 0, panY: 0 }, { width: 1440, height: 900, dpr: 1 }, doc);
    expect(compositor.creativeNativeAllocationStats().displayPyramidBytes).toBe(expectedPyramidBytes);
    (compositor as unknown as { destroyCompositeTargets: () => void }).destroyCompositeTargets();
    expect(compositor.creativeNativeAllocationStats().displayPyramidBytes).toBe(0);
    expect(deletedFbos).toHaveLength(2);
    expect(deletedTextures).toHaveLength(2);

    // Non-region GPU mutation on a directly-presented layer must still invalidate the cached pyramid
    // even when cachedLayers belongs to a previous document.
    compositor.present(fb, { zoom: 0.14, panX: 0, panY: 0 }, { width: 1440, height: 900, dpr: 1 }, doc);
    expect(compositor.creativeNativeAllocationStats().displayPyramidBytes).toBe(expectedPyramidBytes);
    (compositor as unknown as { bumpLayerSourceRevision: (layerId: string) => void }).bumpLayerSourceRevision('direct-layer');
    expect(compositor.creativeNativeAllocationStats().displayPyramidBytes).toBe(0);
    expect(deletedFbos).toHaveLength(3);
    expect(deletedTextures).toHaveLength(3);
  });
});

describe('Compositor.exportReadback', () => {
  function harness(native = true, edited = false) {
    const texture = { width: native ? 8000 : 2000, height: native ? 6000 : 1500 };
    const full = { width: 8000, height: 6000 };
    let exactActive = false;
    const exactDuringComposite: boolean[] = [];
    const composite = vi.fn(() => {
      exactDuringComposite.push(exactActive);
      return { texture: full };
    });
    const withExactSpatialOps = vi.fn(<T,>(fn: () => T): T => {
      exactActive = true;
      try { return fn(); } finally { exactActive = false; }
    });
    const read = vi.fn().mockResolvedValue({ width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) });
    const readFull = vi.fn().mockResolvedValue({ width: 8000, height: 6000, data: new Uint8Array(4) });
    const compositor = Object.assign(Object.create(Compositor.prototype), {
      resources: { getTexture: () => texture }, cachedComposite: null, pendingDirty: null,
      previewTargetSizes: new Map([['photo', { width: 8000, height: 6000 }]]),
      composite,
      withExactSpatialOps,
      readback: { readTextureRegionSrgbAsync: read, readTextureSrgbAsync: readFull },
      isContextLost: () => false,
    }) as Compositor;
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
    const document = createDocument({ name: 'Photo', width: 8000, height: 6000,
      layers: [{ ...layer, opacity: edited ? 0.5 : 1 }] });
    return { compositor, texture, full, composite, withExactSpatialOps, exactDuringComposite, read, readFull, document };
  }

  describe('native export regional readback', () => {
    it('reads a plain native photo without allocating a full float composite', async () => {
      const h = harness();
      const rect = { x: 100, y: 200, w: 256, h: 256 };
      const signal = new AbortController().signal;
      const raw = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 0, 200, 100, 37, 1]) };
      h.read.mockResolvedValueOnce(raw);
      const result = await h.compositor.readCompositeRegionPixelsSrgbAsync(h.document, rect, signal);
      expect(result?.data).toEqual(new Uint8Array([0, 0, 0, 0, 200, 100, 37, 1]));
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.read).toHaveBeenCalledWith(h.texture, 8000, 6000, rect, false, signal, undefined);
    });
    it.each([[false, false], [true, true]])('composites when native=%s and edited=%s', async (native, edited) => {
      const h = harness(native, edited);
      await h.compositor.readCompositeRegionPixelsSrgbAsync(h.document, { x: 0, y: 0, w: 128, h: 128 });
      expect(h.composite).toHaveBeenCalledOnce();
      expect(h.read.mock.calls[0]![0]).toBe(h.full);
    });
    it('does no GPU work for a canceled request', async () => {
      const h = harness();
      const controller = new AbortController(); controller.abort();
      expect(await h.compositor.readCompositeRegionPixelsSrgbAsync(h.document, { x: 0, y: 0, w: 128, h: 128 }, controller.signal)).toBeNull();
      expect(h.read).not.toHaveBeenCalled();
      expect(h.composite).not.toHaveBeenCalled();
    });
  });

  describe('pipelined full-document async readback', () => {
    it('runs exactSpatialOps synchronously around composite() before submitting one pipelined readTextureSrgbAsync', async () => {
      const h = harness(true, true);
      const signal = new AbortController().signal;
      let exactAtAsyncSubmit = false;
      h.readFull.mockImplementationOnce(async () => {
        // Exact mode must already be restored once composite() finished before the first await.
        exactAtAsyncSubmit = h.withExactSpatialOps.mock.calls.length === 1 && h.exactDuringComposite[0] === true;
        return { width: 8000, height: 6000, data: new Uint8Array([12, 34, 56, 255]) };
      });

      const result = await h.compositor.readCompositePixelsSrgbAsync(h.document, signal, { exactSpatialOps: true });
      expect(result?.data).toEqual(new Uint8Array([12, 34, 56, 255]));
      expect(h.withExactSpatialOps).toHaveBeenCalledTimes(1);
      expect(h.composite).toHaveBeenCalledTimes(1);
      expect(h.exactDuringComposite).toEqual([true]);
      expect(exactAtAsyncSubmit).toBe(true);
      expect(h.readFull).toHaveBeenCalledTimes(1);
      expect(h.readFull).toHaveBeenCalledWith(h.full, 8000, 6000, false, signal);
    });

    it('uses the direct single-layer fast path and clears hidden RGB at zero alpha', async () => {
      const h = harness(true, false);
      const signal = new AbortController().signal;
      h.readFull.mockResolvedValueOnce({ width: 2, height: 1, data: new Uint8Array([255, 0, 255, 0, 40, 80, 120, 200]) });

      const result = await h.compositor.readCompositePixelsSrgbAsync(h.document, signal, { exactSpatialOps: true });
      expect(result?.data).toEqual(new Uint8Array([0, 0, 0, 0, 40, 80, 120, 200]));
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.withExactSpatialOps).not.toHaveBeenCalled();
      expect(h.readFull).toHaveBeenCalledWith(h.texture, 8000, 6000, false, signal);
    });

    it('returns null without GPU work when already aborted', async () => {
      const h = harness(true, true);
      const controller = new AbortController();
      controller.abort();
      expect(await h.compositor.readCompositePixelsSrgbAsync(h.document, controller.signal, { exactSpatialOps: true })).toBeNull();
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.readFull).not.toHaveBeenCalled();
    });
  });
});

describe('Compositor.glErrorPolicy', () => {
const GL = {
  ACTIVE_TEXTURE: 0x84e0, CLAMP_TO_EDGE: 0x812f, COLOR_ATTACHMENT0: 0x8ce0, COLOR_BUFFER_BIT: 0x4000,
  CURRENT_PROGRAM: 0x8b8d, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6, FRAMEBUFFER_COMPLETE: 0x8cd5,
  NEAREST: 0x2600, NO_ERROR: 0, R8: 0x8229, RED: 0x1903, RGBA: 0x1908, RGBA8: 0x8058, SCISSOR_BOX: 0x0c10,
  SCISSOR_TEST: 0x0c11, TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, UNPACK_ALIGNMENT: 0x0cf5,
  UNSIGNED_BYTE: 0x1401, VIEWPORT: 0x0ba2,
} as const;
const OUT_OF_MEMORY = 0x0505;
const INVALID_OPERATION = 0x0502;

/** A mocked compositor whose GL error queue is scripted: `queue` holds pending flags, `getError` pops one. */
function harness(options: { readonly failAllocation?: boolean; readonly failBand?: number; readonly lost?: () => boolean } = {}) {
  const queue: number[] = [];
  let lost = false;
  let nowMs = 100;
  let bands = 0;
  const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  const gl = {
    ...GL,
    activeTexture: vi.fn(), bindFramebuffer: vi.fn(), bindTexture: vi.fn(),
    checkFramebufferStatus: vi.fn(() => GL.FRAMEBUFFER_COMPLETE), clear: vi.fn(), clearColor: vi.fn(),
    createFramebuffer: vi.fn(() => ({}) as WebGLFramebuffer), createTexture: vi.fn(() => ({}) as WebGLTexture),
    deleteFramebuffer: vi.fn(), deleteTexture: vi.fn(), disable: vi.fn(), enable: vi.fn(),
    fenceSync: vi.fn(() => ({}) as WebGLSync), clientWaitSync: () => 1, ALREADY_SIGNALED: 1, deleteSync: vi.fn(), flush: vi.fn(), framebufferTexture2D: vi.fn(), getBufferSubData: vi.fn(),
    getError: vi.fn(() => queue.shift() ?? GL.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === GL.VIEWPORT || parameter === GL.SCISSOR_BOX) return new Int32Array([0, 0, 16, 16]);
      if (parameter === GL.ACTIVE_TEXTURE) return GL.TEXTURE0;
      if (parameter === GL.UNPACK_ALIGNMENT) return 4;
      return null;
    }),
    isContextLost: vi.fn(() => options.lost?.() ?? lost),
    isEnabled: vi.fn(() => false), pixelStorei: vi.fn(), scissor: vi.fn(), texImage2D: vi.fn(), texParameteri: vi.fn(),
    texSubImage2D: vi.fn(() => {
      bands += 1;
      if (options.failBand === bands) queue.push(INVALID_OPERATION);
      nowMs += 9;
    }),
    useProgram: vi.fn(), viewport: vi.fn(),
  } as unknown as WebGL2RenderingContext;

  const textures = new Map<string, Texture>();
  const masks = new Map<string, Texture>();
  const disposeLayerResource = vi.fn((id: string) => { textures.delete(id); masks.delete(id); });
  const bumpLayerSourceRevision = vi.fn();
  const createLayerSourceTexture = vi.fn((layer: { id: string; size: { w: number; h: number } }) => {
    if (options.failAllocation) queue.push(OUT_OF_MEMORY);
    const texture = { handle: {} as WebGLTexture, width: layer.size.w, height: layer.size.h, storageMutationGeneration: 0 } as unknown as Texture;
    textures.set(layer.id, texture);
    return texture;
  });
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    bumpLayerSourceRevision,
    convertProgram: { setUniform: vi.fn(), use: vi.fn() },
    disposeLayerResource,
    disposed: false,
    gl,
    invalidate: vi.fn(),
    layerResourceWitnesses: new WeakMap(),
    quad: { drawFullscreen: vi.fn() },
    // Verifies that never notice a failed allocation: only the batch boundary can.
    readback: {
      verifyInstalledMatchesUploadRgba8Sync: vi.fn(() => true),
      verifyTextureMatchesUploadRgba8Async: vi.fn(async () => true),
    },
    resources: {
      createLayerSourceTexture,
      getMask: vi.fn((id: string) => masks.get(id) ?? null),
      getMaskGeneration: vi.fn(() => 0),
      getLayerExtent: vi.fn((id: string) => textures.get(id) ?? null),
      getTexture: vi.fn((id: string) => textures.get(id) ?? null),
    },
    sourceRevisions: new Map<string, number>(),
  }) as unknown as Compositor;
  return {
    compositor, gl, queue, textures, disposeLayerResource, bumpLayerSourceRevision, perfSpy,
    setLost: (value: boolean) => { lost = value; },
    getErrorCalls: () => (gl.getError as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
  };
}

afterEach(() => {
  setGlPerCallErrorChecks(null);
  vi.restoreAllMocks();
});

describe('Compositor GL error policy', () => {
  it('runs witness checks without a single getError call in production', () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 8, height: 8 });
    h.textures.set(layer.id, { width: 8, height: 8, storageMutationGeneration: 0 } as unknown as Texture);
    // A pending error from unrelated work must not be consumed or reported by a witness.
    h.queue.push(INVALID_OPERATION);
    const witness = h.compositor.captureLayerResourceWitness(layer.id, 8, 8);
    expect(witness).not.toBeNull();
    for (let index = 0; index < 20; index += 1) expect(h.compositor.layerResourceWitnessMatches(witness!)).toBe(true);
    expect(h.compositor.layerResourceMatches(layer.id, 8, 8)).toBe(true);
    expect(h.getErrorCalls()).toBe(0);
    expect(h.queue).toEqual([INVALID_OPERATION]);
  });

  it('keeps the per-call witness check in dev builds', () => {
    setGlPerCallErrorChecks(true);
    const h = harness();
    h.textures.set('layer', { width: 8, height: 8, storageMutationGeneration: 0 } as unknown as Texture);
    const witness = h.compositor.captureLayerResourceWitness('layer', 8, 8);
    expect(witness).not.toBeNull();
    h.queue.push(INVALID_OPERATION);
    expect(h.compositor.layerResourceWitnessMatches(witness!)).toBe(false);
    expect(h.getErrorCalls()).toBe(2);
  });

  it('witness still fails on context loss in production', () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    h.textures.set('layer', { width: 8, height: 8, storageMutationGeneration: 0 } as unknown as Texture);
    const witness = h.compositor.captureLayerResourceWitness('layer', 8, 8);
    h.setLost(true);
    expect(h.compositor.layerResourceWitnessMatches(witness!)).toBe(false);
    expect(h.compositor.captureLayerResourceWitness('layer', 8, 8)).toBeNull();
  });

  for (const dev of [false, true]) {
    const mode = dev ? 'dev' : 'production';

    it(`falls back when an allocation reports OUT_OF_MEMORY only at the batch boundary (${mode}, sync)`, () => {
      setGlPerCallErrorChecks(dev);
      const h = harness({ failAllocation: true });
      const layer = createRasterLayer({ id: 'text', name: 'Text', width: 4, height: 4 });
      expect(h.compositor.installLayerPixelsChecked(layer, 4, 4, new Uint8Array(64))).toBe(false);
      expect(h.disposeLayerResource).toHaveBeenCalledWith('text');
      expect(h.bumpLayerSourceRevision).not.toHaveBeenCalled();
      expect(h.textures.has('text')).toBe(false);
    });

    it(`falls back when an allocation reports OUT_OF_MEMORY only at the batch boundary (${mode}, async)`, async () => {
      setGlPerCallErrorChecks(dev);
      const h = harness({ failAllocation: true });
      const layer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 300 });
      expect(await h.compositor.installLayerPixelsCheckedAsync(layer, 16, 300, new Uint8Array(16 * 300 * 4), { stripRows: 64 })).toBe(false);
      expect(h.disposeLayerResource).toHaveBeenCalledWith('keep');
      expect(h.bumpLayerSourceRevision).not.toHaveBeenCalled();
    });

    it(`does not blame a stale error from an earlier caller on the next install (${mode})`, async () => {
      setGlPerCallErrorChecks(dev);
      const h = harness();
      h.queue.push(INVALID_OPERATION, OUT_OF_MEMORY);
      const layer = createRasterLayer({ id: 'text', name: 'Text', width: 4, height: 4 });
      expect(h.compositor.installLayerPixelsChecked(layer, 4, 4, new Uint8Array(64))).toBe(true);
      h.queue.push(INVALID_OPERATION);
      const big = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 300 });
      expect(await h.compositor.installLayerPixelsCheckedAsync(big, 16, 300, new Uint8Array(16 * 300 * 4), { stripRows: 64 })).toBe(true);
    });

    it(`does not let another caller's start drain swallow a band error across a yield (${mode})`, async () => {
      setGlPerCallErrorChecks(dev);
      const h = harness({ failBand: 1 });
      // Another operation starting during the first yield drains the queue, as installs now do.
      setTimeout(() => discardStaleGlErrors(h.gl), 0);
      const layer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 300 });
      expect(await h.compositor.installLayerPixelsCheckedAsync(layer, 16, 300, new Uint8Array(16 * 300 * 4), { stripRows: 64 })).toBe(false);
      expect(h.disposeLayerResource).toHaveBeenCalledWith('keep');
    });
  }

  it('asks getError a handful of times per install in production, not once per band', async () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    const layer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 1024 });
    expect(await h.compositor.installLayerPixelsCheckedAsync(layer, 16, 1024, new Uint8Array(16 * 1024 * 4), { stripRows: 64 })).toBe(true);
    // 16 bands, a yield after each: start drain + one boundary per yield + conversion + final residency.
    const production = h.getErrorCalls();
    setGlPerCallErrorChecks(true);
    const d = harness();
    const devLayer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 1024 });
    expect(await d.compositor.installLayerPixelsCheckedAsync(devLayer, 16, 1024, new Uint8Array(16 * 1024 * 4), { stripRows: 64 })).toBe(true);
    expect(production).toBeLessThan(d.getErrorCalls());
  });

  it('refuses an install on a lost context without draining', () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    h.setLost(true);
    const layer = createRasterLayer({ id: 'text', name: 'Text', width: 4, height: 4 });
    expect(h.compositor.installLayerPixelsChecked(layer, 4, 4, new Uint8Array(64))).toBe(false);
    expect(h.getErrorCalls()).toBe(0);
  });
});
});

describe('Compositor.asyncCheckedInstall', () => {
  const GL = {
    ACTIVE_TEXTURE: 0x84e0,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_BUFFER_BIT: 0x4000,
    CONDITION_SATISFIED: 0x911c,
    CURRENT_PROGRAM: 0x8b8d,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    R8: 0x8229,
    RED: 0x1903,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    SCISSOR_BOX: 0x0c10,
    SCISSOR_TEST: 0x0c11,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TIMEOUT_EXPIRED: 0x911b,
    UNPACK_ALIGNMENT: 0x0cf5,
    UNSIGNED_BYTE: 0x1401,
    VIEWPORT: 0x0ba2,
  } as const;

  function createMockAsyncCompositor(options?: {
    readonly gpuVerifyResult?: boolean;
    readonly stallPerSubUploadMs?: number;
  }) {
    let activeTexture: number = GL.TEXTURE0;
    let framebuffer: WebGLFramebuffer | null = null;
    let program: WebGLProgram | null = null;
    let scissorEnabled = false;
    let scissor: [number, number, number, number] = [0, 0, 16, 16];
    let viewport: [number, number, number, number] = [0, 0, 16, 16];
    const subUploads: Array<{ yOffset: number; height: number; format?: number }> = [];
    let nowMs = 100;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

    const gl = {
      ...GL,
      activeTexture: vi.fn((unit: number) => {
        activeTexture = unit;
      }),
      bindFramebuffer: vi.fn((_target: number, next: WebGLFramebuffer | null) => {
        framebuffer = next;
      }),
      bindTexture: vi.fn(),
      checkFramebufferStatus: vi.fn(() => GL.FRAMEBUFFER_COMPLETE),
      clear: vi.fn(),
      clearColor: vi.fn(),
      createFramebuffer: vi.fn(() => ({ label: 'fbo' }) as unknown as WebGLFramebuffer),
      createTexture: vi.fn(() => ({ label: 'upload-tex' }) as unknown as WebGLTexture),
      deleteFramebuffer: vi.fn(),
      deleteTexture: vi.fn(),
      disable: vi.fn((cap: number) => {
        if (cap === GL.SCISSOR_TEST) scissorEnabled = false;
      }),
      enable: vi.fn((cap: number) => {
        if (cap === GL.SCISSOR_TEST) scissorEnabled = true;
      }),
      fenceSync: vi.fn(() => ({}) as WebGLSync), clientWaitSync: () => 1, ALREADY_SIGNALED: 1, deleteSync: vi.fn(), flush: vi.fn(),
      framebufferTexture2D: vi.fn(),
      getBufferSubData: vi.fn(),
      getError: vi.fn(() => GL.NO_ERROR),
      getParameter: vi.fn((parameter: number) => {
        if (parameter === GL.ACTIVE_TEXTURE) return activeTexture;
        if (parameter === GL.FRAMEBUFFER_BINDING) return framebuffer;
        if (parameter === GL.CURRENT_PROGRAM) return program;
        if (parameter === GL.TEXTURE_BINDING_2D) return null;
        if (parameter === GL.VIEWPORT) return new Int32Array(viewport);
        if (parameter === GL.SCISSOR_BOX) return new Int32Array(scissor);
        if (parameter === GL.UNPACK_ALIGNMENT) return 4;
        return null;
      }),
      isContextLost: vi.fn(() => false),
      isEnabled: vi.fn((cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled),
      pixelStorei: vi.fn(),
      scissor: vi.fn((x: number, y: number, w: number, h: number) => {
        scissor = [x, y, w, h];
      }),
      texImage2D: vi.fn(),
      texParameteri: vi.fn(),
      texSubImage2D: vi.fn((_target: number, _level: number, _x: number, y: number, _w: number, h: number, format: number) => {
        subUploads.push({ yOffset: y, height: h, format });
        nowMs += options?.stallPerSubUploadMs ?? 5;
      }),
      useProgram: vi.fn((next: WebGLProgram | null) => {
        program = next;
      }),
      viewport: vi.fn((x: number, y: number, w: number, h: number) => {
        viewport = [x, y, w, h];
      }),
    } as unknown as WebGL2RenderingContext;

    const textures = new Map<string, Texture>();
    const masks = new Map<string, Texture>();
    const verifyTextureMatchesUploadRgba8Async = vi.fn(async () => options?.gpuVerifyResult ?? true);
    const verifyMaskMatchesUploadAlpha8Async = vi.fn(async () => options?.gpuVerifyResult ?? true);
    const disposeLayerResource = vi.fn((layerId: string) => {
      textures.delete(layerId);
      masks.delete(layerId);
    });
    const deleteMaskResource = vi.fn((layerId: string) => {
      masks.delete(layerId);
    });
    const bumpLayerSourceRevision = vi.fn();
    const invalidate = vi.fn();

    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      bumpLayerSourceRevision,
      convertProgram: {
        setUniform: vi.fn(),
        use: vi.fn(),
      },
      deleteMaskResource,
      disposeLayerResource,
      disposed: false,
      gl,
      invalidate,
      quad: {
        drawFullscreen: vi.fn(),
      },
      readback: {
        verifyMaskMatchesUploadAlpha8Async,
        verifyTextureMatchesUploadRgba8Async,
      },
      resources: {
        createLayerSourceTexture: vi.fn((layer: { id: string; size: { w: number; h: number } }) => {
          const tex = {
            handle: { label: layer.id } as unknown as WebGLTexture,
            height: layer.size.h,
            width: layer.size.w,
          } as unknown as Texture;
          textures.set(layer.id, tex);
          return tex;
        }),
        createMaskTexture: vi.fn((layerId: string, width: number, height: number) => {
          let storageMutationGeneration = 0;
          const maskTex = {
            handle: { label: `${layerId}-mask` } as unknown as WebGLTexture,
            height,
            get storageMutationGeneration() {
              return storageMutationGeneration;
            },
            uploadSubPixels: vi.fn((xOffset: number, yOffset: number, w: number, h: number, data: ArrayBufferView, format: number, type: number) => {
              storageMutationGeneration += 1;
              gl.texSubImage2D(GL.TEXTURE_2D, 0, xOffset, yOffset, w, h, format, type, data);
            }),
            width,
          } as unknown as Texture;
          masks.set(layerId, maskTex);
          return maskTex;
        }),
        ensureLayerSourceTexture: vi.fn((layer: { id: string; size: { w: number; h: number } }) => {
          const existing = textures.get(layer.id);
          if (existing) return existing;
          const tex = {
            handle: { label: layer.id } as unknown as WebGLTexture,
            height: layer.size.h,
            width: layer.size.w,
          } as unknown as Texture;
          textures.set(layer.id, tex);
          return tex;
        }),
        getMask: vi.fn((layerId: string) => masks.get(layerId) ?? null),
        getLayerExtent: vi.fn((layerId: string) => textures.get(layerId) ?? null),
        getTexture: vi.fn((layerId: string) => textures.get(layerId) ?? null),
      },
      sourceRevisions: new Map<string, number>(),
    }) as unknown as Compositor;

    return {
      bumpLayerSourceRevision,
      compositor,
      deleteMaskResource,
      disposeLayerResource,
      invalidate,
      masks,
      perfSpy,
      subUploads,
      textures,
      verifyMaskMatchesUploadAlpha8Async,
      verifyTextureMatchesUploadRgba8Async,
    };
  }

  describe('Compositor async checked layer installation', () => {
    it('uploads large rasters in row bands, yields to the event loop, and verifies GPU residency without full CPU readback', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 9 });
      try {
        const layer = createRasterLayer({ id: 'keep-layer', name: 'Engine Keep', width: 32, height: 300 });
        const pixels = new Uint8Array(32 * 300 * 4).fill(180);
        const progress: number[] = [];
        let macrotaskRanMidInstall = false;
        setTimeout(() => {
          if (harness.subUploads.length > 0 && harness.subUploads.length < 5) {
            macrotaskRanMidInstall = true;
          }
        }, 0);

        const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 32, 300, pixels, {
          stripRows: 64,
          onProgress: (value) => progress.push(value),
        });

        expect(ok).toBe(true);
        expect(macrotaskRanMidInstall).toBe(true);
        expect(harness.subUploads.map(({ yOffset, height }) => ({ yOffset, height }))).toEqual([
          { yOffset: 0, height: 64 },
          { yOffset: 64, height: 64 },
          { yOffset: 128, height: 64 },
          { yOffset: 192, height: 64 },
          { yOffset: 256, height: 44 },
        ]);
        expect(harness.verifyTextureMatchesUploadRgba8Async).toHaveBeenCalledTimes(1);
        expect(harness.bumpLayerSourceRevision).toHaveBeenCalledExactlyOnceWith('keep-layer');
        expect(harness.disposeLayerResource).not.toHaveBeenCalled();
        expect(progress.at(-1)).toBe(1);
      } finally {
        harness.perfSpy.mockRestore();
      }
    });

    it('fails closed and disposes partial resources when GPU residency verification rejects', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: false });
      try {
        const layer = createRasterLayer({ id: 'bad-layer', name: 'Corrupt', width: 16, height: 16 });
        const pixels = new Uint8Array(16 * 16 * 4);
        const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 16, 16, pixels);

        expect(ok).toBe(false);
        expect(harness.bumpLayerSourceRevision).not.toHaveBeenCalled();
        expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('bad-layer');
        expect(harness.textures.has('bad-layer')).toBe(false);
      } finally {
        harness.perfSpy.mockRestore();
      }
    });

    it('fails closed and cleans up when aborted mid-upload', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 10 });
      try {
        const abort = new AbortController();
        const layer = createRasterLayer({ id: 'aborted-layer', name: 'Aborted', width: 16, height: 200 });
        const pixels = new Uint8Array(16 * 200 * 4);
        setTimeout(() => abort.abort(), 0);

        const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 16, 200, pixels, {
          signal: abort.signal,
          stripRows: 64,
        });

        expect(ok).toBe(false);
        expect(harness.bumpLayerSourceRevision).not.toHaveBeenCalled();
        expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('aborted-layer');
      } finally {
        harness.perfSpy.mockRestore();
      }
    });
  });

  describe('Compositor async checked installs superseded mid-flight', () => {
    it('leaves a source another owner installed under the same id while the upload was yielding', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 10 });
      try {
        const layer = createRasterLayer({ id: 'retried-layer', name: 'Retried', width: 16, height: 200 });
        const replacement = { handle: {}, height: 200, width: 16 } as unknown as Texture;
        // A cancel-and-retry owner swaps in its own finished source during the first yield.
        setTimeout(() => harness.textures.set('retried-layer', replacement), 0);

        const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 16, 200, new Uint8Array(16 * 200 * 4), { stripRows: 64 });

        expect(ok).toBe(false);
        expect(harness.textures.get('retried-layer')).toBe(replacement);
        expect(harness.disposeLayerResource).not.toHaveBeenCalled();
        expect(harness.bumpLayerSourceRevision).not.toHaveBeenCalled();
      } finally {
        harness.perfSpy.mockRestore();
      }
    });

    it('leaves a mask another owner installed under the same id while the upload was yielding', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 10 });
      try {
        const layer = createAdjustmentLayer({ id: 'retried-mask', name: 'Retried Mask', width: 16, height: 200, effects: [] });
        layer.hasMask = true;
        const replacement = { handle: {}, height: 200, width: 16 } as unknown as Texture;
        setTimeout(() => harness.masks.set('retried-mask', replacement), 0);

        const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 16, 200, new Uint8Array(16 * 200).fill(90), { stripRows: 64 });

        expect(ok).toBe(false);
        expect(harness.masks.get('retried-mask')).toBe(replacement);
        expect(harness.textures.has('retried-mask')).toBe(true);
        expect(harness.deleteMaskResource).not.toHaveBeenCalled();
        expect(harness.disposeLayerResource).not.toHaveBeenCalled();
        expect(harness.invalidate).not.toHaveBeenCalled();
      } finally {
        harness.perfSpy.mockRestore();
      }
    });
  });

  describe('Compositor async checked mask installation', () => {
    it('uploads masks in bottom-up row bands, yields to the event loop, and verifies GPU mask residency without full CPU readback', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 5 });
      try {
        const layer = createAdjustmentLayer({ id: 'mask-layer', name: 'Blur Background', width: 17, height: 200, effects: [] });
        layer.hasMask = true;
        const alpha8 = Uint8Array.from({ length: 17 * 200 }, (_, index) => index % 256);
        let macrotaskRanMidInstall = false;
        setTimeout(() => {
          if (harness.subUploads.length > 0 && harness.subUploads.length < 8) {
            macrotaskRanMidInstall = true;
          }
        }, 0);

        const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 17, 200, alpha8, {
          stripRows: 64,
        });

        expect(ok).toBe(true);
        expect(macrotaskRanMidInstall).toBe(true);
        expect(harness.subUploads.filter((u) => u.format === GL.RED)).toEqual([
          { yOffset: 0, height: 64, format: GL.RED },
          { yOffset: 64, height: 64, format: GL.RED },
          { yOffset: 128, height: 64, format: GL.RED },
          { yOffset: 192, height: 8, format: GL.RED },
        ]);
        expect(harness.subUploads.filter((u) => u.format === GL.RGBA)).toEqual([
          { yOffset: 136, height: 64, format: GL.RGBA },
          { yOffset: 72, height: 64, format: GL.RGBA },
          { yOffset: 8, height: 64, format: GL.RGBA },
          { yOffset: 0, height: 8, format: GL.RGBA },
        ]);
        expect(harness.verifyMaskMatchesUploadAlpha8Async).toHaveBeenCalledTimes(1);
        expect(harness.invalidate).toHaveBeenCalledTimes(1);
        expect(harness.disposeLayerResource).not.toHaveBeenCalled();
      } finally {
        harness.perfSpy.mockRestore();
      }
    });

    it('fails closed and disposes partial resources when GPU mask residency verification rejects', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: false });
      try {
        const layer = createAdjustmentLayer({ id: 'bad-mask', name: 'Corrupt Mask', width: 16, height: 16, effects: [] });
        layer.hasMask = true;
        const alpha8 = new Uint8Array(16 * 16).fill(128);
        const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 16, 16, alpha8);

        expect(ok).toBe(false);
        expect(harness.invalidate).not.toHaveBeenCalled();
        expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('bad-mask');
        expect(harness.textures.has('bad-mask')).toBe(false);
        expect(harness.masks.has('bad-mask')).toBe(false);
      } finally {
        harness.perfSpy.mockRestore();
      }
    });

    it('fails closed and cleans up when aborted mid-mask-upload', async () => {
      const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 6 });
      try {
        const abort = new AbortController();
        const layer = createAdjustmentLayer({ id: 'aborted-mask', name: 'Aborted Mask', width: 16, height: 200, effects: [] });
        layer.hasMask = true;
        const alpha8 = new Uint8Array(16 * 200).fill(90);
        setTimeout(() => abort.abort(), 0);

        const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 16, 200, alpha8, {
          signal: abort.signal,
          stripRows: 64,
        });

        expect(ok).toBe(false);
        expect(harness.invalidate).not.toHaveBeenCalled();
        expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('aborted-mask');
      } finally {
        harness.perfSpy.mockRestore();
      }
    });
  });

  it('resolves the live layer texture inside captureLayerThumbnailAsync after async module load', async () => {
    const previewTex = texture('preview');
    const fullTex = texture('full');
    let resident: Texture | null = previewTex;
    let resolveLoad!: () => void;
    const gate = new Promise<void>((resolve) => { resolveLoad = resolve; });
    const capturedTextures: Texture[] = [];
    const compositor = Object.create(Compositor.prototype) as {
      disposed: boolean;
      isContextLost: () => boolean;
      trackTransientGpuOp: <T>(op: () => Promise<T>) => Promise<T>;
      resources: { getTexture: (id: string) => Texture | null };
      readback: {
        captureThumbnailAsync: (
          source: Texture | (() => Texture | null),
          maskOnly: boolean,
          width: number,
          height: number,
          signal?: AbortSignal,
        ) => Promise<string | null>;
      };
      captureLayerThumbnailAsync: Compositor['captureLayerThumbnailAsync'];
    };
    compositor.disposed = false;
    compositor.isContextLost = () => false;
    compositor.trackTransientGpuOp = (op) => op();
    compositor.resources = { getTexture: () => resident };
    compositor.readback = {
      captureThumbnailAsync: async (source) => {
        await gate;
        const resolved = typeof source === 'function' ? source() : source;
        if (!resolved) return null;
        capturedTextures.push(resolved);
        return 'data:image/png;base64,ok';
      },
    };

    const layer = createRasterLayer({ id: 'photo-1', name: 'Photo', width: 20, height: 10 });
    const pending = compositor.captureLayerThumbnailAsync(layer, false, 40, 20);
    // Simulate progressive full-resolution upload replacing the preview texture before readback loads.
    resident = fullTex;
    resolveLoad();
    await expect(pending).resolves.toBe('data:image/png;base64,ok');
    expect(capturedTextures).toEqual([fullTex]);
  });
});
