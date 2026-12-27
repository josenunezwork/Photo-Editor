import { photoDenoise } from '@/lib/pixelOps/photoDenoise';
import { decodeJpegRepairPlan, measurePhotoJpegRepair, repairPhotoJpegBlocks } from '@/lib/pixelOps/photoJpegRepair';
import { numberParam } from './wholeLayerFilterParamReaders';
import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';
import { PHOTO_NOISE_METHOD } from './wholeLayerFilterWorkerProtocol';

/**
 * Noise reduction and phase-locked JPEG square repair on the photo's own pixels, for the menu and
 * Ask. Runs in its own dedicated lazy worker (`photoNoiseFilter.worker.ts`) so `photoLayerFilter.worker.ts`
 * stays well within its evaluated-closure ceiling.
 */
export const PHOTO_NOISE_FILTER: WholeLayerFilterSpec = {
  process: (img, p) => {
    const strength = numberParam(p, 'h') / 32;
    const jpegOnly = p.jpegOnly === 1 || p.jpegOnly === true;
    let source = img;
    if (strength > 0 || jpegOnly) {
      const plan = p.jpegRepair === undefined
        ? measurePhotoJpegRepair(img)
        : decodeJpegRepairPlan(p.jpegRepair);
      if (plan) {
        source = repairPhotoJpegBlocks(img, plan);
      }
    }
    if (jpegOnly) return source;
    return photoDenoise(source, {
      patchRadius: numberParam(p, 'patchRadius'),
      searchRadius: numberParam(p, 'searchRadius'),
      // The dialog's default, 32, means "as much as the noise measured in this photo".
      strength,
      noise: typeof p.noise === 'string' ? p.noise : undefined,
    });
  },
};

export const PHOTO_NOISE_FILTERS: Readonly<Record<string, WholeLayerFilterSpec>> = {
  [PHOTO_NOISE_METHOD]: PHOTO_NOISE_FILTER,
};

/** The kernel behind a photo-noise worker request, or undefined if this worker does not own it. */
export function noiseWorkerFilterSpec(method: string): WholeLayerFilterSpec | undefined {
  return PHOTO_NOISE_FILTERS[method];
}
