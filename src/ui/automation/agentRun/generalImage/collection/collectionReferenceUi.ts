import { matchesGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { createGeneralImageCollectionReferenceBindings, parseGeneralImageCollectionReferenceCapability, parseGeneralImageCollectionReferencePolicy, matchesGeneralImageCollectionSharedReferenceMethod } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { isPreparedGeneralImageCollectionReference, type GeneralImageCollectionPreparedReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export function isCollectionReferenceMethod(method: GeneralImageMethodVersion): boolean { return createGeneralImageCollectionReferenceBindings(method.definition) !== null; }
export function hasCollectionReferenceCapability(status: GeneralImageWorkerStatus | null): boolean {
  return status?.runtime === 'ready' && status.providerReady && status.collection?.version === 'general-image-collection-v1' && status.collection.ready === true && parseGeneralImageCollectionReferenceCapability(status.collectionReference)?.ready === true;
}
export function canPrepareCollectionReferenceMethod(method: GeneralImageMethodVersion, status: GeneralImageWorkerStatus | null): boolean {
  return isCollectionReferenceMethod(method) && hasCollectionReferenceCapability(status)
    && (method.definition.schema !== 'general-image-method-v4' || matchesGeneralImageMethodPreparedReferenceCapability(method.definition, status?.methodPreparedReference));
}
export function collectionReferencePolicy(method: GeneralImageMethodVersion, reference: GeneralImageCollectionPreparedReference) {
  if (!isPreparedGeneralImageCollectionReference(reference)) return null;
  const bindings = createGeneralImageCollectionReferenceBindings(method.definition);
  if (!bindings) return null;
  const policy = parseGeneralImageCollectionReferencePolicy({ ...reference.identity, version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, bindings });
  return policy && matchesGeneralImageCollectionSharedReferenceMethod(policy, method.definition) ? policy : null;
}
