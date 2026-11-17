import { GENERAL_IMAGE_LIMITS } from './types';
import type { GeneralImageImageVariantsBounds } from './imageVariantTypes';

/** Conservative payload bounds retain the existing task and wire ceilings before spending. */
export function imageVariantsFitBounds(input: GeneralImageImageVariantsBounds): boolean {
  const { width, height, hasMask, variants, availableCandidateSlots } = input;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || typeof hasMask !== 'boolean' || variants !== 1 && variants !== 2 && variants !== 3
    || !Number.isSafeInteger(availableCandidateSlots) || availableCandidateSlots < variants) return false;
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels) || pixels > GENERAL_IMAGE_LIMITS.maxPixels
    || pixels * (hasMask ? 2 : 1) > GENERAL_IMAGE_LIMITS.maxTotalPixels
    || (variants + 1 + (hasMask ? 1 : 0)) * pixels > GENERAL_IMAGE_LIMITS.maxTotalPixels) return false;
  const encoded = 4 * Math.ceil(pixels * 4 / 3);
  const wireLimit = 48 * 1024 * 1024;
  return (hasMask ? 2 : 1) * encoded + 65536 <= wireLimit
    && variants * (encoded + 65536) + 65536 <= wireLimit
    && (variants + 1) * (encoded + 65536) + 65536 <= wireLimit;
}
