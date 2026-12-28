import { PHOTO_LAYER_FILTERS, photoWorkerFilterSpec } from './photoLayerFilterRegistry';
import { noiseWorkerFilterSpec, PHOTO_NOISE_FILTER } from './photoNoiseFilterRegistry';
import { CORE_WHOLE_LAYER_FILTERS, coreWorkerFilterSpec } from './wholeLayerFilterCoreRegistry';
import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';

export { PHOTO_NOISE_FILTER };
export type { WholeLayerFilterSpec };

/**
 * Combined registry of all 22 whole-layer photo actions (ordered to match
 * `WHOLE_LAYER_FILTER_CATALOG`).
 *
 * The workers themselves never import this barrel: `wholeLayerFilter.worker.ts` imports
 * `wholeLayerFilterCoreRegistry.ts` and `photoLayerFilter.worker.ts` imports
 * `photoLayerFilterRegistry.ts` so each worker evaluates only its own kernels. Tests and
 * benchmarks keep importing `WHOLE_LAYER_FILTERS` and `workerFilterSpec` from here.
 */
export const WHOLE_LAYER_FILTERS = {
  adaptiveEqualize: PHOTO_LAYER_FILTERS.adaptiveEqualize,
  dehazeImage: PHOTO_LAYER_FILTERS.dehazeImage,
  surfaceBlur: PHOTO_LAYER_FILTERS.surfaceBlur,
  pixelSortImage: CORE_WHOLE_LAYER_FILTERS.pixelSortImage,
  quantizeColors: CORE_WHOLE_LAYER_FILTERS.quantizeColors,
  ditherImage: CORE_WHOLE_LAYER_FILTERS.ditherImage,
  superpixelMosaic: CORE_WHOLE_LAYER_FILTERS.superpixelMosaic,
  lowPolyImage: CORE_WHOLE_LAYER_FILTERS.lowPolyImage,
  inkSketch: CORE_WHOLE_LAYER_FILTERS.inkSketch,
  denoiseImage: PHOTO_LAYER_FILTERS.denoiseImage,
  retinexImage: PHOTO_LAYER_FILTERS.retinexImage,
  anisotropicSmooth: CORE_WHOLE_LAYER_FILTERS.anisotropicSmooth,
  stippleImage: CORE_WHOLE_LAYER_FILTERS.stippleImage,
  oilPaintImage: CORE_WHOLE_LAYER_FILTERS.oilPaintImage,
  halftoneImage: CORE_WHOLE_LAYER_FILTERS.halftoneImage,
  cannyEdges: CORE_WHOLE_LAYER_FILTERS.cannyEdges,
  generateNormalMap: CORE_WHOLE_LAYER_FILTERS.generateNormalMap,
  tvDenoise: CORE_WHOLE_LAYER_FILTERS.tvDenoise,
  crosshatchImage: CORE_WHOLE_LAYER_FILTERS.crosshatchImage,
  medianDenoise: CORE_WHOLE_LAYER_FILTERS.medianDenoise,
  pixelArtImage: CORE_WHOLE_LAYER_FILTERS.pixelArtImage,
  equalizeImage: CORE_WHOLE_LAYER_FILTERS.equalizeImage,
} satisfies Record<string, WholeLayerFilterSpec>;

/** The kernel behind a worker request across all filter workers, or undefined for an unknown name. */
export function workerFilterSpec(method: string): WholeLayerFilterSpec | undefined {
  return noiseWorkerFilterSpec(method) ?? photoWorkerFilterSpec(method) ?? coreWorkerFilterSpec(method);
}
