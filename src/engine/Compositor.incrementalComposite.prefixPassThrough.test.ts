import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  type Layer,
} from '@/model/Layer';

import { Compositor } from './Compositor';
import type { Framebuffer } from './gl/framebuffer';

interface GlCounters {
  draws: number;
  shadedPixels: number;
  createFramebuffer: number;
  checkFramebufferStatus: number;
  getParameter: number;
  deleteFramebuffer: number;
  deleteTexture: number;
}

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
  kind: 'copy' | 'composite' | 'adjustment-mix' | 'exposure' | 'other';
  uniforms: Map<string, unknown>;
}

function createCountingMockWebGL2(opts: { simulatePixels?: boolean } = {}) {
  const simulatePixels = opts.simulatePixels ?? false;
  const counters: GlCounters = {
    draws: 0,
    shadedPixels: 0,
    createFramebuffer: 0,
    checkFramebufferStatus: 0,
    getParameter: 0,
    deleteFramebuffer: 0,
    deleteTexture: 0,
  };
  const resetCounters = () => {
    counters.draws = 0;
    counters.shadedPixels = 0;
    counters.createFramebuffer = 0;
    counters.checkFramebufferStatus = 0;
    counters.getParameter = 0;
    counters.deleteFramebuffer = 0;
    counters.deleteTexture = 0;
  };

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
    if (joined.includes('uAdjusted') && joined.includes('uBase')) {
      return 'adjustment-mix';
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

    if (currentProgram.kind === 'adjustment-mix') {
      const baseUnit = (currentProgram.uniforms.get('uBase') as number | undefined) ?? 0;
      const adjUnit = (currentProgram.uniforms.get('uAdjusted') as number | undefined) ?? 1;
      const opacity = (currentProgram.uniforms.get('uOpacity') as number | undefined) ?? 1;
      const base = boundTextures.get(baseUnit);
      const adj = boundTextures.get(adjUnit);
      if (!base?.pixels || !adj?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          dst.pixels[i] = base.pixels[i]! * (1 - opacity) + adj.pixels[i]! * opacity;
          dst.pixels[i + 1] = base.pixels[i + 1]! * (1 - opacity) + adj.pixels[i + 1]! * opacity;
          dst.pixels[i + 2] = base.pixels[i + 2]! * (1 - opacity) + adj.pixels[i + 2]! * opacity;
          dst.pixels[i + 3] = base.pixels[i + 3]!;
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
      counters.getParameter += 1;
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
    uniform2fv: (loc: object | null, v: Float32Array | number[]) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, Array.from(v));
    },
    uniform3fv: (loc: object | null, v: Float32Array | number[]) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, Array.from(v));
    },
    uniform4fv: (loc: object | null, v: Float32Array | number[]) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, Array.from(v));
    },
    uniformMatrix3fv: (loc: object | null, _transpose: boolean, v: Float32Array | number[]) => {
      const info = loc ? uniformLocations.get(loc) : undefined;
      if (info) info.program.uniforms.set(info.name, Array.from(v));
    },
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
    deleteTexture: () => {
      counters.deleteTexture += 1;
    },
    createFramebuffer: (): MockFbo => {
      counters.createFramebuffer += 1;
      return { id: nextId++, colorTex: null };
    },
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
    checkFramebufferStatus: () => {
      counters.checkFramebufferStatus += 1;
      return GL.FRAMEBUFFER_COMPLETE;
    },
    deleteFramebuffer: () => {
      counters.deleteFramebuffer += 1;
    },
    drawArrays: () => {
      counters.draws += 1;
      counters.shadedPixels += viewportRect[2] * viewportRect[3];
      runSimulatedDraw();
    },
    drawElements: () => {
      counters.draws += 1;
      counters.shadedPixels += viewportRect[2] * viewportRect[3];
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

  const readMockTexturePixels = (fb: Framebuffer): Float32Array => {
    const tex = fb.texture.handle as unknown as MockTex;
    if (!tex.pixels) throw new Error('Expected simulated pixels on framebuffer texture');
    return new Float32Array(tex.pixels);
  };

  return { gl, canvas, counters, resetCounters, readMockTexturePixels };
}

function makeSyntheticRgba(width: number, height: number, seed: number): Float32Array {
  const out = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const fx = (x + 0.5) / width;
      const fy = (y + 0.5) / height;
      out[i] = ((seed * 0.173 + fx * 0.61 + fy * 0.23) % 1);
      out[i + 1] = ((seed * 0.291 + fx * 0.29 + fy * 0.57) % 1);
      out[i + 2] = ((seed * 0.419 + fx * 0.43 + fy * 0.37) % 1);
      out[i + 3] = 0.25 + 0.7 * ((seed * 0.13 + fx * 0.5 + fy * 0.5) % 1);
    }
  }
  return out;
}

function seedLayerTexture(
  compositor: Compositor,
  layerId: string,
  width: number,
  height: number,
  pixels?: Float32Array,
): void {
  const resources = (compositor as unknown as {
    resources: {
      ensureLayerTexture: (id: string, w: number, h: number) => {
        handle: unknown;
      };
    };
  }).resources;
  const tex = resources.ensureLayerTexture(layerId, width, height);
  if (pixels) {
    const mockTex = tex.handle as unknown as MockTex;
    mockTex.pixels = new Float32Array(pixels);
  }
}

function assertBitIdentical(actual: Float32Array, expected: Float32Array, label: string): void {
  expect(actual.length, `${label}: length`).toBe(expected.length);
  let maxAbsDiff = 0;
  let firstMismatch = -1;
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i]!;
    const b = expected[i]!;
    if (!Object.is(a, b) && !(a === 0 && b === 0)) {
      const diff = Math.abs(a - b);
      if (diff > maxAbsDiff) maxAbsDiff = diff;
      if (firstMismatch < 0) firstMismatch = i;
    }
  }
  expect(
    firstMismatch,
    `${label}: first mismatch at index ${firstMismatch} (actual=${actual[firstMismatch]}, expected=${expected[firstMismatch]}, maxAbsDiff=${maxAbsDiff})`,
  ).toBe(-1);
}

describe('pass-through group direct ping-pong & arbitrary-depth prefix composite', () => {
  it('composites two pass-through groups on 6000x4000 in 3 draws with 0 pooled FBOs or copies', () => {
    const mock = createCountingMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const W = 6000;
    const H = 4000;

    const bg = createRasterLayer({ id: 'bg', name: 'BG', width: W, height: H });
    const g1 = createGroupLayer({ id: 'g1', name: 'G1', width: W, height: H, blendMode: 'pass-through' });
    const c1 = createRasterLayer({ id: 'c1', name: 'C1', width: W, height: H, parentId: 'g1', opacity: 0.7 });
    const g2 = createGroupLayer({ id: 'g2', name: 'G2', width: W, height: H, blendMode: 'pass-through' });
    const c2 = createRasterLayer({ id: 'c2', name: 'C2', width: W, height: H, parentId: 'g2', opacity: 0.5 });

    seedLayerTexture(compositor, 'bg', W, H);
    seedLayerTexture(compositor, 'c1', W, H);
    seedLayerTexture(compositor, 'c2', W, H);

    const doc = createDocument({
      id: 'pt-doc',
      name: 'Pass-through benchmark',
      width: W,
      height: H,
      layers: [bg, g1, c1, g2, c2],
    });

    // Warm up accumulators once, then invalidate and measure a full composite of 2 pass-through groups.
    compositor.composite(doc);
    compositor.invalidate();
    mock.resetCounters();

    compositor.composite(doc);

    expect(mock.counters.draws).toBe(3);
    expect(mock.counters.shadedPixels).toBe(3 * W * H);
    expect(mock.counters.createFramebuffer).toBe(0);
    expect(mock.counters.checkFramebufferStatus).toBe(0);
    expect(mock.counters.getParameter).toBe(0);

    compositor.dispose();
  });

  it('reuses a detached prefix checkpoint on 8-layer 6000x4000 edits at idx 6 and idx 2', () => {
    const mock = createCountingMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const W = 6000;
    const H = 4000;

    const baseLayers: Layer[] = Array.from({ length: 8 }, (_, i) =>
      createRasterLayer({ id: `L${i}`, name: `L${i}`, width: W, height: H, opacity: 0.9 }),
    );
    for (const layer of baseLayers) {
      seedLayerTexture(compositor, layer.id, W, H);
    }

    let currentLayers: Layer[] = baseLayers;
    const withOpacity = (idx: number, opacity: number, rev: number): Document => {
      currentLayers = currentLayers.map((l, i) => (i === idx ? { ...l, opacity } : l));
      return {
        ...createDocument({
          id: 'eight-layer',
          name: '8 layers',
          width: W,
          height: H,
          layers: currentLayers,
        }),
        revision: rev,
      };
    };

    // Frame 0: initial full composite (8 draws, no prefix FBO allocated).
    compositor.composite(withOpacity(7, 0.9, 1));
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(2 * W * H * 8);

    // Topmost layer edit (idx 7): uses penultimateComposite (1 draw, still 2 accumulators).
    mock.resetCounters();
    compositor.composite(withOpacity(7, 0.8, 2));
    expect(mock.counters.draws).toBe(1);
    expect(mock.counters.shadedPixels).toBe(1 * W * H);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(2 * W * H * 8);

    // Second-from-top edit (idx 6): Frame 1 checkpoints 0..5 via zero-copy swap (8 draws, 0 copy draws).
    mock.resetCounters();
    compositor.composite(withOpacity(6, 0.7, 3));
    expect(mock.counters.draws).toBe(8);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);

    // Subsequent idx 6 slider drag frames: start directly at idx 6 -> 2 draws (48 MP), 0 FBO allocs.
    mock.resetCounters();
    compositor.composite(withOpacity(6, 0.6, 4));
    expect(mock.counters.draws).toBe(2);
    expect(mock.counters.shadedPixels).toBe(2 * W * H);
    expect(mock.counters.createFramebuffer).toBe(0);
    expect(mock.counters.checkFramebufferStatus).toBe(0);

    // Switch to middle layer (idx 2): Frame 1 reuses existing prefix FBO (0 new FBO allocs), 8 draws.
    mock.resetCounters();
    compositor.composite(withOpacity(2, 0.5, 5));
    expect(mock.counters.draws).toBe(8);
    expect(mock.counters.createFramebuffer).toBe(0);

    // Subsequent idx 2 slider drag frames: start directly at idx 2 -> 6 draws (144 MP), 0 FBO allocs.
    mock.resetCounters();
    compositor.composite(withOpacity(2, 0.4, 6));
    expect(mock.counters.draws).toBe(6);
    expect(mock.counters.shadedPixels).toBe(6 * W * H);
    expect(mock.counters.createFramebuffer).toBe(0);

    // Switch forward from idx 2 to idx 6: extends prefix from idx 2 -> 6 draws on transition, then 2 draws.
    mock.resetCounters();
    compositor.composite(withOpacity(6, 0.55, 7));
    expect(mock.counters.draws).toBe(6);
    expect(mock.counters.createFramebuffer).toBe(0);

    mock.resetCounters();
    compositor.composite(withOpacity(6, 0.5, 8));
    expect(mock.counters.draws).toBe(2);
    expect(mock.counters.createFramebuffer).toBe(0);

    compositor.dispose();
  });

  it('caps the detached prefix framebuffer above 24 MP and releases it on paging, clear, and idle retirement', () => {
    // Part 1: > 24 MP cap (6001 x 4000 = 24.004 MP).
    const bigMock = createCountingMockWebGL2();
    const bigCompositor = new Compositor(bigMock.canvas);
    const bigW = 6001;
    const bigH = 4000;
    const bigLayers: Layer[] = Array.from({ length: 4 }, (_, i) =>
      createRasterLayer({ id: `B${i}`, name: `B${i}`, width: bigW, height: bigH }),
    );
    for (const l of bigLayers) seedLayerTexture(bigCompositor, l.id, bigW, bigH);
    const bigDoc = (op: number, rev: number): Document => ({
      ...createDocument({
        id: 'big',
        name: 'big',
        width: bigW,
        height: bigH,
        layers: bigLayers.map((l, i) => (i === 2 ? { ...l, opacity: op } : l)),
      }),
      revision: rev,
    });

    bigCompositor.composite(bigDoc(1, 1));
    bigCompositor.composite(bigDoc(0.8, 2));
    bigMock.resetCounters();
    bigCompositor.composite(bigDoc(0.6, 3));
    expect(bigMock.counters.draws).toBe(4);
    expect(bigCompositor.creativeNativeAllocationStats().accumulatorBytes).toBe(2 * bigW * bigH * 8);
    bigCompositor.dispose();

    // Part 2: Lifecycle release on 24 MP (6000 x 4000) via paging, clear, and pool.retireIdle.
    const mock = createCountingMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const W = 6000;
    const H = 4000;
    const layers: Layer[] = Array.from({ length: 4 }, (_, i) =>
      createRasterLayer({ id: `P${i}`, name: `P${i}`, width: W, height: H }),
    );
    for (const l of layers) seedLayerTexture(compositor, l.id, W, H);
    const makeDoc = (op: number, rev: number): Document => ({
      ...createDocument({
        id: 'doc-life',
        name: 'doc-life',
        width: W,
        height: H,
        layers: layers.map((l, i) => (i === 2 ? { ...l, opacity: op } : l)),
      }),
      revision: rev,
    });

    // Populate prefixComposite.
    compositor.composite(makeDoc(1, 1));
    compositor.composite(makeDoc(0.8, 2));
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);

    // Background paging of an UNRELATED document preserves active prefixComposite.
    compositor.releaseDocumentPagingResources('other-doc', ['X'], false);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);

    // Background paging of THIS document releases its prefixComposite.
    compositor.releaseDocumentPagingResources('doc-life', ['P0'], false);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(2 * W * H * 8);

    // Re-populate prefixComposite and test idle retirement via compositor.pool.retireIdle(nowMs).
    compositor.composite(makeDoc(0.7, 3));
    compositor.composite(makeDoc(0.6, 4));
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);

    compositor.pool.retireIdle(1_000);
    compositor.pool.retireIdle(15_999);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);

    // A prefix hit resets the idle clock.
    compositor.composite(makeDoc(0.5, 5));
    compositor.pool.retireIdle(16_000);
    compositor.pool.retireIdle(30_999);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);

    // After 15,000 ms of quiet, pool.retireIdle frees prefixComposite.
    compositor.pool.retireIdle(31_000);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(2 * W * H * 8);

    // Re-populate and verify clear() releases all composite targets (prefix + accumulators) immediately.
    compositor.composite(makeDoc(0.45, 6));
    compositor.composite(makeDoc(0.4, 7));
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);
    compositor.clear({ width: 1440, height: 900, dpr: 1 });
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(0);

    // Re-populate and verify releaseDocumentPagingResources(..., true) destroys all targets.
    compositor.composite(makeDoc(0.35, 8));
    compositor.composite(makeDoc(0.3, 9));
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(3 * W * H * 8);
    compositor.releaseDocumentPagingResources('doc-life', [], true);
    expect(compositor.creativeNativeAllocationStats().accumulatorBytes).toBe(0);

    compositor.dispose();
  });

  it('keeps scissored compositeRegion bit-identical for 1-child and 2-child pass-through groups with 0 pooled FBOs', () => {
    for (const childCount of [1, 2] as const) {
      const mock = createCountingMockWebGL2({ simulatePixels: true });
      const refMock = createCountingMockWebGL2({ simulatePixels: true });
      const compositor = new Compositor(mock.canvas);
      const reference = new Compositor(refMock.canvas);
      const W = 512;
      const H = 512;

      const bgPx = makeSyntheticRgba(W, H, 1);
      const c1Px = makeSyntheticRgba(W, H, 2);
      const c2Px = makeSyntheticRgba(W, H, 3);
      seedLayerTexture(compositor, 'bg', W, H, bgPx);
      seedLayerTexture(reference, 'bg', W, H, bgPx);
      seedLayerTexture(compositor, 'c1', W, H, c1Px);
      seedLayerTexture(reference, 'c1', W, H, c1Px);
      if (childCount === 2) {
        seedLayerTexture(compositor, 'c2', W, H, c2Px);
        seedLayerTexture(reference, 'c2', W, H, c2Px);
      }

      const layers: Layer[] = [
        createRasterLayer({ id: 'bg', name: 'bg', width: W, height: H, opacity: 1 }),
        createGroupLayer({ id: 'pt', name: 'pt', width: W, height: H, blendMode: 'pass-through' }),
        createRasterLayer({ id: 'c1', name: 'c1', width: W, height: H, parentId: 'pt', opacity: 0.7 }),
        ...(childCount === 2
          ? [createRasterLayer({ id: 'c2', name: 'c2', width: W, height: H, parentId: 'pt', opacity: 0.5 })]
          : []),
      ];
      const doc = createDocument({ id: `reg-pt-${childCount}`, name: 'reg', width: W, height: H, layers });

      compositor.composite(doc);

      // Mutate a 16x16 patch inside c1 (document top-left (10, 10)) and replay regionally.
      const editRect = { x: 10, y: 10, w: 16, h: 16 };
      const mutatePatch = (comp: Compositor) => {
        const res = (comp as unknown as { resources: { getTexture: (id: string) => { handle: unknown } | null } }).resources;
        const tex = res.getTexture('c1')!.handle as unknown as MockTex;
        const px = tex.pixels!;
        for (let y = H - (editRect.y + editRect.h); y < H - editRect.y; y += 1) {
          for (let x = editRect.x; x < editRect.x + editRect.w; x += 1) {
            const i = (y * W + x) * 4;
            px[i] = 0.9;
            px[i + 1] = 0.2;
            px[i + 2] = 0.1;
            px[i + 3] = 0.85;
          }
        }
      };
      mutatePatch(compositor);
      mutatePatch(reference);

      (compositor as unknown as {
        bumpLayerSourceRevisionRegion: (id: string, kind: 'layer' | 'mask', rect: typeof editRect) => void;
      }).bumpLayerSourceRevisionRegion('c1', 'layer', editRect);

      mock.resetCounters();
      const regionFb = compositor.composite(doc);
      expect(compositor.getPerfStats().incrementalComposites).toBe(1);
      // 1-child PT (total 2 draws: bg+c1 -> even -> lands back on cached -> 0 copy-back = 2 draws)
      // 2-child PT (total 3 draws: bg+c1+c2 -> odd -> copy-back = 4 draws, 1 copyTexture FBO)
      expect(compositor.pool.allocationStats().acquired).toBe(0);
      expect(compositor.pool.allocationStats().idle).toBe(0);

      reference.invalidate();
      const expectedFb = reference.composite(doc);
      assertBitIdentical(
        mock.readMockTexturePixels(regionFb),
        refMock.readMockTexturePixels(expectedFb),
        `compositeRegion pt-${childCount}`,
      );

      compositor.dispose();
      reference.dispose();
    }
  });

  it('produces bit-identical composites across pass-through groups (1/2/3 children, nested, last-entry, trailing adjustment) and arbitrary-depth prefix edits', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: true });
    const refMock = createCountingMockWebGL2({ simulatePixels: true });
    const compositor = new Compositor(mock.canvas);
    const reference = new Compositor(refMock.canvas);
    const W = 8;
    const H = 8;

    const rasterIds = ['bg', 'r1', 'g1c1', 'g1c2', 'g2c1', 'g2c2', 'g2c3', 'top'];
    for (let idx = 0; idx < rasterIds.length; idx += 1) {
      const id = rasterIds[idx]!;
      const pixels = makeSyntheticRgba(W, H, idx + 1);
      seedLayerTexture(compositor, id, W, H, pixels);
      seedLayerTexture(reference, id, W, H, pixels);
    }

    const assertMatchesFresh = (doc: Document, label: string) => {
      const actualFb = compositor.composite(doc);
      const actualPixels = mock.readMockTexturePixels(actualFb);

      reference.invalidate();
      const expectedFb = reference.composite(doc);
      const expectedPixels = refMock.readMockTexturePixels(expectedFb);

      assertBitIdentical(actualPixels, expectedPixels, label);
    };

    // 1. Multi-layer stack with pass-through group (2 children) followed by an adjustment layer.
    //    Checks that even-draw pass-through group still updates backdropKey for the adjustment layer.
    const makeAdjScene = (c2Opacity: number, r1Opacity: number, rev: number): Document => ({
      ...createDocument({
        id: 'parity-1',
        name: 'parity-1',
        width: W,
        height: H,
        layers: [
          createRasterLayer({ id: 'bg', name: 'bg', width: W, height: H, opacity: 1 }),
          createRasterLayer({ id: 'r1', name: 'r1', width: W, height: H, opacity: r1Opacity }),
          createGroupLayer({ id: 'g1', name: 'g1', width: W, height: H, blendMode: 'pass-through' }),
          createRasterLayer({ id: 'g1c1', name: 'g1c1', width: W, height: H, parentId: 'g1', opacity: 0.65 }),
          createRasterLayer({ id: 'g1c2', name: 'g1c2', width: W, height: H, parentId: 'g1', opacity: c2Opacity }),
          createAdjustmentLayer({
            id: 'adj1',
            name: 'adj1',
            width: W,
            height: H,
            opacity: 0.75,
            effects: [{ id: 'e1', type: 'exposure', enabled: true, params: { exposure: 0.5, blackLevel: 0 } }],
          }),
          createRasterLayer({ id: 'top', name: 'top', width: W, height: H, opacity: 0.45 }),
        ],
      }),
      revision: rev,
    });

    assertMatchesFresh(makeAdjScene(0.5, 0.8, 1), 'adj-scene initial');
    assertMatchesFresh(makeAdjScene(0.25, 0.8, 2), 'adj-scene edit g1c2 frame 1 (checkpoints 0..1)');
    // Verify prefix hit on g1 (2-child pass-through group at startIndex!) does not overwrite prefixComposite.
    mock.resetCounters();
    assertMatchesFresh(makeAdjScene(0.85, 0.8, 3), 'adj-scene edit g1c2 frame 2 (prefix hit with PT group at startIndex)');
    expect(mock.counters.createFramebuffer).toBe(0);
    // Repeat again to prove prefixComposite remained completely intact after the 2-child PT group ran on it.
    assertMatchesFresh(makeAdjScene(0.15, 0.8, 4), 'adj-scene edit g1c2 frame 3 (prefix still intact)');
    // Edit r1 below the pass-through group (idx 1).
    assertMatchesFresh(makeAdjScene(0.15, 0.35, 5), 'adj-scene edit r1 frame 1');
    assertMatchesFresh(makeAdjScene(0.15, 0.9, 6), 'adj-scene edit r1 frame 2');

    // 2. Last root entry is a pass-through group with 1, 2, or 3 children (penultimateComposite tracking).
    const makeLastPtScene = (childCount: 1 | 2 | 3, firstChildOpacity: number, rev: number): Document => {
      const children: Layer[] = [
        createRasterLayer({ id: 'g2c1', name: 'g2c1', width: W, height: H, parentId: 'g2', opacity: firstChildOpacity }),
      ];
      if (childCount >= 2) {
        children.push(createRasterLayer({ id: 'g2c2', name: 'g2c2', width: W, height: H, parentId: 'g2', opacity: 0.6 }));
      }
      if (childCount >= 3) {
        children.push(createRasterLayer({ id: 'g2c3', name: 'g2c3', width: W, height: H, parentId: 'g2', opacity: 0.4 }));
      }
      return {
        ...createDocument({
          id: `last-pt-${childCount}`,
          name: `last-pt-${childCount}`,
          width: W,
          height: H,
          layers: [
            createRasterLayer({ id: 'bg', name: 'bg', width: W, height: H, opacity: 1 }),
            createRasterLayer({ id: 'r1', name: 'r1', width: W, height: H, opacity: 0.7 }),
            createGroupLayer({ id: 'g2', name: 'g2', width: W, height: H, blendMode: 'pass-through' }),
            ...children,
          ],
        }),
        revision: rev,
      };
    };

    for (const count of [1, 2, 3] as const) {
      assertMatchesFresh(makeLastPtScene(count, 0.8, 10 + count * 10), `last-pt-${count} initial`);
      assertMatchesFresh(makeLastPtScene(count, 0.3, 11 + count * 10), `last-pt-${count} edit 1`);
      mock.resetCounters();
      assertMatchesFresh(makeLastPtScene(count, 0.65, 12 + count * 10), `last-pt-${count} edit 2`);
      // After warm-up, editing inside the last-entry PT group only draws the group's children (not bg or r1)!
      expect(mock.counters.draws, `last-pt-${count} edit 2 draws`).toBe(count);
    }

    // 3. Nested pass-through groups + trailing no-op adjustment layer after prefix hit.
    const makeNestedNoOpScene = (c1Opacity: number, rev: number): Document => ({
      ...createDocument({
        id: 'nested-noop',
        name: 'nested-noop',
        width: W,
        height: H,
        layers: [
          createRasterLayer({ id: 'bg', name: 'bg', width: W, height: H, opacity: 1 }),
          createGroupLayer({ id: 'outer', name: 'outer', width: W, height: H, blendMode: 'pass-through' }),
          createGroupLayer({ id: 'inner', name: 'inner', width: W, height: H, parentId: 'outer', blendMode: 'pass-through' }),
          createRasterLayer({ id: 'g1c1', name: 'g1c1', width: W, height: H, parentId: 'inner', opacity: c1Opacity }),
          createRasterLayer({ id: 'g1c2', name: 'g1c2', width: W, height: H, parentId: 'inner', opacity: 0.55 }),
          createRasterLayer({ id: 'g2c1', name: 'g2c1', width: W, height: H, parentId: 'outer', opacity: 0.4 }),
          createAdjustmentLayer({ id: 'noop-adj', name: 'noop-adj', width: W, height: H, effects: [] }),
        ],
      }),
      revision: rev,
    });

    assertMatchesFresh(makeNestedNoOpScene(0.9, 100), 'nested-noop initial');
    assertMatchesFresh(makeNestedNoOpScene(0.4, 101), 'nested-noop edit 1');
    assertMatchesFresh(makeNestedNoOpScene(0.7, 102), 'nested-noop edit 2');

    // Also test trailing no-op ONLY after startIndex: edit the no-op adj layer itself so startIndex = 2
    // and every entry at startIndex..N-1 has drawCount = 0; cachedComposite must NOT alias prefixComposite.
    const docNoOpEdit: Document = {
      ...createDocument({
        id: 'nested-noop',
        name: 'nested-noop',
        width: W,
        height: H,
        layers: makeNestedNoOpScene(0.7, 102).layers.map((l) =>
          l.id === 'noop-adj' ? { ...l, opacity: 0.5 } : l,
        ),
      }),
      revision: 103,
    };
    assertMatchesFresh(docNoOpEdit, 'trailing no-op edit');
    // Retiring prefixComposite must not break the cached composite!
    compositor.pool.retireIdle(100_000);
    compositor.pool.retireIdle(120_000);
    assertMatchesFresh(docNoOpEdit, 'trailing no-op still intact after prefix idle retirement');

    compositor.dispose();
    reference.dispose();
  });
});
