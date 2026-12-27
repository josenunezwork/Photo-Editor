import { selectionValueAt, type Selection } from '@/model/Selection';
import { prepareSourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { dabPitch, walkDabPositions, type BrushSample } from '@/tools/paint/brush';
import { smudgeSubdivision, stampSmudgeDab, type SmudgeOptions, type SmudgeStrokeBounds } from './smudgeKernel';

export type { SmudgeOptions, SmudgeStrokeBounds } from './smudgeKernel';

export type SmudgeRegionReader = (rect: { x: number; y: number; w: number; h: number }) => Uint8Array | null;

const SMUDGE_TILE_SHIFT = 8;
const SMUDGE_TILE_SIZE = 1 << SMUDGE_TILE_SHIFT;
const SMUDGE_TILE_MASK = SMUDGE_TILE_SIZE - 1;
const SMUDGE_TILE_BYTES = SMUDGE_TILE_SIZE * SMUDGE_TILE_SIZE * 4;

export interface SmudgeStroke {
  width: number;
  height: number;
  /** Null until the first dab actually writes a pixel. */
  bounds: SmudgeStrokeBounds | null;
  /** Pixels modified since the last GPU region upload. */
  pendingBounds?: SmudgeStrokeBounds | null;
  /** Keys (row-major, 256-px grid) of every history tile a dab actually wrote a pixel into. */
  writtenTiles: Set<number>;
  pixels: Uint8Array;
  tiles?: Map<number, Uint8Array>;
  tilesX?: number;
  readRegion?: SmudgeRegionReader;
  packScratch?: Uint8Array;
  /** Pickup colour per brush cell, premultiplied by its alpha (0..255 scale). */
  accumulator: Float32Array;
  accumulatorSet: Uint8Array;
  accumulatorSize: number;
  last: BrushSample;
  distanceSinceLastDab: number;
  geometry: RasterLayerGeometry;
  selection: Selection | null;
  clipCoverage?: ((x: number, y: number) => number) | null;
}

function makeSmudgeClipper(geometry: RasterLayerGeometry, width: number, height: number, selection: Selection): (x: number, y: number) => number {
  const toDocument = prepareSourceToDocumentPoint({ ...geometry, sourceSize: { w: width, h: height } });
  const documentPoint = { x: 0, y: 0 };
  return (x, y) => (toDocument(x, y, documentPoint) ? selectionValueAt(selection, documentPoint.x, documentPoint.y) : 0);
}

export function beginSmudgeStroke(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  geometry: RasterLayerGeometry,
  sample: BrushSample,
  options: SmudgeOptions,
  selection: Selection | null,
  readRegion?: SmudgeRegionReader,
): SmudgeStroke {
  const useTiledBacking = typeof readRegion === 'function' && width > 0 && height > 0;
  const output = useTiledBacking
    ? new Uint8Array(0)
    : pixels instanceof Uint8Array
      ? pixels.slice()
      : Uint8Array.from(pixels);
  const accumulatorSize = Math.max(3, Math.ceil(options.size) + 4);
  const stroke: SmudgeStroke = {
    width,
    height,
    bounds: null,
    pendingBounds: null,
    writtenTiles: new Set<number>(),
    pixels: output,
    ...(useTiledBacking
      ? {
          tiles: new Map<number, Uint8Array>(),
          tilesX: Math.max(1, Math.ceil(width / SMUDGE_TILE_SIZE)),
          readRegion,
        }
      : {}),
    accumulator: new Float32Array(accumulatorSize * accumulatorSize * 4),
    accumulatorSet: new Uint8Array(accumulatorSize * accumulatorSize),
    accumulatorSize,
    last: sample,
    distanceSinceLastDab: 0,
    geometry,
    selection,
    clipCoverage: selection ? makeSmudgeClipper(geometry, width, height, selection) : null,
  };
  applySmudgeDab(stroke, sample, options);
  return stroke;
}

export function extendSmudgeStroke(stroke: SmudgeStroke, sample: BrushSample, options: SmudgeOptions): void {
  const dx = sample.x - stroke.last.x;
  const dy = sample.y - stroke.last.y;
  const displayDx = dx * stroke.geometry.size.w / Math.max(1, stroke.width);
  const displayDy = dy * stroke.geometry.size.h / Math.max(1, stroke.height);
  const distance = Math.hypot(displayDx, displayDy);
  if (distance <= 0.0001) return;

  const subdivision = smudgeSubdivision(options);
  stroke.distanceSinceLastDab = walkDabPositions(
    distance,
    stroke.distanceSinceLastDab,
    stroke.last.pressure,
    sample.pressure,
    (pressure) => dabPitch(options.size, options.spacing, pressure) / subdivision,
    (t) => applySmudgeDab(stroke, {
      x: stroke.last.x + dx * t,
      y: stroke.last.y + dy * t,
      pressure: stroke.last.pressure + (sample.pressure - stroke.last.pressure) * t,
    }, options),
  );
  stroke.last = sample;
}

function getOrLoadSmudgeTile(stroke: SmudgeStroke, tx: number, ty: number): Uint8Array {
  const tiles = stroke.tiles!;
  const key = ty * stroke.tilesX! + tx;
  let tile = tiles.get(key);
  if (tile) return tile;
  tile = new Uint8Array(SMUDGE_TILE_BYTES);
  const x0 = tx << SMUDGE_TILE_SHIFT;
  const y0 = ty << SMUDGE_TILE_SHIFT;
  const rw = Math.min(SMUDGE_TILE_SIZE, stroke.width - x0);
  const rh = Math.min(SMUDGE_TILE_SIZE, stroke.height - y0);
  if (rw > 0 && rh > 0 && stroke.readRegion) {
    const region = stroke.readRegion({ x: x0, y: y0, w: rw, h: rh });
    if (region) {
      if (rw === SMUDGE_TILE_SIZE) {
        tile.set(region.subarray(0, rw * rh * 4));
      } else {
        const srcRowBytes = rw * 4;
        const dstRowBytes = SMUDGE_TILE_SIZE * 4;
        for (let row = 0; row < rh; row += 1) {
          tile.set(region.subarray(row * srcRowBytes, (row + 1) * srcRowBytes), row * dstRowBytes);
        }
      }
    }
  }
  tiles.set(key, tile);
  return tile;
}

export function applySmudgeDab(stroke: SmudgeStroke, sample: BrushSample, options: SmudgeOptions): void {
  if (stroke.selection && !stroke.clipCoverage) {
    stroke.clipCoverage = makeSmudgeClipper(stroke.geometry, stroke.width, stroke.height, stroke.selection);
  }
  const writtenTiles = stroke.writtenTiles;
  const writtenTilesX = Math.max(1, Math.ceil(stroke.width / SMUDGE_TILE_SIZE));
  stampSmudgeDab({
    width: stroke.width,
    height: stroke.height,
    displayWidth: stroke.geometry.size.w,
    displayHeight: stroke.geometry.size.h,
    pixels: stroke.pixels,
    accumulator: stroke.accumulator,
    accumulatorSet: stroke.accumulatorSet,
    accumulatorSize: stroke.accumulatorSize,
    clipCoverage: stroke.clipCoverage ?? null,
    loadTile: stroke.tiles ? (tx, ty) => getOrLoadSmudgeTile(stroke, tx, ty) : null,
    tileShift: SMUDGE_TILE_SHIFT,
    onRowWrote(y, rowWroteX0, rowWroteX1) {
      const writtenRowBase = (y >>> SMUDGE_TILE_SHIFT) * writtenTilesX;
      for (let tx = rowWroteX0 >>> SMUDGE_TILE_SHIFT, txEnd = rowWroteX1 >>> SMUDGE_TILE_SHIFT; tx <= txEnd; tx += 1) {
        writtenTiles.add(writtenRowBase + tx);
      }
    },
    onDabBounds(dabX0, dabY0, dabX1, dabY1) {
      if (!stroke.bounds) {
        stroke.bounds = { x0: dabX0, y0: dabY0, x1: dabX1, y1: dabY1 };
      } else {
        if (dabX0 < stroke.bounds.x0) stroke.bounds.x0 = dabX0;
        if (dabY0 < stroke.bounds.y0) stroke.bounds.y0 = dabY0;
        if (dabX1 > stroke.bounds.x1) stroke.bounds.x1 = dabX1;
        if (dabY1 > stroke.bounds.y1) stroke.bounds.y1 = dabY1;
      }
      if (!stroke.pendingBounds) {
        stroke.pendingBounds = { x0: dabX0, y0: dabY0, x1: dabX1, y1: dabY1 };
      } else {
        if (dabX0 < stroke.pendingBounds.x0) stroke.pendingBounds.x0 = dabX0;
        if (dabY0 < stroke.pendingBounds.y0) stroke.pendingBounds.y0 = dabY0;
        if (dabX1 > stroke.pendingBounds.x1) stroke.pendingBounds.x1 = dabX1;
        if (dabY1 > stroke.pendingBounds.y1) stroke.pendingBounds.y1 = dabY1;
      }
    },
  }, sample, options);
}

/** Dirty sub-rectangle of everything the stroke has smudged so far (inclusive bounds → x/y/w/h), or `null`. */
export function smudgeStrokeDirtyRect(stroke: SmudgeStroke): { x: number; y: number; w: number; h: number } | null {
  const bounds = stroke.bounds;
  if (!bounds || stroke.width <= 0 || stroke.height <= 0) return null;
  const x0 = Math.max(0, bounds.x0);
  const y0 = Math.max(0, bounds.y0);
  const x1 = Math.min(stroke.width - 1, bounds.x1);
  const y1 = Math.min(stroke.height - 1, bounds.y1);
  return x1 < x0 || y1 < y0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The 256x256 history-grid tiles a stroke actually wrote into, in grid order, or `null`. */
export function smudgeStrokeTouchedTileRects(
  stroke: SmudgeStroke,
): Array<{ x: number; y: number; width: number; height: number }> | null {
  if (stroke.writtenTiles.size === 0 || stroke.width <= 0 || stroke.height <= 0) return null;
  const tilesX = Math.max(1, Math.ceil(stroke.width / SMUDGE_TILE_SIZE));
  return [...stroke.writtenTiles].sort((a, b) => a - b).map((key) => {
    const x = (key % tilesX) * SMUDGE_TILE_SIZE;
    const y = Math.floor(key / tilesX) * SMUDGE_TILE_SIZE;
    return {
      x,
      y,
      width: Math.min(SMUDGE_TILE_SIZE, stroke.width - x),
      height: Math.min(SMUDGE_TILE_SIZE, stroke.height - y),
    };
  });
}

function packSmudgeRect(stroke: SmudgeStroke, rect: { x: number; y: number; w: number; h: number }): Uint8Array {
  const byteLength = rect.w * rect.h * 4;
  if (!stroke.packScratch || stroke.packScratch.length < byteLength) {
    stroke.packScratch = new Uint8Array(Math.max(byteLength, stroke.packScratch ? stroke.packScratch.length * 2 : byteLength));
  }
  const out = stroke.packScratch.subarray(0, byteLength);
  if (!stroke.tiles) {
    const rowBytes = rect.w * 4;
    for (let row = 0; row < rect.h; row += 1) {
      const srcOffset = ((rect.y + row) * stroke.width + rect.x) * 4;
      out.set(stroke.pixels.subarray(srcOffset, srcOffset + rowBytes), row * rowBytes);
    }
    return out;
  }
  const rowBytes = rect.w * 4;
  for (let row = 0; row < rect.h; row += 1) {
    const y = rect.y + row;
    const ty = y >>> SMUDGE_TILE_SHIFT;
    const localYBase = ((y & SMUDGE_TILE_MASK) << SMUDGE_TILE_SHIFT) * 4;
    const dstRowOffset = row * rowBytes;
    let col = 0;
    while (col < rect.w) {
      const x = rect.x + col;
      const tx = x >>> SMUDGE_TILE_SHIFT;
      const localX = x & SMUDGE_TILE_MASK;
      const span = Math.min(rect.w - col, SMUDGE_TILE_SIZE - localX);
      const tile = getOrLoadSmudgeTile(stroke, tx, ty);
      const srcOffset = localYBase + localX * 4;
      out.set(tile.subarray(srcOffset, srcOffset + span * 4), dstRowOffset + col * 4);
      col += span;
    }
  }
  return out;
}

/** Consume and pack only the rectangle modified since the previous GPU upload. */
export function consumeSmudgePendingRegion(
  stroke: SmudgeStroke,
): { rect: { x: number; y: number; w: number; h: number }; pixels: Uint8Array } | null {
  const pending = stroke.pendingBounds;
  if (!pending || stroke.width <= 0 || stroke.height <= 0) return null;
  stroke.pendingBounds = null;
  const x0 = Math.max(0, pending.x0);
  const y0 = Math.max(0, pending.y0);
  const x1 = Math.min(stroke.width - 1, pending.x1);
  const y1 = Math.min(stroke.height - 1, pending.y1);
  if (x1 < x0 || y1 < y0) return null;
  const rect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return { rect, pixels: packSmudgeRect(stroke, rect) };
}

/** Materializes a full-drawable RGBA8 buffer when the region seam is unavailable. */
export function materializeSmudgePixels(stroke: SmudgeStroke): Uint8Array {
  if (!stroke.tiles) return stroke.pixels;
  if (stroke.pixels.length === stroke.width * stroke.height * 4) {
    const dirty = smudgeStrokeDirtyRect(stroke);
    if (dirty) {
      const packed = packSmudgeRect(stroke, dirty);
      const rowBytes = dirty.w * 4;
      for (let row = 0; row < dirty.h; row += 1) {
        const dst = ((dirty.y + row) * stroke.width + dirty.x) * 4;
        stroke.pixels.set(packed.subarray(row * rowBytes, (row + 1) * rowBytes), dst);
      }
    }
    return stroke.pixels;
  }
  const full = stroke.readRegion?.({ x: 0, y: 0, w: stroke.width, h: stroke.height });
  const output = full ? full.slice() : new Uint8Array(stroke.width * stroke.height * 4);
  for (const [key, tile] of stroke.tiles.entries()) {
    const ty = Math.floor(key / stroke.tilesX!);
    const tx = key - ty * stroke.tilesX!;
    const x0 = tx << SMUDGE_TILE_SHIFT;
    const y0 = ty << SMUDGE_TILE_SHIFT;
    const rw = Math.min(SMUDGE_TILE_SIZE, stroke.width - x0);
    const rh = Math.min(SMUDGE_TILE_SIZE, stroke.height - y0);
    const srcRowBytes = rw * 4;
    for (let row = 0; row < rh; row += 1) {
      const srcOffset = row * SMUDGE_TILE_SIZE * 4;
      const dstOffset = ((y0 + row) * stroke.width + x0) * 4;
      output.set(tile.subarray(srcOffset, srcOffset + srcRowBytes), dstOffset);
    }
  }
  stroke.pixels = output;
  return output;
}
