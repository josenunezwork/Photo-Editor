import { describe, expect, it, vi, afterEach } from 'vitest';

import {
  assertValidCheckpointTextureSnapshot,
  assertValidRawTextureSnapshot,
  captureCheckpointTextureSnapshot,
  captureCheckpointTextureSnapshotAsync,
  exactHalfColorAsBytes,
  expandBytesToHalfBits,
  float32BitsToHalfBits,
  HALF_BITS_OF_BYTE,
  RAW_TEXTURE_SNAPSHOT_ORIGIN,
  RAW_TEXTURE_SNAPSHOT_VERSION,
  refreshRawTextureSnapshotRegionAsync,
  restoreRawTextureSnapshot,
  type CheckpointTextureSnapshot,
  type RawTextureSnapshot,
  captureRawTextureSnapshot,
  writeFloat32AsHalfBits,
} from './rawTextureSnapshot';
import { HALF_PACK_FRAGMENT_GLSL, MAX_HALF_PACK_STRIP_BYTES, warmHalfPacker } from './halfPacker';
import {
  releaseCachedTileAtlas,
  beginAsyncRawTextureTilePairCapture,
  captureRawTextureTileAsync,
  captureRawTextureTiles,
  filterTileRectsByCoverage,
  pruneIdenticalRawTextureTilePairs,
  rawTextureTilesByteLength,
  rawTileGlY,
  restoreRawTextureTiles,
  tileRectsForDirtyRect,
  warmHalfPacker as warmHalfPacker2,
} from './rawTextureTileSnapshot';
import { createFakeReadbackGl } from '@/test/fakeReadbackGl';

/** binary16 bits -> the binary32 bits a GPU returns for them (exact widening, NaN payload in the top mantissa bits). */
function halfToFloatBits(half: number): number {
  const sign = (half & 0x8000) << 16;
  const exponent = (half >>> 10) & 0x1f;
  const mantissa = half & 0x3ff;
  if (exponent === 0x1f) return (sign | 0x7f80_0000 | (mantissa << 13)) >>> 0;
  if (exponent !== 0) return (sign | ((exponent + 112) << 23) | (mantissa << 13)) >>> 0;
  if (mantissa === 0) return sign >>> 0;
  // Half denormal: normalise into a binary32 normal.
  let shift = 0;
  let m = mantissa;
  while ((m & 0x400) === 0) { m <<= 1; shift += 1; }
  return (sign | ((113 - shift) << 23) | ((m & 0x3ff) << 13)) >>> 0;
}

const C = {
  COLOR_ATTACHMENT0: 0x8ce0, FLOAT: 0x1406, HALF_FLOAT: 0x140b, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
  READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, READ_FRAMEBUFFER_BINDING: 0x8caa, DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
  FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0, PACK_ALIGNMENT: 0x0d05, PACK_ROW_LENGTH: 0x0d02, PACK_SKIP_ROWS: 0x0d03,
  PACK_SKIP_PIXELS: 0x0d04, PIXEL_PACK_BUFFER: 0x88eb, PIXEL_PACK_BUFFER_BINDING: 0x88ed, RGBA: 0x1908, RGBA16F: 0x881a,
  RGBA8: 0x8058, RED: 0x1903, R16F: 0x822d, R8: 0x8229, TEXTURE_2D: 0x0de1, UNSIGNED_BYTE: 0x1401, VIEWPORT: 0x0ba2,
  STREAM_READ: 0x88e1, SYNC_GPU_COMMANDS_COMPLETE: 0x9117, ALREADY_SIGNALED: 0x911a,
  IMPLEMENTATION_COLOR_READ_FORMAT: 0x8b9b, IMPLEMENTATION_COLOR_READ_TYPE: 0x8b9a,
  ACTIVE_TEXTURE: 0x84e0, TEXTURE0: 0x84c0, TEXTURE_BINDING_2D: 0x8069, UNPACK_ALIGNMENT: 0x0cf5,
};

/**
 * One RGBA16F texture held as its native half bits. readPixels answers FLOAT
 * (exact widening, the WebGL2 guarantee) or HALF_FLOAT (only when `native`).
 * With `pbo`, readPixels into offset 0 fills the bound pack buffer.
 */
function halfTextureGl(width: number, height: number, bits: Uint16Array, options: { native?: boolean; pbo?: boolean } = {}) {
  const handle = {} as WebGLTexture;
  let readFramebuffer: WebGLFramebuffer | null = null;
  let packBuffer: { bytes: Uint8Array } | null = null;
  const reads: number[] = [];
  const readInto = (x: number, y: number, w: number, h: number, type: number): Float32Array | Uint16Array => {
    reads.push(type);
    if (type === C.HALF_FLOAT && !options.native) throw new Error('HALF_FLOAT read not offered by this context.');
    const out = type === C.HALF_FLOAT ? new Uint16Array(w * h * 4) : new Float32Array(w * h * 4);
    const outBits = out instanceof Float32Array ? new Uint32Array(out.buffer) : out;
    for (let row = 0; row < h; row += 1) {
      for (let i = 0; i < w * 4; i += 1) {
        const half = bits[((y + row) * width + x) * 4 + i]!;
        outBits[row * w * 4 + i] = type === C.HALF_FLOAT ? half : halfToFloatBits(half);
      }
    }
    return out;
  };
  const gl = {
    ...C,
    ...(options.native ? {} : { IMPLEMENTATION_COLOR_READ_FORMAT: undefined, IMPLEMENTATION_COLOR_READ_TYPE: undefined }),
    bindFramebuffer: vi.fn((_target: number, framebuffer: WebGLFramebuffer | null) => { readFramebuffer = framebuffer; }),
    checkFramebufferStatus: () => C.FRAMEBUFFER_COMPLETE,
    createFramebuffer: () => ({}) as WebGLFramebuffer,
    deleteFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined,
    getError: () => C.NO_ERROR,
    getParameter: (key: number) => {
      if (key === C.VIEWPORT) return new Int32Array([0, 0, 1, 1]);
      if (key === C.PACK_ALIGNMENT || key === C.UNPACK_ALIGNMENT) return 4;
      if (key === C.ACTIVE_TEXTURE) return C.TEXTURE0;
      if (key === C.IMPLEMENTATION_COLOR_READ_FORMAT) return C.RGBA;
      if (key === C.IMPLEMENTATION_COLOR_READ_TYPE) return C.HALF_FLOAT;
      if (key === C.READ_FRAMEBUFFER_BINDING || key === C.FRAMEBUFFER_BINDING) return readFramebuffer;
      return key === C.PACK_ROW_LENGTH || key === C.PACK_SKIP_ROWS || key === C.PACK_SKIP_PIXELS ? 0 : null;
    },
    isContextLost: () => false,
    pixelStorei: () => undefined,
    viewport: () => undefined,
    activeTexture: () => undefined,
    bindTexture: () => undefined,
    readPixels: vi.fn((x: number, y: number, w: number, h: number, _format: number, type: number, out: ArrayBufferView | number) => {
      const data = readInto(x, y, w, h, type);
      if (typeof out === 'number') {
        packBuffer!.bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), out);
      } else {
        (out as Float32Array | Uint16Array).set(data as Float32Array & Uint16Array);
      }
    }),
    ...(options.pbo ? {
      createBuffer: () => ({ bytes: new Uint8Array(0) }),
      bindBuffer: (_target: number, buffer: { bytes: Uint8Array } | null) => { packBuffer = buffer; },
      bufferData: (_target: number, size: number) => { packBuffer!.bytes = new Uint8Array(size); },
      deleteBuffer: () => undefined,
      fenceSync: () => ({}) as WebGLSync,
      clientWaitSync: () => C.ALREADY_SIGNALED,
      deleteSync: () => undefined,
      flush: () => undefined,
      getBufferSubData: vi.fn((_target: number, offset: number, dst: Float32Array | Uint16Array | Uint8Array) => {
        new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(packBuffer!.bytes.subarray(offset, offset + dst.byteLength));
      }),
    } : {}),
  } as unknown as WebGL2RenderingContext;
  const texture = { handle, width, height, internalFormat: C.RGBA16F, format: C.RGBA, type: C.HALF_FLOAT, storageMutationGeneration: 1 };
  return { gl, texture, reads };
}

/** RGBA texels whose half bits are all exactly 8-bit codes: a photo opened from an 8-bit file. */
function exactTexels(width: number, height: number, seed = 0): Uint16Array {
  const bits = new Uint16Array(width * height * 4);
  for (let index = 0; index < bits.length; index += 1) bits[index] = HALF_BITS_OF_BYTE[(index * 37 + seed) % 256]!;
  return bits;
}

function halfToNumber(half: number): number {
  return new Float32Array(new Uint32Array([halfToFloatBits(half)]).buffer)[0]!;
}

describe('context checkpoint holds 8-bit-exact RGBA16F colour as 8-bit codes', () => {
  it('maps each 8-bit code to the nearest half of b/255, one-to-one, matching a GPU float32 -> half conversion', () => {
    expect(new Set(HALF_BITS_OF_BYTE).size).toBe(256);
    expect(HALF_BITS_OF_BYTE[0]).toBe(0);
    expect(HALF_BITS_OF_BYTE[255]).toBe(0x3c00);
    for (let code = 0; code < 256; code += 1) {
      const half = HALF_BITS_OF_BYTE[code]!;
      const error = Math.abs(halfToNumber(half) - code / 255);
      expect(Math.abs(halfToNumber(half + 1) - code / 255)).toBeGreaterThan(error);
      if (half > 0) expect(Math.abs(halfToNumber(half - 1) - code / 255)).toBeGreaterThan(error);
      // What a float32 b/255 upload stores in an RGBA16F texture (round to nearest even).
      expect(float32BitsToHalfBits(new Uint32Array(new Float32Array([code / 255]).buffer)[0]!)).toBe(half);
    }
  });

  it('downgrades exactly the 256 code patterns among all 65536 and restores their identical bits', () => {
    const accepted: number[] = [];
    for (let half = 0; half <= 0xffff; half += 1) {
      const bytes = exactHalfColorAsBytes(new Uint16Array([half]));
      if (!bytes) continue;
      accepted.push(half);
      expect(expandBytesToHalfBits(bytes)[0]).toBe(half);
    }
    expect(accepted).toEqual(Array.from(HALF_BITS_OF_BYTE).sort((a, b) => a - b));
    // -0, 1 + ulp, a value between codes, NaN, infinity: all keep half bits.
    for (const half of [0x8000, 0x3c01, 0x1c00, 0x7e00, 0x7c00]) expect(exactHalfColorAsBytes(new Uint16Array([0, half]))).toBeNull();
  });

  it('captures an 8-bit-exact texture at 4 B/px and restores the identical half bits', () => {
    const bits = exactTexels(5, 3);
    for (const native of [false, true]) {
      const { gl, texture } = halfTextureGl(5, 3, bits, { native });
      const snapshot = captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024);
      expect(snapshot.storage).toBe('rgba16f-u8');
      expect(snapshot.data).toBeInstanceOf(Uint8Array);
      expect(snapshot.data.byteLength).toBe(5 * 3 * 4);

      const uploadPixels = vi.fn();
      restoreRawTextureSnapshot(gl, { width: 5, height: 3, internalFormat: gl.RGBA16F, uploadPixels }, snapshot, 'resource-color', 1024);
      const [uploaded, format, type] = uploadPixels.mock.calls[0]! as [Uint16Array, number, number];
      expect(format).toBe(gl.RGBA);
      expect(type).toBe(gl.HALF_FLOAT);
      expect(uploaded).toBeInstanceOf(Uint16Array);
      expect(Array.from(uploaded)).toEqual(Array.from(bits));
    }
  });

  it('keeps half bits when a single value is not an 8-bit code', () => {
    const bits = exactTexels(4, 4);
    bits[37] = 0x3c01; // 1 + one half ulp: what a filter leaves behind.
    const { gl, texture } = halfTextureGl(4, 4, bits);
    const snapshot = captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024);
    expect(snapshot.storage).toBe('rgba16f-half');
    expect(snapshot.data.byteLength).toBe(4 * 4 * 8);
    expect(Array.from(snapshot.data)).toEqual(Array.from(bits));
  });

  it('downgrades in the async PBO capture too, scanning in slices, and matches the sync capture', async () => {
    const width = 600;
    const height = 1000;
    const bits = exactTexels(width, height, 11);
    const { gl, texture } = halfTextureGl(width, height, bits, { pbo: true });
    const snapshot = await captureCheckpointTextureSnapshotAsync(gl, texture, 'resource-color', 64 * 1024 * 1024);
    expect(snapshot.storage).toBe('rgba16f-u8');
    expect(snapshot.data.byteLength).toBe(width * height * 4);
    let mismatches = 0;
    const restored = expandBytesToHalfBits(snapshot.data as Uint8Array);
    for (let index = 0; index < bits.length; index += 1) if (restored[index] !== bits[index]) mismatches += 1;
    expect(mismatches).toBe(0);

    bits[bits.length - 1] = 0x3c01; // the last value scanned, after several slices
    const stillHalf = await captureCheckpointTextureSnapshotAsync(gl, texture, 'resource-color', 64 * 1024 * 1024);
    expect(stillHalf.storage).toBe('rgba16f-half');
  });

  it('patches a region into an 8-bit snapshot, and upgrades it to half bits when the region is not exact', async () => {
    const width = 6;
    const height = 4;
    const bits = exactTexels(width, height);
    const { gl, texture } = halfTextureGl(width, height, bits, { pbo: true });
    const snapshot = captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024);
    expect(snapshot.storage).toBe('rgba16f-u8');

    // Top-down rect (1,1) 2x2 -> WebGL rows height-3 .. height-2.
    const setRect = (value: number) => {
      for (let row = height - 3; row <= height - 2; row += 1) {
        for (let column = 1; column <= 2; column += 1) {
          for (let channel = 0; channel < 4; channel += 1) bits[(row * width + column) * 4 + channel] = value;
        }
      }
    };
    setRect(HALF_BITS_OF_BYTE[200]!);
    const read = await refreshRawTextureSnapshotRegionAsync(gl, texture, snapshot, 'resource-color', { x: 1, y: 1, w: 2, h: 2 });
    expect(read).toBe(2 * 2 * 8);
    expect(snapshot.storage).toBe('rgba16f-u8');
    expect(Array.from(snapshot.data)).toEqual(Array.from(captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024).data));

    setRect(0x3c01);
    await refreshRawTextureSnapshotRegionAsync(gl, texture, snapshot, 'resource-color', { x: 1, y: 1, w: 2, h: 2 });
    const full = captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024);
    expect(full.storage).toBe('rgba16f-half');
    expect(snapshot.storage).toBe('rgba16f-half');
    expect(snapshot.data).toBeInstanceOf(Uint16Array);
    expect(Array.from(snapshot.data)).toEqual(Array.from(bits));
    expect(() => assertValidCheckpointTextureSnapshot(snapshot, 'resource-color', 1024)).not.toThrow();
  });

  it('refuses 8-bit colour outside a checkpoint, on the wrong array type or role, and into an RGBA8 target', () => {
    const base = { version: RAW_TEXTURE_SNAPSHOT_VERSION, width: 1, height: 1, origin: RAW_TEXTURE_SNAPSHOT_ORIGIN } as const;
    const codes: CheckpointTextureSnapshot = { ...base, role: 'resource-color', storage: 'rgba16f-u8', data: new Uint8Array(4) };
    expect(() => assertValidCheckpointTextureSnapshot(codes, 'resource-color', 1024)).not.toThrow();
    expect(() => assertValidRawTextureSnapshot(codes as unknown as RawTextureSnapshot, 'resource-color', 1024)).toThrow(/only valid inside a context checkpoint/);
    expect(() => assertValidCheckpointTextureSnapshot({ ...codes, data: new Uint16Array(4) } as unknown as CheckpointTextureSnapshot, 'resource-color', 1024))
      .toThrow(/Uint8Array/);
    expect(() => assertValidCheckpointTextureSnapshot({ ...codes, role: 'resource-mask' }, undefined, 1024)).toThrow();
    expect(() => assertValidCheckpointTextureSnapshot({ ...codes, data: new Uint8Array(3) }, 'resource-color', 1024)).toThrow(/length/);
    const { gl } = halfTextureGl(1, 1, new Uint16Array(4));
    expect(() => restoreRawTextureSnapshot(gl, { width: 1, height: 1, internalFormat: gl.RGBA8, uploadPixels: vi.fn() }, codes, 'resource-color', 1024))
      .toThrow(/lossy restore/);
  });
});

describe('rawTextureSnapshot.checkpointHalf', () => {
/** binary16 bits -> the binary32 bits a GPU returns for them (exact widening, NaN payload in the top mantissa bits). */
function halfToFloatBits(half: number): number {
  const sign = (half & 0x8000) << 16;
  const exponent = (half >>> 10) & 0x1f;
  const mantissa = half & 0x3ff;
  if (exponent === 0x1f) return (sign | 0x7f80_0000 | (mantissa << 13)) >>> 0;
  if (exponent !== 0) return (sign | ((exponent + 112) << 23) | (mantissa << 13)) >>> 0;
  if (mantissa === 0) return sign >>> 0;
  // Half denormal: normalise into a binary32 normal.
  let shift = 0;
  let m = mantissa;
  while ((m & 0x400) === 0) { m <<= 1; shift += 1; }
  return (sign | ((113 - shift) << 23) | ((m & 0x3ff) << 13)) >>> 0;
}

/** Zeros, denormals, extremes, infinities and NaNs with payloads, in both signs. */
const EDGE_HALVES = [
  0x0000, 0x8000, 0x3c00, 0xbc00, 0x0001, 0x8001, 0x03ff, 0x83ff, 0x0400, 0x7bff, 0xfbff,
  0x7c00, 0xfc00, 0x7e00, 0x7c01, 0x7dff, 0xfe55, 0x3555, 0x0200, 0xc000, 0x3800, 0x4248,
];

const C = {
  COLOR_ATTACHMENT0: 0x8ce0, FLOAT: 0x1406, HALF_FLOAT: 0x140b, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
  READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, READ_FRAMEBUFFER_BINDING: 0x8caa, DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
  FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0, PACK_ALIGNMENT: 0x0d05, PACK_ROW_LENGTH: 0x0d02, PACK_SKIP_ROWS: 0x0d03,
  PACK_SKIP_PIXELS: 0x0d04, PIXEL_PACK_BUFFER: 0x88eb, PIXEL_PACK_BUFFER_BINDING: 0x88ed, RGBA: 0x1908, RGBA16F: 0x881a,
  RGBA8: 0x8058, RED: 0x1903, R16F: 0x822d, R8: 0x8229, TEXTURE_2D: 0x0de1, UNSIGNED_BYTE: 0x1401, VIEWPORT: 0x0ba2,
  STREAM_READ: 0x88e1, SYNC_GPU_COMMANDS_COMPLETE: 0x9117, ALREADY_SIGNALED: 0x911a,
  IMPLEMENTATION_COLOR_READ_FORMAT: 0x8b9b, IMPLEMENTATION_COLOR_READ_TYPE: 0x8b9a,
  ACTIVE_TEXTURE: 0x84e0, TEXTURE0: 0x84c0, TEXTURE_BINDING_2D: 0x8069, UNPACK_ALIGNMENT: 0x0cf5,
};

/**
 * One RGBA16F texture held as its native half bits. readPixels answers FLOAT
 * (exact widening, the WebGL2 guarantee) or HALF_FLOAT (only when `native`).
 * With `pbo`, readPixels into offset 0 fills the bound pack buffer.
 */
function halfTextureGl(width: number, height: number, bits: Uint16Array, options: { native?: boolean; pbo?: boolean } = {}) {
  const handle = {} as WebGLTexture;
  let readFramebuffer: WebGLFramebuffer | null = null;
  let packBuffer: { bytes: Uint8Array } | null = null;
  const reads: number[] = [];
  const readInto = (x: number, y: number, w: number, h: number, type: number): Float32Array | Uint16Array => {
    reads.push(type);
    if (type === C.HALF_FLOAT && !options.native) throw new Error('HALF_FLOAT read not offered by this context.');
    const out = type === C.HALF_FLOAT ? new Uint16Array(w * h * 4) : new Float32Array(w * h * 4);
    const outBits = out instanceof Float32Array ? new Uint32Array(out.buffer) : out;
    for (let row = 0; row < h; row += 1) {
      for (let i = 0; i < w * 4; i += 1) {
        const half = bits[((y + row) * width + x) * 4 + i]!;
        outBits[row * w * 4 + i] = type === C.HALF_FLOAT ? half : halfToFloatBits(half);
      }
    }
    return out;
  };
  const gl = {
    ...C,
    ...(options.native ? {} : { IMPLEMENTATION_COLOR_READ_FORMAT: undefined, IMPLEMENTATION_COLOR_READ_TYPE: undefined }),
    bindFramebuffer: vi.fn((_target: number, framebuffer: WebGLFramebuffer | null) => { readFramebuffer = framebuffer; }),
    checkFramebufferStatus: () => C.FRAMEBUFFER_COMPLETE,
    createFramebuffer: () => ({}) as WebGLFramebuffer,
    deleteFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined,
    getError: () => C.NO_ERROR,
    getParameter: (key: number) => {
      if (key === C.VIEWPORT) return new Int32Array([0, 0, 1, 1]);
      if (key === C.PACK_ALIGNMENT || key === C.UNPACK_ALIGNMENT) return 4;
      if (key === C.ACTIVE_TEXTURE) return C.TEXTURE0;
      if (key === C.IMPLEMENTATION_COLOR_READ_FORMAT) return C.RGBA;
      if (key === C.IMPLEMENTATION_COLOR_READ_TYPE) return C.HALF_FLOAT;
      if (key === C.READ_FRAMEBUFFER_BINDING || key === C.FRAMEBUFFER_BINDING) return readFramebuffer;
      return key === C.PACK_ROW_LENGTH || key === C.PACK_SKIP_ROWS || key === C.PACK_SKIP_PIXELS ? 0 : null;
    },
    isContextLost: () => false,
    pixelStorei: () => undefined,
    viewport: () => undefined,
    activeTexture: () => undefined,
    bindTexture: () => undefined,
    readPixels: vi.fn((x: number, y: number, w: number, h: number, _format: number, type: number, out: ArrayBufferView | number) => {
      const data = readInto(x, y, w, h, type);
      if (typeof out === 'number') {
        packBuffer!.bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), out);
      } else {
        (out as Float32Array | Uint16Array).set(data as Float32Array & Uint16Array);
      }
    }),
    ...(options.pbo ? {
      createBuffer: () => ({ bytes: new Uint8Array(0) }),
      bindBuffer: (_target: number, buffer: { bytes: Uint8Array } | null) => { packBuffer = buffer; },
      bufferData: (_target: number, size: number) => { packBuffer!.bytes = new Uint8Array(size); },
      deleteBuffer: () => undefined,
      fenceSync: () => ({}) as WebGLSync,
      clientWaitSync: () => C.ALREADY_SIGNALED,
      deleteSync: () => undefined,
      flush: () => undefined,
      getBufferSubData: vi.fn((_target: number, offset: number, dst: Float32Array | Uint16Array | Uint8Array) => {
        new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(packBuffer!.bytes.subarray(offset, offset + dst.byteLength));
      }),
    } : {}),
  } as unknown as WebGL2RenderingContext;
  const texture = { handle, width, height, internalFormat: C.RGBA16F, format: C.RGBA, type: C.HALF_FLOAT, storageMutationGeneration: 1 };
  return { gl, texture, reads };
}

function edgeTexels(width: number, height: number): Uint16Array {
  const bits = new Uint16Array(width * height * 4);
  for (let index = 0; index < bits.length; index += 1) bits[index] = EDGE_HALVES[index % EDGE_HALVES.length]!;
  return bits;
}

describe('context checkpoint keeps RGBA16F colour as native half bits', () => {
  it('float32 -> half conversion is the identity on every binary16 bit-pattern', () => {
    let mismatches = 0;
    for (let half = 0; half <= 0xffff; half += 1) {
      if (float32BitsToHalfBits(halfToFloatBits(half)) !== half) mismatches += 1;
    }
    expect(mismatches).toBe(0);
    // Values a half texture cannot hold still round to nearest even.
    const bitsOf = (value: number) => new Uint32Array(new Float32Array([value]).buffer)[0]!;
    expect(float32BitsToHalfBits(bitsOf(1 + 2 ** -11))).toBe(0x3c00);
    expect(float32BitsToHalfBits(bitsOf(1 + 3 * 2 ** -11))).toBe(0x3c02);
    expect(float32BitsToHalfBits(bitsOf(65520))).toBe(0x7c00);
    expect(float32BitsToHalfBits(bitsOf(2 ** -25))).toBe(0);
    expect(float32BitsToHalfBits(bitsOf(2 ** -25 * 1.5))).toBe(1);
  });

  it('captures through Float32 readback, stores 8 B/px, and restores the identical bits', () => {
    const bits = edgeTexels(5, 3);
    const { gl, texture, reads } = halfTextureGl(5, 3, bits);
    const snapshot = captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024);

    expect(snapshot.storage).toBe('rgba16f-half');
    expect(snapshot.data).toBeInstanceOf(Uint16Array);
    expect(snapshot.data.byteLength).toBe(5 * 3 * 8);
    expect(Array.from(snapshot.data)).toEqual(Array.from(bits));
    expect(reads.every(type => type === gl.FLOAT)).toBe(true);

    const uploadPixels = vi.fn();
    restoreRawTextureSnapshot(gl, { width: 5, height: 3, internalFormat: gl.RGBA16F, uploadPixels }, snapshot, 'resource-color', 1024);
    expect(uploadPixels).toHaveBeenCalledTimes(1);
    const [uploaded, format, type] = uploadPixels.mock.calls[0]! as [Uint16Array, number, number];
    expect(format).toBe(gl.RGBA);
    expect(type).toBe(gl.HALF_FLOAT);
    expect(Array.from(uploaded)).toEqual(Array.from(bits));
  });

  it('reads HALF_FLOAT directly when the context offers it', () => {
    const bits = edgeTexels(3, 2);
    const { gl, texture, reads } = halfTextureGl(3, 2, bits, { native: true });
    const snapshot = captureCheckpointTextureSnapshot(gl, texture, 'resource-color', 1024);
    expect(reads).toEqual([gl.HALF_FLOAT]);
    expect(Array.from(snapshot.data)).toEqual(Array.from(bits));
  });

  it('converts strip by strip in the async PBO capture and matches the sync capture', async () => {
    // 600 x 1000 x 16 B = 9.6 MB of Float32 transfer: more than one 8 MiB strip.
    const width = 600;
    const height = 1000;
    const bits = edgeTexels(width, height);
    const { gl, texture, reads } = halfTextureGl(width, height, bits, { pbo: true });
    const snapshot = await captureCheckpointTextureSnapshotAsync(gl, texture, 'resource-color', 64 * 1024 * 1024);
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.every(type => type === gl.FLOAT)).toBe(true);
    expect(snapshot.storage).toBe('rgba16f-half');
    expect(snapshot.data.byteLength).toBe(width * height * 8);
    let mismatches = 0;
    for (let index = 0; index < bits.length; index += 1) if (snapshot.data[index] !== bits[index]) mismatches += 1;
    expect(mismatches).toBe(0);
  });

  it('leaves plain (non-checkpoint) captures as Float32', () => {
    const bits = edgeTexels(2, 1);
    const { gl, texture } = halfTextureGl(2, 1, bits);
    expect(captureRawTextureSnapshot(gl, texture, 'resource-color', 1024).storage).toBe('rgba16f-float32');
  });

  it('refuses half bits outside a checkpoint, on the wrong array type or role, and into an RGBA8 target', () => {
    const base = { version: RAW_TEXTURE_SNAPSHOT_VERSION, width: 1, height: 1, origin: RAW_TEXTURE_SNAPSHOT_ORIGIN } as const;
    const half: CheckpointTextureSnapshot = { ...base, role: 'resource-color', storage: 'rgba16f-half', data: new Uint16Array(4) };
    expect(() => assertValidCheckpointTextureSnapshot(half, 'resource-color', 1024)).not.toThrow();
    expect(() => assertValidRawTextureSnapshot(half as unknown as RawTextureSnapshot, 'resource-color', 1024)).toThrow(/only valid inside a context checkpoint/);
    expect(() => assertValidCheckpointTextureSnapshot({ ...half, data: new Float32Array(4) } as unknown as CheckpointTextureSnapshot, 'resource-color', 1024))
      .toThrow(/Uint16Array/);
    expect(() => assertValidCheckpointTextureSnapshot({ ...half, data: new Uint8Array(8) } as unknown as CheckpointTextureSnapshot, 'resource-color', 1024))
      .toThrow(/Uint16Array/);
    expect(() => assertValidCheckpointTextureSnapshot({ ...half, role: 'resource-mask' }, undefined, 1024)).toThrow();
    expect(() => assertValidCheckpointTextureSnapshot({ ...half, data: new Uint16Array(3) }, 'resource-color', 1024)).toThrow(/length/);
    const { gl } = halfTextureGl(1, 1, new Uint16Array(4));
    expect(() => restoreRawTextureSnapshot(gl, { width: 1, height: 1, internalFormat: gl.RGBA8, uploadPixels: vi.fn() }, half, 'resource-color', 1024))
      .toThrow(/lossy restore/);
  });
});

/**
 * Mirrors `halfBitsOf` / `packTwo` in `HALF_PACK_FRAGMENT_GLSL`: finite values go through the
 * (exact) `packHalf2x16`, non-finite values are converted from their float32 bits.
 */
function glslPackHalf2x16(f0Bits: number, f1Bits: number): number {
  const packOne = (bits: number): number => {
    const exp = (bits >>> 23) & 0xff;
    const man = bits & 0x7f_ffff;
    if (exp === 0xff) {
      let hm = man >>> 13;
      if (man !== 0 && hm === 0) hm = 0x200;
      return ((bits >>> 16) & 0x8000) | 0x7c00 | hm;
    }
    return float32BitsToHalfBits(bits);
  };
  return ((packOne(f1Bits) << 16) | packOne(f0Bits)) >>> 0;
}

const PACKER_C = {
  ...C,
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  LINK_STATUS: 0x8b82,
  RGBA32UI: 0x8d70,
  RGBA_INTEGER: 0x8d99,
  UNSIGNED_INT: 0x1405,
  NEAREST: 0x2600,
  CLAMP_TO_EDGE: 0x812f,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  TRIANGLES: 0x0004,
  SCISSOR_TEST: 0x0c11,
  BLEND: 0x0be2,
  CULL_FACE: 0x0b44,
  CURRENT_PROGRAM: 0x8b8d,
  VERTEX_ARRAY_BINDING: 0x85b5,
  SCISSOR_BOX: 0x0c10,
  COLOR_WRITEMASK: 0x0c23,
  MAX_TEXTURE_SIZE: 0x0d33,
  INVALID_OPERATION: 0x0502,
};

interface HalfPackerMockOptions {
  native?: boolean;
  pbo?: boolean;
  maxTextureSize?: number;
  dirtyInitialState?: boolean;
}

/**
 * Full WebGL2 mock that executes `HALF_PACK_FRAGMENT_GLSL` (`texelFetch` + `packHalf2x16`)
 * into an `RGBA32UI` backing store and records DMA bytes, strip FBO sizes, and GL state.
 */
function halfPackerGl(width: number, height: number, bits: Uint16Array, options: HalfPackerMockOptions = {}) {
  const sourceHandle = { kind: 'source-texture', width, height, bits } as unknown as WebGLTexture;
  const sourceMap = new Map<WebGLTexture, { width: number; height: number; bits: Uint16Array }>([
    [sourceHandle, { width, height, bits }],
  ]);

  const initialDrawFbo = options.dirtyInitialState ? ({ id: 'caller-draw-fbo' } as unknown as WebGLFramebuffer) : null;
  const initialReadFbo = options.dirtyInitialState ? ({ id: 'caller-read-fbo' } as unknown as WebGLFramebuffer) : null;
  const initialProgram = options.dirtyInitialState ? ({ id: 'caller-program' } as unknown as WebGLProgram) : null;
  const initialVao = options.dirtyInitialState ? ({ id: 'caller-vao' } as unknown as WebGLVertexArrayObject) : null;
  const initialPackBuffer = options.dirtyInitialState ? ({ bytes: new Uint8Array(0), id: 'caller-pbo' } as unknown as WebGLBuffer) : null;
  const initialTex0 = options.dirtyInitialState ? ({ id: 'caller-tex0' } as unknown as WebGLTexture) : null;
  const initialTex3 = options.dirtyInitialState ? ({ id: 'caller-tex3' } as unknown as WebGLTexture) : null;

  const state = {
    drawFramebuffer: initialDrawFbo,
    readFramebuffer: initialReadFbo,
    program: initialProgram,
    vao: initialVao,
    viewport: options.dirtyInitialState ? [5, 6, 7, 8] : [0, 0, width, height],
    scissorBox: options.dirtyInitialState ? [1, 2, 3, 4] : [0, 0, width, height],
    scissorEnabled: Boolean(options.dirtyInitialState),
    blendEnabled: Boolean(options.dirtyInitialState),
    cullEnabled: Boolean(options.dirtyInitialState),
    colorMask: (options.dirtyInitialState ? [true, true, true, false] : [true, true, true, true]) as [boolean, boolean, boolean, boolean],
    activeTexture: options.dirtyInitialState ? PACKER_C.TEXTURE0 + 3 : PACKER_C.TEXTURE0,
    texturesByUnit: new Map<number, WebGLTexture | null>([
      [PACKER_C.TEXTURE0, initialTex0],
      [PACKER_C.TEXTURE0 + 3, initialTex3],
    ]),
    packBuffer: initialPackBuffer as ({ bytes: Uint8Array } | null),
    packAlignment: options.dirtyInitialState ? 8 : 4,
    packRowLength: options.dirtyInitialState ? 13 : 0,
    packSkipRows: options.dirtyInitialState ? 2 : 0,
    packSkipPixels: options.dirtyInitialState ? 3 : 0,
    contextLost: false,
    pendingError: PACKER_C.NO_ERROR as number,
  };
  /** Handles from before a simulated context restore; deleting one raises INVALID_OPERATION. */
  const deadHandles = new Set<object>();
  const deleteChecked = <T extends object>(h: T | null): h is T => {
    if (!h) return false;
    if (deadHandles.has(h)) {
      state.pendingError = PACKER_C.INVALID_OPERATION;
      return false;
    }
    return true;
  };

  interface IntTextureRecord {
    width: number;
    height: number;
    data: Uint32Array;
    alive: boolean;
  }
  const intTextures = new Map<WebGLTexture, IntTextureRecord>();
  const fboAttachments = new Map<WebGLFramebuffer, WebGLTexture | null>();
  const allHandles = new Set<object>();
  const livePrograms = new Set<WebGLProgram>();
  const liveFbos = new Set<WebGLFramebuffer>();

  const uniforms = {
    uSource: 0,
    uSrcOrigin: [0, 0] as [number, number],
    uDstOrigin: [0, 0] as [number, number],
    uSrcMaxX: 0,
  };

  const reads: Array<{ format: number; type: number; width: number; height: number; byteLength: number }> = [];
  const stripFboAllocs: Array<{ width: number; height: number; bytes: number }> = [];
  let drawCalls = 0;
  let dmaBytes = 0;
  let createdBuffers = 0;
  let deletedBuffers = 0;
  let createdSyncs = 0;
  let deletedSyncs = 0;
  let deletedPrograms = 0;
  let deletedVaos = 0;
  let deletedTextures = 0;

  const gl = {
    ...PACKER_C,
    ...(options.native ? {} : { IMPLEMENTATION_COLOR_READ_FORMAT: undefined, IMPLEMENTATION_COLOR_READ_TYPE: undefined }),
    isContextLost: () => state.contextLost,
    getError: () => {
      const err = state.pendingError;
      state.pendingError = PACKER_C.NO_ERROR;
      return err;
    },
    getParameter: (key: number) => {
      if (key === PACKER_C.DRAW_FRAMEBUFFER_BINDING || key === PACKER_C.FRAMEBUFFER_BINDING) return state.drawFramebuffer;
      if (key === PACKER_C.READ_FRAMEBUFFER_BINDING) return state.readFramebuffer;
      if (key === PACKER_C.CURRENT_PROGRAM) return state.program;
      if (key === PACKER_C.VERTEX_ARRAY_BINDING) return state.vao;
      if (key === PACKER_C.VIEWPORT) return new Int32Array(state.viewport);
      if (key === PACKER_C.SCISSOR_BOX) return new Int32Array(state.scissorBox);
      if (key === PACKER_C.COLOR_WRITEMASK) return [...state.colorMask];
      if (key === PACKER_C.ACTIVE_TEXTURE) return state.activeTexture;
      if (key === PACKER_C.TEXTURE_BINDING_2D) return state.texturesByUnit.get(state.activeTexture) ?? null;
      if (key === PACKER_C.PIXEL_PACK_BUFFER_BINDING) return state.packBuffer;
      if (key === PACKER_C.PACK_ALIGNMENT) return state.packAlignment;
      if (key === PACKER_C.UNPACK_ALIGNMENT) return 4;
      if (key === PACKER_C.PACK_ROW_LENGTH) return state.packRowLength;
      if (key === PACKER_C.PACK_SKIP_ROWS) return state.packSkipRows;
      if (key === PACKER_C.PACK_SKIP_PIXELS) return state.packSkipPixels;
      if (key === PACKER_C.MAX_TEXTURE_SIZE) return options.maxTextureSize ?? 16384;
      if (key === PACKER_C.IMPLEMENTATION_COLOR_READ_FORMAT) return PACKER_C.RGBA;
      if (key === PACKER_C.IMPLEMENTATION_COLOR_READ_TYPE) return PACKER_C.HALF_FLOAT;
      return null;
    },
    isEnabled: (cap: number) => {
      if (cap === PACKER_C.SCISSOR_TEST) return state.scissorEnabled;
      if (cap === PACKER_C.BLEND) return state.blendEnabled;
      if (cap === PACKER_C.CULL_FACE) return state.cullEnabled;
      return false;
    },
    enable: (cap: number) => {
      if (cap === PACKER_C.SCISSOR_TEST) state.scissorEnabled = true;
      if (cap === PACKER_C.BLEND) state.blendEnabled = true;
      if (cap === PACKER_C.CULL_FACE) state.cullEnabled = true;
    },
    disable: (cap: number) => {
      if (cap === PACKER_C.SCISSOR_TEST) state.scissorEnabled = false;
      if (cap === PACKER_C.BLEND) state.blendEnabled = false;
      if (cap === PACKER_C.CULL_FACE) state.cullEnabled = false;
    },
    colorMask: (r: boolean, g: boolean, b: boolean, a: boolean) => {
      state.colorMask = [r, g, b, a];
    },
    viewport: (vx: number, vy: number, vw: number, vh: number) => {
      state.viewport = [vx, vy, vw, vh];
    },
    scissor: (sx: number, sy: number, sw: number, sh: number) => {
      state.scissorBox = [sx, sy, sw, sh];
    },
    pixelStorei: (key: number, value: number) => {
      if (key === PACKER_C.PACK_ALIGNMENT) state.packAlignment = value;
      if (key === PACKER_C.PACK_ROW_LENGTH) state.packRowLength = value;
      if (key === PACKER_C.PACK_SKIP_ROWS) state.packSkipRows = value;
      if (key === PACKER_C.PACK_SKIP_PIXELS) state.packSkipPixels = value;
    },
    activeTexture: (unit: number) => {
      state.activeTexture = unit;
    },
    bindTexture: (_target: number, tex: WebGLTexture | null) => {
      state.texturesByUnit.set(state.activeTexture, tex);
    },
    createTexture: () => { const t = { id: 'tex' } as unknown as WebGLTexture; allHandles.add(t); return t; },
    deleteTexture: (tex: WebGLTexture | null) => {
      if (!deleteChecked(tex)) return;
      deletedTextures += 1;
      const rec = intTextures.get(tex);
      if (rec) rec.alive = false;
      intTextures.delete(tex);
    },
    isTexture: (tex: WebGLTexture | null) => Boolean(tex && (sourceMap.has(tex) || intTextures.get(tex)?.alive)),
    texParameteri: () => undefined,
    texImage2D: (_target: number, _level: number, internalFormat: number, w: number, h: number) => {
      const bound = state.texturesByUnit.get(state.activeTexture);
      if (bound && internalFormat === PACKER_C.RGBA32UI) {
        intTextures.set(bound, { width: w, height: h, data: new Uint32Array(w * h * 4), alive: true });
        stripFboAllocs.push({ width: w, height: h, bytes: w * h * 16 });
      }
    },
    createFramebuffer: () => {
      const fbo = { id: 'fbo' } as unknown as WebGLFramebuffer;
      allHandles.add(fbo);
      liveFbos.add(fbo);
      return fbo;
    },
    deleteFramebuffer: (fbo: WebGLFramebuffer | null) => {
      if (!deleteChecked(fbo)) return;
      liveFbos.delete(fbo);
      fboAttachments.delete(fbo);
    },
    isFramebuffer: (fbo: WebGLFramebuffer | null) => Boolean(fbo && liveFbos.has(fbo)),
    bindFramebuffer: (target: number, fbo: WebGLFramebuffer | null) => {
      if (target === PACKER_C.FRAMEBUFFER || target === PACKER_C.DRAW_FRAMEBUFFER) state.drawFramebuffer = fbo;
      if (target === PACKER_C.FRAMEBUFFER || target === PACKER_C.READ_FRAMEBUFFER) state.readFramebuffer = fbo;
    },
    framebufferTexture2D: (target: number, _attachment: number, _textarget: number, tex: WebGLTexture | null) => {
      const fbo = target === PACKER_C.READ_FRAMEBUFFER ? state.readFramebuffer : state.drawFramebuffer;
      if (fbo) fboAttachments.set(fbo, tex);
    },
    checkFramebufferStatus: () => PACKER_C.FRAMEBUFFER_COMPLETE,
    createShader: () => ({}) as WebGLShader,
    shaderSource: () => undefined,
    compileShader: () => undefined,
    deleteShader: () => undefined,
    createProgram: () => {
      const prog = { id: 'half-pack-prog' } as unknown as WebGLProgram;
      allHandles.add(prog);
      livePrograms.add(prog);
      return prog;
    },
    deleteProgram: (prog: WebGLProgram | null) => {
      if (!deleteChecked(prog)) return;
      deletedPrograms += 1;
      livePrograms.delete(prog);
    },
    isProgram: (prog: WebGLProgram | null) => Boolean(prog && livePrograms.has(prog)),
    attachShader: () => undefined,
    linkProgram: () => undefined,
    getProgramParameter: (_prog: WebGLProgram, param: number) => param === PACKER_C.LINK_STATUS,
    getUniformLocation: (_prog: WebGLProgram, name: string) => ({ name }) as unknown as WebGLUniformLocation,
    useProgram: (prog: WebGLProgram | null) => { state.program = prog; },
    createVertexArray: () => { const v = { id: 'half-pack-vao' } as unknown as WebGLVertexArrayObject; allHandles.add(v); return v; },
    deleteVertexArray: (vao: WebGLVertexArrayObject | null) => { if (deleteChecked(vao)) deletedVaos += 1; },
    bindVertexArray: (vao: WebGLVertexArrayObject | null) => { state.vao = vao; },
    uniform1i: (loc: { name: string } | null, v: number) => {
      if (loc?.name === 'uSource') uniforms.uSource = v;
      if (loc?.name === 'uSrcMaxX') uniforms.uSrcMaxX = v;
    },
    uniform2i: (loc: { name: string } | null, v0: number, v1: number) => {
      if (loc?.name === 'uSrcOrigin') uniforms.uSrcOrigin = [v0, v1];
      if (loc?.name === 'uDstOrigin') uniforms.uDstOrigin = [v0, v1];
    },
    drawArrays: () => {
      drawCalls += 1;
      if (state.blendEnabled) throw new Error('BLEND must be disabled during RGBA32UI half-pack draw.');
      if (state.cullEnabled) throw new Error('CULL_FACE must be disabled during half-pack draw.');
      if (!state.colorMask.every(Boolean)) throw new Error('COLOR_WRITEMASK must enable all 4 channels during half-pack draw.');
      const dstTex = state.drawFramebuffer ? fboAttachments.get(state.drawFramebuffer) : null;
      const dst = dstTex ? intTextures.get(dstTex) : null;
      if (!dst) throw new Error('Half-pack draw target is not a valid RGBA32UI texture.');
      const srcTex = state.texturesByUnit.get(PACKER_C.TEXTURE0 + uniforms.uSource);
      const src = srcTex ? sourceMap.get(srcTex) : null;
      if (!src) throw new Error('Half-pack source texture is not bound on uSource unit.');

      const [vx, vy, vw, vh] = state.viewport;
      const [sx, sy, sw, sh] = state.scissorEnabled ? state.scissorBox : state.viewport;
      const x0 = Math.max(0, vx, sx);
      const y0 = Math.max(0, vy, sy);
      const x1 = Math.min(dst.width, vx + vw, sx + sw);
      const y1 = Math.min(dst.height, vy + vh, sy + sh);

      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const lx = px - uniforms.uDstOrigin[0];
          const ly = py - uniforms.uDstOrigin[1];
          const srcX0 = uniforms.uSrcOrigin[0] + lx * 2;
          const srcX1 = Math.min(uniforms.uSrcMaxX, srcX0 + 1);
          const srcY = uniforms.uSrcOrigin[1] + ly;
          const base0 = (srcY * src.width + srcX0) * 4;
          const base1 = (srcY * src.width + srcX1) * 4;
          const outBase = (py * dst.width + px) * 4;
          dst.data[outBase + 0] = glslPackHalf2x16(halfToFloatBits(src.bits[base0 + 0]!), halfToFloatBits(src.bits[base0 + 1]!));
          dst.data[outBase + 1] = glslPackHalf2x16(halfToFloatBits(src.bits[base0 + 2]!), halfToFloatBits(src.bits[base0 + 3]!));
          dst.data[outBase + 2] = glslPackHalf2x16(halfToFloatBits(src.bits[base1 + 0]!), halfToFloatBits(src.bits[base1 + 1]!));
          dst.data[outBase + 3] = glslPackHalf2x16(halfToFloatBits(src.bits[base1 + 2]!), halfToFloatBits(src.bits[base1 + 3]!));
        }
      }
    },
    readPixels: (rx: number, ry: number, rw: number, rh: number, format: number, type: number, out: ArrayBufferView | number) => {
      let result: ArrayBufferView;
      if (format === PACKER_C.RGBA_INTEGER && type === PACKER_C.UNSIGNED_INT) {
        const readTex = state.readFramebuffer ? fboAttachments.get(state.readFramebuffer) : null;
        const rec = readTex ? intTextures.get(readTex) : null;
        if (!rec) throw new Error('RGBA_INTEGER readPixels target is not an RGBA32UI attachment.');
        const u32 = new Uint32Array(rw * rh * 4);
        for (let row = 0; row < rh; row += 1) {
          const srcStart = ((ry + row) * rec.width + rx) * 4;
          u32.set(rec.data.subarray(srcStart, srcStart + rw * 4), row * rw * 4);
        }
        result = u32;
      } else {
        if (type === PACKER_C.HALF_FLOAT && !options.native) throw new Error('HALF_FLOAT read not offered.');
        const readTex = state.readFramebuffer ? fboAttachments.get(state.readFramebuffer) : null;
        const src = readTex ? sourceMap.get(readTex) : null;
        if (!src) throw new Error('Source texture not attached.');
        const typed = type === PACKER_C.HALF_FLOAT ? new Uint16Array(rw * rh * 4) : new Float32Array(rw * rh * 4);
        const outBits = typed instanceof Float32Array ? new Uint32Array(typed.buffer) : typed;
        for (let row = 0; row < rh; row += 1) {
          for (let i = 0; i < rw * 4; i += 1) {
            const half = src.bits[((ry + row) * src.width + rx) * 4 + i]!;
            outBits[row * rw * 4 + i] = type === PACKER_C.HALF_FLOAT ? half : halfToFloatBits(half);
          }
        }
        result = typed;
      }
      reads.push({ format, type, width: rw, height: rh, byteLength: result.byteLength });
      if (typeof out === 'number') {
        state.packBuffer!.bytes.set(new Uint8Array(result.buffer, result.byteOffset, result.byteLength), out);
      } else {
        new Uint8Array(out.buffer, out.byteOffset, result.byteLength).set(
          new Uint8Array(result.buffer, result.byteOffset, result.byteLength),
        );
      }
    },
    ...(options.pbo ? {
      createBuffer: () => { createdBuffers += 1; return { bytes: new Uint8Array(0) } as unknown as WebGLBuffer; },
      bindBuffer: (_target: number, buffer: { bytes: Uint8Array } | null) => { state.packBuffer = buffer; },
      bufferData: (_target: number, size: number) => {
        dmaBytes += size;
        state.packBuffer!.bytes = new Uint8Array(size);
      },
      deleteBuffer: () => { deletedBuffers += 1; },
      fenceSync: () => { createdSyncs += 1; return {} as WebGLSync; },
      clientWaitSync: () => PACKER_C.ALREADY_SIGNALED,
      deleteSync: () => { deletedSyncs += 1; },
      flush: () => undefined,
      getBufferSubData: (_target: number, offset: number, dst: ArrayBufferView) => {
        new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(
          state.packBuffer!.bytes.subarray(offset, offset + dst.byteLength),
        );
      },
    } : {}),
  } as unknown as WebGL2RenderingContext;

  const registerTexture = (w: number, h: number, texBits: Uint16Array) => {
    const hdl = { kind: 'extra-texture', w, h } as unknown as WebGLTexture;
    sourceMap.set(hdl, { width: w, height: h, bits: texBits });
    return {
      handle: hdl,
      width: w,
      height: h,
      internalFormat: PACKER_C.RGBA16F,
      format: PACKER_C.RGBA,
      type: PACKER_C.HALF_FLOAT,
      storageMutationGeneration: 1,
    };
  };

  const texture = {
    handle: sourceHandle,
    width,
    height,
    internalFormat: PACKER_C.RGBA16F,
    format: PACKER_C.RGBA,
    type: PACKER_C.HALF_FLOAT,
    storageMutationGeneration: 1,
  };

  return {
    gl,
    texture,
    state,
    registerTexture,
    /** Simulates a context restore: every handle made so far dies without being deleted. */
    restoreContext: () => {
      for (const h of allHandles) deadHandles.add(h);
      allHandles.clear();
      livePrograms.clear();
      liveFbos.clear();
      intTextures.clear();
      fboAttachments.clear();
    },
    reads,
    stripFboAllocs,
    initial: {
      drawFramebuffer: initialDrawFbo,
      readFramebuffer: initialReadFbo,
      program: initialProgram,
      vao: initialVao,
      packBuffer: initialPackBuffer,
      tex0: initialTex0,
      tex3: initialTex3,
    },
    stats: () => ({
      drawCalls,
      dmaBytes,
      createdBuffers,
      deletedBuffers,
      createdSyncs,
      deletedSyncs,
      deletedPrograms,
      deletedVaos,
      deletedTextures,
    }),
  };
}

describe('GPU RGBA32UI packHalf2x16 checkpoint readback and fast JS fallback', () => {
  it('writeFloat32AsHalfBits inlined normal path matches float32BitsToHalfBits on all 65536 half patterns and rounding edges', () => {
    const f32 = new Float32Array(65_536 + 20);
    const u32 = new Uint32Array(f32.buffer);
    for (let half = 0; half <= 0xffff; half += 1) {
      u32[half] = halfToFloatBits(half);
    }
    // Boundary rounding cases across exponent 112 (subnormal->normal), 113 (min normal), 142 (max normal->Inf), 143 (overflow).
    const boundaryBits = [
      0x0000_0000, 0x8000_0000, 0x3f80_0000, 0xbf80_0000,
      // exponent 112 carrying to smallest normal 0x0400
      (112 << 23) | 0x7f_ffff, (112 << 23) | 0x7f_e000,
      // exponent 113 ties to even / odd
      (113 << 23) | 0x00_1000, (113 << 23) | 0x00_1001, (113 << 23) | 0x00_3000,
      // exponent 142 max normal and carry to +Inf / -Inf
      (142 << 23) | 0x7f_e000, (142 << 23) | 0x7f_efff, (142 << 23) | 0x7f_f000, (142 << 23) | 0x7f_ffff,
      0x8000_0000 | (142 << 23) | 0x7f_efff, 0x8000_0000 | (142 << 23) | 0x7f_f000,
      // exponent 143 overflow and NaN payloads
      (143 << 23), 0x8000_0000 | (143 << 23), 0x7f80_0001, 0x7fc0_1234, 0xffc0_0001,
    ];
    for (let i = 0; i < boundaryBits.length; i += 1) u32[65_536 + i] = boundaryBits[i]!;

    const actual = new Uint16Array(f32.length);
    writeFloat32AsHalfBits(f32, actual, 0);
    let mismatches = 0;
    for (let i = 0; i < u32.length; i += 1) {
      if (actual[i] !== float32BitsToHalfBits(u32[i]!)) mismatches += 1;
    }
    expect(mismatches).toBe(0);
    // Verify carry at exponent 142 lands on +/-Infinity.
    expect(actual[65_536 + 11]).toBe(0x7c00);
    expect(actual[65_536 + 14]).toBe(0xfc00);
  });

  it('produces bit-identical output for every finite, subnormal, zero, and infinite binary16 pattern on sync and async GPU half-pack', async () => {
    const nonNanHalves: number[] = [];
    for (let half = 0; half <= 0xffff; half += 1) {
      const exp = (half >>> 10) & 0x1f;
      const man = half & 0x3ff;
      if (exp === 0x1f && man !== 0) continue; // NaNs are covered by the non-finite test below
      nonNanHalves.push(half);
    }
    expect(nonNanHalves.length).toBe(63_490);

    // Odd width (251) x 64 = 64,256 uint16s, covering all 63,490 non-NaN halves.
    const width = 251;
    const height = 64;
    const bits = new Uint16Array(width * height * 4);
    for (let i = 0; i < bits.length; i += 1) {
      bits[i] = nonNanHalves[i % nonNanHalves.length]!;
    }

    // Reference JS fallback output.
    const refFloat = new Float32Array(bits.length);
    const refU32 = new Uint32Array(refFloat.buffer);
    for (let i = 0; i < bits.length; i += 1) refU32[i] = halfToFloatBits(bits[i]!);
    const refHalf = new Uint16Array(bits.length);
    writeFloat32AsHalfBits(refFloat, refHalf, 0);

    const syncMock = halfPackerGl(width, height, bits);
    const syncSnap = captureCheckpointTextureSnapshot(syncMock.gl, syncMock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(syncMock.stats().drawCalls).toBeGreaterThan(0);
    expect(syncMock.reads.every(r => r.format === PACKER_C.RGBA_INTEGER && r.type === PACKER_C.UNSIGNED_INT)).toBe(true);
    expect(syncSnap.storage).toBe('rgba16f-half');
    let syncMismatches = 0;
    for (let i = 0; i < bits.length; i += 1) {
      if (syncSnap.data[i] !== bits[i] || syncSnap.data[i] !== refHalf[i]) syncMismatches += 1;
    }
    expect(syncMismatches).toBe(0);

    const asyncMock = halfPackerGl(width, height, bits, { pbo: true });
    const asyncSnap = await captureCheckpointTextureSnapshotAsync(asyncMock.gl, asyncMock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(asyncMock.stats().drawCalls).toBeGreaterThan(0);
    expect(asyncMock.reads.every(r => r.format === PACKER_C.RGBA_INTEGER && r.type === PACKER_C.UNSIGNED_INT)).toBe(true);
    expect(asyncSnap.storage).toBe('rgba16f-half');
    let asyncMismatches = 0;
    for (let i = 0; i < bits.length; i += 1) {
      if (asyncSnap.data[i] !== bits[i] || asyncSnap.data[i] !== refHalf[i]) asyncMismatches += 1;
    }
    expect(asyncMismatches).toBe(0);
  });

  it.each([
    [1, 1],
    [1, 5],
    [3, 2],
    [5, 3],
    [7, 13],
    [513, 3],
  ])('unpacks odd-width %i × %i row tails identically on both sync and async GPU half-pack paths', async (width, height) => {
    const bits = new Uint16Array(width * height * 4);
    // Distinct per-(row, col, ch) finite half values so any row-stride skew fails immediately.
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const base = (y * width + x) * 4;
        bits[base + 0] = 0x3800 + ((y * 37 + x * 3 + 1) & 0x03ff);
        bits[base + 1] = 0x3c00 + ((y * 19 + x * 5 + 2) & 0x03ff);
        bits[base + 2] = 0x0001 + ((y * 11 + x * 7) & 0x03fe); // subnormal
        bits[base + 3] = 0x3c00;
      }
    }

    const syncMock = halfPackerGl(width, height, bits);
    const syncSnap = captureCheckpointTextureSnapshot(syncMock.gl, syncMock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(syncMock.stats().drawCalls).toBe(1);
    expect(Array.from(syncSnap.data)).toEqual(Array.from(bits));

    const asyncMock = halfPackerGl(width, height, bits, { pbo: true });
    const asyncSnap = await captureCheckpointTextureSnapshotAsync(asyncMock.gl, asyncMock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(asyncMock.stats().drawCalls).toBe(1);
    expect(asyncMock.stats().dmaBytes).toBe(((width + 1) >>> 1) * height * 16);
    expect(Array.from(asyncSnap.data)).toEqual(Array.from(bits));
  });

  it('patches odd-origin and odd-width regions in refreshRawTextureSnapshotRegionAsync via GPU half-pack', async () => {
    const width = 7;
    const height = 5;
    const bits = new Uint16Array(width * height * 4);
    for (let i = 0; i < bits.length; i += 1) bits[i] = HALF_BITS_OF_BYTE[(i * 29) % 256]!;
    const mock = halfPackerGl(width, height, bits, { pbo: true });
    const snapshot = await captureCheckpointTextureSnapshotAsync(mock.gl, mock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(snapshot.storage).toBe('rgba16f-u8');
    expect(mock.stats().drawCalls).toBe(1);

    // Patch top-down rect (1, 1, w=3, h=2) -> WebGL rows height-3 .. height-2 with exact 8-bit code.
    for (let row = height - 3; row <= height - 2; row += 1) {
      for (let col = 1; col <= 3; col += 1) {
        const base = (row * width + col) * 4;
        bits[base + 0] = HALF_BITS_OF_BYTE[210]!;
        bits[base + 1] = HALF_BITS_OF_BYTE[120]!;
        bits[base + 2] = HALF_BITS_OF_BYTE[45]!;
        bits[base + 3] = HALF_BITS_OF_BYTE[255]!;
      }
    }
    const readBytes = await refreshRawTextureSnapshotRegionAsync(mock.gl, mock.texture, snapshot, 'resource-color', { x: 1, y: 1, w: 3, h: 2 });
    expect(readBytes).toBe(3 * 2 * 8);
    expect(snapshot.storage).toBe('rgba16f-u8');
    expect(Array.from(snapshot.data)).toEqual(Array.from(captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 16 * 1024 * 1024).data));

    // Patch 1px-wide odd column (x=3, y=0, w=1, h=3) with non-8-bit half values -> upgrades cleanly to rgba16f-half.
    for (let row = height - 3; row <= height - 1; row += 1) {
      const base = (row * width + 3) * 4;
      bits[base + 0] = 0x3c01 + row;
      bits[base + 1] = 0x0007;
      bits[base + 2] = 0xbc00;
      bits[base + 3] = 0x3c00;
    }
    await refreshRawTextureSnapshotRegionAsync(mock.gl, mock.texture, snapshot, 'resource-color', { x: 3, y: 0, w: 1, h: 3 });
    expect(snapshot.storage).toBe('rgba16f-half');
    expect(Array.from(snapshot.data)).toEqual(Array.from(bits));
  });

  it('keeps halfColorReadsNatively first even when RGBA32UI half-packing is available', async () => {
    const bits = edgeTexels(5, 3); // includes custom NaN payloads 0x7c01, 0x7dff, 0xfe55
    const mock = halfPackerGl(5, 3, bits, { native: true, pbo: true });

    const syncSnap = captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 1024);
    expect(mock.stats().drawCalls).toBe(0);
    expect(mock.stripFboAllocs).toHaveLength(0);
    expect(mock.reads.map(r => r.type)).toEqual([PACKER_C.HALF_FLOAT]);
    expect(Array.from(syncSnap.data)).toEqual(Array.from(bits));

    const asyncSnap = await captureCheckpointTextureSnapshotAsync(mock.gl, mock.texture, 'resource-color', 1024);
    expect(mock.stats().drawCalls).toBe(0);
    expect(mock.stripFboAllocs).toHaveLength(0);
    expect(mock.reads.every(r => r.type === PACKER_C.HALF_FLOAT)).toBe(true);
    expect(Array.from(asyncSnap.data)).toEqual(Array.from(bits));
  });

  it('halves PBO DMA bytes across multi-strip captures and keeps strip FBO bounded to <= 8 MiB', async () => {
    // 1200 x 1000 half = 9.6 MB -> 2 strips of <= 8 MiB each (vs 19.2 MB / 3 strips for Float32).
    const width = 1200;
    const height = 1000;
    const bits = new Uint16Array(width * height * 4);
    for (let i = 0; i < bits.length; i += 1) bits[i] = 0x3800 + (i & 0x03ff);

    const mock = halfPackerGl(width, height, bits, { pbo: true });
    const snapshot = await captureCheckpointTextureSnapshotAsync(mock.gl, mock.texture, 'resource-color', 64 * 1024 * 1024);
    expect(snapshot.storage).toBe('rgba16f-half');
    expect(mock.stats().dmaBytes).toBe(width * height * 8);
    expect(mock.stats().drawCalls).toBe(2);
    expect(mock.reads).toHaveLength(2);
    expect(mock.reads.every(r => r.format === PACKER_C.RGBA_INTEGER && r.type === PACKER_C.UNSIGNED_INT)).toBe(true);
    expect(mock.stripFboAllocs.every(a => a.bytes <= MAX_HALF_PACK_STRIP_BYTES)).toBe(true);
    let mismatches = 0;
    for (let i = 0; i < bits.length; i += 1) if (snapshot.data[i] !== bits[i]) mismatches += 1;
    expect(mismatches).toBe(0);

    // Alternating wide-short (4096 x 128) and narrow-tall (128 x 4096) must never combine into a 128 MiB FBO.
    const wideBits = new Uint16Array(4096 * 128 * 4).fill(0x3c01);
    const tallBits = new Uint16Array(128 * 4096 * 4).fill(0x3801);
    const wideTex = mock.registerTexture(4096, 128, wideBits);
    const tallTex = mock.registerTexture(128, 4096, tallBits);
    await captureCheckpointTextureSnapshotAsync(mock.gl, wideTex, 'resource-color', 64 * 1024 * 1024);
    await captureCheckpointTextureSnapshotAsync(mock.gl, tallTex, 'resource-color', 64 * 1024 * 1024);
    expect(mock.stripFboAllocs.length).toBeGreaterThanOrEqual(2);
    for (const alloc of mock.stripFboAllocs) {
      expect(alloc.bytes).toBeLessThanOrEqual(MAX_HALF_PACK_STRIP_BYTES);
    }
  });

  it('restores all compositor GL state (including colorMask, cullFace, blend, scissor, texture units) and releases strip FBO on cleanup', async () => {
    const bits = new Uint16Array(5 * 3 * 4);
    for (let i = 0; i < bits.length; i += 1) bits[i] = 0x3800 + i;
    const mock = halfPackerGl(5, 3, bits, { pbo: true, dirtyInitialState: true });

    const assertStateRestored = () => {
      expect(mock.state.drawFramebuffer).toBe(mock.initial.drawFramebuffer);
      expect(mock.state.readFramebuffer).toBe(mock.initial.readFramebuffer);
      expect(mock.state.program).toBe(mock.initial.program);
      expect(mock.state.vao).toBe(mock.initial.vao);
      expect(mock.state.viewport).toEqual([5, 6, 7, 8]);
      expect(mock.state.scissorBox).toEqual([1, 2, 3, 4]);
      expect(mock.state.scissorEnabled).toBe(true);
      expect(mock.state.blendEnabled).toBe(true);
      expect(mock.state.cullEnabled).toBe(true);
      expect(mock.state.colorMask).toEqual([true, true, true, false]);
      expect(mock.state.activeTexture).toBe(PACKER_C.TEXTURE0 + 3);
      expect(mock.state.texturesByUnit.get(PACKER_C.TEXTURE0)).toBe(mock.initial.tex0);
      expect(mock.state.texturesByUnit.get(PACKER_C.TEXTURE0 + 3)).toBe(mock.initial.tex3);
      expect(mock.state.packBuffer).toBe(mock.initial.packBuffer);
      expect(mock.state.packAlignment).toBe(8);
      expect(mock.state.packRowLength).toBe(13);
      expect(mock.state.packSkipRows).toBe(2);
      expect(mock.state.packSkipPixels).toBe(3);
    };

    const syncSnap = captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 1024);
    expect(Array.from(syncSnap.data)).toEqual(Array.from(bits));
    assertStateRestored();

    const asyncSnap = await captureCheckpointTextureSnapshotAsync(mock.gl, mock.texture, 'resource-color', 1024);
    expect(Array.from(asyncSnap.data)).toEqual(Array.from(bits));
    assertStateRestored();

    releaseCachedTileAtlas(mock.gl);
    expect(mock.stats().deletedPrograms).toBe(1);
    expect(mock.stats().deletedVaos).toBe(1);
    expect(mock.stats().deletedTextures).toBeGreaterThanOrEqual(1);

    // Capturing again after release cleanly recreates the packer and succeeds.
    const afterRelease = await captureCheckpointTextureSnapshotAsync(mock.gl, mock.texture, 'resource-color', 1024);
    expect(Array.from(afterRelease.data)).toEqual(Array.from(bits));
    assertStateRestored();
  });

  it.each(['mutation', 'abort', 'context'] as const)(
    'aborts cleanly on mid-strip %s during async GPU half-pack without leaking PBOs or mutating existing snapshots',
    async (invalidation) => {
      vi.useFakeTimers();
      const clock = vi.spyOn(performance, 'now');
      let time = 0;
      clock.mockImplementation(() => { time += 5; return time; });
      try {
        const width = 1200;
        const height = 1000;
        const bits = new Uint16Array(width * height * 4);
        for (let i = 0; i < bits.length; i += 1) bits[i] = 0x3801 + (i & 0xff);
        const mock = halfPackerGl(width, height, bits, { pbo: true, dirtyInitialState: true });
        const existingData = new Uint16Array(width * height * 4).fill(0x3c00);
        const snapshot: CheckpointTextureSnapshot = {
          version: RAW_TEXTURE_SNAPSHOT_VERSION,
          role: 'resource-color',
          width,
          height,
          origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
          storage: 'rgba16f-half',
          data: existingData,
        };
        const abort = new AbortController();
        const pending = refreshRawTextureSnapshotRegionAsync(
          mock.gl,
          mock.texture,
          snapshot,
          'resource-color',
          { x: 0, y: 0, w: width, h: height },
          abort.signal,
        );
        const refusal = expect(pending).rejects.toThrow(/invalidated during strip submission/);
        if (invalidation === 'mutation') mock.texture.storageMutationGeneration = 2;
        if (invalidation === 'abort') abort.abort();
        if (invalidation === 'context') mock.state.contextLost = true;
        await vi.runAllTimersAsync();
        await refusal;

        expect(mock.stats().drawCalls).toBe(1);
        expect(mock.stats().createdBuffers).toBe(1);
        expect(mock.stats().deletedBuffers).toBe(1);
        expect(mock.stats().createdSyncs).toBe(0);
        // Existing snapshot stays completely untouched.
        expect(existingData[0]).toBe(0x3c00);
        expect(existingData[existingData.length - 1]).toBe(0x3c00);
        expect(mock.state.drawFramebuffer).toBe(mock.initial.drawFramebuffer);
        expect(mock.state.colorMask).toEqual([true, true, true, false]);
      } finally {
        clock.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it('forgets, never deletes, previous-generation packer handles after a context restore (no pending INVALID_OPERATION)', () => {
    const width = 8;
    const height = 4;
    const bits = new Uint16Array(width * height * 4);
    for (let i = 0; i < bits.length; i += 1) bits[i] = 0x3801 + (i & 0x03ff);
    const mock = halfPackerGl(width, height, bits);
    const first = captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(Array.from(first.data)).toEqual(Array.from(bits));
    expect(mock.gl.getError()).toBe(PACKER_C.NO_ERROR);

    mock.restoreContext();
    const second = captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 16 * 1024 * 1024);
    expect(Array.from(second.data)).toEqual(Array.from(bits));
    expect(mock.gl.getError()).toBe(PACKER_C.NO_ERROR);

    mock.restoreContext();
    warmHalfPacker(mock.gl);
    expect(mock.gl.getError()).toBe(PACKER_C.NO_ERROR);
  });

  it('packs non-finite lanes from their float32 bits, never through a paired packHalf2x16', () => {
    // packHalf2x16 turns +Inf into NaN, canonicalises NaN payloads and can corrupt the finite partner
    // lane on real implementations, so only single-lane packHalf2x16(vec2(v, 0.0)) of finite values is allowed.
    expect(HALF_PACK_FRAGMENT_GLSL).toContain('floatBitsToUint');
    expect(HALF_PACK_FRAGMENT_GLSL).not.toMatch(/packHalf2x16\(\s*c[01]\.(rg|ba)\s*\)/);
    const calls = HALF_PACK_FRAGMENT_GLSL.match(/packHalf2x16\([^;]*\)/g) ?? [];
    expect(calls).toEqual(['packHalf2x16(vec2(v, 0.0))']);
  });

  it('round-trips every binary16 pattern including NaN payloads and Inf through sync GPU half-pack', () => {
    const width = 256;
    const height = 256;
    const bits = new Uint16Array(width * height * 4);
    for (let i = 0; i < 65_536; i += 1) {
      bits[i * 4] = i;
      bits[i * 4 + 1] = i ^ 0x8000;
      bits[i * 4 + 2] = (i * 7) & 0xffff;
      bits[i * 4 + 3] = i;
    }
    const mock = halfPackerGl(width, height, bits);
    const snap = captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 16 * 1024 * 1024);
    let mismatches = 0;
    for (let i = 0; i < bits.length; i += 1) if (snap.data[i] !== bits[i]) mismatches += 1;
    expect(mismatches).toBe(0);
  });

  it('pixel-checkpoint contract: every non-NaN half restores exactly and any NaN restores as a NaN', () => {
    // Orchestrator ruling: NaN payload/sign carry no image meaning, so drivers that canonicalise NaN are accepted.
    const width = 256;
    const height = 256;
    const bits = new Uint16Array(width * height * 4);
    for (let i = 0; i < 65_536; i += 1) bits.fill(i, i * 4, i * 4 + 4);
    const mock = halfPackerGl(width, height, bits);
    const snap = captureCheckpointTextureSnapshot(mock.gl, mock.texture, 'resource-color', 16 * 1024 * 1024);
    const isNaNHalf = (h: number) => (h & 0x7c00) === 0x7c00 && (h & 0x03ff) !== 0;
    let bad = 0;
    for (let i = 0; i < 65_536; i += 1) {
      const got = snap.data[i * 4]!;
      if (isNaNHalf(i) ? !isNaNHalf(got) : got !== i) bad += 1;
    }
    expect(bad).toBe(0);
  });

  it('recovers when releaseCachedTileAtlas runs during an async submission yield between strips', async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now');
    let time = 0;
    clock.mockImplementation(() => { time += 5; return time; });
    try {
      const width = 1200;
      const height = 1000;
      const bits = new Uint16Array(width * height * 4);
      for (let i = 0; i < bits.length; i += 1) bits[i] = 0x3801 + (i & 0x03ff);
      const mock = halfPackerGl(width, height, bits, { pbo: true });
      const pending = captureCheckpointTextureSnapshotAsync(mock.gl, mock.texture, 'resource-color', 64 * 1024 * 1024);
      expect(mock.stats().drawCalls).toBe(1);
      // Release the cached half-packer while yielded between strip 0 and strip 1.
      releaseCachedTileAtlas(mock.gl);
      await vi.runAllTimersAsync();
      const snapshot = await pending;
      expect(mock.stats().drawCalls).toBe(2);
      let mismatches = 0;
      for (let i = 0; i < bits.length; i += 1) if (snapshot.data[i] !== bits[i]) mismatches += 1;
      expect(mismatches).toBe(0);
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('validates and restores existing checkpoint record shapes unchanged', () => {
    const { gl } = halfTextureGl(2, 2, new Uint16Array(16));
    const halfRecord: CheckpointTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 2,
      height: 2,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-half',
      data: new Uint16Array([0, 0x3c00, 0x3800, 0x3c00, 0x0001, 0x7bff, 0xbc00, 0x3c00, 0x7c00, 0xfc00, 0x8000, 0x3c00, 0x3555, 0x3666, 0x3777, 0x3c00]),
    };
    const byteRecord: CheckpointTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 2,
      height: 2,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-u8',
      data: new Uint8Array([0, 64, 128, 255, 10, 20, 30, 255, 100, 150, 200, 255, 255, 255, 255, 255]),
    };
    const floatRecord: RawTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 2,
      height: 2,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-float32',
      data: new Float32Array(16).fill(0.5),
    };

    expect(() => assertValidCheckpointTextureSnapshot(halfRecord, 'resource-color', 1024)).not.toThrow();
    expect(() => assertValidCheckpointTextureSnapshot(byteRecord, 'resource-color', 1024)).not.toThrow();
    expect(() => assertValidRawTextureSnapshot(floatRecord, 'resource-color', 1024)).not.toThrow();

    const uploadPixels = vi.fn();
    restoreRawTextureSnapshot(gl, { width: 2, height: 2, internalFormat: gl.RGBA16F, uploadPixels }, halfRecord, 'resource-color', 1024);
    expect(uploadPixels).toHaveBeenLastCalledWith(halfRecord.data, gl.RGBA, gl.HALF_FLOAT);

    restoreRawTextureSnapshot(gl, { width: 2, height: 2, internalFormat: gl.RGBA16F, uploadPixels }, byteRecord, 'resource-color', 1024);
    const [expanded, fmt, typ] = uploadPixels.mock.calls[1]! as [Uint16Array, number, number];
    expect(fmt).toBe(gl.RGBA);
    expect(typ).toBe(gl.HALF_FLOAT);
    expect(Array.from(expanded)).toEqual(Array.from(byteRecord.data, code => HALF_BITS_OF_BYTE[code]!));

    restoreRawTextureSnapshot(gl, { width: 2, height: 2, internalFormat: gl.RGBA16F, uploadPixels }, floatRecord, 'resource-color', 1024);
    expect(uploadPixels).toHaveBeenLastCalledWith(floatRecord.data, gl.RGBA, gl.FLOAT);
  });
});
});

describe('rawTextureSnapshot.halfFast', () => {
  type Ctor = new (buffer: ArrayBufferLike, byteOffset: number, length: number) => { set(source: Float32Array): void };
  const native = (globalThis as { Float16Array?: Ctor }).Float16Array;

  /** Every float32 bit pattern worth checking: all half values widened, NaN payloads, rounding edges, random bits. */
  function samples(): Float32Array {
    const out: number[] = [];
    const scratch = new Uint32Array(1);
    for (let half = 0; half <= 0xffff; half += 1) {
      const sign = (half & 0x8000) << 16;
      const exp = (half >>> 10) & 0x1f;
      const man = half & 0x3ff;
      if (exp === 0x1f) out.push((sign | 0x7f80_0000 | (man << 13)) >>> 0);
      else if (exp === 0) {
        // subnormal half: normalise into a float32
        if (man === 0) out.push(sign >>> 0);
        else {
          const value = man * 2 ** -24;
          new Float32Array(scratch.buffer)[0] = value;
          out.push((scratch[0]! | sign) >>> 0);
        }
      } else out.push((sign | ((exp + 112) << 23) | (man << 13)) >>> 0);
    }
    for (const e of [100, 101, 102, 112, 113, 142, 143, 254]) {
      for (const m of [0, 1, 0xfff, 0x1000, 0x1001, 0x1fff, 0x2000, 0x3000, 0x7fe000, 0x7fefff, 0x7ff000, 0x7fffff]) {
        out.push(((e << 23) | m) >>> 0, (0x8000_0000 | (e << 23) | m) >>> 0);
      }
    }
    out.push(0x7f80_0001, 0x7fc0_1234, 0xffc0_0001, 0x7fa0_0000, 0xff80_2000);
    let seed = 12345;
    for (let i = 0; i < 200_000; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      out.push(seed);
    }
    out.push(0x7fc0_6000, 0xffc0_0001, 0x7f80_2000); // NaNs in the tail, past the last full block
    return new Float32Array(new Uint32Array(out).buffer);
  }

  function convert(source: Float32Array, offset: number, ctor: Ctor | undefined): Uint16Array {
    vi.stubGlobal('Float16Array', ctor);
    const target = new Uint16Array(source.length + offset + 3);
    target.fill(0xabcd);
    writeFloat32AsHalfBits(source, target, offset);
    return target;
  }

  describe('writeFloat32AsHalfBits native Float16Array path', () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each([4, 5])('is bit-identical to the JS loop on every half pattern, edge and random float32 at offset %i', (offset) => {
      if (native === undefined) return;
      const source = samples();
      const reference = convert(source, offset, undefined);
      let calls = 0;
      class Counting {
        private readonly view: InstanceType<Ctor>;
        constructor(buffer: ArrayBufferLike, byteOffset: number, length: number) {
          calls += 1;
          this.view = new native!(buffer, byteOffset, length);
        }
        set(s: Float32Array): void { this.view.set(s); }
      }
      const fast = convert(source, offset, Counting as unknown as Ctor);
      expect(calls).toBe(1);
      let mismatches = 0;
      for (let i = 0; i < fast.length; i += 1) if (fast[i] !== reference[i]) mismatches += 1;
      expect(mismatches).toBe(0);
      // neighbours outside the written range are untouched
      expect(fast[0]).toBe(0xabcd);
      expect(fast[fast.length - 1]).toBe(0xabcd);
    });

    it('keeps NaN payloads exact where the native conversion canonicalises them', () => {
      if (native === undefined) return;
      const source = new Float32Array(new Uint32Array([0x7fc0_6000, 0xffc0_0001, 0x7f80_2000]).buffer);
      const out = convert(source, 0, native);
      expect(Array.from(out.subarray(0, 3))).toEqual([0x7e03, 0xfe00, 0x7c01]);
    });

    it('keeps NaN payloads exact when source and target share one ArrayBuffer', () => {
      if (native === undefined) return;
      const words = [0x7fc0_6000, 0x3f80_0000, 0x4000_0000, 0xffc0_0001, 0x4080_0000, 0x40a0_0000, 0x7f80_2000, 0x3f00_0000];
      const run = (ctor: Ctor | undefined): number[] => {
        vi.stubGlobal('Float16Array', ctor);
        const buf = new Uint32Array(words).buffer;
        writeFloat32AsHalfBits(new Float32Array(buf), new Uint16Array(buf, 0, 8));
        return Array.from(new Uint16Array(buf, 0, 8));
      };
      expect(run(native)).toEqual(run(undefined));
    });

    it.each([-1, Number.NaN, 0.5])('rejects target offset %s without writing before the view', (offset) => {
      const backing = new Uint16Array(8).fill(0xabcd);
      const sub = backing.subarray(2);
      expect(() => writeFloat32AsHalfBits(new Float32Array([1, 2]), sub, offset)).toThrow();
      expect(Array.from(backing)).toEqual(new Array(8).fill(0xabcd));
    });
  });
});

describe('rawTextureTileSnapshot', () => {
  const warmHalfPacker = warmHalfPacker2;
  describe('raster tile history geometry', () => {
    it('covers an odd edge dirty rect with bounded 256px tiles', () => {
      expect(tileRectsForDirtyRect({ x: 255, y: 255, w: 4, h: 4 }, 259, 259)).toEqual([
        { x: 0, y: 0, width: 256, height: 256 },
        { x: 256, y: 0, width: 3, height: 256 },
        { x: 0, y: 256, width: 256, height: 3 },
        { x: 256, y: 256, width: 3, height: 3 },
      ]);
    });

    it('does not retain tiles for an empty or off-canvas dirty rect', () => {
      expect(tileRectsForDirtyRect({ x: -5, y: -5, w: 2, h: 2 }, 10, 10)).toEqual([]);
      expect(tileRectsForDirtyRect({ x: 4, y: 4, w: 0, h: 1 }, 10, 10)).toEqual([]);
    });

    it('converts top-left metadata to the WebGL lower-left carrier exactly', () => {
      expect(rawTileGlY(513, 0, 256)).toBe(257);
      expect(rawTileGlY(513, 510, 3)).toBe(0);
    });

    it('accounts exact typed-array storage for float and byte tile pairs', () => {
      expect(rawTextureTilesByteLength([
        { role: 'resource-color', storage: 'rgba16f-float32', x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Float32Array(4) },
        { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Uint8Array(4) },
      ])).toBe(20);
    });

    it('captures and restores byte tiles using the lower-left y carrier', () => {
      const reads: number[] = [];
      const uploads: Array<[number, number]> = [];
      const gl = {
        RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
        FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
        PACK_ALIGNMENT: 15, UNPACK_ALIGNMENT: 16, ACTIVE_TEXTURE: 17, TEXTURE_BINDING_2D: 18,
        createFramebuffer: () => ({}), deleteFramebuffer: () => undefined, bindFramebuffer: () => undefined,
        framebufferTexture2D: () => undefined, checkFramebufferStatus: () => 14,
        getParameter: () => 4, pixelStorei: () => undefined, bindTexture: () => undefined, activeTexture: () => undefined,
        readPixels: (_x: number, y: number) => { reads.push(y); },
      } as unknown as WebGL2RenderingContext;
      const texture = {
        width: 10, height: 13, internalFormat: 2, format: 5, type: 9, handle: {},
        uploadSubPixels: (x: number, y: number) => { uploads.push([x, y]); },
      } as never;
      const tiles = captureRawTextureTiles(gl, texture, 'resource-color', [{ x: 2, y: 3, width: 4, height: 5 }]);
      expect(reads).toEqual([5]);
      restoreRawTextureTiles(gl, texture, 'resource-color', tiles);
      expect(uploads).toEqual([[2, 5]]);
    });

    it('uses tight PACK and UNPACK alignment for odd-width multi-row R16F tiles', () => {
      const stores: Array<[number, number]> = [];
      const gl = {
        RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
        FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
        PACK_ALIGNMENT: 15, UNPACK_ALIGNMENT: 16, ACTIVE_TEXTURE: 17, TEXTURE_BINDING_2D: 18,
        createFramebuffer: () => ({}), deleteFramebuffer: () => undefined, bindFramebuffer: () => undefined,
        framebufferTexture2D: () => undefined, checkFramebufferStatus: () => 14,
        getParameter: () => 4, pixelStorei: (key: number, value: number) => { stores.push([key, value]); }, bindTexture: () => undefined, activeTexture: () => undefined,
        readPixels: () => undefined,
      } as unknown as WebGL2RenderingContext;
      const texture = { width: 7, height: 9, internalFormat: 3, format: 6, type: 8, handle: {}, uploadSubPixels: () => undefined } as never;
      const tiles = captureRawTextureTiles(gl, texture, 'selection-mask', [{ x: 1, y: 2, width: 3, height: 5 }]);
      restoreRawTextureTiles(gl, texture, 'selection-mask', tiles);
      expect(stores).toContainEqual([15, 1]);
      expect(stores).toContainEqual([16, 1]);
    });

    it('restores unit 0 while preserving a caller-selected texture unit after upload success', () => {
      const state = createTextureUnitState();
      const texture = createStatefulRestoreTexture(state);

      restoreRawTextureTiles(state.gl, texture, 'resource-color', [byteTile()]);

      expect(state.activeTexture).toBe(state.TEXTURE0 + 3);
      expect(state.bindings.get(state.TEXTURE0)).toBe(state.unit0Texture);
      expect(state.bindings.get(state.TEXTURE0 + 3)).toBe(state.unit3Texture);
    });

    it('restores unit 0 while preserving a caller-selected texture unit after an upload failure', () => {
      const state = createTextureUnitState();
      const texture = createStatefulRestoreTexture(state, true);

      expect(() => restoreRawTextureTiles(state.gl, texture, 'resource-color', [byteTile()])).toThrow('upload failed');

      expect(state.activeTexture).toBe(state.TEXTURE0 + 3);
      expect(state.bindings.get(state.TEXTURE0)).toBe(state.unit0Texture);
      expect(state.bindings.get(state.TEXTURE0 + 3)).toBe(state.unit3Texture);
    });

    it('prunes empty coverage spans and byte-identical before/after pairs', () => {
      const rects = tileRectsForDirtyRect({ x: 0, y: 0, w: 512, h: 256 }, 512, 256);
      const coverage = new Float32Array(512 * 256);
      coverage[3] = 1;
      expect(filterTileRectsByCoverage(rects, coverage, 512)).toEqual([{ x: 0, y: 0, width: 256, height: 256 }]);
      const same = { role: 'resource-color' as const, storage: 'rgba8' as const, x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Uint8Array([1, 2, 3, 4]) };
      const changed = { ...same, data: new Uint8Array([4, 3, 2, 1]) };
      expect(pruneIdenticalRawTextureTilePairs([same, same], [same, changed]).before).toHaveLength(1);
    });
  });

  function byteTile() {
    return { role: 'resource-color' as const, storage: 'rgba8' as const, x: 0, y: 0, width: 1, height: 1, glY: 3, data: new Uint8Array([1, 2, 3, 4]) };
  }

  function createTextureUnitState() {
    const TEXTURE0 = 100;
    const unit0Texture = {} as WebGLTexture;
    const unit3Texture = {} as WebGLTexture;
    const bindings = new Map<number, WebGLTexture | null>([[TEXTURE0, unit0Texture], [TEXTURE0 + 3, unit3Texture]]);
    let activeTexture = TEXTURE0 + 3;
    const gl = {
      RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
      TEXTURE_2D: 13, UNPACK_ALIGNMENT: 16, ACTIVE_TEXTURE: 17, TEXTURE_BINDING_2D: 18, TEXTURE0,
      getParameter: (parameter: number) => parameter === 16 ? 4 : parameter === 17 ? activeTexture : bindings.get(activeTexture) ?? null,
      pixelStorei: () => undefined,
      activeTexture: (unit: number) => { activeTexture = unit; },
      bindTexture: (_target: number, texture: WebGLTexture | null) => { bindings.set(activeTexture, texture); },
    } as unknown as WebGL2RenderingContext;
    return {
      gl,
      TEXTURE0,
      get activeTexture() { return activeTexture; },
      bindings,
      unit0Texture,
      unit3Texture,
    };
  }

  function createStatefulRestoreTexture(state: ReturnType<typeof createTextureUnitState>, shouldThrow = false) {
    return {
      width: 4,
      height: 4,
      internalFormat: state.gl.RGBA8,
      format: state.gl.RGBA,
      type: state.gl.UNSIGNED_BYTE,
      handle: {} as WebGLTexture,
      uploadSubPixels: () => {
        state.gl.activeTexture(state.TEXTURE0);
        state.gl.bindTexture(state.gl.TEXTURE_2D, {} as WebGLTexture);
        if (shouldThrow) throw new Error('upload failed');
      },
    } as never;
  }

  it('reads exact native half words through a fenced buffer and restores pixel-pack state before yielding', async () => {
    vi.useFakeTimers();
    const previousRead = {}, previousBuffer = {};
    const state = new Map<number, unknown>([[20, previousRead], [21, previousBuffer], [22, 8], [23, 4], [24, 3], [25, 2]]);
    let ready = false, error = false;
    const readPixels = vi.fn();
    const deleteBuffer = vi.fn(), deleteFramebuffer = vi.fn(), deleteSync = vi.fn();
    const gl = {
      RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
      READ_FRAMEBUFFER: 10, COLOR_ATTACHMENT0: 11, TEXTURE_2D: 12, FRAMEBUFFER_COMPLETE: 13,
      READ_FRAMEBUFFER_BINDING: 20, PIXEL_PACK_BUFFER_BINDING: 21,
      PACK_ALIGNMENT: 22, PACK_ROW_LENGTH: 23, PACK_SKIP_ROWS: 24, PACK_SKIP_PIXELS: 25,
      PIXEL_PACK_BUFFER: 26, STREAM_READ: 27, SYNC_GPU_COMMANDS_COMPLETE: 28,
      ALREADY_SIGNALED: 30, CONDITION_SATISFIED: 31, WAIT_FAILED: 32, NO_ERROR: 0,
      IMPLEMENTATION_COLOR_READ_FORMAT: 40, IMPLEMENTATION_COLOR_READ_TYPE: 41,
      getParameter: (key: number) => key === 40 ? 5 : key === 41 ? 8 : state.get(key),
      createFramebuffer: () => ({}), deleteFramebuffer,
      createBuffer: () => ({}), deleteBuffer,
      bindFramebuffer: (_target: number, value: unknown) => { state.set(20, value); },
      bindBuffer: (_target: number, value: unknown) => { state.set(21, value); },
      pixelStorei: (key: number, value: number) => { state.set(key, value); },
      framebufferTexture2D: vi.fn(), checkFramebufferStatus: () => 13, bufferData: vi.fn(), readPixels,
      fenceSync: () => ({}), flush: vi.fn(), clientWaitSync: () => ready ? 30 : 33, isContextLost: () => false,
      getBufferSubData: (_target: number, _offset: number, data: Uint16Array) => data.set([0x8000, 0x0001, 0x7e01, 0x3c00]),
      getError: () => error ? 1 : 0, deleteSync,
    } as unknown as WebGL2RenderingContext;
    const texture = { width: 1, height: 2, internalFormat: 1, handle: {} } as never;
    try {
      const pending = captureRawTextureTileAsync(gl, texture, 'resource-color', { x: 0, y: 0, width: 1, height: 1 });
      expect(readPixels).toHaveBeenCalledWith(0, 1, 1, 1, 5, 8, 0);
      expect([...state.values()]).toEqual([previousRead, previousBuffer, 8, 4, 3, 2]);
      expect(deleteBuffer).not.toHaveBeenCalled();
      ready = true;
      await vi.advanceTimersByTimeAsync(2);
      const tile = await pending;
      expect(tile.storage).toBe('rgba16f-half');
      expect(tile.data).toEqual(new Uint16Array([0x8000, 0x0001, 0x7e01, 0x3c00]));
      expect(deleteBuffer).toHaveBeenCalledOnce(); expect(deleteFramebuffer).toHaveBeenCalledOnce(); expect(deleteSync).toHaveBeenCalledOnce();
      error = true;
      await expect(captureRawTextureTileAsync(gl, texture, 'resource-color', { x: 0, y: 0, width: 1, height: 1 })).rejects.toThrow('exactly');
      expect([...state.values()]).toEqual([previousRead, previousBuffer, 8, 4, 3, 2]);
    } finally { vi.useRealTimers(); }
  });

  it('warms and releases the shared half-packer through rawTextureTileSnapshot exports', () => {
    const deleteProgram = vi.fn();
    const deleteVertexArray = vi.fn();
    const deleteTexture = vi.fn();
    const deleteFramebuffer = vi.fn();
    const gl = {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, LINK_STATUS: 3, RGBA32UI: 4, RGBA_INTEGER: 5, UNSIGNED_INT: 6,
      DRAW_FRAMEBUFFER: 7, DRAW_FRAMEBUFFER_BINDING: 8, FRAMEBUFFER_BINDING: 8, COLOR_ATTACHMENT0: 9,
      FRAMEBUFFER_COMPLETE: 10, TEXTURE_2D: 11, TEXTURE_BINDING_2D: 12, ACTIVE_TEXTURE: 13, TEXTURE0: 14,
      TEXTURE_MIN_FILTER: 15, TEXTURE_MAG_FILTER: 16, TEXTURE_WRAP_S: 17, TEXTURE_WRAP_T: 18,
      NEAREST: 19, CLAMP_TO_EDGE: 20,
      isContextLost: () => false,
      getParameter: (key: number) => (key === 13 ? 14 : null),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      bindFramebuffer: vi.fn(),
      createShader: () => ({}),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      deleteShader: vi.fn(),
      createProgram: () => ({}),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: () => true,
      deleteProgram,
      getUniformLocation: () => ({}),
      createVertexArray: () => ({}),
      deleteVertexArray,
      createTexture: () => ({}),
      deleteTexture,
      texParameteri: vi.fn(),
      texImage2D: vi.fn(),
      createFramebuffer: () => ({}),
      deleteFramebuffer,
      framebufferTexture2D: vi.fn(),
      checkFramebufferStatus: () => 10,
    } as unknown as WebGL2RenderingContext;

    warmHalfPacker(gl);
    releaseCachedTileAtlas(gl);

    expect(deleteProgram).toHaveBeenCalledOnce();
    expect(deleteVertexArray).toHaveBeenCalledOnce();
    expect(deleteTexture).toHaveBeenCalledOnce();
    expect(deleteFramebuffer).toHaveBeenCalledOnce();
  });

  describe('async RGBA8 tile pair readback', () => {
    it('reads mask tiles of both textures through one fenced pack buffer in GL row order', () => {
      const fake = createFakeReadbackGl();
      const before = fake.texture(40, 30, (x, y) => [x, y, 0, 255]);
      const after = fake.texture(40, 30, (x, y) => [x, y, 200, 255]);
      const rects = [{ x: 3, y: 4, width: 5, height: 6 }, { x: 30, y: 20, width: 10, height: 10 }];
      const capture = beginAsyncRawTextureTilePairCapture(fake.gl, before, after, 'resource-mask', rects);
      expect(capture).not.toBeNull();
      expect(fake.livePackBuffers()).toBe(1);
      expect(fake.gl.getParameter(fake.gl.PIXEL_PACK_BUFFER_BINDING)).toBeNull();
      expect(capture!.pollReady()).toBe(true);
      const pair = capture!.finishSync();
      expect(fake.livePackBuffers()).toBe(0);
      for (const [tiles, blue] of [[pair.before, 0], [pair.after, 200]] as const) {
        expect(tiles.map(({ x, y, width, height, glY, storage, role }) => ({ x, y, width, height, glY, storage, role }))).toEqual([
          { x: 3, y: 4, width: 5, height: 6, glY: 30 - 4 - 6, storage: 'rgba8', role: 'resource-mask' },
          { x: 30, y: 20, width: 10, height: 10, glY: 0, storage: 'rgba8', role: 'resource-mask' },
        ]);
        const first = tiles[0]!.data;
        // Row 0 is the tile's lowest GL row, as in the synchronous atlas readback.
        expect(Array.from(first.subarray(0, 4))).toEqual([3, 20, blue, 255]);
        expect(Array.from(first.subarray((5 * 5 + 4) * 4, (5 * 5 + 5) * 4))).toEqual([7, 25, blue, 255]);
      }
    });

    it('releases the pack buffer on cancel', () => {
      const fake = createFakeReadbackGl();
      const texture = fake.texture(8, 8, () => [1, 1, 1, 255]);
      const capture = beginAsyncRawTextureTilePairCapture(fake.gl, texture, texture, 'resource-mask', [{ x: 0, y: 0, width: 8, height: 8 }]);
      expect(fake.livePackBuffers()).toBe(1);
      capture!.cancel();
      expect(fake.livePackBuffers()).toBe(0);
      expect(capture!.finishSync()).toEqual({ before: [], after: [] });
    });
  });
});
