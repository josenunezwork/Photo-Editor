import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

interface PoolCapacity {
  readonly hardwareConcurrency: number;
  readonly deviceMemory?: number;
  readonly heapLimit?: number;
}

export function projectMethodKeepPoolLimits(count: number, maxPixels: number, capacity: PoolCapacity) {
  const deviceBudget = capacity.deviceMemory ? capacity.deviceMemory * GiB / 4 : Infinity;
  const heapBudget = capacity.heapLimit ? capacity.heapLimit * 0.45 : Infinity;
  const available = Math.min(deviceBudget, heapBudget);
  const budget = Math.min(1.2 * GiB, Number.isFinite(available) ? available : 768 * MiB);
  // Reserve a whole working set for each ordinal in the window, including one waiting to publish.
  const slots = Math.max(1, Math.floor(budget / (48 * MiB + 36 * maxPixels)));
  const workers = Math.min(count, 4, Math.max(1, Math.floor((capacity.hardwareConcurrency || 4) / 2)), slots);
  return { workers, window: Math.min(count, 2 * workers, slots) };
}

interface ActiveWorker {
  readonly worker: Worker;
  finish?: (result: ProjectMethodKeepWorkResult | null) => void;
}

export interface ProjectMethodKeepPreparation {
  take(index: number): Promise<ProjectMethodKeepWorkResult | null>;
  dispose(): void;
}

export function createProjectMethodKeepPool(
  work: readonly (ProjectMethodKeepWork | null)[],
  limits: { readonly workers: number; readonly window: number },
  signal?: AbortSignal,
  makeWorker = () => new Worker(new URL('./projectMethodKeep.worker.ts', import.meta.url), { type: 'module' }),
): ProjectMethodKeepPreparation {
  const active = new Set<ActiveWorker>();
  const pending = new Map<number, Promise<ProjectMethodKeepWorkResult | null>>();
  let next = 0;
  let lastTaken: number | undefined;
  let stopped = false;

  const dispose = () => {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener('abort', dispose);
    for (const slot of active) {
      slot.worker.terminate();
      slot.finish?.(null);
    }
    active.clear();
    pending.clear();
  };

  const fill = () => {
    while (!stopped && next < work.length && pending.size < limits.window) {
      const request = work[next];
      if (!request) {
        pending.set(next++, Promise.resolve(null));
        continue;
      }
      let slot = [...active].find(candidate => !candidate.finish);
      if (!slot) {
        if (active.size >= limits.workers) return;
        try {
          slot = { worker: makeWorker() };
          active.add(slot);
        } catch {
          dispose();
          return;
        }
      }
      const workerSlot = slot;
      const { worker } = workerSlot;
      pending.set(next++, new Promise(resolve => {
        const finish = (result: ProjectMethodKeepWorkResult | null) => {
          workerSlot.finish = undefined;
          resolve(result);
        };
        const failed = () => {
          worker.terminate();
          active.delete(workerSlot);
          finish(null);
          // A worker that cannot load its entry point must not trigger a spawn for every photo.
          dispose();
        };
        workerSlot.finish = finish;
        worker.onmessage = (event: MessageEvent<ProjectMethodKeepWorkResult>) => {
          finish(event.data);
          fill();
        };
        worker.onerror = failed;
        worker.onmessageerror = failed;
        try { worker.postMessage(request); } catch { failed(); }
      }));
    }
  };

  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  fill();

  return {
    async take(index) {
      // The caller holds the preceding bundle through commit, so keep it in the window until this call.
      if (lastTaken !== undefined) pending.delete(lastTaken);
      lastTaken = index;
      fill();
      const result = await pending.get(index) ?? null;
      return stopped ? null : result;
    },
    dispose,
  };
}
