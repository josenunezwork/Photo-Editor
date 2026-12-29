import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import type { BusySubjectSceneEvidence, SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import type { MaskSanity } from '@/lib/marketplace/maskSanity';
import type { SourceSubjectEvidence } from '@/lib/marketplace/subject';
import { GROUND_NOT_PLAIN_HOLD, sceneHoldReason, type CatalogueHoldReason } from './lifestyleSource';

/** A plausible silhouette and white output cannot qualify an unreviewed image estimate. */
export function reviewCatalogueSegmentation(input: {
  readonly method: SubjectCutoutMethod | 'none';
  readonly matteConfidence?: 'high' | 'low';
  readonly sanity: MaskSanity;
  readonly sourceBorderContact: number;
  readonly featureless: boolean;
  readonly hasSweep: boolean;
  readonly contrast: SourceSubjectEvidence['contrast'];
  readonly refusalReason?: SubjectCutoutRefusalReason | null;
  readonly busyScene?: BusySubjectSceneEvidence | null;
  readonly hasPerson?: boolean;
}): { segmentationStatus: 'ok' | 'uncertain'; segmentationReason: string | null; holdReason?: CatalogueHoldReason } {
  let reason: string | null = null;
  if (input.refusalReason === 'more-than-one-product') reason = 'needs-a-check:more-than-one-product';
  else if (input.method === 'none') reason = 'no-qualified-subject-matte';
  else if (input.method === 'contrast') reason = 'contrast-subject-needs-check';
  else if (!input.sanity.sane) reason = input.sanity.reason ?? 'mask-sanity-failed';
  else if (input.sourceBorderContact > 0.025) reason = `cropped-at-source-frame:${input.sourceBorderContact.toFixed(3)}`;
  else if (
    input.method === 'portrait'
    && !input.featureless
    && !input.hasSweep
    && input.contrast?.measured
    && input.contrast.ringGradient >= 12
    && input.contrast.colourOverlap >= 0.45
  ) {
    reason = `cluttered-surroundings:grad=${input.contrast.ringGradient.toFixed(1)},overlap=${input.contrast.colourOverlap.toFixed(2)}`;
  }
  if (reason === null && input.matteConfidence === 'low') reason = 'subject-matte-needs-check';
  // The missing-matte fallback uses 1 as a QC sentinel, so it cannot establish real frame contact.
  const frameContact = input.method === 'none' ? null : input.sourceBorderContact;
  const holdReason = reason !== null && input.method !== 'plain-background' && !input.hasSweep && !input.featureless
    ? sceneHoldReason(input.busyScene, input.hasPerson === true, frameContact)
      ?? (reason.startsWith('cluttered-surroundings:') ? GROUND_NOT_PLAIN_HOLD : undefined) : undefined;
  return { segmentationStatus: reason === null ? 'ok' : 'uncertain', segmentationReason: reason,
    ...(holdReason ? { holdReason } : {}) };
}
