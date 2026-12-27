import {
  GPU_COVERAGE_BLEED_PX,
  mergeContiguousTileRects,
  STROKE_HISTORY_SUBTILE_SIZE,
  type StrokeCoverageReader,
} from '@/engine/gl/rasterTileRects';
import { selectionValueAt, type Selection } from '@/model/Selection';
import type { BrushPressureMode } from '@/model/EditorValueTypes';
import { prepareSourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { followDirectionAngle, type BrushTip } from './brushTip';
import { dabRectTouchesSelection, forEachClippedDabTexel, selectionClipTexelShift, type StrokeSelectionClip } from './strokeSelectionClip';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Sparse Coverage Backing           — Tile and lookup constants, the dab record and the per-stroke tiles that stand in for a flat coverage buffer.
//   2. Stroke Types and Creation         — Tool, option, sample and stroke shapes; beginBrushStroke and the symmetry sibling forkBrushStroke.
//   3. Coverage Reading                  — strokeHasCoverage, strokeCoverageAt and the sparse readers that walk only allocated tiles.
//   4. Stroke Extension and Dab Spacing  — extendBrushStroke, pen pressure, dab pitch and walkDabPositions along a segment.
//   5. Dirty Rectangles and Pending Dabs — Whole-buffer bytes, stroke and sibling footprints, and the dabs a GPU flush consumes.
//   6. History Tile Rectangles           — Tight and grid-snapped tile rectangles built from per-subtile dab bounds.
//   7. Region Upload and Readback        — Coverage bytes and float coverage for one sub-rectangle of the stroke.
//   8. Dab Rasterization into Tiles      — Falloff tables, subtile bounds, deferred GPU dabs and the tiled CPU rasterizers.
//   9. Dab Stamping                      — stampDab with tip, transform and selection handling, the falloff curve and bounds growth.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ────────────────────────────────────────────────────────────────────────────

// ── 1. Sparse Coverage Backing ──────────────────────────────────────────────

const OFF_QUAD_COORDINATE = -1e9;

export { selectionClipTexelShift, type StrokeSelectionClip };

const SPARSE_COVERAGE_TILE_SHIFT = 8;
const SPARSE_COVERAGE_TILE_SIZE = 1 << SPARSE_COVERAGE_TILE_SHIFT;
const SPARSE_COVERAGE_TILE_MASK = SPARSE_COVERAGE_TILE_SIZE - 1;
const SPARSE_COVERAGE_TILE_AREA = SPARSE_COVERAGE_TILE_SIZE * SPARSE_COVERAGE_TILE_SIZE;
const SPARSE_COVERAGE_MIN_PIXELS = 512 * 512 + 1;
const SUBTILE_SHIFT = 6;
const SUBTILE_MASK = STROKE_HISTORY_SUBTILE_SIZE - 1;
const FAST_LUT_SIZE = 8192;
const FAST_RADIAL_MIN_RADIUS = 24;
const cachedRadialLuts = new Map<number, Float32Array>();

export interface BrushDab {
  readonly x: number;
  readonly y: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly flow: number;
  /** Share of the coverage still missing that one full-mask dab adds past the flow; 0 stops at the flow. */
  readonly buildUp: number;
  readonly hardness: number;
  readonly pencil: boolean;
}

interface SubtileBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface StrokeCoverageBacking {
  readonly width: number;
  readonly height: number;
  readonly tilesX: number;
  readonly subtilesX: number;
  flat: Float32Array | null;
  tiles: Map<number, Float32Array> | null;
  hasNonZero: boolean;
  externalFlatRead: boolean;
  subtileBoundsAuthoritative: boolean;
  readonly allDabs: BrushDab[];
  readonly pendingDabs: BrushDab[];
  deferredDabCursor: number;
  readonly subtileBounds: Map<number, SubtileBounds>;
  /** Set at stroke start; every deferred dab of the stroke is clipped by it. */
  selectionClip: StrokeSelectionClip | null;
  /** Optional per-pixel multiplier (0..1) applied when reading coverage, e.g. Steady edge-keep. */
  coverageMask: ((x: number, y: number) => number) | null;
}

const strokeCoverageBackings = new WeakMap<BrushStroke, StrokeCoverageBacking>();

function createStrokeCoverageBacking(width: number, height: number): StrokeCoverageBacking {
  const totalPixels = width * height;
  const subtilesX = Math.max(1, Math.ceil(width / STROKE_HISTORY_SUBTILE_SIZE));
  if (totalPixels >= SPARSE_COVERAGE_MIN_PIXELS) {
    return {
      width,
      height,
      tilesX: Math.ceil(width / SPARSE_COVERAGE_TILE_SIZE),
      subtilesX,
      flat: null,
      tiles: new Map<number, Float32Array>(),
      hasNonZero: false,
      externalFlatRead: false,
      subtileBoundsAuthoritative: true,
      allDabs: [],
      pendingDabs: [],
      deferredDabCursor: 0,
      subtileBounds: new Map<number, SubtileBounds>(),
      selectionClip: null,
      coverageMask: null,
    };
  }
  return {
    width,
    height,
    tilesX: Math.max(1, Math.ceil(width / SPARSE_COVERAGE_TILE_SIZE)),
    subtilesX,
    flat: new Float32Array(totalPixels),
    tiles: null,
    hasNonZero: false,
    externalFlatRead: false,
    subtileBoundsAuthoritative: true,
    allDabs: [],
    pendingDabs: [],
    deferredDabCursor: 0,
    subtileBounds: new Map<number, SubtileBounds>(),
    selectionClip: null,
    coverageMask: null,
  };
}

function materializeFlatCoverage(backing: StrokeCoverageBacking): Float32Array {
  flushDeferredCpuDabs(backing);
  backing.externalFlatRead = true;
  backing.subtileBoundsAuthoritative = false;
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
      backing.subtileBoundsAuthoritative = false;
      backing.deferredDabCursor = backing.allDabs.length;
      backing.hasNonZero = false;
    },
  });
}

function backingCoverageAt(backing: StrokeCoverageBacking, x: number, y: number): number {
  flushDeferredCpuDabs(backing);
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
  flushDeferredCpuDabs(backing);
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
  flushDeferredCpuDabs(backing);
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

// ── 2. Stroke Types and Creation ────────────────────────────────────────────

export type PaintToolKind = 'brush' | 'pencil' | 'eraser';

export interface BrushOptions {
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  spacing: number;
  kind: PaintToolKind;
  pressureMode?: BrushPressureMode;
  tip?: BrushTip | null;
  /** Degrees on the canvas, or from the drag direction with `tipFollowDirection`. */
  tipAngle?: number;
  /** Paint the tip turned over (top to bottom, before `tipAngle`), for a reflected symmetry copy. */
  tipFlip?: boolean;
  tipFollowDirection?: boolean;
  deferCpuRaster?: boolean;
  /**
   * Set when a stroke joins onto the end of an earlier one: the distance that
   * stroke had travelled since its last dab. The start point is then not
   * stamped again and the spacing runs on as if it were one stroke.
   */
  resumeDistance?: number;
}

export interface BrushSample {
  x: number;
  y: number;
  pressure: number;
  /**
   * Set on a symmetry mirror image reflected across that axis: a 1 px dab exactly on a
   * pixel boundary then takes the pixel before it, the mirror of the original's pick.
   */
  mirroredX?: boolean;
  mirroredY?: boolean;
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
  /** Perspective corners: the selection clip maps texels through them. */
  quad?: RasterLayerGeometry['quad'];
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
  const clipShift = selection ? selectionClipTexelShift({ ...geometry, offset: documentOffset }, width, height) : null;
  backing.selectionClip = selection && clipShift ? { selection, ...clipShift } : null;
  const stroke: BrushStroke = {
    width,
    height,
    documentOffset,
    rotation: geometry.rotation,
    displaySize: { ...geometry.size },
    ...(geometry.quad ? { quad: geometry.quad } : {}),
    coverage: backing.flat ?? new Float32Array(0),
    last: sample,
    distanceSinceLastDab: options.resumeDistance ?? 0,
    bounds: null,
    pendingBounds: null,
  };
  attachStrokeCoverageBacking(stroke, backing);
  // No direction yet: a tip that follows the drag starts level on the canvas.
  if (options.resumeDistance === undefined) stampDab(stroke, sample, options, selection, -stroke.rotation);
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
    ...(source.quad ? { quad: source.quad } : {}),
    coverage: sourceBacking ? (sourceBacking.flat ?? new Float32Array(0)) : source.coverage,
    last: sample,
    distanceSinceLastDab: options.resumeDistance ?? 0,
    bounds: null,
    pendingBounds: null,
  };
  if (sourceBacking) {
    attachStrokeCoverageBacking(stroke, sourceBacking);
  }
  if (options.resumeDistance === undefined) stampDab(stroke, sample, options, selection, -stroke.rotation);
  return stroke;
}

/** A finished stroke's coverage, read-only: what a line joined onto that stroke builds on. */
export interface StrokeCoverageStore {
  readonly flat: Float32Array | null;
  readonly tiles: ReadonlyMap<number, Float32Array> | null;
}

export function strokeCoverageStore(stroke: BrushStroke): StrokeCoverageStore | null {
  const backing = strokeCoverageBackings.get(stroke);
  if (!backing) return null;
  flushDeferredCpuDabs(backing);
  return { flat: backing.flat, tiles: backing.tiles };
}

/**
 * Start `stroke` on a copy of the coverage an earlier stroke ended with, so its dabs
 * build up exactly as if the pointer had never lifted. The buffer then also holds the
 * earlier stroke: call `settleJoinedStroke` before compositing it.
 */
export function joinBrushStroke(stroke: BrushStroke, earlier: StrokeCoverageStore): boolean {
  const backing = strokeCoverageBackings.get(stroke);
  if (!backing || Boolean(backing.flat) !== Boolean(earlier.flat)) return false;
  if (earlier.flat) backing.flat = earlier.flat.slice();
  else backing.tiles = new Map([...earlier.tiles ?? []].map(([key, tile]) => [key, tile.slice()]));
  return true;
}

/**
 * Turn a joined stroke's coverage into what must be painted over the earlier stroke's
 * pixels for the two to look like one. With earlier coverage e, joined coverage u and
 * opacity o, one stroke leaves (1 - o·u) of the photo showing and the earlier one already
 * left (1 - o·e), so the rest is (u - e) / (1 - o·e). Returns the joined coverage, for the
 * next line to build on.
 */
export function settleJoinedStroke(stroke: BrushStroke, earlier: StrokeCoverageStore, opacity: number): StrokeCoverageStore {
  const backing = strokeCoverageBackings.get(stroke)!;
  const joined = strokeCoverageStore(stroke)!;
  const remainder = (now: Float32Array, before: Float32Array | null | undefined): Float32Array | null => {
    if (!before) return now.slice();
    let out: Float32Array | null = null;
    for (let i = 0; i < now.length; i += 1) {
      const e = before[i]!;
      const added = now[i]! - e;
      if (added > 0) (out ??= new Float32Array(now.length))[i] = added / (1 - opacity * e);
    }
    return out;
  };
  if (joined.flat) {
    const rest = remainder(joined.flat, earlier.flat);
    backing.flat = rest ?? new Float32Array(joined.flat.length);
    backing.hasNonZero = rest?.some((value) => value > 0) ?? false;
  } else {
    backing.tiles = new Map();
    backing.hasNonZero = false;
    for (const [key, tile] of joined.tiles ?? []) {
      const rest = remainder(tile, earlier.tiles?.get(key));
      if (!rest) continue;
      backing.tiles.set(key, rest);
      backing.hasNonZero ||= rest.some((value) => value > 0);
    }
  }
  return joined;
}

// ── 3. Coverage Reading ─────────────────────────────────────────────────────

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

/**
 * Called once per allocated coverage tile that intersects the requested rect. `x0..x1` / `y0..y1`
 * is the tile's footprint already clipped to the rect (exclusive upper ends, document pixels);
 * `tile` is the tile's row-major texels, `stride` its row length, and `tileX`/`tileY` the
 * document position of its first texel.
 */
export type AllocatedCoverageTileVisitor = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tile: Float32Array,
  stride: number,
  tileX: number,
  tileY: number,
) => void;

/** A sparse reader that can walk only its allocated tiles, skipping the empty ones outright. */
export interface TiledStrokeCoverageReader extends StrokeCoverageReader {
  forEachAllocatedTile(rect: StrokeDirtyRect, visit: AllocatedCoverageTileVisitor): void;
}

export function isTiledStrokeCoverageReader(
  coverage: Float32Array | StrokeCoverageReader,
): coverage is TiledStrokeCoverageReader {
  return !(coverage instanceof Float32Array)
    && typeof (coverage as Partial<TiledStrokeCoverageReader>).forEachAllocatedTile === 'function';
}

function backingForEachAllocatedTile(
  backing: StrokeCoverageBacking,
  rect: StrokeDirtyRect,
  visit: AllocatedCoverageTileVisitor,
): void {
  flushDeferredCpuDabs(backing);
  const tiles = backing.tiles;
  if (!tiles || tiles.size === 0) return;
  const rx0 = Math.max(0, rect.x);
  const ry0 = Math.max(0, rect.y);
  const rx1 = Math.min(backing.width, rect.x + rect.w);
  const ry1 = Math.min(backing.height, rect.y + rect.h);
  if (rx1 <= rx0 || ry1 <= ry0) return;
  for (const [key, tile] of tiles) {
    const tileRow = Math.floor(key / backing.tilesX);
    const tileX = (key - tileRow * backing.tilesX) << SPARSE_COVERAGE_TILE_SHIFT;
    const tileY = tileRow << SPARSE_COVERAGE_TILE_SHIFT;
    const x0 = Math.max(rx0, tileX);
    const y0 = Math.max(ry0, tileY);
    const x1 = Math.min(rx1, tileX + SPARSE_COVERAGE_TILE_SIZE);
    const y1 = Math.min(ry1, tileY + SPARSE_COVERAGE_TILE_SIZE);
    if (x1 <= x0 || y1 <= y0) continue;
    visit(x0, y0, x1, y1, tile, SPARSE_COVERAGE_TILE_SIZE, tileX, tileY);
  }
}

/** Attach or clear an edge-keep multiplier read by `strokeCoverageSource` and `readStrokeCoverageRegion` without altering raw dabs. */
export function setStrokeCoverageMask(stroke: BrushStroke, mask: ((x: number, y: number) => number) | null): void {
  const backing = strokeCoverageBackings.get(stroke);
  if (!backing) return;
  backing.coverageMask = mask;
  if (mask) backing.subtileBoundsAuthoritative = false;
}

export function strokeCoverageMask(stroke: BrushStroke): ((x: number, y: number) => number) | null {
  return strokeCoverageBackings.get(stroke)?.coverageMask ?? null;
}

export function strokeCoverageSource(stroke: BrushStroke): Float32Array | StrokeCoverageReader {
  const backing = strokeCoverageBackings.get(stroke);
  if (backing?.coverageMask) {
    const mask = backing.coverageMask;
    const maskedAt = (x: number, y: number): number => {
      const raw = backingCoverageAt(backing, x, y);
      if (raw <= 0) return 0;
      const m = mask(x, y);
      return m <= 0 ? 0 : m >= 1 ? raw : raw * m;
    };
    if (!backing.flat && backing.tiles) {
      let scratch: Float32Array | null = null;
      const reader: TiledStrokeCoverageReader = {
        width: backing.width, height: backing.height, coverageAt: maskedAt,
        forEachAllocatedTile: (rect, visit) => backingForEachAllocatedTile(backing, rect, (x0, y0, x1, y1, tile, stride, tileX, tileY) => {
          const buf = (scratch ??= new Float32Array(SPARSE_COVERAGE_TILE_SIZE * SPARSE_COVERAGE_TILE_SIZE));
          let any = false;
          for (let y = y0; y < y1; y += 1) {
            const row = (y - tileY) * stride;
            for (let x = x0; x < x1; x += 1) {
              const idx = row + (x - tileX), raw = tile[idx] ?? 0, v = raw > 0 ? raw * Math.min(1, Math.max(0, mask(x, y))) : 0;
              buf[idx] = v; if (v > 0) any = true;
            }
          }
          if (any) visit(x0, y0, x1, y1, buf, stride, tileX, tileY);
        }),
        rectHasCoverage: (rx, ry, rw, rh) => backingRectHasCoverage(backing, rx, ry, rw, rh),
        rectCoverageBounds: (rx, ry, rw, rh) => backingRectCoverageBounds(backing, rx, ry, rw, rh),
      };
      return reader;
    }
    return { width: backing.width, height: backing.height, coverageAt: maskedAt };
  }
  if (backing && !backing.flat && backing.tiles) {
    const reader: TiledStrokeCoverageReader = {
      width: backing.width,
      height: backing.height,
      coverageAt: (x, y) => backingCoverageAt(backing, x, y),
      forEachAllocatedTile: (rect, visit) => backingForEachAllocatedTile(backing, rect, visit),
      rectHasCoverage: (rx, ry, rw, rh) => backingRectHasCoverage(backing, rx, ry, rw, rh),
      rectCoverageBounds: (rx, ry, rw, rh) => backingRectCoverageBounds(backing, rx, ry, rw, rh),
    };
    sparseReaderBackings.set(reader, backing);
    return reader;
  }
  return stroke.coverage;
}

// ── 4. Stroke Extension and Dab Spacing ─────────────────────────────────────

/** `stampEnd` also puts a dab on `sample` itself when the spacing would stop short of it. */
export function extendBrushStroke(
  stroke: BrushStroke,
  sample: BrushSample,
  options: BrushOptions,
  selection: Selection | null,
  stampEnd = false,
): void {
  const dx = sample.x - stroke.last.x;
  const dy = sample.y - stroke.last.y;
  const displayDx = dx * stroke.displaySize.w / Math.max(1, stroke.width);
  const displayDy = dy * stroke.displaySize.h / Math.max(1, stroke.height);
  const distance = Math.hypot(displayDx, displayDy);
  const directionAngle = followDirectionAngle(displayDx, displayDy);

  if (distance <= 0.0001) {
    return;
  }

  const mode = options.pressureMode ?? 'size-and-flow';
  const pressureScalesSize = mode !== 'flow' && mode !== 'off';
  stroke.distanceSinceLastDab = walkDabPositions(
    distance,
    stroke.distanceSinceLastDab,
    stroke.last.pressure,
    sample.pressure,
    (pressure) => dabPitch(options.size, options.spacing, pressureScalesSize ? pressure : 1),
    (t) => stampDab(
      stroke,
      {
        x: stroke.last.x + dx * t,
        y: stroke.last.y + dy * t,
        pressure: stroke.last.pressure + (sample.pressure - stroke.last.pressure) * t,
        ...(sample.mirroredX ? { mirroredX: true } : {}),
        ...(sample.mirroredY ? { mirroredY: true } : {}),
      },
      options,
      selection,
      directionAngle,
    ),
  );
  if (stampEnd && stroke.distanceSinceLastDab > 1e-4) {
    stampDab(stroke, sample, options, selection, directionAngle);
    stroke.distanceSinceLastDab = 0;
  }
  stroke.last = sample;
}

/** The pressure a dab is sized by: a missing reading is full pressure, and 5% is the floor. */
export function dabPressure(pressure: number): number {
  return Math.min(1, Math.max(0.05, pressure || 1));
}

/**
 * Distance between dab centres, in displayed pixels. Spacing is a share of the dab
 * actually stamped, so a pen pressing lightly (a small dab) steps proportionally
 * less. Measured against the nominal size instead, a 4 px dab from a 40 px brush
 * stepped 10 px and the stroke came out as a row of dots.
 */
export function dabPitch(size: number, spacing: number, pressure: number): number {
  return Math.max(0.5, size * dabPressure(pressure) * Math.max(1, spacing) / 100);
}

/**
 * Place dabs along one segment of `distance` displayed pixels, calling `stamp` with
 * each dab's position as a 0..1 fraction of the segment, and return the distance
 * left over since the last dab. `distanceSinceLastDab` carries in from the previous
 * segment, so dab density does not depend on how often the pointer reports.
 *
 * While the pitch is constant the dabs fall exactly one pitch apart. When pressure
 * changes it along the segment, each step is the smaller of the pitch where the
 * previous dab sits and the pitch where the next one lands, so neighbouring dabs
 * always overlap by the set spacing. A dab is never placed behind the segment: a
 * pitch that just shrank below the carried distance stamps at the segment start.
 */
export function walkDabPositions(
  distance: number,
  distanceSinceLastDab: number,
  pressureStart: number,
  pressureEnd: number,
  pitchForPressure: (pressure: number) => number,
  stamp: (t: number) => void,
): number {
  const pitch = pitchForPressure(pressureStart);
  if (pitch === pitchForPressure(pressureEnd) && distanceSinceLastDab < pitch) {
    let next = pitch - distanceSinceLastDab;
    while (next <= distance) {
      stamp(next / distance);
      next += pitch;
    }
    return (distanceSinceLastDab + distance) % pitch;
  }

  const pressureAt = (position: number) => pressureStart + (pressureEnd - pressureStart) * (position / distance);
  let position = 0;
  let since = distanceSinceLastDab;
  for (;;) {
    const here = pitchForPressure(pressureAt(position));
    // A pitch that is not a positive number cannot advance the walk.
    if (!(here > 0)) break;
    let step = Math.max(0, here - since);
    if (position + step > distance) break;
    const there = pitchForPressure(pressureAt(position + step));
    if (there > 0 && there < here) step = Math.max(0, there - since);
    position += step;
    stamp(position / distance);
    since = 0;
  }
  return since + (distance - position);
}

// ── 5. Dirty Rectangles and Pending Dabs ────────────────────────────────────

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

/** Drain dabs accumulated since the previous GPU flush across shared symmetry strokes. */
export function consumePendingStrokeDabs(strokes: readonly BrushStroke[]): BrushDab[] {
  const primary = strokes[0];
  const backing = primary ? strokeCoverageBackings.get(primary) : undefined;
  if (!backing || backing.pendingDabs.length === 0) {
    return [];
  }
  const dabs = backing.pendingDabs.slice();
  backing.pendingDabs.length = 0;
  return dabs;
}

/** The selection a deferred stroke's GPU flush must bind; null for an unclipped stroke. */
export function strokeSelectionClip(strokes: readonly BrushStroke[]): StrokeSelectionClip | null {
  const primary = strokes[0];
  return (primary ? strokeCoverageBackings.get(primary)?.selectionClip : null) ?? null;
}

/** Return the full stroke dab sequence for full-stroke restyles, clearing pending dabs. */
export function allStrokeDabs(strokes: readonly BrushStroke[]): readonly BrushDab[] {
  const primary = strokes[0];
  const backing = primary ? strokeCoverageBackings.get(primary) : undefined;
  if (!backing) {
    return [];
  }
  backing.pendingDabs.length = 0;
  return backing.allDabs;
}

// ── 6. History Tile Rectangles ──────────────────────────────────────────────

/**
 * Build tight, merged history tile rectangles directly from per-subtile dab geometry
 * without materializing or scanning CPU coverage pixels. Returns `null` when custom tips,
 * selections, or external coverage writes require per-pixel inspection.
 */
export function combinedStrokeTightTileRects(
  strokes: readonly BrushStroke[],
  maxMergedHeight = 256,
): Array<{ x: number; y: number; width: number; height: number }> | null {
  const primary = strokes[0];
  const backing = primary ? strokeCoverageBackings.get(primary) : undefined;
  if (!backing || !backing.subtileBoundsAuthoritative) {
    return null;
  }
  if (backing.subtileBounds.size === 0) {
    return [];
  }
  const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const sub of backing.subtileBounds.values()) {
    rects.push({
      x: sub.x0,
      y: sub.y0,
      width: sub.x1 - sub.x0 + 1,
      height: sub.y1 - sub.y0 + 1,
    });
  }
  return mergeContiguousTileRects(rects, maxMergedHeight);
}

/**
 * Snap authoritative subtile dab bounds (already padded by `GPU_COVERAGE_BLEED_PX`
 * on deferred GPU strokes) onto a fixed tile grid such as the 256 px mask history
 * grid without flushing deferred dabs onto the CPU.
 */
export function combinedStrokeCoveredGridTileRects(
  strokes: readonly BrushStroke[],
  width: number,
  height: number,
  tileSize = 256,
  maxMergedHeight = 256,
): Array<{ x: number; y: number; width: number; height: number }> | null {
  const primary = strokes[0];
  const backing = primary ? strokeCoverageBackings.get(primary) : undefined;
  if (!backing || !backing.subtileBoundsAuthoritative) {
    return null;
  }
  if (backing.subtileBounds.size === 0 || width <= 0 || height <= 0) {
    return [];
  }
  const tilesX = Math.max(1, Math.ceil(width / tileSize));
  const seen = new Set<number>();
  for (const sub of backing.subtileBounds.values()) {
    const tx0 = Math.max(0, Math.floor(sub.x0 / tileSize));
    const tx1 = Math.min(tilesX - 1, Math.floor(sub.x1 / tileSize));
    const ty0 = Math.max(0, Math.floor(sub.y0 / tileSize));
    const ty1 = Math.max(0, Math.floor(Math.min(height - 1, sub.y1) / tileSize));
    for (let ty = ty0; ty <= ty1; ty += 1) {
      const row = ty * tilesX;
      for (let tx = tx0; tx <= tx1; tx += 1) {
        seen.add(row + tx);
      }
    }
  }
  const sortedKeys = [...seen].sort((a, b) => a - b);
  const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const key of sortedKeys) {
    const ty = Math.floor(key / tilesX);
    const tx = key - ty * tilesX;
    const x = tx * tileSize;
    const y = ty * tileSize;
    rects.push({
      x,
      y,
      width: Math.min(tileSize, width - x),
      height: Math.min(tileSize, height - y),
    });
  }
  return mergeContiguousTileRects(rects, maxMergedHeight);
}

// ── 7. Region Upload and Readback ───────────────────────────────────────────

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
    if (backing) {
      flushDeferredCpuDabs(backing);
    }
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

/**
 * Copy the stroke's float coverage inside `rect` into a rect-packed array (row-major,
 * `rect.w` wide), a tile row span at a time. A region effect that read coverage through
 * `strokeCoverageSource(...).coverageAt` paid a deferred-dab check and a tile lookup for
 * every pixel; this pays one copy per span and leaves the stroke's backing untouched
 * (it never materializes a whole-canvas flat buffer). Pixels outside the stroke canvas
 * read as zero. `scratch` is reused when large enough; the returned view is exactly
 * `rect.w * rect.h` long.
 */
export function readStrokeCoverageRegion(stroke: BrushStroke, rect: StrokeDirtyRect, scratch?: Float32Array): Float32Array {
  const length = Math.max(0, rect.w) * Math.max(0, rect.h);
  const buffer = scratch && scratch.length >= length ? scratch : new Float32Array(length);
  const out = buffer.length === length ? buffer : buffer.subarray(0, length);
  out.fill(0);
  const backing = strokeCoverageBackings.get(stroke);
  if (backing) flushDeferredCpuDabs(backing);
  const width = stroke.width;
  const height = stroke.height;
  const x0 = Math.max(0, rect.x);
  const x1 = Math.min(width, rect.x + rect.w);
  const y0 = Math.max(0, rect.y);
  const y1 = Math.min(height, rect.y + rect.h);
  if (x1 <= x0 || y1 <= y0) return out;

  const tiles = backing && !backing.flat ? backing.tiles : null;
  if (backing && tiles) {
    for (let y = y0; y < y1; y += 1) {
      const destRow = (y - rect.y) * rect.w - rect.x;
      const tileRow = (y >>> SPARSE_COVERAGE_TILE_SHIFT) * backing.tilesX;
      const localYOffset = (y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT;
      let x = x0;
      while (x < x1) {
        const localX = x & SPARSE_COVERAGE_TILE_MASK;
        const span = Math.min(x1 - x, SPARSE_COVERAGE_TILE_SIZE - localX);
        const tile = tiles.get(tileRow + (x >>> SPARSE_COVERAGE_TILE_SHIFT));
        if (tile) {
          const start = localYOffset + localX;
          out.set(tile.subarray(start, start + span), destRow + x);
        }
        x += span;
      }
    }
  } else {
    const flat = backing ? backing.flat : stroke.coverage;
    if (!flat) return out;
    for (let y = y0; y < y1; y += 1) {
      const start = y * width + x0;
      out.set(flat.subarray(start, start + (x1 - x0)), (y - rect.y) * rect.w + (x0 - rect.x));
    }
  }
  const mask = backing?.coverageMask;
  if (mask) {
    for (let y = y0; y < y1; y += 1) {
      const destRow = (y - rect.y) * rect.w - rect.x;
      for (let x = x0; x < x1; x += 1) {
        const idx = destRow + x;
        const raw = out[idx]!;
        if (raw <= 0) continue;
        const m = mask(x, y);
        out[idx] = m <= 0 ? 0 : m >= 1 ? raw : raw * m;
      }
    }
  }
  return out;
}

// ── 8. Dab Rasterization into Tiles ─────────────────────────────────────────

function getRadialBrushLut(hardness: number, exponent: number): Float32Array {
  const key = Math.round(hardness * 1e6);
  let lut = cachedRadialLuts.get(key);
  if (lut) {
    return lut;
  }
  if (cachedRadialLuts.size >= 32) {
    cachedRadialLuts.clear();
  }
  lut = new Float32Array(FAST_LUT_SIZE + 1);
  for (let i = 0; i < FAST_LUT_SIZE; i += 1) {
    const d = i / FAST_LUT_SIZE;
    const f = Math.min(1, Math.max(0, d ** exponent));
    lut[i] = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
  }
  lut[FAST_LUT_SIZE] = 0;
  cachedRadialLuts.set(key, lut);
  return lut;
}

function recordRowSubtileBounds(backing: StrokeCoverageBacking, y: number, rowX0: number, rowX1: number): void {
  const stY = y >>> SUBTILE_SHIFT;
  const stRowKey = stY * backing.subtilesX;
  const minStX = rowX0 >>> SUBTILE_SHIFT;
  const maxStX = rowX1 >>> SUBTILE_SHIFT;
  for (let stX = minStX; stX <= maxStX; stX += 1) {
    const stBaseX = stX << SUBTILE_SHIFT;
    const x0 = rowX0 > stBaseX ? rowX0 : stBaseX;
    const stMaxX = stBaseX + SUBTILE_MASK;
    const x1 = rowX1 < stMaxX ? rowX1 : stMaxX;
    const key = stRowKey + stX;
    const existing = backing.subtileBounds.get(key);
    if (!existing) {
      backing.subtileBounds.set(key, { x0, y0: y, x1, y1: y });
    } else {
      if (x0 < existing.x0) existing.x0 = x0;
      if (y < existing.y0) existing.y0 = y;
      if (x1 > existing.x1) existing.x1 = x1;
      if (y > existing.y1) existing.y1 = y;
    }
  }
}

function recordDeferredStandardDab(backing: StrokeCoverageBacking, stroke: BrushStroke, dab: BrushDab): void {
  const minY = Math.max(0, Math.floor(dab.y - dab.radiusY - 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(dab.y + dab.radiusY + 1));
  const invRx = 1 / dab.radiusX;
  const invRy = 1 / dab.radiusY;
  let dabX0 = Infinity;
  let dabY0 = Infinity;
  let dabX1 = -1;
  let dabY1 = -1;

  for (let y = minY; y <= maxY; y += 1) {
    const dyNorm = (y + 0.5 - dab.y) * invRy;
    const dySq = dyNorm * dyNorm;
    if (dab.pencil ? dySq > 1 : dySq >= 1) {
      continue;
    }
    const halfChord = dab.radiusX * Math.sqrt(Math.max(0, 1 - dySq));
    let rowX0 = Math.max(0, Math.ceil(dab.x - halfChord - 0.5));
    let rowX1 = Math.min(stroke.width - 1, Math.floor(dab.x + halfChord - 0.5));
    while (rowX0 <= rowX1) {
      const dxNorm = (rowX0 + 0.5 - dab.x) * invRx;
      const distSq = dxNorm * dxNorm + dySq;
      if (dab.pencil ? distSq <= 1 : distSq < 1) break;
      rowX0 += 1;
    }
    while (rowX1 >= rowX0) {
      const dxNorm = (rowX1 + 0.5 - dab.x) * invRx;
      const distSq = dxNorm * dxNorm + dySq;
      if (dab.pencil ? distSq <= 1 : distSq < 1) break;
      rowX1 -= 1;
    }
    if (rowX0 > rowX1) {
      continue;
    }
    if (rowX0 < dabX0) dabX0 = rowX0;
    if (rowX1 > dabX1) dabX1 = rowX1;
    if (dabY0 === Infinity) dabY0 = y;
    dabY1 = y;
  }

  if (dabY1 >= 0) {
    extendBounds(stroke, dabX0, dabY0);
    extendBounds(stroke, dabX1, dabY1);
    if (dab.flow > 0) {
      extendPendingBounds(stroke, dabX0, dabY0);
      extendPendingBounds(stroke, dabX1, dabY1);
      if (backing.subtileBoundsAuthoritative) {
        // A dab wholly outside the selection's bounds changes nothing; a stroke made only
        // of such dabs must still read as empty so pointer-up discards it.
        if (!backing.selectionClip || dabRectTouchesSelection(backing.selectionClip, dabX0, dabY0, dabX1, dabY1)) {
          backing.hasNonZero = true;
          recordPaddedDabSubtileBounds(backing, stroke, dab, dabY0, dabY1);
        }
      }
    }
  }
}

/**
 * A deferred dab is composited by the GPU from coarse, LINEAR-upsampled coverage, which
 * reaches up to GPU_COVERAGE_BLEED_PX past the exact chord. The history footprint is
 * therefore the chord grown by that much on every side: an undo tile set built from it
 * covers every texel the GPU pass can change. The stroke's dirty bounds stay exact —
 * they are the pass's scissor, and a tighter scissor only writes less.
 */
function recordPaddedDabSubtileBounds(
  backing: StrokeCoverageBacking,
  stroke: BrushStroke,
  dab: BrushDab,
  dabY0: number,
  dabY1: number,
): void {
  const pad = GPU_COVERAGE_BLEED_PX;
  const y0 = Math.max(0, dabY0 - pad);
  const y1 = Math.min(stroke.height - 1, dabY1 + pad);
  for (let y = y0; y <= y1; y += 1) {
    const dyNorm = Math.max(0, Math.abs(y + 0.5 - dab.y) - pad) / dab.radiusY;
    const halfChord = dab.radiusX * Math.sqrt(Math.max(0, 1 - dyNorm * dyNorm));
    const rowX0 = Math.max(0, Math.floor(dab.x - halfChord - 0.5) - pad);
    const rowX1 = Math.min(stroke.width - 1, Math.ceil(dab.x + halfChord - 0.5) + pad);
    if (rowX0 <= rowX1) recordRowSubtileBounds(backing, y, rowX0, rowX1);
  }
}

function rasterizeStandardDabToBacking(
  backing: StrokeCoverageBacking,
  dab: BrushDab,
  stroke: BrushStroke | null = null,
): void {
  const minY = Math.max(0, Math.floor(dab.y - dab.radiusY - 1));
  const maxY = Math.min(backing.height - 1, Math.ceil(dab.y + dab.radiusY + 1));
  const exponent = 1 - dab.hardness < 4e-7 ? 1e6 : 0.4 / (1 - dab.hardness);
  const edge = 1 / Math.max(0.5, Math.min(dab.radiusX, dab.radiusY));
  const sparseTiles = !backing.flat ? backing.tiles : null;
  const flatCoverage = sparseTiles ? null : backing.flat;
  const minRadius = Math.min(dab.radiusX, dab.radiusY);
  const useFastRadial = minRadius >= FAST_RADIAL_MIN_RADIUS;
  const lut = useFastRadial && !dab.pencil && exponent < 8 ? getRadialBrushLut(dab.hardness, exponent) : null;
  const innerOneDistSq = !dab.pencil && exponent >= 8
    ? Math.pow(0.5 / 65536, 2 / exponent)
    : -1;
  const invRx = 1 / dab.radiusX;
  const invRy = 1 / dab.radiusY;
  let dabX0 = Infinity;
  let dabY0 = Infinity;
  let dabX1 = -1;
  let dabY1 = -1;
  let pendingX0 = Infinity;
  let pendingY0 = Infinity;
  let pendingX1 = -1;
  let pendingY1 = -1;

  if (!useFastRadial) {
    const minX = Math.max(0, Math.floor(dab.x - dab.radiusX - 1));
    const maxX = Math.min(backing.width - 1, Math.ceil(dab.x + dab.radiusX + 1));
    for (let y = minY; y <= maxY; y += 1) {
      const row = y * backing.width;
      const tileY = y >>> SPARSE_COVERAGE_TILE_SHIFT;
      const localYOffset = (y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT;
      let cachedTileX = -1;
      let cachedTile: Float32Array | null = null;
      let rowMaskX0 = Infinity;
      let rowMaskX1 = -1;
      let changedRowX0 = Infinity;
      let changedRowX1 = -1;
      for (let x = minX; x <= maxX; x += 1) {
        const dx = x + 0.5 - dab.x;
        const dy = y + 0.5 - dab.y;
        const distance = Math.hypot(dx / dab.radiusX, dy / dab.radiusY);
        const mask = dab.pencil ? (distance <= 1 ? 1 : 0) : brushValue(distance, edge, exponent);
        if (mask <= 0) continue;
        if (rowMaskX0 === Infinity) rowMaskX0 = x;
        rowMaskX1 = x;
        if (sparseTiles) {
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
          cachedTile![localIndex] = coverageAfterDab(current, dab.flow, dab.buildUp, mask);
          const stored = cachedTile![localIndex]!;
          if (stored > 0) backing.hasNonZero = true;
          if (stored !== current) {
            if (changedRowX0 === Infinity) changedRowX0 = x;
            changedRowX1 = x;
          }
        } else if (flatCoverage) {
          const index = row + x;
          const current = flatCoverage[index] ?? 0;
          flatCoverage[index] = coverageAfterDab(current, dab.flow, dab.buildUp, mask);
          const stored = flatCoverage[index]!;
          if (stored > 0) backing.hasNonZero = true;
          if (stored !== current) {
            if (changedRowX0 === Infinity) changedRowX0 = x;
            changedRowX1 = x;
          }
        }
      }
      if (rowMaskX1 >= 0) {
        if (rowMaskX0 < dabX0) dabX0 = rowMaskX0;
        if (rowMaskX1 > dabX1) dabX1 = rowMaskX1;
        if (dabY0 === Infinity) dabY0 = y;
        dabY1 = y;
        if (stroke && dab.flow > 0 && backing.subtileBoundsAuthoritative) {
          recordRowSubtileBounds(backing, y, rowMaskX0, rowMaskX1);
        }
      }
      if (changedRowX1 >= 0) {
        if (changedRowX0 < pendingX0) pendingX0 = changedRowX0;
        if (changedRowX1 > pendingX1) pendingX1 = changedRowX1;
        if (pendingY0 === Infinity) pendingY0 = y;
        pendingY1 = y;
      }
    }
    if (stroke && dabY1 >= 0) {
      extendBounds(stroke, dabX0, dabY0);
      extendBounds(stroke, dabX1, dabY1);
    }
    if (stroke && pendingY1 >= 0) {
      extendPendingBounds(stroke, pendingX0, pendingY0);
      extendPendingBounds(stroke, pendingX1, pendingY1);
    }
    return;
  }

  const smallCoreDistSq = (1 / 64) * (1 / 64);
  for (let y = minY; y <= maxY; y += 1) {
    const dyNorm = (y + 0.5 - dab.y) * invRy;
    const dySq = dyNorm * dyNorm;
    if (dab.pencil ? dySq > 1 : dySq >= 1) {
      continue;
    }
    const halfChord = dab.radiusX * Math.sqrt(Math.max(0, 1 - dySq));
    const rowX0 = Math.max(0, Math.ceil(dab.x - halfChord - 0.5));
    const rowX1 = Math.min(backing.width - 1, Math.floor(dab.x + halfChord - 0.5));
    if (rowX0 > rowX1) {
      continue;
    }
    const row = y * backing.width;
    const tileY = y >>> SPARSE_COVERAGE_TILE_SHIFT;
    const localYOffset = (y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT;
    let cachedTileX = -1;
    let cachedTile: Float32Array | null = null;
    let rowMaskX0 = Infinity;
    let rowMaskX1 = -1;
    let changedRowX0 = Infinity;
    let changedRowX1 = -1;
    for (let x = rowX0; x <= rowX1; x += 1) {
      const dxNorm = (x + 0.5 - dab.x) * invRx;
      const distSq = dxNorm * dxNorm + dySq;
      let mask: number;
      if (dab.pencil) {
        if (distSq > 1) continue;
        mask = 1;
      } else {
        if (distSq >= 1) continue;
        if (distSq <= innerOneDistSq) {
          mask = 1;
        } else if (lut && distSq >= smallCoreDistSq) {
          const scaled = Math.sqrt(distSq) * FAST_LUT_SIZE;
          const idx = scaled | 0;
          const frac = scaled - idx;
          const m0 = lut[idx]!;
          mask = m0 + (lut[idx + 1]! - m0) * frac;
        } else {
          mask = brushValue(Math.sqrt(distSq), edge, exponent);
        }
        if (mask <= 0) continue;
      }
      if (rowMaskX0 === Infinity) rowMaskX0 = x;
      rowMaskX1 = x;
      if (sparseTiles) {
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
        cachedTile![localIndex] = coverageAfterDab(current, dab.flow, dab.buildUp, mask);
        const stored = cachedTile![localIndex]!;
        if (stored > 0) backing.hasNonZero = true;
        if (stored !== current) {
          if (changedRowX0 === Infinity) changedRowX0 = x;
          changedRowX1 = x;
        }
      } else if (flatCoverage) {
        const index = row + x;
        const current = flatCoverage[index] ?? 0;
        flatCoverage[index] = coverageAfterDab(current, dab.flow, dab.buildUp, mask);
        const stored = flatCoverage[index]!;
        if (stored > 0) backing.hasNonZero = true;
        if (stored !== current) {
          if (changedRowX0 === Infinity) changedRowX0 = x;
          changedRowX1 = x;
        }
      }
    }
    if (rowMaskX1 >= 0) {
      if (rowMaskX0 < dabX0) dabX0 = rowMaskX0;
      if (rowMaskX1 > dabX1) dabX1 = rowMaskX1;
      if (dabY0 === Infinity) dabY0 = y;
      dabY1 = y;
      if (stroke && dab.flow > 0 && backing.subtileBoundsAuthoritative) {
        recordRowSubtileBounds(backing, y, rowMaskX0, rowMaskX1);
      }
    }
    if (changedRowX1 >= 0) {
      if (changedRowX0 < pendingX0) pendingX0 = changedRowX0;
      if (changedRowX1 > pendingX1) pendingX1 = changedRowX1;
      if (pendingY0 === Infinity) pendingY0 = y;
      pendingY1 = y;
    }
  }
  if (stroke && dabY1 >= 0) {
    extendBounds(stroke, dabX0, dabY0);
    extendBounds(stroke, dabX1, dabY1);
  }
  if (stroke && pendingY1 >= 0) {
    extendPendingBounds(stroke, pendingX0, pendingY0);
    extendPendingBounds(stroke, pendingX1, pendingY1);
  }
}

function flushDeferredCpuDabs(backing: StrokeCoverageBacking): void {
  const start = backing.deferredDabCursor;
  if (start >= backing.allDabs.length) {
    return;
  }
  backing.deferredDabCursor = backing.allDabs.length;
  const clip = backing.selectionClip;
  for (let i = start; i < backing.allDabs.length; i += 1) {
    if (clip) rasterizeClippedDabToBacking(backing, backing.allDabs[i]!, clip);
    else rasterizeStandardDabToBacking(backing, backing.allDabs[i]!);
  }
}

function rasterizeClippedDabToBacking(backing: StrokeCoverageBacking, dab: BrushDab, clip: StrokeSelectionClip): void {
  forEachClippedDabTexel(dab, clip, backing.width, backing.height, brushValue, (x, y, amount) => {
    let target = backing.flat;
    let index = y * backing.width + x;
    if (!target && backing.tiles) {
      const tileKey = (y >>> SPARSE_COVERAGE_TILE_SHIFT) * backing.tilesX + (x >>> SPARSE_COVERAGE_TILE_SHIFT);
      target = backing.tiles.get(tileKey) ?? null;
      if (!target) backing.tiles.set(tileKey, target = new Float32Array(SPARSE_COVERAGE_TILE_AREA));
      index = ((y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT) + (x & SPARSE_COVERAGE_TILE_MASK);
    }
    if (!target) return;
    const current = target[index] ?? 0;
    target[index] = coverageAfterDab(current, dab.flow, dab.buildUp, amount);
    if ((target[index] ?? 0) > 0) backing.hasNonZero = true;
  });
}

// ── 9. Dab Stamping ─────────────────────────────────────────────────────────

/** How much of a full extra coat at the Flow one later pass over the same spot is worth. */
const PASS_BUILD_UP = 1 / 2;

/**
 * What one dab adds once coverage has reached the flow. A pass lays 1 / pitchRatio dabs on
 * each pixel, so the rate is divided over them: spacing changes how smooth a stroke is, not
 * how fast it builds, and one pass stays close to the Flow however tightly the dabs sit.
 */
function dabBuildUp(flow: number, pitchRatio: number): number {
  return 1 - Math.pow(1 - flow, PASS_BUILD_UP * Math.min(1, pitchRatio));
}

/**
 * Coverage after one dab. The first dab over a pixel lays the flow; later dabs keep closing
 * the gap to full coverage at `buildUp`, whichever is larger, and never pass 1 (Opacity
 * scales the finished coverage). With buildUp 0 this is the plain flow ceiling, which a
 * Flow 100% stroke must keep bit for bit, pen pressure included. The sequential dab shader
 * in gpuPaint.ts is the same formula: change both together.
 */
function coverageAfterDab(current: number, flow: number, buildUp: number, mask: number): number {
  const toFlow = flow - current;
  const toFull = (1 - current) * buildUp;
  return toFlow >= toFull
    ? Math.min(flow, current + toFlow * mask)
    : Math.min(1, current + toFull * mask);
}

function stampDab(stroke: BrushStroke, pointerSample: BrushSample, options: BrushOptions, selection: Selection | null, directionAngle: number): void {
  const pressure = dabPressure(pointerSample.pressure);
  const mode = options.pressureMode ?? 'size-and-flow';
  const sizePressure = mode === 'flow' || mode === 'off' ? 1 : pressure;
  const flowPressure = mode === 'size' || mode === 'off' ? 1 : pressure;
  const radius = Math.max(0.5, options.size * sizePressure * 0.5);
  let radiusX = Math.max(0.5, radius * stroke.width / Math.max(1, stroke.displaySize.w));
  let radiusY = Math.max(0.5, radius * stroke.height / Math.max(1, stroke.displaySize.h));
  const flow = Math.min(1, Math.max(0, options.flow / 100)) * flowPressure;
  const buildUp = options.flow >= 100
    ? 0
    : dabBuildUp(flow, dabPitch(options.size, options.spacing, sizePressure) / (radius * 2));
  const tip = options.kind === 'pencil' ? null : options.tip;
  if (tip) {
    const largestTipEdge = Math.max(tip.width, tip.height);
    radiusX *= tip.width / largestTipEdge;
    radiusY *= tip.height / largestTipEdge;
  }
  const hardness = options.kind === 'pencil' ? 1 : Math.min(1, Math.max(0, options.hardness / 100));
  const pencil = options.kind === 'pencil';
  const backing = strokeCoverageBackings.get(stroke);
  const sample = tip ? pointerSample : smallDabCentre(pointerSample, radiusX, radiusY, pencil);

  // Under a selection only a deferred stroke with a translation-only clip takes the dab
  // list: the GPU multiplies each dab by the selection texel. Everything else is stamped
  // per pixel below.
  const clippedDeferred = selection !== null
    && options.deferCpuRaster === true
    && backing?.selectionClip?.selection === selection;
  if (!tip && (!selection || clippedDeferred) && backing && !backing.externalFlatRead) {
    const dabDesc: BrushDab = {
      x: sample.x,
      y: sample.y,
      radiusX,
      radiusY,
      flow,
      buildUp,
      hardness,
      pencil,
    };
    if (options.deferCpuRaster) {
      backing.allDabs.push(dabDesc);
      backing.pendingDabs.push(dabDesc);
      recordDeferredStandardDab(backing, stroke, dabDesc);
      return;
    }
    flushDeferredCpuDabs(backing);
    backing.allDabs.push(dabDesc);
    backing.pendingDabs.push(dabDesc);
    backing.deferredDabCursor = backing.allDabs.length;
    rasterizeStandardDabToBacking(backing, dabDesc, stroke);
    return;
  }

  if (backing) {
    flushDeferredCpuDabs(backing);
    backing.subtileBoundsAuthoritative = false;
  }

  // The dab is stamped in layer pixels: `directionAngle` is already measured there, a fixed angle is
  // the canvas's, so a rotated layer takes its own turn off.
  const tipAngle = ((options.tipAngle ?? 0) * Math.PI / 180) + (options.tipFollowDirection ? directionAngle : -stroke.rotation);
  const tipCosine = Math.cos(-tipAngle);
  const tipSine = Math.sin(-tipAngle);
  const extentX = tip ? Math.abs(tipCosine) * radiusX + Math.abs(tipSine) * radiusY : radiusX;
  const extentY = tip ? Math.abs(tipSine) * radiusX + Math.abs(tipCosine) * radiusY : radiusY;
  const minX = Math.max(0, Math.floor(sample.x - extentX - 1));
  const minY = Math.max(0, Math.floor(sample.y - extentY - 1));
  const maxX = Math.min(stroke.width - 1, Math.ceil(sample.x + extentX + 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(sample.y + extentY + 1));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);
  const edge = 1 / Math.max(0.5, Math.min(radiusX, radiusY));
  const sparseTiles = backing && !backing.flat ? backing.tiles : null;
  const flatCoverage = sparseTiles ? null : (backing?.flat ?? stroke.coverage);
  const mapPoint = selection
    ? prepareSourceToDocumentPoint({
        offset: stroke.documentOffset,
        rotation: stroke.rotation,
        size: stroke.displaySize,
        sourceSize: { w: stroke.width, h: stroke.height },
        ...(stroke.quad ? { quad: stroke.quad } : {}),
      })
    : null;
  const scratchPoint = { x: 0, y: 0 };
  const lut = !tip && !pencil && Math.min(radiusX, radiusY) >= FAST_RADIAL_MIN_RADIUS && exponent < 8
    ? getRadialBrushLut(hardness, exponent)
    : null;
  const smallCoreDistSq = (1 / 64) * (1 / 64);
  const invRx = 1 / radiusX;
  const invRy = 1 / radiusY;
  const tipW = tip ? tip.width : 0;
  const tipH = tip ? tip.height : 0;
  const tipMask = tip ? tip.mask : null;
  const tipMaxX = Math.max(0, tipW - 1);
  const tipMaxY = Math.max(0, tipH - 1);
  const uScale = 1 / (radiusX * 2);
  const vScale = 1 / (radiusY * 2);
  const tipSpanY = options.tipFlip ? -radiusY * 2 : radiusY * 2;
  let pendingX0 = Infinity;
  let pendingY0 = Infinity;
  let pendingX1 = -1;
  let pendingY1 = -1;
  let boundsX0 = Infinity;
  let boundsY0 = Infinity;
  let boundsX1 = -1;
  let boundsY1 = -1;

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * stroke.width;
    const tileY = y >>> SPARSE_COVERAGE_TILE_SHIFT;
    const localYOffset = (y & SPARSE_COVERAGE_TILE_MASK) << SPARSE_COVERAGE_TILE_SHIFT;
    let cachedTileX = -1;
    let cachedTile: Float32Array | null = null;
    let changedRowX0 = Infinity;
    let changedRowX1 = -1;
    let rowX0 = minX;
    let rowX1 = maxX;
    const dyRow = y + 0.5 - sample.y;
    let dySq = 0;

    if (tip) {
      // Clip the row analytically to the u,v in [0,1] parallelogram (padded; the
      // exact test below still decides every pixel).
      const clipPad = 1e-6;
      const bases = [dyRow * -tipSine, dyRow * tipCosine] as const;
      const coefX = [tipCosine, tipSine] as const;
      const scales = [uScale, vScale] as const;
      for (let k = 0; k < 2; k += 1) {
        const c = coefX[k]! * scales[k]!;
        const base = 0.5 + bases[k]! * scales[k]!;
        // value(x) = base + (x + 0.5 - sample.x) * c must be within [-pad, 1 + pad]
        if (Math.abs(c) < 1e-12) {
          if (base < -clipPad || base > 1 + clipPad) {
            rowX0 = 1;
            rowX1 = 0;
          }
          continue;
        }
        const xa = sample.x - 0.5 + (-clipPad - base) / c;
        const xb = sample.x - 0.5 + (1 + clipPad - base) / c;
        const lo = Math.floor(Math.min(xa, xb)) - 1;
        const hi = Math.ceil(Math.max(xa, xb)) + 1;
        if (lo > rowX0) rowX0 = lo;
        if (hi < rowX1) rowX1 = hi;
      }
    } else {
      const dyNorm = dyRow * invRy;
      dySq = dyNorm * dyNorm;
      // Mask is zero from normalized distance 1 on (pencil: beyond 1).
      if (dySq > 1) continue;
      const halfChord = radiusX * Math.sqrt(Math.max(0, 1 - dySq));
      rowX0 = Math.max(minX, Math.floor(sample.x - halfChord - 0.5) - 1);
      rowX1 = Math.min(maxX, Math.ceil(sample.x + halfChord - 0.5) + 1);
    }
    if (rowX0 > rowX1) continue;
    let rowDabX0 = Infinity;
    let rowDabX1 = -1;

    for (let x = rowX0; x <= rowX1; x += 1) {
      const dx = x + 0.5 - sample.x;
      let mask: number;
      if (tipMask) {
        const localX = dx * tipCosine - dyRow * tipSine;
        const localY = dx * tipSine + dyRow * tipCosine;
        const u = 0.5 + localX / (radiusX * 2);
        const v = 0.5 + localY / tipSpanY;
        if (u < 0 || u > 1 || v < 0 || v > 1 || !Number.isFinite(u) || !Number.isFinite(v)) continue;
        const tx0 = u * tipMaxX;
        const ty0 = v * tipMaxY;
        const ix0 = Math.floor(tx0);
        const iy0 = Math.floor(ty0);
        const ix1 = Math.min(tipW - 1, ix0 + 1);
        const iy1 = Math.min(tipH - 1, iy0 + 1);
        const tx = tx0 - ix0;
        const ty = ty0 - iy0;
        const top = (tipMask[iy0 * tipW + ix0] ?? 0) * (1 - tx) + (tipMask[iy0 * tipW + ix1] ?? 0) * tx;
        const bottom = (tipMask[iy1 * tipW + ix0] ?? 0) * (1 - tx) + (tipMask[iy1 * tipW + ix1] ?? 0) * tx;
        const blended = top * (1 - ty) + bottom * ty;
        mask = blended < 0 ? 0 : blended > 1 ? 1 : blended;
      } else if (lut) {
        const dxNorm = dx * invRx;
        const distSq = dxNorm * dxNorm + dySq;
        if (distSq >= 1) continue;
        if (distSq >= smallCoreDistSq) {
          const scaled = Math.sqrt(distSq) * FAST_LUT_SIZE;
          const idx = scaled | 0;
          const m0 = lut[idx]!;
          mask = m0 + (lut[idx + 1]! - m0) * (scaled - idx);
        } else {
          mask = brushValue(Math.sqrt(distSq), edge, exponent);
        }
      } else {
        const distance = Math.hypot(dx / radiusX, dyRow / radiusY);
        mask = pencil ? (distance <= 1 ? 1 : 0) : brushValue(distance, edge, exponent);
      }

      if (mask <= 0) {
        continue;
      }

      let dab = mask;
      if (mapPoint) {
        if (!mapPoint(x + 0.5, y + 0.5, scratchPoint)) {
          scratchPoint.x = OFF_QUAD_COORDINATE;
          scratchPoint.y = OFF_QUAD_COORDINATE;
        }
        dab *= selectionValueAt(selection!, scratchPoint.x, scratchPoint.y);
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
        cachedTile![localIndex] = coverageAfterDab(current, flow, buildUp, dab);
        const stored = cachedTile![localIndex]!;
        if (stored > 0) backing.hasNonZero = true;
        if (stored !== current) {
          if (changedRowX0 === Infinity) changedRowX0 = x;
          changedRowX1 = x;
        }
      } else {
        const index = row + x;
        const current = flatCoverage![index] ?? 0;
        flatCoverage![index] = coverageAfterDab(current, flow, buildUp, dab);
        const stored = flatCoverage![index]!;
        if (backing && stored > 0) backing.hasNonZero = true;
        if (stored !== current) {
          if (changedRowX0 === Infinity) changedRowX0 = x;
          changedRowX1 = x;
        }
      }

      if (rowDabX0 === Infinity) rowDabX0 = x;
      rowDabX1 = x;
    }

    if (rowDabX1 >= 0) {
      if (rowDabX0 < boundsX0) boundsX0 = rowDabX0;
      if (rowDabX1 > boundsX1) boundsX1 = rowDabX1;
      if (boundsY0 === Infinity) boundsY0 = y;
      boundsY1 = y;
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

  if (boundsY1 >= 0) {
    extendBounds(stroke, boundsX0, boundsY0);
    extendBounds(stroke, boundsX1, boundsY1);
  }
  if (pendingY1 >= 0) {
    extendPendingBounds(stroke, pendingX0, pendingY0);
    extendPendingBounds(stroke, pendingX1, pendingY1);
  }
}

/** Normalized distance a soft small dab keeps from the centre of the pixel under the pointer. */
const SMALL_DAB_POINTER_PIXEL_REACH = 0.75;

/**
 * Where a round dab near the 1 px floor is centred. Without this a dab narrower than a
 * pixel's half-diagonal can miss the centre of the pixel under the pointer and paint
 * nothing. The Pencil (hard threshold, GIMP_ALGORITHMS.md §6.4) snaps to that pixel's
 * centre, and up to a radius of √2 (too small for a solid 3 × 3) to the pixel's nearest corner,
 * so a 2 px Pencil is always a 2 × 2 block, never a 5-pixel plus. Brush and Eraser are pulled toward it just enough that the centre sits within
 * SMALL_DAB_POINTER_PIXEL_REACH of the dab, so a soft dab still fades with the sub-pixel
 * position; the pull fades out continuously and is gone from a radius of about 0.94 px.
 */
function smallDabCentre(pointer: BrushSample, radiusX: number, radiusY: number, pencil: boolean): BrushSample {
  const axis = (value: number, radius: number, mirrored: boolean | undefined): number => {
    const pixelCentre = (mirrored ? Math.ceil(value) - 1 : Math.floor(value)) + 0.5;
    if (pencil) {
      if (radius < Math.SQRT1_2) return pixelCentre;
      if (radius >= Math.SQRT2) return value;
      return mirrored ? Math.ceil(value - 0.5) : Math.floor(value + 0.5);
    }
    const keep = Math.min(1, SMALL_DAB_POINTER_PIXEL_REACH * radius / Math.SQRT1_2);
    return keep >= 1 ? value : pixelCentre + (value - pixelCentre) * keep;
  };
  const x = axis(pointer.x, radiusX, pointer.mirroredX);
  const y = axis(pointer.y, radiusY, pointer.mirroredY);
  return x === pointer.x && y === pointer.y ? pointer : { ...pointer, x, y };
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
