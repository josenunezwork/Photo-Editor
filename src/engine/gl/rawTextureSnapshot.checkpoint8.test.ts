import { describe, expect, it, vi } from 'vitest';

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
