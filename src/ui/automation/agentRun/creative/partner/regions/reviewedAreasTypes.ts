import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { CreativeAssignmentReviewedRegionsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AcceptedRegionInspectionV1 } from '@/ui/canvas/agent/creativePartnerReviewedRegionInspection';

export type ReviewedAreaInspectionResultV1 =
  | Readonly<{ code: 'inspected'; inspection: AcceptedRegionInspectionV1 }>
  | Readonly<{ code: 'busy' | 'stale-binding' | 'unavailable' }>;

export interface ReviewedAreasControlsV1 {
  getSnapshot(): CreativeAssignmentReviewedRegionsV1 | null;
  isCurrent(snapshot: CreativeAssignmentReviewedRegionsV1): boolean;
  inspect(snapshot: CreativeAssignmentReviewedRegionsV1, acceptanceId: string, clearPreview: () => void): ReviewedAreaInspectionResultV1;
  releasePreview(): void;
}

/** All descriptor fields participate; a digest or an area name alone is insufficient. */
export function reviewedAreasMatchV1(before: CreativeAssignmentReviewedRegionsV1,
  after: CreativeAssignmentReviewedRegionsV1 | null, revisionDelta = 0, scope: CreativeAssignmentScopeV1 = before.scope): boolean {
  if (!after || after.viewRevision !== before.viewRevision + revisionDelta) return false;
  try {
    const budget = { maxDepth: 8, maxNodes: 512, maxStringCodeUnits: 32768, maxUtf8Bytes: 65536 };
    return canonicalStableJson({ ...before, viewRevision: after.viewRevision, scope }, budget) === canonicalStableJson(after, budget);
  } catch { return false; }
}
