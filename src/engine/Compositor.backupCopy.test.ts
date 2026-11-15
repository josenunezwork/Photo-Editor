import { describe, expect, it, vi } from 'vitest';

import { Compositor } from './Compositor';
import { captureRawTextureTiles, rawTextureTilesEqual } from './gl/rawTextureTileSnapshot';
import type { Texture } from './gl/texture';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';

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
});

describe('coalesced multi-tile history readback', () => {
  it('coalesces dense adjacent tiles into one readPixels call and preserves exact per-tile rows', () => {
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
    ];
    const coalesced = captureRawTextureTiles(gl, texture, 'resource-color', rects);
    expect(reads).toEqual([{ x: 2, y: 3, w: 4, h: 4 }]);

    const individual = rects.map((rect) => captureRawTextureTiles(gl, texture, 'resource-color', [rect])[0]!);
    expect(rawTextureTilesEqual(coalesced, individual)).toBe(true);
  });

  it('falls back to per-tile readPixels when tiles are sparse across opposite corners', () => {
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
});
