import { decodeNoiseProfile, encodeNoiseProfile, isGrainyPhoto, measurePhotoNoise, photoNoiseWindow } from '@/lib/photoNoise';
import { photoDenoise } from '@/lib/pixelOps/photoDenoise';
import {
  blitRgba,
  decodeJpegRepairPlan,
  measurePhotoJpegRepair,
  repairPhotoJpegBlocks,
  sliceRgba,
  type PhotoJpegRepairPlan,
} from '@/lib/pixelOps/photoJpegRepair';
import { numberParam } from './wholeLayerFilterParamReaders';
import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';
import { BM3D_LOUPE_HALO_PX, PHOTO_NOISE_METHOD } from './wholeLayerFilterWorkerProtocol';

const finiteOrigin = (p: Readonly<Record<string, boolean | number | string>>, k: string): number =>
  typeof p[k] === 'number' && Number.isInteger(p[k]) && (p[k] as number) >= 0 ? (p[k] as number) : 0;

/**
 * Noise reduction and phase-locked JPEG square repair on the photo's own pixels, for the menu and
 * Ask. Runs in its own dedicated lazy worker (`photoNoiseFilter.worker.ts`) so `photoLayerFilter.worker.ts`
 * stays well within its evaluated-closure ceiling.
 */
export const PHOTO_NOISE_FILTER: WholeLayerFilterSpec = {
  process: (img, p) => {
    const rawH = numberParam(p, 'h');
    const strength = rawH / 32;
    const jpegOnly = p.jpegOnly === 1 || p.jpegOnly === true;
    const jpegMode = p.jpegMode === 1 || p.jpegMode === true;
    const ox = finiteOrigin(p, 'jpegOriginX');
    const oy = finiteOrigin(p, 'jpegOriginY');
    let source = img;
    let plan: PhotoJpegRepairPlan | null = null;
    if (strength > 0 || jpegOnly) {
      plan = p.jpegRepair === undefined ? measurePhotoJpegRepair(img) : decodeJpegRepairPlan(p.jpegRepair);
      if (plan && p.jpegSkip !== 1) source = repairPhotoJpegBlocks(img, plan, ox, oy, jpegOnly && rawH === 0 ? 1 : strength);
    }
    if (jpegOnly) return source;
    // In Ask's JPEG-artifact repair mode, lightly saved photos (strength < 0.95) skip post-deblock
    // whole-photo noise reduction so pixels outside the squares change by at most two levels.
    if (jpegMode && (!plan || plan.strength < 0.95)) return source;
    const rawNoise = typeof p.noise === 'string' ? p.noise : undefined;
    const profile = (rawNoise ? decodeNoiseProfile(rawNoise) : null) ?? measurePhotoNoise(img);
    const noise = rawNoise ?? encodeNoiseProfile(profile);
    const grainy = isGrainyPhoto(profile);
    const { patchRadius, searchRadius } = grainy || p.grainWindow === 1
      ? photoNoiseWindow(noise)
      : { patchRadius: numberParam(p, 'patchRadius'), searchRadius: numberParam(p, 'searchRadius') };
    if (jpegMode && plan?.regions) {
      const rois = plan.regions.filter(r => r.strength >= 0.95);
      const halo = Math.max(
        2 * (Math.max(1, Math.floor(patchRadius)) + Math.max(1, Math.floor(searchRadius))),
        grainy ? BM3D_LOUPE_HALO_PX : 0,
      );
      let data: Uint8ClampedArray | null = null;
      for (const { roi } of rois) {
        const ix0 = Math.max(0, roi.x0 - ox); const iy0 = Math.max(0, roi.y0 - oy);
        const ix1 = Math.min(source.width, roi.x1 - ox); const iy1 = Math.min(source.height, roi.y1 - oy);
        if (ix1 <= ix0 || iy1 <= iy0) continue;
        const rawX0 = Math.max(0, ix0 - halo); const rawY0 = Math.max(0, iy0 - halo);
        const wx0 = grainy ? rawX0 & ~1 : rawX0; const wy0 = grainy ? rawY0 & ~1 : rawY0;
        const sub = sliceRgba(source, wx0, wy0, Math.min(source.width, ix1 + halo) - wx0, Math.min(source.height, iy1 + halo) - wy0);
        const denoised = photoDenoise(sub, { patchRadius, searchRadius, strength, noise });
        data ??= new Uint8ClampedArray(source.data);
        blitRgba(data, source.width, denoised.data, sub.width, ix0, iy0, ix0 - wx0, iy0 - wy0, ix1 - ix0, iy1 - iy0);
      }
      return data ? { width: source.width, height: source.height, data } : source;
    }
    return photoDenoise(source, { patchRadius, searchRadius, strength, noise });
  },
};

export const PHOTO_NOISE_FILTERS: Readonly<Record<string, WholeLayerFilterSpec>> = {
  [PHOTO_NOISE_METHOD]: PHOTO_NOISE_FILTER,
};

/** The kernel behind a photo-noise worker request, or undefined if this worker does not own it. */
export function noiseWorkerFilterSpec(method: string): WholeLayerFilterSpec | undefined {
  return PHOTO_NOISE_FILTERS[method];
}
