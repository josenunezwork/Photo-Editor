import type { StrokeCoverageReader } from '@/engine/gl/rawTextureTileSnapshot';
import { selectionValueAt, type Selection } from '@/model/Selection';
import { sourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { followDirectionAngle, sampleTip, type BrushTip } from './brushTip';

const SPARSE_COVERAGE_TILE_SHIFT = 8;
const SPARSE_COVERAGE_TILE_SIZE = 1 << SPARSE_COVERAGE_TILE_SHIFT;
const SPARSE_COVERAGE_TILE_MASK = SPARSE_COVERAGE_TILE_SIZE - 1;
const SPARSE_COVERAGE_TILE_AREA = SPARSE_COVERAGE_TILE_SIZE * SPARSE_COVERAGE_TILE_SIZE;
const SPARSE_COVERAGE_MIN_PIXELS = 512 * 512 + 1;

interface StrokeCoverageBacking {
  readonly width: number;
  readonly height: number;
  readonly tilesX: number;
  flat: Float32Array | null;
  tiles: Map<number, Float32Array> | null;
  hasNonZero: boolean;
  externalFlatRead: boolean;
}

const strokeCoverageBackings = new WeakMap<BrushStroke, StrokeCoverageBacking>();

function createStrokeCoverageBacking(width: number, height: number): StrokeCoverageBacking {
  const totalPixels = width * height;
  if (totalPixels >= SPARSE_COVERAGE_MIN_PIXELS) {
    return {
      width,
      height,
      tilesX: Math.ceil(width / SPARSE_COVERAGE_TILE_SIZE),
      flat: null,
      tiles: new Map<number, Float32Array>(),
      hasNonZero: false,
      externalFlatRead: false,
    };
  }
  return {
    width,
    height,
    tilesX: Math.max(1, Math.ceil(width / SPARSE_COVERAGE_TILE_SIZE)),
    flat: new Float32Array(totalPixels),
    tiles: null,
    hasNonZero: false,
    externalFlatRead: false,
  };
}

function materializeFlatCoverage(backing: StrokeCoverageBacking): Float32Array {
  backing.externalFlatRead = true;
  if (backing.flat) {
    return backing.flat;
  }
  const flat = new Float32Array(backing.width * backing.height);
  if (backing.tiles) {
    for (const [key, tile] of backing.tiles) {
      const tileY = Math.floor(key / backing.tilesX);
      const tileX = key - tileY * backing.tilesX;
      const baseX = tileX << SPARSE_COVERAGE_TILE_SHIFT;
      const baseY = tileY << SPARSE_COVERAGE_TILE_SHIFT;
      const copyW = Math.min(SPARSE_COVERAGE_TILE_SIZE, backing.width - baseX);
      const copyH = Math.min(SPARSE_COVERAGE_TILE_SIZE, backing.height - baseY);
      for (let row = 0; row < copyH; row += 1) {
        const srcOffset = row << SPARSE_COVERAGE_TILE_SHIFT;
        const dstOffset = (baseY + row) * backing.width + baseX;
        flat.set(tile.subarray(srcOffset, srcOffset + copyW), dstOffset);
      }
    }
    backing.tiles = null;
  }
  backing.flat = flat;
  return flat;
}

function attachStrokeCoverageBacking(stroke: BrushStroke, backing: StrokeCoverageBacking): void {
  strokeCoverageBackings.set(stroke, backing);
  Object.defineProperty(stroke, 'coverage', {
    enumerable: true,
    configurable: true,
    get: () => materializeFlatCoverage(backing),
    set: (value: Float32Array) => {
      backing.flat = value;
      backing.tiles = null;
      backing.externalFlatRead = true;
      backing.hasNonZero = false;
    },
  });
}

function backingCoverageAt(backing: StrokeCoverageBacking, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= backing.width || y >= backing.height) return 0;
  if (backing.flat) {
    return backing.flat[y * backing.width + x] ?? 0;
  }
  const tileX = x >>> SPARSE_COVERAGE_TILE_SHIFT;
  const tileY = y >>> SPARSE_COVERAGE_TILE_SHIFT;
  const tile = backing.tiles?.get(tileY * backing.tilesX + tileX);
  if (!tile) return 0;
  return tile[((y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT) + (x & SPARSE_COVERAGE_TILE_MASK)] ?? 0;
}

function backingRectHasCoverage(backing: StrokeCoverageBacking, rx: number, ry: number, rw: number, rh: number): boolean {
  if (!backing.hasNonZero && !backing.externalFlatRead) return false;
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(backing.width, rx + rw);
  const y1 = Math.min(backing.height, ry + rh);
  if (x1 <= x0 || y1 <= y0) return false;
  if (backing.flat) {
    for (let y = y0; y < y1; y += 1) {
      const row = y * backing.width;
      for (let x = x0; x < x1; x += 1) {
        if ((backing.flat[row + x] ?? 0) > 0) return true;
      }
    }
    return false;
  }
  if (!backing.tiles || backing.tiles.size === 0) return false;
  const minTileX = x0 >>> SPARSE_COVERAGE_TILE_SHIFT;
  const maxTileX = (x1 - 1) >>> SPARSE_COVERAGE_TILE_SHIFT;
  const minTileY = y0 >>> SPARSE_COVERAGE_TILE_SHIFT;
  const maxTileY = (y1 - 1) >>> SPARSE_COVERAGE_TILE_SHIFT;
  for (let ty = minTileY; ty <= maxTileY; ty += 1) {
    const tileBaseY = ty << SPARSE_COVERAGE_TILE_SHIFT;
    const ly0 = Math.max(0, y0 - tileBaseY);
    const ly1 = Math.min(SPARSE_COVERAGE_TILE_SIZE, y1 - tileBaseY);
    for (let tx = minTileX; tx <= maxTileX; tx += 1) {
      const tile = backing.tiles.get(ty * backing.tilesX + tx);
      if (!tile) continue;
      const tileBaseX = tx << SPARSE_COVERAGE_TILE_SHIFT;
      const lx0 = Math.max(0, x0 - tileBaseX);
      const lx1 = Math.min(SPARSE_COVERAGE_TILE_SIZE, x1 - tileBaseX);
      for (let ly = ly0; ly < ly1; ly += 1) {
        const row = ly << SPARSE_COVERAGE_TILE_SHIFT;
        for (let lx = lx0; lx < lx1; lx += 1) {
          if ((tile[row + lx] ?? 0) > 0) return true;
        }
      }
    }
  }
  return false;
}

function backingRectCoverageBounds(
  backing: StrokeCoverageBacking,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): { x: number; y: number; width: number; height: number } | null {
  if (!backing.hasNonZero && !backing.externalFlatRead) return null;
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(backing.width, rx + rw);
  const y1 = Math.min(backing.height, ry + rh);
  if (x1 <= x0 || y1 <= y0) return null;
  let minX = x1;
  let minY = y1;
  let maxX = -1;
  let maxY = -1;
  if (backing.flat) {
    for (let y = y0; y < y1; y += 1) {
      const row = y * backing.width;
      for (let x = x0; x < x1; x += 1) {
        if ((backing.flat[row + x] ?? 0) > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return maxX < minX ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  if (!backing.tiles || backing.tiles.size === 0) return null;
  const minTileX = x0 >>> SPARSE_COVERAGE_TILE_SHIFT;
  const maxTileX = (x1 - 1) >>> SPARSE_COVERAGE_TILE_SHIFT;
  const minTileY = y0 >>> SPARSE_COVERAGE_TILE_SHIFT;
  const maxTileY = (y1 - 1) >>> SPARSE_COVERAGE_TILE_SHIFT;
  for (let ty = minTileY; ty <= maxTileY; ty += 1) {
    const tileBaseY = ty << SPARSE_COVERAGE_TILE_SHIFT;
    const ly0 = Math.max(0, y0 - tileBaseY);
    const ly1 = Math.min(SPARSE_COVERAGE_TILE_SIZE, y1 - tileBaseY);
    for (let tx = minTileX; tx <= maxTileX; tx += 1) {
      const tile = backing.tiles.get(ty * backing.tilesX + tx);
      if (!tile) continue;
      const tileBaseX = tx << SPARSE_COVERAGE_TILE_SHIFT;
      const lx0 = Math.max(0, x0 - tileBaseX);
      const lx1 = Math.min(SPARSE_COVERAGE_TILE_SIZE, x1 - tileBaseX);
      for (let ly = ly0; ly < ly1; ly += 1) {
        const row = ly << SPARSE_COVERAGE_TILE_SHIFT;
        const py = tileBaseY + ly;
        for (let lx = lx0; lx < lx1; lx += 1) {
          if ((tile[row + lx] ?? 0) > 0) {
            const px = tileBaseX + lx;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }
    }
  }
  return maxX < minX ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export type PaintToolKind = 'brush' | 'pencil' | 'eraser';

export interface BrushOptions {
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  spacing: number;
  kind: PaintToolKind;
  tip?: BrushTip | null;
  tipAngle?: number;
  tipFollowDirection?: boolean;
}

export interface BrushSample {
  x: number;
  y: number;
  pressure: number;
}

export interface StrokeBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface BrushStroke {
  width: number;
  height: number;
  documentOffset: {
    x: number;
    y: number;
  };
  rotation: number;
  displaySize: { w: number; h: number };
  coverage: Float32Array;
  last: BrushSample;
  distanceSinceLastDab: number;
  /** Permanent gesture footprint. History and full restyles must use this. */
  bounds: StrokeBounds | null;
  /** Pixels whose coverage changed since the last GPU upload. */
  pendingBounds?: StrokeBounds | null;
  /** Per-primary-stroke reusable RGBA encoder storage. */
  coverageScratch?: Uint8Array;
}

export function beginBrushStroke(
  width: number,
  height: number,
  documentOffset: { x: number; y: number },
  sample: BrushSample,
  options: BrushOptions,
  selection: Selection | null,
  rotationOrGeometry: number | RasterLayerGeometry = 0,
): BrushStroke {
  const geometry: RasterLayerGeometry = typeof rotationOrGeometry === 'number'
    ? {
        offset: documentOffset,
        rotation: rotationOrGeometry,
        size: { w: width, h: height },
        sourceSize: { w: width, h: height },
      }
    : rotationOrGeometry;
  const backing = createStrokeCoverageBacking(width, height);
  const stroke: BrushStroke = {
    width,
    height,
    documentOffset,
    rotation: geometry.rotation,
    displaySize: { ...geometry.size },
    coverage: backing.flat ?? new Float32Array(0),
    last: sample,
    distanceSinceLastDab: 0,
    bounds: null,
    pendingBounds: null,
  };
  attachStrokeCoverageBacking(stroke, backing);
  stampDab(stroke, sample, options, selection, 0);
  return stroke;
}

/**
 * Create a sibling stroke that SHARES `source`'s coverage buffer (and geometry) but keeps
 * its own polyline continuity (`last`/`distanceSinceLastDab`) and bounds. Used by symmetry
 * painting for each mirror image: every mirrored dab composites into the one shared coverage
 * buffer — so a symmetric stroke is a single undo snapshot — while each image interpolates its
 * own dab spacing independently of the others.
 */
export function forkBrushStroke(
  source: BrushStroke,
  sample: BrushSample,
  options: BrushOptions,
  selection: Selection | null,
): BrushStroke {
  const sourceBacking = strokeCoverageBackings.get(source);
  const stroke: BrushStroke = {
    width: source.width,
    height: source.height,
    documentOffset: source.documentOffset,
    rotation: source.rotation,
    displaySize: source.displaySize,
    coverage: sourceBacking ? (sourceBacking.flat ?? new Float32Array(0)) : source.coverage,
    last: sample,
    distanceSinceLastDab: 0,
    bounds: null,
    pendingBounds: null,
  };
  if (sourceBacking) {
    attachStrokeCoverageBacking(stroke, sourceBacking);
  }
  stampDab(stroke, sample, options, selection, 0);
  return stroke;
}

export function strokeHasCoverage(stroke: BrushStroke): boolean {
  const backing = strokeCoverageBackings.get(stroke);
  if (!backing) {
    return stroke.coverage.some((value) => value > 0);
  }
  if (!backing.externalFlatRead) {
    return backing.hasNonZero;
  }
  return backing.hasNonZero || (backing.flat?.some((value) => value > 0) ?? false);
}

export function strokeCoverageAt(stroke: BrushStroke, x: number, y: number): number {
  const backing = strokeCoverageBackings.get(stroke);
  if (backing) {
    return backingCoverageAt(backing, x, y);
  }
  if (x < 0 || y < 0 || x >= stroke.width || y >= stroke.height) return 0;
  return stroke.coverage[y * stroke.width + x] ?? 0;
}

const sparseReaderBackings = new WeakMap<StrokeCoverageReader, StrokeCoverageBacking>();

export function strokeCoverageSource(stroke: BrushStroke): Float32Array | StrokeCoverageReader {
  const backing = strokeCoverageBackings.get(stroke);
  if (backing && !backing.flat && backing.tiles) {
    const reader: StrokeCoverageReader = {
      width: backing.width,
      height: backing.height,
      coverageAt: (x, y) => backingCoverageAt(backing, x, y),
      rectHasCoverage: (rx, ry, rw, rh) => backingRectHasCoverage(backing, rx, ry, rw, rh),
      rectCoverageBounds: (rx, ry, rw, rh) => backingRectCoverageBounds(backing, rx, ry, rw, rh),
    };
    sparseReaderBackings.set(reader, backing);
    return reader;
  }
  return stroke.coverage;
}

export function extendBrushStroke(stroke: BrushStroke, sample: BrushSample, options: BrushOptions, selection: Selection | null): void {
  const dx = sample.x - stroke.last.x;
  const dy = sample.y - stroke.last.y;
  const displayDx = dx * stroke.displaySize.w / Math.max(1, stroke.width);
  const displayDy = dy * stroke.displaySize.h / Math.max(1, stroke.height);
  const distance = Math.hypot(displayDx, displayDy);
  const directionAngle = followDirectionAngle(displayDx, displayDy);
  const pitch = Math.max(0.5, options.size * Math.max(1, options.spacing) / 100);

  if (distance <= 0.0001) {
    return;
  }

  let next = pitch - stroke.distanceSinceLastDab;

  while (next <= distance) {
    const t = next / distance;
    stampDab(
      stroke,
      {
        x: stroke.last.x + dx * t,
        y: stroke.last.y + dy * t,
        pressure: stroke.last.pressure + (sample.pressure - stroke.last.pressure) * t,
      },
      options,
      selection,
      directionAngle,
    );
    next += pitch;
  }

  stroke.distanceSinceLastDab = (stroke.distanceSinceLastDab + distance) % pitch;
  stroke.last = sample;
}

export function coverageToTextureBytes(coverage: Float32Array): Uint8Array {
  const pixels = new Uint8Array(coverage.length * 4);

  for (let index = 0; index < coverage.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, coverage[index] ?? 0)) * 255);
    const offset = index * 4;
    pixels[offset] = value;
    pixels[offset + 1] = value;
    pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  }

  return pixels;
}

/** A clamped, non-empty axis-aligned sub-rectangle in stroke/source pixel space. */
export interface StrokeDirtyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Derive the stroke's dirty sub-rectangle (inclusive bounds → x/y/w/h) clamped to the
 * coverage buffer. Returns `null` when the stroke has touched nothing (degenerate/empty),
 * signalling callers to fall back to the full-canvas coverage path.
 */
export function strokeDirtyRect(stroke: BrushStroke): StrokeDirtyRect | null {
  return boundsToDirtyRect(stroke.width, stroke.height, stroke.bounds);
}

/** The resettable changed-since-flush footprint, independent of history bounds. */
export function strokePendingDirtyRect(stroke: BrushStroke): StrokeDirtyRect | null {
  return boundsToDirtyRect(stroke.width, stroke.height, stroke.pendingBounds ?? null);
}

function boundsToDirtyRect(width: number, height: number, bounds: StrokeBounds | null): StrokeDirtyRect | null {

  if (!bounds) {
    return null;
  }

  const maxX = width - 1;
  const maxY = height - 1;

  if (maxX < 0 || maxY < 0) {
    return null;
  }

  const x0 = Math.max(0, Math.min(bounds.x0, bounds.x1));
  const y0 = Math.max(0, Math.min(bounds.y0, bounds.y1));
  const x1 = Math.min(maxX, Math.max(bounds.x0, bounds.x1));
  const y1 = Math.min(maxY, Math.max(bounds.y0, bounds.y1));

  if (x1 < x0 || y1 < y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Union the dirty sub-rectangles of several strokes that share one coverage buffer (e.g. a
 * symmetry stroke's primary + mirror images). Returns the smallest rect covering every stroke's
 * touched pixels, or `null` when none of them touched anything (callers fall back to full-canvas).
 */
export function combinedStrokeDirtyRect(strokes: readonly BrushStroke[]): StrokeDirtyRect | null {
  return combinedStrokeRects(strokes, strokeDirtyRect);
}

/** Union every symmetry sibling's changed-since-flush footprint. */
export function combinedPendingStrokeDirtyRect(strokes: readonly BrushStroke[]): StrokeDirtyRect | null {
  return combinedStrokeRects(strokes, strokePendingDirtyRect);
}

function combinedStrokeRects(
  strokes: readonly BrushStroke[],
  rectForStroke: (stroke: BrushStroke) => StrokeDirtyRect | null,
): StrokeDirtyRect | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;

  for (const stroke of strokes) {
    const rect = rectForStroke(stroke);

    if (!rect) {
      continue;
    }

    x0 = Math.min(x0, rect.x);
    y0 = Math.min(y0, rect.y);
    x1 = Math.max(x1, rect.x + rect.w - 1);
    y1 = Math.max(y1, rect.y + rect.h - 1);
  }

  if (x1 < x0 || y1 < y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Mark all sibling footprints consumed after their shared coverage upload. */
export function clearPendingStrokeBounds(strokes: readonly BrushStroke[]): void {
  for (const stroke of strokes) {
    stroke.pendingBounds = null;
  }
}

/**
 * Encode only the `rect` sub-region of `coverage` (row-major, `width` wide) into a tightly
 * packed grayscale RGBA prefix of `rect.w * rect.h * 4` bytes. A supplied scratch buffer
 * may retain spare capacity. Rows/columns outside the rect are never visited, so the cost
 * scales with the stroke's dirty area, not the canvas.
 */
export function coverageToTextureBytesRegion(
  coverage: Float32Array | StrokeCoverageReader,
  width: number,
  rect: StrokeDirtyRect,
  scratch?: Uint8Array,
): Uint8Array {
  const required = rect.w * rect.h * 4;
  // Returning the complete scratch buffer is intentional: WebGL uploads only the
  // requested rect's bytes, while retaining capacity avoids an allocation for each move.
  const pixels = scratch && scratch.length >= required
    ? scratch
    : new Uint8Array(Math.max(required, scratch ? scratch.length * 2 : required));

  if (!(coverage instanceof Float32Array)) {
    const backing = sparseReaderBackings.get(coverage);
    if (backing && !backing.flat && backing.tiles) {
      const tiles = backing.tiles;
      const tilesX = backing.tilesX;
      for (let row = 0; row < rect.h; row += 1) {
        const y = rect.y + row;
        const tileY = y >>> SPARSE_COVERAGE_TILE_SHIFT;
        const localYOffset = (y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT;
        const destRow = row * rect.w * 4;
        let col = 0;
        while (col < rect.w) {
          const x = rect.x + col;
          const tileX = x >>> SPARSE_COVERAGE_TILE_SHIFT;
          const localX = x & SPARSE_COVERAGE_TILE_MASK;
          const span = Math.min(rect.w - col, SPARSE_COVERAGE_TILE_SIZE - localX);
          const tile = tiles.get(tileY * tilesX + tileX);
          if (!tile) {
            for (let s = 0; s < span; s += 1) {
              const offset = destRow + (col + s) * 4;
              pixels[offset] = 0;
              pixels[offset + 1] = 0;
              pixels[offset + 2] = 0;
              pixels[offset + 3] = 255;
            }
          } else {
            const tileRow = localYOffset + localX;
            for (let s = 0; s < span; s += 1) {
              const value = Math.round(Math.min(1, Math.max(0, tile[tileRow + s] ?? 0)) * 255);
              const offset = destRow + (col + s) * 4;
              pixels[offset] = value;
              pixels[offset + 1] = value;
              pixels[offset + 2] = value;
              pixels[offset + 3] = 255;
            }
          }
          col += span;
        }
      }
      return pixels;
    }
    for (let row = 0; row < rect.h; row += 1) {
      const y = rect.y + row;
      const destRow = row * rect.w * 4;
      for (let col = 0; col < rect.w; col += 1) {
        const value = Math.round(Math.min(1, Math.max(0, coverage.coverageAt(rect.x + col, y))) * 255);
        const offset = destRow + col * 4;
        pixels[offset] = value;
        pixels[offset + 1] = value;
        pixels[offset + 2] = value;
        pixels[offset + 3] = 255;
      }
    }
    return pixels;
  }

  for (let row = 0; row < rect.h; row += 1) {
    const sourceRow = (rect.y + row) * width + rect.x;
    const destRow = row * rect.w * 4;

    for (let col = 0; col < rect.w; col += 1) {
      const value = Math.round(Math.min(1, Math.max(0, coverage[sourceRow + col] ?? 0)) * 255);
      const offset = destRow + col * 4;
      pixels[offset] = value;
      pixels[offset + 1] = value;
      pixels[offset + 2] = value;
      pixels[offset + 3] = 255;
    }
  }

  return pixels;
}

function stampDab(stroke: BrushStroke, sample: BrushSample, options: BrushOptions, selection: Selection | null, directionAngle: number): void {
  const pressure = Math.min(1, Math.max(0.05, sample.pressure || 1));
  const radius = Math.max(0.5, options.size * pressure * 0.5);
  let radiusX = Math.max(0.5, radius * stroke.width / Math.max(1, stroke.displaySize.w));
  let radiusY = Math.max(0.5, radius * stroke.height / Math.max(1, stroke.displaySize.h));
  const flow = Math.min(1, Math.max(0, options.flow / 100)) * pressure;
  const tip = options.kind === 'pencil' ? null : options.tip;
  if (tip) {
    const largestTipEdge = Math.max(tip.width, tip.height);
    radiusX *= tip.width / largestTipEdge;
    radiusY *= tip.height / largestTipEdge;
  }
  const tipAngle = ((options.tipAngle ?? 0) * Math.PI / 180) + (options.tipFollowDirection ? directionAngle : 0);
  const tipCosine = Math.cos(-tipAngle);
  const tipSine = Math.sin(-tipAngle);
  const extentX = tip ? Math.abs(tipCosine) * radiusX + Math.abs(tipSine) * radiusY : radiusX;
  const extentY = tip ? Math.abs(tipSine) * radiusX + Math.abs(tipCosine) * radiusY : radiusY;
  const minX = Math.max(0, Math.floor(sample.x - extentX - 1));
  const minY = Math.max(0, Math.floor(sample.y - extentY - 1));
  const maxX = Math.min(stroke.width - 1, Math.ceil(sample.x + extentX + 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(sample.y + extentY + 1));
  const hardness = options.kind === 'pencil' ? 1 : Math.min(1, Math.max(0, options.hardness / 100));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);
  const edge = 1 / Math.max(0.5, Math.min(radiusX, radiusY));
  const backing = strokeCoverageBackings.get(stroke);
  const sparseTiles = backing && !backing.flat ? backing.tiles : null;
  const flatCoverage = sparseTiles ? null : (backing?.flat ?? stroke.coverage);
  const selectionGeometry: RasterLayerGeometry | null = selection
    ? {
        offset: stroke.documentOffset,
        rotation: stroke.rotation,
        size: stroke.displaySize,
        sourceSize: { w: stroke.width, h: stroke.height },
      }
    : null;
  let pendingX0 = Infinity;
  let pendingY0 = Infinity;
  let pendingX1 = -1;
  let pendingY1 = -1;

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * stroke.width;
    const tileY = y >>> SPARSE_COVERAGE_TILE_SHIFT;
    const localYOffset = (y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT;
    let cachedTileX = -1;
    let cachedTile: Float32Array | null = null;
    let changedRowX0 = Infinity;
    let changedRowX1 = -1;

    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - sample.x;
      const dy = y + 0.5 - sample.y;
      const distance = Math.hypot(dx / radiusX, dy / radiusY);
      let mask: number;
      if (tip) {
        const localX = dx * tipCosine - dy * tipSine;
        const localY = dx * tipSine + dy * tipCosine;
        const u = 0.5 + localX / (radiusX * 2);
        const v = 0.5 + localY / (radiusY * 2);
        mask = sampleTip(tip, u, v);
      } else {
        mask = options.kind === 'pencil'
          ? distance <= 1 ? 1 : 0
          : brushValue(distance, edge, exponent);
      }

      if (mask <= 0) {
        continue;
      }

      let dab = mask;
      if (selectionGeometry) {
        const documentPoint = sourceToDocumentPoint(selectionGeometry, { x: x + 0.5, y: y + 0.5 });
        dab *= selectionValueAt(selection, documentPoint.x, documentPoint.y);
      }

      if (dab <= 0) {
        continue;
      }

      if (sparseTiles && backing) {
        const tileX = x >>> SPARSE_COVERAGE_TILE_SHIFT;
        if (tileX !== cachedTileX) {
          cachedTileX = tileX;
          const tileKey = tileY * backing.tilesX + tileX;
          let tile = sparseTiles.get(tileKey);
          if (!tile) {
            tile = new Float32Array(SPARSE_COVERAGE_TILE_AREA);
            sparseTiles.set(tileKey, tile);
          }
          cachedTile = tile;
        }
        const localIndex = localYOffset + (x & SPARSE_COVERAGE_TILE_MASK);
        const current = cachedTile![localIndex] ?? 0;
        if (flow > current) {
          const next = Math.min(flow, current + (flow - current) * dab);
          cachedTile![localIndex] = next;
          const stored = cachedTile![localIndex]!;
          if (stored > 0) backing.hasNonZero = true;
          if (stored !== current) {
            if (changedRowX0 === Infinity) changedRowX0 = x;
            changedRowX1 = x;
          }
        } else if (current > 0) {
          backing.hasNonZero = true;
        }
      } else {
        const index = row + x;
        const current = flatCoverage![index] ?? 0;

        if (flow > current) {
          const next = Math.min(flow, current + (flow - current) * dab);
          flatCoverage![index] = next;
          const stored = flatCoverage![index]!;
          if (backing && stored > 0) backing.hasNonZero = true;
          if (stored !== current) {
            if (changedRowX0 === Infinity) changedRowX0 = x;
            changedRowX1 = x;
          }
        } else if (backing && current > 0) {
          backing.hasNonZero = true;
        }
      }

      extendBounds(stroke, x, y);
    }

    // X increases within a row, so first/last changed columns give the exact
    // pending rectangle without a second bounds-object update for every pixel.
    if (changedRowX1 >= 0) {
      pendingX0 = Math.min(pendingX0, changedRowX0);
      pendingX1 = Math.max(pendingX1, changedRowX1);
      if (pendingY0 === Infinity) pendingY0 = y;
      pendingY1 = y;
    }
  }

  if (pendingY1 >= 0) {
    extendPendingBounds(stroke, pendingX0, pendingY0);
    extendPendingBounds(stroke, pendingX1, pendingY1);
  }
}

function brushValue(normalizedDistance: number, normalizedEdge: number, exponent: number): number {
  if (normalizedDistance >= 1 + normalizedEdge) {
    return 0;
  }

  const f = Math.min(1, Math.max(0, normalizedDistance ** exponent));
  return f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
}

function extendBounds(stroke: BrushStroke, x: number, y: number): void {
  if (!stroke.bounds) {
    stroke.bounds = { x0: x, y0: y, x1: x, y1: y };
    return;
  }

  stroke.bounds.x0 = Math.min(stroke.bounds.x0, x);
  stroke.bounds.y0 = Math.min(stroke.bounds.y0, y);
  stroke.bounds.x1 = Math.max(stroke.bounds.x1, x);
  stroke.bounds.y1 = Math.max(stroke.bounds.y1, y);
}

function extendPendingBounds(stroke: BrushStroke, x: number, y: number): void {
  const bounds = stroke.pendingBounds;

  if (!bounds) {
    stroke.pendingBounds = { x0: x, y0: y, x1: x, y1: y };
    return;
  }

  bounds.x0 = Math.min(bounds.x0, x);
  bounds.y0 = Math.min(bounds.y0, y);
  bounds.x1 = Math.max(bounds.x1, x);
  bounds.y1 = Math.max(bounds.y1, y);
}
