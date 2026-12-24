import type { GeneralImageImageRouteBlocker, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { PAID_REGIONAL_SLOT_HOLD_MICROS } from '@/lib/automation/generalImage/paidTurnCalls';
import type { GeneralImageServiceAvailability } from './generalImageServiceAvailability';

/** The reservation of one matte-registered regional call; never the full-photo headroom. */
export const REGIONAL_1K_RESERVATION_MICROS = 150_000;
export const REGIONAL_2K_RESERVATION_MICROS = 200_000;

type ImageServiceDescriptor = NonNullable<GeneralImageWorkerStatus['imageService']>;

/**
 * A Gemini execution revision without its model suffix (Nano Banana 3 adds '-nb3-vN', and its hard-mask body '-mask-vN' or
 * '-mask-remove-vN' after that), so the size patterns below read the transport. Lite ('-lite-v1') and lite-first routing ('-route-lite-first-v1') keep their suffixes: neither steps up to 2K.
 */
export function geminiTransportRevision(executionRevision: string): string {
  // String() keeps RegExp.test's coercion for a descriptor without a revision (it matches no size pattern, as before).
  return String(executionRevision).replace(/-nb3-v\d+(?:-mask(?:-remove)?-v\d+)?$/u, '');
}
/** An automatic-size Gemini recipient (may step a large regional crop up to the 2K carrier). */
export function isGeminiAutoSizeRevision(executionRevision: string): boolean {
  return /-auto-v\d+$/u.test(geminiTransportRevision(executionRevision));
}
/** A fixed-2K Gemini recipient. */
export function isGemini2KRevision(executionRevision: string): boolean {
  return /-2k-/u.test(geminiTransportRevision(executionRevision));
}

/**
 * How a regional removal tells this recipient what to change. 'zone': a picture of the mask the device sent. 'target': a
 * tagged mask the engine draws from the removal's target (the soft zone's core) when one is sent, else from that mask.
 * 'words': the place of a box-shaped mark in words and no picture; any other shape as 'zone'.
 */
export type RemovalMaskStyle = 'zone' | 'target' | 'words';
export function removalMaskStyle(service: ImageServiceDescriptor): RemovalMaskStyle {
  if (service.provider !== 'gemini') return 'zone';
  return /-nb3-v\d+-mask/u.test(String(service.executionRevision)) ? 'target' : 'words';
}

/** The per-call ceiling of one regional image call for this recipient. */
export function regionalImageCallCeilingMicros(service: ImageServiceDescriptor): number {
  const regional2K = service.provider === 'gemini' && isGemini2KRevision(service.executionRevision);
  return Math.min(service.maxCostMicrosPerCall, regional2K ? REGIONAL_2K_RESERVATION_MICROS : REGIONAL_1K_RESERVATION_MICROS);
}

/**
 * The most one regional image call to this recipient may reserve, and so what a paid control shows for it: the 2K
 * reservation when the recipient is fixed at 2K or may step a large crop up to it, the 1K reservation otherwise.
 */
export function regionalImageDisclosedHoldMicros(service: ImageServiceDescriptor): number {
  const mayReserve2K = service.provider === 'gemini'
    && (isGemini2KRevision(service.executionRevision) || isGeminiAutoSizeRevision(service.executionRevision));
  return Math.min(service.maxCostMicrosPerCall, mayReserve2K ? REGIONAL_2K_RESERVATION_MICROS : REGIONAL_1K_RESERVATION_MICROS);
}

/** What the Gemini image service must be able to reserve before it accepts a whole-photo or reference request. */
export const GEMINI_WHOLE_PHOTO_MIN_HOLD_MICROS = 1_500_000;
export const GEMINI_LITE_WHOLE_PHOTO_MIN_HOLD_MICROS = 300_000;

/**
 * The least a whole-photo call to this recipient must be able to reserve, or null when the browser does not know it
 * (another provider, or lite-first routing): the worker then decides, as it always does. A recipient whose per-call
 * ceiling is below this can run marked-area crops and never a whole photo.
 */
export function wholePhotoMinimumHoldMicros(service: ImageServiceDescriptor): number | null {
  if (service.provider !== 'gemini') return null;
  const revision = String(service.executionRevision);
  if (/-route-lite-first-v\d+/u.test(revision)) return null;
  return /-lite-v\d+/u.test(revision) ? GEMINI_LITE_WHOLE_PHOTO_MIN_HOLD_MICROS : GEMINI_WHOLE_PHOTO_MIN_HOLD_MICROS;
}
/** False when this recipient's per-call ceiling can never cover a whole-photo call. */
export function wholePhotoCallFitsServiceCeiling(service: ImageServiceDescriptor): boolean {
  const minimum = wholePhotoMinimumHoldMicros(service);
  return minimum === null || service.maxCostMicrosPerCall >= minimum;
}

/**
 * What happens to the whole photo in a request with an area. Work for an area the person marked always stops and asks
 * before the image service sees 90% of the photo or more, whatever it costs and however it is sent (`wholePhotoStop.ts`).
 * For an area the engine found, only a call that holds more than was shown asks: `asks-first` is said when that holds for
 * every call of the run, so the call must also cost more than an extra slot of the turn holds (`paidTurnCalls.ts`).
 * agy holds next to nothing, so it asks beside every area.
 */
export type WholePhotoRoute = 'never' | 'asks-first' | 'sent-without-asking';
export function wholePhotoRoute(service: ImageServiceDescriptor, engineArea = false): WholePhotoRoute {
  if (!engineArea || service.provider === 'agy') return 'asks-first';
  if (!wholePhotoCallFitsServiceCeiling(service)) return 'never';
  return service.maxCostMicrosPerCall > Math.max(regionalImageDisclosedHoldMicros(service), PAID_REGIONAL_SLOT_HOLD_MICROS) ? 'asks-first' : 'sent-without-asking';
}

/**
 * A Gemini whole-photo call holds too much for an extra slot of the turn, so only the turn's first call can be one. agy
 * holds next to nothing and would fit any slot; the same rule is said outright for it.
 */
export function wholePhotoMayTakeSlot(service: Pick<ImageServiceDescriptor, 'provider'> | null | undefined, firstFree: boolean): boolean {
  return service?.provider !== 'agy' || firstFree;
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
