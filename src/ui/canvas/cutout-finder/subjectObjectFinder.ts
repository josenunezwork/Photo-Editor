import {
  isMinorPortraitSubject,
  type SubjectBackgroundCutoutOptions,
  type SubjectBackgroundCutoutResult,
  type SubjectBackgroundSource,
} from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { isBackgroundFeaturelessV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { OBJECT_MODEL_NOT_ALLOWED, objectModelAllowed } from '@/lib/segmentation/objectModelChoice';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { OBJECT_CUTOUT_OVERRIDE_DECISIVENESS, type SubjectQuickCutoutCandidate } from './subjectObjectCutoutChoice';

export interface SubjectObjectFinderPorts {
  readonly computeQuick?: (source: SubjectBackgroundSource, rgba: Uint8Array, documentId: string, signal: AbortSignal) => Promise<SubjectBackgroundCutoutResult | null>;
  /** Custom base quick runner (e.g. `computeSubjectCutout` from callers that already own that edge), still wrapped with `surelyWhole` and refusal reporting. */
  readonly computeQuickBase?: (
    source: SubjectBackgroundSource & { readonly rgba: Uint8Array; readonly documentId: string },
    signal: AbortSignal,
    onRefusalReason: (reason: SubjectCutoutRefusalReason | null) => void,
  ) => Promise<SubjectBackgroundCutoutResult | null>;
  readonly isModelAllowed?: () => boolean;
  readonly isModelOnDevice?: () => Promise<boolean>;
  readonly segmentObject?: (source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal: AbortSignal, storedOnly?: boolean) => Promise<SalientObjectProbability>;
}

/** True only when this browser's model cache holds the pinned 176 MB object model. Never fetches. */
export async function isSubjectObjectModelOnDevice(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    // Both sit in the segmentation root, the only place that names the model's URL.
    const [{ LOCAL_MODEL_CACHE }, { SALIENT_OBJECT_MODEL }] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/objectSegmentationRuntime'),
      import('@/lib/segmentation/salientObjectModel'),
    ]);
    return Boolean(await caches.match(SALIENT_OBJECT_MODEL.url, { cacheName: LOCAL_MODEL_CACHE }));
  } catch {
    return false;
  }
}

/** What an explicit person-started cut-out asks before consulting the object model: cached on device, or yes on record. */
export async function isSubjectObjectFinderReady(): Promise<boolean> {
  return objectModelAllowed() || await isSubjectObjectModelOnDevice();
}

/** Warms the object-model worker ahead of the first cut-out only when the model is already cached. Never downloads. */
export async function warmCachedSubjectObjectFinder(): Promise<void> {
  if (!await isSubjectObjectModelOnDevice()) return;
  const { warmPageObjectSegmentation } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');
  warmPageObjectSegmentation();
}

async function runQuickCutout(
  source: SubjectBackgroundSource,
  rgba: Uint8Array,
  documentId: string,
  signal: AbortSignal,
  computeQuickBase?: SubjectObjectFinderPorts['computeQuickBase'],
): Promise<SubjectBackgroundCutoutResult | null> {
  const workerClient = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  let refusalReason: SubjectCutoutRefusalReason | null = null;
  const onRefusalReason = (reason: SubjectCutoutRefusalReason | null) => { refusalReason = reason; };
  const outcome = computeQuickBase
    ? await computeQuickBase({ ...source, rgba, documentId }, signal, onRefusalReason)
    : await workerClient.runSubjectCutoutWorker(
        { width: source.width, height: source.height, rgba, documentId },
        signal,
        undefined,
        onRefusalReason,
        undefined,
        undefined,
        true,
      );
  // `surelyWhole` itself says which answers it looks at again: those by contrast alone, and a pale product on pale paper.
  if (outcome?.alpha) {
    return workerClient.surelyWhole(
      outcome as Parameters<typeof workerClient.surelyWhole>[0],
      source,
      rgba,
      signal,
    );
  }
  return refusalReason ? { alpha: null, refusalReason } : null;
}

async function defaultSegmentObject(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  signal: AbortSignal,
  storedOnly = false,
): Promise<SalientObjectProbability> {
  const { pageObjectSegmentation } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');
  return pageObjectSegmentation().model(signal, storedOnly).segmentObject(source);
}

/**
 * Shared cut-out computation for Ask, Select Subject, Replace Background, Cut Out and layer cut-outs:
 * - For background warming / starter thumbnails (`options.quickOnly`), runs ONLY the quick cutout and never checks
 *   consent, starts a download, or runs the 176 MB object model (ADR 0319).
 * - While a photo is prepared before anybody asks (`options.storedOnly`), consults the object model from this device's
 *   store alone, and fails where that cannot answer.
 * - For explicit person-started cut-outs, when the on-device object model is already stored or explicitly allowed by
 *   the person, asks it in parallel and offloads mask stripping, upsampling, choosing and ring cleanup to
 *   `subjectCutout.worker`. Without the model and without a recorded yes, nothing touches the network or object worker.
 */
export async function computeSubjectCutoutWithFinder(
  source: SubjectBackgroundSource,
  rgba: Uint8Array,
  documentId: string,
  signal: AbortSignal,
  ports: SubjectObjectFinderPorts = {},
  options?: SubjectBackgroundCutoutOptions,
): Promise<SubjectBackgroundCutoutResult | null> {
  signal.throwIfAborted();
  const runQuick = ports.computeQuick
    ?? ((src, pixels, docId, stop) => runQuickCutout(src, pixels, docId, stop, ports.computeQuickBase));
  if (options?.quickOnly) {
    const quick = await runQuick(source, rgba, documentId, signal);
    return quick ? { ...quick, quickOnly: true } : { alpha: null, quickOnly: true };
  }

  const ready = ports.isModelAllowed || ports.isModelOnDevice
    ? (ports.isModelAllowed ?? objectModelAllowed)() || await (ports.isModelOnDevice ?? isSubjectObjectModelOnDevice)()
    : await isSubjectObjectFinderReady();
  signal.throwIfAborted();

  if (!ready) {
    const quick = await runQuick(source, rgba, documentId, signal);
    return quick ? { ...quick, finderUnavailable: true } : { alpha: null, finderUnavailable: true };
  }

  let finderUnavailable = false;
  const runFinder = async (): Promise<SalientObjectProbability | null> => {
    try {
      return await (ports.segmentObject ?? defaultSegmentObject)({ width: source.width, height: source.height, rgba }, signal, options?.storedOnly);
    } catch (error) {
      // Prepared for later, an answer without the finder would be a poorer one than the press gives.
      if (signal.aborted || options?.storedOnly) throw error;
      if (error instanceof Error && error.message === OBJECT_MODEL_NOT_ALLOWED) finderUnavailable = true;
      return null;
    }
  };

  const [quick, probability] = await Promise.all([
    runQuick(source, rgba, documentId, signal),
    runFinder(),
  ]);
  signal.throwIfAborted();

  if (!probability) {
    if (!quick) return finderUnavailable ? { alpha: null, finderUnavailable: true } : null;
    return finderUnavailable ? { ...quick, finderUnavailable: true } : quick;
  }

  const ambiguousPortrait = Boolean(
    quick?.alpha && quick.method === 'portrait' && quick.faceGrid && !quick.guidedByRegion
    && isMinorPortraitSubject(quick.alpha)
    && !isBackgroundFeaturelessV1(source.width, source.height, rgba, quick.alpha),
  );
  const quickCandidate: SubjectQuickCutoutCandidate | null = quick?.alpha && quick.method
    ? { alpha: quick.alpha, method: quick.method, hasFace: Boolean(quick.faceGrid), ambiguousPortrait }
    : null;

  const { runResolveObjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const resolved = await runResolveObjectCutoutWorker({
    width: source.width,
    height: source.height,
    rgba,
    finderAlpha: probability.alpha,
    finderWidth: probability.width,
    finderHeight: probability.height,
    quick: quickCandidate,
  }, signal);
  signal.throwIfAborted();

  if (resolved?.choice === 'finder' && resolved.alpha) {
    return {
      alpha: resolved.alpha,
      seedAlpha: resolved.alpha,
      method: 'plain-background',
      fromObjectFinder: true,
      multipleProducts: resolved.multipleProducts,
      ...(resolved.decisiveness >= OBJECT_CUTOUT_OVERRIDE_DECISIVENESS ? { byEdges: true } : {}),
      ...(quick?.faceGrid ? { faceGrid: quick.faceGrid } : {}),
    };
  }
  return quick;
}
