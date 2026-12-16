import MultiLayerMergeWorker from './multiLayerMerge.worker?worker';

/**
 * The only file with the merge worker's `?worker` import, as in `wholeLayerFilterWorkerFactory.ts`. The import must stay
 * static: Vite's generated wrapper has no source of its own, so loading it directly with `import()` would ship a file
 * whose sourcemap is empty, which the bundle check cannot audit.
 */
export const createMultiLayerMergeWorker = (): Worker => new MultiLayerMergeWorker();
