import WholeLayerFilterWorker from './wholeLayerFilter.worker?worker';

import { WholeLayerFilterWorkerHost, type WholeLayerFilterWorkerFactory } from './wholeLayerFilterWorkerHost';

/**
 * The single production construction site for the whole-layer filter Worker.
 *
 * Isolated in its own module for two reasons. It is the only file carrying Vite's `?worker`
 * import — the form that makes the worker a separate Rollup pass emitting into
 * `dist/worker-lazy/` and hands back a constructor rather than the worker's module graph — and
 * keeping it alone means `wholeLayerFilterWorkerHost.ts` stays importable from a unit test that
 * has no `Worker` at all.
 *
 * `?worker` rather than the raw `new Worker(new URL(…), {type:'module'})` form: `worker.format` is
 * Vite's default `iife`, so the emitted script is a classic worker, and the `?worker` helper
 * writes the correct constructor options for that format itself. Writing `{type:'module'}` by
 * hand against an `iife` build would be a runtime contradiction, and flipping the format would
 * raise the browser floor to module-worker support for no gain: this worker has no dynamic
 * imports to split out.
 */
export const createWholeLayerFilterWorker: WholeLayerFilterWorkerFactory = () => {
  if (typeof Worker === 'undefined') {
    throw new Error('This browser has no Worker support.');
  }
  return new WholeLayerFilterWorker();
};

/**
 * The host is constructed here rather than in `CanvasView` so the host class, the message
 * protocol and this constructor all land in the same first-use chunk. A cold boot that never
 * opens the Filters menu pays for none of them — the same property the whole-layer filter
 * editor-canary spec asserts for the kernels themselves.
 */
export function createWholeLayerFilterWorkerHost(): WholeLayerFilterWorkerHost {
  return new WholeLayerFilterWorkerHost(createWholeLayerFilterWorker);
}
