// A repeating timer for the coordinator's lease heartbeat (`AutomationJobHeartbeatTimer`) that keeps time while
// the window is hidden: the ticks come from a worker, whose timers a hidden page does not slow. Where the worker
// cannot start, it falls back to the page's `setInterval` and says so through `onFallback`.
import type { AutomationJobHeartbeatTimer } from '@/lib/automation/project/jobs/coordinator';

export interface SteadyTimerWorker {
  postMessage(message: { type: 'start'; id: number; ms: number } | { type: 'stop'; id: number }): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<{ id: number }>) => void) | null;
  addEventListener(type: 'error', listener: () => void): void;
}

type Handle = { readonly id: number; fallback: ReturnType<typeof setInterval> | null };

function pageWorker(): SteadyTimerWorker {
  return new Worker(new URL('./steadyTimer.worker.ts', import.meta.url), { type: 'module' }) as unknown as SteadyTimerWorker;
}

export function createSteadyTimer(
  makeWorker: () => SteadyTimerWorker = pageWorker,
  onFallback?: (error: unknown) => void,
): AutomationJobHeartbeatTimer {
  let worker = null as SteadyTimerWorker | null;
  // Once the worker has failed, later runs use the page timer without trying (and reporting) again.
  let failed = false;
  let nextId = 1;
  const ticks = new Map<number, { readonly tick: () => void; readonly ms: number; readonly handle: Handle }>();
  const fallBack = (error: unknown): void => {
    failed = true;
    worker?.terminate();
    worker = null;
    for (const { tick, ms, handle } of ticks.values()) handle.fallback ??= setInterval(tick, ms);
    try { onFallback?.(error); } catch { /* A report only; the ticks already run on the page timer. */ }
  };
  const startWorker = (): SteadyTimerWorker | null => {
    if (worker || failed) return worker;
    let started: SteadyTimerWorker;
    try {
      started = makeWorker();
    } catch (error) {
      fallBack(error);
      return null;
    }
    started.onmessage = (event) => ticks.get(event.data.id)?.tick();
    started.addEventListener('error', () => { if (worker === started) fallBack(new Error('The timer worker stopped.')); });
    worker = started;
    return started;
  };
  return {
    set(tick, ms) {
      const handle: Handle = { id: nextId++, fallback: null };
      ticks.set(handle.id, { tick, ms, handle });
      const running = startWorker();
      if (running) running.postMessage({ type: 'start', id: handle.id, ms });
      else handle.fallback ??= setInterval(tick, ms);
      return handle;
    },
    clear(value) {
      const handle = value as Handle;
      if (!ticks.delete(handle.id)) return;
      if (handle.fallback !== null) clearInterval(handle.fallback);
      worker?.postMessage({ type: 'stop', id: handle.id });
      if (ticks.size === 0) {
        worker?.terminate();
        worker = null;
      }
    },
  };
}
