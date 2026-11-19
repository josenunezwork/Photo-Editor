import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageNativeAdjustmentBaseAttestation, parseGeneralImageNativeAdjustmentBaseConsumption, parseGeneralImageNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import { admitGeneralImageNativeAdjustmentBaseWitness } from '@/lib/automation/generalImage/nativeAdjustmentStepClient';
import type { GeneralImageNativeAdjustmentBaseWitness, GeneralImageNativeAdjustmentStep, GeneralImageStagedNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageMeasurement, type GeneralImagePixels, type GeneralImageSourceBinding, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageNativeBaseSelection } from './generalImageWorkingInput';
import { preservesGeneralImageWorkingInput } from './generalImageWorkingInput';
import { unionGeneralImageNativeFootprints, verifyGeneralImageNativeOriginalRegions } from './generalImageNativeAdjustmentFootprint';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_COPY as COPY } from './generalImageNativeAdjustmentCopy';

export interface GeneralImageNativeAdjustmentTask {
  readonly binding: GeneralImageSourceBinding; readonly source: GeneralImageAsset; readonly protectionMask: GeneralImageAsset | null;
  readonly canonicalRegionKey?: string | null; readonly areaEdit?: boolean;
  readonly areaOrigin?: import('@/lib/automation/generalImage/editScope').GeneralImageAreaOrigin;
  readonly wholePhotoScope?: import('@/lib/automation/generalImage/editScope').GeneralImageWholePhotoFlag | null;
  readonly taskId: string; readonly intentEpoch: number; readonly remainingOperations: number;
  readonly signal: AbortSignal; readonly isCurrent: () => boolean; readonly now: () => number;
}
export type GeneralImageNativeAdjustmentRunResult =
  | Readonly<{ status: 'staged'; staged: GeneralImageStagedNativeAdjustmentStep; measurement: GeneralImageMeasurement; baseline: GeneralImagePixels }>
  | Readonly<{ status: 'refused' | 'stale' | 'cleanup-failed'; summary: string }>;
const sameStep = (left: GeneralImageNativeAdjustmentStep, right: GeneralImageNativeAdjustmentStep) => canonicalStableJson(left, { maxNodes: 1000, maxDepth: 12, maxStringCodeUnits: 16000, maxUtf8Bytes: 64000 }) === canonicalStableJson(right, { maxNodes: 1000, maxDepth: 12, maxStringCodeUnits: 16000, maxUtf8Bytes: 64000 });

/** One finite dispatch creates one actual editable stage; only its final pixels receive review. */
export async function runGeneralImageNativeAdjustmentStep(input: Readonly<{
  step: GeneralImageNativeAdjustmentStep; task: GeneralImageNativeAdjustmentTask; regions: readonly GeneralImageRegionResource[];
  base: GeneralImageNativeBaseSelection | null; canvas: GeneralImageCanvasPort; worker: GeneralImageWorkerPort;
  onDispatch: (count: number) => void; release: (stagedId: string) => Promise<boolean>;
}>): Promise<GeneralImageNativeAdjustmentRunResult> {
  const { task } = input; const step = parseGeneralImageNativeAdjustmentStep(input.step);
  const current = () => !task.signal.aborted && task.isCurrent() && (step?.base !== 'CURRENT' || input.base?.isCurrent() === true);
  if (!step || !input.canvas.stageNativeAdjustmentStep || step.operations.length > task.remainingOperations || !Number.isSafeInteger(task.remainingOperations)) return { status: 'refused', summary: COPY.capacity };
  if (!current()) return { status: 'stale', summary: COPY.stale };
  let staged: GeneralImageStagedNativeAdjustmentStep | null = null;
  async function refuse(status: 'refused' | 'stale', summary: string): Promise<GeneralImageNativeAdjustmentRunResult> {
    if (staged && !await input.release(staged.stagedId)) return { status: 'cleanup-failed', summary: COPY.cleanup };
    staged = null; return { status, summary };
  }
  try {
    let base: GeneralImageNativeAdjustmentBaseWitness | null = null; let footprint: GeneralImageAsset | null; let baseline: GeneralImagePixels;
    if (step.base === 'ORIGINAL') {
      const ids = new Set(step.operations.map(operation => operation.regionId));
      if (input.base || input.regions.length !== ids.size || input.regions.some(region => !ids.has(region.id) || region.taskId !== task.taskId || region.intentEpoch !== task.intentEpoch || region.sourceAssetId !== task.source.id)) return { status: 'refused', summary: COPY.unavailable };
      if (!await verifyGeneralImageNativeOriginalRegions(input.regions, task.source, current)) return { status: 'stale', summary: COPY.stale };
      footprint = unionGeneralImageNativeFootprints(input.regions, task.protectionMask); baseline = task.source;
      if (!footprint) return { status: 'refused', summary: COPY.footprint };
    } else {
      const selected = input.base;
      if (!selected || input.regions.length || !input.worker.attestNativeAdjustmentBase || !input.worker.consumeNativeAdjustmentBase) return { status: 'refused', summary: COPY.footprint };
      const attestation = await input.worker.attestNativeAdjustmentBase(selected.request, task.signal);
      if (!current()) return { status: 'stale', summary: COPY.stale };
      const checked = parseGeneralImageNativeAdjustmentBaseAttestation(attestation);
      if (!checked || checked.expiresAt <= task.now() || checked.taskId !== selected.request.taskId || checked.intentEpoch !== selected.request.intentEpoch || checked.outputId !== selected.request.outputId || checked.acceptedReviewId !== selected.request.acceptedReviewId || checked.selectionRevision !== selected.request.selectionRevision || checked.scopeDigest !== selected.request.scopeDigest || checked.candidatePixelDigest !== selected.candidatePixelDigest || checked.candidatePngDigest !== selected.candidatePngDigest || JSON.stringify(checked.footprint) !== JSON.stringify(selected.request.footprint)) return { status: 'refused', summary: COPY.footprint };
      if (await digestGeneralImageWorkingScope(checked) !== selected.request.scopeDigest || !current()) return { status: 'stale', summary: COPY.stale };
      const consumption = await input.worker.consumeNativeAdjustmentBase({ version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', taskId: checked.taskId, intentEpoch: checked.intentEpoch, attestationId: checked.attestationId, selectionRevision: checked.selectionRevision, scopeDigest: checked.scopeDigest }, task.signal);
      const consumed = parseGeneralImageNativeAdjustmentBaseConsumption(consumption);
      if (!current() || !consumed || consumed.taskId !== checked.taskId || consumed.intentEpoch !== checked.intentEpoch || consumed.attestationId !== checked.attestationId || consumed.selectionRevision !== checked.selectionRevision || consumed.scopeDigest !== checked.scopeDigest) return { status: 'stale', summary: COPY.stale };
      base = await admitGeneralImageNativeAdjustmentBaseWitness({ attestation, consumption, source: task.source, protectionMask: task.protectionMask, pixels: selected.pixels, footprint: selected.footprint, isCurrent: current, signal: task.signal });
      if (!base || !current()) return { status: 'stale', summary: COPY.stale };
      footprint = base.footprint; baseline = base.pixels;
    }
    if (!current()) return { status: 'stale', summary: COPY.stale };
    input.onDispatch(step.operations.length);
    if (!current()) return { status: 'stale', summary: COPY.stale };
    staged = await input.canvas.stageNativeAdjustmentStep({
      binding: task.binding,
      source: task.source,
      step,
      regions: input.regions,
      protectionMask: task.protectionMask,
      base,
      ...(task.canonicalRegionKey !== undefined ? { canonicalRegionKey: task.canonicalRegionKey } : {}),
      ...(task.areaEdit !== undefined ? { areaEdit: task.areaEdit } : {}),
      ...(task.areaOrigin !== undefined ? { areaOrigin: task.areaOrigin } : {}),
      ...(task.wholePhotoScope !== undefined ? { wholePhotoScope: task.wholePhotoScope } : {}),
      signal: task.signal,
    });
    if (!current()) return refuse('stale', COPY.stale);
    if (!staged || !sameStep(step, staged.step)) return refuse('refused', COPY.failed);
    if (!preservesGeneralImageWorkingInput(task.source, baseline, staged.pixels, task.protectionMask, footprint)) return refuse('refused', COPY.protection);
    const measurement = measureGeneralImageCandidate(baseline, staged.pixels, footprint);
    if (!measurement) return refuse('refused', COPY.protection);
    return { status: 'staged', staged, measurement, baseline };
  } catch { return refuse(current() ? 'refused' : 'stale', current() ? COPY.failed : COPY.stale); }
}
