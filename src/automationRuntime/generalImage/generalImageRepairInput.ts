import { parseGeneralImageLocalRepairActivation } from '@/lib/automation/generalImage/localRepairInputProtocol';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE, type GeneralImageLocalRepairInput } from '@/lib/automation/generalImage/localRepairInputTypes';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageRepairActivation, parseGeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, type GeneralImageRepairReviewReceipt, type GeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRetainedNativeFootprint } from './generalImageNativeAdjustmentFootprint';
import { generalImageWorkingScope, type GeneralImageWorkingContext } from './generalImageWorkingScope';
import { readGeneralImageRepairFootprint } from './generalImageRepairFootprint';
import { preservesGeneralImageWorkingInput } from './generalImageWorkingScope';

export interface GeneralImageRepairOrigin {
  readonly pixels: GeneralImagePixels; readonly output: GeneralImageWorkingOutputProof;
  readonly footprint?: GeneralImageRetainedNativeFootprint;
}
export interface GeneralImageRepairSelection {
  readonly input: GeneralImageRepairServiceInput; readonly footprint: GeneralImageAsset | null;
  readonly heldFootprint: GeneralImageRetainedNativeFootprint; readonly output: GeneralImageWorkingOutputProof;
  readonly review: GeneralImageRepairReviewReceipt; readonly isCurrent: () => boolean;
}
export interface GeneralImageLocalRepairSelection extends Omit<GeneralImageRepairSelection, 'input'> { readonly input: GeneralImageLocalRepairInput }
export function generalImageRepairReviewFor(request: GeneralImageModelRequest, result: GeneralImageModelTurnResult, origin: GeneralImageRepairOrigin): GeneralImageRepairReviewReceipt | null {
  const review = parseGeneralImageRepairReviewReceipt(result.workingRepairReview); const proposal = result.proposal;
  if (!review || request.role !== 'critic' || !request.shareEvidence || request.repairReviewVersion !== GENERAL_IMAGE_REPAIR_INPUT_SCHEMA || !request.workingReview || result.workingAcceptedReview || proposal.kind !== 'critique' || proposal.verdict !== 'revise') return null;
  const { output } = origin; const receipt = result.receipt;
  if (request.workingReview.outputId !== output.outputId || request.workingReview.scopeDigest !== output.scopeDigest || request.workingReview.candidate !== origin.pixels || request.taskId !== output.taskId || request.intentEpoch !== output.intentEpoch || request.taskId !== receipt.taskId || request.intentEpoch !== receipt.intentEpoch || receipt.policyId !== request.routingPolicyId || receipt.route !== request.routing.route || receipt.model !== review.model || review.routingPolicyId !== request.routingPolicyId || review.route !== receipt.route || review.taskId !== request.taskId || review.intentEpoch !== request.intentEpoch || review.outputId !== output.outputId || review.scopeDigest !== output.scopeDigest || review.candidatePixelDigest !== output.candidatePixelDigest || review.candidatePngDigest !== output.candidatePngDigest || review.effectiveMaskSha256 !== output.effectiveMaskSha256 || review.summary !== proposal.summary || JSON.stringify(review.issues) !== JSON.stringify(proposal.issues) || JSON.stringify(review.metRequirementIds) !== JSON.stringify(proposal.metRequirementIds ?? []) || JSON.stringify(review.unmetRequirementIds) !== JSON.stringify(proposal.unmetRequirementIds ?? [])) return null;
  return review;
}

/** Activation is bound to the exact retained parent, never to the incumbent or a later selected frame. */
interface RepairActivationOptions {
  readonly origin: GeneralImageRepairOrigin; readonly review: GeneralImageRepairReviewReceipt; readonly context: GeneralImageWorkingContext;
  readonly selectionRevision: number; readonly worker: GeneralImageWorkerPort; readonly signal: AbortSignal; readonly isCurrent: () => boolean; readonly now: () => number;
}
export function activateGeneralImageRepairSelection(input: RepairActivationOptions & { readonly localParent: GeneralImageLocalRepairInput['parent'] }): Promise<GeneralImageLocalRepairSelection | null>;
export function activateGeneralImageRepairSelection(input: RepairActivationOptions): Promise<GeneralImageRepairSelection | null>;
export async function activateGeneralImageRepairSelection(input: RepairActivationOptions & { readonly localParent?: GeneralImageLocalRepairInput['parent'] }): Promise<GeneralImageRepairSelection | GeneralImageLocalRepairSelection | null> {
  const { origin, context, review } = input;
  const current = () => !input.signal.aborted && input.isCurrent() && origin.footprint?.isCurrent() === true;
  if (!origin.footprint || !(input.localParent ? input.worker.activateLocalRepairInput : input.worker.activateRepairInput) || !context.serviceContextDigest || !current()) return null;
  const scope = await generalImageWorkingScope(context); if (!scope || !current()) return null;
  const scopeDigest = await digestGeneralImageWorkingScope(scope); if (!current() || scopeDigest !== origin.output.scopeDigest) return null;
  const footprint = await readGeneralImageRepairFootprint({ context, output: origin.output, held: origin.footprint, isCurrent: current });
  if (footprint === undefined || !current() || !preservesGeneralImageWorkingInput(context.source, context.source, origin.pixels, context.mask, footprint)) return null;
  const request = { ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, outputId: origin.output.outputId, reviseReviewId: review.reviseReviewId, reviewSequence: review.reviewSequence, selectionRevision: input.selectionRevision, scopeDigest, serviceContextDigest: context.serviceContextDigest, effectiveMaskSha256: origin.output.effectiveMaskSha256 };
  const activation = input.localParent
    ? parseGeneralImageLocalRepairActivation(await input.worker.activateLocalRepairInput!({ ...request, purpose: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE }, input.signal))
    : parseGeneralImageRepairActivation(await input.worker.activateRepairInput!(request, input.signal));
  if (!activation || !current()) return null;
  const activationScope = await digestGeneralImageWorkingScope(activation);
  if (!current() || activationScope !== scopeDigest || activation.taskId !== request.taskId || activation.intentEpoch !== request.intentEpoch || activation.outputId !== request.outputId || activation.reviseReviewId !== request.reviseReviewId || activation.reviewSequence !== request.reviewSequence || activation.selectionRevision !== request.selectionRevision || activation.scopeDigest !== scopeDigest || activation.effectiveMaskSha256 !== origin.output.effectiveMaskSha256 || activation.candidatePixelDigest !== origin.output.candidatePixelDigest || activation.candidatePngDigest !== origin.output.candidatePngDigest || activation.expiresAt <= input.now()) return null;
  if (origin.output.effectiveMaskSha256 !== origin.output.protectionMaskSha256 && footprint === null) return null;
  const payload: GeneralImageRepairServiceInput['footprint'] = origin.output.effectiveMaskSha256 === origin.output.protectionMaskSha256 ? Object.freeze({ kind: 'task-permission' }) : Object.freeze({ kind: 'retained-mask', pixels: Object.freeze({ width: footprint!.width, height: footprint!.height, rgbaBase64: footprint!.rgbaBase64 }) });
  const serviceInput: GeneralImageRepairServiceInput = Object.freeze({ purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, activationId: activation.activationId, selectionRevision: input.selectionRevision, scopeDigest, pixels: origin.pixels, footprint: payload });
  const selected = { footprint, heldFootprint: origin.footprint, output: origin.output, review, isCurrent: current };
  return input.localParent ? Object.freeze({ ...selected, input: Object.freeze({ ...serviceInput, purpose: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE, parent: input.localParent }) }) : Object.freeze({ ...selected, input: serviceInput });
}
