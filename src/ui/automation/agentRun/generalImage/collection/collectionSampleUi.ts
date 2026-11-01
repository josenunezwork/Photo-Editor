import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import type { GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export function hasCollectionSampleCapability(status: GeneralImageWorkerStatus | null): boolean {
  return status?.runtime === 'ready' && status.providerReady && status.collection?.version === 'general-image-collection-v1' && status.collection.ready
    && status.collectionSelection?.version === 'general-image-collection-sample-trial-v1' && status.collectionSelection.ready;
}

/** Any two distinct admitted sources fit the sample's pixel bound; the shared recipe chooses actual membership later. */
export function hasCollectionSampleCandidates(census: readonly CollectionCensusEntry[]): boolean {
  const unique = new Set<string>();
  for (const entry of census) if (entry.status !== 'failed') unique.add(entry.descriptor.sourceIdentity.sourcePixelDigest);
  return unique.size >= 2;
}

export function canAffordCollectionSample(status: GeneralImageWorkerStatus | null, method: GeneralImageMethodVersion | null, budgets: GeneralImageCollectionBudgets): boolean {
  if (!status || !method) return false;
  const selection = status.modelRouting.routine.maxCostMicrosPerCall;
  const canary = 2 * status.modelRouting['expert-critic'].maxCostMicrosPerCall;
  const image = method.definition.artifact.kind === 'image-service' ? status.imageService?.maxCostMicrosPerCall : 0;
  return Number.isSafeInteger(selection) && selection > 0 && Number.isSafeInteger(canary) && canary > 0
    && image !== undefined && Number.isSafeInteger(image) && image >= 0
    && budgets.modelMicros >= selection + canary && budgets.totalMicros >= selection + canary + image && budgets.imageMicros >= image;
}

export function isCollectionSampleSettled(snapshot: GeneralImageCollectionSnapshot | null): boolean {
  if (!snapshot || snapshot.manifest.canaryPolicy?.kind !== 'sample-trial') return true;
  const parent = snapshot.parentReceipt;
  if (snapshot.selection?.status !== 'selected' || parent?.selection?.state !== 'selected') return false;
  const choice = parent.selection.settlement;
  return parent.canaryMemberId === choice.chosenMemberId && snapshot.manifest.canaryPolicy.memberIds[choice.chosenIndex] === choice.chosenMemberId;
}
