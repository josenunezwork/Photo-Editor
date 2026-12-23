import { isWholePhotoEngineRegionCoverage } from '@/lib/automation/generalImage/editScope';
import { outgoingPhotoShare, sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import {
  GENERAL_IMAGE_MARKED_PHOTO_FEATURE, GENERAL_IMAGE_MARKED_PHOTO_HEADER, GENERAL_IMAGE_PASTE_ZONE_FEATURE, GENERAL_IMAGE_PASTE_ZONE_HEADER,
  GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE, GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER, type GeneralImagePixels, type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';

/** What this worker can do with an image request; a page sends the matching field only to a worker that says so. */
export const IMAGE_REQUEST_FEATURE_HEADERS = [
  [GENERAL_IMAGE_PASTE_ZONE_HEADER, GENERAL_IMAGE_PASTE_ZONE_FEATURE], [GENERAL_IMAGE_MARKED_PHOTO_HEADER, GENERAL_IMAGE_MARKED_PHOTO_FEATURE],
  [GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER, GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE],
] as const;

/**
 * The person agreed, or was not asked, for the window their page planned. A mask this worker changed since then may need a
 * wider one: true when the call would now show nearly the whole photo, and the worker must refuse it, unsent.
 */
export function showsMoreThanAsked(asked: GeneralImageServiceRequest, outbound: GeneralImageServiceRequest, askedMask: GeneralImagePixels | null | undefined): boolean {
  return asked.markedPhotoShare !== undefined && outbound.mask?.rgbaBase64 !== askedMask?.rgbaBase64
    && isWholePhotoEngineRegionCoverage(outgoingPhotoShare(outbound)) && !isWholePhotoEngineRegionCoverage(sentPhotoShare(asked, asked.markedPhotoShare));
}
