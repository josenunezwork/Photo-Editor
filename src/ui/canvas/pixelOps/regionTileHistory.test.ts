import { describe, expect, it, vi } from 'vitest';

import { captureRawTextureTiles, rawTileGlY, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

import { loadRegionTileCodec } from './regionTileCodec';
import {
  clampRegionRect,
  drawableMatchesBackup,
  coverageBytesDirtyRect,
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  imagePixelsRegion,
  planRegionTileHistory,
  planRegionTileHistoryFromRects,
  regionTileRects,
  regionTilesAreCheaper,
  tileRectsArea,
  type PixelRegionRect,
} from './regionTileHistory';

/**
 * A drawable standing in for one RGBA16F layer texture: float32 RGBA, top-left
 * origin, with the same capture/restore geometry the compositor uses. It lets
 * the tile-diff contract be proved on exact pixel values without a GL context.
 */
class FakeDrawable {
  readonly data: Float32Array;

  constructor(readonly width: number, readonly height: number, fill: (x: number, y: number) => number) {
    this.data = new Float32Array(width * height * 4);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const value = fill(x, y);
        this.data[offset] = value;
        this.data[offset + 1] = value;
        this.data[offset + 2] = value;
        this.data[offset + 3] = 1;
      }
    }
  }

  capture(rects: readonly { x: number; y: number; width: number; height: number }[]): RawTextureTileSnapshot[] {
    return rects.map((rect) => {
      const data = new Float32Array(rect.width * rect.height * 4);

      for (let row = 0; row < rect.height; row += 1) {
        const start = ((rect.y + row) * this.width + rect.x) * 4;
        data.set(this.data.subarray(start, start + rect.width * 4), row * rect.width * 4);
      }

      return {
        role: 'resource-color' as const,
        storage: 'rgba16f-float32' as const,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        glY: rawTileGlY(this.height, rect.y, rect.height),
        data,
      };
    });
  }

  restore(tiles: readonly RawTextureTileSnapshot[]): void {
    for (const tile of tiles) {
      for (let row = 0; row < tile.height; row += 1) {
        const start = ((tile.y + row) * this.width + tile.x) * 4;
        this.data.set((tile.data as Float32Array).subarray(row * tile.width * 4, (row + 1) * tile.width * 4), start);
      }
    }
  }
}

/**
 * Minimal renderer bridge for the mask-paint settlement boundary. It models
 * the negotiated float backup and the always-RGBA8 live mask separately, so
 * the planner is exercised with the same source-id routing as the compositor.
 */
class FakeGlMaskHistoryBridge {
  private readonly gl = {
    RGBA16F: 1, RGBA8: 2, R16F: 3, R8: 4, RGBA: 5, RED: 6, FLOAT: 7, HALF_FLOAT: 8, UNSIGNED_BYTE: 9,
    FRAMEBUFFER: 10, FRAMEBUFFER_BINDING: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14,
    PACK_ALIGNMENT: 15, UNPACK_ALIGNMENT: 16,
    createFramebuffer: () => ({}), deleteFramebuffer: () => undefined, bindFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined, checkFramebufferStatus: () => 14,
    getParameter: () => 4, pixelStorei: () => undefined, bindTexture: () => undefined,
    readPixels: (_x: number, _y: number, _width: number, _height: number, _format: number, _type: number, data: Float32Array | Uint8Array) => data.fill(128),
  } as unknown as WebGL2RenderingContext;
  private readonly floatBackup = {
    width: 4, height: 4, internalFormat: 1, format: 5, type: 7, handle: {}, uploadSubPixels: () => undefined,
  } as never;
  private readonly rgba8Mask = {
    width: 4, height: 4, internalFormat: 2, format: 5, type: 9, handle: {}, uploadSubPixels: () => undefined,
  } as never;

  captureTiles(sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]): RawTextureTileSnapshot[] {
    return captureRawTextureTiles(this.gl, sourceId === 'backup' ? this.floatBackup : this.rgba8Mask, 'resource-mask', rects);
  }
}

function grayCoverage(width: number, height: number, rect: PixelRegionRect): Uint8Array {
  const coverage = new Uint8Array(width * height * 4);

  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const offset = (y * width + x) * 4;
      coverage[offset] = 255;
      coverage[offset + 1] = 255;
      coverage[offset + 2] = 255;
      coverage[offset + 3] = 255;
    }
  }

  return coverage;
}

describe('region tile history — byte accounting', () => {
  it('states the full-layer commit-site estimate as two RGBA16F snapshots', () => {
    // The pre-IMP17 estimate every non-paint commit site inlined.
    expect(fullLayerHistoryBytes(10, 5)).toBe(10 * 5 * 8 * 2);
    // 24 MP: the 384 MB command that tripped the 512 MiB per-tab gate.
    expect(fullLayerHistoryBytes(6000, 4000)).toBe(384_000_000);
  });

  it('retains only the touched tiles, far below the full-layer pair', () => {
    const before = new FakeDrawable(1024, 1024, (x, y) => (x + y) / 2048);
    const after = new FakeDrawable(1024, 1024, (x, y) => (x + y) / 2048);
    after.data[(300 * 1024 + 300) * 4] = 0.5;

    const plan = planRegionTileHistory(
      { captureTiles: (sourceId) => (sourceId === 'backup' ? before : after).capture(regionTileRects({ x: 300, y: 300, w: 4, h: 4 }, 1024, 1024)) },
      'backup',
      'layer',
      { x: 300, y: 300, w: 4, h: 4 },
      1024,
      1024,
    );

    expect(plan.status).toBe('tiles');

    if (plan.status !== 'tiles') return;

    // One 256px tile pair at 16 B/px each way, against 16 MB of full-layer pair.
    expect(plan.diff.bytes).toBe(256 * 256 * 16 * 2);
    expect(plan.diff.bytes).toBeLessThan(fullLayerHistoryBytes(1024, 1024) / 4);
  });

  it('keeps the full-layer pair when the touched area is at least half the drawable and tiles cannot spill', () => {
    // Tile rects snap outward to the 256px grid, so 640 rows cover three bands.
    const rects = regionTileRects({ x: 0, y: 0, w: 1024, h: 640 }, 1024, 1024);
    expect(tileRectsArea(rects)).toBe(1024 * 768);
    expect(regionTilesAreCheaper(rects, 1024, 1024, 'layer', false)).toBe(false);
    expect(regionTilesAreCheaper(regionTileRects({ x: 0, y: 0, w: 1024, h: 256 }, 1024, 1024), 1024, 1024, 'layer', false)).toBe(true);
    expect(regionTilesAreCheaper([], 1024, 1024, 'layer', false)).toBe(false);
  });

  it('keeps large layer edits on tile history when tiles can move to disk', () => {
    // A 24 MP layer: three quarters and all of it stay on spillable tiles
    // instead of pinning the 384 MB full-layer GPU pair.
    const width = 6000;
    const height = 4000;
    const threeQuarters = regionTileRects({ x: 0, y: 0, w: width, h: 3000 }, width, height);
    const whole = regionTileRects({ x: 0, y: 0, w: width, h: height }, width, height);
    expect(tileRectsArea(whole)).toBe(width * height);
    expect(regionTilesAreCheaper(threeQuarters, width, height, 'layer', true)).toBe(true);
    expect(regionTilesAreCheaper(whole, width, height, 'layer', true)).toBe(true);
    expect(regionTilesAreCheaper(whole, width, height, 'layer', false)).toBe(false);
    expect(regionTilesAreCheaper(whole, width, height, 'mask', false)).toBe(true);
    expect(regionTilesAreCheaper([], width, height, 'layer', true)).toBe(false);
  });

  it('reads on-device spill support when the caller does not say', () => {
    const whole = regionTileRects({ x: 0, y: 0, w: 1024, h: 1024 }, 1024, 1024);
    vi.stubGlobal('indexedDB', {});
    try {
      expect(regionTilesAreCheaper(whole, 1024, 1024)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('navigator', {});
    try {
      expect(regionTilesAreCheaper(whole, 1024, 1024)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the selected-mask browser gesture inside one cheap 512px tile', () => {
    // The mounted A187 regression drags from x=80 through x=160 at y=128
    // with the default 48px brush. Its radius expands the raster dirty bounds
    // to this rectangle, which must not cross either 256px history edge.
    const rects = regionTileRects({ x: 56, y: 104, w: 128, h: 48 }, 512, 512);

    expect(rects).toEqual([{ x: 0, y: 0, width: 256, height: 256 }]);
    expect(regionTilesAreCheaper(rects, 512, 512)).toBe(true);
  });
});

describe('region tile history — pixel exactness', () => {
  it('restores bit-exact pixels inside and outside the stroke bounds', () => {
    const width = 600;
    const height = 400;
    const original = new FakeDrawable(width, height, (x, y) => (x * 7 + y * 13) / 10_000);
    const live = new FakeDrawable(width, height, (x, y) => (x * 7 + y * 13) / 10_000);
    const untouchedProbe = { x: 12, y: 340 };
    const strokeRect: PixelRegionRect = { x: 260, y: 130, w: 40, h: 30 };

    // Mutate only inside the stroke rect, exactly as a region-scoped composite does.
    for (let y = strokeRect.y; y < strokeRect.y + strokeRect.h; y += 1) {
      for (let x = strokeRect.x; x < strokeRect.x + strokeRect.w; x += 1) {
        live.data[(y * width + x) * 4] = 0.125 + x / 100_000;
      }
    }

    const afterEdit = live.data.slice();
    const plan = planRegionTileHistory(
      { captureTiles: (sourceId, rects) => (sourceId === 'backup' ? original : live).capture(rects) },
      'backup',
      'layer',
      strokeRect,
      width,
      height,
    );

    expect(plan.status).toBe('tiles');

    if (plan.status !== 'tiles') return;

    live.restore(plan.diff.before);
    expect(Array.from(live.data)).toEqual(Array.from(original.data));
    // The probe outside the stroke is a float value an 8-bit round trip could
    // not have reproduced, so this also proves undo did not requantise it.
    expect(live.data[(untouchedProbe.y * width + untouchedProbe.x) * 4])
      .toBe(original.data[(untouchedProbe.y * width + untouchedProbe.x) * 4]);

    live.restore(plan.diff.after);
    expect(Array.from(live.data)).toEqual(Array.from(afterEdit));
  });

  it('reports a byte-identical gesture as a no-op instead of retaining it', () => {
    const drawable = new FakeDrawable(1024, 1024, (x) => x / 1024);
    const plan = planRegionTileHistory(
      { captureTiles: (_sourceId, rects) => drawable.capture(rects) },
      'backup',
      'layer',
      { x: 10, y: 10, w: 20, h: 20 },
      1024,
      1024,
    );

    expect(plan.status).toBe('no-op');
  });
});

describe('region tile history — fail-closed capture', () => {
  it('falls back to the full-layer path when the ports are missing', () => {
    expect(planRegionTileHistory(null, 'backup', 'layer', { x: 0, y: 0, w: 4, h: 4 }, 64, 64).status).toBe('unavailable');
    expect(planRegionTileHistory({ captureTiles: () => [] }, 'backup', 'layer', null, 64, 64).status).toBe('unavailable');
  });

  it('falls back when a capture throws or returns an incomplete grid', () => {
    const throwing = vi.fn(() => {
      throw new Error('context lost');
    });
    expect(planRegionTileHistory({ captureTiles: throwing }, 'backup', 'layer', { x: 0, y: 0, w: 8, h: 8 }, 1024, 1024).status).toBe('unavailable');
    expect(throwing).toHaveBeenCalledTimes(1);

    expect(planRegionTileHistoryFromRects(
      { captureTiles: () => [] },
      'backup',
      'layer',
      [{ x: 0, y: 0, width: 8, height: 8 }],
      64,
      64,
    ).status).toBe('unavailable');
  });

  it('refuses a pair whose before/after snapshots disagree on storage', () => {
    // A mask drawable is RGBA8 while its backup is allocated at the RGBA16F
    // working precision, so the retained tiles would be rejected on restore.
    const drawable = new FakeDrawable(1024, 1024, (x) => x / 1024);
    const plan = planRegionTileHistory(
      {
        captureTiles: (sourceId, rects) => drawable.capture(rects).map((tile) => (
          sourceId === 'backup' ? tile : { ...tile, storage: 'rgba8' as const }
        )),
      },
      'backup',
      'layer',
      { x: 10, y: 10, w: 20, h: 20 },
      1024,
      1024,
    );

    expect(plan.status).toBe('unavailable');
  });

  it('rejects the float-backup/RGBA8-mask pair before brush settlement can publish it', () => {
    const bridge = new FakeGlMaskHistoryBridge();
    const plan = planRegionTileHistoryFromRects(
      { captureTiles: (sourceId, rects) => bridge.captureTiles(sourceId, rects) },
      'backup',
      'mask-layer',
      [{ x: 0, y: 0, width: 4, height: 4 }],
      1024,
      1024,
    );

    // The brush settlement must preserve its complete backup/final command
    // for this unavailable plan. Publishing these retained tiles would make
    // the first Undo reject them at the RGBA8 mask restore target.
    expect(plan).toEqual({ status: 'unavailable' });
  });

  it('rejects a rect that lies entirely outside the drawable', () => {
    expect(clampRegionRect({ x: 70, y: 0, w: 10, h: 10 }, 64, 64)).toBeNull();
    expect(clampRegionRect({ x: -20, y: -20, w: 10, h: 10 }, 64, 64)).toBeNull();
    expect(clampRegionRect({ x: 60, y: 60, w: 20, h: 20 }, 64, 64)).toEqual({ x: 60, y: 60, w: 4, h: 4 });
  });
});

describe('region geometry helpers', () => {
  it('derives a dirty rect from coverage bytes', () => {
    expect(coverageBytesDirtyRect(grayCoverage(16, 16, { x: 3, y: 5, w: 4, h: 2 }), 16, 16)).toEqual({ x: 3, y: 5, w: 4, h: 2 });
    expect(coverageBytesDirtyRect(new Uint8Array(16 * 16 * 4), 16, 16)).toBeNull();
    expect(coverageBytesDirtyRect(new Uint8Array(4), 16, 16)).toBeNull();
  });

  it('extracts a tightly packed sub-region of a full-drawable buffer', () => {
    const width = 4;
    const pixels = new Uint8Array(width * 3 * 4);
    for (let index = 0; index < pixels.length; index += 1) pixels[index] = index;

    expect(Array.from(imagePixelsRegion(pixels, width, { x: 1, y: 1, w: 2, h: 2 }))).toEqual([
      20, 21, 22, 23, 24, 25, 26, 27,
      36, 37, 38, 39, 40, 41, 42, 43,
    ]);
  });

  it('stores RGBA8 mask backup and live tiles as 1-channel touched mask tiles without main-thread deflate', async () => {
    await loadRegionTileCodec();
    const docWidth = 5184;
    const docHeight = 3456;
    const rects = regionTileRects({ x: 1200, y: 900, w: 300, h: 280 }, docWidth, docHeight);
    expect(rects).toHaveLength(4);

    // Full-canvas mask edits also remain cheaper than two RGBA16F full-layer backups.
    const allMaskRects = regionTileRects({ x: 0, y: 0, w: docWidth, h: docHeight }, docWidth, docHeight);
    expect(regionTilesAreCheaper(allMaskRects, docWidth, docHeight, 'mask')).toBe(true);

    // `copyMaskTexture` allocates the stroke backup as RGBA8, the live mask's own storage.
    const makeBackupTile = (rect: { x: number; y: number; width: number; height: number }): RawTextureTileSnapshot => ({
      role: 'resource-mask',
      storage: 'rgba8',
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      glY: rawTileGlY(docHeight, rect.y, rect.height),
      data: new Uint8Array(rect.width * rect.height * 4).fill(255),
    });

    const makeLiveMaskTile = (rect: { x: number; y: number; width: number; height: number }): RawTextureTileSnapshot => {
      const data = new Uint8Array(rect.width * rect.height * 4);
      for (let row = 0; row < rect.height; row += 1) {
        for (let col = 0; col < rect.width; col += 1) {
          const dx = rect.x + col - 1350;
          const dy = rect.y + row - 1040;
          const dist = Math.hypot(dx, dy);
          const maskByte = dist >= 120 ? 255 : dist <= 40 ? 0 : Math.round(((dist - 40) / 80) * 255);
          const offset = (row * rect.width + col) * 4;
          data[offset] = maskByte;
          data[offset + 1] = maskByte;
          data[offset + 2] = maskByte;
          data[offset + 3] = 255;
        }
      }
      return {
        role: 'resource-mask',
        storage: 'rgba8',
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        glY: rawTileGlY(docHeight, rect.y, rect.height),
        data,
      };
    };

    const plan = planRegionTileHistoryFromRects(
      {
        captureTiles: (sourceId, captureRects) =>
          captureRects.map((rect) => (sourceId === 'backup' ? makeBackupTile(rect) : makeLiveMaskTile(rect))),
      },
      'backup',
      'mask-layer',
      rects,
      docWidth,
      docHeight,
      'mask',
    );

    expect(plan.status).toBe('tiles');
    if (plan.status !== 'tiles') return;

    // Planner carries pre-packed entries: 1-byte solid-mask8 for uniform backup tiles and mask8-raw for feathered live tiles.
    expect(plan.diff.packed?.before.every((entry) => entry.kind === 'compressed-mask' && entry.encoding === 'solid-mask8' && entry.payload.byteLength === 1)).toBe(true);
    expect(plan.diff.packed?.after.every((entry) => entry.kind === 'compressed-mask' && entry.encoding === 'mask8-raw' && entry.payload.byteLength === 256 * 256)).toBe(true);

    const restoreDrawableTilesChecked = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-layer', kind: 'mask' },
      plan.diff,
      () => ({ restoreDrawableTilesChecked }),
    );

    expect(parts.memoryBytes).toBe(plan.diff.bytes);
    // 4 uniform backup tiles pack to 4 bytes (solid-mask8) + 4 feathered live tiles pack to 1-channel mask8-raw
    // (262,148 bytes total vs 2,097,152 raw RGBA8 tile pair and 286,654,464 full-layer pair).
    expect(parts.memoryBytes).toBe(4 + 4 * 256 * 256);
    expect(parts.memoryBytes).toBeLessThan(4 * 256 * 256 * 4 * 2);
    expect(fullLayerHistoryBytes(docWidth, docHeight)).toBe(286_654_464);

    parts.undo();
    expect(restoreDrawableTilesChecked).toHaveBeenCalledTimes(1);
    const [, , restoredBefore, expectedAfter] = restoreDrawableTilesChecked.mock.calls[0]!;
    expect(restoredBefore).toEqual(plan.diff.before);
    expect(expectedAfter).toEqual(plan.diff.after);
  });
});

describe('full-drawable no-op comparison', () => {
  it('compares exact values in bounded tile pairs, including a partial edge', () => {
    const source = new FakeDrawable(300, 270, () => 0.25);
    const capture = vi.fn((_id: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => source.capture(rects));
    expect(drawableMatchesBackup({ captureTiles: capture }, 'backup', 'live', 300, 270)).toBe(true);
    expect(capture).toHaveBeenCalledTimes(8);
    expect(capture.mock.calls.at(-1)?.[1]).toEqual([{ x: 256, y: 256, width: 44, height: 14 }]);
  });
  it('keeps history for a changed native value and stops at the first changed tile', () => {
    const before = new FakeDrawable(300, 270, () => 0.25);
    const after = new FakeDrawable(300, 270, () => 0.25);
    after.data[0] = 0.25001;
    const capture = vi.fn((id: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => (id === 'backup' ? before : after).capture(rects));
    expect(drawableMatchesBackup({ captureTiles: capture }, 'backup', 'live', 300, 270)).toBe(false);
    expect(capture).toHaveBeenCalledTimes(2);
  });
  it('reads only the grid tiles a promised written rect touches', () => {
    const before = new FakeDrawable(1024, 768, () => 0.25);
    const after = new FakeDrawable(1024, 768, () => 0.25);
    after.data[(300 * 1024 + 600) * 4] = 0.5;
    const capture = vi.fn((id: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => (id === 'backup' ? before : after).capture(rects));
    const ports = { captureTiles: capture };
    expect(drawableMatchesBackup(ports, 'backup', 'live', 1024, 768, { x: 530, y: 270, w: 200, h: 100 })).toBe(false);
    expect(capture.mock.calls.map((call) => call[1][0])).toEqual([
      { x: 512, y: 256, width: 256, height: 256 }, { x: 512, y: 256, width: 256, height: 256 },
    ]);
    capture.mockClear();
    // A rect that misses the changed tile, runs off the drawable and starts between grid lines.
    expect(drawableMatchesBackup(ports, 'backup', 'live', 1024, 768, { x: 700, y: 600, w: 900, h: 900 })).toBe(true);
    expect(capture.mock.calls.map((call) => `${String(call[1][0]?.x)},${String(call[1][0]?.y)}`)).toEqual([
      '512,512', '512,512', '768,512', '768,512',
    ]);
    expect(drawableMatchesBackup(ports, 'backup', 'live', 1024, 768, { x: Number.NaN, y: 0, w: 4, h: 4 })).toBe(false);
  });
  it('keeps history when capture is missing, incomplete or fails', () => {
    expect(drawableMatchesBackup(null, 'backup', 'live', 2, 2)).toBe(false);
    expect(drawableMatchesBackup({ captureTiles: () => [] }, 'backup', 'live', 2, 2)).toBe(false);
    expect(drawableMatchesBackup({ captureTiles: () => { throw new Error('Readback unavailable'); } }, 'backup', 'live', 2, 2)).toBe(false);
  });
});
