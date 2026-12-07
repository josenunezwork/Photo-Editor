import type { GeneralImageImageRouteBlocker, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageServiceAvailability } from './generalImageServiceAvailability';

/** The reservation of one matte-registered regional call; never the full-photo headroom. */
export const REGIONAL_1K_RESERVATION_MICROS = 150_000;
export const REGIONAL_2K_RESERVATION_MICROS = 200_000;

type ImageServiceDescriptor = NonNullable<GeneralImageWorkerStatus['imageService']>;

/** The per-call ceiling of one regional image call for this recipient. */
export function regionalImageCallCeilingMicros(service: ImageServiceDescriptor): number {
  const regional2K = service.provider === 'gemini' && /-2k-/u.test(service.executionRevision);
  return Math.min(service.maxCostMicrosPerCall, regional2K ? REGIONAL_2K_RESERVATION_MICROS : REGIONAL_1K_RESERVATION_MICROS);
}

export interface ImageRouteAvailabilityInput {
  /** The paired worker's admitted image service, or null when it advertises none. */
  readonly imageService: ImageServiceDescriptor | null;
  /** `generalImageServiceAvailability` for a regional call (its price ceiling is the regional ceiling). */
  readonly serviceAvailability: GeneralImageServiceAvailability;
  /** The person's consent to use the image service (a non-zero image allowance). */
  readonly imageServicesAllowed: boolean;
  /** The smaller of the task's and the assignment's unreserved image allowance, in micros. */
  readonly remainingHeadroomMicros: number;
}

/** Why one regional image call cannot be offered; null when it can. Pure: usable before any task exists. */
export function readImageRouteBlocker(input: ImageRouteAvailabilityInput): GeneralImageImageRouteBlocker | null {
  if (!input.imageServicesAllowed) return 'consent-off';
  if (!input.imageService) return 'service-unavailable';
  switch (input.serviceAvailability) {
    case 'not-opted-in': return 'consent-off';
    case 'runtime-unavailable': case 'service-unavailable': return 'service-unavailable';
    case 'provider-blocked': return 'provider-error';
    case 'call-limit': case 'allowance-exhausted': return 'no-headroom';
    case 'available': break;
  }
  return input.remainingHeadroomMicros >= regionalImageCallCeilingMicros(input.imageService) ? null : 'no-headroom';
}

/** True only when the service is available, allowed by consent, and one regional call fits the remaining headroom. */
export function readImageRouteAvailable(input: ImageRouteAvailabilityInput): boolean {
  return readImageRouteBlocker(input) === null;
}
