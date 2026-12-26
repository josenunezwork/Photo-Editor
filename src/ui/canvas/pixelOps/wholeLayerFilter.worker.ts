import { loadFiltersWasm } from '@/lib/pixelOps/filtersWasm';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { coreWorkerFilterSpec } from './wholeLayerFilterCoreRegistry';
import { installWholeLayerFilterWorker } from './wholeLayerFilterWorkerRuntime';

/**
 * The whole-layer CPU filter Worker (GR1 Lane H) for the stylize, edge, palette and speckle
 * filters (`wholeLayerFilterCoreRegistry.ts`). Light-repair, local-contrast, noise-reduction and
 * surface-blur filters run in `photoLayerFilter.worker.ts` under the same protocol.
 */

const WASM_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'oilPaintImage', 'tvDenoise', 'anisotropicSmooth', 'inkSketch', 'superpixelMosaic', 'medianDenoise',
]);

const WASM2_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'cannyEdges',
]);

let filtersLoadSettled = false;
let filters2LoadSettled = false;

installWholeLayerFilterWorker({
  filterSpec: coreWorkerFilterSpec,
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
