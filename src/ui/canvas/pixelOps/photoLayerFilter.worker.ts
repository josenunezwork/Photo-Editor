import { loadFiltersWasm } from '@/lib/pixelOps/filtersWasm';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { photoWorkerFilterSpec } from './photoLayerFilterRegistry';
import { installWholeLayerFilterWorker } from './wholeLayerFilterWorkerRuntime';

/**
 * Dedicated CPU filter worker for the light-repair, local-contrast, legacy recipe denoise and
 * surface-blur filters (`photoLayerFilterRegistry.ts`). Full-size photo noise reduction and JPEG
 * repair run in `photoNoiseFilter.worker.ts` under the same message protocol.
 */

const WASM_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'retinexImage', 'denoiseImage', 'surfaceBlur', 'adaptiveEqualize',
]);

const WASM2_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'dehazeImage',
]);

let filtersLoadSettled = false;
let filters2LoadSettled = false;

installWholeLayerFilterWorker({
  filterSpec: photoWorkerFilterSpec,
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
});
