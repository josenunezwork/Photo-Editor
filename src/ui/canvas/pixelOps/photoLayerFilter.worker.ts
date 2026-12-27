import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { loadFiltersWasm } from '@/lib/pixelOps/filtersWasm';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { photoWorkerFilterSpec } from './photoLayerFilterRegistry';
import { PHOTO_MEND_METHOD } from '@/lib/photoBlurShape';
import { readPhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { PHOTO_NOISE_METHOD, type PhotoSoftnessRequest } from './wholeLayerFilterWorkerProtocol';
import { installWholeLayerFilterWorker } from './wholeLayerFilterWorkerRuntime';

/**
 * Dedicated CPU filter worker for the light-repair, local-contrast, noise-reduction and
 * surface-blur filters (`photoLayerFilterRegistry.ts`). Shares the exact message protocol with
 * `wholeLayerFilter.worker.ts`; the host routes each job by method name.
 */

const WASM_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'retinexImage', 'denoiseImage', 'surfaceBlur', 'adaptiveEqualize',
]);

const WASM2_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'dehazeImage', PHOTO_NOISE_METHOD, PHOTO_MEND_METHOD,
]);

let filtersLoadSettled = false;
let filters2LoadSettled = false;

installWholeLayerFilterWorker({
  filterSpec: photoWorkerFilterSpec,
  measureNoise: (image) => encodeNoiseProfile(measurePhotoNoise(image)),
  preloadMethod: (method) => {
    if (!filtersLoadSettled && WASM_PRELOAD_METHODS.has(method)) {
      return loadFiltersWasm().then(
        () => { filtersLoadSettled = true; },
        () => { filtersLoadSettled = true; },
      );
    }
    if (!filters2LoadSettled && WASM2_PRELOAD_METHODS.has(method)) {
      return loadFilters2Wasm().then(
        () => { filters2LoadSettled = true; },
        () => { filters2LoadSettled = true; },
      );
    }
    return null;
  },
  // Ask's question before it sharpens (`photoSharpnessParts.ts`): the page asks once and ends the worker.
  answer: (message) => {
    const { kind, strongest, spread } = (message ?? {}) as Partial<PhotoSoftnessRequest>;
    if (kind !== 'read-softness' || !strongest || !spread) return false;
    void loadFilters2Wasm().then(() => { postMessage(readPhotoSoftness(strongest, spread)); });
    return true;
  },
});
