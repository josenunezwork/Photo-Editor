/** Coverage metadata comes only from live host bindings; wire observations never establish measured support. */
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { getVerifiedMaskCoveragePlanning } from './maskCoveragePlanning';
import { getVerifiedMaskCoverageReview } from './workingInputReview';

export function maskCoverageMetadata(request: GeneralImageModelRequest) {
  if (!request.shareEvidence) return {};
  if (request.role === 'critic') {
    const review = request.qualityEvidence ? getVerifiedMaskCoverageReview(request) : null;
    return review && review.taskId === request.taskId && review.intentEpoch === request.intentEpoch
      && review.viewSetDigest === request.qualityEvidence?.viewSetDigest ? { maskCoverageReview: review } : {};
  }
  if (request.role !== 'planner') return {};
  const planning = getVerifiedMaskCoveragePlanning(request);
  return planning && planning.taskId === request.taskId && planning.intentEpoch === request.intentEpoch
    ? { maskCoveragePlanning: planning } : {};
}
export const MASK_COVERAGE_GUIDANCE = ' maskCoverageReview describes the effective support bound to the exact registered output and matched review views; it is not reconstructed from whichever regions are listed now. Its outputId identifies the registered output, not a quality review-unit ID. maskCoveragePlanning describes separately bound live region masks, not their union or the support of an unlisted edit. requestedRegionCount and omittedRegionCount describe projection coverage; omitted handles are not measured as empty. Host mask-coverage observations are advisory numerical facts, not semantic completeness, defect severity or requirement proof. Original permission is a ceiling on editing, not a target that must all receive the same treatment. Counts use nonzero alpha occupancy; partial support, permission or effective alpha does not establish full-strength treatment or a compositing weight. Enclosed and image-exterior-connected components describe four-connected zero-effective-support areas; permitted and protected pixel counts distinguish omissions within permission from protected areas. Holes may intentionally preserve buttons, frame gaps, transparency, occluders or other source detail. A component bounds rectangle is not a mask: not every pixel inside it belongs to the component. Retained components are sampled by permitted area and scan order, not severity; omittedComponentCandidates and inspectionCoversBounds describe limits, and an inspection cue may cover only part of a large component. status unavailable or absent metadata means no usable measurement, not zero holes or complete coverage. Compare relevant source, result and admitted overlay evidence against the requested change before interpreting a possible omission. Use existing views first; request a permitted focused inspection only for a concrete unresolved question, without inspecting every component. Never automatically fill holes, dilate support, widen original permission or treat counts as a pass/fail threshold. Zero holes and exact outside-mask preservation do not prove successful coverage or visual quality. If the requested result needs changes outside original permission, report the unresolved limitation rather than silently treating it as met or expanding support. Any actual correction must use independently admitted existing tools, unchanged alpha and permission constraints, and normal review.';
