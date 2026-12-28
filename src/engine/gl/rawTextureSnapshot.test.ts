import { describe, expect, it, vi } from 'vitest';

import {
  assertValidRawTextureSnapshot,
  captureRawTextureSnapshot,
  captureRawTextureSnapshotAsync,
  checkedRawTextureSnapshotByteLength,
  MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  RAW_TEXTURE_SNAPSHOT_ORIGIN,
  RAW_TEXTURE_SNAPSHOT_VERSION,
  restoreRawTextureSnapshot,
  validateRawSnapshotByteLimit,
  type RawTextureSnapshot,
} from './rawTextureSnapshot';

interface MockGlState {
  activeTexture: number;
  boundFramebuffer: WebGLFramebuffer | null;
  boundReadFramebuffer: WebGLFramebuffer | null;
  boundTexture: WebGLTexture | null;
  deletedFramebuffers: WebGLFramebuffer[];
  readType: number | null;
  packAlignment: number;
  unpackAlignment: number;
  viewport: [number, number, number, number];
}

function mockGl(readValues: readonly number[] = []): {
  gl: WebGL2RenderingContext;
  state: MockGlState;
} {
  const constants = {
    ACTIVE_TEXTURE: 0x84e0,
    COLOR_ATTACHMENT0: 0x8ce0,
    FLOAT: 0x1406,
    HALF_FLOAT: 0x140b,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9,
    READ_FRAMEBUFFER_BINDING: 0x8caa, DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    NO_ERROR: 0,
    PACK_ALIGNMENT: 0x0d05,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    RED: 0x1903,
    R16F: 0x822d,
    R8: 0x8229,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    UNPACK_ALIGNMENT: 0x0cf5,
    UNSIGNED_BYTE: 0x1401,
    VIEWPORT: 0x0ba2,
  };
  const previousFramebuffer = { label: 'previous-fbo' } as unknown as WebGLFramebuffer;
  const previousTexture = { label: 'previous-texture' } as unknown as WebGLTexture;
  const state: MockGlState = {
    activeTexture: constants.TEXTURE0 + 3,
    boundFramebuffer: previousFramebuffer,
    boundReadFramebuffer: previousFramebuffer,
    boundTexture: previousTexture,
    deletedFramebuffers: [],
    readType: null,
    packAlignment: 4,
    unpackAlignment: 4,
    viewport: [4, 5, 640, 480],
  };
  const gl = {
    ...constants,
    activeTexture: vi.fn((unit: number) => {
      state.activeTexture = unit;
    }),
    bindFramebuffer: vi.fn((target: number, framebuffer: WebGLFramebuffer | null) => {
      if (target !== constants.DRAW_FRAMEBUFFER) state.boundReadFramebuffer = framebuffer;
      if (target !== constants.READ_FRAMEBUFFER) state.boundFramebuffer = framebuffer;
    }),
    bindTexture: vi.fn((_target: number, texture: WebGLTexture | null) => {
      state.boundTexture = texture;
    }),
    checkFramebufferStatus: vi.fn(() => constants.FRAMEBUFFER_COMPLETE),
    createFramebuffer: vi.fn(() => ({ label: 'capture-fbo' }) as unknown as WebGLFramebuffer),
    deleteFramebuffer: vi.fn((framebuffer: WebGLFramebuffer) => {
      state.deletedFramebuffers.push(framebuffer);
    }),
    framebufferTexture2D: vi.fn(),
    getError: vi.fn(() => constants.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === constants.ACTIVE_TEXTURE) return state.activeTexture;
      if (parameter === constants.FRAMEBUFFER_BINDING) return state.boundFramebuffer;
      if (parameter === constants.READ_FRAMEBUFFER_BINDING) return state.boundReadFramebuffer;
      if (parameter === constants.TEXTURE_BINDING_2D) return state.boundTexture;
      if (parameter === constants.VIEWPORT) return new Int32Array(state.viewport);
      if (parameter === constants.PACK_ALIGNMENT) return state.packAlignment;
      if (parameter === constants.UNPACK_ALIGNMENT) return state.unpackAlignment;
      return null;
    }),
    isContextLost: vi.fn(() => false),
    readPixels: vi.fn((
      _x: number,
      _y: number,
      _width: number,
      _height: number,
      _format: number,
      type: number,
      destination: Float32Array | Uint16Array | Uint8Array,
    ) => {
      state.readType = type;
      destination.set(readValues);
    }),
    pixelStorei: vi.fn((parameter: number, value: number) => {
      if (parameter === constants.PACK_ALIGNMENT) state.packAlignment = value;
      if (parameter === constants.UNPACK_ALIGNMENT) state.unpackAlignment = value;
    }),
    viewport: vi.fn((x: number, y: number, width: number, height: number) => {
      state.viewport = [x, y, width, height];
    }),
  } as unknown as WebGL2RenderingContext;

  return { gl, state };
}

function texture(
  gl: WebGL2RenderingContext,
  internalFormat: number,
  width: number,
  height: number,
) {
  return {
    handle: { label: 'source-texture' } as unknown as WebGLTexture,
    width,
    height,
    internalFormat,
    format: gl.RGBA,
    type: internalFormat === gl.RGBA16F ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
  };
}

describe('raw GPU texture snapshots', () => {
  it('bounds CPU allocation by carrier size before readback', () => {
    expect(checkedRawTextureSnapshotByteLength(2, 3, 'rgba8')).toBe(24);
    expect(checkedRawTextureSnapshotByteLength(2, 3, 'rgba16f-float32')).toBe(96);
    expect(() => checkedRawTextureSnapshotByteLength(4096, 4096, 'rgba16f-float32', 1024)).toThrow(
      /configured limit/,
    );
    expect(() => validateRawSnapshotByteLimit(MAX_RAW_TEXTURE_SNAPSHOT_BYTES + 1)).toThrow(
      /engine ceiling/,
    );
  });

  it('captures RGBA16F directly into Float32 without conversion or a row flip', () => {
    const values = [-0.5, 0, 1, 2, 0.25, 0.5, 0.75, 1];
    const { gl, state } = mockGl(values);
    const snapshot = captureRawTextureSnapshot(
      gl,
      texture(gl, gl.RGBA16F, 1, 2),
      'resource-color',
      1024,
    );

    expect(snapshot.storage).toBe('rgba16f-float32');
    expect(snapshot.data).toBeInstanceOf(Float32Array);
    expect(Array.from(snapshot.data)).toEqual(values);
    expect(snapshot.origin).toBe(RAW_TEXTURE_SNAPSHOT_ORIGIN);
    expect(state.readType).toBe(gl.FLOAT);
    expect(state.viewport).toEqual([4, 5, 640, 480]);
    const framebufferCalls = (gl.bindFramebuffer as ReturnType<typeof vi.fn>).mock.calls;
    expect(framebufferCalls[framebufferCalls.length - 1]?.[1]).not.toBeNull();
    expect(state.deletedFramebuffers).toHaveLength(1);
  });

  it('captures mask coverage as exact RGBA8 bytes', () => {
    const values = [0, 0, 0, 255, 127, 127, 127, 255];
    const { gl, state } = mockGl(values);
    const snapshot = captureRawTextureSnapshot(
      gl,
      texture(gl, gl.RGBA8, 2, 1),
      'resource-mask',
      1024,
    );

    expect(snapshot.storage).toBe('rgba8');
    expect(snapshot.data).toBeInstanceOf(Uint8Array);
    expect(Array.from(snapshot.data)).toEqual(values);
    expect(state.readType).toBe(gl.UNSIGNED_BYTE);
  });

  it('captures a float selection as exact single-channel R16F half-float bits', () => {
    const values = [0x0000, 0x3000, 0x3400, 0x3800, 0x3a00, 0x3c00];
    const { gl, state } = mockGl(values);
    const selection = {
      ...texture(gl, gl.R16F, 3, 2),
      format: gl.RED,
      type: gl.HALF_FLOAT,
    };
    const snapshot = captureRawTextureSnapshot(gl, selection, 'selection-mask', 1024);
    expect(snapshot.storage).toBe('r16f-half');
    expect(snapshot.data).toBeInstanceOf(Uint16Array);
    expect(Array.from(snapshot.data)).toEqual(values);
    expect(state.readType).toBe(gl.HALF_FLOAT);
    expect(state.packAlignment).toBe(4);
    expect(gl.pixelStorei).toHaveBeenCalledWith(gl.PACK_ALIGNMENT, 1);

    const uploadPixels = vi.fn();
    restoreRawTextureSnapshot(gl, { width: 3, height: 2, internalFormat: gl.R16F, uploadPixels }, snapshot, 'selection-mask', 1024);
    expect(uploadPixels).toHaveBeenCalledWith(snapshot.data, gl.RED, gl.HALF_FLOAT);
    expect(state.unpackAlignment).toBe(4);
    expect(gl.pixelStorei).toHaveBeenCalledWith(gl.UNPACK_ALIGNMENT, 1);
  });

  it('uses and restores byte alignment for odd-width R8 transfers', () => {
    const { gl, state } = mockGl([0, 127, 255]);
    const selection = { ...texture(gl, gl.R8, 3, 1), format: gl.RED };
    const snapshot = captureRawTextureSnapshot(gl, selection, 'selection-mask', 1024);
    expect(snapshot.storage).toBe('r8');
    expect(state.packAlignment).toBe(4);
    expect(gl.pixelStorei).toHaveBeenCalledWith(gl.PACK_ALIGNMENT, 1);
    expect(gl.pixelStorei).toHaveBeenLastCalledWith(gl.PACK_ALIGNMENT, 4);

    const uploadPixels = vi.fn();
    restoreRawTextureSnapshot(gl, { width: 3, height: 1, internalFormat: gl.R8, uploadPixels }, snapshot, 'selection-mask', 1024);
    expect(uploadPixels).toHaveBeenCalledWith(snapshot.data, gl.RED, gl.UNSIGNED_BYTE);
    expect(state.unpackAlignment).toBe(4);
    expect(gl.pixelStorei).toHaveBeenCalledWith(gl.UNPACK_ALIGNMENT, 1);
  });

  it('restores the same native carrier and preserves the captured row order', () => {
    const { gl, state } = mockGl();
    const data = new Float32Array([-1, 0, 1, 4, 0.125, 0.25, 0.5, 1]);
    const snapshot: RawTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 1,
      height: 2,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-float32',
      data,
    };
    const uploadPixels = vi.fn();

    restoreRawTextureSnapshot(
      gl,
      { width: 1, height: 2, internalFormat: gl.RGBA16F, uploadPixels },
      snapshot,
      'resource-color',
      1024,
    );

    expect(uploadPixels).toHaveBeenCalledWith(data, gl.RGBA, gl.FLOAT);
    expect(state.activeTexture).toBe(gl.TEXTURE0 + 3);
    expect(state.boundTexture).not.toBeNull();
  });

  it('rejects malformed, role-confused, and cross-precision restores', () => {
    const { gl } = mockGl();
    const malformed = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-mask',
      width: 1,
      height: 1,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba8',
      data: new Uint8Array(3),
    } satisfies RawTextureSnapshot;

    expect(() => assertValidRawTextureSnapshot(malformed)).toThrow(/data length/);

    const bytes: RawTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 1,
      height: 1,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba8',
      data: new Uint8Array(4),
    };

    expect(() => restoreRawTextureSnapshot(
      gl,
      { width: 1, height: 1, internalFormat: gl.RGBA16F, uploadPixels: vi.fn() },
      bytes,
      'resource-color',
      1024,
    )).toThrow(/lossy restore/);
    expect(() => assertValidRawTextureSnapshot(bytes, 'resource-mask')).toThrow(/role/);
  });

  function stripedCapture(witness = true) {
    const { gl, state } = mockGl();
    const pboGl = Object.assign(gl, {
      PIXEL_PACK_BUFFER: 0x88eb, PIXEL_PACK_BUFFER_BINDING: 0x88ef,
      PACK_ROW_LENGTH: 0x0d02, PACK_SKIP_ROWS: 0x0d03, PACK_SKIP_PIXELS: 0x0d04,
      STREAM_READ: 0x88e1, SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
      ALREADY_SIGNALED: 0x911a, CONDITION_SATISFIED: 0x911c, WAIT_FAILED: 0x911d,
      createBuffer: vi.fn(() => ({} as WebGLBuffer)), bindBuffer: vi.fn(), bufferData: vi.fn(),
      deleteBuffer: vi.fn(), fenceSync: vi.fn(() => ({} as WebGLSync)),
      clientWaitSync: vi.fn(() => 0x911a), deleteSync: vi.fn(), flush: vi.fn(),
      readPixels: vi.fn(), getBufferSubData: vi.fn((_target: number, _offset: number, dst: Uint8Array) => dst.fill(17)),
    });
    const source = { handle: {} as WebGLTexture, width: 2048, height: 1025, internalFormat: gl.RGBA8,
      format: gl.RGBA, type: gl.UNSIGNED_BYTE, ...(witness ? { storageMutationGeneration: 1 } : {}) };
    return { gl: pboGl, state, source };
  }

  it('checks each recovery strip before yielding and restores live GL state across submission slices', async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now'); let time = 0; clock.mockImplementation(() => time += 5);
    try {
      const { gl, state, source } = stripedCapture();
      const originalFramebuffer = state.boundFramebuffer;
      const capture = captureRawTextureSnapshotAsync(gl, source, 'resource-color');
      expect(gl.readPixels).toHaveBeenCalledTimes(1);
      expect(gl.getError).toHaveBeenCalledTimes(2);
      expect(state.boundFramebuffer).toBe(originalFramebuffer);
      expect(state.packAlignment).toBe(4);
      expect(state.viewport).toEqual([4, 5, 640, 480]);
      const otherFramebuffer = {} as WebGLFramebuffer;
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, otherFramebuffer);
      const otherReadFramebuffer = {} as WebGLFramebuffer;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, otherReadFramebuffer);
      gl.viewport(7, 8, 9, 10);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 8);
      await vi.runAllTimersAsync();
      const result = await capture;
      expect(gl.readPixels).toHaveBeenCalledTimes(2);
      expect(result.data.every(value => value === 17)).toBe(true);
      expect(state.boundFramebuffer).toBe(otherFramebuffer);
      expect(state.boundReadFramebuffer).toBe(otherReadFramebuffer);
      expect(state.packAlignment).toBe(8);
      expect(state.viewport).toEqual([7, 8, 9, 10]);
      expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
      expect(gl.deleteSync).toHaveBeenCalledTimes(vi.mocked(gl.fenceSync).mock.calls.length);
    } finally { clock.mockRestore(); vi.useRealTimers(); }
  });

  it.each(['mutation', 'abort', 'context'] as const)('refuses recovery when %s invalidates a submission yield', async invalidation => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now'); let time = 0; clock.mockImplementation(() => time += 5);
    try {
      const { gl, source } = stripedCapture();
      const abort = new AbortController();
      const capture = captureRawTextureSnapshotAsync(gl, source, 'resource-color', undefined, abort.signal);
      const refusal = expect(capture).rejects.toThrow(/invalidated during strip submission/);
      if (invalidation === 'mutation') source.storageMutationGeneration = 2;
      if (invalidation === 'abort') abort.abort();
      if (invalidation === 'context') vi.mocked(gl.isContextLost).mockReturnValue(true);
      await vi.runAllTimersAsync(); await refusal;
      expect(gl.readPixels).toHaveBeenCalledTimes(1);
      expect(gl.deleteBuffer).toHaveBeenCalledTimes(1);
      expect(gl.fenceSync).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); vi.useRealTimers(); }
  });

  it('submits atomically without a texture mutation witness', async () => {
    const { gl, source } = stripedCapture(false);
    const capture = captureRawTextureSnapshotAsync(gl, source, 'resource-color');
    expect(gl.readPixels).toHaveBeenCalledTimes(2);
    await capture;
  });

  it('refuses a strip submission error before yielding or copying recovery data', async () => {
    const { gl, source } = stripedCapture();
    let failed = false;
    vi.mocked(gl.readPixels).mockImplementation(() => { failed = true; });
    vi.mocked(gl.getError).mockImplementation(() => failed ? 0x0502 : gl.NO_ERROR);
    await expect(captureRawTextureSnapshotAsync(gl, source, 'resource-color')).rejects.toThrow(/Submitting async raw texture capture strip/);
    expect(gl.readPixels).toHaveBeenCalledTimes(1);
    expect(gl.fenceSync).not.toHaveBeenCalled();
    expect(gl.getBufferSubData).not.toHaveBeenCalled();
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1);
  });

  it('captures RGBA16F asynchronously via PBO + fenceSync and rejects mid-flight texture mutations', async () => {
    const values = new Float32Array([0.1, 0.2, 0.3, 1, 0.4, 0.5, 0.6, 1]);
    const { gl } = mockGl();
    const pboGl = Object.assign(gl, {
      PIXEL_PACK_BUFFER: 0x88eb,
      PIXEL_PACK_BUFFER_BINDING: 0x88ef,
      PACK_ROW_LENGTH: 0x0d02,
      PACK_SKIP_ROWS: 0x0d03,
      PACK_SKIP_PIXELS: 0x0d04,
      STREAM_READ: 0x88e1,
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
      ALREADY_SIGNALED: 0x911a,
      CONDITION_SATISFIED: 0x911c,
      WAIT_FAILED: 0x911d,
      createBuffer: vi.fn(() => ({ id: 'pbo' }) as unknown as WebGLBuffer),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      fenceSync: vi.fn(() => ({ id: 'sync' }) as unknown as WebGLSync),
      clientWaitSync: vi.fn(() => 0x911a),
      deleteSync: vi.fn(),
      flush: vi.fn(),
      readPixels: vi.fn(),
      getBufferSubData: vi.fn((_target: number, _offset: number, dst: Float32Array) => {
        dst.set(values);
      }),
    });

    let generation = 1;
    const sourceTex = {
      handle: { label: 'tex' } as unknown as WebGLTexture,
      width: 1,
      height: 2,
      internalFormat: gl.RGBA16F,
      format: gl.RGBA,
      type: gl.FLOAT,
      get storageMutationGeneration() {
        return generation;
      },
    };

    const snapshot = await captureRawTextureSnapshotAsync(pboGl, sourceTex, 'resource-color', 1024);
    expect(snapshot.storage).toBe('rgba16f-float32');
    expect(Array.from(snapshot.data)).toEqual(Array.from(values));
    expect(pboGl.readPixels).toHaveBeenCalledWith(0, 0, 1, 2, gl.RGBA, gl.FLOAT, 0);
    expect(pboGl.deleteBuffer).toHaveBeenCalledTimes(1);
    expect(pboGl.deleteSync).toHaveBeenCalledTimes(pboGl.fenceSync.mock.calls.length);

    pboGl.clientWaitSync = vi.fn(() => {
      generation += 1;
      return 0x911a;
    });
    await expect(captureRawTextureSnapshotAsync(pboGl, sourceTex, 'resource-color', 1024)).rejects.toThrow(/invalidated/);
  });
});
