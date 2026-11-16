import RecoveryResourceWorker from './recoveryResource.worker?worker';

/**
 * Isolated Vite `?worker` construction site so recovery resource compression
 * emits into `dist/worker-lazy/` and stays out of unit-test module graphs.
 */
export function createRecoveryResourceWorker(): Worker {
  if (typeof Worker === 'undefined') {
    throw new Error('This browser has no Worker support.');
  }
  return new RecoveryResourceWorker();
}
