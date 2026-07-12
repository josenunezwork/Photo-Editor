import { describe, expect, it, vi } from 'vitest';

import {
  assertValidRawTextureSnapshot,
  captureRawTextureSnapshot,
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
  boundTexture: WebGLTexture | null;
  deletedFramebuffers: WebGLFramebuffer[];
  readType: number | null;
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
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    NO_ERROR: 0,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    UNSIGNED_BYTE: 0x1401,
    VIEWPORT: 0x0ba2,
  };
  const previousFramebuffer = { label: 'previous-fbo' } as unknown as WebGLFramebuffer;
  const previousTexture = { label: 'previous-texture' } as unknown as WebGLTexture;
  const state: MockGlState = {
    activeTexture: constants.TEXTURE0 + 3,
    boundFramebuffer: previousFramebuffer,
    boundTexture: previousTexture,
    deletedFramebuffers: [],
    readType: null,
    viewport: [4, 5, 640, 480],
  };
  const gl = {
    ...constants,
    activeTexture: vi.fn((unit: number) => {
      state.activeTexture = unit;
    }),
    bindFramebuffer: vi.fn((_target: number, framebuffer: WebGLFramebuffer | null) => {
      state.boundFramebuffer = framebuffer;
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
      if (parameter === constants.TEXTURE_BINDING_2D) return state.boundTexture;
      if (parameter === constants.VIEWPORT) return new Int32Array(state.viewport);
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
      destination: Float32Array | Uint8Array,
    ) => {
      state.readType = type;
      destination.set(readValues);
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
});
