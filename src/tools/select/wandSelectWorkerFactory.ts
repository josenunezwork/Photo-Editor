import WandSelectWorker from './wandSelect.worker?worker';

import { WandSelectWorkerHost, type WandSelectWorkerFactory } from './wandSelectWorkerHost';

/**
 * Isolated construction site for the selection Worker so Vite's `?worker`
 * Rollup entry stays out of the cold-boot graph and jsdom unit tests can import
 * `WandSelectWorkerHost` without a browser `Worker` global.
 */
export const createWandSelectWorker: WandSelectWorkerFactory = () => {
  if (typeof Worker === 'undefined') {
    throw new Error('This browser has no Worker support.');
  }
  return new WandSelectWorker();
};

export function createWandSelectWorkerHost(): WandSelectWorkerHost {
  return new WandSelectWorkerHost(createWandSelectWorker);
}
