import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { isVerifiedGeneralImageCollectionReference } from './generalImageCollectionReference';
import { isVerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import type { VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import type { GeneralImageFiniteMethodInput } from './generalImageFiniteTypes';

/** Fresh support must agree with the current registered content and parent, beyond the reusable method definition. */
export function matchesGeneralImageFinitePreparedReference(input: GeneralImageFiniteMethodInput, preparation: VerifiedGeneralImageMethodPreparation | undefined, sourceDigest: string): boolean {
  const reference = input.reference;
  if (input.kind !== 'collection' || input.task.method.definition.schema !== 'general-image-method-v4' || input.collectNegative || input.executeOriginalPython || !isVerifiedGeneralImageCollectionReference(reference) || !isVerifiedGeneralImageMethodPreparation(preparation)) return false;
  const request = preparation.request, summary = preparation.summary, binding = request.collectionBinding;
  const registration = reference.registration, policy = reference.policy;
  if (summary.proofRevision !== GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION || summary.supportOrigin !== 'computed' || summary.completedOperations !== summary.logicalOperations || summary.originPreparationId !== preparation.result.receipt.preparationId
    || request.referencePreparation?.kind !== 'collection-reference' || request.referencePreparation.referenceSetDigest !== reference.referenceSetDigest || !binding || binding.referenceSetDigest !== reference.referenceSetDigest
    || binding.collectionId !== registration.collectionId || binding.manifestDigest !== registration.manifestDigest || binding.admissionId !== registration.admissionId || binding.executionEpoch !== registration.executionEpoch
    || request.taskId !== input.taskId || request.intentEpoch !== 0 || request.protectionMask !== null || request.method.methodId !== input.task.method.methodId || summary.methodContentDigest !== input.task.method.contentDigest
    || summary.originalInvocationDigest !== input.invocationDigest || summary.sourceDigest !== sourceDigest) return false;
  const witness = summary.referenceWitness, slotName = input.task.method.definition.referenceSlots[0]?.name;
  return policy.bindings.length === 1 && policy.bindings[0]?.name === slotName && witness.slotName === slotName && witness.width === policy.source.width && witness.height === policy.source.height
    && witness.pixelDigest === policy.source.sourcePixelDigest && witness.canonicalPngDigest === policy.canonicalPngDigest && witness.canonicalPngBytes === policy.canonicalPngBytes && witness.decodeRevision === policy.source.decodeRevision;
}
