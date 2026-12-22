import QuickSelectWorker from './quickSelect.worker?worker';

export function spawnQuickSelectWorker(): Worker {
  return new QuickSelectWorker();
}
