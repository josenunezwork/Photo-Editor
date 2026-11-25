import { digestGeneralImagePixelBytes, digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION, type GeneralImageImageVariantsRequest, type GeneralImageImageVariantOutcome } from '@/lib/automation/generalImage/imageVariantTypes';
import { GENERAL_IMAGE_TEST_POLICY } from './generalImageModelFixture';

export const candidateFixtureService = { provider: 'fixture', model: 'fixture', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 100_000 };
export const candidateFixtureStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
  layerProgram: true as const,
  imageService: candidateFixtureService,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  qualityEvidence: { version: 'general-image-localized-quality-v1', ready: true },
  imageVariants: { version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, executionRevision: GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, ready: true, humanSelection: true as const, maxVariants: 3 as const, selection: GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, revocation: GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION },
} as const;

export async function streamCandidateFixtureOutcomes(
  request: GeneralImageImageVariantsRequest,
  planner: GeneralImageModelRequest,
  onOutcome?: (outcome: GeneralImageImageVariantOutcome) => void,
): Promise<GeneralImageImageVariantOutcome[]> {
  const sourceBytes = decodeGeneralImagePixels(request.source)!;
  const sourceSha256 = await digestGeneralImagePixelBytes(sourceBytes);
  const protectionMaskSha256 = request.mask ? await digestGeneralImagePixels(request.mask) : null;
  const serviceContextDigest = await digestGeneralImageImageServiceContext(request.imageService);
  const scopeDigest = await digestGeneralImageWorkingScope({ taskId: request.taskId, intentEpoch: request.intentEpoch, width: request.source.width, height: request.source.height, sourceSha256, protectionMaskSha256, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) });
  const outcomes: GeneralImageImageVariantOutcome[] = [];
  for (let ordinal = 0; ordinal < request.variants.length; ordinal += 1) {
    const rgba = new Uint8Array(sourceBytes);
    const delta = (ordinal + 1) * 25;
    for (let offset = 0; offset < rgba.length; offset += 4) rgba[offset] = Math.min(255, rgba[offset]! + delta);
    const pixels = encodeGeneralImagePixels(request.source.width, request.source.height, rgba)!;
    const candidatePixelDigest = await digestGeneralImagePixelBytes(rgba);
    const outcome: GeneralImageImageVariantOutcome = { kind: 'candidate', receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: 'batch', variantId: `variant-${ordinal}`, ordinal, reservedMicros: request.maxCostMicrosPerCall, retainedMicros: request.maxCostMicrosPerCall, dispatch: 'sent', dispatchedAt: 0, settledAt: 1 }, result: { pixels, summary: 'Edited photo.', measurements: {}, chargedMicros: request.maxCostMicrosPerCall, costStatus: 'upper-bound', workingOutput: { version: 'general-image-working-input-v1', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: `output-${ordinal}`, kind: 'image-service', sourceSha256, protectionMaskSha256, scopeDigest, serviceContextDigest, width: pixels.width, height: pixels.height, candidatePixelDigest, candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: protectionMaskSha256 } } };
    outcomes.push(outcome);
    onOutcome?.(outcome);
  }
  return outcomes;
}

export async function candidateFixtureOutcomes(request: GeneralImageImageVariantsRequest, planner: GeneralImageModelRequest): Promise<GeneralImageImageVariantOutcome[]> {
  return streamCandidateFixtureOutcomes(request, planner);
}

export function candidateFixtureResult(request: GeneralImageImageVariantsRequest, outcomes: readonly GeneralImageImageVariantOutcome[]) {
  return { version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: request.taskId, intentEpoch: request.intentEpoch, requestId: request.requestId, batchId: 'batch', ...(request.humanSelection ? { humanSelection: true as const } : {}), selection: GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, outcomes,
    reviewHolds: request.humanSelection ? [] : outcomes.flatMap(arm => arm.kind === 'candidate' ? [{ variantId: arm.receipt.variantId, outputId: arm.result.workingOutput!.outputId, candidatePixelDigest: arm.result.workingOutput!.candidatePixelDigest, ceilingMicros: request.reviewCeilingMicros }] : []), selectorHoldMicros: request.humanSelection ? 0 : request.selectorCeilingMicros };
}
