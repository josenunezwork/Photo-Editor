import { describe, expect, it, vi } from 'vitest';

import { Compositor } from './Compositor';
import { LayerStyleRenderer } from './LayerStyleRenderer';
import type { Texture } from './gl/texture';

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
});
