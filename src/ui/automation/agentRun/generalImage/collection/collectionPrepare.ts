import { matchesGeneralImageCollectionReferenceInvocation, supportsGeneralImageCollectionReferenceAssetBounds } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionPreparedReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { canPrepareCollectionReferenceMethod, collectionReferencePolicy } from './collectionReferenceUi';
import { supportsGeneralImageCollectionModelHolds } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { prepareGeneralImageCollectionSelectionSheet, type GeneralImageCollectionPreparedSelectionSheet } from '@/lib/automation/generalImage/collection/collectionSelectionPrepare';
import type { CollectionSourceRegistry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { CollectionSourceCurrentness } from '@/lib/automation/generalImage/collection/collectionSourceDecode';
import { hasCollectionSampleCapability, canAffordCollectionSample } from './collectionSampleUi';
import { createGeneralImageCollectionRepairPolicy } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { hasCollectionNumericRepairCapability } from './collectionNumericRepair';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionManifest, GeneralImageCollectionMember } from '@/lib/automation/generalImage/collection/collectionTypes';
import { parseGeneralImageCollectionManifest, digestGeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageMethodInvocation, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { matchesGeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export function isCollectionExecutionReady(status: GeneralImageWorkerStatus | null): boolean {
  return status?.runtime === 'ready' && status.providerReady && status.collection?.version === 'general-image-collection-v1' && status.collection.ready;
}

export function isCollectionMethodEligible(method: GeneralImageMethodVersion, status: GeneralImageWorkerStatus | null): boolean {
  if (method.definition.artifact.kind === 'composition' || method.definition.artifact.kind === 'recipe') return false;
  if (method.definition.referenceSlots.length) return canPrepareCollectionReferenceMethod(method, status);
  if (method.definition.schema === 'general-image-method-v3') return status?.runtime === 'ready'
    && matchesGeneralImageMethodRegionPreparationCapability(method.definition, status.methodRegionPreparation);
  return method.definition.artifact.kind === 'python' || method.definition.artifact.target === 'task-allowed-area';
}

/** Local labels remain outside the immutable worker manifest. All census entries retain their identity. */
export async function prepareCollectionManifest(input: Readonly<{
  census: readonly CollectionCensusEntry[]; method: GeneralImageMethodVersion; status: GeneralImageWorkerStatus;
  values: Readonly<Record<string, GeneralImageMethodScalar>>; goal: string; criteria: readonly string[];
  sharePreviews: boolean; shareImageService: boolean; numericRepair?: boolean; budgets: GeneralImageCollectionBudgets;
  sampleTrial?: boolean; sampleRegistry?: Pick<CollectionSourceRegistry, 'readSamplePixels'>; current?: CollectionSourceCurrentness;
  onSamplePrepared?: (asset: GeneralImageCollectionPreparedSelectionSheet) => void;
  preparedReference?: GeneralImageCollectionPreparedReference;
}>) {
  const { method, status } = input;
  if (!input.sharePreviews || !isCollectionMethodEligible(method, status) || !isCollectionExecutionReady(status)) return null;
  const sharedReference = input.preparedReference ? collectionReferencePolicy(method, input.preparedReference) : null;
  if (input.preparedReference && !sharedReference || method.definition.referenceSlots.length > 0 && !sharedReference || sharedReference && (input.numericRepair || !canPrepareCollectionReferenceMethod(method, status))) return null;
  const numericRepair = input.numericRepair ? createGeneralImageCollectionRepairPolicy(method.definition) : null;
  if (input.numericRepair && (!numericRepair || !hasCollectionNumericRepairCapability(status))) return null;
  const image = method.definition.artifact.kind === 'image-service';
  if (image && (!input.shareImageService || !status.imageService)) return null;
  const invocation = { parameters: method.definition.parameters.map(parameter => ({ name: parameter.name, value: input.values[parameter.name] ?? parameter.default })), referenceBindings: sharedReference?.bindings ?? [] };
  if (!(sharedReference ? matchesGeneralImageCollectionReferenceInvocation(sharedReference, method.definition, invocation) : method.definition.schema === 'general-image-method-v3' ? validateGeneralImageMethodPreparationInvocation(method.definition, invocation) : validateGeneralImageMethodInvocation(method.definition, invocation, []))) return null;
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const members: GeneralImageCollectionMember[] = input.census.map(entry => entry.status === 'failed'
    ? { memberId: entry.memberId, index: entry.ordinal, kind: 'unsupported', originalSha256: entry.originalSha256, encodedBytes: entry.encodedBytes, reason: entry.reason === 'type' ? 'unsupported-format' : entry.reason === 'file-size' ? 'file-too-large' : entry.reason === 'dimensions' ? 'pixel-limit' : 'decode-failed' }
    : { memberId: entry.memberId, index: entry.ordinal, kind: 'image', source: { ...entry.descriptor.sourceIdentity },
      invocation: { parameters: invocation.parameters.map(parameter => ({ ...parameter })), referenceBindings: invocation.referenceBindings.map(binding => ({ ...binding })) },
      invocationDigest, ...(entry.status === 'duplicate' ? { duplicateOfMemberId: entry.duplicateOf } : {}) });
  if (sharedReference && members.some(member => member.kind === 'image' && !supportsGeneralImageCollectionReferenceAssetBounds(member.source, sharedReference.source))) return null;
  const imageService = image ? status.imageService : null;
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: `collection-${crypto.randomUUID()}`, members, method,
    goal: input.goal.trim(), visualRequirements: input.criteria.map((text, index) => ({ id: `req-${index + 1}`, text })),
    sharePreviews: true, shareImageService: image, imageService, serviceContextDigest: imageService ? await digestGeneralImageImageServiceContext(imageService) : null,
    routingPolicy: status.modelRouting, budgets: input.budgets, canaryPolicy: { kind: 'first-eligible' }, ...(numericRepair ? { numericRepair } : {}), ...(sharedReference ? { sharedReference } : {}) };
  if (!supportsGeneralImageCollectionModelHolds(manifest)) return null;
  let sample: GeneralImageCollectionPreparedSelectionSheet | null = null;
  let transferred = false;
  try {
    if (input.sampleTrial) {
      if (!hasCollectionSampleCapability(status) || !canAffordCollectionSample(status, method, input.budgets) || !input.sampleRegistry || !input.current) return null;
      sample = await prepareGeneralImageCollectionSelectionSheet(input.sampleRegistry, members, input.current);
      if (!sample) return null;
      input.onSamplePrepared?.(sample);
    }
    const frozen = sample ? { ...manifest, canaryPolicy: { kind: 'sample-trial' as const, version: 'general-image-collection-sample-trial-v1' as const,
      recipeVersion: 'general-image-collection-metadata-strata-v1' as const, memberIds: sample.sampleMembers.map(member => member.memberId), sheet: sample.identity,
      sheetDigest: sample.sheetDigest, routingPolicyId: status.modelRouting.policyId, model: status.modelRouting.routine.model, modelCeilingMicros: status.modelRouting.routine.maxCostMicrosPerCall } } : manifest;
    const parsed = parseGeneralImageCollectionManifest(frozen);
    if (!parsed || !supportsGeneralImageCollectionModelHolds(parsed) || input.current && (input.current.signal?.aborted || !input.current.isCurrent())) return null;
    const manifestDigest = await digestGeneralImageCollectionManifest(parsed);
    if (input.current && (input.current.signal?.aborted || !input.current.isCurrent())) return null;
    const prepared = { manifest: parsed, manifestDigest, names: input.census.map(entry => ({ memberId: entry.memberId, name: entry.name })), ...(sample ? { selectionSheetPng: sample.png } : {}), ...(sharedReference ? { preparedReference: input.preparedReference } : {}) };
    transferred = true;
    return prepared;
  } finally { if (!transferred) sample?.release(); }
}
