import { describe, expect, it, vi } from 'vitest';

import { Compositor } from './Compositor';
import { GpuPaintEvaluator } from './gpuPaint';
import {
  captureRawTextureTilePair,
  captureRawTextureTiles,
  mergeContiguousTileRects,
  rawTextureTilesByteLength,
  rawTextureTilesEqual,
  restoreRawTextureTiles,
} from './gl/rawTextureTileSnapshot';
import type { Texture } from './gl/texture';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createAdjustmentLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { blitLazyBackupTileRuns, createLazyBackupEntry, forEachLazyBackupTile } from './Compositor.lazyBackupTiles';
import type { Framebuffer } from './gl/framebuffer';
import { createAdjustmentNode } from './ops/registry';

describe('Compositor 48 MP stroke backup & revision guards', () => {
  it('keeps cachedComposite valid when staging and disposing non-rendered backup resources', () => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
    const doc = createDocument({ name: '48MP', width: 8000, height: 6000, layers: [layer] });
    const invalidate = vi.fn();
    const markLayerStale = vi.fn();
    const dispose = vi.fn();

    const compositor = Object.create(Compositor.prototype) as Record<string, unknown> & {
      bumpLayerSourceRevision: (layerId: string) => void;
      disposeLayerResource: (layerId: string) => void;
    };
    compositor.cachedLayers = doc.layers;
    compositor.sourceRevisions = new Map<string, number>();
    compositor.ops = { markLayerStale, invalidateLayer: vi.fn() };
    compositor.resources = { dispose };
    compositor.invalidate = invalidate;

    compositor.bumpLayerSourceRevision('paint-backup-1');
    compositor.disposeLayerResource('paint-backup-1');
    expect(invalidate).not.toHaveBeenCalled();

    compositor.bumpLayerSourceRevision('photo');
    expect(invalidate).toHaveBeenCalledTimes(1);

    compositor.disposeLayerResource('photo');
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('measures a layer put aside with its tab by its last box instead of throwing', () => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 60, height: 40 });
    let paged = false;
    const readVisibleBounds = vi.fn(() => [10, 5, 30, 25]);
    const sourceRevisions = new Map([['photo', 3]]);
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      disposed: false, pixelBounds: new Map(), sourceRevisions, layerStyles: { readVisibleBounds },
      isContextLost: () => false, withGlState: (run: () => unknown) => run(), withScissorDisabled: (run: () => unknown) => run(),
      gl: { NO_ERROR: 0, getError: () => 0 },
      resources: {
        isLayerResourcePaged: () => paged,
        getTexture: () => { if (paged) throw new Error('Load the local photo page before reading its pixels.'); return { width: 60, height: 40, storageMutationGeneration: 1 }; },
      },
    }) as unknown as Compositor;
    const box = { x: 10, y: 15, w: 20, h: 20 };
    expect(compositor.readLayerPixelBounds(layer)).toEqual(box);
    paged = true;
    expect(compositor.readLayerPixelBounds(layer)).toEqual(box);
    expect(compositor.readLayerAlphaNear(layer, { x: 12, y: 16 }, 1)).toBeNull();
    // A box measured before the pixels last changed is not an answer for them.
    sourceRevisions.set('photo', 4);
    expect(compositor.readLayerPixelBounds(layer)).toBeNull();
    expect(readVisibleBounds).toHaveBeenCalledTimes(1);
  });

  it('adopts a revision bump only when layer graph, selection, and dimensions are unchanged', () => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
    const doc = createDocument({ name: '48MP', width: 8000, height: 6000, layers: [layer] });
    const compositor = Object.create(Compositor.prototype) as Record<string, unknown> & {
      adoptCachedCompositeRevision: (document: typeof doc) => void;
      cachedRevision: number;
    };
    compositor.cachedComposite = {};
    compositor.cachedDocumentId = doc.id;
    compositor.cachedLayers = doc.layers;
    compositor.cachedSelection = doc.selection;
    compositor.cachedRevision = doc.revision;
    compositor.cachedWidth = doc.width;
    compositor.cachedHeight = doc.height;

    const bumped = { ...doc, revision: doc.revision + 1 };
    compositor.adoptCachedCompositeRevision(bumped);
    expect(compositor.cachedRevision).toBe(doc.revision + 1);

    const selectionChanged = {
      ...doc,
      selection: createFullSelection(doc.width, doc.height),
      revision: doc.revision + 2,
    };
    compositor.adoptCachedCompositeRevision(selectionChanged);
    expect(compositor.cachedRevision).toBe(doc.revision + 1);

    const layerChanged = {
      ...doc,
      layers: [...doc.layers],
      revision: doc.revision + 3,
    };
    compositor.adoptCachedCompositeRevision(layerChanged);
    expect(compositor.cachedRevision).toBe(doc.revision + 1);
  });

  it('verifies 48 MP native texture copies via GPU bit-exact matcher without hitting the 512 MiB CPU cap', () => {
    const verifyTexturesMatchBitExact = vi.fn((a: Texture, b: Texture) => a.handle === b.handle);
    const compositor = Object.create(Compositor.prototype) as Record<string, unknown> & {
      textureStorageMatches: (source: Texture, destination: Texture) => boolean;
    };
    compositor.readback = { verifyTexturesMatchBitExact };

    const handleA = {} as WebGLTexture;
    const handleB = {} as WebGLTexture;
    const texA = { width: 8000, height: 6000, internalFormat: 0x881a, format: 0x1908, type: 0x140b, handle: handleA } as Texture;
    const texSame = { ...texA, handle: handleA } as Texture;
    const texDiff = { ...texA, handle: handleB } as Texture;

    expect(compositor.textureStorageMatches(texA, texSame)).toBe(true);
    expect(compositor.textureStorageMatches(texA, texDiff)).toBe(false);
    expect(verifyTexturesMatchBitExact).toHaveBeenCalledTimes(2);
  });

  it('stages interactive layer backups on GPU without synchronous readback and cleans up on error', () => {
    const copyTexture = vi.fn();
    const flush = vi.fn();
    const bumpLayerSourceRevision = vi.fn();
    const disposeLayerResource = vi.fn();
    const sourceTex = { width: 8000, height: 6000 } as Texture;
    const destTex = { width: 8000, height: 6000 } as Texture;
    const textures = new Map<string, Texture>([['photo', sourceTex]]);

    const compositor = Object.create(Compositor.prototype) as Record<string, unknown> & {
      stageLayerBackup: (sourceId: string, targetId: string) => boolean;
    };
    compositor.gl = { flush };
    compositor.resources = {
      getTexture: (id: string) => textures.get(id) ?? null,
      createLayerTexture: (id: string) => {
        textures.set(id, destTex);
        return destTex;
      },
    };
    compositor.copyTexture = copyTexture;
    compositor.bumpLayerSourceRevision = bumpLayerSourceRevision;
    compositor.disposeLayerResource = disposeLayerResource;

    expect(compositor.stageLayerBackup('photo', 'paint-backup-1')).toBe(true);
    expect(copyTexture).toHaveBeenCalledExactlyOnceWith(sourceTex, destTex);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(bumpLayerSourceRevision).toHaveBeenCalledExactlyOnceWith('paint-backup-1');
    expect(disposeLayerResource).not.toHaveBeenCalled();

    copyTexture.mockImplementationOnce(() => {
      throw new Error('gl-fault');
    });
    expect(compositor.stageLayerBackup('photo', 'paint-backup-2')).toBe(false);
    expect(disposeLayerResource).toHaveBeenCalledExactlyOnceWith('paint-backup-2');
  });
});

describe('checked copy rollback storage', () => {
  function harness() {
    const formats = { internalFormat: 0x881a, format: 0x1908, type: 0x140b };
    const pooled = { id: 'pooled', setFilter: vi.fn() };
    const lease = { texture: pooled };
    const pool = { acquire: vi.fn(() => lease), release: vi.fn() };
    const createTexture = vi.fn(() => ({}));
    const deleteTexture = vi.fn();
    const copyTexture = vi.fn();
    const matches = vi.fn(() => true);
    const compositor = Object.assign(Object.create(Compositor.prototype), {
      gl: { createTexture, deleteTexture, bindTexture: vi.fn(), activeTexture: vi.fn(), texParameteri: vi.fn(), texImage2D: vi.fn() },
      formats, pool, copyTexture, textureStorageMatches: matches,
    }) as { copyTextureChecked: (source: Texture, destination: Texture) => boolean };
    const texture = (type: number, internalFormat: number) => ({ width: 60, height: 40, format: 0x1908, type, internalFormat }) as Texture;
    return {
      compositor, copyTexture, createTexture, deleteTexture, lease, matches, pool, pooled,
      photo: () => texture(formats.type, formats.internalFormat), rgba8: () => texture(0x1401, 0x8058),
    };
  }

  it('borrows a pooled target for photo pixels and returns it on success, mismatch and failure', () => {
    const h = harness();
    const source = h.photo(), destination = h.photo();
    expect(h.compositor.copyTextureChecked(source, destination)).toBe(true);
    expect(h.copyTexture.mock.calls).toEqual([[destination, h.pooled], [source, destination]]);

    h.copyTexture.mockClear();
    h.matches.mockReturnValueOnce(false);
    expect(h.compositor.copyTextureChecked(source, destination)).toBe(false);
    expect(h.copyTexture.mock.calls.at(-1)).toEqual([h.pooled, destination]);

    h.copyTexture.mockClear();
    h.copyTexture.mockImplementationOnce(() => undefined).mockImplementationOnce(() => { throw new Error('gl'); });
    expect(() => h.compositor.copyTextureChecked(source, destination)).toThrow('gl');
    expect(h.copyTexture.mock.calls.at(-1)).toEqual([h.pooled, destination]);

    expect(h.pool.acquire.mock.calls).toEqual([[60, 40], [60, 40], [60, 40]]);
    expect(h.pool.release.mock.calls).toEqual([[h.lease], [h.lease], [h.lease]]);
    expect(h.createTexture).not.toHaveBeenCalled();
  });

  it('never writes the rollback over the layer when saving the layer itself failed', () => {
    const h = harness();
    h.copyTexture.mockImplementationOnce(() => { throw new Error('stale gl error'); });
    expect(() => h.compositor.copyTextureChecked(h.photo(), h.photo())).toThrow('stale gl error');
    expect(h.copyTexture).toHaveBeenCalledOnce();
    expect(h.pool.release).toHaveBeenCalledOnce();
  });

  it('keeps an unpooled rollback for storage the pool does not hold', () => {
    const h = harness();
    expect(h.compositor.copyTextureChecked(h.rgba8(), h.rgba8())).toBe(true);
    expect(h.pool.acquire).not.toHaveBeenCalled();
    expect(h.createTexture).toHaveBeenCalledOnce();
    expect(h.deleteTexture).toHaveBeenCalledOnce();
  });
});

describe('coalesced multi-tile history readback', () => {
  it('coalesces contiguous zero-waste tile runs into one readPixels call and preserves exact per-tile rows', () => {
    const reads: Array<{ x: number; y: number; w: number; h: number }> = [];
    const width = 8;
    const height = 8;
    const gl = {
      RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
      FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
      PACK_ALIGNMENT: 15,
      createFramebuffer: () => ({}),
      deleteFramebuffer: () => undefined,
      bindFramebuffer: () => undefined,
      framebufferTexture2D: () => undefined,
      checkFramebufferStatus: () => 14,
      getParameter: () => 4,
      pixelStorei: () => undefined,
      readPixels: (rx: number, ry: number, rw: number, rh: number, _format: number, _type: number, out: Uint8Array) => {
        reads.push({ x: rx, y: ry, w: rw, h: rh });
        for (let row = 0; row < rh; row += 1) {
          for (let col = 0; col < rw; col += 1) {
            const offset = (row * rw + col) * 4;
            out[offset] = rx + col;
            out[offset + 1] = ry + row;
            out[offset + 2] = 42;
            out[offset + 3] = 255;
          }
        }
      },
    } as unknown as WebGL2RenderingContext;
    const texture = { width, height, internalFormat: 2, format: 5, type: 9, handle: {}, uploadSubPixels: () => undefined } as never;

    const rects = [
      { x: 2, y: 1, width: 2, height: 2 },
      { x: 4, y: 1, width: 2, height: 2 },
      { x: 2, y: 3, width: 2, height: 2 },
      { x: 4, y: 3, width: 2, height: 2 },
    ];
    const coalesced = captureRawTextureTiles(gl, texture, 'resource-color', rects);
    expect(reads).toEqual([{ x: 2, y: 3, w: 4, h: 4 }]);

    const individual = rects.map((rect) => captureRawTextureTiles(gl, texture, 'resource-color', [rect])[0]!);
    expect(rawTextureTilesEqual(coalesced, individual)).toBe(true);
  });

  it('packs sparse diagonal tiles into a compact GPU atlas with one readPixels call when blitFramebuffer is available', () => {
    const reads: Array<{ x: number; y: number; w: number; h: number }> = [];
    const blits: Array<[number, number, number, number, number, number, number, number]> = [];
    const width = 16;
    const height = 16;
    const atlasPixels = new Uint8Array(64 * 64 * 4);
    let atlasW = 0;
    let scissorOn = true;

    const sourcePixel = (x: number, glY: number): [number, number, number, number] => [
      x * 7 + 3,
      glY * 11 + 5,
      (x + glY) & 0xff,
      255,
    ];

    const gl = {
      RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
      FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
      PACK_ALIGNMENT: 15, READ_FRAMEBUFFER: 20, DRAW_FRAMEBUFFER: 21, COLOR_BUFFER_BIT: 22, NEAREST: 23,
      CLAMP_TO_EDGE: 24, SCISSOR_TEST: 25, ACTIVE_TEXTURE: 26, TEXTURE0: 27, TEXTURE_BINDING_2D: 28,
      MAX_TEXTURE_SIZE: 29,
      createFramebuffer: () => ({}),
      deleteFramebuffer: () => undefined,
      createTexture: () => ({}),
      deleteTexture: () => undefined,
      bindFramebuffer: () => undefined,
      bindTexture: () => undefined,
      activeTexture: () => undefined,
      texParameteri: () => undefined,
      texImage2D: (_target: number, _level: number, _ifmt: number, w: number) => {
        atlasW = w;
      },
      framebufferTexture2D: () => undefined,
      checkFramebufferStatus: () => 14,
      isEnabled: (cap: number) => (cap === 25 ? scissorOn : false),
      disable: (cap: number) => {
        if (cap === 25) scissorOn = false;
      },
      enable: (cap: number) => {
        if (cap === 25) scissorOn = true;
      },
      getParameter: (key: number) => (key === 29 ? 4096 : key === 26 ? 27 : 4),
      pixelStorei: () => undefined,
      blitFramebuffer: (
        sx0: number, sy0: number, sx1: number, sy1: number,
        dx0: number, dy0: number, dx1: number, dy1: number,
      ) => {
        expect(scissorOn).toBe(false);
        blits.push([sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1]);
        const w = sx1 - sx0;
        const h = sy1 - sy0;
        for (let row = 0; row < h; row += 1) {
          for (let col = 0; col < w; col += 1) {
            const [r, g, b, a] = sourcePixel(sx0 + col, sy0 + row);
            const dst = ((dy0 + row) * atlasW + (dx0 + col)) * 4;
            atlasPixels[dst] = r;
            atlasPixels[dst + 1] = g;
            atlasPixels[dst + 2] = b;
            atlasPixels[dst + 3] = a;
          }
        }
      },
      readPixels: (rx: number, ry: number, rw: number, rh: number, _format: number, _type: number, out: Uint8Array) => {
        reads.push({ x: rx, y: ry, w: rw, h: rh });
        if (blits.length > 0 && rx === 0 && ry === 0) {
          out.set(atlasPixels.subarray(0, rw * rh * 4));
          return;
        }
        for (let row = 0; row < rh; row += 1) {
          for (let col = 0; col < rw; col += 1) {
            const [r, g, b, a] = sourcePixel(rx + col, ry + row);
            const offset = (row * rw + col) * 4;
            out[offset] = r;
            out[offset + 1] = g;
            out[offset + 2] = b;
            out[offset + 3] = a;
          }
        }
      },
    } as unknown as WebGL2RenderingContext;
    const texture = { width, height, internalFormat: 2, format: 5, type: 9, handle: {}, uploadSubPixels: () => undefined } as never;

    const diagonalRects = [
      { x: 0, y: 0, width: 2, height: 2 },
      { x: 6, y: 6, width: 2, height: 2 },
      { x: 12, y: 12, width: 2, height: 2 },
    ];
    const packed = captureRawTextureTiles(gl, texture, 'resource-color', diagonalRects);
    expect(blits).toHaveLength(3);
    expect(reads).toEqual([{ x: 0, y: 0, w: 4, h: 4 }]);
    expect(scissorOn).toBe(true);

    blits.length = 0;
    const individual = diagonalRects.map((rect) => captureRawTextureTiles(gl, texture, 'resource-color', [rect])[0]!);
    expect(rawTextureTilesEqual(packed, individual)).toBe(true);

    reads.length = 0;
    blits.length = 0;
    const pair = captureRawTextureTilePair(gl, texture, texture, 'resource-color', diagonalRects);
    expect(blits).toHaveLength(6);
    expect(reads).toEqual([{ x: 0, y: 0, w: 4, h: 8 }]);
    expect(rawTextureTilesEqual(pair.before, individual)).toBe(true);
    expect(rawTextureTilesEqual(pair.after, individual)).toBe(true);
  });

  it('captures and restores native rgba16f-half tiles when preferHalfFloat is enabled and supported', () => {
    const readTypes: number[] = [];
    const uploadTypes: number[] = [];
    const gl = {
      RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
      FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
      PACK_ALIGNMENT: 15, UNPACK_ALIGNMENT: 16, ACTIVE_TEXTURE: 17, TEXTURE_BINDING_2D: 18, TEXTURE0: 19,
      IMPLEMENTATION_COLOR_READ_FORMAT: 30, IMPLEMENTATION_COLOR_READ_TYPE: 31,
      createFramebuffer: () => ({}),
      deleteFramebuffer: () => undefined,
      bindFramebuffer: () => undefined,
      framebufferTexture2D: () => undefined,
      checkFramebufferStatus: () => 14,
      getParameter: (key: number) => (key === 30 ? 5 : key === 31 ? 8 : 4),
      pixelStorei: () => undefined,
      activeTexture: () => undefined,
      bindTexture: () => undefined,
      readPixels: (_x: number, _y: number, w: number, h: number, _fmt: number, type: number, out: ArrayBufferView) => {
        readTypes.push(type);
        const view = out as Uint16Array;
        for (let i = 0; i < w * h * 4; i += 1) view[i] = 0x3c00 + (i & 0xff);
      },
    } as unknown as WebGL2RenderingContext;
    const texture = {
      width: 4,
      height: 4,
      internalFormat: 1,
      format: 5,
      type: 8,
      handle: {},
      uploadSubPixels: (_x: number, _y: number, _w: number, _h: number, _data: ArrayBufferView, _fmt: number, type: number) => {
        uploadTypes.push(type);
      },
    } as never;

    const halfTiles = captureRawTextureTiles(gl, texture, 'resource-color', [{ x: 0, y: 0, width: 2, height: 2 }], {
      preferHalfFloat: true,
    });
    expect(halfTiles[0]?.storage).toBe('rgba16f-half');
    expect(halfTiles[0]?.data).toBeInstanceOf(Uint16Array);
    expect(rawTextureTilesByteLength(halfTiles)).toBe(2 * 2 * 4 * 2);
    expect(readTypes).toEqual([8]);

    restoreRawTextureTiles(gl, texture, 'resource-color', halfTiles);
    expect(uploadTypes).toEqual([8]);

    const defaultFloatTiles = captureRawTextureTiles(gl, texture, 'resource-color', [{ x: 0, y: 0, width: 2, height: 2 }]);
    expect(defaultFloatTiles[0]?.storage).toBe('rgba16f-float32');
    expect(defaultFloatTiles[0]?.data).toBeInstanceOf(Float32Array);
  });

  it('falls back to per-tile readPixels when blitFramebuffer is unavailable on sparse tiles', () => {
    const reads: Array<{ x: number; y: number; w: number; h: number }> = [];
    const gl = {
      RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
      FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
      PACK_ALIGNMENT: 15,
      createFramebuffer: () => ({}),
      deleteFramebuffer: () => undefined,
      bindFramebuffer: () => undefined,
      framebufferTexture2D: () => undefined,
      checkFramebufferStatus: () => 14,
      getParameter: () => 4,
      pixelStorei: () => undefined,
      readPixels: (rx: number, ry: number, rw: number, rh: number) => {
        reads.push({ x: rx, y: ry, w: rw, h: rh });
      },
    } as unknown as WebGL2RenderingContext;
    const texture = { width: 4096, height: 4096, internalFormat: 2, format: 5, type: 9, handle: {}, uploadSubPixels: () => undefined } as never;

    captureRawTextureTiles(gl, texture, 'resource-color', [
      { x: 0, y: 0, width: 16, height: 16 },
      { x: 4080, y: 4080, width: 16, height: 16 },
    ]);
    expect(reads).toHaveLength(2);
  });

  it('merges contiguous 64px subtiles into strips without changing covered area', () => {
    const subtiles: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (let y = 0; y < 256; y += 64) {
      for (let x = 0; x < 640; x += 64) {
        subtiles.push({ x, y, width: 64, height: 64 });
      }
    }
    const merged = mergeContiguousTileRects(subtiles, 256);
    expect(merged).toEqual([{ x: 0, y: 0, width: 640, height: 256 }]);
    const origArea = subtiles.reduce((sum, r) => sum + r.width * r.height, 0);
    const mergedArea = merged.reduce((sum, r) => sum + r.width * r.height, 0);
    expect(mergedArea).toBe(origArea);
  });

  it('recycles demand-paged backup textures across strokes without upfront fullscreen copy', () => {
    const copyTexture = vi.fn();
    const createLayerTexture = vi.fn();
    const adoptLayerTexture = vi.fn();
    const sourceTex = { width: 8000, height: 6000, internalFormat: 1, format: 5, type: 8, handle: {} } as unknown as Texture;
    const backupTex = { width: 8000, height: 6000, internalFormat: 1, format: 5, type: 8, handle: {}, destroy: vi.fn() } as unknown as Texture;
    const textures = new Map<string, Texture>([['photo', sourceTex]]);

    const compositor = Object.create(Compositor.prototype) as Record<string, unknown> & {
      beginLazyLayerBackup: (sourceId: string, targetId: string) => boolean;
      disposeBackupResource: (backupId: string) => void;
      recycledBackupTexture: Texture | null;
      lazyLayerBackups: Map<string, unknown>;
    };
    compositor.gl = { blitFramebuffer: vi.fn(), NO_ERROR: 0, getError: () => 0 };
    compositor.takeTextureMemory = vi.fn();
    compositor.lazyLayerBackups = new Map();
    compositor.recycledBackupTexture = null;
    compositor.copyTexture = copyTexture;
    compositor.materializeLazyBackup = vi.fn();
    compositor.materializeLayerPreviewTexture = vi.fn();
    compositor.bumpLayerSourceRevision = vi.fn();
    compositor.sourceRevisions = new Map();
    compositor.resources = {
      getTexture: (id: string) => textures.get(id) ?? null,
      createLayerTexture: (id: string) => {
        createLayerTexture(id);
        textures.set(id, backupTex);
        return backupTex;
      },
      adoptLayerTexture: (id: string, tex: Texture) => {
        adoptLayerTexture(id, tex);
        textures.set(id, tex);
        return tex;
      },
      takeLayerTexture: (id: string) => {
        const t = textures.get(id) ?? null;
        textures.delete(id);
        return t;
      },
      dispose: vi.fn(),
    };

    expect(compositor.beginLazyLayerBackup('photo', 'backup-1')).toBe(true);
    expect(copyTexture).not.toHaveBeenCalled();
    expect(createLayerTexture).toHaveBeenCalledExactlyOnceWith('backup-1');

    compositor.disposeBackupResource('backup-1');
    expect(compositor.recycledBackupTexture).toBe(backupTex);

    expect(compositor.beginLazyLayerBackup('photo', 'backup-2')).toBe(true);
    expect(createLayerTexture).toHaveBeenCalledTimes(1);
    expect(adoptLayerTexture).toHaveBeenCalledExactlyOnceWith('backup-2', backupTex);
  });

  it('materializes sibling lazy backups before full-layer Undo/Redo and releases recycled staging on paging', () => {
    const tileStore = new Map<string, [number, number]>([['photo', [10, 20]]]);
    const makeTex = (id: string) => ({
      id,
      width: 512,
      height: 256,
      internalFormat: 1,
      format: 5,
      type: 8,
      handle: { id } as unknown as WebGLTexture,
      destroy: vi.fn(),
    }) as unknown as Texture & { id: string; destroy: ReturnType<typeof vi.fn> };
    const textures = new Map<string, Texture & { id: string; destroy: ReturnType<typeof vi.fn> }>([
      ['photo', makeTex('photo')],
    ]);

    const compositor = Object.create(Compositor.prototype) as Record<string, unknown> & {
      beginLazyLayerBackup: (sourceId: string, targetId: string) => boolean;
      beginLazyMaskBackup: (layerId: string, targetId: string) => boolean;
      ensureLazyBackupBeforeRegionWrite: (backupId: string, layerId: string, kind: 'layer' | 'mask', rect: { x: number; y: number; w: number; h: number }) => void;
      restoreLayerTexture: (sourceId: string, targetId: string) => boolean;
      restoreMaskTexture: (sourceId: string, layerId: string) => void;
      disposeBackupResource: (backupId: string) => void;
      prepareForDocumentPaging: (documentId: string, resourceIds?: readonly string[]) => void;
      releaseDocumentPagingResources: (documentId: string, resourceIds?: readonly string[], releaseAllTransient?: boolean) => void;
      recycledBackupTexture: (Texture & { destroy: ReturnType<typeof vi.fn> }) | null;
      recycledMaskBackupTexture: (Texture & { destroy: ReturnType<typeof vi.fn> }) | null;
      lazyLayerBackups: Map<string, unknown>;
    };
    compositor.gl = { blitFramebuffer: vi.fn(), NO_ERROR: 0, getError: () => 0 };
    compositor.takeTextureMemory = vi.fn();
    compositor.lazyLayerBackups = new Map();
    compositor.recycledBackupTexture = null;
    compositor.recycledBackupSourceId = null;
    compositor.recycledMaskBackupTexture = null;
    compositor.recycledMaskBackupSourceId = null;
    compositor.coverageStrokeTexture = null;
    compositor.coverageStrokeLayerId = null;
    compositor.imageRegionTexture = null;
    // The merged Clone source lives on the lazily loaded GPU dab evaluator.
    const gpuPaint = Object.create(GpuPaintEvaluator.prototype) as GpuPaintEvaluator;
    Object.assign(gpuPaint, {
      gpuCoverageTexture: null,
      gpuCoverageScratchTexture: null,
      cloneMergedSourceTexture: makeTex('clone-merged'),
      cloneMergedDocumentId: 'doc-1',
    });
    compositor.gpuPaint = gpuPaint;
    compositor.materializeLayerPreviewTexture = vi.fn();
    compositor.bumpLayerSourceRevision = vi.fn();
    compositor.invalidate = vi.fn();
    compositor.sourceRevisions = new Map();
    compositor.blitLazyBackupTiles = (
      source: Texture & { id: string },
      dest: Texture & { id: string },
      _w: number,
      _h: number,
      _tx: number,
      _ty: number,
      mask: Uint8Array,
      matchValue: number,
    ) => {
      const srcTiles = tileStore.get(source.id)!;
      const dstTiles = tileStore.get(dest.id)!;
      for (let i = 0; i < 2; i += 1) {
        if (mask[i] === matchValue) {
          dstTiles[i] = srcTiles[i]!;
        }
      }
    };
    compositor.copyTextureChecked = (source: Texture & { id: string }, dest: Texture & { id: string }) => {
      const srcTiles = tileStore.get(source.id)!;
      tileStore.set(dest.id, [srcTiles[0], srcTiles[1]]);
      return true;
    };
    const masks = new Map<string, Texture & { id: string; destroy: ReturnType<typeof vi.fn> }>([
      ['photo', makeTex('photo-mask')],
    ]);
    tileStore.set('photo-mask', [30, 40]);

    compositor.resources = {
      getTexture: (id: string) => textures.get(id) ?? null,
      getMask: (id: string) => masks.get(id) ?? null,
      createLayerTexture: (id: string) => {
        const tex = makeTex(id);
        textures.set(id, tex);
        tileStore.set(id, [-1, -1]);
        return tex;
      },
      createMaskBackupTexture: (id: string) => {
        const tex = makeTex(id);
        textures.set(id, tex);
        tileStore.set(id, [-1, -1]);
        return tex;
      },
      adoptLayerTexture: (id: string, tex: Texture & { id: string; destroy: ReturnType<typeof vi.fn> }) => {
        tex.id = id;
        textures.set(id, tex);
        tileStore.set(id, [-1, -1]);
        return tex;
      },
      takeLayerTexture: (id: string) => {
        const tex = textures.get(id) ?? null;
        textures.delete(id);
        tileStore.delete(id);
        return tex;
      },
      dispose: (id: string) => {
        textures.delete(id);
        tileStore.delete(id);
      },
    };

    expect(compositor.beginLazyLayerBackup('photo', 'before-stroke')).toBe(true);
    compositor.ensureLazyBackupBeforeRegionWrite('before-stroke', 'photo', 'layer', { x: 10, y: 10, w: 64, h: 64 });
    tileStore.get('photo')![0] = 99;

    // Demand-paged mask backups also copy only touched tiles and recycle into the mask backup slot.
    expect(compositor.beginLazyMaskBackup('photo', 'before-mask')).toBe(true);
    compositor.ensureLazyBackupBeforeRegionWrite('before-mask', 'photo', 'mask', { x: 10, y: 10, w: 64, h: 64 });
    tileStore.get('photo-mask')![0] = 77;
    compositor.restoreMaskTexture('before-mask', 'photo');
    expect(tileStore.get('photo-mask')).toEqual([30, 40]);
    compositor.disposeBackupResource('before-mask');
    expect(compositor.recycledMaskBackupTexture).not.toBeNull();

    // Full-layer History fallback creates `after-stroke` lazily without touching any tiles.
    expect(compositor.beginLazyLayerBackup('photo', 'after-stroke')).toBe(true);
    expect(tileStore.get('after-stroke')).toEqual([-1, -1]);

    // Undo must materialize `after-stroke` to [99, 20] before restoring `photo` to [10, 20].
    expect(compositor.restoreLayerTexture('before-stroke', 'photo')).toBe(true);
    expect(tileStore.get('photo')).toEqual([10, 20]);
    expect(tileStore.get('after-stroke')).toEqual([99, 20]);

    // Redo must materialize `before-stroke`'s untouched tile 1 ([10, 20]) before overwriting `photo`.
    expect(compositor.restoreLayerTexture('after-stroke', 'photo')).toBe(true);
    expect(tileStore.get('photo')).toEqual([99, 20]);
    expect(tileStore.get('before-stroke')).toEqual([10, 20]);
    expect(compositor.restoreLayerTexture('before-stroke', 'photo')).toBe(true);
    expect(tileStore.get('photo')).toEqual([10, 20]);

    // Paging materializes remaining lazy backups before eviction and releases recycled staging textures.
    expect(compositor.beginLazyLayerBackup('photo', 'paged-backup')).toBe(true);
    compositor.prepareForDocumentPaging('doc-1', ['photo', 'paged-backup']);
    expect(compositor.lazyLayerBackups.has('paged-backup')).toBe(false);
    expect(tileStore.get('paged-backup')).toEqual([10, 20]);

    expect(compositor.beginLazyLayerBackup('photo', 'recycle-me')).toBe(true);
    compositor.disposeBackupResource('recycle-me');
    const recycled = compositor.recycledBackupTexture!;
    const merged = gpuPaint.stagedCloneMergedSource as Texture & { destroy: ReturnType<typeof vi.fn> };
    expect(recycled).not.toBeNull();

    // Inactive paging of another document keeps doc-1's recycled backup and merged clone source intact.
    compositor.releaseDocumentPagingResources('doc-2', ['other-layer'], false);
    expect(compositor.recycledBackupTexture).toBe(recycled);
    expect(gpuPaint.stagedCloneMergedSource).toBe(merged);

    // Inactive paging of doc-1 frees both doc-1-owned staging textures.
    compositor.releaseDocumentPagingResources('doc-1', ['photo'], false);
    expect(recycled.destroy).toHaveBeenCalledTimes(1);
    expect(merged.destroy).toHaveBeenCalledTimes(1);
    expect(compositor.recycledBackupTexture).toBeNull();
    expect(gpuPaint.stagedCloneMergedSource).toBeNull();
  });
});

describe('Compositor demand-paged backups and whole-drawable writers', () => {
  /** Two-tile fake: `tileStore` stands in for texel storage, keyed by texture id. */
  function createLazyBackupHarness() {
    const tileStore = new Map<string, [number, number]>([['photo', [10, 20]], ['photo-mask', [30, 40]], ['prepared', [70, 80]]]);
    const makeTex = (id: string) => ({ id, width: 512, height: 256, internalFormat: 1, format: 5, type: 8, handle: { id } }) as unknown as Texture & { id: string };
    const textures = new Map([['photo', makeTex('photo')], ['prepared', makeTex('prepared')]]);
    const masks = new Map([['photo', makeTex('photo-mask')]]);
    const write = (id: string) => { tileStore.set(id, [70, 80]); };
    const compositor = Object.create(Compositor.prototype) as Compositor;
    Object.assign(compositor, {
      gl: { blitFramebuffer: vi.fn(), isContextLost: () => false, flush: vi.fn(), NO_ERROR: 0, getError: () => 0 },
      takeTextureMemory: vi.fn(),
      disposed: false,
      lazyLayerBackups: new Map(),
      maskBackupOrigins: new Map(),
      previewTargetSizes: new Map(),
      pixelBounds: new Map(),
      recycledBackupTexture: null,
      recycledMaskBackupTexture: null,
      sourceRevisions: new Map(),
      nextAtomicTextStageId: 0,
      materializeLayerPreviewTexture: vi.fn(),
      bumpLayerSourceRevision: vi.fn(),
      invalidate: vi.fn(),
      ops: { invalidateLayer: vi.fn() },
      blitLazyBackupTiles: (source: { id: string }, dest: { id: string }, _w: number, _h: number, _tx: number, _ty: number, mask: Uint8Array, matchValue: number) => {
        const from = tileStore.get(source.id)!, to = tileStore.get(dest.id)!;
        for (let i = 0; i < 2; i += 1) if (mask[i] === matchValue) to[i] = from[i]!;
      },
      copyTextureChecked: (source: { id: string }, dest: { id: string }) => { tileStore.set(dest.id, [...tileStore.get(source.id)!]); return true; },
      installLayerPixelsChecked: () => true,
      resources: {
        getTexture: (id: string) => textures.get(id) ?? null,
        textureAsItIs: (id: string) => textures.get(id) ?? null,
        getMask: (id: string) => masks.get(id) ?? null,
        createLayerTexture: (id: string) => { const tex = makeTex(id); textures.set(id, tex); tileStore.set(id, [-1, -1]); return tex; },
        createMaskBackupTexture: (id: string) => { const tex = makeTex(id); textures.set(id, tex); tileStore.set(id, [-1, -1]); return tex; },
        ensureLayerTexture: (id: string) => textures.get(id)!,
        ensureLayerSourceTexture: (layer: { id: string }) => textures.get(layer.id)!,
        createMaskTexture: (id: string) => { tileStore.set('photo-mask', [70, 80]); return masks.get(id)!; },
        restoreLayerResourceSnapshot: (snapshot: { id: string }) => { write(snapshot.id); },
        restoreLayerResourceSnapshotChecked: (snapshot: { id: string }) => { write(snapshot.id); return snapshot.id; },
        restoreAgentDocumentGeometryResourcesChecked: () => { write('photo'); return ['photo']; },
        replaceLayerSourceFromStage: (id: string) => { write(id); return true; },
        exchangeLayerTextures: (id: string) => { write(id); return true; },
      },
    });
    return { compositor, tileStore };
  }

  const snapshot = { id: 'photo', source: null, mask: null } as never;
  const writers: readonly (readonly [string, (compositor: Compositor) => unknown])[] = [
    ['exchangeLayerPixels', c => c.exchangeLayerPixels('photo', 'prepared')],
    ['restoreLayerResourceSnapshot', c => c.restoreLayerResourceSnapshot(snapshot, 1024)],
    ['restoreLayerResourceSnapshotChecked', c => c.restoreLayerResourceSnapshotChecked(snapshot, 1024)],
    ['restoreAgentDocumentGeometryResourcesChecked', c => c.restoreAgentDocumentGeometryResourcesChecked([{ layerId: 'photo' }] as never, {} as never, 1024)],
    ['replaceLayerPixelsChecked', c => c.replaceLayerPixelsChecked(createRasterLayer({ id: 'photo', name: 'Photo', width: 512, height: 256 }), 512, 256, new Uint8Array(0))],
    ['createBoundedDocumentGeometry', c => c.createBoundedDocumentGeometry(() => { /* geometry rewrites sources through ResourceManager */ })],
  ];

  it.each(writers)('%s copies the pre-write pixels into an open stroke backup first', (name, run) => {
    const { compositor, tileStore } = createLazyBackupHarness();
    expect(compositor.beginLazyLayerBackup('photo', 'before-stroke')).toBe(true);
    expect(tileStore.get('before-stroke')).toEqual([-1, -1]);

    run(compositor);
    if (name === 'createBoundedDocumentGeometry') tileStore.set('photo', [70, 80]);

    expect(tileStore.get('photo')).toEqual([70, 80]);
    // Undo restores from this backup; before the fix it paged in the overwritten pixels instead.
    expect(compositor.restoreLayerTexture('before-stroke', 'photo')).toBe(true);
    expect(tileStore.get('photo')).toEqual([10, 20]);
  });

  it('createMask copies the previous mask into an open mask stroke backup before replacing it', () => {
    const { compositor, tileStore } = createLazyBackupHarness();
    Object.assign(compositor, { gl: { ...(compositor as unknown as { gl: object }).gl, createFramebuffer: () => null } });
    expect(compositor.beginLazyMaskBackup('photo', 'before-mask')).toBe(true);
    expect(tileStore.get('before-mask')).toEqual([-1, -1]);

    // The fake context cannot build the clear target; the backup must already be complete by then.
    expect(() => compositor.createMask(createRasterLayer({ id: 'photo', name: 'Photo', width: 512, height: 256 }), 1)).toThrow();

    expect(tileStore.get('before-mask')).toEqual([30, 40]);
  });
});

describe('Compositor.lazyBackupTiles', () => {
  function touched(entry: ReturnType<typeof createLazyBackupEntry>, x: number, y: number, width: number, height: number): number[] {
    const tiles: number[] = [];
    forEachLazyBackupTile(entry, x, y, width, height, index => tiles.push(index));
    return tiles;
  }

  describe('lazy backup tile grid', () => {
    it('sizes the grid to cover a partial last tile and starts with nothing copied or dirty', () => {
      const entry = createLazyBackupEntry('photo', 'layer', 600, 257);
      expect([entry.tilesX, entry.tilesY]).toEqual([3, 2]);
      expect([...entry.copiedTiles, ...entry.dirtyTiles]).toEqual(new Array(12).fill(0));
      expect(createLazyBackupEntry('tiny', 'mask', 1, 1).copiedTiles).toHaveLength(1);
    });

    it('visits exactly the tiles a rect touches, treating the far edge as exclusive', () => {
      const entry = createLazyBackupEntry('photo', 'layer', 600, 512);
      expect(touched(entry, 10, 10, 64, 64)).toEqual([0]);
      expect(touched(entry, 0, 0, 256, 256)).toEqual([0]);
      expect(touched(entry, 255.5, 255.5, 1, 1)).toEqual([0, 1, 3, 4]);
      expect(touched(entry, 500, 300, 5000, 5000)).toEqual([4, 5]);
    });

    it('clips to the drawable and visits nothing for an empty or outside rect', () => {
      const entry = createLazyBackupEntry('photo', 'layer', 600, 512);
      expect(touched(entry, -50, -50, 60, 60)).toEqual([0]);
      expect(touched(entry, 600, 0, 10, 10)).toEqual([]);
      expect(touched(entry, 10, 10, 0, 5)).toEqual([]);
      expect(touched(entry, -20, -20, 10, 10)).toEqual([]);
    });
  });

  describe('lazy backup tile blit', () => {
    function fakeGl(createFramebuffer = () => ({}) as WebGLFramebuffer) {
      return {
        READ_FRAMEBUFFER: 1, DRAW_FRAMEBUFFER: 2, COLOR_ATTACHMENT0: 3, TEXTURE_2D: 4, COLOR_BUFFER_BIT: 5, NEAREST: 6,
        createFramebuffer: vi.fn(createFramebuffer),
        deleteFramebuffer: vi.fn(),
        bindFramebuffer: vi.fn(),
        framebufferTexture2D: vi.fn(),
        blitFramebuffer: vi.fn(),
      };
    }
    const texture = { handle: {} } as unknown as Texture;

    it('copies each horizontal run of matching tiles in one bottom-up blit clipped to the drawable', () => {
      const gl = fakeGl();
      // 600x300 → 3x2 tiles; row 0 is the top 256 rows, row 1 the bottom 44.
      blitLazyBackupTileRuns(gl as unknown as WebGL2RenderingContext, texture, texture, 600, 300, 3, 2, Uint8Array.from([1, 1, 0, 0, 1, 1]), 1);
      expect(gl.blitFramebuffer.mock.calls.map(call => call.slice(0, 4))).toEqual([
        [0, 44, 512, 300],
        [256, 0, 600, 44],
      ]);
      expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(2);
    });

    it('releases both framebuffers when a blit throws, and the one it got when allocation fails', () => {
      const gl = fakeGl();
      gl.blitFramebuffer.mockImplementation(() => { throw new Error('lost'); });
      expect(() => blitLazyBackupTileRuns(gl as unknown as WebGL2RenderingContext, texture, texture, 256, 256, 1, 1, Uint8Array.of(1), 1)).toThrow('lost');
      expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(2);

      let calls = 0;
      const partial = fakeGl(() => (calls++ === 0 ? ({}) as WebGLFramebuffer : null as unknown as WebGLFramebuffer));
      expect(() => blitLazyBackupTileRuns(partial as unknown as WebGL2RenderingContext, texture, texture, 256, 256, 1, 1, Uint8Array.of(1), 1)).toThrow('Unable to allocate');
      expect(partial.deleteFramebuffer).toHaveBeenCalledTimes(1);
      expect(partial.blitFramebuffer).not.toHaveBeenCalled();
    });
  });
});

describe('Compositor.maskUploadRevision', () => {
function makeMaskedAdjustmentHarness() {
  const width = 4;
  const height = 4;
  const maskTex = {
    width,
    height,
    storageMutationGeneration: 1,
    bind: vi.fn(),
    setFilter: vi.fn(),
  } as unknown as Texture;
  const pooledProcessedTex = {
    width,
    height,
    // Pooled FBO texture storageMutationGeneration stays constant across framebuffer redraws.
    storageMutationGeneration: 1,
    bind: vi.fn(),
    setFilter: vi.fn(),
  } as unknown as Texture;
  const pooledProcessedFbo = {
    bind: vi.fn(),
    texture: pooledProcessedTex,
  } as unknown as Framebuffer;

  let effectExecutions = 0;
  const seenKeys: string[] = [];
  const effectCache = new Map<string, Texture>();
  const staleLayers = new Set<string>();

  const ops = {
    markLayerStale: vi.fn((layerId: string) => {
      staleLayers.add(layerId);
    }),
    invalidateLayer: vi.fn(),
    applyLayerEffects: vi.fn(
      (layerId: string, _base: Texture, _effects: unknown, key: string, _selection: unknown, mask: Texture | null) => {
        const fullKey = `${layerId}:${key}:maskGen=${mask?.storageMutationGeneration ?? 'none'}`;
        seenKeys.push(fullKey);
        if (!staleLayers.has(layerId) && effectCache.has(fullKey)) {
          return effectCache.get(fullKey)!;
        }
        staleLayers.delete(layerId);
        effectExecutions += 1;
        const output = { width, height, id: `out-${effectExecutions}`, bind: vi.fn(), setFilter: vi.fn() } as unknown as Texture;
        effectCache.set(fullKey, output);
        return output;
      },
    ),
  };

  const invalidate = vi.fn();
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    gl: { LINEAR: 0x2601, NEAREST: 0x2600 },
    ops,
    sourceRevisions: new Map<string, number>(),
    processedMasks: new Map(),
    regionReplayActive: false,
    creativeSamplingMaskOnlyLayerId: null,
    pool: {
      acquire: vi.fn(() => pooledProcessedFbo),
      release: vi.fn(),
    },
    quad: { drawFullscreen: vi.fn() },
    homographyScratch: new Float32Array(9),
    maskPropertiesProgram: { use: vi.fn(), setUniform: vi.fn() },
    adjustmentMixProgram: { use: vi.fn(), setUniform: vi.fn() },
    resources: {
      getMask: vi.fn(() => maskTex),
      getTexture: vi.fn(() => null),
      uploadMaskData: vi.fn(() => {
        (maskTex as unknown as { storageMutationGeneration: number }).storageMutationGeneration += 1;
        return maskTex;
      }),
      uploadMaskDataTopDown: vi.fn(() => {
        (maskTex as unknown as { storageMutationGeneration: number }).storageMutationGeneration += 1;
        return maskTex;
      }),
    },
    materializeLazyBackupsForSource: vi.fn(),
    withScissorDisabled: <T>(op: () => T) => op(),
    isRenderedLayerId: vi.fn(() => true),
    invalidate,
  }) as unknown as Compositor;

  return {
    compositor,
    ops,
    invalidate,
    seenKeys,
    getEffectExecutions: () => effectExecutions,
    width,
    height,
  };
}

describe('Mask upload source revision and cache invalidation (Finding 9)', () => {
  it('bumps sourceRevision, marks layer effects stale, and invalidates on both uploadMaskData and uploadMaskDataTopDown', () => {
    const { compositor, ops, invalidate } = makeMaskedAdjustmentHarness();
    const mask = new Float32Array(16).fill(1);

    expect(compositor.getSourceRevision('adj-1')).toBe(0);

    compositor.uploadMaskData('adj-1', 4, 4, mask);
    expect(compositor.getSourceRevision('adj-1')).toBe(1);
    expect(ops.markLayerStale).toHaveBeenCalledWith('adj-1');
    expect(invalidate).toHaveBeenCalled();

    const invalidationsAfterFirst = invalidate.mock.calls.length;
    compositor.uploadMaskDataTopDown('adj-1', 4, 4, mask);
    expect(compositor.getSourceRevision('adj-1')).toBe(2);
    expect(ops.markLayerStale).toHaveBeenCalledTimes(2);
    expect(invalidate.mock.calls.length).toBeGreaterThan(invalidationsAfterFirst);
  });

  it('refreshes a subject-safe adjustment layer after mask paste even when maskProperties stay identical', () => {
    const { compositor, seenKeys, getEffectExecutions, width, height } = makeMaskedAdjustmentHarness();
    const effect = {
      ...createAdjustmentNode('color-fill'),
      params: {
        ...createAdjustmentNode('color-fill').params,
        color: '#ffffff',
        subjectSafeMask: true,
        transparent: false,
      },
    };
    const layer = {
      ...createAdjustmentLayer({ id: 'adj-mask', name: 'Subject Fill', width, height, effects: [effect] }),
      hasMask: true,
      maskEnabled: true,
      maskProperties: { inverted: true },
    };
    const doc = createDocument({ name: 'Mask Upload Test', width, height, layers: [layer] });
    const baseFbo = { texture: { width, height, bind: vi.fn() } } as unknown as Framebuffer;
    const targetFbo = { bind: vi.fn(), texture: { width, height } } as unknown as Framebuffer;
    const drawAdjustmentLayer = (
      compositor as unknown as {
        drawAdjustmentLayer: (
          base: Framebuffer,
          target: Framebuffer,
          layer: typeof doc.layers[number],
          document: typeof doc,
          variant: 'full',
          clipBase: Texture | null,
          backdropKey: string | null,
        ) => boolean;
      }
    ).drawAdjustmentLayer.bind(compositor);

    // First composite computes and caches the subject-safe adjustment with inverted mask.
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(1);

    // Re-rendering with no mask upload hits the cache.
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(1);

    // Pasting a new mask with identical maskProperties must invalidate the selfMask effect cache.
    compositor.uploadMaskDataTopDown(layer.id, width, height, new Float32Array(width * height).fill(0.5));
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(2);
    expect(seenKeys[0]).not.toBe(seenKeys[2]);
    expect(seenKeys[0]).toContain('selfMask:0:{"inverted":true}');
    expect(seenKeys[2]).toContain('selfMask:1:{"inverted":true}');

    // Same for bottom-up uploadMaskData.
    compositor.uploadMaskData(layer.id, width, height, new Float32Array(width * height).fill(0.25));
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(3);
    expect(seenKeys[3]).toContain('selfMask:2:{"inverted":true}');
  });
});
});

describe('Compositor.missingMask', () => {
const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 1 }), hasMask: true };
function engine(state: { mask?: object; lost?: boolean; paged?: boolean; disposed?: boolean }) {
  return Object.assign(Object.create(Compositor.prototype) as object, {
    disposed: state.disposed === true,
    isContextLost: () => state.lost === true,
    resources: { getMask: () => state.mask ?? null, isLayerResourcePaged: () => state.paged === true },
  }) as unknown as Compositor;
}

describe('a layer whose mask is gone', () => {
  it('is one that names a mask the renderer does not hold', () => {
    expect(engine({}).maskIsGone(layer)).toBe(true);
    expect(engine({ mask: {} }).maskIsGone(layer)).toBe(false);
    expect(engine({}).maskIsGone({ ...layer, hasMask: false })).toBe(false);
  });

  it.each([{ lost: true }, { paged: true }, { disposed: true }])('is never one whose mask can still return (%j)', state => {
    expect(engine(state).maskIsGone(layer)).toBe(false);
  });

  it('gets a recovered mask back, on a carrier texture when it has no pixels of its own', () => {
    const calls: string[] = [];
    const compositor = Object.assign(engine({}) as object, {
      gl: { NO_ERROR: 0, getError: () => 0, isContextLost: () => false },
      materializeLazyBackupsForSource: vi.fn(), invalidate: () => calls.push('draw'), bumpLayerSourceRevision: (id: string) => calls.push(`changed ${id}`),
      resources: { ensureLayerSourceTexture: ({ id }: { id: string }) => calls.push(`carrier ${id}`), uploadMaskDataTopDown: (id: string) => calls.push(`mask ${id}`) },
    }) as unknown as Compositor;
    compositor.reinstallMask(layer, 2, 1, new Float32Array(2));
    compositor.reinstallMask(createAdjustmentLayer({ id: 'tone', name: 'Tone', width: 2, height: 1, effects: [] }), 2, 1, new Float32Array(2));
    expect(calls).toEqual(['mask photo', 'changed photo', 'draw', 'carrier tone', 'mask tone', 'changed tone', 'draw']);
  });

  it('tells a mask that was moved from one that was only painted, through Undo', () => {
    const compositor = Object.assign(engine({ mask: {} }) as object, {
      materializeLazyBackupsForSource: vi.fn(), materializeLazyBackup: vi.fn(), invalidate: vi.fn(), bumpLayerSourceRevision: vi.fn(), copyTexture: vi.fn(),
      gl: { NO_ERROR: 0, getError: () => 0 }, wholeCopy: vi.fn(),
      resources: { getMask: () => ({ width: 2, height: 1 }), getTexture: () => ({ width: 2, height: 1 }), createMaskBackupTexture: vi.fn(), setMask: vi.fn() },
    }) as unknown as Compositor;
    const before = compositor.maskGeometryToken('photo');
    compositor.copyMaskTexture('photo', 'backup');
    compositor.finishBoundedDocumentGeometry([{ layerId: 'photo' }] as unknown as Parameters<Compositor['finishBoundedDocumentGeometry']>[0]);
    const moved = compositor.maskGeometryToken('photo');
    expect(moved).not.toBe(before);
    compositor.copyMaskTexture('photo', 'moved backup');
    compositor.replaceMaskTexture('backup', 'photo');
    expect(compositor.maskGeometryToken('photo')).toBe(before);
    compositor.restoreMaskTexture('moved backup', 'photo');
    expect(compositor.maskGeometryToken('photo')).toBe(moved);
  });

  it('does not keep a blank mask when the graphics card refuses the upload', () => {
    const errors = [7, 0, 1285];
    const deleteMaskResource = vi.fn(), uploadMaskDataTopDown = vi.fn();
    const compositor = Object.assign(engine({}) as object, {
      gl: { NO_ERROR: 0, getError: () => errors.shift() ?? 0, isContextLost: () => false }, uploadMaskDataTopDown, deleteMaskResource,
    }) as unknown as Compositor;
    expect(() => { compositor.reinstallMask(layer, 2, 1, new Float32Array(2)); }).toThrow('graphics card');
    expect(uploadMaskDataTopDown).toHaveBeenCalledOnce();
    expect(deleteMaskResource).toHaveBeenCalledWith('photo');
  });
});

describe('replacing a layer texture', () => {
  it.each([[2, 'kept'], [3, 'gone']])('from a backup %s pixels wide leaves the mask %s', (width, mask) => {
    const textures = new Map<string, { width: number; height: number; pixels: string; mask?: string }>([
      ['backup', { width, height: 1, pixels: 'before' }], ['photo', { width: 2, height: 1, pixels: 'after', mask: 'kept' }],
    ]);
    const copy = (from: { pixels: string }, to: { pixels: string }) => { to.pixels = from.pixels; return true; };
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      materializeLazyBackup: vi.fn(), materializeLazyBackupsForSource: vi.fn(), bumpLayerSourceRevision: vi.fn(), copyTexture: copy, copyTextureChecked: copy,
      resources: {
        getTexture: (id: string) => textures.get(id) ?? null,
        adoptLayerTexture: (id: string, made: { width: number; height: number; pixels: string }) => { textures.set(id, made); return made; },
      },
      wholeCopy: (source: { width: number; height: number; pixels: string }) => ({ ...source }),
    }) as unknown as Compositor;
    compositor.replaceLayerTexture('backup', 'photo');
    expect(textures.get('photo')).toMatchObject({ width, pixels: 'before' });
    expect(textures.get('photo')?.mask ?? 'gone').toBe(mask);
  });
});
});
