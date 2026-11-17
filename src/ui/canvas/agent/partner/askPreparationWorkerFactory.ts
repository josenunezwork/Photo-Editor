/**
 * Isolated module-worker constructor for Ask's off-thread statistics, hashing and mask expansion.
 * Keeping construction in its own module lets unit tests import the client without
 * instantiating a browser `Worker` global.
 */
export function createAskPreparationWorker(): Worker {
  if (typeof Worker === 'undefined') {
    throw new Error('This environment has no Worker support.');
  }
  return new Worker(new URL('./askPreparation.worker.ts', import.meta.url), { type: 'module' });
}
