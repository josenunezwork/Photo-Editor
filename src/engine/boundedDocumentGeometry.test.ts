import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoundedDocumentGeometry,
  boundedGeometryPeakBytes,
  disposeGeometryCheckpoint,
  GEOMETRY_SCRATCH_BYTES,
} from './boundedDocumentGeometry';
import {
  float32ToHalfBits,
  inverseDocumentGeometryResourceWork,
  planDocumentGeometryResources,
  type DocumentGeometryResourceWork,
} from './documentGeometryResources';
import type { AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';
import type { ResourceManager } from './ResourceManager';
import { Texture } from './gl/texture';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { resolveDeviceHistoryMemoryBudgetBytes } from '@/state/history';
import { readRegionTileSpillRecord, writeRegionTileSpillRecord, deleteRegionTileSpillRecord } from '@/ui/canvas/pixelOps/regionTileSpillStore';

vi.mock('@/ui/canvas/pixelOps/regionTileSpillStore', () => ({
  createRegionTileSpillId: vi.fn(() => crypto.randomUUID()),
  writeRegionTileSpillRecord: vi.fn(),
  readRegionTileSpillRecord: vi.fn(),
  deleteRegionTileSpillRecord: vi.fn(),
}));

function work(width: number, height: number, count: number, scale: number): DocumentGeometryResourceWork {
  const beforePlan = Array.from({ length: count }, (_, index) => ({ layerId: `photo-${index}`, source: true, mask: false, width, height }));
  return {
    beforePlan,
    afterPlan: beforePlan.map(entry => ({ ...entry, width: Math.round(width * scale), height: Math.round(height * scale) })),
    operation: { kind: 'scale-image', width: Math.round(width * scale), height: Math.round(height * scale) },
  };
}

function halfBitsToFloat32(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return mantissa === 0 ? (sign < 0 ? -0 : 0) : sign * mantissa * 2 ** -24;
  if (exponent === 0x1f) return mantissa === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

interface SoftwareTexStorage {
  width: number;
  height: number;
  internalFormat: number;
  half: Uint16Array | null;
  bytes: Uint8Array | null;
}

function createSoftwareGlHarness() {
  const RGBA8 = 0x8058;
  const RGBA16F = 0x881a;
  const RGBA = 0x1908;
  const UNSIGNED_BYTE = 0x1401;
  const HALF_FLOAT = 0x140b;
  const FLOAT = 0x1406;
  const TEXTURE_2D = 0x0de1;
  const TEXTURE0 = 0x84c0;
  const FRAMEBUFFER = 0x8d40;
  const READ_FRAMEBUFFER = 0x8ca8;
  const DRAW_FRAMEBUFFER = 0x8ca9;
  const FRAMEBUFFER_COMPLETE = 0x8cd5;
  const SCISSOR_TEST = 0x0c11;
  const BLEND = 0x0be2;
  const DITHER = 0x0bd0;
  const NO_ERROR = 0;
  const INVALID_OPERATION = 0x0502;

  const textures = new Map<object, SoftwareTexStorage>();
  const fboAttachments = new Map<object, object>();
  const programs = new Set<object>();
  const fbos = new Set<object>();
  let activeUnit = TEXTURE0;
  let error = NO_ERROR;
  const boundTextures = new Map<number, object | null>();
  let readFbo: object | null = null;
  let drawFbo: object | null = null;
  let currentProgram: object | null = null;
  let viewport = new Int32Array([0, 0, 1, 1]);
  let scissor = new Int32Array([0, 0, 1, 1]);
  const enabled = new Set<number>();
  let packAlignment = 4;
  let unpackAlignment = 4;
  const uniforms = new Map<string, number | readonly number[]>();

  const gl = {
    RGBA8, RGBA16F, RGBA, UNSIGNED_BYTE, HALF_FLOAT, FLOAT, TEXTURE_2D, TEXTURE0,
    FRAMEBUFFER, READ_FRAMEBUFFER, DRAW_FRAMEBUFFER, FRAMEBUFFER_COMPLETE,
    COLOR_ATTACHMENT0: 0x8ce0,
    NEAREST: 0x2600, CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, LINK_STATUS: 0x8b82, COMPILE_STATUS: 0x8b81,
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4, TRIANGLES: 0x0004,
    SCISSOR_TEST, BLEND, DITHER, NO_ERROR,
    READ_FRAMEBUFFER_BINDING: 0x8caa, DRAW_FRAMEBUFFER_BINDING: 0x8ca6, FRAMEBUFFER_BINDING: 0x8ca6,
    VIEWPORT: 0x0ba2, SCISSOR_BOX: 0x0c10, ACTIVE_TEXTURE: 0x84e0, TEXTURE_BINDING_2D: 0x8069,
    CURRENT_PROGRAM: 0x8b8d, PACK_ALIGNMENT: 0x0d05, UNPACK_ALIGNMENT: 0x0cf5,
    IMPLEMENTATION_COLOR_READ_FORMAT: 0x8b9b, IMPLEMENTATION_COLOR_READ_TYPE: 0x8b9a,
    R16F: 0x822d, R8: 0x8229,

    isContextLost: () => false,
    getError: () => {
      const result = error;
      error = NO_ERROR;
      return result;
    },
    getExtension: () => null,
    createTexture: () => { const handle = {}; textures.set(handle, { width: 0, height: 0, internalFormat: RGBA8, half: null, bytes: null }); return handle; },
    deleteTexture: (handle: object | null) => {
      if (!handle) return;
      textures.delete(handle);
      for (const [unit, binding] of boundTextures) {
        if (binding === handle) boundTextures.set(unit, null);
      }
    },
    activeTexture: (unit: number) => { activeUnit = unit; },
    bindTexture: (_target: number, handle: object | null) => {
      if (handle && !textures.has(handle)) {
        error = INVALID_OPERATION;
        return;
      }
      boundTextures.set(activeUnit, handle);
    },
    texParameteri: () => {},
    pixelStorei: (pname: number, param: number) => {
      if (pname === 0x0d05) packAlignment = param;
      if (pname === 0x0cf5) unpackAlignment = param;
    },
    texImage2D: (_target: number, _level: number, internalFormat: number, width: number, height: number, _border: number, _format: number, type: number, data: ArrayBufferView | null) => {
      const bound = boundTextures.get(activeUnit);
      if (!bound) throw new Error('No texture bound.');
      if (internalFormat === RGBA16F) {
        const half = new Uint16Array(width * height * 4);
        if (data instanceof Uint16Array) half.set(data);
        else if (data instanceof Float32Array) for (let i = 0; i < data.length; i += 1) half[i] = float32ToHalfBits(data[i]!);
        textures.set(bound, { width, height, internalFormat, half, bytes: null });
      } else {
        const bytes = new Uint8Array(width * height * 4);
        if (data instanceof Uint8Array && type === UNSIGNED_BYTE) bytes.set(data);
        textures.set(bound, { width, height, internalFormat, half: null, bytes });
      }
    },
    texSubImage2D: (_target: number, _level: number, xOffset: number, yOffset: number, width: number, height: number, _format: number, type: number, data: ArrayBufferView) => {
      const bound = boundTextures.get(activeUnit);
      const storage = bound ? textures.get(bound) : undefined;
      if (!storage) throw new Error('No texture storage.');
      if (storage.half) {
        const src = type === HALF_FLOAT && data instanceof Uint16Array
          ? data
          : (() => {
            const f32 = data as Float32Array;
            const out = new Uint16Array(f32.length);
            for (let i = 0; i < f32.length; i += 1) out[i] = float32ToHalfBits(f32[i]!);
            return out;
          })();
        for (let row = 0; row < height; row += 1) {
          const dstStart = ((yOffset + row) * storage.width + xOffset) * 4;
          const srcStart = row * width * 4;
          storage.half.set(src.subarray(srcStart, srcStart + width * 4), dstStart);
        }
      } else if (storage.bytes && data instanceof Uint8Array) {
        for (let row = 0; row < height; row += 1) {
          const dstStart = ((yOffset + row) * storage.width + xOffset) * 4;
          const srcStart = row * width * 4;
          storage.bytes.set(data.subarray(srcStart, srcStart + width * 4), dstStart);
        }
      }
    },
    createFramebuffer: () => { const fbo = {}; fbos.add(fbo); return fbo; },
    deleteFramebuffer: (fbo: object | null) => { if (fbo) { fbos.delete(fbo); fboAttachments.delete(fbo); } },
    isFramebuffer: (fbo: object | null) => Boolean(fbo && fbos.has(fbo)),
    bindFramebuffer: (target: number, fbo: object | null) => {
      if (target === FRAMEBUFFER) { readFbo = fbo; drawFbo = fbo; }
      else if (target === READ_FRAMEBUFFER) readFbo = fbo;
      else if (target === DRAW_FRAMEBUFFER) drawFbo = fbo;
    },
    framebufferTexture2D: (target: number, _attachment: number, _texTarget: number, tex: object | null) => {
      const fbo = target === READ_FRAMEBUFFER ? readFbo : drawFbo;
      if (fbo && tex) fboAttachments.set(fbo, tex);
    },
    checkFramebufferStatus: () => FRAMEBUFFER_COMPLETE,
    readPixels: (x: number, y: number, width: number, height: number, _format: number, type: number, dst: ArrayBufferView) => {
      const tex = readFbo ? fboAttachments.get(readFbo) : undefined;
      const storage = tex ? textures.get(tex) : undefined;
      if (!storage) throw new Error('Missing readback attachment.');
      if (storage.half && type === FLOAT && dst instanceof Float32Array) {
        let outIdx = 0;
        for (let row = 0; row < height; row += 1) {
          for (let col = 0; col < width; col += 1) {
            const srcIdx = ((y + row) * storage.width + (x + col)) * 4;
            for (let c = 0; c < 4; c += 1) dst[outIdx++] = halfBitsToFloat32(storage.half[srcIdx + c]!);
          }
        }
      } else if (storage.bytes && type === UNSIGNED_BYTE && dst instanceof Uint8Array) {
        let outIdx = 0;
        for (let row = 0; row < height; row += 1) {
          for (let col = 0; col < width; col += 1) {
            const srcIdx = ((y + row) * storage.width + (x + col)) * 4;
            for (let c = 0; c < 4; c += 1) dst[outIdx++] = storage.bytes[srcIdx + c]!;
          }
        }
      } else {
        throw new Error('Unsupported software readPixels format.');
      }
    },
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => { const p = {}; programs.add(p); return p; },
    deleteProgram: (p: object | null) => { if (p) programs.delete(p); },
    isProgram: (p: object | null) => Boolean(p && programs.has(p)),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    useProgram: (p: object | null) => { currentProgram = p; },
    getUniformLocation: (_p: object, name: string) => name as unknown as WebGLUniformLocation,
    uniform1i: (loc: unknown, v: number) => { uniforms.set(String(loc), v); },
    uniform1f: (loc: unknown, v: number) => { uniforms.set(String(loc), v); },
    uniform2f: (loc: unknown, x: number, y: number) => { uniforms.set(String(loc), [x, y]); },
    uniform4f: (loc: unknown, x: number, y: number, z: number, w: number) => { uniforms.set(String(loc), [x, y, z, w]); },
    createVertexArray: () => ({}),
    deleteVertexArray: () => {},
    bindVertexArray: () => {},
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    viewport: (x: number, y: number, w: number, h: number) => { viewport = new Int32Array([x, y, w, h]); },
    scissor: (x: number, y: number, w: number, h: number) => { scissor = new Int32Array([x, y, w, h]); },
    enable: (cap: number) => { enabled.add(cap); },
    disable: (cap: number) => { enabled.delete(cap); },
    isEnabled: (cap: number) => enabled.has(cap),
    getParameter: (pname: number) => {
      if (pname === 0x8caa) return readFbo;
      if (pname === 0x8ca6) return drawFbo;
      if (pname === 0x0ba2) return viewport.slice();
      if (pname === 0x0c10) return scissor.slice();
      if (pname === 0x84e0) return activeUnit;
      if (pname === 0x8069) return boundTextures.get(activeUnit) ?? null;
      if (pname === 0x8b8d) return currentProgram;
      if (pname === 0x0d05) return packAlignment;
      if (pname === 0x0cf5) return unpackAlignment;
      if (pname === 0x8b9b) return RGBA;
      if (pname === 0x8b9a) return FLOAT;
      return null;
    },
    drawArrays: () => {
      const dstHandle = drawFbo ? fboAttachments.get(drawFbo) : undefined;
      const srcUnit = Number(uniforms.get('u_source') ?? 0);
      const srcHandle = boundTextures.get(TEXTURE0 + srcUnit);
      const src = srcHandle ? textures.get(srcHandle) : undefined;
      const dst = dstHandle ? textures.get(dstHandle) : undefined;
      if (!src || !dst) throw new Error('Missing draw textures.');
      const before = uniforms.get('u_before') as readonly [number, number];
      const after = uniforms.get('u_after') as readonly [number, number];
      const offset = uniforms.get('u_offset') as readonly [number, number];
      const kind = Number(uniforms.get('u_kind') ?? 0);
      const xMin = enabled.has(SCISSOR_TEST) ? Math.max(0, scissor[0]!) : 0;
      const yMin = enabled.has(SCISSOR_TEST) ? Math.max(0, scissor[1]!) : 0;
      const xMax = enabled.has(SCISSOR_TEST) ? Math.min(dst.width, scissor[0]! + scissor[2]!) : dst.width;
      const yMax = enabled.has(SCISSOR_TEST) ? Math.min(dst.height, scissor[1]! + scissor[3]!) : dst.height;

      for (let py = yMin; py < yMax; py += 1) {
        for (let px = xMin; px < xMax; px += 1) {
          let sx = px;
          let sy = py;
          if (kind === 1) { sx = before[0] - 1 - px; sy = py; }
          else if (kind === 2) { sx = px; sy = before[1] - 1 - py; }
          else if (kind === 3) { sx = before[0] - 1 - py; sy = px; }
          else if (kind === 4) { sx = py; sy = before[1] - 1 - px; }
          else if (kind === 6) { sx = before[0] - 1 - px; sy = before[1] - 1 - py; }
          else if (kind === 5) { sx = px - offset[0]; sy = (before[1] - after[1]) + py + offset[1]; }
          const outOfBounds = sx < 0 || sy < 0 || sx >= before[0] || sy >= before[1];
          const dstIdx = (py * dst.width + px) * 4;
          const srcIdx = (Math.max(0, Math.min(before[1] - 1, sy)) * src.width + Math.max(0, Math.min(before[0] - 1, sx))) * 4;
          if (dst.half && src.half) {
            for (let c = 0; c < 4; c += 1) dst.half[dstIdx + c] = outOfBounds ? 0 : src.half[srcIdx + c]!;
          } else if (dst.bytes && src.bytes) {
            for (let c = 0; c < 4; c += 1) dst.bytes[dstIdx + c] = outOfBounds ? 0 : src.bytes[srcIdx + c]!;
          }
        }
      }
    },
  } as unknown as WebGL2RenderingContext;

  const live = new Map<string, { texture: Texture; mask?: Texture }>();
  const resources = {
    getTexture: (id: string) => live.get(id)?.texture ?? null,
    getMask: (id: string) => live.get(id)?.mask ?? null,
    replaceDocumentGeometryLayer: (entry: AgentDocumentGeometryResourcePlanEntry, source: Texture | null, mask: Texture | null) => {
      const current = live.get(entry.layerId);
      if (!current) throw new Error('Missing layer.');
      live.set(entry.layerId, { texture: source ?? current.texture, ...(mask ? { mask } : current.mask ? { mask: current.mask } : {}) });
      if (source) current.texture.destroy();
      if (mask) current.mask?.destroy();
    },
  } as unknown as ResourceManager;

  return { gl, textures, live, resources, formats: { internalFormat: RGBA16F, format: RGBA, type: HALF_FLOAT, precision: 'float16' as const } };
}

beforeEach(() => {
  vi.clearAllMocks();
  const disk = new Map<string, Uint8Array>();
  vi.mocked(writeRegionTileSpillRecord).mockImplementation(async (id, payload) => { disk.set(id, payload.slice()); return 'opfs'; });
  vi.mocked(readRegionTileSpillRecord).mockImplementation(async id => disk.get(id)?.slice() ?? null);
  vi.mocked(deleteRegionTileSpillRecord).mockImplementation(async id => { disk.delete(id); });
});

describe('bounded geometry allocation admission', () => {
  it.each([[4000, 3000], [6000, 4000], [8688, 5792]])('admits three-layer %ix%i photos without full float snapshots', (width, height) => {
    const deviceBudget = resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: 8, jsHeapSizeLimitBytes: 8 * 1024 ** 3, usedJsHeapSizeBytes: 0 }) * 3;
    for (const scale of [.5, 1, 2]) {
      const peak = boundedGeometryPeakBytes(work(width, height, 3, scale), 'float16');
      const compositor = Math.round(width * scale) * Math.round(height * scale) * 16;
      expect(peak + compositor).toBeLessThan(deviceBudget);
    }
  });
  it('reserves one destination at a time rather than all predecessor plus all successor textures', () => {
    const plan = work(6000, 4000, 3, 1);
    expect(boundedGeometryPeakBytes(plan, 'float16')).toBe(6000 * 4000 * 8 * 4 + GEOMETRY_SCRATCH_BYTES);
  });
  it('allows the reported camera-photo downsize in a modest device budget', () => {
    const plan = work(5184, 3456, 1, 1);
    const target = { ...plan, afterPlan: [{ ...plan.afterPlan[0]!, width: 5000, height: 3333 }] };
    const budget = resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: 2, jsHeapSizeLimitBytes: null }) * 3;
    expect(boundedGeometryPeakBytes(target, 'float16') + 5000 * 3333 * 16).toBeLessThan(budget);
  });
  it('keeps unsafe dimensions and low-memory devices fail closed', () => {
    expect(() => boundedGeometryPeakBytes(work(Number.MAX_SAFE_INTEGER, 100, 3, 2), 'float16')).toThrow(/Unsafe/);
    const budget = resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: .5, jsHeapSizeLimitBytes: null }) * 3;
    expect(boundedGeometryPeakBytes(work(8688, 5792, 3, 2), 'float16')).toBeGreaterThan(budget);
  });
});

describe('BoundedDocumentGeometry GPU pass inverse exactness and strip checkpoints', () => {
  it.each(['source', 'mask'] as const)('leaves unit zero unbound when replay replaces its bound %s', (binding) => {
    const { gl, textures, live, resources, formats } = createSoftwareGlHarness();
    const adapter = new BoundedDocumentGeometry(gl, formats, resources);
    const source = new Texture(gl, { width: 3, height: 5, internalFormat: formats.internalFormat, type: formats.type });
    const mask = new Texture(gl, { width: 3, height: 5, internalFormat: gl.RGBA8 });
    const other = new Texture(gl, { width: 1, height: 1, internalFormat: gl.RGBA8 });
    live.set('photo', { texture: source, mask });
    const retired = binding === 'source' ? source : mask;
    retired.bind(0);
    other.bind(2);
    const before = { layerId: 'photo', source: true, mask: true, width: 3, height: 5 };
    const after = { ...before, width: 5, height: 3 };

    adapter.transformSync({ beforePlan: [before], afterPlan: [after], operation: { kind: 'rotate-90-cw' } });

    expect(adapter.matchesPlan([after])).toBe(true);
    expect(textures.has(retired.handle)).toBe(false);
    expect(gl.getError()).toBe(gl.NO_ERROR);
    expect(gl.getParameter(gl.ACTIVE_TEXTURE)).toBe(gl.TEXTURE0 + 2);
    expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBe(other.handle);
    gl.activeTexture(gl.TEXTURE0);
    expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBeNull();
  });

  it.each([
    [3, 5],
    [5, 3],
    [7, 1],
    [1, 9],
    [15, 9],
  ])('inverts every flip and rotation bit-for-bit on %ix%i half-float layers with hidden RGB and masks', async (width, height) => {
    const { gl, textures, live, resources, formats } = createSoftwareGlHarness();
    const adapter = new BoundedDocumentGeometry(gl, formats, resources);
    const specialWords = [0x0000, 0x8000, 0x0001, 0x7bff, 0xb800, 0x4400, 0x3600, 0x3c00];
    const halfWords = new Uint16Array(width * height * 4);
    const maskBytes = new Uint8Array(width * height * 4);
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      halfWords[pixel * 4] = specialWords[(pixel * 3) % specialWords.length]!;
      halfWords[pixel * 4 + 1] = specialWords[(pixel * 3 + 1) % specialWords.length]!;
      halfWords[pixel * 4 + 2] = specialWords[(pixel * 3 + 2) % specialWords.length]!;
      halfWords[pixel * 4 + 3] = pixel % 2 === 0 ? 0x0000 : 0x3800;
      maskBytes[pixel * 4] = (pixel * 53) & 0xff;
      maskBytes[pixel * 4 + 1] = (pixel * 97) & 0xff;
      maskBytes[pixel * 4 + 2] = (pixel * 149) & 0xff;
      maskBytes[pixel * 4 + 3] = 255;
    }

    const sourceTex = new Texture(gl, { width, height, internalFormat: formats.internalFormat, format: formats.format, type: formats.type });
    sourceTex.uploadPixels(halfWords, formats.format, formats.type);
    const maskTex = new Texture(gl, { width, height, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    maskTex.uploadPixels(maskBytes, gl.RGBA, gl.UNSIGNED_BYTE);
    live.set('odd-layer', { texture: sourceTex, mask: maskTex });

    const layer = createRasterLayer({ id: 'odd-layer', name: 'Odd', width, height });
    layer.offset = { x: 3, y: 2 };
    layer.hasMask = true;
    const doc = createDocument({ name: 'Doc', width: width + 6, height: height + 4, layers: [layer] });

    for (const kind of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw', 'rotate-180'] as const) {
      const plan = planDocumentGeometry(doc, { kind });
      if (plan.kind !== 'planned') throw new Error(`Expected plan for ${kind}.`);
      const forward = planDocumentGeometryResources(plan);
      const inverse = inverseDocumentGeometryResourceWork(forward)!;
      await adapter.transform(forward, async () => {});
      expect(adapter.matchesPlan(forward.afterPlan)).toBe(true);
      adapter.transformSync(inverse);
      expect(adapter.matchesPlan(forward.beforePlan)).toBe(true);

      const restoredColor = textures.get(live.get('odd-layer')!.texture.handle as unknown as object)!;
      const restoredMask = textures.get(live.get('odd-layer')!.mask!.handle as unknown as object)!;
      expect(Array.from(restoredColor.half!)).toEqual(Array.from(halfWords));
      expect(Array.from(restoredMask.bytes!)).toEqual(Array.from(maskBytes));
    }
  });

  it('captures and restores multi-row native binary16 and mask strips with exact row orientation', async () => {
    const { gl, textures, live, resources, formats } = createSoftwareGlHarness();
    const adapter = new BoundedDocumentGeometry(gl, formats, resources);
    const width = 17;
    const height = 13;
    const halfWords = new Uint16Array(width * height * 4);
    const maskBytes = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row += 1) {
      for (let col = 0; col < width; col += 1) {
        const idx = (row * width + col) * 4;
        halfWords[idx] = float32ToHalfBits(row + col / 32);
        halfWords[idx + 1] = row % 2 === 0 ? 0x8000 : 0x7bff;
        halfWords[idx + 2] = 0x0001;
        halfWords[idx + 3] = col % 3 === 0 ? 0x0000 : 0x3c00;
        maskBytes[idx] = (row * 17 + col) & 0xff;
        maskBytes[idx + 3] = 255;
      }
    }
    const sourceTex = new Texture(gl, { width, height, internalFormat: formats.internalFormat, format: formats.format, type: formats.type });
    sourceTex.uploadPixels(halfWords, formats.format, formats.type);
    const maskTex = new Texture(gl, { width, height, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    maskTex.uploadPixels(maskBytes, gl.RGBA, gl.UNSIGNED_BYTE);
    live.set('strip-layer', { texture: sourceTex, mask: maskTex });

    const planEntry: AgentDocumentGeometryResourcePlanEntry = { layerId: 'strip-layer', source: true, mask: true, width, height };
    const checkpoint = await adapter.capture([planEntry], async () => {});
    expect(await adapter.matchesAsync(checkpoint)).toBe(true);

    // Mutate the live texture via a flip, then restore from the hydrated strip checkpoint.
    const flipWork: DocumentGeometryResourceWork = { beforePlan: [planEntry], afterPlan: [planEntry], operation: { kind: 'flip-vertical' } };
    adapter.transformSync(flipWork);
    expect(await adapter.matchesAsync(checkpoint)).toBe(false);

    for (const layer of checkpoint) {
      await layer.source?.hydrate();
      await layer.mask?.hydrate();
    }
    adapter.restore(checkpoint);
    expect(adapter.matches(checkpoint)).toBe(true);
    const restoredColor = textures.get(live.get('strip-layer')!.texture.handle as unknown as object)!;
    const restoredMask = textures.get(live.get('strip-layer')!.mask!.handle as unknown as object)!;
    expect(Array.from(restoredColor.half!)).toEqual(Array.from(halfWords));
    expect(Array.from(restoredMask.bytes!)).toEqual(Array.from(maskBytes));
    disposeGeometryCheckpoint(checkpoint);
  });

  /**
   * Adds native half reads, pixel-pack buffers and a fence the test signals. A buffered read copies the
   * texture when it is submitted, as the GPU does, so a later draw cannot reach the captured pixels.
   */
  function fencedHarness(width: number, height: number) {
    const harness = createSoftwareGlHarness();
    const fence = { signaled: false, lost: false, waits: 0, live: 0, onWait: null as (() => void) | null };
    const pack = { bound: null as { bytes: Uint8Array } | null };
    const gl = harness.gl as unknown as Record<string, unknown>;
    const { getParameter, checkFramebufferStatus } = harness.gl;
    let attached = null as object | null;
    const { framebufferTexture2D } = harness.gl as unknown as { framebufferTexture2D: (...args: unknown[]) => void };
    Object.assign(gl, {
      PIXEL_PACK_BUFFER: 0x88eb, PIXEL_PACK_BUFFER_BINDING: 0x88ed, STREAM_READ: 0x88e1,
      PACK_ROW_LENGTH: 0x0d02, PACK_SKIP_ROWS: 0x0d03, PACK_SKIP_PIXELS: 0x0d04,
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117, ALREADY_SIGNALED: 0x911a, CONDITION_SATISFIED: 0x911c, WAIT_FAILED: 0x911d,
      checkFramebufferStatus,
      isContextLost: () => fence.lost,
      getParameter: (key: number) => key === 0x8b9a ? 0x140b : key === 0x88ed ? pack.bound
        : key === 0x0d02 || key === 0x0d03 || key === 0x0d04 ? 0 : getParameter(key),
      framebufferTexture2D: (...args: unknown[]) => { attached = args[3] as object; framebufferTexture2D(...args); },
      createBuffer: () => { fence.live += 1; return { bytes: new Uint8Array(0) }; },
      deleteBuffer: () => { fence.live -= 1; },
      bindBuffer: (target: number, buffer: { bytes: Uint8Array } | null) => { if (target === 0x88eb) pack.bound = buffer; },
      bufferData: (target: number, size: number) => { if (target === 0x88eb) pack.bound!.bytes = new Uint8Array(size); },
      readPixels: (x: number, y: number, w: number, h: number, _format: number, type: number, out: ArrayBufferView | number) => {
        const storage = harness.textures.get(attached!)!;
        const words = (storage.half ?? storage.bytes)!;
        const rows = Array.from({ length: h }, (_, row) => words.slice(((y + row) * storage.width + x) * 4, ((y + row) * storage.width + x + w) * 4))
          .map(row => (type === 0x1406 ? Float32Array.from(row, halfBitsToFloat32) : row));
        const target = typeof out === 'number' ? pack.bound!.bytes : new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
        rows.forEach((row, index) => target.set(new Uint8Array(row.buffer), index * row.byteLength));
      },
      getBufferSubData: (_target: number, offset: number, out: ArrayBufferView) => {
        new Uint8Array(out.buffer, out.byteOffset, out.byteLength).set(pack.bound!.bytes.subarray(offset, offset + out.byteLength));
      },
      fenceSync: () => ({}), deleteSync: () => {}, flush: () => {},
      clientWaitSync: () => { fence.waits += 1; fence.onWait?.(); return fence.signaled ? 0x911a : 0x911b; },
    });
    const { formats, live, resources } = harness;
    const half = Uint16Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? (index % 3 ? 0 : 0x3c00) : (index * 97) & 0x7bff);
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => (index * 53) & 255);
    const source = new Texture(harness.gl, { width, height, internalFormat: formats.internalFormat, format: formats.format, type: formats.type });
    source.uploadPixels(half, formats.format, formats.type);
    const mask = new Texture(harness.gl, { width, height, internalFormat: harness.gl.RGBA8 });
    mask.uploadPixels(bytes, harness.gl.RGBA, harness.gl.UNSIGNED_BYTE);
    live.set('photo', { texture: source, mask });
    const entry: AgentDocumentGeometryResourcePlanEntry = { layerId: 'photo', source: true, mask: true, width, height };
    return { ...harness, adapter: new BoundedDocumentGeometry(harness.gl, formats, resources), entry, fence, pack, half, bytes, source, mask };
  }

  it('waits on a fence instead of blocking, holds the pixels submitted, and restores them bit for bit', async () => {
    const { adapter, entry, fence, pack, gl, textures, live, half, bytes, source } = fencedHarness(7, 5);
    const bound = { bytes: new Uint8Array(0) };
    pack.bound = bound;
    let drawn = false;
    fence.onWait = () => {
      // At the yield the compositor sees its own bindings, and nothing is copied out yet.
      expect(pack.bound).toBe(bound);
      expect(gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)).toBeNull();
      // A draw after submission cannot reach the captured pixels.
      if (!drawn) { drawn = true; textures.get(source.handle as object)!.half!.fill(0); return; }
      fence.signaled = true;
    };
    const checkpoint = await adapter.capture([entry], async () => {});
    expect(fence.waits).toBeGreaterThanOrEqual(3);
    expect(fence.live).toBe(0);

    for (const layer of checkpoint) { await layer.source?.hydrate(); await layer.mask?.hydrate(); }
    adapter.restore(checkpoint);
    expect(textures.get(live.get('photo')!.texture.handle as object)!.half).toEqual(half);
    expect(textures.get(live.get('photo')!.mask!.handle as object)!.bytes).toEqual(bytes);
    await disposeGeometryCheckpoint(checkpoint);
  });

  it('turns in one go without a fence, so that a second press never finds the photo locked and no silent fence holds it', async () => {
    const { adapter, entry, fence } = fencedHarness(7, 5);
    const plan = [{ ...entry }], after = [{ ...entry, width: entry.height, height: entry.width }];
    let pageHadATurn = false;
    setTimeout(() => { pageHadATurn = true; }, 0);
    // The fence of this card never signals.
    await adapter.transform({ operation: { kind: 'rotate-90-cw' }, beforePlan: plan, afterPlan: after }, async () => {});
    expect([fence.waits, pageHadATurn]).toEqual([0, false]);
  });

  it.each(['upload', 'other-texture', 'replace', 'context-loss'] as const)('stops the capture and keeps nothing when %s happens while it waits', async change => {
    const { adapter, entry, fence, live, gl, formats, half, source, mask, bytes } = fencedHarness(7, 5);
    fence.onWait = () => {
      fence.onWait = null;
      if (change === 'upload') source.uploadPixels(half, formats.format, formats.type);
      if (change === 'other-texture') mask.uploadPixels(bytes, gl.RGBA, gl.UNSIGNED_BYTE);
      if (change === 'replace') live.set('photo', { texture: new Texture(gl, { width: 7, height: 5, internalFormat: formats.internalFormat, type: formats.type }), mask });
      if (change === 'context-loss') fence.lost = true;
      fence.signaled = true;
    };
    await expect(adapter.capture([entry], async () => {})).rejects.toThrow();
    expect(fence.live).toBe(0);
    expect(vi.mocked(deleteRegionTileSpillRecord).mock.calls.length).toBe(vi.mocked(writeRegionTileSpillRecord).mock.calls.length);
  });

  it('a cancel while the fence is pending stops before the next read and drops the written strips', async () => {
    const { adapter, entry, fence } = fencedHarness(7, 5);
    const controller = new AbortController();
    fence.onWait = () => { controller.abort(); fence.signaled = true; };
    await expect(adapter.capture([entry], async () => { controller.signal.throwIfAborted(); })).rejects.toThrow(/abort/i);
    expect(fence.live).toBe(0);
    expect(vi.mocked(deleteRegionTileSpillRecord).mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(vi.mocked(deleteRegionTileSpillRecord).mock.calls.length).toBe(vi.mocked(writeRegionTileSpillRecord).mock.calls.length);
  });

  it('resizes small layers from a fenced read to the same bytes as the blocking read, and stops if the layer changes meanwhile', async () => {
    const run = async (fenced: boolean, change = false) => {
      const harness = fencedHarness(24, 16);
      if (!fenced) (harness.gl as unknown as { fenceSync?: unknown }).fenceSync = undefined;
      harness.fence.onWait = () => {
        if (change) harness.source.uploadPixels(harness.half, harness.formats.format, harness.formats.type);
        harness.fence.signaled = true;
      };
      const after = { ...harness.entry, width: 15, height: 10 };
      const resize = { beforePlan: [harness.entry], afterPlan: [after], operation: { kind: 'scale-image' as const, width: 15, height: 10 } };
      const replaced = vi.fn();
      await harness.adapter.transform(resize, async () => {}, replaced).catch((error: Error) => { if (!change) throw error; });
      const { texture, mask } = harness.live.get('photo')!;
      return { waits: harness.fence.waits, buffers: harness.fence.live, replaced: replaced.mock.calls.length, width: texture.width, sources: harness.textures.size,
        half: harness.textures.get(texture.handle as object)!.half, bytes: harness.textures.get(mask!.handle as object)!.bytes };
    };
    const waited = await run(true), blocking = await run(false), changed = await run(true, true);
    expect([waited.waits > 0, blocking.waits]).toEqual([true, 0]);
    expect(waited.width).toBe(15);
    expect(waited.half).toEqual(blocking.half);
    expect(waited.bytes).toEqual(blocking.bytes);
    // Nothing was replaced and the unfinished target was released.
    expect([changed.replaced, changed.width, changed.sources]).toEqual([0, 24, 2]);
  });
});
