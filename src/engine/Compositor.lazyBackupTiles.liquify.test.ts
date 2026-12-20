import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  applyLiquifyDab,
  applyLiquifyPath,
  createLiquifyField,
  liquifyGridRectToPixelRect,
  liquifyGridSize,
  type LiquifyField,
} from '@/tools/paint/liquify';

import { Compositor } from './Compositor';
import { warpFragmentShader } from './Compositor.shaders';
import { bilinearGLSL } from './shaders/ops/shared';

interface LiquifyGlCounters {
  draws: number;
  shadedPixels: number;
  texImage2DCount: number;
  texImage2DBytes: number;
  texSubImage2DCount: number;
  texSubImage2DBytes: number;
  createFramebuffer: number;
  checkFramebufferStatus: number;
  deleteFramebuffer: number;
  blitFramebufferCalls: number;
  blitPixels: number;
  lastScissor: [number, number, number, number] | null;
  lastWarpScissorEnabled: boolean | null;
  lastWarpSourceFilter: number | null;
  scissorEnabledAtExit: boolean;
}

interface MockTex {
  id: number;
  width: number;
  height: number;
  internalFormat: number;
  format: number;
  type: number;
  filter: number;
  rgba: Float32Array | null;
  rg: Float32Array | null;
}

interface MockFbo {
  id: number;
  colorTex: MockTex | null;
}

interface MockProgram {
  id: number;
  kind: 'warp' | 'copy' | 'composite' | 'present' | 'other';
  uniforms: Map<string, unknown>;
}

function bytesPerTexel(gl: Record<string, number>, format: number, type: number): number {
  const channels = format === gl.RG ? 2 : format === gl.RED ? 1 : 4;
  const bpc = type === gl.FLOAT ? 4 : type === gl.HALF_FLOAT ? 2 : 1;
  return channels * bpc;
}

function createLiquifyMockWebGL2(opts: { simulatePixels?: boolean } = {}) {
  const simulatePixels = opts.simulatePixels ?? false;
  const counters: LiquifyGlCounters = {
    draws: 0,
    shadedPixels: 0,
    texImage2DCount: 0,
    texImage2DBytes: 0,
    texSubImage2DCount: 0,
    texSubImage2DBytes: 0,
    createFramebuffer: 0,
    checkFramebufferStatus: 0,
    deleteFramebuffer: 0,
    blitFramebufferCalls: 0,
    blitPixels: 0,
    lastScissor: null,
    lastWarpScissorEnabled: null,
    lastWarpSourceFilter: null,
    scissorEnabledAtExit: false,
  };
  const resetCounters = () => {
    counters.draws = 0;
    counters.shadedPixels = 0;
    counters.texImage2DCount = 0;
    counters.texImage2DBytes = 0;
    counters.texSubImage2DCount = 0;
    counters.texSubImage2DBytes = 0;
    counters.createFramebuffer = 0;
    counters.checkFramebufferStatus = 0;
    counters.deleteFramebuffer = 0;
    counters.blitFramebufferCalls = 0;
    counters.blitPixels = 0;
    counters.lastScissor = null;
    counters.lastWarpScissorEnabled = null;
    counters.lastWarpSourceFilter = null;
  };

  let nextId = 1;
  let activeUnit = 0;
  const boundTextures = new Map<number, MockTex | null>();
  const liveFbos = new Set<MockFbo>();
  let boundFbo: MockFbo | null = null;
  let boundReadFbo: MockFbo | null = null;
  let boundDrawFbo: MockFbo | null = null;
  let currentProgram: MockProgram | null = null;
  let viewportRect: [number, number, number, number] = [0, 0, 1, 1];
  let scissorEnabled = false;
  let scissorRect: [number, number, number, number] = [0, 0, 0, 0];
  let throwOnNextWarpDraw = false;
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
    DRAW_FRAMEBUFFER: 0x8ca9,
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
    RG: 0x8227,
    RG32F: 0x8230,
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
    if (joined.includes('uDisplacement') && joined.includes('uGridSize')) return 'warp';
    if (joined.includes('uFIndex') && joined.includes('uBase') && joined.includes('uLayer')) return 'composite';
    if (joined.includes('uMaskView') || joined.includes('uZoom')) return 'present';
    if (joined.includes('uSource') && !joined.includes('uBase')) return 'copy';
    return 'other';
  };

  const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  const runWarpShader = (dst: MockTex, x0: number, y0: number, x1: number, y1: number) => {
    if (!currentProgram || !dst.rgba) return;
    const srcUnit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
    const dispUnit = (currentProgram.uniforms.get('uDisplacement') as number | undefined) ?? 1;
    const src = boundTextures.get(srcUnit);
    const disp = boundTextures.get(dispUnit);
    if (!src?.rgba || !disp?.rg) return;

    const w = dst.width;
    const h = dst.height;
    const gw = disp.width;
    const gh = disp.height;
    const srcBuf = src.rgba;
    const dstBuf = dst.rgba;
    const dispBuf = disp.rg;

    const sampleDisp = (u: number, v: number): [number, number] => {
      const gx = u * gw - 0.5;
      const gy = v * gh - 0.5;
      const bx = Math.floor(gx);
      const by = Math.floor(gy);
      const fx = gx - bx;
      const fy = gy - by;
      const at = (cx: number, cy: number, c: 0 | 1) =>
        dispBuf[(clampInt(cy, 0, gh - 1) * gw + clampInt(cx, 0, gw - 1)) * 2 + c]!;
      const dx = (at(bx, by, 0) * (1 - fx) + at(bx + 1, by, 0) * fx) * (1 - fy)
        + (at(bx, by + 1, 0) * (1 - fx) + at(bx + 1, by + 1, 0) * fx) * fy;
      const dy = (at(bx, by, 1) * (1 - fx) + at(bx + 1, by, 1) * fx) * (1 - fy)
        + (at(bx, by + 1, 1) * (1 - fx) + at(bx + 1, by + 1, 1) * fx) * fy;
      return [dx, dy];
    };

    const warpSource = (programShaders.get(currentProgram) ?? []).join('\n');
    const premultiplied = warpSource.includes('sampleBilinear(uSource, uv,') && src.filter === GL.NEAREST;

    const sampleSrc = (u: number, v: number): [number, number, number, number] => {
      const fxFull = u * src.width - 0.5;
      const fyFull = v * src.height - 0.5;
      const ix = Math.floor(fxFull);
      const iy = Math.floor(fyFull);
      const tx = fxFull - ix;
      const ty = fyFull - iy;
      const tap = (cx: number, cy: number): [number, number, number, number] => {
        const base = (clampInt(cy, 0, src.height - 1) * src.width + clampInt(cx, 0, src.width - 1)) * 4;
        return [srcBuf[base]!, srcBuf[base + 1]!, srcBuf[base + 2]!, srcBuf[base + 3]!];
      };
      const t00 = tap(ix, iy);
      const t10 = tap(ix + 1, iy);
      const t01 = tap(ix, iy + 1);
      const t11 = tap(ix + 1, iy + 1);
      if (premultiplied) {
        if (tx === 0 && ty === 0) return t00;
        if (t00[3] === t10[3] && t10[3] === t01[3] && t01[3] === t11[3]) {
          return [0, 1, 2, 3].map((c) => {
            const top = t00[c]! * (1 - tx) + t10[c]! * tx;
            const bot = t01[c]! * (1 - tx) + t11[c]! * tx;
            return top * (1 - ty) + bot * ty;
          }) as [number, number, number, number];
        }
        const aTop = t00[3] * (1 - tx) + t10[3] * tx;
        const aBot = t01[3] * (1 - tx) + t11[3] * tx;
        const outA = aTop * (1 - ty) + aBot * ty;
        if (outA <= 0.000001) return [0, 0, 0, 0];
        const rgb = [0, 1, 2].map((c) => {
          const pTop = t00[c]! * t00[3] * (1 - tx) + t10[c]! * t10[3] * tx;
          const pBot = t01[c]! * t01[3] * (1 - tx) + t11[c]! * t11[3] * tx;
          return (pTop * (1 - ty) + pBot * ty) / outA;
        });
        return [rgb[0]!, rgb[1]!, rgb[2]!, outA];
      }
      return [0, 1, 2, 3].map((c) => {
        const top = t00[c]! * (1 - tx) + t10[c]! * tx;
        const bot = t01[c]! * (1 - tx) + t11[c]! * tx;
        return top * (1 - ty) + bot * ty;
      }) as [number, number, number, number];
    };

    for (let glY = y0; glY < y1; glY += 1) {
      const vUvY = (glY + 0.5) / h;
      for (let glX = x0; glX < x1; glX += 1) {
        const vUvX = (glX + 0.5) / w;
        const [ox, oy] = sampleDisp(vUvX, 1 - vUvY);
        const dstIdx = (glY * w + glX) * 4;
        if (ox === 0 && oy === 0) {
          const srcIdx = (glY * src.width + glX) * 4;
          dstBuf[dstIdx] = srcBuf[srcIdx]!;
          dstBuf[dstIdx + 1] = srcBuf[srcIdx + 1]!;
          dstBuf[dstIdx + 2] = srcBuf[srcIdx + 2]!;
          dstBuf[dstIdx + 3] = srcBuf[srcIdx + 3]!;
        } else {
          const su = Math.max(0, Math.min(1, vUvX + ox / gw));
          const sv = Math.max(0, Math.min(1, vUvY - oy / gh));
          const [r, g, b, a] = sampleSrc(su, sv);
          dstBuf[dstIdx] = r;
          dstBuf[dstIdx + 1] = g;
          dstBuf[dstIdx + 2] = b;
          dstBuf[dstIdx + 3] = a;
        }
      }
    }
  };

  const gl: Record<string, unknown> = {
    ...GL,
    getExtension: (name: string) =>
      name === 'EXT_color_buffer_float' || name === 'OES_texture_float_linear' ? {} : null,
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
    isEnabled: (cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled,
    isContextLost: () => false,
    getError: () => GL.NO_ERROR,
    createShader: () => ({ id: nextId++ }),
    shaderSource: (shader: object, source: string) => { shaderSources.set(shader, source); },
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => {
      const p: MockProgram = { id: nextId++, kind: 'other', uniforms: new Map() };
      programShaders.set(p, []);
      return p;
    },
    attachShader: (program: MockProgram, shader: object) => {
      const src = shaderSources.get(shader);
      if (src) programShaders.get(program)?.push(src);
    },
    linkProgram: (program: MockProgram) => {
      program.kind = detectProgramKind(programShaders.get(program) ?? []);
    },
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => {},
    useProgram: (program: MockProgram | null) => { currentProgram = program; },
    getUniformLocation: (program: MockProgram, name: string) => {
      const loc = { id: nextId++ };
      uniformLocations.set(loc, { program, name });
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
    uniform3f: () => {},
    uniform4f: () => {},
    uniform1fv: () => {},
    uniform1iv: () => {},
    uniform2fv: () => {},
    uniform3fv: () => {},
    uniform4fv: () => {},
    uniformMatrix3fv: () => {},
    uniformMatrix4fv: () => {},
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer: () => {},
    bufferData: () => {},
    deleteBuffer: () => {},
    createVertexArray: () => ({ id: nextId++ }),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    createTexture: (): MockTex => ({
      id: nextId++,
      width: 0,
      height: 0,
      internalFormat: 0,
      format: 0,
      type: 0,
      filter: GL.NEAREST,
      rgba: null,
      rg: null,
    }),
    deleteTexture: () => {},
    activeTexture: (unit: number) => { activeUnit = unit - GL.TEXTURE0; },
    bindTexture: (_target: number, tex: MockTex | null) => { boundTextures.set(activeUnit, tex); },
    texParameteri: (_target: number, pname: number, param: number) => {
      const tex = boundTextures.get(activeUnit);
      if (tex && (pname === GL.TEXTURE_MIN_FILTER || pname === GL.TEXTURE_MAG_FILTER)) {
        tex.filter = param;
      }
    },
    pixelStorei: () => {},
    texImage2D: (
      _target: number,
      _level: number,
      internalFormat: number,
      width: number,
      height: number,
      _border: number,
      format: number,
      type: number,
      data: ArrayBufferView | null,
    ) => {
      const tex = boundTextures.get(activeUnit);
      if (tex) {
        tex.width = width;
        tex.height = height;
        tex.internalFormat = internalFormat;
        tex.format = format;
        tex.type = type;
        if (simulatePixels) {
          if (format === GL.RG && type === GL.FLOAT) {
            tex.rg = new Float32Array(width * height * 2);
            if (data instanceof Float32Array) tex.rg.set(data.subarray(0, tex.rg.length));
          } else {
            tex.rgba = new Float32Array(width * height * 4);
            if (data instanceof Uint8Array) {
              for (let i = 0; i < tex.rgba.length && i < data.length; i += 1) {
                tex.rgba[i] = data[i]! / 255;
              }
            } else if (data instanceof Float32Array) {
              tex.rgba.set(data.subarray(0, tex.rgba.length));
            }
          }
        }
      }
      counters.texImage2DCount += 1;
      counters.texImage2DBytes += data ? data.byteLength : width * height * bytesPerTexel(GL, format, type);
    },
    texSubImage2D: (
      _target: number,
      _level: number,
      xOffset: number,
      yOffset: number,
      width: number,
      height: number,
      format: number,
      type: number,
      data: ArrayBufferView,
    ) => {
      const tex = boundTextures.get(activeUnit);
      if (simulatePixels && tex && format === GL.RG && type === GL.FLOAT && data instanceof Float32Array) {
        if (!tex.rg) tex.rg = new Float32Array(tex.width * tex.height * 2);
        for (let r = 0; r < height; r += 1) {
          const dstStart = ((yOffset + r) * tex.width + xOffset) * 2;
          const srcStart = r * width * 2;
          tex.rg.set(data.subarray(srcStart, srcStart + width * 2), dstStart);
        }
      }
      counters.texSubImage2DCount += 1;
      counters.texSubImage2DBytes += data.byteLength;
    },
    createFramebuffer: (): MockFbo => {
      counters.createFramebuffer += 1;
      const fbo: MockFbo = { id: nextId++, colorTex: null };
      liveFbos.add(fbo);
      return fbo;
    },
    deleteFramebuffer: (fbo: MockFbo | null) => {
      counters.deleteFramebuffer += 1;
      if (fbo) liveFbos.delete(fbo);
    },
    bindFramebuffer: (target: number, fbo: MockFbo | null) => {
      if (target === GL.FRAMEBUFFER) {
        boundFbo = fbo;
        boundReadFbo = fbo;
        boundDrawFbo = fbo;
      } else if (target === GL.READ_FRAMEBUFFER) {
        boundReadFbo = fbo;
      } else if (target === GL.DRAW_FRAMEBUFFER) {
        boundDrawFbo = fbo;
      }
    },
    framebufferTexture2D: (target: number, _att: number, _texTarget: number, tex: MockTex | null) => {
      const fbo = target === GL.READ_FRAMEBUFFER ? boundReadFbo : target === GL.DRAW_FRAMEBUFFER ? boundDrawFbo : boundFbo;
      if (fbo) fbo.colorTex = tex;
    },
    checkFramebufferStatus: () => {
      counters.checkFramebufferStatus += 1;
      return GL.FRAMEBUFFER_COMPLETE;
    },
    blitFramebuffer: (
      sx0: number, sy0: number, sx1: number, sy1: number,
      dx0: number, dy0: number, dx1: number, dy1: number,
    ) => {
      counters.blitFramebufferCalls += 1;
      const bw = Math.abs(dx1 - dx0);
      const bh = Math.abs(dy1 - dy0);
      counters.blitPixels += bw * bh;
      if (simulatePixels && boundReadFbo?.colorTex?.rgba && boundDrawFbo?.colorTex?.rgba) {
        const src = boundReadFbo.colorTex;
        const dst = boundDrawFbo.colorTex;
        for (let r = 0; r < bh; r += 1) {
          const srcRow = (sy0 + r) * src.width + sx0;
          const dstRow = (dy0 + r) * dst.width + dx0;
          dst.rgba!.set(src.rgba!.subarray(srcRow * 4, (srcRow + bw) * 4), dstRow * 4);
        }
      }
    },
    viewport: (x: number, y: number, w: number, h: number) => { viewportRect = [x, y, w, h]; },
    scissor: (x: number, y: number, w: number, h: number) => { scissorRect = [x, y, w, h]; },
    enable: (cap: number) => {
      if (cap === GL.SCISSOR_TEST) {
        scissorEnabled = true;
        counters.scissorEnabledAtExit = true;
      }
    },
    disable: (cap: number) => {
      if (cap === GL.SCISSOR_TEST) {
        scissorEnabled = false;
        counters.scissorEnabledAtExit = false;
      }
    },
    clearColor: () => {},
    clear: () => {},
    flush: () => {},
    finish: () => {},
    drawArrays: () => {
      if (currentProgram?.kind === 'warp' && throwOnNextWarpDraw) {
        throwOnNextWarpDraw = false;
        throw new Error('simulated warp draw failure');
      }
      counters.draws += 1;
      const [vx, vy, vw, vh] = viewportRect;
      let x0 = vx;
      let y0 = vy;
      let x1 = vx + vw;
      let y1 = vy + vh;
      if (scissorEnabled) {
        x0 = Math.max(x0, scissorRect[0]);
        y0 = Math.max(y0, scissorRect[1]);
        x1 = Math.min(x1, scissorRect[0] + scissorRect[2]);
        y1 = Math.min(y1, scissorRect[1] + scissorRect[3]);
      }
      const w = Math.max(0, x1 - x0);
      const h = Math.max(0, y1 - y0);
      counters.shadedPixels += w * h;
      if (currentProgram?.kind === 'warp') {
        counters.lastWarpScissorEnabled = scissorEnabled;
        counters.lastScissor = scissorEnabled ? [...scissorRect] : null;
        const srcUnit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
        counters.lastWarpSourceFilter = boundTextures.get(srcUnit)?.filter ?? null;
        if (simulatePixels && boundFbo?.colorTex) {
          runWarpShader(boundFbo.colorTex, x0, y0, x1, y1);
        }
      } else if (currentProgram?.kind === 'copy' && simulatePixels && boundFbo?.colorTex?.rgba) {
        const srcUnit = (currentProgram.uniforms.get('uSource') as number | undefined) ?? 0;
        const src = boundTextures.get(srcUnit);
        if (src?.rgba && src.width === boundFbo.colorTex.width && src.height === boundFbo.colorTex.height) {
          boundFbo.colorTex.rgba.set(src.rgba);
        }
      }
    },
  };

  const canvas = {
    width: 1440,
    height: 900,
    getContext: () => gl,
  } as unknown as HTMLCanvasElement;

  return {
    canvas,
    gl,
    GL,
    counters,
    resetCounters,
    liveFbos,
    setThrowOnNextWarpDraw: (v: boolean) => { throwOnNextWarpDraw = v; },
    getTextureRgba: (handle: unknown): Float32Array | null => (handle as MockTex).rgba,
    getTextureRg: (handle: unknown): Float32Array | null => (handle as MockTex).rg,
  };
}

describe('Liquify regional warp, lazy backup, and incremental composite performance', () => {
  it('6000x4000 8-layer Liquify move shades <= 4 MP, uploads <= 32 KB via texSubImage2D, 0 checkFramebufferStatus, 0 eager copy', () => {
    const mock = createLiquifyMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const width = 6000;
    const height = 4000;
    const layers = Array.from({ length: 8 }, (_, idx) => {
      const id = `layer-${idx}`;
      compositor.resources.createLayerTexture(id, width, height);
      return createRasterLayer({ id, name: `Layer ${idx}`, width, height });
    });
    const doc = createDocument({ name: '6000x4000-8L', width, height, layers });
    const viewport = { zoom: 0.22, panX: 0, panY: 0 };
    const canvasSize = { width: 1440, height: 900, dpr: 1 };

    // Warm initial full composite.
    compositor.render(doc, viewport, canvasSize);

    // Pointerdown: beginLazyLayerBackup should copy 0 pixels eagerly.
    mock.resetCounters();
    const backupId = 'liquify-backup-1';
    expect(compositor.beginLazyLayerBackup('layer-7', backupId)).toBe(true);
    expect(mock.counters.blitPixels).toBe(0);
    expect(mock.counters.draws).toBe(0);

    // Build grid and apply first dab (warm liquifyTexture allocation).
    const grid = liquifyGridSize(width, height);
    const gridScale = grid.width / width;
    const field = createLiquifyField(grid.width, grid.height);
    applyLiquifyDab(field, {
      x: 3000 * gridScale,
      y: 2000 * gridScale,
      dx: 12 * gridScale,
      dy: 0,
      radius: 96 * gridScale,
      strength: 0.8,
      mode: 'push',
    });
    compositor.applyDisplacementWarp('layer-7', backupId, field.width, field.height, field.data);
    compositor.render(doc, viewport, canvasSize);

    // Measure steady-state pointermove (5-arg call, exact live CanvasView path).
    mock.resetCounters();
    applyLiquifyDab(field, {
      x: 3020 * gridScale,
      y: 2000 * gridScale,
      dx: 20 * gridScale,
      dy: 0,
      radius: 96 * gridScale,
      strength: 0.8,
      mode: 'push',
    });
    compositor.applyDisplacementWarp('layer-7', backupId, field.width, field.height, field.data);
    compositor.render(doc, viewport, canvasSize);

    const shadedMp = mock.counters.shadedPixels / 1e6;
    const uploadKb = mock.counters.texSubImage2DBytes / 1024;

    expect(mock.counters.texImage2DCount).toBe(0);
    expect(mock.counters.texSubImage2DCount).toBe(1);
    expect(uploadKb).toBeGreaterThan(0);
    expect(uploadKb).toBeLessThanOrEqual(32);
    expect(mock.counters.checkFramebufferStatus).toBe(0);
    expect(mock.counters.lastWarpScissorEnabled).toBe(true);
    // Warp + incremental 8-layer tile composite + 1.30 MP present stays <= 4.0 MP (down from 217.3 MP).
    expect(shadedMp).toBeLessThan(4.0);

    // Also measure explicit 6-arg dirty path on a middle layer (layer-3 of 8).
    const backupMid = 'liquify-backup-mid';
    mock.resetCounters();
    expect(compositor.beginLazyLayerBackup('layer-3', backupMid)).toBe(true);
    expect(mock.counters.blitPixels).toBe(0);

    const midField = createLiquifyField(grid.width, grid.height);
    const firstMidDirty = applyLiquifyPath(midField, {
      fromX: 1400, fromY: 1400, toX: 1412, toY: 1400,
      layerWidth: width, layerHeight: height, gridScale, brushSize: 160, strength: 0.8, mode: 'push',
    })!;
    mock.resetCounters();
    compositor.applyDisplacementWarp('layer-3', backupMid, midField.width, midField.height, midField.data, firstMidDirty);
    // First move on lazy backup blits only local 256x256 tiles, never the full 24 MP layer.
    expect(mock.counters.blitPixels).toBeGreaterThan(0);
    expect(mock.counters.blitPixels).toBeLessThan(2_000_000);
    compositor.render(doc, viewport, canvasSize);

    mock.resetCounters();
    const secondMidDirty = applyLiquifyPath(midField, {
      fromX: 1412, fromY: 1400, toX: 1428, toY: 1404,
      layerWidth: width, layerHeight: height, gridScale, brushSize: 160, strength: 0.8, mode: 'push',
    })!;
    compositor.applyDisplacementWarp('layer-3', backupMid, midField.width, midField.height, midField.data, secondMidDirty);
    compositor.render(doc, viewport, canvasSize);
    const midShadedMp = mock.counters.shadedPixels / 1e6;
    const midUploadKb = mock.counters.texSubImage2DBytes / 1024;
    expect(mock.counters.texImage2DCount).toBe(0);
    expect(mock.counters.texSubImage2DCount).toBe(1);
    expect(midUploadKb).toBeLessThanOrEqual(32);
    expect(mock.counters.checkFramebufferStatus).toBe(0);
    expect(midShadedMp).toBeLessThan(4.0);

    compositor.dispose();
  });

  /** Exact CPU reference of full-frame warpFragmentShader over an RGBA Float32 bottom-up buffer. */
  function referenceWarpRgba(source: Float32Array, width: number, height: number, field: LiquifyField): Float32Array {
    const out = new Float32Array(source.length);
    const gw = field.width;
    const gh = field.height;
    const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const sampleDisp = (u: number, v: number): [number, number] => {
      const gx = u * gw - 0.5;
      const gy = v * gh - 0.5;
      const bx = Math.floor(gx);
      const by = Math.floor(gy);
      const fx = gx - bx;
      const fy = gy - by;
      const at = (cx: number, cy: number, c: 0 | 1) =>
        field.data[(clampInt(cy, 0, gh - 1) * gw + clampInt(cx, 0, gw - 1)) * 2 + c]!;
      const dx = (at(bx, by, 0) * (1 - fx) + at(bx + 1, by, 0) * fx) * (1 - fy)
        + (at(bx, by + 1, 0) * (1 - fx) + at(bx + 1, by + 1, 0) * fx) * fy;
      const dy = (at(bx, by, 1) * (1 - fx) + at(bx + 1, by, 1) * fx) * (1 - fy)
        + (at(bx, by + 1, 1) * (1 - fx) + at(bx + 1, by + 1, 1) * fx) * fy;
      return [dx, dy];
    };
    const sampleLinearSrc = (u: number, v: number, c: number): number => {
      const fxFull = u * width - 0.5;
      const fyFull = v * height - 0.5;
      const ix = Math.floor(fxFull);
      const iy = Math.floor(fyFull);
      const tx = fxFull - ix;
      const ty = fyFull - iy;
      const sAt = (cx: number, cy: number) =>
        source[(clampInt(cy, 0, height - 1) * width + clampInt(cx, 0, width - 1)) * 4 + c]!;
      const top = sAt(ix, iy) * (1 - tx) + sAt(ix + 1, iy) * tx;
      const bot = sAt(ix, iy + 1) * (1 - tx) + sAt(ix + 1, iy + 1) * tx;
      return top * (1 - ty) + bot * ty;
    };
    for (let glY = 0; glY < height; glY += 1) {
      const vUvY = (glY + 0.5) / height;
      for (let glX = 0; glX < width; glX += 1) {
        const vUvX = (glX + 0.5) / width;
        const [ox, oy] = sampleDisp(vUvX, 1 - vUvY);
        const idx = (glY * width + glX) * 4;
        if (ox === 0 && oy === 0) {
          out[idx] = source[idx]!;
          out[idx + 1] = source[idx + 1]!;
          out[idx + 2] = source[idx + 2]!;
          out[idx + 3] = source[idx + 3]!;
        } else {
          const su = Math.max(0, Math.min(1, vUvX + ox / gw));
          const sv = Math.max(0, Math.min(1, vUvY - oy / gh));
          out[idx] = sampleLinearSrc(su, sv, 0);
          out[idx + 1] = sampleLinearSrc(su, sv, 1);
          out[idx + 2] = sampleLinearSrc(su, sv, 2);
          out[idx + 3] = sampleLinearSrc(su, sv, 3);
        }
      }
    }
    return out;
  }

  function makeSyntheticLayerRgba(width: number, height: number): Float32Array {
    const buf = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        buf[idx] = (x + 17) / (width + 32);
        buf[idx + 1] = (y + 11) / (height + 32);
        buf[idx + 2] = (((x * 13 + y * 29) % 251) + 1) / 255;
        buf[idx + 3] = 1;
      }
    }
    return buf;
  }

  function maxAbsDiff(a: Float32Array, b: Float32Array): number {
    expect(a.length).toBe(b.length);
    let maxDiff = 0;
    for (let i = 0; i < a.length; i += 1) {
      const diff = Math.abs(a[i]! - b[i]!);
      if (diff > maxDiff) maxDiff = diff;
    }
    return maxDiff;
  }

  it('produces bit-identical pixels to full-frame warp across lazy backup tiles, displaced cross-tile reads, zero-return, and consecutive strokes', () => {
    const width = 600;
    const height = 400;
    const mock = createLiquifyMockWebGL2({ simulatePixels: true });
    const compositor = new Compositor(mock.canvas);
    const layerId = 'photo';
    const layerTex = compositor.resources.createLayerTexture(layerId, width, height);
    const initialRgba = makeSyntheticLayerRgba(width, height);
    mock.getTextureRgba(layerTex.handle)!.set(initialRgba);

    const grid = liquifyGridSize(width, height, 128);
    const gridScale = grid.width / width;

    // Stroke 1: lazy backup + strong push near tile boundary (x=280, y=100) pushing right
    // so displaced backward reads sample left across the x=256 tile boundary!
    const backup1 = 'liquify-backup-s1';
    expect(compositor.beginLazyLayerBackup(layerId, backup1)).toBe(true);
    const field1 = createLiquifyField(grid.width, grid.height);

    // Zero-motion push pointerdown must be a 0-draw, 0-upload, 0-blit no-op.
    mock.resetCounters();
    applyLiquifyDab(field1, { x: 280 * gridScale, y: 100 * gridScale, dx: 0, dy: 0, radius: 36 * gridScale, strength: 1, mode: 'push' });
    compositor.applyDisplacementWarp(layerId, backup1, field1.width, field1.height, field1.data);
    expect(mock.counters.draws).toBe(0);
    expect(mock.counters.texSubImage2DCount).toBe(0);
    expect(mock.counters.blitPixels).toBe(0);

    // Multi-step strong push across x=280..360 (pulls pixels from x < 256 in the uncopied left tile!).
    for (const [fx, fy, tx, ty] of [
      [280, 100, 340, 100],
      [340, 100, 410, 115],
      [410, 115, 410, 165],
    ] as const) {
      applyLiquifyPath(field1, {
        fromX: fx, fromY: fy, toX: tx, toY: ty,
        layerWidth: width, layerHeight: height, gridScale, brushSize: 80, strength: 1, mode: 'push',
      });
      // Exercise the 5-arg live CanvasView path (shadow diff).
      compositor.applyDisplacementWarp(layerId, backup1, field1.width, field1.height, field1.data);
    }

    // Verify lazy backup did NOT eagerly copy the entire 600x400 image (bottom-left/right tiles untouched),
    // yet EVERY warped pixel including cross-tile reads is bit-identical to full-frame reference!
    const expectedStroke1 = referenceWarpRgba(initialRgba, width, height, field1);
    const actualStroke1 = mock.getTextureRgba(layerTex.handle)!;
    expect(maxAbsDiff(actualStroke1, expectedStroke1)).toBe(0);

    // Reverse dab pushing cells back toward zero (including exact zero-return) stays bit-identical!
    const zeroField = createLiquifyField(grid.width, grid.height);
    const dab1 = applyLiquifyDab(zeroField, { x: 40, y: 40, dx: 5, dy: -3, radius: 5, strength: 1, mode: 'push' })!;
    expect(dab1).not.toBeNull();
    // Apply to stroke 1 via explicit 6-arg path too: grow + twirl inside stroke 1.
    const growDirty = applyLiquifyPath(field1, {
      fromX: 460, fromY: 280, toX: 460, toY: 280,
      layerWidth: width, layerHeight: height, gridScale, brushSize: 70, strength: 0.75, mode: 'grow',
    })!;
    compositor.applyDisplacementWarp(layerId, backup1, field1.width, field1.height, field1.data, growDirty);
    const twirlDirty = applyLiquifyPath(field1, {
      fromX: 460, fromY: 280, toX: 460, toY: 280,
      layerWidth: width, layerHeight: height, gridScale, brushSize: 70, strength: 0.75, mode: 'twirl',
    })!;
    compositor.applyDisplacementWarp(layerId, backup1, field1.width, field1.height, field1.data, twirlDirty);
    expect(maxAbsDiff(actualStroke1, referenceWarpRgba(initialRgba, width, height, field1))).toBe(0);

    // Push a cell in field1 back to exact zero and verify the scissored warp restores pristine backup pixels.
    const reverseDab = applyLiquifyDab(field1, { x: 10, y: 10, dx: 3, dy: 0, radius: 4, strength: 1, mode: 'push' })!;
    compositor.applyDisplacementWarp(layerId, backup1, field1.width, field1.height, field1.data, {
      gridRect: reverseDab,
      pixelRect: liquifyGridRectToPixelRect(reverseDab, field1.width, field1.height, width, height)!,
    });
    expect(maxAbsDiff(actualStroke1, referenceWarpRgba(initialRgba, width, height, field1))).toBe(0);
    const undoDab = applyLiquifyDab(field1, { x: 10, y: 10, dx: -3, dy: 0, radius: 4, strength: 1, mode: 'push' })!;
    compositor.applyDisplacementWarp(layerId, backup1, field1.width, field1.height, field1.data, {
      gridRect: undoDab,
      pixelRect: liquifyGridRectToPixelRect(undoDab, field1.width, field1.height, width, height)!,
    });
    expect(maxAbsDiff(actualStroke1, referenceWarpRgba(initialRgba, width, height, field1))).toBe(0);

    // Finish Stroke 1 and start Stroke 2 with a NEW backupId OVERLAPPING Stroke 1's grid region!
    // Pre-mortem #1: Stroke 1's non-zero texels in liquifyTexture MUST be cleared before Stroke 2 draws.
    const postStroke1 = actualStroke1.slice();
    compositor.disposeLayerResource(backup1);
    const backup2 = 'liquify-backup-s2';
    expect(compositor.beginLazyLayerBackup(layerId, backup2)).toBe(true);
    const field2 = createLiquifyField(grid.width, grid.height);
    const stroke2Dirty = applyLiquifyPath(field2, {
      fromX: 300, fromY: 110, toX: 320, toY: 140,
      layerWidth: width, layerHeight: height, gridScale, brushSize: 60, strength: 0.9, mode: 'push',
    })!;
    compositor.applyDisplacementWarp(layerId, backup2, field2.width, field2.height, field2.data, stroke2Dirty);
    expect(maxAbsDiff(actualStroke1, referenceWarpRgba(postStroke1, width, height, field2))).toBe(0);

    // Cancel Stroke 2 via restoreLayerTexture: restores ONLY dirty tiles and matches postStroke1 bit-for-bit!
    expect(compositor.restoreLayerTexture(backup2, layerId)).toBe(true);
    expect(maxAbsDiff(actualStroke1, postStroke1)).toBe(0);

    compositor.disposeLayerResource(backup2);
    compositor.dispose();
  });

  it('uses bottom-up scissor Y, resets GL state even on draw throw, and deletes cached FBO on clear/dispose', () => {
    const width = 400;
    const height = 300;
    const mock = createLiquifyMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    const layerId = 'photo';
    const backupId = 'liquify-backup-hygiene';
    compositor.resources.createLayerTexture(layerId, width, height);
    expect(compositor.beginLazyLayerBackup(layerId, backupId)).toBe(true);

    const grid = liquifyGridSize(width, height, 64);
    const field = createLiquifyField(grid.width, grid.height);
    // Dab near the TOP of the image (top-down y ≈ 30) → bottom-up GL scissorY must be near height - (y + h).
    const dabRect = applyLiquifyDab(field, { x: 10, y: 5, dx: 2, dy: 0, radius: 3, strength: 1, mode: 'push' })!;
    const expectedPixelRect = liquifyGridRectToPixelRect(dabRect, field.width, field.height, width, height)!;
    expect(expectedPixelRect.y).toBeLessThan(height / 3);

    const fbosBefore = mock.liveFbos.size;
    compositor.applyDisplacementWarp(layerId, backupId, field.width, field.height, field.data, {
      gridRect: dabRect,
      pixelRect: expectedPixelRect,
    });
    expect(mock.counters.lastWarpScissorEnabled).toBe(true);
    expect(mock.counters.lastScissor).toEqual([
      expectedPixelRect.x,
      height - (expectedPixelRect.y + expectedPixelRect.h),
      expectedPixelRect.w,
      expectedPixelRect.h,
    ]);
    expect(mock.counters.scissorEnabledAtExit).toBe(false);
    // Cached liquifyTargetFbo allocated once and stays live until clear/dispose.
    expect(mock.liveFbos.size).toBe(fbosBefore + 1);

    // Even if drawArrays throws, SCISSOR_TEST must be disabled and filter restored to NEAREST.
    const dab2 = applyLiquifyDab(field, { x: 12, y: 5, dx: 2, dy: 0, radius: 3, strength: 1, mode: 'push' })!;
    mock.setThrowOnNextWarpDraw(true);
    expect(() =>
      compositor.applyDisplacementWarp(layerId, backupId, field.width, field.height, field.data, {
        gridRect: dab2,
      }),
    ).toThrow('simulated warp draw failure');
    expect(mock.counters.scissorEnabledAtExit).toBe(false);

    // clear() releases the cached liquifyTargetFbo without leaking.
    compositor.clear({ width: 400, height: 300, dpr: 1 });
    expect(mock.liveFbos.size).toBe(fbosBefore);

    compositor.dispose();
  });

  it('uses premultiplied sampleBilinear on NEAREST uSource so Liquify keeps white RGB across transparent edges', () => {
    expect(warpFragmentShader).toContain(bilinearGLSL);
    expect(warpFragmentShader).toContain('sampleBilinear(uSource, uv, vec2(1.0) / vec2(textureSize(uSource, 0)))');
    expect(warpFragmentShader).not.toContain('texture(uSource, uv)');

    const width = 64;
    const height = 64;
    const mock = createLiquifyMockWebGL2({ simulatePixels: true });
    const compositor = new Compositor(mock.canvas);
    const layerId = 'cutout-disc';
    const backupId = 'cutout-disc-backup';
    const layer = createRasterLayer({ id: layerId, name: 'Cutout', width, height });
    compositor.createLayerTexture(layer, [0, 0, 0, 0]);

    // Opaque white disc (1, 1, 1, 1) on transparent black (0, 0, 0, 0).
    const disc = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        if (Math.hypot(x - 32, y - 32) <= 14) {
          disc[idx] = 1;
          disc[idx + 1] = 1;
          disc[idx + 2] = 1;
          disc[idx + 3] = 1;
        }
      }
    }
    const resources = (compositor as unknown as {
      resources: { getTexture: (id: string) => { handle: MockTex; setFilter: (f: number) => void } | null };
    }).resources;
    resources.getTexture(layerId)!.handle.rgba!.set(disc);
    compositor.beginLazyLayerBackup(layerId, backupId);

    // Even if the backup texture previously had LINEAR filter set, applyDisplacementWarp keeps/sets NEAREST.
    const backupTex = resources.getTexture(backupId)!;
    backupTex.setFilter(mock.GL.LINEAR);

    const grid = liquifyGridSize(width, height);
    const field = createLiquifyField(grid.width, grid.height);
    const dirty = applyLiquifyDab(field, {
      x: 46 * (grid.width / width),
      y: 32 * (grid.height / height),
      dx: 3,
      dy: 0,
      radius: 8,
      strength: 0.9,
      mode: 'push',
    })!;
    compositor.applyDisplacementWarp(layerId, backupId, field.width, field.height, field.data, { gridRect: dirty });

    expect(mock.counters.lastWarpSourceFilter).toBe(mock.GL.NEAREST);

    const warped = resources.getTexture(layerId)!.handle.rgba!;
    let partialEdgePixels = 0;
    for (let i = 0; i < warped.length; i += 4) {
      const a = warped[i + 3]!;
      if (a > 0.05 && a < 0.95) {
        partialEdgePixels += 1;
        expect(warped[i]!).toBeCloseTo(1, 5);
        expect(warped[i + 1]!).toBeCloseTo(1, 5);
        expect(warped[i + 2]!).toBeCloseTo(1, 5);
      }
    }
    expect(partialEdgePixels).toBeGreaterThan(0);

    compositor.dispose();
  });
});
