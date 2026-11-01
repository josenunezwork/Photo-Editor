/** Live settlement requires original issued support and the exact current epoch reference registration; stored JSON supplies neither. */
import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { isIssuedGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { parseStoredCollectionPreparation } from './collectionPreparationStorage';
import type { CollectionStoreState } from './collectionStoreInternals';
import type { StoredCollectionItem } from './collectionStoredRecords';

export function assertCurrentCollectionPreparationReference(state: CollectionStoreState, item: StoredCollectionItem): void {
  if (state.header.manifest.method.definition.schema !== 'general-image-method-v4') return;
  const reference = state.header.reference, registration = reference?.lastRegistration, admission = item.admission;
  if (reference?.state !== 'ready' || !registration || !admission || !state.header.manifest.sharedReference
    || registration.referenceSetDigest !== reference.referenceSetDigest || admission.referenceSetDigest !== reference.referenceSetDigest
    || registration.collectionId !== admission.collectionId || registration.manifestDigest !== admission.manifestDigest
    || registration.ledgerId !== admission.ledgerId || registration.admissionId !== admission.admissionId || registration.executionEpoch !== admission.executionEpoch) throw new Error('Current prepared-reference registration required.');
}
export async function verifyIssuedCollectionPreparation(value: unknown, state: CollectionStoreState, item: StoredCollectionItem): Promise<boolean> {
  if (!isIssuedGeneralImageMethodRegionPreparationSummary(value)) return false;
  const member = state.header.manifest.members[item.index];
  if (!member) return false;
  const summary = parseStoredCollectionPreparation(value, state.header.manifest, member);
  if (!summary) return false;
  if (summary.proofRevision !== GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION) return true;
  assertCurrentCollectionPreparationReference(state, item);
  return await digestGeneralImageMethodReferenceWitness(summary.referenceWitness) === summary.referenceWitnessDigest;
}
