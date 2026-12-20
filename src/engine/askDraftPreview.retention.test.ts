import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import { Compositor } from './Compositor';
import { createAdjustmentNode } from './ops/registry';

interface GlCounters {
  draws: number;
  shadedPixels: number;
  createTexture: number;
  deleteTexture: number;
  createFramebuffer: number;
  deleteFramebuffer: number;
  checkFramebufferStatus: number;
  getParameter: number;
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
  kind: 'copy' | 'resample' | 'composite' | 'exposure' | 'apply-mask' | 'other';
  uniforms: Map<string, unknown>;
}

function createCountingMockWebGL2(opts: { simulatePixels?: boolean; width?: number; height?: number } = {}) {
  const simulatePixels = opts.simulatePixels ?? false;
  const drawingBufferWidth = opts.width ?? 1440;
  const drawingBufferHeight = opts.height ?? 900;
  const counters: GlCounters = {
    draws: 0,
    shadedPixels: 0,
    createTexture: 0,
    deleteTexture: 0,
    createFramebuffer: 0,
    deleteFramebuffer: 0,
    checkFramebufferStatus: 0,
    getParameter: 0,
  };
  const resetCounters = () => {
    counters.draws = 0;
    counters.shadedPixels = 0;
    counters.createTexture = 0;
    counters.deleteTexture = 0;
    counters.createFramebuffer = 0;
    counters.deleteFramebuffer = 0;
    counters.checkFramebufferStatus = 0;
    counters.getParameter = 0;
  };

  let nextId = 1;
  let activeUnit = 0;
  const boundTextures = new Map<number, MockTex | null>();
  const liveTextures = new Set<MockTex>();
  const liveFramebuffers = new Set<MockFbo>();
  let boundFbo: MockFbo | null = null;
  let currentProgram: MockProgram | null = null;
  let clearColorVal: [number, number, number, number] = [0, 0, 0, 0];
  let viewportRect: [number, number, number, number] = [0, 0, drawingBufferWidth, drawingBufferHeight];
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
    if (joined.includes('uMask') && joined.includes('uSource') && !joined.includes('uBase')) {
      return 'apply-mask';
    }
    if (joined.includes('uSourceRect') && joined.includes('uSourceSize') && joined.includes('uSource')) {
      return 'resample';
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

  const sampleNearest = (src: MockTex, u: number, v: number): [number, number, number, number] => {
    if (!src.pixels || src.width <= 0 || src.height <= 0) return [0, 0, 0, 0];
    const sx = Math.min(src.width - 1, Math.max(0, Math.floor(u * src.width)));
    const sy = Math.min(src.height - 1, Math.max(0, Math.floor(v * src.height)));
    const i = (sy * src.width + sx) * 4;
    return [src.pixels[i]!, src.pixels[i + 1]!, src.pixels[i + 2]!, src.pixels[i + 3]!];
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
        const v = (y + 0.5) / h;
        for (let x = x0; x < x1; x += 1) {
          const u = (x + 0.5) / w;
          const [r, g, b, a] = sampleNearest(src, u, v);
          const i = (y * w + x) * 4;
          dst.pixels[i] = r;
          dst.pixels[i + 1] = g;
          dst.pixels[i + 2] = b;
          dst.pixels[i + 3] = a;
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
        const v = (y + 0.5) / h;
        for (let x = x0; x < x1; x += 1) {
          const u = (x + 0.5) / w;
          const [r, g, b, a] = sampleNearest(src, u, v);
          const i = (y * w + x) * 4;
          dst.pixels[i] = r * factor;
          dst.pixels[i + 1] = g * factor;
          dst.pixels[i + 2] = b * factor;
          dst.pixels[i + 3] = a;
        }
      }
      return;
    }

    if (currentProgram.kind === 'apply-mask') {
      const srcUnit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
      const maskUnit = (currentProgram.uniforms.get('uMask') as number | undefined) ?? 1;
      const src = boundTextures.get(srcUnit);
      const mask = boundTextures.get(maskUnit);
      if (!src?.pixels || !mask?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        const v = (y + 0.5) / h;
        for (let x = x0; x < x1; x += 1) {
          const u = (x + 0.5) / w;
          const [r, g, b, a] = sampleNearest(src, u, v);
          const [m] = sampleNearest(mask, u, v);
          const i = (y * w + x) * 4;
          dst.pixels[i] = r;
          dst.pixels[i + 1] = g;
          dst.pixels[i + 2] = b;
          dst.pixels[i + 3] = a * m;
        }
      }
      return;
    }

    if (currentProgram.kind === 'resample') {
      const unit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
      const src = boundTextures.get(unit);
      const srcSize = (currentProgram.uniforms.get('uSourceSize') as number[] | undefined) ?? [src?.width ?? 1, src?.height ?? 1];
      const rect = (currentProgram.uniforms.get('uSourceRect') as number[] | undefined) ?? [0, 0, srcSize[0]!, srcSize[1]!];
      if (!src?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        const v = (y + 0.5) / h;
        const sourcePy = rect[1]! + (1 - v) * rect[3]!;
        for (let x = x0; x < x1; x += 1) {
          const u = (x + 0.5) / w;
          const sourcePx = rect[0]! + u * rect[2]!;
          const i = (y * w + x) * 4;
          if (sourcePx < 0 || sourcePy < 0 || sourcePx >= srcSize[0]! || sourcePy >= srcSize[1]!) {
            dst.pixels[i] = 0;
            dst.pixels[i + 1] = 0;
            dst.pixels[i + 2] = 0;
            dst.pixels[i + 3] = 0;
            continue;
          }
          const su = sourcePx / srcSize[0]!;
          const sv = 1 - sourcePy / srcSize[1]!;
          const [r, g, b, a] = sampleNearest(src, su, sv);
          dst.pixels[i] = r;
          dst.pixels[i + 1] = g;
          dst.pixels[i + 2] = b;
          dst.pixels[i + 3] = a;
        }
      }
      return;
    }

    if (currentProgram.kind === 'composite') {
      const baseUnit = (currentProgram.uniforms.get('uBase') as number | undefined) ?? 0;
      const layerUnit = (currentProgram.uniforms.get('uLayer') as number | undefined) ?? 1;
      const maskUnit = (currentProgram.uniforms.get('uMask') as number | undefined) ?? 2;
      const hasMask = ((currentProgram.uniforms.get('uHasMask') as number | undefined) ?? 0) === 1;
      const layerIsDoc = ((currentProgram.uniforms.get('uLayerIsDocument') as number | undefined) ?? 1) === 1;
      const docSize = (currentProgram.uniforms.get('uDocumentSize') as number[] | undefined) ?? [w, h];
      const layerOffset = (currentProgram.uniforms.get('uLayerOffset') as number[] | undefined) ?? [0, 0];
      const layerSize = (currentProgram.uniforms.get('uLayerSize') as number[] | undefined) ?? docSize;
      const opacity = (currentProgram.uniforms.get('uOpacity') as number | undefined) ?? 1;
      const base = boundTextures.get(baseUnit);
      const layer = boundTextures.get(layerUnit);
      const mask = hasMask ? boundTextures.get(maskUnit) : null;
      if (!base?.pixels || !layer?.pixels) return;
      for (let y = y0; y < y1; y += 1) {
        const v = (y + 0.5) / h;
        const docPy = (1 - v) * docSize[1]!;
        for (let x = x0; x < x1; x += 1) {
          const u = (x + 0.5) / w;
          const docPx = u * docSize[0]!;
          const [dr, dg, db, da] = sampleNearest(base, u, v);
          const i = (y * w + x) * 4;
          let lu = u;
          let lv = v;
          if (!layerIsDoc) {
            const lx = docPx - layerOffset[0]!;
            const ly = docPy - layerOffset[1]!;
            if (lx < 0 || ly < 0 || lx >= layerSize[0]! || ly >= layerSize[1]!) {
              dst.pixels[i] = dr;
              dst.pixels[i + 1] = dg;
              dst.pixels[i + 2] = db;
              dst.pixels[i + 3] = da;
              continue;
            }
            lu = lx / layerSize[0]!;
            lv = 1 - ly / layerSize[1]!;
          }
          const [sr, sg, sb, saRaw] = sampleNearest(layer, lu, lv);
          const maskAlpha = mask?.pixels ? sampleNearest(mask, lu, lv)[0] : 1;
          const sa = saRaw * opacity * maskAlpha;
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
    drawingBufferWidth,
    drawingBufferHeight,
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
    createTexture: (): MockTex => {
      counters.createTexture += 1;
      const tex: MockTex = { id: nextId++, width: 0, height: 0, pixels: null };
      liveTextures.add(tex);
      return tex;
    },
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
      format: number,
      _type: number,
      data: ArrayBufferView | null,
    ) => {
      const tex = boundTextures.get(activeUnit);
      if (!tex) return;
      tex.width = width;
      tex.height = height;
      if (simulatePixels) {
        const pixels = new Float32Array(width * height * 4);
        if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) {
          if (format === GL.RED) {
            for (let i = 0; i < width * height; i += 1) {
              const v = data[i]! / 255;
              pixels[i * 4] = v;
              pixels[i * 4 + 1] = v;
              pixels[i * 4 + 2] = v;
              pixels[i * 4 + 3] = 1;
            }
          } else {
            for (let i = 0; i < Math.min(pixels.length, data.length); i += 1) {
              pixels[i] = data[i]! / 255;
            }
          }
        } else if (data instanceof Float32Array) {
          pixels.set(data.subarray(0, pixels.length));
        }
        tex.pixels = pixels;
      }
    },
    texSubImage2D: () => undefined,
    copyTexSubImage2D: () => undefined,
    deleteTexture: (texture: MockTex | null) => {
      if (texture) liveTextures.delete(texture);
      counters.deleteTexture += 1;
    },
    createFramebuffer: (): MockFbo => {
      counters.createFramebuffer += 1;
      const fbo: MockFbo = { id: nextId++, colorTex: null };
      liveFramebuffers.add(fbo);
      return fbo;
    },
    bindFramebuffer: (_target: number, fbo: MockFbo | null) => {
      boundFbo = fbo;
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
    deleteFramebuffer: (fbo: MockFbo | null) => {
      if (fbo) liveFramebuffers.delete(fbo);
      counters.deleteFramebuffer += 1;
    },
    drawArrays: () => {
      counters.draws += 1;
      const area = scissorEnabled
        ? Math.max(0, scissorRect[2]) * Math.max(0, scissorRect[3])
        : Math.max(0, viewportRect[2]) * Math.max(0, viewportRect[3]);
      counters.shadedPixels += area;
      runSimulatedDraw();
    },
    readPixels: (
      x: number,
      y: number,
      w: number,
      h: number,
      _format: number,
      _type: number,
      out: Uint8Array | Uint8ClampedArray | Float32Array,
    ) => {
      const src = boundFbo?.colorTex;
      if (!src?.pixels) {
        out.fill(0);
        return;
      }
      for (let row = 0; row < h; row += 1) {
        for (let col = 0; col < w; col += 1) {
          const sx = Math.min(src.width - 1, Math.max(0, x + col));
          const sy = Math.min(src.height - 1, Math.max(0, y + row));
          const si = (sy * src.width + sx) * 4;
          const di = (row * w + col) * 4;
          if (out instanceof Float32Array) {
            out[di] = src.pixels[si]!;
            out[di + 1] = src.pixels[si + 1]!;
            out[di + 2] = src.pixels[si + 2]!;
            out[di + 3] = src.pixels[si + 3]!;
          } else {
            out[di] = Math.round(Math.min(1, Math.max(0, src.pixels[si]!)) * 255);
            out[di + 1] = Math.round(Math.min(1, Math.max(0, src.pixels[si + 1]!)) * 255);
            out[di + 2] = Math.round(Math.min(1, Math.max(0, src.pixels[si + 2]!)) * 255);
            out[di + 3] = Math.round(Math.min(1, Math.max(0, src.pixels[si + 3]!)) * 255);
          }
        }
      }
    },
    finish: () => undefined,
    flush: () => undefined,
  };

  const canvas = {
    width: drawingBufferWidth,
    height: drawingBufferHeight,
    getContext: (type: string) => (type === 'webgl2' ? gl : null),
  } as unknown as HTMLCanvasElement;

  return { canvas, gl, counters, resetCounters, liveTextures, liveFramebuffers };
}

function createSolidRgba(w: number, h: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3];
  }
  return data;
}

function makeExposureDoc(
  id: string,
  width: number,
  height: number,
  layers: Layer[],
  topLayerExposure: number,
  revision: number,
): Document {
  const topIndex = layers.length - 1;
  const adjustedLayers = layers.map((layer, idx) =>
    idx === topIndex
      ? {
          ...layer,
          effects: [{ ...createAdjustmentNode('exposure'), id: 'exp-1', params: { exposure: topLayerExposure, blackLevel: 0 } }],
        }
      : layer,
  );
  return {
    ...createDocument({ id, name: id, width, height, layers: adjustedLayers }),
    revision,
  };
}

function readDraftAccumulatorPixels(compositor: Compositor): Float32Array {
  const internal = compositor as unknown as {
    askDraftRenderer: {
      cachedComposite: { texture: { handle: MockTex } } | null;
    } | null;
  };
  const pixels = internal.askDraftRenderer?.cachedComposite?.texture.handle.pixels;
  if (!pixels) throw new Error('Expected simulated draft composite pixels');
  return pixels.slice();
}

describe('Ask draft preview warm retention across settle pauses', () => {
  it('keeps 8-layer 6000x4000 draft warm across full-res settle so the next nudge pays 3 draws and 0 texture/FBO creates', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: false, width: 1440, height: 900 });
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 6000;
      const H = 4000;
      const canvasSize = { width: 1440, height: 900, dpr: 1 };
      const viewport = { zoom: 900 / H, panX: 0, panY: 0 };

      const layers: Layer[] = [];
      for (let i = 0; i < 8; i += 1) {
        const layer = createRasterLayer({ id: `L${i}`, name: `Layer ${i}`, width: W, height: H });
        layers.push(layer);
        compositor.resources.createLayerTexture(layer.id, W, H);
      }

      // Cold draft render + two warm drag frames so effect cache & pool reach steady state.
      compositor.renderDraftPreview(makeExposureDoc('doc-24mp', W, H, layers, 0.2, 1), viewport, canvasSize);
      compositor.renderDraftPreview(makeExposureDoc('doc-24mp', W, H, layers, 0.3, 2), viewport, canvasSize);

      mock.resetCounters();
      compositor.renderDraftPreview(makeExposureDoc('doc-24mp', W, H, layers, 0.4, 3), viewport, canvasSize);
      const warmDrag = { ...mock.counters };

      // 80 ms settle runs full-resolution render().
      mock.resetCounters();
      compositor.render(makeExposureDoc('doc-24mp', W, H, layers, 0.4, 3), viewport, canvasSize);
      const settle = { ...mock.counters };

      // Next slider nudge after the 80 ms settle pause.
      mock.resetCounters();
      compositor.renderDraftPreview(makeExposureDoc('doc-24mp', W, H, layers, 0.5, 4), viewport, canvasSize);
      const nudgeAfterSettle = { ...mock.counters };

      // Warm draft must stay intact through settle and avoid resampling all 8 full-res layers.
      expect(settle.deleteTexture).toBe(0);
      expect(settle.deleteFramebuffer).toBe(0);
      expect(nudgeAfterSettle.draws).toBeLessThanOrEqual(warmDrag.draws);
      expect(nudgeAfterSettle.draws).toBeLessThanOrEqual(3);
      expect(nudgeAfterSettle.createTexture).toBe(0);
      expect(nudgeAfterSettle.createFramebuffer).toBe(0);
      expect(nudgeAfterSettle.checkFramebufferStatus).toBe(0);
      expect(nudgeAfterSettle.getParameter).toBe(0);
    } finally {
      compositor.dispose();
    }
  });

  it('produces bit-identical pixels between warm-retained and cold-rebuilt drafts and refreshes layers mutated while settled', () => {
    const mockWarm = createCountingMockWebGL2({ simulatePixels: true, width: 320, height: 240 });
    const mockCold = createCountingMockWebGL2({ simulatePixels: true, width: 320, height: 240 });
    const warm = new Compositor(mockWarm.canvas);
    const cold = new Compositor(mockCold.canvas);
    try {
      const W = 64;
      const H = 48;
      const canvasSize = { width: 32, height: 24, dpr: 1 };
      const viewport = { zoom: 0.5, panX: 0, panY: 0 };

      const layerA = createRasterLayer({ id: 'bg', name: 'BG', width: W, height: H });
      const layerB = createRasterLayer({ id: 'fg', name: 'FG', width: W, height: H, opacity: 0.6 });
      const layers = [layerA, layerB];

      const bgPixels = createSolidRgba(W, H, [60, 120, 180, 255]);
      const fgPixels = createSolidRgba(W, H, [200, 90, 40, 255]);
      for (const c of [warm, cold]) {
        c.uploadPixelsToLayer(layerA.id, W, H, bgPixels);
        c.uploadPixelsToLayer(layerB.id, W, H, fgPixels);
      }

      // Warm path: drag -> full-res settle -> nudge again.
      warm.renderDraftPreview(makeExposureDoc('doc-parity', W, H, layers, 0.25, 1), viewport, canvasSize);
      warm.render(makeExposureDoc('doc-parity', W, H, layers, 0.25, 1), viewport, canvasSize);
      warm.renderDraftPreview(makeExposureDoc('doc-parity', W, H, layers, 0.65, 2), viewport, canvasSize);
      const warmPixels = readDraftAccumulatorPixels(warm);

      // Cold reference path: fresh draft render directly at exposure = 0.65.
      cold.renderDraftPreview(makeExposureDoc('doc-parity', W, H, layers, 0.65, 2), viewport, canvasSize);
      const coldPixels = readDraftAccumulatorPixels(cold);

      expect(warmPixels.length).toBe(coldPixels.length);
      let maxAbsDiff = 0;
      for (let i = 0; i < warmPixels.length; i += 1) {
        maxAbsDiff = Math.max(maxAbsDiff, Math.abs(warmPixels[i]! - coldPixels[i]!));
      }
      expect(maxAbsDiff).toBe(0);

      // Mutating a layer while settled must invalidate that layer's warm draft copy on the next nudge.
      warm.render(makeExposureDoc('doc-parity', W, H, layers, 0.65, 2), viewport, canvasSize);
      const mutatedBg = createSolidRgba(W, H, [15, 210, 95, 255]);
      warm.uploadPixelsToLayer(layerA.id, W, H, mutatedBg);
      cold.uploadPixelsToLayer(layerA.id, W, H, mutatedBg);

      warm.renderDraftPreview(makeExposureDoc('doc-parity', W, H, layers, 0.35, 3), viewport, canvasSize);
      cold.renderDraftPreview(makeExposureDoc('doc-parity', W, H, layers, 0.35, 3), viewport, canvasSize);
      const warmAfterEdit = readDraftAccumulatorPixels(warm);
      const coldAfterEdit = readDraftAccumulatorPixels(cold);

      let maxDiffAfterEdit = 0;
      for (let i = 0; i < warmAfterEdit.length; i += 1) {
        maxDiffAfterEdit = Math.max(maxDiffAfterEdit, Math.abs(warmAfterEdit[i]! - coldAfterEdit[i]!));
      }
      expect(maxDiffAfterEdit).toBe(0);

      // Adding and mutating a layer mask while settled must also refresh bit-identically.
      const layerBWithMask = { ...layerB, hasMask: true };
      const maskedLayers = [layerA, layerBWithMask];
      for (const c of [warm, cold]) {
        c.createMask(layerBWithMask, 0.5);
      }
      warm.render(makeExposureDoc('doc-parity', W, H, maskedLayers, 0.35, 4), viewport, canvasSize);
      warm.renderDraftPreview(makeExposureDoc('doc-parity', W, H, maskedLayers, 0.45, 5), viewport, canvasSize);
      cold.renderDraftPreview(makeExposureDoc('doc-parity', W, H, maskedLayers, 0.45, 5), viewport, canvasSize);
      const warmMaskedA = readDraftAccumulatorPixels(warm);
      const coldMaskedA = readDraftAccumulatorPixels(cold);
      for (let i = 0; i < warmMaskedA.length; i += 1) {
        expect(Math.abs(warmMaskedA[i]! - coldMaskedA[i]!)).toBe(0);
      }

      warm.render(makeExposureDoc('doc-parity', W, H, maskedLayers, 0.45, 5), viewport, canvasSize);
      for (const c of [warm, cold]) {
        c.createMask(layerBWithMask, 1.0);
      }
      warm.renderDraftPreview(makeExposureDoc('doc-parity', W, H, maskedLayers, 0.55, 6), viewport, canvasSize);
      cold.renderDraftPreview(makeExposureDoc('doc-parity', W, H, maskedLayers, 0.55, 6), viewport, canvasSize);
      const warmMaskedB = readDraftAccumulatorPixels(warm);
      const coldMaskedB = readDraftAccumulatorPixels(cold);
      for (let i = 0; i < warmMaskedB.length; i += 1) {
        expect(Math.abs(warmMaskedB[i]! - coldMaskedB[i]!)).toBe(0);
      }
    } finally {
      warm.dispose();
      cold.dispose();
    }
  });

  it('gates captureMatchingDraftPreviewSample and captureDraftPreviewSample on active draft state', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: true, width: 320, height: 240 });
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 640;
      const H = 480;
      const canvasSize = { width: 320, height: 240, dpr: 1 };
      const viewport = { zoom: 0.5, panX: 0, panY: 0 };
      const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
      compositor.resources.createLayerTexture(layer.id, W, H);
      const doc = makeExposureDoc('doc-gate', W, H, [layer], 0.3, 1);

      // Active draft: matching sample and explicit draft sample both succeed.
      compositor.renderDraftPreview(doc, viewport, canvasSize);
      expect(compositor.captureMatchingDraftPreviewSample(doc, 256)).not.toBeNull();
      expect(() => compositor.captureDraftPreviewSample(256)).not.toThrow();

      // After full-res render() settles: draft stays warm, but is inactive so callers must NOT receive stale draft.
      compositor.render(doc, viewport, canvasSize);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBeGreaterThan(0);
      expect(compositor.captureMatchingDraftPreviewSample(doc, 256)).toBeNull();
      expect(() => compositor.captureDraftPreviewSample(256)).toThrow('No draft is displayed.');

      // Re-entering draft preview activates it again.
      const doc2 = makeExposureDoc('doc-gate', W, H, [layer], 0.4, 2);
      compositor.renderDraftPreview(doc2, viewport, canvasSize);
      expect(compositor.captureMatchingDraftPreviewSample(doc2, 256)).not.toBeNull();

      // Before/After comparison also marks draft inactive.
      compositor.renderComparison(doc2, viewport, canvasSize, 0.5);
      expect(compositor.captureMatchingDraftPreviewSample(doc2, 256)).toBeNull();
    } finally {
      compositor.dispose();
    }
  });

  it('retires idle draft lazily after 15 s via pool.retireIdle, never while active, and eagerly on switch/clear/paging/dispose', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: false, width: 1440, height: 900 });
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 2000;
      const H = 1200;
      const canvasSize = { width: 800, height: 480, dpr: 1 };
      const viewport = { zoom: 0.4, panX: 0, panY: 0 };
      const layer1 = createRasterLayer({ id: 'L1', name: 'L1', width: W, height: H });
      const layer2 = createRasterLayer({ id: 'L2', name: 'L2', width: W, height: H });
      compositor.resources.createLayerTexture(layer1.id, W, H);
      compositor.resources.createLayerTexture(layer2.id, W, H);

      const docA = makeExposureDoc('doc-A', W, H, [layer1], 0.2, 1);
      const docB = makeExposureDoc('doc-B', W, H, [layer2], 0.2, 1);

      // 1. Active draft is NEVER retired by pool.retireIdle even after > 15 s.
      compositor.renderDraftPreview(docA, viewport, canvasSize);
      const warmBytes = compositor.creativeNativeAllocationStats().draftCacheBytes;
      expect(warmBytes).toBeGreaterThan(0);
      compositor.pool.retireIdle(1_000);
      compositor.pool.retireIdle(60_000);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(warmBytes);

      // 2. After settle render(), pool.retireIdle keeps it warm before 15 s and releases at 15 s.
      compositor.render(docA, viewport, canvasSize);
      compositor.pool.retireIdle(1_000);
      compositor.pool.retireIdle(Number.NaN);
      compositor.pool.retireIdle(15_999);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBeGreaterThan(0);
      // The idle timer keeps itself armed for the settled draft even when the pool has nothing to evict.
      expect(compositor.pool.nextIdleRetirementDelayMs(15_999)).toBe(1);

      // A full-res pan render while already inactive must NOT reset the 15 s idle countdown.
      compositor.render(docA, { ...viewport, panX: 10 }, canvasSize);
      compositor.pool.retireIdle(16_000);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);

      // 3. Eager release on document switch in render() and directly in renderDraftPreview().
      compositor.renderDraftPreview(docA, viewport, canvasSize);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBeGreaterThan(0);
      compositor.render(docB, viewport, canvasSize);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);

      compositor.renderDraftPreview(docA, viewport, canvasSize);
      compositor.render(docA, viewport, canvasSize);
      compositor.renderDraftPreview(docB, viewport, canvasSize);
      expect(compositor.captureMatchingDraftPreviewSample(docA, 256)).toBeNull();
      expect(compositor.captureMatchingDraftPreviewSample(docB, 256)).not.toBeNull();

      // 4. Eager release on clear() (document close) and per-layer eviction in disposeLayerResource().
      compositor.renderDraftPreview(docA, viewport, canvasSize);
      compositor.render(docA, viewport, canvasSize);
      const beforeDisposeLayer = compositor.creativeNativeAllocationStats().draftCacheBytes;
      compositor.disposeLayerResource(layer1.id);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBeLessThan(beforeDisposeLayer);
      compositor.resources.createLayerTexture(layer1.id, W, H);
      compositor.clear(canvasSize);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);

      // 5. releaseDocumentPagingResources: unrelated doc keeps warm draft; own doc or releaseAllTransient frees it.
      compositor.renderDraftPreview(docA, viewport, canvasSize);
      compositor.render(docA, viewport, canvasSize);
      compositor.releaseDocumentPagingResources('other-doc', ['unrelated'], false);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBeGreaterThan(0);
      compositor.releaseDocumentPagingResources('doc-A', ['L1'], false);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);

      compositor.renderDraftPreview(docA, viewport, canvasSize);
      compositor.render(docA, viewport, canvasSize);
      compositor.releaseDocumentPagingResources('other-doc', [], true);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);

      // 6. Eager release on dispose() leaves zero leaked textures or framebuffers.
      compositor.renderDraftPreview(docA, viewport, canvasSize);
      compositor.dispose();
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);
      expect(mock.liveTextures.size).toBe(0);
      expect(mock.liveFramebuffers.size).toBe(0);
    } finally {
      compositor.dispose();
    }
  });

  it('caps retained idle draft memory at 128 MiB by releasing oversized drafts on settle', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: false, width: 1440, height: 900 });
    const compositor = new Compositor(mock.canvas);
    try {
      // 16 layers at 1350x900 RGBA16F = 16 * 9.72 MB = ~155.5 MB (> 128 MiB) plus accumulators.
      const W = 6000;
      const H = 4000;
      const canvasSize = { width: 1440, height: 900, dpr: 1 };
      const viewport = { zoom: 900 / H, panX: 0, panY: 0 };
      const layers: Layer[] = [];
      for (let i = 0; i < 16; i += 1) {
        const layer = createRasterLayer({ id: `Big${i}`, name: `Big ${i}`, width: W, height: H });
        layers.push(layer);
        compositor.resources.createLayerTexture(layer.id, W, H);
      }

      const doc = makeExposureDoc('doc-huge', W, H, layers, 0.25, 1);
      compositor.renderDraftPreview(doc, viewport, canvasSize);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBeGreaterThan(128 * 1024 * 1024);

      // Settling must immediately release the > 128 MiB draft instead of holding it idle for 15 s.
      compositor.render(doc, viewport, canvasSize);
      expect(compositor.creativeNativeAllocationStats().draftCacheBytes).toBe(0);
    } finally {
      compositor.dispose();
    }
  });

  it('keeps 100% zoom windowed with a Contact Shadow and hidden off-size layer and skips hidden draft uploads', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: false, width: 1440, height: 900 });
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 6000;
      const H = 4000;
      const canvasSize = { width: 1440, height: 900, dpr: 1 };
      const viewport = { zoom: 1, panX: -2280, panY: -1550 };

      const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
      const shadow = createRasterLayer({
        id: 'shadow',
        name: 'Contact Shadow',
        width: 1200,
        height: 300,
        offset: { x: 2400, y: 2100 },
        opacity: 0.35,
      });
      const hiddenRef = createRasterLayer({
        id: 'hidden-ref',
        name: 'Hidden Ref',
        width: 1200,
        height: 900,
        offset: { x: 40, y: 60 },
        visible: false,
      });
      compositor.resources.createLayerTexture(photo.id, W, H);
      compositor.resources.createLayerTexture(shadow.id, 1200, 300);
      compositor.resources.createLayerTexture(hiddenRef.id, 1200, 900);

      const makeDoc = (exposure: number, revision: number): Document => ({
        ...createDocument({
          id: 'doc-shadow-100',
          name: 'doc-shadow-100',
          width: W,
          height: H,
          layers: [
            shadow,
            {
              ...photo,
              effects: [{ ...createAdjustmentNode('exposure'), id: 'exp', params: { exposure, blackLevel: 0 } }],
            },
            hiddenRef,
          ],
        }),
        revision,
      });

      expect(compositor.shouldUseViewportPreview(makeDoc(0.2, 1), viewport, canvasSize)).toBe(true);
      compositor.renderDraftPreview(makeDoc(0.2, 1), viewport, canvasSize);
      compositor.renderDraftPreview(makeDoc(0.3, 2), viewport, canvasSize);

      const internal = compositor as unknown as {
        askDraftWindow: { cropped: boolean; width: number; height: number } | null;
        askDraftRenderer: { resources: { getTexture: (id: string) => { width: number; height: number } | null } } | null;
      };
      expect(internal.askDraftWindow?.cropped).toBe(true);
      const windowPixels = (internal.askDraftWindow?.width ?? 0) * (internal.askDraftWindow?.height ?? 0);
      expect(windowPixels).toBeLessThan(3_000_000);
      // Contact shadow keeps its own 1200x300 source texture instead of being cropped to window dimensions,
      // and the hidden layer allocates no draft texture at all.
      expect(internal.askDraftRenderer?.resources.getTexture('shadow')?.width).toBe(1200);
      expect(internal.askDraftRenderer?.resources.getTexture('shadow')?.height).toBe(300);
      expect(internal.askDraftRenderer?.resources.getTexture('hidden-ref')).toBeNull();

      mock.resetCounters();
      compositor.renderDraftPreview(makeDoc(0.4, 3), viewport, canvasSize);
      // Warm drag shades only the cropped window + present (~3 draws), far below a single 24 MP pass.
      expect(mock.counters.shadedPixels).toBeLessThan(W * H * 0.4);
      expect(mock.counters.createTexture).toBe(0);
    } finally {
      compositor.dispose();
    }
  });

  it('matches native composite pixels bit-identically over an offset Contact Shadow and masked cutout inside a cropped 100% window', () => {
    // Use a 2000x1000 (2 MP > MIN_WINDOWING_SCALED_PIXELS) document on a 120x80 viewport so the
    // cropped window is small enough to simulate every pixel deterministically in Node.
    const W = 2000;
    const H = 1000;
    const canvasSize = { width: 120, height: 80, dpr: 1 };
    const viewport = { zoom: 1, panX: -900, panY: -400 };
    const mockDraft = createCountingMockWebGL2({ simulatePixels: true, width: 120, height: 80 });
    const mockNative = createCountingMockWebGL2({ simulatePixels: true, width: 120, height: 80 });
    const draftCompositor = new Compositor(mockDraft.canvas);
    const nativeCompositor = new Compositor(mockNative.canvas);

    try {
      const bg = createRasterLayer({ id: 'bg', name: 'Backdrop', width: W, height: H });
      const shadow = createRasterLayer({
        id: 'shadow',
        name: 'Contact Shadow',
        width: 240,
        height: 120,
        offset: { x: 860, y: 380 },
        opacity: 0.4,
      });
      const cutout = createRasterLayer({
        id: 'cutout',
        name: 'Cutout',
        width: 180,
        height: 140,
        offset: { x: 920, y: 360 },
        hasMask: true,
        maskEnabled: true,
      });
      cutout.effects = [{ ...createAdjustmentNode('exposure'), id: 'exp', params: { exposure: 0.5, blackLevel: 0 } }];
      const hidden = createRasterLayer({
        id: 'hidden',
        name: 'Hidden',
        width: 100,
        height: 100,
        offset: { x: 50, y: 50 },
        visible: false,
      });

      // Distinct spatially varying colors so any 1 px offset/Y-flip mismatch causes a large error.
      const bgPixels = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const i = (y * W + x) * 4;
          bgPixels[i] = (x * 3) & 255;
          bgPixels[i + 1] = (y * 5) & 255;
          bgPixels[i + 2] = 160;
          bgPixels[i + 3] = 255;
        }
      }
      const shadowPixels = createSolidRgba(240, 120, [10, 15, 20, 255]);
      const cutoutPixels = new Uint8Array(180 * 140 * 4);
      for (let y = 0; y < 140; y += 1) {
        for (let x = 0; x < 180; x += 1) {
          const i = (y * 180 + x) * 4;
          cutoutPixels[i] = 80 + (x % 100);
          cutoutPixels[i + 1] = 50 + (y % 100);
          cutoutPixels[i + 2] = 190;
          cutoutPixels[i + 3] = 255;
        }
      }
      const cutoutMask = new Uint8Array(180 * 140);
      for (let y = 0; y < 140; y += 1) {
        for (let x = 0; x < 180; x += 1) {
          cutoutMask[y * 180 + x] = x >= 20 && x < 150 && y >= 15 && y < 120 ? 255 : 0;
        }
      }

      for (const c of [draftCompositor, nativeCompositor]) {
        c.uploadPixelsToLayer(bg.id, W, H, bgPixels);
        c.uploadPixelsToLayer(shadow.id, 240, 120, shadowPixels);
        c.uploadPixelsToLayer(cutout.id, 180, 140, cutoutPixels);
        c.resources.createMaskTexture(cutout.id, 180, 140);
        c.resources.getMask(cutout.id)!.uploadPixels(cutoutMask);
        c.resources.createLayerTexture(hidden.id, 100, 100);
      }

      const doc = createDocument({
        id: 'cropped-parity',
        name: 'cropped-parity',
        width: W,
        height: H,
        layers: [bg, shadow, cutout, hidden],
      });

      draftCompositor.renderDraftPreview(doc, viewport, canvasSize);
      const draftInternal = draftCompositor as unknown as {
        askDraftWindow: { cropped: boolean; x: number; y: number; width: number; height: number } | null;
      };
      const win = draftInternal.askDraftWindow!;
      expect(win.cropped).toBe(true);
      const draftPixels = readDraftAccumulatorPixels(draftCompositor);

      nativeCompositor.render(doc, viewport, canvasSize);
      const nativeInternal = nativeCompositor as unknown as {
        cachedComposite: { texture: { handle: MockTex } } | null;
      };
      const nativePixels = nativeInternal.cachedComposite?.texture.handle.pixels;
      if (!nativePixels) throw new Error('Expected native simulated pixels');

      // Compare every pixel of the cropped draft accumulator against the matching subrect of native.
      // Note WebGL row 0 is the bottom of the texture (document y = H - 1).
      let maxDiff = 0;
      let checkedPixels = 0;
      for (let wy = 0; wy < win.height; wy += 1) {
        const docY = win.y + wy;
        const draftGlRow = win.height - 1 - wy;
        const nativeGlRow = H - 1 - docY;
        for (let wx = 0; wx < win.width; wx += 1) {
          const docX = win.x + wx;
          const di = (draftGlRow * win.width + wx) * 4;
          const ni = (nativeGlRow * W + docX) * 4;
          for (let ch = 0; ch < 4; ch += 1) {
            maxDiff = Math.max(maxDiff, Math.abs(draftPixels[di + ch]! - nativePixels[ni + ch]!));
          }
          checkedPixels += 1;
        }
      }
      expect(checkedPixels).toBe(win.width * win.height);
      expect(maxDiff).toBe(0);
    } finally {
      draftCompositor.dispose();
      nativeCompositor.dispose();
    }
  });

  it('keeps Split Compare drags and Backslash Peek at display resolution on 24 MP and settles at full 6000x4000', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: false, width: 1440, height: 900 });
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 6000;
      const H = 4000;
      const canvasSize = { width: 1440, height: 900, dpr: 1 };
      const viewport = { zoom: 900 / H, panX: 0, panY: 0 };
      const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
      compositor.resources.createLayerTexture(layer.id, W, H);

      // Baseline cold native comparison (both Before and After at 24 MP — what every drag tick paid previously).
      mock.resetCounters();
      compositor.renderComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.2, 1), viewport, canvasSize, 0.5);
      const nativeColdPixels = mock.counters.shadedPixels;
      // 24 MP Before (composite) + 24 MP After (effect + composite) + 2 presents + overlay = 75,888,000 px.
      expect(nativeColdPixels).toBe(W * H * 3 + 1440 * 900 * 3);

      // Warm up Split Compare draft drag (two ticks so the effect cache ping-pong pool reaches steady state).
      compositor.renderDraftComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.3, -1), viewport, canvasSize, 0.5);
      compositor.renderDraftComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.35, -2), viewport, canvasSize, 0.5);
      mock.resetCounters();
      compositor.renderDraftComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.4, -3), viewport, canvasSize, 0.5);
      const warmSplitDragPixels = mock.counters.shadedPixels;
      const warmSplitDragCreates = mock.counters.createTexture;

      // Display-resolution drag tick shades 1350x900 * 2 (effect + composite) + 1440x900 * 2 (present + overlay) = 5,022,000 px.
      expect(warmSplitDragPixels).toBe(1350 * 900 * 2 + 1440 * 900 * 2);
      expect(warmSplitDragCreates).toBe(0);

      // Backslash Peek (split = 1) through renderDraftComparison reuses cached display-res Before (0 full composites).
      mock.resetCounters();
      compositor.renderDraftComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.4, -3), viewport, canvasSize, 1);
      const warmPeekPixels = mock.counters.shadedPixels;
      expect(warmPeekPixels).toBe(1440 * 900);
      expect(mock.counters.draws).toBe(1);

      // Cold Backslash Peek after an uncached Before (e.g. viewport pan) shades only display-res Before + present (2,511,000 px), skipping 'full'.
      mock.resetCounters();
      compositor.renderDraftComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.4, -3), { ...viewport, panX: 10 }, canvasSize, 1);
      const coldPeekPixels = mock.counters.shadedPixels;
      expect(coldPeekPixels).toBe(1350 * 900 + 1440 * 900);

      // Settling on release runs native renderComparison: Before stays cached (0 Before recomposite) and After commits at full 6000x4000.
      mock.resetCounters();
      compositor.renderComparison(makeExposureDoc('doc-cmp-24mp', W, H, [layer], 0.4, 2), viewport, canvasSize, 0.5);
      const settlePixels = mock.counters.shadedPixels;
      expect(settlePixels).toBe(W * H * 2 + 1440 * 900 * 2);
      const internal = compositor as unknown as {
        cachedComposite: { texture: { width: number; height: number } } | null;
      };
      expect(internal.cachedComposite?.texture.width).toBe(W);
      expect(internal.cachedComposite?.texture.height).toBe(H);
    } finally {
      compositor.dispose();
    }
  });
});
