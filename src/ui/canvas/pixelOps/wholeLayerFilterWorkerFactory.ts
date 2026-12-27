import PhotoLayerFilterWorker from './photoLayerFilter.worker?worker';
import PhotoNoiseFilterWorker from './photoNoiseFilter.worker?worker';
import WholeLayerFilterWorker from './wholeLayerFilter.worker?worker';

import { WholeLayerFilterWorkerHost, type WholeLayerFilterWorkerFactory, type WholeLayerFilterWorkerHostOptions } from './wholeLayerFilterWorkerHost';

/**
 * The single production construction site for the whole-layer CPU filter Workers
 * (`wholeLayerFilter.worker.ts` and `photoLayerFilter.worker.ts`).
 *
 * Isolated in its own module for two reasons. It is the only file carrying Vite's `?worker`
 * imports — the form that makes each worker a separate Rollup pass emitting into
 * `dist/worker-lazy/` and hands back a constructor rather than the worker's module graph — and
 * keeping it alone means `wholeLayerFilterWorkerHost.ts` stays importable from a unit test that
 * has no `Worker` at all.
 *
 * `?worker` rather than the raw `new Worker(new URL(…), {type:'module'})` form: `worker.format` is
 * Vite's default `iife`, so each emitted script is a classic worker, and the `?worker` helper
 * writes the correct constructor options for that format itself.
 */
export const createWholeLayerFilterWorker: WholeLayerFilterWorkerFactory = (kind = 'whole') => {
  if (typeof Worker === 'undefined') {
    throw new Error('This browser has no Worker support.');
  }
  if (kind === 'noise') return new PhotoNoiseFilterWorker();
  return kind === 'photo' ? new PhotoLayerFilterWorker() : new WholeLayerFilterWorker();
};

/**
 * The host is constructed here rather than in `CanvasView` so the host class, the message
 * protocol and this constructor all land in the same first-use chunk. A cold boot that never
 * opens the Filters menu pays for none of them — the same property the whole-layer filter
 * editor-canary spec asserts for the kernels themselves.
 */
export function createWholeLayerFilterWorkerHost(options?: WholeLayerFilterWorkerHostOptions): WholeLayerFilterWorkerHost {
  return new WholeLayerFilterWorkerHost(createWholeLayerFilterWorker, options);
}
