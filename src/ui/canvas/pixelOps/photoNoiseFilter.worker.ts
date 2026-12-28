import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { encodeJpegRepairPlan, measurePhotoJpegRepair } from '@/lib/pixelOps/photoJpegRepair';
import { noiseWorkerFilterSpec } from './photoNoiseFilterRegistry';
import { PHOTO_NOISE_METHOD } from './wholeLayerFilterWorkerProtocol';
import { installWholeLayerFilterWorker } from './wholeLayerFilterWorkerRuntime';

/**
 * Dedicated CPU filter worker for full-size photo noise reduction and JPEG square repair
 * (`photoNoiseFilterRegistry.ts`). Shares the exact message protocol with `wholeLayerFilter.worker.ts`
 * and `photoLayerFilter.worker.ts`; the host routes `PHOTO_NOISE_METHOD` and `measure-noise` here.
 */

let filters2LoadSettled = false;

installWholeLayerFilterWorker({
  filterSpec: noiseWorkerFilterSpec,
  measureNoise: (image) => encodeNoiseProfile(measurePhotoNoise(image)),
  measureJpegRepair: (image) => encodeJpegRepairPlan(measurePhotoJpegRepair(image)),
  preloadMethod: (method) => {
    if (!filters2LoadSettled && method === PHOTO_NOISE_METHOD) {
      return loadFilters2Wasm().then(
        () => { filters2LoadSettled = true; },
        () => { filters2LoadSettled = true; },
      );
    }
    return null;
  },
});
