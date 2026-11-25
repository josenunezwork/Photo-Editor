import { generalImageVerificationPreviewsAllowed, generalImageVerificationRubric } from '@/lib/automation/generalImage/boundedVerification';
import {
  generalImageCriticCoverage, GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  packGeneralImageVerificationRegions, type GeneralImageCriticCoverage,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import type { GeneralImageOperationKind } from '@/lib/automation/generalImage/operationRegistry';
import { decodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageModelRequest, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { createGeneralImageTargetCropPairs } from './generalImageCriticEvidence';

export function measureGeneralImageVerificationCoverage(
  source: GeneralImagePixels, candidate: GeneralImagePixels,
): GeneralImageCriticCoverage | null {
  if (source.width !== candidate.width || source.height !== candidate.height) return null;
  const before = decodeGeneralImagePixels(source), after = decodeGeneralImagePixels(candidate);
  return before && after ? generalImageCriticCoverage({ source: before, candidate: after, width: source.width, height: source.height,
    subject: null, views: [], maxPairs: GENERAL_IMAGE_VERIFICATION_MAX_REGIONS }) : null;
}

export async function buildGeneralImageVerificationRequests(
  base: GeneralImageModelRequest,
  source: GeneralImageAsset,
  candidate: Readonly<{ id: string; pixels: GeneralImagePixels }>,
  coverage: Pick<GeneralImageCriticCoverage, 'atlasPairs' | 'sweepPairs'> | null,
  alternateOperations: readonly GeneralImageOperationKind[] = [],
  reference?: GeneralImageAsset,
): Promise<readonly GeneralImageModelRequest[]> {
  if (base.role !== 'critic' || !base.shareEvidence || base.collectionBinding || base.batchReview) return [];
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate.pixels);
  const referenceBytes = reference && decodeGeneralImagePixels(reference);
  if (!before || !after || reference && !referenceBytes) return [];
  const overviewEdge = GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE;
  const overviews = [
    renderGeneralImagePreviewFromBytes(source.width, source.height, before, source.id, 'source', overviewEdge),
    renderGeneralImagePreviewFromBytes(candidate.pixels.width, candidate.pixels.height, after, candidate.id, 'candidate', overviewEdge),
    ...(reference && referenceBytes
      ? [renderGeneralImagePreviewFromBytes(reference.width, reference.height, referenceBytes, reference.id, 'reference', overviewEdge)] : []),
  ];
  const pack = packGeneralImageVerificationRegions(coverage ?? { atlasPairs: [], sweepPairs: [] });
  const requests = await Promise.all(pack.map(async ({ scope, rects }) => {
    const verification = { scope, alternateOperations };
    if (!generalImageVerificationRubric({ ...base, verification }).length) return null;
    const previews = [...overviews, ...await createGeneralImageTargetCropPairs({ id: source.id, pixels: source }, candidate, rects)];
    if (!generalImageVerificationPreviewsAllowed(previews, base.assets)) return null;

    // The verifier gets the same task binding, but cannot attest review or prepare a working repair input.
    const { version, taskId, intentEpoch, goal, userDirections, assets, requirements, routingPolicyId, maxModelCostMicros,
      maxImageCostMicros, maxModelCalls, step } = base;
    const review: GeneralImageModelRequest = {
      version, taskId, intentEpoch, goal, userDirections, assets, requirements, routingPolicyId, maxModelCostMicros, maxImageCostMicros,
      ...(maxModelCalls === undefined ? {} : { maxModelCalls }), step, role: 'critic', routing: { route: 'critic', reason: 'critic' },
      verification, previews, shareEvidence: true, imageServicesAllowed: false, planAllowed: false,
      remainingExperiments: 0, remainingInspections: 0, journal: [], feedback: '', previousProgram: null, observations: [],
    };
    return review;
  }));
  return requests.filter(request => request !== null);
}
