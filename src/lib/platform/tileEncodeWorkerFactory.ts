/**
 * Isolated module-worker construction site so tile encoding emits into
 * `dist/worker-lazy/` and stays out of unit-test module graphs.
 */
export function createTileEncodeWorker(): Worker {
  if (typeof Worker === 'undefined') {
    throw new Error('This browser has no Worker support.');
  }
  return new Worker(new URL('./tileEncode.worker.ts', import.meta.url), { type: 'module' });
}
