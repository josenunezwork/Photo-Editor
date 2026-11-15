import type { CreativeAssignmentFrameV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';

/** Correlation check only. The native host must separately resolve live frame identity. */
export function regionSourcesMatchV1(a: CreativeAssignmentSourceV1, b: CreativeAssignmentSourceV1): boolean {
  return a.documentId === b.documentId && a.revision === b.revision && a.replacementEpoch === b.replacementEpoch
    && a.historyEpoch === b.historyEpoch && a.resourceGeneration === b.resourceGeneration
    && a.rendererGeneration === b.rendererGeneration && a.width === b.width && a.height === b.height
    && a.sourceDigest === b.sourceDigest && a.sourceDigestAlgorithm === b.sourceDigestAlgorithm && a.sourceTier === b.sourceTier;
}

export { regionMaskIsAdmittedV1 } from '@/lib/selection/subjectMask';
import { regionMaskIsAdmittedV1 } from '@/lib/selection/subjectMask';

export function regionDescriptorMatchesMaskV1(region: CreativeAssignmentRegionV1, mask: Uint8Array, frame: CreativeAssignmentFrameV1, maximumPixels?: number): boolean {
  return frame.quality === 'exact' && region.mapping === 'identity-v1' && region.polarity === 'edit-inside'
    && region.width === region.source.width && region.height === region.source.height
    && regionSourcesMatchV1(region.source, frame.attempt.source)
    && region.referenceBranchId === frame.branchId && region.referenceFrameId === frame.frameId
    && regionMaskIsAdmittedV1(mask, region.width, region.height, maximumPixels)
    && reviewedSelectionAlpha8DigestV1(region.width, region.height, mask) === region.maskDigest;
}
