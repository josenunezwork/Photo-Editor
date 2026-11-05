import { GENERAL_IMAGE_LIMITS, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

/** A paid one-off image edit must fit its first expert review inside the existing task and assignment ceilings. */
export function canAffordGeneralImageGenerativeReview(input: Readonly<{
  sharePreviews: boolean; manual: boolean; modelCalls: number; maxModelCalls?: number; expertCeiling: number | undefined;
  assignmentReserved: number; assignmentAllowance: number; taskReserved: number; taskAllowance: number;
}>): boolean {
  if (!input.sharePreviews || input.manual) return true;
  return input.expertCeiling !== undefined && Number.isSafeInteger(input.expertCeiling) && input.expertCeiling > 0
    && input.modelCalls < (input.maxModelCalls ?? GENERAL_IMAGE_LIMITS.maxModelCalls)
    && input.assignmentReserved + input.expertCeiling <= input.assignmentAllowance && input.taskReserved + input.expertCeiling <= input.taskAllowance;
}
export const GENERAL_IMAGE_GENERATIVE_REVIEW_COPY = {
  reviewUnavailable: 'The paired worker cannot provide expert review for this result. The candidate remains available for manual review.',
  peerUnavailable: 'The paired worker cannot provide expert review for this image edit. No image-service request was sent.',
  unavailable: 'The image edit needs expert review, but its full review allowance or review slot is unavailable. No image-service request was sent.',
} as const;

/** A correction holds one future critic call until its exact returned output is reviewed or retired. */
export class GeneralImageCorrectionReviewHold {
  private held: Readonly<{ taskId: string; intentEpoch: number; sourceSha256: string; ceiling: number; outputId: string | null; candidateSha256: string | null }> | null = null;
  snapshot() { return { heldModelCalls: this.held ? 1 : 0, heldModelMicros: this.held?.ceiling ?? 0 }; }
  clear(): void { this.held = null; }
  reserve(taskId: string, intentEpoch: number, sourceSha256: string, ceiling: number): boolean {
    if (this.held || !Number.isSafeInteger(ceiling) || ceiling <= 0) return false;
    this.held = Object.freeze({ taskId, intentEpoch, sourceSha256, ceiling, outputId: null, candidateSha256: null }); return true;
  }
  bind(taskId: string, intentEpoch: number, outputId: string, candidateSha256: string): boolean {
    if (!this.held || this.held.taskId !== taskId || this.held.intentEpoch !== intentEpoch || this.held.outputId !== null) return false;
    this.held = Object.freeze({ ...this.held, outputId, candidateSha256 }); return true;
  }
  matches(request: GeneralImageModelRequest): boolean {
    const held = this.held;
    return !!held && held.outputId !== null && request.taskId === held.taskId && request.intentEpoch === held.intentEpoch && request.role === 'critic' && request.routing.route === 'expert-critic' && request.routing.reason === 'generative-review' && request.shareEvidence && request.workingReview?.outputId === held.outputId && request.qualityEvidence?.candidateSha256 === held.candidateSha256 && request.qualityEvidence?.sourceSha256 === held.sourceSha256;
  }
  consume(request: GeneralImageModelRequest, ceiling: number): number {
    if (!this.matches(request) || this.held?.ceiling !== ceiling) return 0;
    this.clear(); return ceiling;
  }
}
