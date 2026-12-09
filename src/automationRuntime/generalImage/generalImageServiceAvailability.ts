export type GeneralImageServiceAvailability =
  | 'available'
  | 'not-opted-in'
  | 'runtime-unavailable'
  | 'service-unavailable'
  | 'provider-blocked'
  | 'call-limit'
  | 'allowance-exhausted';

export interface GeneralImageServiceAvailabilityInput {
  readonly runtimeReady: boolean;
  readonly priceCeiling: number | null;
  readonly providerBlocked: boolean;
  readonly assignmentAllowance: number;
  readonly assignmentReserved: number;
  readonly taskAllowance: number | null;
  readonly taskImageCeilings: number;
  readonly taskImageCalls: number;
  readonly callLimit: number;
  readonly turnPaidImageCalls?: number;
  readonly turnPaidImageCallLimit?: number;
}

// Original assignment consent survives continuation; taskAllowance is only the current remainder.
export function generalImageServiceAvailability(input: GeneralImageServiceAvailabilityInput): GeneralImageServiceAvailability {
  if (input.assignmentAllowance <= 0) return 'not-opted-in';
  if (!input.runtimeReady) return 'runtime-unavailable';
  const ceiling = input.priceCeiling;
  if (ceiling === null || !Number.isSafeInteger(ceiling) || ceiling <= 0) return 'service-unavailable';
  if (input.providerBlocked) return 'provider-blocked';
  if (!(input.taskImageCalls < input.callLimit)) return 'call-limit';
  if (input.turnPaidImageCalls !== undefined && input.turnPaidImageCallLimit !== undefined
    && !(input.turnPaidImageCalls < input.turnPaidImageCallLimit)) return 'call-limit';
  if (input.taskAllowance === null || !(input.assignmentAllowance - input.assignmentReserved >= ceiling)
    || !(input.taskAllowance - input.taskImageCeilings >= ceiling)) return 'allowance-exhausted';
  return 'available';
}

const SERVICE_CONTEXT: Readonly<Record<GeneralImageServiceAvailability, string>> = {
  available: 'The image service is enabled and the existing allowance can cover another call.',
  'not-opted-in': 'The image service was not opted into for this assignment.',
  'runtime-unavailable': 'The image service cannot be called because the paired runtime is unavailable; this does not establish a geometry or editing limitation.',
  'service-unavailable': 'The paired runtime does not currently advertise an admitted image service with a valid call ceiling; this does not establish a geometry or editing limitation.',
  'provider-blocked': 'The image service remains enabled, but a provider failure blocks further calls in this assignment. Do not ask to enable it again.',
  'call-limit': 'The image service remains enabled, but this task has reached its fixed image-service call limit. Do not ask to enable it again.',
  'allowance-exhausted': 'The image service remains enabled, but the fixed assignment or current task allowance cannot cover another call. Do not ask to enable it again or increase the allowance.',
};

/** With the service available and no repair input offered, a tool preference here would contradict the planner's routing table. */
export function generalImageServiceAvailabilityFeedback(availability: GeneralImageServiceAvailability, repairInputOffered = false): string {
  const fallback = availability !== 'available' || repairInputOffered ? ' Prefer admitted local repair of an existing candidate where useful, or honestly report unmet requirements.' : '';
  return `Image-service availability: ${availability}. ${SERVICE_CONTEXT[availability]}${fallback} Do not infer unsupported geometry from an unavailable service.`;
}
