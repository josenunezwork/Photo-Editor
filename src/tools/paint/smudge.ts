import { selectionValueAt, type Selection } from '@/model/Selection';
import { prepareSourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { dabPitch, dabPressure, walkDabPositions, type BrushSample } from '@/tools/paint/brush';

export interface SmudgeOptions {
  size: number;
  hardness: number;
  spacing: number;
  rate: number;
  /** Lock Transparent Pixels: empty texels are skipped and never dilute the pickup; covered texels keep their alpha. */
  readonly transparencyLocked?: boolean;
}

/** Inclusive pixel bounds of everything a smudge stroke has written. */
export interface SmudgeStrokeBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Widest gap between dabs, as a share of the brush, that still drags detail as one streak. */
const SMUDGE_STREAK_PITCH = 0.02;
/** Up to this Spacing a smudge is one continuous drag; a wider one is asked for, and keeps its separate dabs. */
const SMUDGE_CONTINUOUS_SPACING = 25;

/**
 * How many dabs stand in for one at the set Spacing. Each dab lays the pickup down whole, so any
 * detail smaller than the pitch (a speck, a hair) used to repeat along the stroke like beads. Rate is
 * not rescaled: per dab the pickup slips back by (1 - rate) of the gap, so closer dabs drag colour just as far.
 */
function smudgeSubdivision(options: SmudgeOptions): number {
  if (options.spacing > SMUDGE_CONTINUOUS_SPACING) return 1;
  const pitch = dabPitch(options.size, options.spacing, 1);
  return Math.max(1, Math.ceil(pitch / Math.max(1, options.size * SMUDGE_STREAK_PITCH)));
}

export type SmudgeRegionReader = (rect: { x: number; y: number; w: number; h: number }) => Uint8Array | null;

const SMUDGE_TILE_SHIFT = 8;
const SMUDGE_TILE_SIZE = 1 << SMUDGE_TILE_SHIFT;
const SMUDGE_TILE_MASK = SMUDGE_TILE_SIZE - 1;
const SMUDGE_TILE_BYTES = SMUDGE_TILE_SIZE * SMUDGE_TILE_SIZE * 4;
const SMUDGE_LUT_SIZE = 4096;
const SMUDGE_FAST_MIN_RADIUS = 8;
/** The pickup's alpha is a float mix of bytes; above this it is an opaque 255. */
const SMUDGE_OPAQUE_ALPHA = 255 - 1e-6;

const cachedSmudgeLuts = new Map<number, Float32Array>();

function getSmudgeRadialLut(hardness: number, exponent: number): Float32Array {
  const key = Math.round(hardness * 1e6);
  let lut = cachedSmudgeLuts.get(key);
  if (lut) {
    return lut;
  }
  if (cachedSmudgeLuts.size >= 32) {
    cachedSmudgeLuts.clear();
  }
  lut = new Float32Array(SMUDGE_LUT_SIZE + 1);
  for (let i = 0; i < SMUDGE_LUT_SIZE; i += 1) {
    const d = i / SMUDGE_LUT_SIZE;
    const f = Math.min(1, Math.max(0, d ** exponent));
    lut[i] = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
  }
  lut[SMUDGE_LUT_SIZE] = 0;
  cachedSmudgeLuts.set(key, lut);
  return lut;
}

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
  // Pressure always sizes a smudge dab, so the pitch follows the dab (see `dabPitch`).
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
  if (tile) {
    return tile;
  }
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
  const pressure = dabPressure(sample.pressure);
  const radius = Math.max(0.5, options.size * pressure * 0.5);
  const radiusX = Math.max(0.5, radius * stroke.width / Math.max(1, stroke.geometry.size.w));
  const radiusY = Math.max(0.5, radius * stroke.height / Math.max(1, stroke.geometry.size.h));
  const hardness = Math.min(1, Math.max(0, options.hardness / 100));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);
  const minRadius = Math.min(radiusX, radiusY);
  const edge = 1 / Math.max(0.5, minRadius);
  const useFastRadial = minRadius >= SMUDGE_FAST_MIN_RADIUS;
  const lut = useFastRadial && exponent < 8 ? getSmudgeRadialLut(hardness, exponent) : null;
  const innerOneDistSq = useFastRadial && exponent >= 8 ? Math.pow(0.5 / 65536, 2 / exponent) : -1;
  const smallCoreDistSq = (1 / 64) * (1 / 64);
  const invRadiusX = 1 / radiusX;
  const invRadiusY = 1 / radiusY;
  const minX = Math.max(0, Math.floor(sample.x - radiusX - 1));
  const minY = Math.max(0, Math.floor(sample.y - radiusY - 1));
  const maxX = Math.min(stroke.width - 1, Math.ceil(sample.x + radiusX + 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(sample.y + radiusY + 1));
  const accSize = stroke.accumulatorSize;
  const gridCenter = (accSize - 1) * 0.5;
  const rate = Math.min(1, Math.max(0, options.rate / 100));
  const oneMinusRate = 1 - rate;
  const keepAlpha = options.transparencyLocked === true;
  const selection = stroke.selection;
  const hasSelection = selection !== null;
  // The same source-to-document map the brush and gradient clip with, so quad layers clip where their pixels land.
  const toDocument = hasSelection
    ? prepareSourceToDocumentPoint({ ...stroke.geometry, sourceSize: { w: stroke.width, h: stroke.height } })
    : null;
  const documentPoint = { x: 0, y: 0 };
  const accumulator = stroke.accumulator;
  const accumulatorSet = stroke.accumulatorSet;
  const useTiles = stroke.tiles !== undefined;
  const flatPixels = stroke.pixels;
  const writtenTiles = stroke.writtenTiles;
  const writtenTilesX = Math.max(1, Math.ceil(stroke.width / SMUDGE_TILE_SIZE));

  let dabX0 = Infinity;
  let dabY0 = Infinity;
  let dabX1 = -1;
  let dabY1 = -1;

  for (let y = minY; y <= maxY; y += 1) {
    const ny = (y + 0.5 - sample.y) * invRadiusY;
    const nySq = ny * ny;
    if (nySq >= 1) continue;
    const gy = Math.round(gridCenter + ny * radius);
    if (gy < 0 || gy >= accSize) continue;

    const halfChord = Math.sqrt(1 - nySq) * radiusX;
    const rowMinX = useFastRadial ? Math.max(minX, Math.ceil(sample.x - halfChord - 0.5)) : minX;
    const rowMaxX = useFastRadial ? Math.min(maxX, Math.floor(sample.x + halfChord - 0.5)) : maxX;
    if (rowMinX > rowMaxX) continue;

    const gyRow = gy * accSize;
    const ty = y >>> SMUDGE_TILE_SHIFT;
    const localRowBase = (y & SMUDGE_TILE_MASK) << SMUDGE_TILE_SHIFT;
    const flatRowBase = y * stroke.width;
    let cachedTx = -1;
    let cachedTile: Uint8Array | null = null;
    let rowWroteX0 = Infinity;
    let rowWroteX1 = -1;

    for (let x = rowMinX; x <= rowMaxX; x += 1) {
      const nx = (x + 0.5 - sample.x) * invRadiusX;
      const distSq = nx * nx + nySq;
      if (distSq >= 1) continue;
      const gx = Math.round(gridCenter + nx * radius);
      if (gx < 0 || gx >= accSize) continue;

      let mask: number;
      if (!useFastRadial) {
        const distance = Math.sqrt(distSq);
        if (distance >= 1 + edge) continue;
        const f = Math.min(1, Math.max(0, distance ** exponent));
        mask = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
      } else if (distSq <= innerOneDistSq) {
        mask = 1;
      } else if (lut && distSq >= smallCoreDistSq) {
        const scaled = Math.sqrt(distSq) * SMUDGE_LUT_SIZE;
        const idx = scaled | 0;
        const frac = scaled - idx;
        const m0 = lut[idx]!;
        mask = m0 + (lut[idx + 1]! - m0) * frac;
      } else {
        const distance = Math.sqrt(distSq);
        const f = Math.min(1, Math.max(0, distance ** exponent));
        mask = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
      }
      if (mask <= 0) continue;

      let coverage = mask;
      if (toDocument) {
        if (!toDocument(x + 0.5, y + 0.5, documentPoint)) continue;
        coverage *= selectionValueAt(selection, documentPoint.x, documentPoint.y);
        if (coverage <= 0) continue;
      }

      const accumulatorPixel = gyRow + gx;
      const accumulatorOffset = accumulatorPixel * 4;
      const wasSet = accumulatorSet[accumulatorPixel] !== 0;

      let buffer = flatPixels;
      let target = (flatRowBase + x) * 4;
      if (useTiles) {
        const tx = x >>> SMUDGE_TILE_SHIFT;
        if (tx !== cachedTx) {
          cachedTx = tx;
          cachedTile = getOrLoadSmudgeTile(stroke, tx, ty);
        }
        buffer = cachedTile!;
        target = (localRowBase + (x & SMUDGE_TILE_MASK)) * 4;
      }
      const c0 = buffer[target]!;
      const c1 = buffer[target + 1]!;
      const c2 = buffer[target + 2]!;
      const c3 = buffer[target + 3]!;
      if (keepAlpha) {
        // Lock Transparent Pixels: skip empty pixels so nothing spills out or pulls empty zero into the pickup,
        // and smear covered pixels' straight colour without changing alpha.
        if (c3 === 0) continue;
        const p0 = wasSet ? rate * accumulator[accumulatorOffset]! + oneMinusRate * c0 : c0;
        const p1 = wasSet ? rate * accumulator[accumulatorOffset + 1]! + oneMinusRate * c1 : c1;
        const p2 = wasSet ? rate * accumulator[accumulatorOffset + 2]! + oneMinusRate * c2 : c2;
        accumulator[accumulatorOffset] = p0;
        accumulator[accumulatorOffset + 1] = p1;
        accumulator[accumulatorOffset + 2] = p2;
        accumulator[accumulatorOffset + 3] = 255;
        buffer[target] = Math.round(c0 + (p0 - c0) * coverage);
        buffer[target + 1] = Math.round(c1 + (p1 - c1) * coverage);
        buffer[target + 2] = Math.round(c2 + (p2 - c2) * coverage);
      } else if (c3 === 255 && (!wasSet || accumulator[accumulatorOffset + 3]! > SMUDGE_OPAQUE_ALPHA)) {
        // Opaque paint over opaque pickup: premultiplied and straight colour are the same numbers.
        const p0 = wasSet ? rate * accumulator[accumulatorOffset]! + oneMinusRate * c0 : c0;
        const p1 = wasSet ? rate * accumulator[accumulatorOffset + 1]! + oneMinusRate * c1 : c1;
        const p2 = wasSet ? rate * accumulator[accumulatorOffset + 2]! + oneMinusRate * c2 : c2;
        const p3 = wasSet ? rate * accumulator[accumulatorOffset + 3]! + oneMinusRate * c3 : c3;
        accumulator[accumulatorOffset] = p0;
        accumulator[accumulatorOffset + 1] = p1;
        accumulator[accumulatorOffset + 2] = p2;
        accumulator[accumulatorOffset + 3] = p3;
        buffer[target] = Math.round(c0 + (p0 - c0) * coverage);
        buffer[target + 1] = Math.round(c1 + (p1 - c1) * coverage);
        buffer[target + 2] = Math.round(c2 + (p2 - c2) * coverage);
        buffer[target + 3] = Math.round(c3 + (p3 - c3) * coverage);
      } else {
        // Transparency is involved, so colour is mixed premultiplied by alpha: the colour
        // stored under a transparent texel weighs nothing, in the pickup and on the layer.
        const weight = c3 / 255;
        const m0 = c0 * weight;
        const m1 = c1 * weight;
        const m2 = c2 * weight;
        if (!wasSet) {
          accumulator[accumulatorOffset] = m0;
          accumulator[accumulatorOffset + 1] = m1;
          accumulator[accumulatorOffset + 2] = m2;
          accumulator[accumulatorOffset + 3] = c3;
        } else {
          const p0 = rate * accumulator[accumulatorOffset]! + oneMinusRate * m0;
          const p1 = rate * accumulator[accumulatorOffset + 1]! + oneMinusRate * m1;
          const p2 = rate * accumulator[accumulatorOffset + 2]! + oneMinusRate * m2;
          const p3 = rate * accumulator[accumulatorOffset + 3]! + oneMinusRate * c3;
          accumulator[accumulatorOffset] = p0;
          accumulator[accumulatorOffset + 1] = p1;
          accumulator[accumulatorOffset + 2] = p2;
          accumulator[accumulatorOffset + 3] = p3;
          const alpha = c3 + (p3 - c3) * coverage;
          const alphaByte = Math.round(alpha);
          buffer[target + 3] = alphaByte;
          // A texel that ends fully transparent keeps its stored colour.
          if (alphaByte > 0) {
            const unpremultiply = 255 / alpha;
            buffer[target] = Math.min(255, Math.round((m0 + (p0 - m0) * coverage) * unpremultiply));
            buffer[target + 1] = Math.min(255, Math.round((m1 + (p1 - m1) * coverage) * unpremultiply));
            buffer[target + 2] = Math.min(255, Math.round((m2 + (p2 - m2) * coverage) * unpremultiply));
          }
        }
      }

      accumulatorSet[accumulatorPixel] = 1;
      // Only bytes that actually changed dirty the stroke: a click without a drag, or a
      // drag over flat colour, uploads nothing and adds no History entry.
      if (buffer[target] === c0 && buffer[target + 1] === c1 && buffer[target + 2] === c2 && buffer[target + 3] === c3) continue;
      if (rowWroteX0 === Infinity) rowWroteX0 = x;
      rowWroteX1 = x;
    }

    if (rowWroteX1 >= 0) {
      const writtenRowBase = ty * writtenTilesX;
      for (let tx = rowWroteX0 >>> SMUDGE_TILE_SHIFT, txEnd = rowWroteX1 >>> SMUDGE_TILE_SHIFT; tx <= txEnd; tx += 1) {
        writtenTiles.add(writtenRowBase + tx);
      }
      if (rowWroteX0 < dabX0) dabX0 = rowWroteX0;
      if (rowWroteX1 > dabX1) dabX1 = rowWroteX1;
      if (dabY0 === Infinity) dabY0 = y;
      dabY1 = y;
    }
  }

  if (dabY1 >= 0) {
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
  }
}

/**
 * Dirty sub-rectangle of everything the stroke has smudged so far (inclusive
 * bounds → x/y/w/h), or `null` when no pixel has been touched. Region-scoped
 * compositing and byte-bounded history both read this instead of assuming the
 * whole drawable changed.
 */
export function smudgeStrokeDirtyRect(stroke: SmudgeStroke): { x: number; y: number; w: number; h: number } | null {
  const bounds = stroke.bounds;

  if (!bounds || stroke.width <= 0 || stroke.height <= 0) {
    return null;
  }

  const x0 = Math.max(0, bounds.x0);
  const y0 = Math.max(0, bounds.y0);
  const x1 = Math.min(stroke.width - 1, bounds.x1);
  const y1 = Math.min(stroke.height - 1, bounds.y1);

  return x1 < x0 || y1 < y0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * The 256x256 history-grid tiles a stroke actually wrote into, in grid order, or
 * `null` when it wrote nothing. A diagonal stroke touches far fewer tiles than its
 * bounding box covers; history built from these keeps the retained bytes (and the
 * async commit path) proportional to the work done. Every written pixel lies in
 * one of the returned tiles.
 */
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

/**
 * Consume and pack only the rectangle modified since the previous GPU upload.
 * Replace-mode scissored draws write directly to the live layer texture, so
 * earlier smudged regions remain intact without re-packing or re-uploading the
 * cumulative bounding box on every frame.
 */
export function consumeSmudgePendingRegion(
  stroke: SmudgeStroke,
): { rect: { x: number; y: number; w: number; h: number }; pixels: Uint8Array } | null {
  const pending = stroke.pendingBounds;
  if (!pending || stroke.width <= 0 || stroke.height <= 0) {
    return null;
  }
  stroke.pendingBounds = null;
  const x0 = Math.max(0, pending.x0);
  const y0 = Math.max(0, pending.y0);
  const x1 = Math.min(stroke.width - 1, pending.x1);
  const y1 = Math.min(stroke.height - 1, pending.y1);
  if (x1 < x0 || y1 < y0) {
    return null;
  }
  const rect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return { rect, pixels: packSmudgeRect(stroke, rect) };
}

/** Materializes a full-drawable RGBA8 buffer when the region seam is unavailable. */
export function materializeSmudgePixels(stroke: SmudgeStroke): Uint8Array {
  if (!stroke.tiles) {
    return stroke.pixels;
  }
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
