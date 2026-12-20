import { describe, expect, it, vi } from 'vitest';
import { createFakeReadbackGl } from '@/test/fakeReadbackGl';

import { beginAsyncRawTextureTilePairCapture, captureRawTextureTileAsync, captureRawTextureTiles, filterTileRectsByCoverage, pruneIdenticalRawTextureTilePairs, rawTextureTilesByteLength, rawTileGlY, releaseCachedTileAtlas, restoreRawTextureTiles, tileRectsForDirtyRect, warmHalfPacker } from './rawTextureTileSnapshot';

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
