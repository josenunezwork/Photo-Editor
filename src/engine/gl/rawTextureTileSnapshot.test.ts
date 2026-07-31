import { describe, expect, it } from 'vitest';
import { captureRawTextureTiles, filterTileRectsByCoverage, pruneIdenticalRawTextureTilePairs, rawTextureTilesByteLength, rawTileGlY, restoreRawTextureTiles, tileRectsForDirtyRect } from './rawTextureTileSnapshot';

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
