import type { IsolatePointedObjectOptions } from '@/ui/projects/marketplace-batch-lazy/pointObjectCutout';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import type { AskAreaPoint } from './askAreaBrushRaster';
import { defaultFeatherRadius, rasterizeRoughBrushStroke } from './askAreaBrushRaster';
import { endAskAreaSelectorDownload, noteAskAreaSelectorProgress } from './askAreaSelectorDownload';
import { noteAskAreaModelObject } from './askAreaBrushObject';

export { eraseRoughBrushStroke, rasterizeRoughBrushStroke, type AskAreaPoint } from './askAreaBrushRaster';

/** A pick reads the photo's merged pixels at most this size on the long edge. */
export const ASK_AREA_PICK_SAMPLE_EDGE = 1024;

/** Names one revision's pick pixels. Any edit changes the revision, so the worker never reuses stale pixels. */
export function askAreaPickSampleKey(binding: Readonly<{ documentId: string; revision: number }>): string {
  return `${binding.documentId}:${binding.revision}:${ASK_AREA_PICK_SAMPLE_EDGE}`;
}

export interface PickObjectAtPointOptions {
  /**
   * The photo's merged pixels, or a reader that is called only when they are needed: a pick in the worker skips it
   * when the worker already holds the pixels named by `sampleKey`. The pixels' buffer moves to the worker.
   */
  readonly sample: PixelBuffer | (() => PixelBuffer | null);
  /** The same photo at most `maxEdge` long; the on-device selector reads it only for a zoom window (askObjectSelector.ts). */
  readonly sampleAt?: (maxEdge: number) => PixelBuffer | null;
  /** Names the pixels (document, revision, sample size) so later picks on the same photo send none. */
  readonly sampleKey?: string;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly documentId: string;
  readonly signal: AbortSignal;
  /** A cutout supplied by the caller runs the pick on this thread, since a function cannot cross to the worker. */
  readonly computeCutout?: IsolatePointedObjectOptions['computeCutout'];
  /**
   * When set, a click that found no object is refused (null) instead of falling back to a rough disc,
   * and this is called so the caller can say so.
   */
  readonly onFallbackRefused?: () => void;
  /** Called (and the pick returns null) when the reader could not read the photo's pixels. */
  readonly onNoSample?: () => void;
  readonly excludePeople?: boolean;
  /**
   * Try the on-device object selector first (Point click or Brush stroke, points in document pixels). Any answer that
   * is not a mask (no GPU, offline, cancelled, a background click) falls through to the quick pick below, silently.
   * Subject confirmations and a supplied cutout never set this, so their person and portrait rules stay as they are.
   */
  readonly selector?: { readonly mode: 'click' | 'stroke'; readonly points: readonly AskAreaPoint[] };
}

let anonymousSampleKeys = 0;

function canPickInWorker(options: PickObjectAtPointOptions): boolean {
  return !options.computeCutout && typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

/**
 * The pick in the subject-cutout worker, so the page never stops for it. Undefined when the worker failed: the
 * caller then runs the same pick on this thread.
 */
async function pickInWorker(options: PickObjectAtPointOptions): Promise<{ mask: Float32Array | null; fellBack: boolean } | null | undefined> {
  const { sample, signal } = options;
  let read = false;
  try {
    const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted) return null;
    const pick = await runPointObjectWorker({
      sampleKey: options.sampleKey ?? `pick:${anonymousSampleKeys += 1}`,
      docWidth: options.docWidth,
      docHeight: options.docHeight,
      docX: options.docX,
      docY: options.docY,
      documentId: options.documentId,
      preferWholeSubject: Boolean(options.onFallbackRefused),
      excludePeople: options.excludePeople === true,
    }, () => {
      read = true;
      const pixels = typeof sample === 'function' ? sample() : sample;
      return pixels && pixels.width > 0 && pixels.height > 0 ? pixels : null;
    }, signal);
    if (!pick && read && !signal.aborted) options.onNoSample?.();
    return pick;
  } catch {
    if (signal.aborted) return null;
    // A worker that failed (it could not start, it crashed) hands the pick back to this thread. A reader reads the
    // pixels again; pixels handed over as an array have moved to the worker and cannot be.
    return read && typeof sample !== 'function' ? null : undefined;
  }
}

/** WebGPU is the selector's only fast path; without it the chunk is never loaded. */
function selectorAvailable(options: PickObjectAtPointOptions): boolean {
  return Boolean(options.selector) && !options.computeCutout && options.excludePeople !== true
    && typeof navigator !== 'undefined' && 'gpu' in navigator && typeof Worker !== 'undefined';
}

/** The on-device selector's mask, or null for "use the quick pick". Never throws. */
async function selectWithModel(options: PickObjectAtPointOptions, selector: NonNullable<PickObjectAtPointOptions['selector']>): Promise<Float32Array | null> {
  const token = {};
  try {
    const { selectAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
    const result = await selectAskObject({
      sampleKey: options.sampleKey ?? `pick:${anonymousSampleKeys += 1}`,
      read: options.sample, docWidth: options.docWidth, docHeight: options.docHeight,
      ...(options.sampleAt ? { readAt: options.sampleAt } : {}),
      points: selector.points, mode: selector.mode, signal: options.signal,
      onProgress: (progress, cancel) => noteAskAreaSelectorProgress(token, progress, cancel),
    });
    return result.ok ? noteAskAreaModelObject(result.mask) : null;
  } catch {
    return null;
  } finally {
    endAskAreaSelectorDownload(token);
  }
}

/**
 * Picks the object or background under `(docX, docY)` using the on-device Subject/Background
 * segmenter combined with adaptive colour-connected component isolation. The work runs in the subject-cutout
 * worker; this thread only reads the pixels (once per photo revision) and receives the mask.
 */
export async function pickObjectAtPoint(options: PickObjectAtPointOptions): Promise<Float32Array | null> {
  const { docWidth, docHeight, docX, docY, signal } = options;
  if (
    signal.aborted
    || docWidth <= 0
    || docHeight <= 0
    || docX < 0
    || docY < 0
    || docX >= docWidth
    || docY >= docHeight
  ) {
    return null;
  }
  if (options.selector && selectorAvailable(options)) {
    const selected = await selectWithModel(options, options.selector);
    if (signal.aborted) return null;
    if (selected) return selected;
  }
  if (canPickInWorker(options)) {
    const picked = await pickInWorker(options);
    if (picked !== undefined) {
      if (!picked || signal.aborted) return null;
      if (picked.fellBack && options.onFallbackRefused) {
        options.onFallbackRefused();
        return null;
      }
      return picked.mask;
    }
  }
  const sample = typeof options.sample === 'function' ? options.sample() : options.sample;
  if (!sample || sample.width <= 0 || sample.height <= 0) {
    if (!signal.aborted) options.onNoSample?.();
    return null;
  }
  const { isolatePointedObjectMask } = await import('@/ui/projects/marketplace-batch-lazy/pointObjectCutout');
  if (signal.aborted) return null;
  let fellBack = false;
  const mask = await isolatePointedObjectMask({
    ...options,
    sample,
    preferWholeSubject: Boolean(options.onFallbackRefused),
    defaultFeatherRadiusPx: defaultFeatherRadius(docWidth, docHeight),
    featherMask: (mask, width, height, featherRadiusPx) =>
      ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx }),
    fallbackSpot: (wx, wy, radiusPx, width, height) => {
      fellBack = true;
      return rasterizeRoughBrushStroke([{ x: wx, y: wy }], radiusPx, width, height);
    },
  });
  if (fellBack && options.onFallbackRefused) {
    if (!signal.aborted) options.onFallbackRefused();
    return null;
  }
  return mask;
}
