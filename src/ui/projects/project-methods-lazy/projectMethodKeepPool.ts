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
  const cores = capacity.hardwareConcurrency || 4;
  // Two cores stay with the page; never fewer workers than the old half-the-cores rule gave.
  const cpuCap = Math.max(Math.min(4, Math.floor(cores / 2)), Math.min(16, cores - 2));
  const workers = Math.min(count, Math.max(1, cpuCap));
  return { workers, window: Math.min(count, 2 * workers), budget };
}

export const projectMethodKeepWorkingBytes = (pixels: number) => 48 * MiB + 36 * pixels;

/**
 * How long one posted photo may stay unanswered. A cold worker loads its module
 * graph inside the fixed minute; ten seconds per megapixel is many times a
 * contended render. Expiry only moves that photo to the editor path.
 */
export const projectMethodKeepDeadlineMs = (workingBytes: number) =>
  60_000 + Math.ceil(Math.max(0, workingBytes - 48 * MiB) / 36 / 1_000_000 * 10_000);

/** Worker errors or expiries in a row, with no result between them, that end the pool. */
const CONSECUTIVE_FAILURE_LIMIT = 3;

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
  timer?: ReturnType<typeof setTimeout>;
  proven?: boolean;
}

export interface ProjectMethodKeepPoolStats {
  /** Workers started in place of one that errored or ran out of time. */
  readonly replacedWorkers: number;
  /** Photos whose worker errored or ran out of time; the editor path prepares them. */
  readonly fallbackPhotos: number;
  /** The pool stopped after repeated failures, so every later photo takes the editor path. */
  readonly disposedForFailures: boolean;
}

export interface ProjectMethodKeepPreparation {
  takeNext(remaining: ReadonlySet<number>): Promise<{ index: number; result: ProjectMethodKeepWorkResult | null }>;
  release(index: number): void;
  dispose(): void;
  stats(): ProjectMethodKeepPoolStats;
}

export function createProjectMethodKeepPool(
  work: readonly (ProjectMethodKeepWork | null)[],
  limits: { readonly workers: number; readonly window: number; readonly budget: number },
  signal?: AbortSignal,
  makeWorker = createProjectMethodKeepWorker,
  onReady?: (index: number, result: ProjectMethodKeepWorkResult) => void,
  getReviewRaster?: (request: ProjectMethodKeepWork) => Promise<ProjectMethodKeepWork['reviewRaster']>,
  /** Reads a folder-linked photo's File (`sourceFolder` items only); null leaves that photo on the editor path. */
  readSourceFile?: (request: ProjectMethodKeepWork) => Promise<File | null>,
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
  let consecutiveFailures = 0;
  let lostWorkers = 0;
  let replacedWorkers = 0;
  let fallbackPhotos = 0;
  let disposedForFailures = false;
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
        // After a failure, every worker still on its first photo may fail the same way.
        // Spawning past the limit would start one worker per photo when the entry point cannot load.
        const unproven = [...active].filter(candidate => candidate.finish && !candidate.proven).length;
        if (consecutiveFailures > 0 && consecutiveFailures + unproven >= CONSECUTIVE_FAILURE_LIMIT) return;
        try {
          slot = { worker: makeWorker() };
          active.add(slot);
          if (lostWorkers > replacedWorkers) replacedWorkers++;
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
      let settled = false;
      const finish = (result: ProjectMethodKeepWorkResult | null) => {
        // One photo settles once. A reply that arrives after its expiry must not
        // replace the fallback, or Keep would prepare the photo on both paths.
        if (settled) return;
        settled = true;
        clearTimeout(workerSlot.timer);
        workerSlot.timer = undefined;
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
        if (!active.has(workerSlot)) return;
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        active.delete(workerSlot);
        lostWorkers++;
        // An idle worker that dies owes no photo; the next dispatch starts another.
        if (settled || stopped) return;
        finish(null);
        fallbackPhotos++;
        // The failed photo stays on the editor path. A replacement worker serves the next
        // photo, unless failures repeat with no result between them: a worker that cannot
        // load its entry point must not trigger a spawn for every photo.
        if (++consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT) {
          disposedForFailures = true;
          dispose();
        } else fill();
      };
      workerSlot.finish = finish;
      worker.onmessage = (event: MessageEvent<ProjectMethodKeepWorkResult>) => {
        if (settled) return;
        if (event.data) {
          consecutiveFailures = 0;
          workerSlot.proven = true;
        }
        finish(event.data);
        fill();
      };
      worker.onerror = failed;
      worker.onmessageerror = failed;
      let ready = request;
      const post = (reviewRaster?: ProjectMethodKeepWork['reviewRaster']) => {
        if (stopped || settled) return;
        try { worker.postMessage(reviewRaster ? { ...ready, reviewRaster } : ready); } catch { failed(); return; }
        // The allowance covers the worker's own time, not the wait for the review raster.
        workerSlot.timer = setTimeout(failed, projectMethodKeepDeadlineMs(request.workingBytes));
      };
      const handOff = () => {
        if (getReviewRaster) void measureProjectMethodTiming('keep.review-handoff', () => getReviewRaster(request), request.ordinal).then(post, () => post());
        else post();
      };
      if (request.sourceFolder && readSourceFile) {
        // Read only when this photo is posted, so a bulk Keep never holds every folder file at once.
        void readSourceFile(request).catch(() => null).then(file => {
          if (stopped || settled) return;
          if (!file) {
            finish(null);
            fill();
            return;
          }
          ready = { ...request, sourceFile: file };
          handOff();
        });
      } else handOff();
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
    stats: () => ({ replacedWorkers, fallbackPhotos, disposedForFailures }),
  };
}
