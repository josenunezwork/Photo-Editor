import { matchesGeneralImageMethodSupportSetCapability, parseGeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import type { GeneralImageAsset, GeneralImagePreview, GeneralImageWorkerStatus, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodInvocation, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { matchesGeneralImageMethodRegionPreparationCapability, matchesGeneralImageMethodPreparedReferenceCapability, parseGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { digestGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';

export const GENERAL_IMAGE_PREPARED_REFERENCE_COPY = Object.freeze({ unavailable: 'The method target preparation or its admitted reference is unavailable.', incompleteReview: 'The method source, candidate, support and reference could not all be included in the current visual review.' });

export function generalImagePreparedReferenceDigest(summary: GeneralImageMethodRegionPreparationSummary | undefined): string | undefined {
  return summary?.proofRevision === 'sam-source-reference-v1' ? summary.referenceWitnessDigest : undefined;
}

/** Only the exact admitted slot binding may supply ordinary reference pixels to source-only SAM preparation. */
export async function ordinaryGeneralImageMethodPreparation(method: GeneralImageMethodVersion, invocation: GeneralImageMethodInvocation, assets: readonly GeneralImageAsset[], taskId: string, intentEpoch: number, status: GeneralImageWorkerStatus): Promise<Readonly<{ request: GeneralImageMethodRegionPreparationRequest; capability: unknown; reference?: GeneralImageAsset }> | null> {
  const source = assets.find(asset => asset.role === 'source');
  const protectionMask = assets.find(asset => asset.role === 'mask') ?? null;
  if (!source) return null;
  const preparedReference = method.definition.schema === 'general-image-method-v4';
  const supportSet = method.definition.schema === 'general-image-method-v5';
  if (supportSet && assets.some(asset => asset.role === 'reference')) return null;
  const capability = supportSet ? status.methodSupportSet : preparedReference ? status.methodPreparedReference : status.methodRegionPreparation;
  if (supportSet ? !matchesGeneralImageMethodSupportSetCapability(method.definition, capability) : preparedReference ? !matchesGeneralImageMethodPreparedReferenceCapability(method.definition, capability) : !matchesGeneralImageMethodRegionPreparationCapability(method.definition, capability)) return null;
  const binding = preparedReference && invocation.referenceBindings.length === 1 ? invocation.referenceBindings[0] : undefined;
  const reference = binding ? assets.find(asset => asset.id === binding.assetId && asset.role === 'reference') : undefined;
  if (preparedReference && (!reference || method.definition.referenceSlots.length !== 1 || binding?.name !== method.definition.referenceSlots[0]?.name)) return null;
  if (!validateGeneralImageMethodPreparationInvocation(method.definition, invocation, reference ? [source, reference] : [source])) return null;
  const request: GeneralImageMethodRegionPreparationRequest = { version: 'general-image-v14', taskId, intentEpoch, source, protectionMask, method, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), ...(reference ? { referencePreparation: { kind: 'task-reference' as const, reference } } : {}) };
  return { request, capability, ...(reference ? { reference } : {}) };
}

/** A reference-aware qualification requires all four current visual roles, including its exact bound reference. */
export function generalImagePreparedReferenceReviewIsComplete(method: GeneralImageMethodVersion['definition'], invocation: GeneralImageMethodInvocation, previews: readonly GeneralImagePreview[], sourceId: string, candidateId: string): boolean {
  if (method.schema !== 'general-image-method-v4') return true;
  const reference = invocation.referenceBindings.length === 1 ? invocation.referenceBindings[0] : undefined;
  return !!reference && previews.some(preview => preview.role === 'source' && preview.assetId === sourceId)
    && previews.some(preview => preview.role === 'candidate' && preview.assetId === candidateId)
    && previews.some(preview => preview.role === 'region' && preview.assetId === invocation.targetRegionId)
    && previews.some(preview => preview.role === 'reference' && preview.assetId === reference.assetId);
}

/** Loading a selected prepared-reference method obtains the actual peer capability before live parsing. */
export async function ordinaryGeneralImageSelectedReferenceCapability(worker: GeneralImageWorkerPort, selected: readonly GeneralImageMethodVersion[], signal: AbortSignal): Promise<unknown> {
  if (!selected.some(method => method.definition.schema === 'general-image-method-v4')) return undefined;
  try {
    const status = await worker.status(signal);
    return !signal.aborted && status.version === 'general-image-v14' && status.runtime === 'ready' ? parseGeneralImageMethodPreparedReferenceCapability(status.methodPreparedReference) : undefined;
  } catch { return undefined; }
}

export function ordinaryGeneralImageReferenceCapability(status: GeneralImageWorkerStatus, assets: readonly GeneralImageAsset[]): unknown {
  const capability = parseGeneralImageMethodPreparedReferenceCapability(status.methodPreparedReference);
  return capability?.ready && assets.some(asset => asset.role === 'reference' && asset.width * asset.height <= 2_000_000) ? capability : undefined;
}

/** V5 selection negotiates its distinct capability before any live method parse or preparation. */
export async function ordinaryGeneralImageSelectedSupportSetCapability(worker: Pick<GeneralImageWorkerPort, 'status'>, selected: readonly GeneralImageMethodVersion[], signal: AbortSignal): Promise<unknown> {
  if (!selected.some(method => method.definition.schema === 'general-image-method-v5')) return undefined;
  try {
    const status = await worker.status(signal);
    return !signal.aborted && status.version === 'general-image-v14' && status.runtime === 'ready' ? parseGeneralImageMethodSupportSetCapability(status.methodSupportSet) : undefined;
  } catch { return undefined; }
}
export function ordinaryGeneralImageSupportSetCapability(status: GeneralImageWorkerStatus, assets: readonly GeneralImageAsset[]): unknown {
  const capability = parseGeneralImageMethodSupportSetCapability(status.methodSupportSet);
  return capability?.ready && assets.filter(asset => asset.role === 'source').length === 1 && !assets.some(asset => asset.role === 'reference') ? capability : undefined;
}
