import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { creativePartnerRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativePartnerNativeResources';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import { creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { evaluateCreativeTwoRegionCompositionV1 } from '@/lib/automation/agent/creative/regions/regionalCompositionProof';
import { sha256Bytes, sha256Text } from '@/lib/automation/core';

export interface CreativePartnerNativeProofV1 {
  readonly nativeDigest: string;
  readonly proofDigest: string;
  readonly kinds: readonly ('whole-photo-exact' | 'preserve-complement')[];
}

/** Complete native carriers, never samples or an sRGB screenshot. The Canvas adapter binds the actual displayed frame separately. */
export async function proveCreativePartnerNativeGraphV1(input: Readonly<{
  renderer: Compositor; sourceDocument: Document; compiled: CreativeAssignmentCompiledV1; draft: CreativeAssignmentDraftV1;
  mask: CreativePartnerAcceptedMaskV1 | null; reference: RawTextureSnapshot | null; isCurrent: () => boolean;
}>): Promise<CreativePartnerNativeProofV1 | null> {
  const { renderer, compiled, draft, mask } = input;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  const { width, height } = input.sourceDocument;
  if (compiled.strategy !== 'raster-carrier-v1' || compiled.proofStages.length !== 0 || !input.isCurrent() || draft.graph.protection !== null || compiled.resourcePlan.length > 1
    || !creativePreservationAllocationBudgetV1(width, height, storage, width * height * 4 + 32 * 1024 * 1024).allowed) return null;
  try {
    renderer.invalidate();
    const candidate = renderer.captureCreativeNativeSnapshot(compiled.document);
    if (!creativeSourcePixelsAreOpaqueV1(candidate) || !candidate || !input.isCurrent()) return null;
    const kinds: ('whole-photo-exact' | 'preserve-complement')[] = ['whole-photo-exact'];
    if (compiled.resourcePlan.length === 1) {
      if (!mask || !input.reference || mask.region.polarity !== 'edit-inside') return null;
      const resource = compiled.resourcePlan[0]!;
      if (resource.kind !== 'copy-region') return null;
      const base = compiled.document.layers.find(layer => layer.id === resource.sourceLayerId);
      const carrier = compiled.document.layers.find(layer => layer.id === resource.targetLayerId);
      if (!base || !carrier || resource.regionId !== mask.region.regionId) return null;
      const outsideDocument = structuredClone(compiled.document); outsideDocument.layers = [structuredClone(base)];
      const insideDocument = structuredClone(compiled.document); insideDocument.layers = [{ ...structuredClone(carrier), hasMask: false }];
      renderer.invalidate(); const outside = renderer.captureCreativeNativeSnapshot(outsideDocument);
      renderer.invalidate(); const inside = renderer.captureCreativeNativeSnapshot(insideDocument);
      if (!outside || !inside || !input.isCurrent()) return null;
      const region = creativePartnerRegionSnapshotV1(mask);
      const source = region.binding.source;
      const identity = { sessionId: draft.assignmentId, candidateId: draft.branchId, parentCandidateId: draft.parentBranchId ?? draft.branchId,
        referenceCandidateId: mask.region.referenceBranchId, source, intentRevision: draft.intentRevision, sequence: draft.intentRevision };
      const frame = (role: 'reference' | 'outside' | 'inside' | 'candidate', pixels: RawTextureSnapshot) => ({ role, pixels,
        candidateId: role === 'reference' ? mask.region.referenceBranchId : draft.branchId, recipeDigest: draft.graphDigest,
        source, rendererGeneration: mask.region.source.rendererGeneration });
      const report = evaluateCreativeTwoRegionCompositionV1({ reference: frame('reference', input.reference), outside: frame('outside', outside),
        inside: frame('inside', inside), candidate: frame('candidate', candidate), region,
        binding: { candidate: identity, recipeDigest: draft.graphDigest, referenceRecipeDigest: draft.graphDigest,
          insideRecipeDigest: draft.graphDigest, outsideRecipeDigest: draft.graphDigest, referenceCandidateId: mask.region.referenceBranchId,
          parentCandidateId: identity.parentCandidateId, regionAcceptanceId: mask.region.acceptanceId, maskDigest: mask.region.maskDigest,
          rendererGeneration: mask.region.source.rendererGeneration, proofDigest: 'pending' } });
      if (report.code !== 'proven') return null;
      kinds.push('preserve-complement');
    }
    // Copy before hashing yields, so renderer/caller reuse cannot alter the evidence.
    const bytes = new Uint8Array(candidate.data.buffer, candidate.data.byteOffset, candidate.data.byteLength).slice();
    const nativeDigest = await sha256Bytes(bytes);
    if (!input.isCurrent()) return null;
    const proofDigest = await sha256Text(JSON.stringify({ domain: 'creative-partner-native-proof-v1', nativeDigest,
      graphDigest: draft.graphDigest, maskDigest: mask?.region.maskDigest ?? null, width, height, storage }));
    return input.isCurrent() ? Object.freeze({ nativeDigest, proofDigest, kinds: Object.freeze(kinds) }) : null;
  } catch { return null; }
  finally { renderer.invalidate(); }
}
