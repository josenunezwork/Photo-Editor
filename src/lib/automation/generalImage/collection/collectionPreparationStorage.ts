/** Stored preparation binds immutable collection content without issuing live support or reference registration. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseStoredGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { COLLECTION_JSON_BUDGET } from './collectionGuards';
import { projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import type { GeneralImageCollectionManifest, GeneralImageCollectionMember } from './collectionTypes';

export function parseStoredCollectionPreparation(value: unknown, manifest: GeneralImageCollectionManifest, member: GeneralImageCollectionMember) {
  const summary = parseStoredGeneralImageMethodRegionPreparationSummary(value), definition = manifest.method.definition;
  if (!summary || member.kind !== 'image' || (definition.schema !== 'general-image-method-v3' && definition.schema !== 'general-image-method-v4')
    || summary.methodContentDigest !== manifest.method.contentDigest || summary.originalInvocationDigest !== member.invocationDigest
    || summary.sourceDigest !== member.source.sourcePixelDigest || summary.sourceSha256 !== member.source.sourcePixelDigest || summary.protectionDigest !== null
    || canonicalStableJson(summary.model, COLLECTION_JSON_BUDGET) !== canonicalStableJson(definition.regionPreparation.model, COLLECTION_JSON_BUDGET)) return null;
  if (definition.schema === 'general-image-method-v3') return summary.proofRevision !== GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION ? summary : null;
  const policy = manifest.sharedReference;
  const witness = policy && definition.referenceSlots[0] ? projectGeneralImageCollectionReferenceWitness(policy, definition.referenceSlots[0].name) : null;
  return summary.proofRevision === GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION && witness
    && canonicalStableJson(summary.referenceWitness, COLLECTION_JSON_BUDGET) === canonicalStableJson(witness, COLLECTION_JSON_BUDGET) ? summary : null;
}
