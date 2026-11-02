import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALIFICATION_LIMITS } from '@/lib/automation/generalImage/methodQualification';

/** A paid one-off image edit must fit its first expert review inside the existing task and assignment ceilings. */
export function canAffordGeneralImageGenerativeReview(input: Readonly<{
  sharePreviews: boolean; manual: boolean; modelCalls: number; expertCalls: number; expertCeiling: number | undefined;
  assignmentReserved: number; assignmentAllowance: number; taskReserved: number; taskAllowance: number;
}>): boolean {
  if (!input.sharePreviews || input.manual) return true;
  return input.expertCeiling !== undefined && Number.isSafeInteger(input.expertCeiling) && input.expertCeiling > 0
    && input.modelCalls < GENERAL_IMAGE_LIMITS.maxModelCalls && input.expertCalls < GENERAL_IMAGE_QUALIFICATION_LIMITS.expertCallsPerTask
    && input.assignmentReserved + input.expertCeiling <= input.assignmentAllowance && input.taskReserved + input.expertCeiling <= input.taskAllowance;
}
export const GENERAL_IMAGE_GENERATIVE_REVIEW_COPY = {
  reviewUnavailable: 'The paired worker cannot provide expert review for this result. The candidate remains available for manual review.',
  peerUnavailable: 'The paired worker cannot provide expert review for this image edit. No image-service request was sent.',
  unavailable: 'The image edit needs expert review, but its full review allowance or review slot is unavailable. No image-service request was sent.',
} as const;
