import type { IsolatePointedObjectOptions } from '@/ui/projects/marketplace-batch-lazy/pointObjectCutout';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { defaultFeatherRadius, rasterizeRoughBrushStroke } from './askAreaBrushRaster';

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
