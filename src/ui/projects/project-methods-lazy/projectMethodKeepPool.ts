import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';
import { measureProjectMethodTiming, startProjectMethodTiming } from '@/lib/automation/project/jobs/projectMethodTiming';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export const createProjectMethodKeepWorker = () =>
  new Worker(new URL('./projectMethodKeep.worker.ts', import.meta.url), { type: 'module' });

/** Load the worker graph during Review. A worker acquires photos only from a later explicit Keep. */
export function warmProjectMethodKeepWorker(makeWorker = createProjectMethodKeepWorker) {
  let worker: Worker | undefined;
  let expiry: number | undefined;
  const warm = () => {
    try { worker = makeWorker(); } catch { return; }
    worker.onerror = dispose;
    expiry = window.setTimeout(dispose, 30_000);
  };
  const idle = typeof window.requestIdleCallback === 'function';
  const token = idle ? window.requestIdleCallback(warm) : window.setTimeout(warm, 0);
  function dispose() {
    if (idle) window.cancelIdleCallback(token);
    else window.clearTimeout(token);
    window.clearTimeout(expiry);
    worker?.terminate();
    worker = undefined;
  }
  return {
    take() {
      const warmed = worker;
      worker = undefined;
      dispose();
      if (warmed) warmed.onerror = null;
      return warmed;
    },
    dispose,
  };
}

interface PoolCapacity {
  readonly hardwareConcurrency: number;
  readonly deviceMemory?: number;
  readonly heapLimit?: number;
  readonly heapUsed?: number;
}

export function projectMethodKeepPoolLimits(count: number, capacity: PoolCapacity) {
  const deviceBudget = capacity.deviceMemory ? capacity.deviceMemory * GiB / 4 : Infinity;
  const heapBudget = capacity.heapLimit ? capacity.heapLimit * 0.45 : Infinity;
  const headroom = capacity.heapLimit && capacity.heapUsed !== undefined
    ? Math.max(0, capacity.heapLimit - capacity.heapUsed) : undefined;
  // The larger budget requires both device capacity and measured page headroom.
  const raised = Number.isFinite(deviceBudget) && headroom !== undefined;
  const available = Math.min(deviceBudget, heapBudget, headroom === undefined ? Infinity : headroom * 0.6);
  const budget = Math.min((raised ? 1.8 : 1.2) * GiB, Number.isFinite(available) ? available : 768 * MiB);
  const workers = Math.min(count, 4, Math.max(1, Math.floor((capacity.hardwareConcurrency || 4) / 2)));
  return { workers, window: Math.min(count, 2 * workers), budget };
}

export const projectMethodKeepWorkingBytes = (pixels: number) => 48 * MiB + 36 * pixels;

function workerOrder(work: readonly (ProjectMethodKeepWork | null)[]): number[] {
  const order: number[] = [];
  const camera: number[] = [];
  const cameraBytes = projectMethodKeepWorkingBytes(12_000_000);
  const flush = () => {
    camera.sort((a, b) => work[b]!.workingBytes - work[a]!.workingBytes);
    order.push(...camera);
    camera.length = 0;
  };
  for (const [index, request] of work.entries()) {
    // Start the longest camera renders early. Small or editor-path photos keep
    // their place so a camera run cannot delay their first available result.
    if (request && request.workingBytes >= cameraBytes) camera.push(index);
    else { flush(); order.push(index); }
  }
  flush();
  return order;
}

function retainedBytes(result: ProjectMethodKeepWorkResult | null): number {
  if (!result) return 0;
  // Transferred CAS buffers stay charged through publication. Account for a copy
  // during persistence and leave space for the small graph and thumbnail.
  return 4 * MiB + 2 * [result.snapshot, result.originalSnapshot].reduce((total, snapshot) =>
    total + (snapshot?.casWrites.reduce((bytes, entry) => bytes + entry.byteLength, 0) ?? 0), 0);
}

interface ActiveWorker {
  readonly worker: Worker;
  finish?: (result: ProjectMethodKeepWorkResult | null) => void;
}

export interface ProjectMethodKeepPreparation {
  takeNext(remaining: ReadonlySet<number>): Promise<{ index: number; result: ProjectMethodKeepWorkResult | null }>;
  release(index: number): void;
  dispose(): void;
}

export function createProjectMethodKeepPool(
  work: readonly (ProjectMethodKeepWork | null)[],
  limits: { readonly workers: number; readonly window: number; readonly budget: number },
  signal?: AbortSignal,
  makeWorker = createProjectMethodKeepWorker,
  onReady?: (index: number, result: ProjectMethodKeepWorkResult) => void,
  getReviewRaster?: (request: ProjectMethodKeepWork) => Promise<ProjectMethodKeepWork['reviewRaster']>,
): ProjectMethodKeepPreparation {
  const active = new Set<ActiveWorker>();
  const pending = new Map<number, {
    result?: ProjectMethodKeepWorkResult | null;
    bytes: number;
  }>();
  const order = workerOrder(work);
  let reserved = 0;
  let next = 0;
  let stopped = false;
  let wakePublisher: (() => void) | undefined;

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
    reserved = 0;
    wakePublisher?.();
  };

  const fill = () => {
    while (!stopped && next < order.length && pending.size < limits.window) {
      const index = order[next]!;
      const request = work[index];
      if (!request) {
        pending.set(index, { result: null, bytes: 0 });
        next++;
        continue;
      }
      // A single photo can run on tight devices. A second must fit beside all
      // running workers and every bundle still held by the publisher.
      if (reserved > 0 && reserved + request.workingBytes > limits.budget) return;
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
      const finishDispatch = startProjectMethodTiming('keep.worker-dispatch', request.ordinal);
      next++;
      const entry: { bytes: number; result?: ProjectMethodKeepWorkResult | null } = { bytes: request.workingBytes };
      pending.set(index, entry);
      reserved += entry.bytes;
      const finish = (result: ProjectMethodKeepWorkResult | null) => {
        finishDispatch();
        workerSlot.finish = undefined;
        if (!stopped) {
          const bytes = retainedBytes(result);
          reserved += bytes - entry.bytes;
          entry.bytes = bytes;
          entry.result = result;
          if (result) {
            if (import.meta.env.DEV) for (const timing of result.timings ?? []) {
              const start = timing.start - performance.timeOrigin;
              if (start >= 0) performance.measure(timing.name, { start, duration: timing.duration, detail: request.ordinal });
            }
            onReady?.(index, result);
          }
        }
        wakePublisher?.();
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
      const post = (reviewRaster?: ProjectMethodKeepWork['reviewRaster']) => {
        if (stopped) return;
        try { worker.postMessage(reviewRaster ? { ...request, reviewRaster } : request); } catch { failed(); }
      };
      if (getReviewRaster) void measureProjectMethodTiming('keep.review-handoff', () => getReviewRaster(request), request.ordinal).then(post, () => post());
      else post();
    }
  };

  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  fill();

  return {
    takeNext: remaining => measureProjectMethodTiming('keep.worker-wait', async () => {
      fill();
      const first = remaining.values().next().value!;
      while (!stopped && work[first]) {
        let failed: number | undefined;
        for (const index of remaining) {
          // Open photos and other rows prepared on the editor path are ordered barriers.
          if (!work[index]) break;
          const result = pending.get(index)?.result;
          if (result) return { index, result };
          if (failed === undefined && result === null) failed = index;
        }
        // A preparation that settles without a bundle can fall back once it is first.
        if (failed === first) break;
        // An in-flight publication can still release enough memory to dispatch this photo.
        const held = [...pending.keys()].some(index => !remaining.has(index));
        if (!held && ![...active].some(slot => slot.finish)) return { index: failed ?? first, result: null };
        await new Promise<void>(done => { wakePublisher = done; });
        wakePublisher = undefined;
      }
      const result = pending.get(first)?.result ?? null;
      return { index: first, result: stopped ? null : result };
    }),
    release(index) {
      reserved -= pending.get(index)?.bytes ?? 0;
      pending.delete(index);
      fill();
      wakePublisher?.();
    },
    dispose,
  };
}
