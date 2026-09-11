import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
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
          if (!disposed && startedEpoch === epoch && latest === null) {
            ports.publish(result, request);
          }
        })
        .catch((error: unknown) => {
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

export function fuzzySelect(
  source: PixelBuffer,
  sx: number,
  sy: number,
  options: FuzzySelectOptions,
): Selection {
  const width = source.width;
  const height = source.height;
  const x = Math.min(width - 1, Math.max(0, Math.floor(sx)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(sy)));
  const threshold = Math.min(1, Math.max(0, options.threshold / 255));
  const mask = new Float32Array(width * height);
  const seen = new Uint8Array(width * height);
  const seedBase = (y * width + x) * 4;
  const queue: number[] = [y * width + x];

  while (queue.length > 0) {
    const point = queue.pop();

    if (point === undefined || seen[point]) {
      continue;
    }

    // Reject a non-matching seed once and mark it seen, so it is never re-enqueued. Without this, the
    // diagonal expansion (start = xl-1, end = xr+1) keeps pushing boundary pixels that fail the colour test
    // but were never marked seen, so they re-enqueue their own neighbours unboundedly until the queue
    // overflows. Marking on rejection bounds every pixel to a single visit.
    const seedValue = selectValue(
      pixelDifference(source.data, seedBase, source.data, point * 4, options.criterion),
      threshold,
      options.antialias,
    );

    if (seedValue <= 0) {
      seen[point] = 1;
      continue;
    }

    const py = Math.floor(point / width);
    const px = point - py * width;
    let xl = px;

    while (xl >= 0) {
      const index = py * width + xl;

      if (seen[index]) {
        break;
      }

      const value = selectValue(pixelDifference(source.data, seedBase, source.data, index * 4, options.criterion), threshold, options.antialias);

      if (value <= 0) {
        break;
      }

      mask[index] = value;
      seen[index] = 1;
      xl -= 1;
    }

    xl += 1;

    let xr = px + 1;

    while (xr < width) {
      const index = py * width + xr;

      if (seen[index]) {
        break;
      }

      const value = selectValue(pixelDifference(source.data, seedBase, source.data, index * 4, options.criterion), threshold, options.antialias);

      if (value <= 0) {
        break;
      }

      mask[index] = value;
      seen[index] = 1;
      xr += 1;
    }

    xr -= 1;

    const start = options.diagonal ? Math.max(0, xl - 1) : xl;
    const end = options.diagonal ? Math.min(width - 1, xr + 1) : xr;

    for (const nextY of [py - 1, py + 1]) {
      if (nextY < 0 || nextY >= height) {
        continue;
      }

      for (let nx = start; nx <= end; nx += 1) {
        const nextIndex = nextY * width + nx;

        if (!seen[nextIndex]) {
          queue.push(nextIndex);
        }
      }
    }
  }

  // `mask` is local, is never handed to anyone else, and every value written
  // into it came from `selectValue`, which returns inside 0..1 on every branch.
  // Both halves of `createSelectionFromNormalizedMask`'s contract therefore
  // hold, and skipping the clamping copy saves a full mask allocation plus a
  // full-image pass per wand computation.
  return createSelectionFromNormalizedMask(width, height, mask);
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
  const threshold = Math.min(1, Math.max(0, options.threshold / 255)) + 0.0001;
  const mask = new Float32Array(source.width * source.height);
  const explicit = typeof reference === 'number' ? null : referenceBytes(reference);
  const referenceData = explicit ?? source.data;
  const referenceBase = explicit
    ? 0
    : Math.min(source.width * source.height - 1, Math.max(0, reference as number)) * 4;

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = selectValue(
      pixelDifference(referenceData, referenceBase, source.data, index * 4, options.criterion),
      threshold,
      options.antialias,
    );
  }

  // See the note in `fuzzySelect`: `mask` is local and already normalized.
  return createSelectionFromNormalizedMask(source.width, source.height, mask);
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

/**
 * Chebyshev difference between a reference sample and a candidate sample. The
 * two buffers are separate so an explicit reference colour and a reference
 * pixel index run through exactly the same metric (GIMP_ALGORITHMS.md §5.1).
 */
function pixelDifference(
  referenceData: Uint8Array | Uint8ClampedArray,
  a: number,
  data: Uint8Array | Uint8ClampedArray,
  b: number,
  criterion: SelectCriterion,
): number {
  if (criterion === 'red') {
    return Math.abs(channel(referenceData, a) - channel(data, b));
  }

  if (criterion === 'green') {
    return Math.abs(channel(referenceData, a + 1) - channel(data, b + 1));
  }

  if (criterion === 'blue') {
    return Math.abs(channel(referenceData, a + 2) - channel(data, b + 2));
  }

  if (criterion === 'alpha') {
    return Math.abs(channel(referenceData, a + 3) - channel(data, b + 3));
  }

  if (criterion === 'hue' || criterion === 'saturation' || criterion === 'value') {
    const hsvA = rgbToHsv(channel(referenceData, a), channel(referenceData, a + 1), channel(referenceData, a + 2));
    const hsvB = rgbToHsv(channel(data, b), channel(data, b + 1), channel(data, b + 2));

    if (criterion === 'hue') {
      if ((hsvA.s <= EPSILON) !== (hsvB.s <= EPSILON)) {
        return 10;
      }

      const m = Math.abs(hsvA.h - hsvB.h);
      return Math.min(m, 1 - m);
    }

    if (criterion === 'saturation') {
      return Math.abs(hsvA.s - hsvB.s);
    }

    return Math.abs(hsvA.v - hsvB.v);
  }

  return Math.max(
    Math.abs(channel(referenceData, a) - channel(data, b)),
    Math.abs(channel(referenceData, a + 1) - channel(data, b + 1)),
    Math.abs(channel(referenceData, a + 2) - channel(data, b + 2)),
  );
}

function channel(data: Uint8Array | Uint8ClampedArray, index: number): number {
  return (data[index] ?? 0) / 255;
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
