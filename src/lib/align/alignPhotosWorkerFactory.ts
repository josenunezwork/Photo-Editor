import AlignPhotosWorker from './alignPhotos.worker?worker';

/**
 * The only file with the align-photos worker's `?worker` import, matching `multiLayerMergeWorkerFactory.ts`.
 * Keeping the import static ensures Vite emits a full auditable sourcemap.
 */
export const createAlignPhotosWorker = (): Worker => new AlignPhotosWorker();
