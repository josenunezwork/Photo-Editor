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
 * True when a whole-photo call would reserve more than the turn's paid control showed, so the engine stops and asks for
 * it first. Beside a marked area the control shows the regional hold.
 */
export function wholePhotoNeedsOwnClick(service: ImageServiceDescriptor, shownHoldMicros = regionalImageDisclosedHoldMicros(service)): boolean {
  return service.maxCostMicrosPerCall > shownHoldMicros;
}
/**
 * What happens to the whole photo in a request with a marked area. `asks-first` is said only when it holds for every call
 * of the run: a later call skips that question when it fits an extra slot (a ticked reference declares one, and a later
 * turn may add one), so the whole photo must also cost more than such a slot holds (`paidTurnCalls.ts`).
 */
export type WholePhotoRoute = 'never' | 'asks-first' | 'sent-without-asking';
export function wholePhotoRoute(service: ImageServiceDescriptor): WholePhotoRoute {
  if (!wholePhotoCallFitsServiceCeiling(service)) return 'never';
  const cannotTakeAnExtraSlot = service.maxCostMicrosPerCall > PAID_REGIONAL_SLOT_HOLD_MICROS;
  return wholePhotoNeedsOwnClick(service) && cannotTakeAnExtraSlot ? 'asks-first' : 'sent-without-asking';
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
