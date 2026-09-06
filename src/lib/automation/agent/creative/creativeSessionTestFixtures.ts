/** Test-only fixture module; no production imports. */
import type {
  CreativeCandidateRecordV1, CreativeCorrectionIntentV1, CreativePreservationProofBindingV1,
  CreativeRegionBindingRefV1, CreativeSemanticEditOwnershipV1, CreativeSourceStampV1,
} from './creativeSessionTypes';
export const sourceFixture = (): CreativeSourceStampV1 => ({ documentId: 'doc-1', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot-1' });
export const ownershipFixture = (): CreativeSemanticEditOwnershipV1 => ({ semanticEditId: 'edit-1', referenceCandidateId: 'candidate-1', operation: 'color-temperature', baseLayerId: 'base-1', baseEffectId: 'effect-1', correctionLayerId: null, correctionEffectId: null, regionAcceptanceId: null, nodeFingerprint: 'node-1', status: 'candidate' });
export const regionFixture = (): CreativeRegionBindingRefV1 => ({ acceptanceId: 'region-1', referenceCandidateId: 'candidate-1', source: sourceFixture(), width: 8, height: 4, maskDigest: 'mask-1', sourceGridMapping: 'identity-v1' });
export const initialCandidateFixture = (): CreativeCandidateRecordV1 => ({
  identity: { sessionId: 'session-1', candidateId: 'candidate-1', parentCandidateId: null, referenceCandidateId: 'candidate-1', source: sourceFixture(), intentRevision: 1, sequence: 1 },
  intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' }, recipeDigest: 'recipe-1', ownership: ownershipFixture(), region: null,
});
export const correctionIntentFixture = (): CreativeCorrectionIntentV1 => ({ kind: 'correction', semanticEditId: 'edit-1', regionAcceptanceId: 'region-1', parentCandidateId: 'candidate-1', referenceCandidateId: 'candidate-1', target: 'region', temperaturePermille: 80, tint: 0, preservation: 'keep-complement' });
export const correctionCandidateFixture = (): CreativeCandidateRecordV1 => ({
  identity: { ...initialCandidateFixture().identity, candidateId: 'candidate-2', parentCandidateId: 'candidate-1', intentRevision: 2, sequence: 2 },
  intent: correctionIntentFixture(), recipeDigest: 'recipe-2', region: regionFixture(),
  ownership: { ...ownershipFixture(), correctionLayerId: 'correction-1', correctionEffectId: 'correction-effect-1', regionAcceptanceId: 'region-1', nodeFingerprint: 'node-2' },
});
export const proofFixture = (candidate = correctionCandidateFixture()): CreativePreservationProofBindingV1 => ({ candidate: candidate.identity, recipeDigest: candidate.recipeDigest, referenceRecipeDigest: 'recipe-1', referenceCandidateId: 'candidate-1', parentCandidateId: candidate.identity.parentCandidateId!, regionAcceptanceId: 'region-1', maskDigest: 'mask-1', rendererGeneration: 1, proofDigest: 'proof-1' });
