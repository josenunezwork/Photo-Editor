import { ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { defaultFeatherRadius, rasterizeRoughBrushStroke } from '@/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster';
import { isolatePointedObjectMask, pointObjectCutoutSource, type IsolatePointedObjectOptions } from '@/ui/projects/marketplace-batch-lazy/pointObjectCutout';

/** The photo pixels a Point pick reads: the merged composite, at most 1024 px on its long edge. */
export interface PointObjectSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** One Ask Point pick (or a Brush stroke's object), as data that can cross to the subject-cutout worker. */
export interface PointObjectJobInput {
  /** Names the pixels (document, revision and sample size), so a second pick on the same photo sends none. */
  readonly sampleKey: string;
  /** Null when the worker already holds the pixels named by `sampleKey`. */
  readonly sample: PointObjectSample | null;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly documentId: string;
  readonly preferWholeSubject: boolean;
  readonly excludePeople: boolean;
}

export interface PointObjectJobResult {
  readonly mask: Float32Array | null;
  /** The pick found no object and returned the rough spot around the click. */
  readonly fellBack: boolean;
}

/**
 * The one pick both threads run: the worker with its retained subject model, the page only where no worker is
 * available (or a test supplies its own cutout). Identical arguments give identical masks on either side.
 */
export async function isolatePointForAsk(
  input: Omit<PointObjectJobInput, 'sampleKey' | 'sample'> & { readonly sample: PointObjectSample },
  signal: AbortSignal,
  computeCutout?: IsolatePointedObjectOptions['computeCutout'],
): Promise<PointObjectJobResult> {
  let fellBack = false;
  const mask = await isolatePointedObjectMask({
    sample: input.sample,
    docWidth: input.docWidth,
    docHeight: input.docHeight,
    docX: input.docX,
    docY: input.docY,
    documentId: input.documentId,
    signal,
    ...(computeCutout ? { computeCutout } : {}),
    preferWholeSubject: input.preferWholeSubject,
    ...(input.excludePeople ? { excludePeople: true } : {}),
    defaultFeatherRadiusPx: defaultFeatherRadius(input.docWidth, input.docHeight),
    featherMask: (mask, width, height, featherRadiusPx) => ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx }),
    fallbackSpot: (wx, wy, radiusPx, width, height) => {
      fellBack = true;
      return rasterizeRoughBrushStroke([{ x: wx, y: wy }], radiusPx, width, height);
    },
  });
  return { mask, fellBack };
}

/** The pixels the worker holds for the last pick. One photo at a time: a new key replaces them. */
let resident: { readonly key: string; readonly sample: PointObjectSample } | null = null;

/**
 * Takes the job's pixels (or finds the ones already held for its key). Runs synchronously at the start of the job,
 * so jobs posted back to back see each other's pixels in order. Null: the pixels are not here and must be sent.
 */
export function admitPointObjectSample(input: Pick<PointObjectJobInput, 'sampleKey' | 'sample'>): PointObjectSample | null {
  if (input.sample) {
    resident = { key: input.sampleKey, sample: input.sample };
    return input.sample;
  }
  return resident?.key === input.sampleKey ? resident.sample : null;
}

type ComputeCutout = NonNullable<IsolatePointedObjectOptions['computeCutout']>;
type CutoutSource = Parameters<ComputeCutout>[0];

/** The subject matte of the held photo: one per photo revision, shared by every pick on it and by a prepare. */
let residentCutout: { readonly key: string; readonly result: ReturnType<ComputeCutout>; readonly stop: AbortController } | null = null;

function untilAborted<T>(result: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('Cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    result.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * Computes the subject matte for the pixels named by `sampleKey` once, however many picks (and a prepare) ask for it.
 * The matte is the slow part of a pick (about a second), and it depends only on the photo, never on the click: a
 * pick that finds it ready is answered in the time of its colour regions. A cancelled pick stops waiting but leaves
 * the matte running for the next click on the same photo; a new photo stops the old one. A failure is not kept, so the
 * next pick tries again. The source must be the one `isolatePointedObjectMask` derives from those pixels.
 */
export function sharedPointObjectCutout(sampleKey: string, compute: ComputeCutout): ComputeCutout {
  return (source: CutoutSource, signal: AbortSignal) => {
    const key = `${sampleKey}|${source.documentId}|${source.width}:${source.height}`;
    if (residentCutout?.key !== key) {
      residentCutout?.stop.abort();
      const stop = new AbortController();
      const result = compute(source, stop.signal);
      const entry = { key, result, stop };
      residentCutout = entry;
      result.catch(() => { if (residentCutout === entry) residentCutout = null; });
    }
    return untilAborted(residentCutout.result, signal);
  };
}

/**
 * Starts the held photo's subject matte before the first click (Point or Brush hovered or armed), so that click finds
 * it ready. `sample` null uses the pixels already held for `sampleKey`; false when there are none. Never throws.
 */
export async function preparePointObjectCutout(
  input: Pick<PointObjectJobInput, 'sampleKey' | 'sample' | 'documentId'>,
  compute: ComputeCutout,
): Promise<boolean> {
  const sample = admitPointObjectSample(input);
  if (!sample) return false;
  try {
    await sharedPointObjectCutout(input.sampleKey, compute)(pointObjectCutoutSource(sample, input.documentId), new AbortController().signal);
  } catch {
    // The pick that follows tries again.
  }
  return true;
}

export function resetPointObjectSampleForTests(): void {
  resident = null;
  residentCutout?.stop.abort();
  residentCutout = null;
}
