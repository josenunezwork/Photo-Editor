import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import { defaultFeatherRadius, rasterizeRoughBrushStroke } from '@/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster';
import { isolatePointedObjectMask, type IsolatePointedObjectOptions } from '@/ui/projects/marketplace-batch-lazy/pointObjectCutout';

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
export function admitPointObjectSample(input: PointObjectJobInput): PointObjectSample | null {
  if (input.sample) {
    resident = { key: input.sampleKey, sample: input.sample };
    return input.sample;
  }
  return resident?.key === input.sampleKey ? resident.sample : null;
}

export function resetPointObjectSampleForTests(): void {
  resident = null;
}
