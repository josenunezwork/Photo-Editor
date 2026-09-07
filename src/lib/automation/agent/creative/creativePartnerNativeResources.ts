import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { Layer } from '@/model/Layer';
import type { CreativeAcceptedRegionSnapshotV1 } from './creativeSessionTypes';
import type { CreativePartnerAcceptedMaskV1, CreativePartnerResourceOwnerV1 } from './creativePartnerNativePorts';
import { createCreativeCorrectionResourceOwnerV1 } from './creativeCorrectionResources';

/** Metadata adaptation only: no numerical mask conversion, ownership or authority is inferred. */
export function creativePartnerRegionSnapshotV1(mask: CreativePartnerAcceptedMaskV1): CreativeAcceptedRegionSnapshotV1 {
  const r = mask.region;
  return { approvedAlpha8: mask.alpha8.slice(), resourceGeneration: r.source.resourceGeneration,
    binding: { acceptanceId: r.acceptanceId, referenceCandidateId: r.referenceBranchId, width: r.width, height: r.height,
      maskDigest: r.maskDigest, sourceGridMapping: 'identity-v1', source: { documentId: r.source.documentId,
        revision: r.source.revision, generation: r.source.replacementEpoch, resourceGeneration: r.source.resourceGeneration,
        snapshotId: r.source.sourceDigest } } };
}

/** W1 allocates one new carrier; later Keeps retain its exact resource witness. */
export function createCreativePartnerRegionResourceOwnerV1(input: Readonly<{
  sourceLayerId: string; layer: Layer; mask: CreativePartnerAcceptedMaskV1; renderer: Compositor; bridge: LayerResourceBridge;
  sourceIsCurrent: () => boolean; bridgeIsCurrent: () => boolean; onRecovery: () => void;
}>): CreativePartnerResourceOwnerV1 | null {
  return createCreativeCorrectionResourceOwnerV1({ sourceLayerId: input.sourceLayerId, correctionLayer: input.layer,
    region: creativePartnerRegionSnapshotV1(input.mask) }, {
    getBridge: () => input.bridgeIsCurrent() ? input.bridge : null,
    sourceResourcesAreCurrent: input.sourceIsCurrent,
    resourceAbsent: id => input.renderer.layerResourceAbsent(id),
    captureCorrectionWitness: (id, width, height) => input.renderer.captureLayerResourceWitness(id, width, height),
    correctionWitnessIsCurrent: witness => input.renderer.layerResourceWitnessMatches(witness as LayerResourceResidencyWitnessV1),
    onRecovery: input.onRecovery,
  });
}
