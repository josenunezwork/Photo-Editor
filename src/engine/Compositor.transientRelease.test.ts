import { describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';

import { Compositor } from './Compositor';
import type { Framebuffer } from './gl/framebuffer';
import { createAdjustmentNode } from './ops/registry';

interface MockTex {
  id: number;
  width: number;
  height: number;
  pixels: Float32Array | null;
}

interface MockFbo {
  id: number;
  colorTex: MockTex | null;
}

interface MockProgram {
  id: number;
  kind: 'copy' | 'composite' | 'exposure' | 'other';
  uniforms: Map<string, unknown>;
}

function createMockWebGL2(opts: { simulatePixels?: boolean } = {}) {
  const simulatePixels = opts.simulatePixels ?? false;
  let nextId = 1;
  let activeUnit = 0;
  const boundTextures = new Map<number, MockTex | null>();
  let boundFbo: MockFbo | null = null;
  let currentProgram: MockProgram | null = null;
  let clearColorVal: [number, number, number, number] = [0, 0, 0, 0];
  let viewportRect: [number, number, number, number] = [0, 0, 1, 1];
  let scissorEnabled = false;
  let scissorRect: [number, number, number, number] = [0, 0, 0, 0];
  const shaderSources = new Map<object, string>();
  const programShaders = new Map<MockProgram, string[]>();
  const uniformLocations = new Map<object, { program: MockProgram; name: string }>();

  const GL = {
    ARRAY_BUFFER: 0x8892,
    ACTIVE_TEXTURE: 0x84e0,
    BLEND: 0x0be2,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_BUFFER_BIT: 0x4000,
    COMPILE_STATUS: 0x8b81,
    CURRENT_PROGRAM: 0x8b8d,
    DEPTH_TEST: 0x0b71,
    FLOAT: 0x1406,
    FRAGMENT_SHADER: 0x8b30,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    HALF_FLOAT: 0x140b,
    LINEAR: 0x2601,
    LINK_STATUS: 0x8b82,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    NONE: 0,
    R16F: 0x822d,
    R8: 0x8229,
    READ_FRAMEBUFFER: 0x8ca8,
    RED: 0x1903,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA32F: 0x8814,
    RGBA8: 0x8058,
    SCISSOR_BOX: 0x0c10,
    SCISSOR_TEST: 0x0c11,
    STATIC_DRAW: 0x88e4,
    STENCIL_TEST: 0x0b90,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TRIANGLES: 0x0004,
    TRIANGLE_STRIP: 0x0005,
    UNPACK_ALIGNMENT: 0x0cf5,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNSIGNED_BYTE: 0x1401,
    VERTEX_SHADER: 0x8b31,
    VIEWPORT: 0x0ba2,
  } as const;

  const detectProgramKind = (sources: string[]): MockProgram['kind'] => {
    const joined = sources.join('\n');
    if (joined.includes('uFIndex') && joined.includes('uBase') && joined.includes('uLayer')) {
      return 'composite';
    }
    if (joined.includes('uExposure') && joined.includes('uBlackLevel')) {
      return 'exposure';
    }
    if (joined.includes('uSource') && !joined.includes('uBase')) {
      return 'copy';
    }
    return 'other';
  };

  const pixelBounds = (w: number, h: number) => {
    if (!scissorEnabled) return { x0: 0, y0: 0, x1: w, y1: h };
    const [sx, sy, sw, sh] = scissorRect;
    return {
      x0: Math.max(0, Math.min(w, sx)),
      y0: Math.max(0, Math.min(h, sy)),
      x1: Math.max(0, Math.min(w, sx + sw)),
      y1: Math.max(0, Math.min(h, sy + sh)),
    };
  };

  const runSimulatedDraw = () => {
    if (!simulatePixels || !boundFbo?.colorTex || !currentProgram) return;
    const dst = boundFbo.colorTex;
    if (!dst.pixels) return;
    const w = dst.width;
    const h = dst.height;
    const { x0, y0, x1, y1 } = pixelBounds(w, h);

    if (currentProgram.kind === 'copy') {
      const unit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
      const src = boundTextures.get(unit);
      if (!src?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          dst.pixels[i] = src.pixels[i]!;
          dst.pixels[i + 1] = src.pixels[i + 1]!;
          dst.pixels[i + 2] = src.pixels[i + 2]!;
          dst.pixels[i + 3] = src.pixels[i + 3]!;
        }
      }
      return;
    }

    if (currentProgram.kind === 'exposure') {
      const unit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
      const src = boundTextures.get(unit);
      const exposure = (currentProgram.uniforms.get('uExposure') as number | undefined) ?? 0;
      const factor = Math.pow(2, exposure);
      if (!src?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          dst.pixels[i] = src.pixels[i]! * factor;
          dst.pixels[i + 1] = src.pixels[i + 1]! * factor;
          dst.pixels[i + 2] = src.pixels[i + 2]! * factor;
          dst.pixels[i + 3] = src.pixels[i + 3]!;
        }
      }
      return;
    }

    if (currentProgram.kind === 'composite') {
      const baseUnit = (currentProgram.uniforms.get('uBase') as number | undefined) ?? 0;
      const layerUnit = (currentProgram.uniforms.get('uLayer') as number | undefined) ?? 1;
      const opacity = (currentProgram.uniforms.get('uOpacity') as number | undefined) ?? 1;
      const base = boundTextures.get(baseUnit);
      const layer = boundTextures.get(layerUnit);
      if (!base?.pixels || !layer?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          const dr = base.pixels[i]!;
          const dg = base.pixels[i + 1]!;
          const db = base.pixels[i + 2]!;
          const da = base.pixels[i + 3]!;
          const sr = layer.pixels[i]!;
          const sg = layer.pixels[i + 1]!;
          const sb = layer.pixels[i + 2]!;
          const sa = layer.pixels[i + 3]! * opacity;
          const outA = sa + da * (1 - sa);
          if (outA <= 0) {
            dst.pixels[i] = 0;
            dst.pixels[i + 1] = 0;
            dst.pixels[i + 2] = 0;
            dst.pixels[i + 3] = 0;
          } else {
            dst.pixels[i] = (sr * sa + dr * da * (1 - sa)) / outA;
            dst.pixels[i + 1] = (sg * sa + dg * da * (1 - sa)) / outA;
            dst.pixels[i + 2] = (sb * sa + db * da * (1 - sa)) / outA;
            dst.pixels[i + 3] = outA;
          }
        }
      }
    }
  };

  const gl = {
    ...GL,
    drawingBufferWidth: 1440,
    drawingBufferHeight: 900,
    getExtension: (name: string) => (name === 'EXT_color_buffer_float' ? {} : null),
    getParameter: (param: number) => {
      if (param === GL.MAX_TEXTURE_SIZE) return 16384;
      if (param === GL.ACTIVE_TEXTURE) return GL.TEXTURE0 + activeUnit;
      if (param === GL.FRAMEBUFFER_BINDING) return boundFbo;
      if (param === GL.CURRENT_PROGRAM) return currentProgram;
      if (param === GL.TEXTURE_BINDING_2D) return boundTextures.get(activeUnit) ?? null;
      if (param === GL.VIEWPORT) return new Int32Array(viewportRect);
      if (param === GL.SCISSOR_BOX) return new Int32Array(scissorRect);
      return 0;
    },
    isContextLost: () => false,
    getError: () => GL.NO_ERROR,
    enable: (cap: number) => {
      if (cap === GL.SCISSOR_TEST) scissorEnabled = true;
    },
    disable: (cap: number) => {
      if (cap === GL.SCISSOR_TEST) scissorEnabled = false;
    },
    isEnabled: (cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled,
    scissor: (x: number, y: number, w: number, h: number) => {
      scissorRect = [x, y, w, h];
    },
    viewport: (x: number, y: number, w: number, h: number) => {
      viewportRect = [x, y, w, h];
    },
    pixelStorei: () => undefined,
    clearColor: (r: number, g: number, b: number, a: number) => {
      clearColorVal = [r, g, b, a];
    },
    clear: () => {
      if (!simulatePixels || !boundFbo?.colorTex?.pixels) return;
      const dst = boundFbo.colorTex;
      const w = dst.width;
      const h = dst.height;
      const { x0, y0, x1, y1 } = pixelBounds(w, h);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          dst.pixels![i] = clearColorVal[0];
          dst.pixels![i + 1] = clearColorVal[1];
          dst.pixels![i + 2] = clearColorVal[2];
          dst.pixels![i + 3] = clearColorVal[3];
        }
      }
    },
    createShader: () => ({ id: nextId++ }),
    shaderSource: (shader: object, source: string) => {
      shaderSources.set(shader, source);
    },
    compileShader: () => undefined,
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => undefined,
    createProgram: (): MockProgram => {
      const prog: MockProgram = { id: nextId++, kind: 'other', uniforms: new Map() };
      programShaders.set(prog, []);
      return prog;
    },
    attachShader: (program: MockProgram, shader: object) => {
      const list = programShaders.get(program) ?? [];
      list.push(shaderSources.get(shader) ?? '');
      programShaders.set(program, list);
    },
    linkProgram: (program: MockProgram) => {
      program.kind = detectProgramKind(programShaders.get(program) ?? []);
    },
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => undefined,
    useProgram: (program: MockProgram | null) => {
      currentProgram = program;
    },
    getUniformLocation: (program: MockProgram, name: string) => {
      const loc = { program, name };
      uniformLocations.set(loc, loc);
      return loc;
    },
    uniform1i: (loc: object | null, v: number) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, v);
    },
    uniform1f: (loc: object | null, v: number) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, v);
    },
    uniform2f: (loc: object | null, a: number, b: number) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, [a, b]);
    },
    uniform3f: (loc: object | null, a: number, b: number, c: number) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, [a, b, c]);
    },
    uniform4f: (loc: object | null, a: number, b: number, c: number, d: number) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, [a, b, c, d]);
    },
    uniform2fv: () => undefined,
    uniform3fv: () => undefined,
    uniform4fv: () => undefined,
    uniformMatrix3fv: () => undefined,
    uniform1iv: () => undefined,
    uniform1fv: () => undefined,
    createVertexArray: () => ({ id: nextId++ }),
    bindVertexArray: () => undefined,
    deleteVertexArray: () => undefined,
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer: () => undefined,
    bufferData: () => undefined,
    deleteBuffer: () => undefined,
    enableVertexAttribArray: () => undefined,
    vertexAttribPointer: () => undefined,
    activeTexture: (unit: number) => {
      activeUnit = unit - GL.TEXTURE0;
    },
    createTexture: (): MockTex => ({ id: nextId++, width: 0, height: 0, pixels: null }),
    bindTexture: (_target: number, texture: MockTex | null) => {
      boundTextures.set(activeUnit, texture);
    },
    texParameteri: () => undefined,
    texImage2D: (
      _target: number,
      _level: number,
      _internalFormat: number,
      width: number,
      height: number,
      _border: number,
      _format: number,
      _type: number,
      data?: ArrayBufferView | null,
    ) => {
      const tex = boundTextures.get(activeUnit);
      if (!tex) return;
      tex.width = width;
      tex.height = height;
      if (simulatePixels) {
        tex.pixels = new Float32Array(width * height * 4);
        if (data instanceof Float32Array) {
          tex.pixels.set(data.subarray(0, tex.pixels.length));
        } else if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) {
          for (let i = 0; i < tex.pixels.length && i < data.length; i += 1) {
            tex.pixels[i] = data[i]! / 255;
          }
        }
      }
    },
    texSubImage2D: () => undefined,
    copyTexSubImage2D: () => undefined,
    deleteTexture: () => undefined,
    createFramebuffer: (): MockFbo => ({ id: nextId++, colorTex: null }),
    bindFramebuffer: (_target: number, fb: MockFbo | null) => {
      boundFbo = fb;
    },
    framebufferTexture2D: (
      _target: number,
      _attachment: number,
      _textarget: number,
      texture: MockTex | null,
    ) => {
      if (boundFbo) boundFbo.colorTex = texture;
    },
    checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
    deleteFramebuffer: () => undefined,
    drawArrays: () => {
      runSimulatedDraw();
    },
    drawElements: () => {
      runSimulatedDraw();
    },
    finish: () => undefined,
    flush: () => undefined,
  } as unknown as WebGL2RenderingContext;

  const canvas = {
    width: 1440,
    height: 900,
    getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
  } as unknown as HTMLCanvasElement;

  return { canvas, gl };
}

function readFbPixels(fb: Framebuffer): Float32Array {
  const handle = fb.texture.handle as unknown as MockTex;
  if (!handle.pixels) throw new Error('expected simulated pixels');
  return new Float32Array(handle.pixels);
}

function transientBytesFromStats(stats: ReturnType<Compositor['creativeNativeAllocationStats']>): number {
  return stats.pool.estimatedTextureBytes
    + stats.captures.retainedBytes
    + stats.accumulatorBytes
    + stats.effectCacheBytes
    + stats.styleCacheBytes
    + stats.placedCopyBytes
    + stats.draftCacheBytes
    + stats.comparisonSnapshotBytes
    + stats.stagingBytes;
}

describe('Compositor.releaseTransientGpuMemory', () => {
  it('frees 24 MP transient VRAM across accumulators, effects, styles, comparison, staging, and pool while keeping source textures intact', () => {
    const mock = createMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const W = 6000;
    const H = 4000;

    const exposure = createAdjustmentNode('exposure');
    const bc = createAdjustmentNode('brightness-contrast');
    const baseLayer: Layer = {
      ...createRasterLayer({ id: 'bg', name: 'BG', width: W, height: H }),
      effects: [
        { ...exposure, params: { ...exposure.params, exposure: 0.4 } },
        { ...bc, params: { ...bc.params, brightness: 0.1, contrast: 0.2 } },
      ],
      styles: [createLayerStyle('stroke')],
    };
    compositor.resources.ensureLayerTexture(baseLayer.id, W, H);
    compositor.resources.ensureLayerTexture('stroke-backup', W, H);

    const doc: Document = {
      ...createDocument({ id: 'doc-24mp', name: '24MP', width: W, height: H, layers: [baseLayer] }),
      revision: 1,
    };

    // Populate accumulators, effect cache, prefix cache, style cache, comparison snapshot, stroke staging, and pool idle FBOs.
    compositor.renderComparison(
      doc,
      { zoom: 0.25, panX: 0, panY: 0 },
      { width: 1440, height: 900, dpr: 1 },
      0.5,
    );
    const rect = { x: 16, y: 16, w: 32, h: 32 };
    compositor.applyCoverageRegionToDrawable(
      baseLayer.id,
      'layer',
      'stroke-backup',
      W,
      H,
      rect,
      new Uint8Array(rect.w * rect.h * 4).fill(255),
      [1, 0, 0, 1],
      0.5,
    );
    const idleLease = compositor.pool.acquire(W, H);
    compositor.pool.release(idleLease);

    const before = compositor.creativeNativeAllocationStats();
    const beforeSourceBytes = before.resources.estimatedTextureBytes;
    const beforeTransientBytes = transientBytesFromStats(before);

    expect(beforeSourceBytes).toBe(2 * W * H * 8); // 384 MB resident source layer + stroke-backup
    expect(before.accumulatorBytes).toBe(2 * W * H * 8); // 384 MB accumulators
    expect(before.effectCacheBytes).toBeGreaterThanOrEqual(W * H * 8); // >= 192 MB effect cache
    expect(before.comparisonSnapshotBytes).toBe(1440 * 900 * 4);
    expect(before.stagingBytes).toBe(W * H * 4); // 96 MB coverage buffer
    expect(before.pool.estimatedTextureBytes).toBeGreaterThan(0);
    expect(beforeTransientBytes).toBeGreaterThanOrEqual(800_000_000);

    // (a) Direct transient release (Hub return / 5 s hidden).
    compositor.releaseTransientGpuMemory();
    const afterRelease = compositor.creativeNativeAllocationStats();
    expect(transientBytesFromStats(afterRelease)).toBe(0);
    expect(afterRelease.accumulatorBytes).toBe(0);
    expect(afterRelease.effectCacheBytes).toBe(0);
    expect(afterRelease.styleCacheBytes).toBe(0);
    expect(afterRelease.placedCopyBytes).toBe(0);
    expect(afterRelease.draftCacheBytes).toBe(0);
    expect(afterRelease.comparisonSnapshotBytes).toBe(0);
    expect(afterRelease.stagingBytes).toBe(0);
    expect(afterRelease.pool.estimatedTextureBytes).toBe(0);
    // Resident source layer textures stay intact.
    expect(afterRelease.resources.estimatedTextureBytes).toBe(beforeSourceBytes);
    expect(compositor.resources.getTexture(baseLayer.id)).not.toBeNull();

    // (b) Active tab switch (`releaseDocumentPagingResources(..., true)`) also frees ops caches + comparison snapshot.
    compositor.renderComparison(
      { ...doc, revision: 2 },
      { zoom: 0.25, panX: 0, panY: 0 },
      { width: 1440, height: 900, dpr: 1 },
      0.5,
    );
    expect(compositor.creativeNativeAllocationStats().effectCacheBytes).toBeGreaterThan(0);
    expect(compositor.creativeNativeAllocationStats().comparisonSnapshotBytes).toBe(1440 * 900 * 4);
    compositor.releaseDocumentPagingResources(doc.id, [], true);
    expect(transientBytesFromStats(compositor.creativeNativeAllocationStats())).toBe(0);

    // (c) Closing the last tab (`clear()`) frees accumulators, ops caches, comparison snapshot, and idle pool FBOs.
    compositor.renderComparison(
      { ...doc, revision: 3 },
      { zoom: 0.25, panX: 0, panY: 0 },
      { width: 1440, height: 900, dpr: 1 },
      0.5,
    );
    expect(transientBytesFromStats(compositor.creativeNativeAllocationStats())).toBeGreaterThan(0);
    compositor.clear({ width: 1440, height: 900, dpr: 1 });
    expect(transientBytesFromStats(compositor.creativeNativeAllocationStats())).toBe(0);

    compositor.dispose();
  });

  it('recomposites byte-for-byte identically after releaseTransientGpuMemory()', () => {
    const mock = createMockWebGL2({ simulatePixels: true });
    const compositor = new Compositor(mock.canvas);
    const W = 64;
    const H = 48;

    const exposure = createAdjustmentNode('exposure');
    const bg = createRasterLayer({ id: 'bg', name: 'BG', width: W, height: H });
    const fg: Layer = {
      ...createRasterLayer({ id: 'fg', name: 'FG', width: W, height: H, opacity: 0.65 }),
      effects: [{ ...exposure, params: { ...exposure.params, exposure: 0.5 } }],
    };

    const bgPixels = new Uint8Array(W * H * 4);
    const fgPixels = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      bgPixels[i * 4] = (i * 11) % 251;
      bgPixels[i * 4 + 1] = (i * 17) % 251;
      bgPixels[i * 4 + 2] = (i * 23) % 251;
      bgPixels[i * 4 + 3] = 255;
      fgPixels[i * 4] = (i * 29) % 251;
      fgPixels[i * 4 + 1] = (i * 31) % 251;
      fgPixels[i * 4 + 2] = (i * 37) % 251;
      fgPixels[i * 4 + 3] = 200;
    }

    const bgTex = compositor.resources.ensureLayerTexture(bg.id, W, H).handle as unknown as MockTex;
    const fgTex = compositor.resources.ensureLayerTexture(fg.id, W, H).handle as unknown as MockTex;
    bgTex.pixels = Float32Array.from(bgPixels, (v) => v / 255);
    fgTex.pixels = Float32Array.from(fgPixels, (v) => v / 255);

    const doc: Document = {
      ...createDocument({ id: 'doc-exact', name: 'Exact', width: W, height: H, layers: [bg, fg] }),
      revision: 1,
    };

    const beforePixels = readFbPixels(compositor.composite(doc));
    expect(transientBytesFromStats(compositor.creativeNativeAllocationStats())).toBeGreaterThan(0);

    compositor.releaseTransientGpuMemory();
    expect(transientBytesFromStats(compositor.creativeNativeAllocationStats())).toBe(0);

    const afterPixels = readFbPixels(compositor.composite(doc));
    expect(afterPixels.length).toBe(beforePixels.length);
    for (let i = 0; i < beforePixels.length; i += 1) {
      expect(afterPixels[i]).toBe(beforePixels[i]);
    }

    compositor.dispose();
  });

  it('reports active async GPU readbacks via hasActiveTransientGpuOp() until they settle', async () => {
    const mock = createMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const W = 32;
    const H = 32;
    const bg = createRasterLayer({ id: 'bg', name: 'BG', width: W, height: H });
    compositor.resources.ensureLayerTexture(bg.id, W, H);
    const doc = createDocument({ id: 'doc-read', name: 'Read', width: W, height: H, layers: [bg] });

    let resolveReadback: ((value: { width: number; height: number; data: Uint8Array } | null) => void) | null = null;
    const readback = (compositor as unknown as {
      readback: { readTextureRegionSrgbAsync: () => Promise<{ width: number; height: number; data: Uint8Array } | null> };
    }).readback;
    readback.readTextureRegionSrgbAsync = () => new Promise((resolve) => {
      resolveReadback = resolve;
    });

    expect(compositor.hasActiveTransientGpuOp()).toBe(false);
    const pending = compositor.readCompositeRegionPixelsSrgbAsync(doc, { x: 0, y: 0, w: W, h: H });
    expect(compositor.hasActiveTransientGpuOp()).toBe(true);

    resolveReadback!({ width: W, height: H, data: new Uint8Array(W * H * 4) });
    await pending;
    expect(compositor.hasActiveTransientGpuOp()).toBe(false);

    // Context-loss checkpoint capture also marks hasActiveTransientGpuOp() until settled.
    let resolveCheckpoint: ((value: { snapshot: unknown; stats: unknown }) => void) | null = null;
    const residentCheckpoint = (compositor as unknown as {
      residentCheckpoint: { capture: (...args: unknown[]) => Promise<{ snapshot: unknown; stats: unknown }> };
    }).residentCheckpoint;
    residentCheckpoint.capture = () => new Promise((resolve) => {
      resolveCheckpoint = resolve;
    });

    const pendingCheckpoint = compositor.captureResidentResourceSnapshotAsync(1024 * 1024);
    expect(compositor.hasActiveTransientGpuOp()).toBe(true);

    resolveCheckpoint!({ snapshot: { resources: [], selection: null }, stats: { readBytes: 0, reusedBytes: 0 } });
    await pendingCheckpoint;
    expect(compositor.hasActiveTransientGpuOp()).toBe(false);

    // The caller's "about to rewrite your last checkpoint" callback reaches the capture that does the rewriting.
    const onRewritePrevious = vi.fn();
    let received: unknown = null;
    residentCheckpoint.capture = (...args: unknown[]) => {
      received = args[5];
      return Promise.resolve({ snapshot: { resources: [], selection: null }, stats: { readBytes: 0, reusedBytes: 0 } });
    };
    await compositor.captureResidentResourceSnapshotAsync(1024 * 1024, undefined, onRewritePrevious);
    expect(received).toBe(onRewritePrevious);

    compositor.dispose();
  });

  it('retires OpExecutor drag caches after 15 s via pool.retireIdle and accounts for cachedIntermediateBlur in effectCacheBytes', () => {
    const mock = createMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const W = 6000;
    const H = 4000;
    const singleFboBytes = W * H * 8; // 192,000,000 B

    const exposure = createAdjustmentNode('exposure');
    const unsharp = createAdjustmentNode('unsharp-mask');
    const layer: Layer = {
      ...createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H }),
      effects: [
        { ...exposure, params: { ...exposure.params, exposure: 0.3 } },
        { ...unsharp, params: { ...unsharp.params, stdDev: 4, scale: 1.0, threshold: 0 } },
      ],
    };
    compositor.resources.ensureLayerTexture(layer.id, W, H);
    const doc: Document = {
      ...createDocument({ id: 'doc-drag', name: 'Drag', width: W, height: H, layers: [layer] }),
      revision: 1,
    };

    compositor.composite(doc);
    // Exposure + Unsharp Mask holds layerCache + prefixCache + cachedIntermediateBlur (576 MB at 24 MP).
    expect(compositor.creativeNativeAllocationStats().effectCacheBytes).toBe(3 * singleFboBytes);
    expect(compositor.pool.nextIdleRetirementDelayMs(1_000)).toBe(15_000);

    compositor.pool.retireIdle(1_000);
    compositor.pool.retireIdle(15_999);
    expect(compositor.creativeNativeAllocationStats().effectCacheBytes).toBe(3 * singleFboBytes);

    compositor.pool.retireIdle(16_000);
    // Drag caches (prefixCache + cachedIntermediateBlur = 384 MB) retired; layerCache (192 MB) stays warm.
    expect(compositor.creativeNativeAllocationStats().effectCacheBytes).toBe(singleFboBytes);

    compositor.dispose();
  });
});

describe('Compositor.disposeLayerResource', () => {
  const W = 6000;
  const H = 4000;

  function zoomedOutRenderer() {
    const compositor = new Compositor(createMockWebGL2().canvas);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
    compositor.resources.ensureLayerTexture(layer.id, W, H);
    compositor.render(
      createDocument({ id: 'doc', name: 'Doc', width: W, height: H, layers: [layer] }),
      { zoom: 0.14, panX: 0, panY: 0 },
      { width: 1440, height: 900, dpr: 1 },
    );
    const pyramid = (compositor as unknown as { displayPyramid: { invalidateSource(texture: unknown): void } | null }).displayPyramid;
    expect(pyramid).not.toBeNull();
    return { compositor, invalidateSource: vi.spyOn(pyramid!, 'invalidateSource') };
  }

  it('removes the disk page of a paged background layer after a zoomed-out render, without reading its pixels', () => {
    const { compositor } = zoomedOutRenderer();
    const page = { remove: vi.fn(async () => undefined) };
    const paged = (compositor.resources as unknown as { pagedResources: Map<string, unknown> }).pagedResources;
    paged.set('cold', page);
    compositor.resources.rememberDocumentResourceIds('cold-doc', ['cold']);
    expect(() => compositor.resources.getTexture('cold')).toThrow('Load the local photo page');

    expect(() => compositor.disposeLayerResource('cold')).not.toThrow();

    expect(page.remove).toHaveBeenCalledTimes(1);
    expect(compositor.resources.isLayerResourcePaged('cold')).toBe(false);
    expect(compositor.resources.documentResourceIds('cold-doc')).toBeUndefined();
    expect(compositor.resources.getTexture('photo')).not.toBeNull();
    compositor.dispose();
  });

  it('still drops the zoomed-out copy of a resident layer before destroying its texture', () => {
    const { compositor, invalidateSource } = zoomedOutRenderer();
    const texture = compositor.resources.getTexture('photo');
    compositor.disposeLayerResource('photo');
    expect(invalidateSource).toHaveBeenCalledWith(texture);
    compositor.dispose();
  });

  it("frees the painted layer's recycled backups, coverage, region and Liquify staging, and nobody else's", () => {
    const { compositor } = zoomedOutRenderer();
    const w = 512;
    const h = 512;
    const rect = { x: 0, y: 0, w: 32, h: 32 };
    const rgba = new Uint8Array(rect.w * rect.h * 4).fill(255);
    const internals = compositor as unknown as {
      recycledBackupTexture: unknown; recycledBackupSourceId: string | null;
      recycledMaskBackupTexture: unknown; recycledMaskBackupSourceId: string | null;
      liquifyTexture: unknown; liquifyShadowData: unknown; liquifyDirtyBounds: unknown;
    };
    for (const id of ['layer-a', 'layer-b', 'backup']) compositor.resources.ensureLayerTexture(id, w, h);
    const paintOn = (id: string) => {
      compositor.applyCoverageRegionToDrawable(id, 'layer', 'backup', w, h, rect, rgba, [1, 0, 0, 1], 1);
      expect(compositor.applyImageRegionToDrawable(id, 'layer', 'backup', w, h, rect, rgba, 1)).toBe(true);
      compositor.applyDisplacementWarp(id, 'backup', 4, 4, new Float32Array(32).fill(1));
      internals.recycledBackupTexture = compositor.resources.takeLayerTexture(
        (compositor.resources.ensureLayerTexture('spare', w, h), 'spare'));
      internals.recycledBackupSourceId = id;
      compositor.resources.createMaskBackupTexture('spare-mask', w, h);
      internals.recycledMaskBackupTexture = compositor.resources.takeLayerTexture('spare-mask');
      internals.recycledMaskBackupSourceId = id;
    };
    paintOn('layer-a');
    const painted = compositor.creativeNativeAllocationStats().stagingBytes;
    expect(painted).toBe(w * h * (4 + 8 + 4) + 256 * 256 * 4);

    compositor.disposeLayerResource('layer-b');
    expect(compositor.creativeNativeAllocationStats().stagingBytes).toBe(painted);
    expect(internals.liquifyShadowData).not.toBeNull();

    compositor.disposeLayerResource('layer-a');
    expect(compositor.creativeNativeAllocationStats().stagingBytes).toBe(0);
    // The grid texture holds the old displacement, so it may not outlive the shadow that says where it is.
    expect([internals.liquifyTexture, internals.liquifyShadowData, internals.liquifyDirtyBounds]).toEqual([null, null, null]);
    compositor.dispose();
  });
});
