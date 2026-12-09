import { describe, expect, it, vi } from 'vitest';

import {
  assertValidCheckpointTextureSnapshot,
  assertValidRawTextureSnapshot,
  captureCheckpointTextureSnapshot,
  captureCheckpointTextureSnapshotAsync,
  captureRawTextureSnapshot,
  float32BitsToHalfBits,
  RAW_TEXTURE_SNAPSHOT_ORIGIN,
  RAW_TEXTURE_SNAPSHOT_VERSION,
  restoreRawTextureSnapshot,
  type CheckpointTextureSnapshot,
  type RawTextureSnapshot,
} from './rawTextureSnapshot';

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
