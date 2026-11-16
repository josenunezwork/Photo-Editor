/**
 * Isolated module-worker construction site so recovery resource compression
 * emits into `dist/worker-lazy/` and stays out of unit-test module graphs.
 */
export function createRecoveryResourceWorker(): Worker {
  if (typeof Worker === 'undefined') {
    throw new Error('This browser has no Worker support.');
  }
  return new Worker(new URL('./recoveryResource.worker.ts', import.meta.url), { type: 'module' });
}
