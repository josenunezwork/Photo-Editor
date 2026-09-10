import type { Document } from '@/model/Document';
import { clamp01 } from '@/lib/mathUtils';

export { clamp01 };

export type SelectionCombineMode = 'replace' | 'add' | 'subtract' | 'intersect';

export interface SelectionBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Selection {
  id: string;
  width: number;
  height: number;
  data: Float32Array;
  bounds: SelectionBounds | null;
  feather: number;
}

/** An owned backing allocation retained by a history command. */
export interface SelectionRetainedBuffer {
  readonly buffer: ArrayBufferLike;
  readonly byteLength: number;
}

export interface RasterShapeOptions {
  width: number;
  height: number;
  antialias?: boolean;
}

export interface RectShape {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PointShape {
  x: number;
  y: number;
}

const AA_SAMPLES: readonly PointShape[] = [
  { x: 0.25, y: 0.25 },
  { x: 0.75, y: 0.25 },
  { x: 0.25, y: 0.75 },
  { x: 0.75, y: 0.75 },
];

const CENTER_SAMPLE: readonly PointShape[] = [{ x: 0.5, y: 0.5 }];

function createSelectionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `selection-${crypto.randomUUID()}`;
  }

  return `selection-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function cloneSelection(selection: Selection): Selection {
  return {
    ...selection,
    id: createSelectionId(),
    data: new Float32Array(selection.data),
  };
}

export function selectionValueAt(selection: Selection | null, x: number, y: number): number {
  if (!selection) {
    return 1;
  }

  const ix = Math.floor(x);
  const iy = Math.floor(y);

  if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) {
    return 0;
  }

  return selection.data[iy * selection.width + ix] ?? 0;
}


export function createSelectionFromMask(
  width: number,
  height: number,
  data: Float32Array,
  feather = 0,
): Selection {
  if (data.length !== width * height) {
    throw new Error('Selection mask size does not match its dimensions.');
  }

  const clamped = new Float32Array(data.length);

  for (let index = 0; index < data.length; index += 1) {
    clamped[index] = clamp01(data[index] ?? 0);
  }

  return createSelectionFromNormalizedMask(width, height, clamped, feather);
}

/**
 * Creates a selection from caller-owned coverage that is already normalized to
 * the inclusive 0..1 range. This avoids a second full-mask copy while loading
 * trusted decoded data; callers must not mutate `data` after handing it off.
 */
export function createSelectionFromNormalizedMask(
  width: number,
  height: number,
  data: Float32Array,
  feather = 0,
): Selection {
  if (data.length !== width * height) {
    throw new Error('Selection mask size does not match its dimensions.');
  }

  return {
    id: createSelectionId(),
    width,
    height,
    data,
    bounds: boundsFromMask(width, height, data),
    feather,
  };
}

export function createFullSelection(width: number, height: number): Selection {
  return createSelectionFromMask(width, height, new Float32Array(width * height).fill(1));
}

export function createEmptySelection(width: number, height: number): Selection {
  return createSelectionFromMask(width, height, new Float32Array(width * height));
}

export function boundsFromMask(width: number, height: number, data: Float32Array): SelectionBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      if ((data[row + x] ?? 0) <= 0) {
        continue;
      }

      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  };
}

export function combineSelections(
  current: Selection | null,
  addOn: Selection,
  mode: SelectionCombineMode,
  width: number,
  height: number,
): Selection | null {
  if (mode === 'replace') {
    return cloneSelection(addOn);
  }

  if (!current) {
    if (mode === 'subtract') {
      return createEmptySelection(width, height);
    }

    return cloneSelection(addOn);
  }

  const result = new Float32Array(width * height);

  for (let index = 0; index < result.length; index += 1) {
    const m = current.data[index] ?? 0;
    const a = addOn.data[index] ?? 0;
    const value = mode === 'add'
      ? m + a
      : mode === 'subtract'
        ? m - a
        : Math.min(m, a);
    result[index] = clamp01(value);
  }

  return createSelectionFromMask(width, height, result);
}

export function invertSelection(selection: Selection | null, width: number, height: number): Selection {
  const result = new Float32Array(width * height);

  if (!selection) {
    return createEmptySelection(width, height);
  }

  for (let index = 0; index < result.length; index += 1) {
    result[index] = 1 - (selection.data[index] ?? 0);
  }

  return createSelectionFromMask(width, height, result, selection.feather);
}

export function rasterizeRectangle(
  rect: RectShape,
  { width, height, antialias = true }: RasterShapeOptions,
): Selection {
  const data = new Float32Array(width * height);
  const x0 = Math.min(rect.x, rect.x + rect.w);
  const y0 = Math.min(rect.y, rect.y + rect.h);
  const x1 = Math.max(rect.x, rect.x + rect.w);
  const y1 = Math.max(rect.y, rect.y + rect.h);
  const samples = antialias ? AA_SAMPLES : [{ x: 0.5, y: 0.5 }];

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let inside = 0;

      for (const sample of samples) {
        const sx = x + sample.x;
        const sy = y + sample.y;

        if (sx >= x0 && sx < x1 && sy >= y0 && sy < y1) {
          inside += 1;
        }
      }

      data[row + x] = inside / samples.length;
    }
  }

  return createSelectionFromMask(width, height, data);
}

export function rasterizeEllipse(
  rect: RectShape,
  { width, height, antialias = true }: RasterShapeOptions,
): Selection {
  const data = new Float32Array(width * height);
  const x0 = Math.min(rect.x, rect.x + rect.w);
  const y0 = Math.min(rect.y, rect.y + rect.h);
  const x1 = Math.max(rect.x, rect.x + rect.w);
  const y1 = Math.max(rect.y, rect.y + rect.h);
  const rx = Math.max(0.0001, (x1 - x0) * 0.5);
  const ry = Math.max(0.0001, (y1 - y0) * 0.5);
  const cx = x0 + rx;
  const cy = y0 + ry;
  const samples = antialias ? AA_SAMPLES : [{ x: 0.5, y: 0.5 }];

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let inside = 0;

      for (const sample of samples) {
        const dx = (x + sample.x - cx) / rx;
        const dy = (y + sample.y - cy) / ry;

        if (dx * dx + dy * dy <= 1) {
          inside += 1;
        }
      }

      data[row + x] = inside / samples.length;
    }
  }

  return createSelectionFromMask(width, height, data);
}

/**
 * Even-odd polygon fill over the same sample grid a per-pixel point-in-polygon
 * test would use, but scanline-ordered: for each sample row the edge crossings
 * are computed once and turned into spans, instead of re-walking every edge for
 * every pixel. That is O(H·N + W·H) rather than O(W·H·N) — the difference
 * between 21 s and a few tens of ms for a 4000x3000 document with a 100-vertex
 * boundary, which is what a magnetic-lasso trace produces (GIMP_ALGORITHMS.md
 * §5.9.5). Results are identical: the crossing expression, the strict `x <
 * crossing` parity rule, and the sample offsets are unchanged.
 */
export function rasterizePolygon(
  points: readonly PointShape[],
  { width, height, antialias = true }: RasterShapeOptions,
): Selection {
  const data = new Float32Array(width * height);

  if (points.length < 3) {
    return createEmptySelection(width, height);
  }

  const samples = antialias ? AA_SAMPLES : CENTER_SAMPLE;
  const sampleRows = new Map<number, number[]>();

  for (const sample of samples) {
    const columns = sampleRows.get(sample.y);

    if (columns) {
      columns.push(sample.x);
    } else {
      sampleRows.set(sample.y, [sample.x]);
    }
  }

  const crossings = new Float64Array(points.length);
  const spans = new Int32Array(width + 1);

  for (let y = 0; y < height; y += 1) {
    spans.fill(0);
    let covered = false;

    for (const [sampleY, sampleColumns] of sampleRows) {
      const scanY = y + sampleY;
      let count = 0;
      let previous = points.length - 1;

      for (let current = 0; current < points.length; current += 1) {
        const a = points[current];
        const b = points[previous];
        previous = current;

        if (!a || !b || (a.y > scanY) === (b.y > scanY)) {
          continue;
        }

        crossings[count] = ((b.x - a.x) * (scanY - a.y)) / (b.y - a.y) + a.x;
        count += 1;
      }

      if (count === 0) {
        continue;
      }

      const sorted = crossings.subarray(0, count);
      sorted.sort();

      for (let index = 0; index < count; index += 1) {
        // Crossings strictly to the right of a sample decide its parity, so the
        // span starting at `sorted[index]` is inside exactly when the number of
        // remaining crossings is odd.
        if (((count - 1 - index) & 1) === 0) {
          continue;
        }

        const low = sorted[index] ?? 0;
        const high = index + 1 < count ? sorted[index + 1] ?? low : Number.POSITIVE_INFINITY;

        for (const sampleX of sampleColumns) {
          const start = Math.max(0, Math.ceil(low - sampleX));
          const end = Math.min(width, Math.ceil(high - sampleX));

          if (end > start) {
            spans[start] += 1;
            spans[end] -= 1;
            covered = true;
          }
        }
      }
    }

    if (!covered) {
      continue;
    }

    const row = y * width;
    let running = 0;

    for (let x = 0; x < width; x += 1) {
      running += spans[x] ?? 0;

      if (running > 0) {
        data[row + x] = running / samples.length;
      }
    }
  }

  return createSelectionFromMask(width, height, data);
}

export function featherSelection(selection: Selection, radius: number, edgeLock = true): Selection {
  const sigma = Math.max(0, radius) / 3.5;

  if (sigma <= 0) {
    return cloneSelection(selection);
  }

  const kernel = gaussianKernel(sigma);
  const temp = convolveHorizontal(selection.data, selection.width, selection.height, kernel, edgeLock);
  const blurred = convolveVertical(temp, selection.width, selection.height, kernel, edgeLock);
  return createSelectionFromMask(selection.width, selection.height, blurred, radius);
}

export function applyFeatherRadius(selection: Selection, radius: number, edgeLock = true): Selection {
  return radius > 0 ? featherSelection(selection, radius, edgeLock) : selection;
}

export function growSelection(selection: Selection, radius: number): Selection {
  return morphSelection(selection, Math.max(0, Math.round(radius)), 'max', false);
}

export function shrinkSelection(selection: Selection, radius: number, edgeLock = true): Selection {
  return morphSelection(selection, Math.max(0, Math.round(radius)), 'min', edgeLock);
}

export function borderSelection(selection: Selection, radius: number, feathered = false): Selection {
  const grow = growSelection(selection, radius);
  const shrink = shrinkSelection(selection, radius, true);
  const data = new Float32Array(selection.width * selection.height);

  for (let index = 0; index < data.length; index += 1) {
    data[index] = clamp01((grow.data[index] ?? 0) - (shrink.data[index] ?? 0));
  }

  const border = createSelectionFromMask(selection.width, selection.height, data);
  return feathered ? featherSelection(border, radius, true) : border;
}

function morphSelection(selection: Selection, radius: number, mode: 'max' | 'min', edgeLock: boolean): Selection {
  if (radius <= 0) {
    return cloneSelection(selection);
  }

  const horizontal = morphHorizontal(selection.data, selection.width, selection.height, radius, mode, edgeLock);
  const vertical = morphVertical(horizontal, selection.width, selection.height, radius, mode, edgeLock);
  return createSelectionFromMask(selection.width, selection.height, vertical, selection.feather);
}

function morphHorizontal(
  source: Float32Array,
  width: number,
  height: number,
  radius: number,
  mode: 'max' | 'min',
  edgeLock: boolean,
): Float32Array {
  const result = new Float32Array(source.length);
  const outside = mode === 'min' && edgeLock ? 1 : 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let value = mode === 'max' ? 0 : 1;

      for (let dx = -radius; dx <= radius; dx += 1) {
        const nx = x + dx;
        const sample = nx < 0 || nx >= width ? outside : source[row + nx] ?? 0;
        value = mode === 'max' ? Math.max(value, sample) : Math.min(value, sample);
      }

      result[row + x] = value;
    }
  }

  return result;
}

function morphVertical(
  source: Float32Array,
  width: number,
  height: number,
  radius: number,
  mode: 'max' | 'min',
  edgeLock: boolean,
): Float32Array {
  const result = new Float32Array(source.length);
  const outside = mode === 'min' && edgeLock ? 1 : 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let value = mode === 'max' ? 0 : 1;

      for (let dy = -radius; dy <= radius; dy += 1) {
        const ny = y + dy;
        const sample = ny < 0 || ny >= height ? outside : source[ny * width + x] ?? 0;
        value = mode === 'max' ? Math.max(value, sample) : Math.min(value, sample);
      }

      result[row + x] = value;
    }
  }

  return result;
}

function gaussianKernel(sigma: number): Float32Array {
  let length = Math.ceil(sigma * 6.5);
  length += (length + 1) % 2;
  const radius = Math.max(1, Math.floor((length - 1) / 2));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;

  for (let index = -radius; index <= radius; index += 1) {
    const value = Math.exp(-(index * index) / (2 * sigma * sigma));
    kernel[index + radius] = value;
    sum += value;
  }

  for (let index = 0; index < kernel.length; index += 1) {
    kernel[index] = (kernel[index] ?? 0) / sum;
  }

  return kernel;
}

function convolveHorizontal(
  source: Float32Array,
  width: number,
  height: number,
  kernel: Float32Array,
  edgeLock: boolean,
): Float32Array {
  const result = new Float32Array(source.length);
  const radius = (kernel.length - 1) / 2;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let value = 0;

      for (let k = -radius; k <= radius; k += 1) {
        const nx = x + k;
        const sampleX = edgeLock ? Math.min(width - 1, Math.max(0, nx)) : nx;
        const sample = sampleX < 0 || sampleX >= width ? 0 : source[row + sampleX] ?? 0;
        value += sample * (kernel[k + radius] ?? 0);
      }

      result[row + x] = clamp01(value);
    }
  }

  return result;
}

function convolveVertical(
  source: Float32Array,
  width: number,
  height: number,
  kernel: Float32Array,
  edgeLock: boolean,
): Float32Array {
  const result = new Float32Array(source.length);
  const radius = (kernel.length - 1) / 2;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let value = 0;

      for (let k = -radius; k <= radius; k += 1) {
        const ny = y + k;
        const sampleY = edgeLock ? Math.min(height - 1, Math.max(0, ny)) : ny;
        const sample = sampleY < 0 || sampleY >= height ? 0 : source[sampleY * width + x] ?? 0;
        value += sample * (kernel[k + radius] ?? 0);
      }

      result[row + x] = clamp01(value);
    }
  }

  return result;
}

/**
 * Retained-byte accounting for selection masks.
 *
 * A selection's authoritative storage is `Selection.data`, a `Float32Array` of
 * `width × height` — **4 bytes per pixel**, on the JS heap. That is a different
 * cost from a layer mask, whose full-resolution copy is the RGBA8 GPU texture
 * `ResourceManager.uploadMaskData` writes via `maskToRgba8`. The two currently
 * carry the same bytes-per-pixel figure for entirely different reasons — JS heap
 * float storage here, GPU texel storage there — so they must not share a
 * constant even though both are "a mask". (`maskToR8` is the *selection*
 * texture's upload path, not the layer mask's.)
 *
 * On a 6000 × 4000 document one selection mask is 96 MB, against a history
 * budget that believes it has 512 MB to spend.
 */

/** Bytes of the backing allocation retained by a selection, or 0 when absent. */
export function selectionRetainedBytes(selection: Selection | null | undefined): number {
  return selection ? retainedSelectionBufferBytes(selection.data) : 0;
}

export function selectionRetainedBuffer(selection: Selection | null | undefined): SelectionRetainedBuffer | null {
  if (!selection) return null;
  return { buffer: selection.data.buffer, byteLength: retainedSelectionBufferBytes(selection.data) };
}

/**
 * A resizable or growable backing store can expand after a history descriptor
 * is recorded. Its maximum capacity is therefore the only stable retained
 * allocation charge; fixed buffers report that same value as their byte size.
 */
function retainedSelectionBufferBytes(data: Float32Array): number {
  const buffer = data.buffer;
  const maxByteLength = intrinsicBufferMaxByteLength(ArrayBuffer.prototype, buffer)
    ?? (typeof SharedArrayBuffer === 'undefined'
      ? null
      : intrinsicBufferMaxByteLength(SharedArrayBuffer.prototype, buffer));
  return maxByteLength ?? buffer.byteLength;
}

function intrinsicBufferMaxByteLength(prototype: object, buffer: ArrayBufferLike): number | null {
  try {
    const getter = Object.getOwnPropertyDescriptor(prototype, 'maxByteLength')?.get;
    const value = getter?.call(buffer);
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Both endpoint documents remain reachable through a history command's
 * closures. Preserve their actual backing allocations; the history estimator
 * deduplicates one union across Undo and Redo.
 */
export function documentPairSelectionBuffers(
  before: Document | null | undefined,
  after: Document | null | undefined,
): readonly SelectionRetainedBuffer[] {
  return [selectionRetainedBuffer(before?.selection), selectionRetainedBuffer(after?.selection)]
    .filter((buffer): buffer is SelectionRetainedBuffer => buffer !== null);
}
