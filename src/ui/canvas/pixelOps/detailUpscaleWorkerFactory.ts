import DetailUpscaleWorker from './detailUpscale.worker?worker';

/**
 * The only file with the detail-upscale worker's `?worker` import, matching `multiLayerMergeWorkerFactory.ts`
 * so Vite's generated wrapper never lands in an unmapped dynamic chunk.
 */
export const createDetailUpscaleWorker = (): Worker => new DetailUpscaleWorker();
