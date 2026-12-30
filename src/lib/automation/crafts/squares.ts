/**
 * What saving as JPEG left in a photo, taken out again: the 8 × 8 squares, the ripples beside hard edges, the color that ran
 * over them. Measured first: a photo in which no grid is found comes back as the very same object, so `result === photo` says "clean".
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { measurePhotoJpegRepair, repairPhotoJpegBlocks } from '@/lib/pixelOps/photoJpegRepair';

/** Only at the photo's own size: made smaller, the grid is gone and nothing is found. Straight RGBA as stored; what is not solid stays as it is. */
export function withoutSquares<T extends Pixels>(photo: T): T {
  const plan = measurePhotoJpegRepair(photo);
  return plan ? { ...photo, data: repairPhotoJpegBlocks(photo, plan).data as Pixels['data'] } : photo;
}
