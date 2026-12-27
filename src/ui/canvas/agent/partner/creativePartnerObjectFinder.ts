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
import { objectModelOnDevice, objectModelReady } from '@/ui/projects/away/objectModelAsk';
import { askPreparationWorkerClient } from './askPreparationWorkerClient';
import type { AskQuickCutoutCandidate } from './creativePartnerCutoutChoice';

export { objectModelReady as isAskObjectFinderReady };

export interface AskObjectFinderPorts {
  readonly computeQuick?: (source: SubjectBackgroundSource, rgba: Uint8Array, documentId: string, signal: AbortSignal) => Promise<SubjectBackgroundCutoutResult | null>;
  readonly isModelAllowed?: () => boolean;
  readonly isModelOnDevice?: () => Promise<boolean>;
  readonly segmentObject?: (source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal: AbortSignal) => Promise<SalientObjectProbability>;
}

async function defaultComputeQuick(
  source: SubjectBackgroundSource,
  rgba: Uint8Array,
  documentId: string,
  signal: AbortSignal,
): Promise<SubjectBackgroundCutoutResult | null> {
  const mod = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
  let refusalReason: SubjectCutoutRefusalReason | null = null;
  const outcome = await mod.computeSubjectCutout({ ...source, rgba, documentId }, signal, undefined, {
    retainRuntime: true, litBackdrop: true, onRefusalReason: reason => { refusalReason = reason; },
  });
  if (outcome?.method === 'contrast') {
    return (await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient')).surelyWhole(outcome, source, rgba, signal);
  }
  if (outcome) return outcome;
  return refusalReason ? { alpha: null, refusalReason } : null;
}

async function defaultSegmentObject(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  signal: AbortSignal,
): Promise<SalientObjectProbability> {
  const { pageObjectSegmentation } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');
  return pageObjectSegmentation().model(signal).segmentObject(source);
}

/**
 * Ask's cut-out computation:
 * - For background warming / starter thumbnails (`options.quickOnly`), runs ONLY the quick cutout and never checks
 *   consent, starts a download, or runs the 176 MB object model (ADR 0319).
 * - For explicit user cut-out wishes, when the on-device object model is already stored or explicitly allowed by the
 *   person, asks it in parallel and offloads mask stripping, upsampling, choosing and ring cleanup to
 *   `askPreparation.worker`. Without the model and without a recorded yes, nothing touches the network or object worker.
 */
export async function computeAskSubjectCutout(
  source: SubjectBackgroundSource,
  rgba: Uint8Array,
  documentId: string,
  signal: AbortSignal,
  ports: AskObjectFinderPorts = {},
  options?: SubjectBackgroundCutoutOptions,
): Promise<SubjectBackgroundCutoutResult | null> {
  signal.throwIfAborted();
  const runQuick = ports.computeQuick ?? defaultComputeQuick;
  if (options?.quickOnly) {
    const quick = await runQuick(source, rgba, documentId, signal);
    return quick ? { ...quick, quickOnly: true } : { alpha: null, quickOnly: true };
  }

  const ready = ports.isModelAllowed || ports.isModelOnDevice
    ? (ports.isModelAllowed ?? objectModelAllowed)() || await (ports.isModelOnDevice ?? objectModelOnDevice)()
    : await objectModelReady();
  signal.throwIfAborted();

  if (!ready) {
    const quick = await runQuick(source, rgba, documentId, signal);
    return quick ? { ...quick, finderUnavailable: true } : { alpha: null, finderUnavailable: true };
  }

  let finderUnavailable = false;
  const runFinder = async (): Promise<SalientObjectProbability | null> => {
    try {
      return await (ports.segmentObject ?? defaultSegmentObject)({ width: source.width, height: source.height, rgba }, signal);
    } catch (error) {
      if (signal.aborted) throw error;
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
  const quickCandidate: AskQuickCutoutCandidate | null = quick?.alpha && quick.method
    ? { alpha: quick.alpha, method: quick.method, hasFace: Boolean(quick.faceGrid), ambiguousPortrait }
    : null;

  const resolved = await askPreparationWorkerClient.resolveAskObjectCutout({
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
      ...(quick?.faceGrid ? { faceGrid: quick.faceGrid } : {}),
    };
  }
  return quick;
}
