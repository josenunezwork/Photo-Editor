import { bilateral } from '@/lib/pixelOps/bilateral';
import { clahe } from '@/lib/pixelOps/clahe';
import { dehaze } from '@/lib/pixelOps/dehaze';
import { evenLighting } from '@/lib/pixelOps/evenLighting';
import { nonLocalMeans } from '@/lib/pixelOps/nlm';
import { PHOTO_MEND_METHOD, photoBlurOf } from '@/lib/photoBlurShape';
import { mendPhoto } from '@/lib/pixelOps/photoDeblur';
import { photoDehaze } from '@/lib/pixelOps/photoDehaze';
import { photoDenoise } from '@/lib/pixelOps/photoDenoise';
import { multiScaleRetinex } from '@/lib/pixelOps/retinex';
import { numberParam } from './wholeLayerFilterParamReaders';
import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';
import { NEWER_KERNELS } from './wholeLayerFilterWorkerProtocol';

/**
 * Pure pixel kernels for the light-repair, local-contrast, noise-reduction and skin/surface-blur
 * filters. Runs inside `photoLayerFilter.worker.ts` so `wholeLayerFilter.worker.ts` stays well
 * within its evaluated-closure ceiling.
 */

/**
 * Noise reduction on the photo's own pixels, for the menu and Ask. No `workingEdge`: cleaning a reduced copy and
 * enlarging it is what made large photos blurry. The kernel is SIMD and runs in row bands, so full size is affordable.
 */
export const PHOTO_NOISE_FILTER: WholeLayerFilterSpec = {
  process: (img, p) => photoDenoise(img, {
    patchRadius: numberParam(p, 'patchRadius'),
    searchRadius: numberParam(p, 'searchRadius'),
    // The dialog's default, 32, means "as much as the noise measured in this photo".
    strength: numberParam(p, 'h') / 32,
    noise: typeof p.noise === 'string' ? p.noise : undefined,
  }),
};

export const PHOTO_LAYER_FILTERS = {
  adaptiveEqualize: {
    process: (img, p) => {
      const tiles = numberParam(p, 'tiles');
      return clahe(img, { tilesX: tiles, tilesY: tiles, clipLimit: numberParam(p, 'clipLimit') });
    },
  },
  dehazeImage: {
    process: (img, p) => dehaze(img, {
      patchRadius: numberParam(p, 'patchRadius'),
      omega: numberParam(p, 'omega'),
      smoothRadius: numberParam(p, 'smoothRadius'),
    }),
  },
  surfaceBlur: {
    // O(N·(2·4+1)²) = 81 samples/px; ~1.4e8 inner iterations at the cap.
    workingEdge: 1600,
    process: (img, p) => bilateral(img, {
      radius: numberParam(p, 'radius'),
      rangeSigma: numberParam(p, 'rangeSigma'),
    }),
  },
  denoiseImage: {
    // Saved recipes only; the menu and Ask reach `PHOTO_NOISE_FILTER` above (the host decides, see
    // `wholeLayerFilterWorkerHost.ts`). Changing this changes what a recipe saved earlier produces.
    workingEdge: 1024,
    process: (img, p) => nonLocalMeans(img, {
      patchRadius: numberParam(p, 'patchRadius'),
      searchRadius: numberParam(p, 'searchRadius'),
      h: numberParam(p, 'h'),
    }),
  },
  retinexImage: {
    process: (img, p) => multiScaleRetinex(img, {
      scales: [15, 80, 250],
      alpha: numberParam(p, 'alpha'),
      beta: numberParam(p, 'beta'),
      clip: numberParam(p, 'clip'),
    }),
  },
} satisfies Record<string, WholeLayerFilterSpec>;

export const PHOTO_LAYER_NEWER_FILTERS: Readonly<Record<string, WholeLayerFilterSpec>> = {
  [NEWER_KERNELS.dehazeImage!]: {
    process: (img, p) => photoDehaze(img, {
      patchRadius: numberParam(p, 'patchRadius'),
      omega: numberParam(p, 'omega'),
      smoothRadius: numberParam(p, 'smoothRadius'),
    }),
  },
  [NEWER_KERNELS.denoiseImage!]: PHOTO_NOISE_FILTER,
  [PHOTO_MEND_METHOD]: {
    process: (img, p) => mendPhoto(img, { clean: numberParam(p, 'clean'), blur: photoBlurOf(p), amount: Number(p.amount ?? 0), noise: typeof p.noise === 'string' ? p.noise : undefined }),
  },
  [NEWER_KERNELS.retinexImage!]: {
    // The names and ranges are those of the retinex. Its defaults, 125, 46 and 1, keep the photo's color, even the
    // light out gently without casting shades, and give back a fifth of the contrast that takes away.
    process: (img, p) => evenLighting(img, {
      strength: 1 - 0.35 ** (numberParam(p, 'beta') / 46),
      saturation: 0.5 + numberParam(p, 'alpha') / 250,
      contrast: numberParam(p, 'clip') / 5,
    }),
  },
};

/** The kernel behind a photo-repair worker request, or undefined if this worker does not own it. */
export function photoWorkerFilterSpec(method: string): WholeLayerFilterSpec | undefined {
  return PHOTO_LAYER_NEWER_FILTERS[method]
    ?? (PHOTO_LAYER_FILTERS as Record<string, WholeLayerFilterSpec | undefined>)[method];
}
