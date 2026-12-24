import type { GeneralImageImageReceipt } from '@/lib/automation/generalImage/types';
import { isGeneralImageServiceFailureReason, type GeneralImageImageResponseDiagnostic, type GeneralImageServiceFailureReason } from '@/lib/automation/generalImage/errors';
/** A trusted adapter reports only fixed failure categories and dispatch certainty. */
export type ImageFailureKind = 'billing' | 'auth' | 'model-unavailable' | 'input' | 'rate' | 'content' | 'invalid' | 'unknown';
export type ImageDispatchState = 'sent' | 'notSent' | 'unknown';
/** The generic message a failure carries when its adapter gave none; it says nothing a client needs. */
export const DEFAULT_IMAGE_FAILURE_MESSAGE = 'The image service request failed.';
export class ImageServiceFailure extends Error {
  constructor(readonly kind: ImageFailureKind, readonly dispatch: ImageDispatchState, message = DEFAULT_IMAGE_FAILURE_MESSAGE, readonly diagnostic?: GeneralImageImageResponseDiagnostic, readonly reason?: GeneralImageServiceFailureReason, readonly receipt?: GeneralImageImageReceipt, readonly receipts?: readonly GeneralImageImageReceipt[]) {
    super(message); this.name = 'ImageServiceFailure';
    if (reason !== undefined && !isGeneralImageServiceFailureReason(reason)) throw new TypeError('Invalid image service failure reason.');
  }
}
export function imageFailureForStatus(status: number): ImageServiceFailure {
  const kind: ImageFailureKind = status === 402 ? 'billing' : status === 401 || status === 403 ? 'auth' : status === 404 ? 'model-unavailable' : status === 429 ? 'rate' : status === 400 || status === 413 ? 'input' : 'unknown';
  return new ImageServiceFailure(kind, 'sent');
}

// A quota code is different from a transient HTTP 429. Keep the raw response out of the error and its receipts.
const quotaRefusals = new WeakSet<ImageServiceFailure>();
export function markImageQuotaRefusal(failure: ImageServiceFailure): void { quotaRefusals.add(failure); }
export function isImageQuotaRefusal(failure: ImageServiceFailure): boolean { return quotaRefusals.has(failure); }
// The service is full for the moment; nothing of the person's is used up.
const noRoomRefusals = new WeakSet<ImageServiceFailure>();
export function markImageNoRoomRefusal(failure: ImageServiceFailure): void { noRoomRefusals.add(failure); }
export function isImageNoRoomRefusal(failure: ImageServiceFailure): boolean { return noRoomRefusals.has(failure); }
