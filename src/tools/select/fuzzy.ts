import {
  createSelectionFromNormalizedMask,
  type Selection,
  type SelectionBounds,
} from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { Point } from '@/model/types';

export type { SelectCriterion } from '@/model/ToolValueTypes';

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface FuzzySelectOptions {
  threshold: number;
  criterion: SelectCriterion;
  antialias: boolean;
  diagonal: boolean;
}

export interface WandSelectOptions extends FuzzySelectOptions {
  contiguous: boolean;
}

export interface WandSamplePoint {
  source: 'document' | 'layer';
  x: number;
  y: number;
}

/**
 * Resolves the wand's sampling space without reading pixels or editor state.
 * Keeping this decision pure makes preview and click use the exact same
 * sample-merged coordinate contract.
 */
export function wandSamplePoint(
  sampleMerged: boolean,
  documentPoint: Point,
  layerPoint: Point,
): WandSamplePoint {
  const point = sampleMerged ? documentPoint : layerPoint;
  return {
    source: sampleMerged ? 'document' : 'layer',
    x: Math.floor(point.x),
    y: Math.floor(point.y),
  };
}

/** Computes the raw wand mask for both contiguous and global-by-color modes. */
export function computeWandSelection(
  source: PixelBuffer,
  x: number,
  y: number,
  options: WandSelectOptions,
): Selection {
  return options.contiguous
    ? fuzzySelect(source, x, y, options)
    : selectByColor(source, y * source.width + x, options);
}

export interface WandPreviewRequest {
  /** Point in the pixel source that will actually be sampled. */
  dedupePoint: Point;
  key: string;
  /** Document-space point retained for the eventual preview computation. */
  point: Point;
}

export interface WandPreviewScheduler<TRequest extends WandPreviewRequest> {
  clear(): void;
  dispose(): void;
  request(request: TRequest): void;
}

interface WandPreviewSchedulerPorts<TRequest extends WandPreviewRequest, TResult> {
  cancelFrame(frame: number): void;
  compute(request: TRequest): TResult | Promise<TResult>;
  onError?(error: unknown): void;
  publish(result: TResult, request: TRequest): void;
  requestFrame(callback: () => void): number;
}

/**
 * Trailing-frame scheduler for the CPU-heavy wand preview.
 *
 * Pointer moves within one pixel of the resolved sampling source are ignored.
 * This matters for transformed active layers, where a subpixel document-space
 * move can cross several source pixels. A newer request replaces a queued
 * frame, and work that arrives during an in-flight computation waits for the
 * next frame. Results invalidated by clear/dispose or superseded while
 * computing are never published.
 */
export function createWandPreviewScheduler<
  TRequest extends WandPreviewRequest,
  TResult,
>(ports: WandPreviewSchedulerPorts<TRequest, TResult>): WandPreviewScheduler<TRequest> {
  let disposed = false;
  let epoch = 0;
  let frame: number | null = null;
  let inFlight = false;
  let latest: TRequest | null = null;
  let lastStarted: TRequest | null = null;

  const cancelQueuedFrame = () => {
    if (frame !== null) {
      ports.cancelFrame(frame);
      frame = null;
    }
  };

  const schedule = () => {
    if (disposed || inFlight || frame !== null || latest === null) {
      return;
    }

    frame = ports.requestFrame(() => {
      frame = null;
      const request = latest;

      if (disposed || inFlight || request === null) {
        return;
      }

      latest = null;
      lastStarted = request;
      inFlight = true;
      const startedEpoch = epoch;

      void Promise.resolve()
        .then(() => ports.compute(request))
        .then((result) => {
          if (result === null && lastStarted === request) {
            lastStarted = null;
          }
          if (!disposed && startedEpoch === epoch && latest === null) {
            ports.publish(result, request);
          }
        })
        .catch((error: unknown) => {
          if (lastStarted === request) {
            lastStarted = null;
          }
          if (!disposed && startedEpoch === epoch) {
            ports.onError?.(error);
          }
        })
        .finally(() => {
          inFlight = false;
          schedule();
        });
    });
  };

  return {
    clear: () => {
      epoch += 1;
      latest = null;
      lastStarted = null;
      cancelQueuedFrame();
    },
    dispose: () => {
      disposed = true;
      epoch += 1;
      latest = null;
      lastStarted = null;
      cancelQueuedFrame();
    },
    request: (request) => {
      if (disposed) {
        return;
      }

      const reference = latest ?? lastStarted;
      if (
        reference?.key === request.key &&
        Math.hypot(
          reference.dedupePoint.x - request.dedupePoint.x,
          reference.dedupePoint.y - request.dedupePoint.y,
        ) <= 1
      ) {
        return;
      }

      latest = request;
      if (!inFlight) {
        cancelQueuedFrame();
      }
      schedule();
    },
  };
}

const EPSILON = 1e-6;

const BYTE_TO_UNIT = (() => {
  const table = new Float64Array(256);

  for (let index = 0; index < 256; index += 1) {
    table[index] = index / 255;
  }

  return table;
})();

interface CompositeTables {
  diffR: Float64Array;
  diffG: Float64Array;
  diffB: Float64Array;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  rInMin: number;
  rInMax: number;
  gInMin: number;
  gInMax: number;
  bInMin: number;
  bInMax: number;
}

interface SingleChannelTables {
  lut: Float64Array;
  minByte: number;
  maxByte: number;
}

function buildCompositeTables(
  referenceData: Uint8Array | Uint8ClampedArray,
  referenceBase: number,
  threshold: number,
  antialias: boolean,
): CompositeTables {
  const refR = BYTE_TO_UNIT[referenceData[referenceBase] ?? 0]!;
  const refG = BYTE_TO_UNIT[referenceData[referenceBase + 1] ?? 0]!;
  const refB = BYTE_TO_UNIT[referenceData[referenceBase + 2] ?? 0]!;
  const diffR = new Float64Array(256);
  const diffG = new Float64Array(256);
  const diffB = new Float64Array(256);
  let rMin = 256;
  let rMax = -1;
  let gMin = 256;
  let gMax = -1;
  let bMin = 256;
  let bMax = -1;
  let rInMin = 256;
  let rInMax = -1;
  let gInMin = 256;
  let gInMax = -1;
  let bInMin = 256;
  let bInMax = -1;

  for (let byte = 0; byte < 256; byte += 1) {
    const unit = BYTE_TO_UNIT[byte]!;
    const dr = Math.abs(refR - unit);
    const dg = Math.abs(refG - unit);
    const db = Math.abs(refB - unit);
    diffR[byte] = dr;
    diffG[byte] = dg;
    diffB[byte] = db;

    const vr = selectValue(dr, threshold, antialias);
    if (vr > 0) {
      if (byte < rMin) rMin = byte;
      if (byte > rMax) rMax = byte;
      if (vr === 1) {
        if (byte < rInMin) rInMin = byte;
        if (byte > rInMax) rInMax = byte;
      }
    }

    const vg = selectValue(dg, threshold, antialias);
    if (vg > 0) {
      if (byte < gMin) gMin = byte;
      if (byte > gMax) gMax = byte;
      if (vg === 1) {
        if (byte < gInMin) gInMin = byte;
        if (byte > gInMax) gInMax = byte;
      }
    }

    const vb = selectValue(db, threshold, antialias);
    if (vb > 0) {
      if (byte < bMin) bMin = byte;
      if (byte > bMax) bMax = byte;
      if (vb === 1) {
        if (byte < bInMin) bInMin = byte;
        if (byte > bInMax) bInMax = byte;
      }
    }
  }

  return {
    diffR,
    diffG,
    diffB,
    rMin,
    rMax,
    gMin,
    gMax,
    bMin,
    bMax,
    rInMin,
    rInMax,
    gInMin,
    gInMax,
    bInMin,
    bInMax,
  };
}

function buildSingleChannelTables(
  refByte: number,
  threshold: number,
  antialias: boolean,
): SingleChannelTables {
  const refUnit = BYTE_TO_UNIT[refByte]!;
  const lut = new Float64Array(256);
  let minByte = 256;
  let maxByte = -1;

  for (let byte = 0; byte < 256; byte += 1) {
    const coverage = selectValue(Math.abs(refUnit - BYTE_TO_UNIT[byte]!), threshold, antialias);
    lut[byte] = coverage;

    if (coverage > 0) {
      if (byte < minByte) minByte = byte;
      if (byte > maxByte) maxByte = byte;
    }
  }

  return { lut, minByte, maxByte };
}

function singleChannelOffset(criterion: SelectCriterion): 0 | 1 | 2 | 3 | null {
  if (criterion === 'red') return 0;
  if (criterion === 'green') return 1;
  if (criterion === 'blue') return 2;
  if (criterion === 'alpha') return 3;
  return null;
}

function buildPixelEvaluator(
  referenceData: Uint8Array | Uint8ClampedArray,
  referenceBase: number,
  data: Uint8Array | Uint8ClampedArray,
  criterion: SelectCriterion,
  threshold: number,
  antialias: boolean,
): (base: number) => number {
  if (criterion === 'composite') {
    const {
      diffR,
      diffG,
      diffB,
      rMin,
      rMax,
      gMin,
      gMax,
      bMin,
      bMax,
      rInMin,
      rInMax,
      gInMin,
      gInMax,
      bInMin,
      bInMax,
    } = buildCompositeTables(referenceData, referenceBase, threshold, antialias);

    return (base: number): number => {
      const r = data[base] ?? 0;
      if (r < rMin || r > rMax) return 0;
      const g = data[base + 1] ?? 0;
      if (g < gMin || g > gMax) return 0;
      const b = data[base + 2] ?? 0;
      if (b < bMin || b > bMax) return 0;

      if (
        r >= rInMin && r <= rInMax &&
        g >= gInMin && g <= gInMax &&
        b >= bInMin && b <= bInMax
      ) {
        return 1;
      }

      const dr = diffR[r]!;
      const dg = diffG[g]!;
      const db = diffB[b]!;
      const maxRG = dr >= dg ? dr : dg;
      return selectValue(maxRG >= db ? maxRG : db, threshold, antialias);
    };
  }

  const offset = singleChannelOffset(criterion);
  if (offset !== null) {
    const { lut } = buildSingleChannelTables(
      referenceData[referenceBase + offset] ?? 0,
      threshold,
      antialias,
    );
    return (base: number): number => lut[data[base + offset] ?? 0]!;
  }

  if (criterion === 'value') {
    const refMax = Math.max(
      referenceData[referenceBase] ?? 0,
      referenceData[referenceBase + 1] ?? 0,
      referenceData[referenceBase + 2] ?? 0,
    );
    const { lut } = buildSingleChannelTables(refMax, threshold, antialias);
    return (base: number): number => {
      const r = data[base] ?? 0;
      const g = data[base + 1] ?? 0;
      const b = data[base + 2] ?? 0;
      const maxRG = r >= g ? r : g;
      return lut[maxRG >= b ? maxRG : b]!;
    };
  }

  const hsvA = rgbToHsv(
    BYTE_TO_UNIT[referenceData[referenceBase] ?? 0]!,
    BYTE_TO_UNIT[referenceData[referenceBase + 1] ?? 0]!,
    BYTE_TO_UNIT[referenceData[referenceBase + 2] ?? 0]!,
  );

  if (criterion === 'saturation') {
    const sA = hsvA.s;
    return (base: number): number => {
      const r = BYTE_TO_UNIT[data[base] ?? 0]!;
      const g = BYTE_TO_UNIT[data[base + 1] ?? 0]!;
      const b = BYTE_TO_UNIT[data[base + 2] ?? 0]!;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sB = max <= EPSILON ? 0 : (max - min) / max;
      return selectValue(Math.abs(sA - sB), threshold, antialias);
    };
  }

  const hA = hsvA.h;
  const sAZero = hsvA.s <= EPSILON;
  return (base: number): number => {
    const r = BYTE_TO_UNIT[data[base] ?? 0]!;
    const g = BYTE_TO_UNIT[data[base + 1] ?? 0]!;
    const b = BYTE_TO_UNIT[data[base + 2] ?? 0]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const sB = max <= EPSILON ? 0 : delta / max;

    if (sAZero !== (sB <= EPSILON)) {
      return selectValue(10, threshold, antialias);
    }

    let hB = 0;
    if (delta > EPSILON) {
      if (max === r) {
        hB = (g - b) / delta + (g < b ? 6 : 0);
      } else if (max === g) {
        hB = (b - r) / delta + 2;
      } else {
        hB = (r - g) / delta + 4;
      }

      hB /= 6;
    }

    const m = Math.abs(hA - hB);
    return selectValue(Math.min(m, 1 - m), threshold, antialias);
  };
}

export function fuzzySelect(
  source: PixelBuffer,
  sx: number,
  sy: number,
  options: FuzzySelectOptions,
): Selection {
  const width = source.width;
  const height = source.height;
  const pixelCount = width * height;
  const mask = new Float32Array(pixelCount);

  if (width <= 0 || height <= 0) {
    return createSelectionFromNormalizedMask(width, height, mask, 0, null);
  }

  const x = Math.min(width - 1, Math.max(0, Math.floor(sx)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(sy)));
  const threshold = Math.min(1, Math.max(0, options.threshold / 255));
  const seedIndex = y * width + x;
  const seedBase = seedIndex * 4;
  const evalPixel = buildPixelEvaluator(
    source.data,
    seedBase,
    source.data,
    options.criterion,
    threshold,
    options.antialias,
  );
  const initialValue = evalPixel(seedBase);

  if (initialValue <= 0) {
    return createSelectionFromNormalizedMask(width, height, mask, 0, null);
  }

  const seen = new Uint8Array(pixelCount);
  const diagonal = options.diagonal;

  // Span stack stores triples `(rowY, spanLeft, spanRight)` instead of per-pixel
  // indices so wide sky/background runs push two neighbour intervals rather than
  // thousands of individual pixels. Marking rejected pixels in `seen` bounds
  // every pixel to at most one colour evaluation, including under diagonal expansion.
  let stack = new Int32Array(Math.max(96, height * 6));
  let top = 0;

  const pushSpan = (ny: number, left: number, right: number) => {
    if (top + 3 > stack.length) {
      const grown = new Int32Array(stack.length * 2);
      grown.set(stack);
      stack = grown;
    }

    stack[top] = ny;
    stack[top + 1] = left;
    stack[top + 2] = right;
    top += 3;
  };

  let minX = x;
  let maxX = x;
  let minY = y;
  let maxY = y;

  mask[seedIndex] = initialValue;
  seen[seedIndex] = 1;

  const seedRow = y * width;
  let seedXl = x - 1;
  while (seedXl >= 0) {
    const idx = seedRow + seedXl;
    const value = evalPixel(idx * 4);
    seen[idx] = 1;

    if (value <= 0) {
      break;
    }

    mask[idx] = value;
    seedXl -= 1;
  }
  seedXl += 1;

  let seedXr = x + 1;
  while (seedXr < width) {
    const idx = seedRow + seedXr;
    const value = evalPixel(idx * 4);
    seen[idx] = 1;

    if (value <= 0) {
      break;
    }

    mask[idx] = value;
    seedXr += 1;
  }
  seedXr -= 1;

  minX = seedXl;
  maxX = seedXr;

  const initLeft = diagonal ? (seedXl > 0 ? seedXl - 1 : 0) : seedXl;
  const initRight = diagonal ? (seedXr + 1 < width ? seedXr + 1 : width - 1) : seedXr;
  if (y > 0) pushSpan(y - 1, initLeft, initRight);
  if (y + 1 < height) pushSpan(y + 1, initLeft, initRight);

  while (top > 0) {
    const spanRight = stack[top - 1]!;
    const spanLeft = stack[top - 2]!;
    const py = stack[top - 3]!;
    top -= 3;
    const rowOffset = py * width;

    for (let px = spanLeft; px <= spanRight; px += 1) {
      const point = rowOffset + px;

      if (seen[point]) {
        continue;
      }

      const seedValue = evalPixel(point * 4);
      seen[point] = 1;

      if (seedValue <= 0) {
        continue;
      }

      mask[point] = seedValue;

      let xl = px - 1;
      while (xl >= 0) {
        const index = rowOffset + xl;

        if (seen[index]) {
          break;
        }

        const value = evalPixel(index * 4);
        seen[index] = 1;

        if (value <= 0) {
          break;
        }

        mask[index] = value;
        xl -= 1;
      }
      xl += 1;

      let xr = px + 1;
      while (xr < width) {
        const index = rowOffset + xr;

        if (seen[index]) {
          break;
        }

        const value = evalPixel(index * 4);
        seen[index] = 1;

        if (value <= 0) {
          break;
        }

        mask[index] = value;
        xr += 1;
      }
      xr -= 1;

      if (xl < minX) minX = xl;
      if (xr > maxX) maxX = xr;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;

      const start = diagonal ? (xl > 0 ? xl - 1 : 0) : xl;
      const end = diagonal ? (xr + 1 < width ? xr + 1 : width - 1) : xr;

      if (py > 0) pushSpan(py - 1, start, end);
      if (py + 1 < height) pushSpan(py + 1, start, end);

      px = xr;
    }
  }

  const bounds: SelectionBounds = {
    x: minX,
    y: minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  };

  // `mask` is local, is never handed to anyone else, and every value written
  // into it came from `selectValue`, which returns inside 0..1 on every branch.
  // Both halves of `createSelectionFromNormalizedMask`'s contract therefore
  // hold, and passing `bounds` skips a second full-image scan.
  return createSelectionFromNormalizedMask(width, height, mask, 0, bounds);
}

/** Explicit 8-bit sRGB reference for Select by Color; alpha defaults to opaque. */
export interface ReferenceColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

/**
 * A reference *pixel index* (what the wand's non-contiguous mode has) or a
 * reference *color* (what a Color Range dialog has). GIMP's own
 * `gimp_pickable_contiguous_region_by_color` takes a colour — the seed location
 * is only ever a convenience. See GIMP_ALGORITHMS.md §5.4.
 */
export type SelectByColorReference = number | ReferenceColor;

function referenceBytes(color: ReferenceColor): Uint8Array {
  const byte = (value: number) => Math.min(255, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
  return Uint8Array.of(byte(color.r), byte(color.g), byte(color.b), byte(color.a ?? 255));
}

export function selectByColor(
  source: PixelBuffer,
  reference: SelectByColorReference,
  options: Omit<FuzzySelectOptions, 'diagonal'>,
): Selection {
  const width = source.width;
  const height = source.height;
  const mask = new Float32Array(width * height);

  if (width <= 0 || height <= 0) {
    return createSelectionFromNormalizedMask(width, height, mask, 0, null);
  }

  const threshold = Math.min(1, Math.max(0, options.threshold / 255)) + 0.0001;
  const explicit = typeof reference === 'number' ? null : referenceBytes(reference);
  const referenceData = explicit ?? source.data;
  const referenceBase = explicit
    ? 0
    : Math.min(width * height - 1, Math.max(0, reference as number)) * 4;
  const data = source.data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  if (options.criterion === 'composite') {
    const {
      diffR,
      diffG,
      diffB,
      rMin,
      rMax,
      gMin,
      gMax,
      bMin,
      bMax,
      rInMin,
      rInMax,
      gInMin,
      gInMax,
      bInMin,
      bInMax,
    } = buildCompositeTables(referenceData, referenceBase, threshold, options.antialias);

    for (let y = 0; y < height; y += 1) {
      const row = y * width;

      for (let x = 0; x < width; x += 1) {
        const index = row + x;
        const base = index * 4;
        const r = data[base] ?? 0;
        if (r < rMin || r > rMax) continue;
        const g = data[base + 1] ?? 0;
        if (g < gMin || g > gMax) continue;
        const b = data[base + 2] ?? 0;
        if (b < bMin || b > bMax) continue;

        let value = 1;
        if (
          r < rInMin || r > rInMax ||
          g < gInMin || g > gInMax ||
          b < bInMin || b > bInMax
        ) {
          const dr = diffR[r]!;
          const dg = diffG[g]!;
          const db = diffB[b]!;
          const maxRG = dr >= dg ? dr : dg;
          value = selectValue(maxRG >= db ? maxRG : db, threshold, options.antialias);
          if (value <= 0) continue;
        }

        mask[index] = value;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  } else {
    const offset = singleChannelOffset(options.criterion);
    if (offset !== null) {
      const { lut, minByte, maxByte } = buildSingleChannelTables(
        referenceData[referenceBase + offset] ?? 0,
        threshold,
        options.antialias,
      );

      for (let y = 0; y < height; y += 1) {
        const row = y * width;

        for (let x = 0; x < width; x += 1) {
          const index = row + x;
          const byte = data[index * 4 + offset] ?? 0;
          if (byte < minByte || byte > maxByte) continue;
          mask[index] = lut[byte]!;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    } else {
      const evalPixel = buildPixelEvaluator(
        referenceData,
        referenceBase,
        data,
        options.criterion,
        threshold,
        options.antialias,
      );

      for (let y = 0; y < height; y += 1) {
        const row = y * width;

        for (let x = 0; x < width; x += 1) {
          const index = row + x;
          const value = evalPixel(index * 4);
          if (value <= 0) continue;
          mask[index] = value;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  const bounds: SelectionBounds | null = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };

  // See the note in `fuzzySelect`: `mask` is local and already normalized.
  return createSelectionFromNormalizedMask(width, height, mask, 0, bounds);
}

/**
 * Coverage for one pixel, in the inclusive 0..1 range on **every** branch —
 * that normalization is what lets both selection builders above hand their mask
 * straight to `createSelectionFromNormalizedMask` without a clamping copy. A
 * change here that can return outside 0..1 (including a NaN `diff`, which falls
 * through to 1) breaks that contract and must clamp at the call sites instead.
 */
function selectValue(diff: number, threshold: number, antialias: boolean): number {
  if (antialias && threshold > 0) {
    const aa = 1.5 - diff / threshold;

    if (aa <= 0) {
      return 0;
    }

    return aa < 0.5 ? aa * 2 : 1;
  }

  return diff > threshold ? 0 : 1;
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const s = max <= EPSILON ? 0 : delta / max;
  let h = 0;

  if (delta > EPSILON) {
    if (max === r) {
      h = (g - b) / delta + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }

    h /= 6;
  }

  return { h, s, v: max };
}
