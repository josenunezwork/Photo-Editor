import type { RawTextureSnapshotRole, RawTextureSnapshotStorage } from './rawTextureSnapshot';

// Tile rectangles and retained-tile bookkeeping with no WebGL in them. The editor's stroke and history code needs these
// from start-up; the readback and restore code beside them (`rawTextureTileSnapshot.ts`) loads with the first document,
// so nothing here may import it, `rawTextureSnapshot.ts` or `halfPacker.ts` for a value.

/** The retained history unit for raster strokes. Rectangles use editor (top-left)
 * coordinates; WebGL readback/upload uses the derived lower-left `glY`. */
export const RASTER_HISTORY_TILE_SIZE = 256;
export const STROKE_HISTORY_SUBTILE_SIZE = 64;

export function rawTileGlY(textureHeight: number, y: number, height: number): number {
  return textureHeight - (y + height);
}

export type RawTextureTileStorage = RawTextureSnapshotStorage | 'rgba16f-half';

export interface CaptureRawTextureTilesOptions {
  readonly preferHalfFloat?: boolean;
}

export interface RawTextureTileSnapshot {
  readonly role: RawTextureSnapshotRole;
  readonly storage: RawTextureTileStorage;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly glY: number;
  readonly data: Float32Array | Uint16Array | Uint8Array;
}

export function tileRectsForDirtyRect(
  dirty: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
  tileSize = RASTER_HISTORY_TILE_SIZE,
): Array<{ x: number; y: number; width: number; height: number }> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || !Number.isInteger(tileSize) || tileSize <= 0) return [];
  const left = Math.max(0, Math.floor(dirty.x));
  const top = Math.max(0, Math.floor(dirty.y));
  const right = Math.min(width, Math.ceil(dirty.x + dirty.w));
  const bottom = Math.min(height, Math.ceil(dirty.y + dirty.h));
  if (right <= left || bottom <= top) return [];
  const result: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (let y = Math.floor(top / tileSize) * tileSize; y < bottom; y += tileSize) {
    for (let x = Math.floor(left / tileSize) * tileSize; x < right; x += tileSize) {
      result.push({ x, y, width: Math.min(tileSize, width - x), height: Math.min(tileSize, height - y) });
    }
  }
  return result;
}

export interface StrokeCoverageReader {
  readonly width: number;
  readonly height: number;
  coverageAt(x: number, y: number): number;
  rectHasCoverage?(x: number, y: number, width: number, height: number): boolean;
  rectCoverageBounds?(x: number, y: number, width: number, height: number): {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
}

/**
 * How far past a dab's exact footprint a GPU stroke pass may change texels: its float
 * coverage is evaluated on a grid up to 4x coarser than the drawable and upsampled
 * LINEAR. Every undo tile set retained for a GPU stroke is padded by this much, so no
 * texel outside the retained tiles differs from the pre-stroke drawable.
 */
export const GPU_COVERAGE_BLEED_PX = 5;

/** Drops tile-grid cells whose brush coverage is entirely zero. */
export function filterTileRectsByCoverage(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  coverage: Float32Array | StrokeCoverageReader,
  canvasWidth: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  if (!(coverage instanceof Float32Array)) {
    if (coverage.rectHasCoverage) {
      return rects.filter((rect) => coverage.rectHasCoverage!(rect.x, rect.y, rect.width, rect.height));
    }
    return rects.filter((rect) => {
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          if (coverage.coverageAt(x, y) > 0) return true;
        }
      }
      return false;
    });
  }
  return rects.filter((rect) => {
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      const row = y * canvasWidth;
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        if ((coverage[row + x] ?? 0) > 0) return true;
      }
    }
    return false;
  });
}

/** Trims each covered tile cell to the tight bounding box of non-zero coverage inside it. */
export function tightenTileRectsByCoverage(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  coverage: Float32Array | StrokeCoverageReader,
  canvasWidth: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  const result: Array<{ x: number; y: number; width: number; height: number }> = [];
  if (!(coverage instanceof Float32Array)) {
    if (coverage.rectCoverageBounds) {
      for (const rect of rects) {
        const tight = coverage.rectCoverageBounds(rect.x, rect.y, rect.width, rect.height);
        if (tight) result.push(tight);
      }
      return result;
    }
    for (const rect of rects) {
      let minX = rect.x + rect.width;
      let minY = rect.y + rect.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          if (coverage.coverageAt(x, y) > 0) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX) {
        result.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
      }
    }
    return result;
  }

  for (const rect of rects) {
    let minX = rect.x + rect.width;
    let minY = rect.y + rect.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      const row = y * canvasWidth;
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        if ((coverage[row + x] ?? 0) > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX) {
      result.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
    }
  }
  return result;
}

/**
 * Coalesces contiguous axis-aligned tile rectangles into larger strips without
 * adding uncovered pixels, cutting framebuffer blits, typed-array allocations,
 * and per-row copies on large strokes.
 */
export function mergeContiguousTileRects(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  maxMergedHeight = RASTER_HISTORY_TILE_SIZE,
): Array<{ x: number; y: number; width: number; height: number }> {
  if (rects.length <= 1) {
    return rects.map((r) => ({ ...r }));
  }
  const sorted = rects.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const horizontal: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const rect of sorted) {
    const prev = horizontal[horizontal.length - 1];
    if (prev && prev.y === rect.y && prev.height === rect.height && prev.x + prev.width === rect.x) {
      prev.width += rect.width;
    } else {
      horizontal.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    }
  }
  if (horizontal.length <= 1) {
    return horizontal;
  }
  horizontal.sort((a, b) => (a.x - b.x) || (a.width - b.width) || (a.y - b.y));
  const merged: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const strip of horizontal) {
    const prev = merged[merged.length - 1];
    if (
      prev
      && prev.x === strip.x
      && prev.width === strip.width
      && prev.y + prev.height === strip.y
      && prev.height + strip.height <= maxMergedHeight
    ) {
      prev.height += strip.height;
    } else {
      merged.push(strip);
    }
  }
  merged.sort((a, b) => (a.y - b.y) || (a.x - b.x));
  return merged;
}

function bytesEqualFast(left: ArrayBufferView, right: ArrayBufferView): boolean {
  if (left.byteLength !== right.byteLength) return false;
  const byteLength = left.byteLength;
  if ((left.byteOffset & 3) === 0 && (right.byteOffset & 3) === 0) {
    const words = byteLength >>> 2;
    const a32 = new Uint32Array(left.buffer, left.byteOffset, words);
    const b32 = new Uint32Array(right.buffer, right.byteOffset, words);
    for (let i = 0; i < words; i += 1) {
      if (a32[i] !== b32[i]) return false;
    }
    const tailOffset = words << 2;
    if (tailOffset === byteLength) return true;
    const a8 = new Uint8Array(left.buffer, left.byteOffset + tailOffset, byteLength - tailOffset);
    const b8 = new Uint8Array(right.buffer, right.byteOffset + tailOffset, byteLength - tailOffset);
    for (let i = 0; i < a8.length; i += 1) {
      if (a8[i] !== b8[i]) return false;
    }
    return true;
  }
  const a8 = new Uint8Array(left.buffer, left.byteOffset, byteLength);
  const b8 = new Uint8Array(right.buffer, right.byteOffset, byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    if (a8[i] !== b8[i]) return false;
  }
  return true;
}

export function rawTextureTilesEqual(left: readonly RawTextureTileSnapshot[], right: readonly RawTextureTileSnapshot[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const tile = left[index]!;
    const other = right[index];
    if (!other || tile.role !== other.role || tile.storage !== other.storage || tile.x !== other.x || tile.y !== other.y || tile.width !== other.width || tile.height !== other.height || tile.glY !== other.glY || !bytesEqualFast(tile.data, other.data)) {
      return false;
    }
  }
  return true;
}

/** Keeps only changed pairs, so no-op tiles never consume history memory. */
export function pruneIdenticalRawTextureTilePairs(
  before: readonly RawTextureTileSnapshot[],
  after: readonly RawTextureTileSnapshot[],
): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
  if (before.length !== after.length) throw new Error('Raster tile pairs have mismatched lengths.');
  const keptBefore: RawTextureTileSnapshot[] = [];
  const keptAfter: RawTextureTileSnapshot[] = [];
  for (let index = 0; index < before.length; index += 1) {
    const b = before[index]!;
    const a = after[index]!;
    if (!rawTextureTilesEqual([b], [a])) {
      keptBefore.push(b);
      keptAfter.push(a);
    }
  }
  return { before: keptBefore, after: keptAfter };
}

export function rawTextureTilesByteLength(tiles: readonly RawTextureTileSnapshot[]): number {
  return tiles.reduce((total, tile) => total + tile.data.byteLength, 0);
}
