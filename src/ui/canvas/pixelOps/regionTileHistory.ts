/**
 * Byte-bounded raster history for *region-scoped* destructive edits (IMP17 C).
 *
 * The shipped brush path already retains 256 px CPU tile pairs instead of two
 * full-layer GPU snapshots. Every other completed raster gesture (clone/heal,
 * blur/sharpen, smudge, bucket and selection fills) still pinned two full-layer
 * RGBA16F textures per gesture — `width * height * 8 * 2` bytes of VRAM, which
 * gives a 24 MP document an undo depth of one and produces a single 384 MB
 * command that trips the 512 MiB per-tab session gate.
 *
 * This module is the pure, GPU-free core those call sites share:
 *   - deriving a dirty rect from a coverage buffer,
 *   - deciding whether the tile path is actually cheaper than the full-layer
 *     pair (a tile pair is 32 B/px of CPU against 16 B/px of GPU, so a
 *     near-full-layer edit must keep the full-layer fallback),
 *   - capturing and pruning the before/after pair behind a fail-closed port.
 *
 * Nothing here touches WebGL: callers inject `captureTiles`, which is the
 * compositor's checked `captureDrawableTiles` seam.
 */

import { deflateSync, inflateSync } from 'fflate';

import {
  RASTER_HISTORY_TILE_SIZE,
  pruneIdenticalRawTextureTilePairs,
  rawTextureTilesByteLength,
  tileRectsForDirtyRect,
  type RawTextureTileSnapshot,
} from '@/engine/gl/rawTextureTileSnapshot';

/** An axis-aligned sub-rectangle in drawable (top-left origin) pixel space. */
export interface PixelRegionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TileCaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Bytes a completed gesture costs when it retains two full-layer snapshots:
 * RGBA16F is 8 B/px on the GPU, and the command pins both a "before" and an
 * "after" copy. This is the pre-IMP17 estimate every converted site used.
 */
export function fullLayerHistoryBytes(width: number, height: number): number {
  return width * height * 8 * 2;
}

/** Clamps `rect` to a `width` × `height` drawable; `null` when nothing survives. */
export function clampRegionRect(rect: PixelRegionRect, width: number, height: number): PixelRegionRect | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return null;
  }

  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(width, Math.ceil(rect.x + rect.w));
  const bottom = Math.min(height, Math.ceil(rect.y + rect.h));

  if (right <= left || bottom <= top) {
    return null;
  }

  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Bounding box of the non-zero entries of a grayscale RGBA coverage buffer
 * (the `coverageToTextureBytes` encoding: alpha is always 255, so only the red
 * channel carries coverage). Returns `null` for an all-zero buffer.
 */
export function coverageBytesDirtyRect(coverage: Uint8Array, width: number, height: number): PixelRegionRect | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0
    || coverage.length < width * height * 4) {
    return null;
  }

  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * 4;
    let rowHit = false;

    for (let x = 0; x < width; x += 1) {
      if ((coverage[rowStart + x * 4] ?? 0) === 0) {
        continue;
      }

      rowHit = true;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }

    if (rowHit) {
      if (y < y0) y0 = y;
      y1 = y;
    }
  }

  return x1 < x0 || y1 < y0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Tile-grid rectangles covering `rect`, clamped to the drawable. */
export function regionTileRects(
  rect: PixelRegionRect,
  width: number,
  height: number,
  tileSize = RASTER_HISTORY_TILE_SIZE,
): TileCaptureRect[] {
  return tileRectsForDirtyRect(rect, width, height, tileSize);
}

/** Total pixel area a tile-rect list covers. */
export function tileRectsArea(rects: readonly TileCaptureRect[]): number {
  return rects.reduce((total, rect) => total + rect.width * rect.height, 0);
}

/**
 * Layer tiles retain two RGBA float32 readbacks (32 B/px) on the CPU while the
 * full-layer fallback pins two RGBA16F textures at 16 B/px total, so a layer
 * tile diff is cheaper below half the drawable area. Mask tiles are 1-channel
 * 8-bit compressed payloads (at most 2 B/px even before compression) against
 * the same 16 B/px RGBA16F backup pair, so mask tile diffs are always cheaper.
 */
export function regionTilesAreCheaper(
  rects: readonly TileCaptureRect[],
  width: number,
  height: number,
  kind: CompatibleRegionTileTarget['kind'] = 'layer',
): boolean {
  if (rects.length === 0) {
    return false;
  }

  const bytesPerPixel = kind === 'mask' ? 2 : 32;
  return tileRectsArea(rects) * bytesPerPixel < fullLayerHistoryBytes(width, height);
}

/** Extracts the `rect` sub-region of a full-drawable RGBA8 buffer, tightly packed. */
export function imagePixelsRegion(pixels: Uint8Array, width: number, rect: PixelRegionRect): Uint8Array {
  const region = new Uint8Array(rect.w * rect.h * 4);

  for (let row = 0; row < rect.h; row += 1) {
    const sourceStart = ((rect.y + row) * width + rect.x) * 4;
    region.set(pixels.subarray(sourceStart, sourceStart + rect.w * 4), row * rect.w * 4);
  }

  return region;
}

export interface RegionTileDiff {
  before: RawTextureTileSnapshot[];
  after: RawTextureTileSnapshot[];
  /** Retained CPU bytes for the pair — what the history command reports. */
  bytes: number;
}

export interface CompatibleRegionTileTarget {
  readonly layerId: string;
  readonly kind: 'layer' | 'mask';
}

export interface CompatibleRegionTileRestorePorts {
  restoreDrawableTilesChecked?: (
    layerId: string,
    kind: CompatibleRegionTileTarget['kind'],
    desired: readonly RawTextureTileSnapshot[],
    expectedCurrent: readonly RawTextureTileSnapshot[],
  ) => void;
}

export interface CompatibleRegionTileDiffCommandParts {
  dispose: () => void;
  memoryBytes: number;
  redo: () => void;
  undo: () => void;
}

type RetainedTileEntry =
  | { readonly kind: 'raw'; readonly tile: RawTextureTileSnapshot }
  | {
      readonly kind: 'compressed-mask';
      readonly role: RawTextureTileSnapshot['role'];
      readonly storage: 'rgba8';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly glY: number;
      readonly encoding: 'mask8-deflate' | 'mask8-raw' | 'rgba8-deflate' | 'rgba8-raw';
      readonly payload: Uint8Array;
    };

function packRetainedTile(tile: RawTextureTileSnapshot): RetainedTileEntry {
  if (
    tile.role !== 'resource-mask'
    || tile.storage !== 'rgba8'
    || !(tile.data instanceof Uint8Array)
    || tile.data.length !== tile.width * tile.height * 4
  ) {
    return { kind: 'raw', tile: { ...tile } };
  }

  const src = tile.data;
  const pixelCount = tile.width * tile.height;
  let canonicalMask = true;

  for (let index = 0; index < src.length; index += 4) {
    const red = src[index]!;
    if (src[index + 1] !== red || src[index + 2] !== red || src[index + 3] !== 255) {
      canonicalMask = false;
      break;
    }
  }

  if (canonicalMask) {
    const gray = new Uint8Array(pixelCount);
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      gray[pixel] = src[pixel * 4]!;
    }
    const deflated = deflateSync(gray, { level: 1 });
    const useDeflated = deflated.byteLength < gray.byteLength;
    return {
      kind: 'compressed-mask',
      role: tile.role,
      storage: 'rgba8',
      x: tile.x,
      y: tile.y,
      width: tile.width,
      height: tile.height,
      glY: tile.glY,
      encoding: useDeflated ? 'mask8-deflate' : 'mask8-raw',
      payload: useDeflated ? deflated.slice() : gray,
    };
  }

  const deflated = deflateSync(src, { level: 1 });
  const useDeflated = deflated.byteLength < src.byteLength;
  return {
    kind: 'compressed-mask',
    role: tile.role,
    storage: 'rgba8',
    x: tile.x,
    y: tile.y,
    width: tile.width,
    height: tile.height,
    glY: tile.glY,
    encoding: useDeflated ? 'rgba8-deflate' : 'rgba8-raw',
    payload: useDeflated ? deflated.slice() : src.slice(),
  };
}

function unpackRetainedTile(entry: RetainedTileEntry): RawTextureTileSnapshot {
  if (entry.kind === 'raw') {
    return entry.tile;
  }

  if (entry.encoding === 'mask8-deflate' || entry.encoding === 'mask8-raw') {
    const gray = entry.encoding === 'mask8-deflate' ? inflateSync(entry.payload) : entry.payload;
    const pixelCount = entry.width * entry.height;
    const data = new Uint8Array(pixelCount * 4);

    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const value = gray[pixel]!;
      const offset = pixel * 4;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }

    return {
      role: entry.role,
      storage: entry.storage,
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
      glY: entry.glY,
      data,
    };
  }

  const data = entry.encoding === 'rgba8-deflate' ? inflateSync(entry.payload) : entry.payload.slice();
  return {
    role: entry.role,
    storage: entry.storage,
    x: entry.x,
    y: entry.y,
    width: entry.width,
    height: entry.height,
    glY: entry.glY,
    data,
  };
}

function retainedTileEntriesByteLength(entries: readonly RetainedTileEntry[]): number {
  return entries.reduce(
    (total, entry) => total + (entry.kind === 'raw' ? entry.tile.data.byteLength : entry.payload.byteLength),
    0,
  );
}

/**
 * Owns replay and retirement for a tile pair already admitted by the planner.
 *
 * The caller keeps every policy decision: capture, compatibility, fallback,
 * store publication and selection accounting. Array containers and snapshot
 * descriptors are copied at admission while their typed-array buffers transfer
 * by retention contract (or compress down to 1-channel 8-bit mask payloads). A
 * live restore port is resolved for every replay, so renderer replacement is
 * honored and a failed replay remains retryable.
 */
export function createCompatibleRegionTileDiffCommandParts(
  target: CompatibleRegionTileTarget,
  diff: RegionTileDiff,
  resolveRestorePorts: () => CompatibleRegionTileRestorePorts | null | undefined,
): CompatibleRegionTileDiffCommandParts {
  const retainedTarget = { layerId: target.layerId, kind: target.kind } as const;
  let owner: {
    before: RetainedTileEntry[];
    after: RetainedTileEntry[];
  } | null = {
    before: diff.before.map(packRetainedTile),
    after: diff.after.map(packRetainedTile),
  };
  const memoryBytes = retainedTileEntriesByteLength(owner.before) + retainedTileEntriesByteLength(owner.after);

  const restoreChecked = (direction: 'redo' | 'undo') => {
    const retained = owner;

    // Retirement must fail before touching the live renderer. A missing or
    // failed renderer leaves ownership intact so the same History action can
    // be retried after the bridge recovers.
    if (!retained) {
      throw new Error('Retained raster tile history has been disposed.');
    }

    const ports = resolveRestorePorts();

    if (!ports?.restoreDrawableTilesChecked) {
      throw new Error('Checked raster tile restore is unavailable.');
    }

    const beforeTiles = retained.before.map(unpackRetainedTile);
    const afterTiles = retained.after.map(unpackRetainedTile);

    if (direction === 'redo') {
      ports.restoreDrawableTilesChecked(retainedTarget.layerId, retainedTarget.kind, afterTiles, beforeTiles);
    } else {
      ports.restoreDrawableTilesChecked(retainedTarget.layerId, retainedTarget.kind, beforeTiles, afterTiles);
    }
  };

  return {
    redo: () => restoreChecked('redo'),
    undo: () => restoreChecked('undo'),
    memoryBytes,
    dispose: () => {
      owner = null;
    },
  };
}

export type RegionTileHistoryPlan =
  /** Retain this pruned pair instead of two full-layer snapshots. */
  | { status: 'tiles'; diff: RegionTileDiff }
  /** Every covered tile is byte-identical: the gesture changed nothing. */
  | { status: 'no-op' }
  /** No usable tile path — the caller keeps its full-layer snapshot fallback. */
  | { status: 'unavailable' };

export interface RegionTileCapturePorts {
  /** Reads the tile grid from one resource id (a backup, or the live drawable). */
  captureTiles: (sourceId: string, rects: readonly TileCaptureRect[]) => RawTextureTileSnapshot[];
}

/**
 * Builds the retained before/after tile pair for a completed region edit.
 *
 * Fail-closed by construction: any missing port, degenerate rect, incomplete
 * capture, or thrown GL error yields `unavailable`, and the caller must then
 * publish its existing full-layer snapshot command. Capture is the only fallible
 * phase — once this returns `tiles`, publication is unconditional.
 */
export function planRegionTileHistory(
  ports: RegionTileCapturePorts | null | undefined,
  beforeSourceId: string,
  afterSourceId: string,
  rect: PixelRegionRect | null,
  width: number,
  height: number,
  tileSize = RASTER_HISTORY_TILE_SIZE,
  kind: CompatibleRegionTileTarget['kind'] = 'layer',
): RegionTileHistoryPlan {
  if (!rect) {
    return { status: 'unavailable' };
  }

  const clamped = clampRegionRect(rect, width, height);

  return clamped
    ? planRegionTileHistoryFromRects(
      ports,
      beforeSourceId,
      afterSourceId,
      regionTileRects(clamped, width, height, tileSize),
      width,
      height,
      kind,
    )
    : { status: 'unavailable' };
}

/**
 * Same contract as {@link planRegionTileHistory} for callers that already hold a
 * tile-rect list — for example a stroke that pruned whole grid cells whose brush
 * coverage is zero.
 */
export function planRegionTileHistoryFromRects(
  ports: RegionTileCapturePorts | null | undefined,
  beforeSourceId: string,
  afterSourceId: string,
  rects: readonly TileCaptureRect[],
  width: number,
  height: number,
  kind: CompatibleRegionTileTarget['kind'] = 'layer',
): RegionTileHistoryPlan {
  if (!ports || rects.length === 0 || !regionTilesAreCheaper(rects, width, height, kind)) {
    return { status: 'unavailable' };
  }

  try {
    const before = ports.captureTiles(beforeSourceId, rects);
    const after = ports.captureTiles(afterSourceId, rects);

    if (before.length !== rects.length || after.length !== rects.length) {
      return { status: 'unavailable' };
    }

    // A "before" snapshot read from a backup resource and an "after" snapshot
    // read from the live drawable must agree on storage and role before any
    // tile diff can be published.
    if (before.some((tile, index) => tile.storage !== after[index]?.storage || tile.role !== after[index]?.role)) {
      return { status: 'unavailable' };
    }

    const pruned = pruneIdenticalRawTextureTilePairs(before, after);

    if (pruned.before.length === 0) {
      return { status: 'no-op' };
    }

    const packedBytes = pruned.before.some((tile) => tile.role === 'resource-mask' && tile.storage === 'rgba8')
      ? retainedTileEntriesByteLength(pruned.before.map(packRetainedTile))
        + retainedTileEntriesByteLength(pruned.after.map(packRetainedTile))
      : rawTextureTilesByteLength(pruned.before) + rawTextureTilesByteLength(pruned.after);

    return {
      status: 'tiles',
      diff: {
        before: pruned.before,
        after: pruned.after,
        bytes: packedBytes,
      },
    };
  } catch {
    return { status: 'unavailable' };
  }
}
