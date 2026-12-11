import { admitWorkerMethodSampleTrial, runMethodSampleTrial, type MethodProofContext, type MethodSampleTrial,
  type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LocalMethodRunOptions, LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { SampleTrialReply, SampleTrialRequest } from './projectMethodSampleTrial.worker';

/** The slice of `Worker` the client uses; tests pass a fake. */
export interface SampleTrialWorker {
  onmessage: ((event: MessageEvent<SampleTrialReply>) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: SampleTrialRequest, transfer: Transferable[]): void;
  terminate(): void;
}
export interface SampleTrialClientOptions {
  readonly signal?: AbortSignal;
  /** One worker per trial, terminated after it (tests and callers that manage their own workers). */
  readonly createWorker?: () => SampleTrialWorker;
  /** Reuses a worker across consecutive trials; wins over `createWorker`. The page default is a warm pool. */
  readonly pool?: SampleTrialWorkerPool;
}

/** Lends out workers one trial at a time. A worker handed back as reusable may serve the next trial. */
export interface SampleTrialWorkerPool {
  checkout(): SampleTrialWorker | null;
  release(worker: SampleTrialWorker, reusable: boolean): void;
  /** Terminates the idle worker, if any; a worker out on a trial is unaffected. */
  dispose(): void;
  /**
   * Starts one worker ahead of the first trial so it skips the module load. A no-op while a worker is idle or out on a
   * trial. The started worker idles under the same `idleMs` teardown as a released one.
   */
  prewarm?(): void;
}
export interface SampleTrialWorkerPoolOptions {
  /** How long an idle worker stays warm. */
  readonly idleMs?: number;
  /** Where `pagehide` / `visibilitychange` are heard; defaults to the page's global scope. */
  readonly hideTarget?: EventTarget | null;
}

export const SAMPLE_TRIAL_WORKER_IDLE_MS = 15_000;

/**
 * Keeps at most one idle worker warm so consecutive sample trials skip the module load (~100 ms in a dev build, about
 * as long as a trial). A busy pool creates another worker; the idle one is terminated after `idleMs` or when the page
 * is hidden.
 */
export function createSampleTrialWorkerPool(create: () => SampleTrialWorker | null, options: SampleTrialWorkerPoolOptions = {}): SampleTrialWorkerPool {
  const idleMs = options.idleMs ?? SAMPLE_TRIAL_WORKER_IDLE_MS;
  let idle = null as SampleTrialWorker | null;
  let timer = null as ReturnType<typeof setTimeout> | null;
  let listening = false;
  let lent = 0;
  const clearTimer = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  const dispose = () => {
    clearTimer();
    const worker = idle;
    idle = null;
    worker?.terminate();
  };
  const onHide = (event: Event) => {
    const doc = (globalThis as { document?: { visibilityState?: string } }).document;
    if (event.type === 'pagehide' || doc?.visibilityState === 'hidden') dispose();
  };
  const listen = () => {
    if (listening) return;
    const target = options.hideTarget === undefined ? globalThis as unknown as Partial<EventTarget> : options.hideTarget;
    if (!target || typeof target.addEventListener !== 'function') return;
    listening = true;
    target.addEventListener('pagehide', onHide);
    target.addEventListener('visibilitychange', onHide);
  };
  const park = (worker: SampleTrialWorker) => {
    idle = worker;
    clearTimer();
    timer = setTimeout(dispose, idleMs);
  };
  return {
    checkout() {
      if (idle) {
        const worker = idle;
        idle = null;
        clearTimer();
        lent++;
        return worker;
      }
      const worker = create();
      if (worker) { listen(); lent++; }
      return worker;
    },
    release(worker, reusable) {
      lent = Math.max(0, lent - 1);
      if (!reusable || idle) { worker.terminate(); return; }
      park(worker);
    },
    dispose,
    prewarm() {
      if (idle || lent > 0) return;
      let worker: SampleTrialWorker | null;
      try { worker = create(); } catch { worker = null; }
      if (!worker) return;
      listen();
      park(worker);
    },
  };
}

function oneShotPool(create: () => SampleTrialWorker): SampleTrialWorkerPool {
  return { checkout: create, release: worker => worker.terminate(), dispose: () => {} };
}

function defaultWorker(): SampleTrialWorker | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./projectMethodSampleTrial.worker.ts', import.meta.url), { type: 'module' }) as unknown as SampleTrialWorker;
}
let pagePool = null as SampleTrialWorkerPool | null;
function defaultPool(): SampleTrialWorkerPool {
  return pagePool ??= createSampleTrialWorkerPool(defaultWorker);
}

interface IdleScope {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
  document?: { visibilityState?: string };
}
/** How long a prewarm waits for an idle moment before it starts the worker anyway. */
export const SAMPLE_TRIAL_PREWARM_TIMEOUT_MS = 1_000;

/**
 * Warms one sample-trial worker at the next idle moment, so the first trial on the teach screen reuses it instead of
 * paying the module load. Returns a cancel for a prewarm that has not started yet; a started worker is left to the
 * pool's idle teardown, so leaving the screen without a trial closes it after `SAMPLE_TRIAL_WORKER_IDLE_MS`.
 */
export function prewarmProjectMethodSampleTrials(pool: SampleTrialWorkerPool = defaultPool(), scope: IdleScope = globalThis as IdleScope): () => void {
  const run = () => { if (scope.document?.visibilityState !== 'hidden') pool.prewarm?.(); };
  if (typeof scope.requestIdleCallback === 'function') {
    const handle = scope.requestIdleCallback(run, { timeout: SAMPLE_TRIAL_PREWARM_TIMEOUT_MS });
    return () => scope.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(run, 0);
  return () => clearTimeout(handle);
}

/**
 * Runs one sample trial off the page. The page keeps every acceptance decision: a worker reply is admitted only after
 * `admitWorkerMethodSampleTrial` recomputes its digests. Live run options (sandbox sessions) cannot cross threads, so those
 * runs, a missing `Worker`, a failed worker and a refused reply all use the unchanged in-thread trial. Abort terminates the
 * worker and returns null without admitting anything. Only a worker whose reply was admitted goes back to the pool warm.
 */
export async function runProjectMethodSampleTrial(version: GeneralImageMethodVersion, witness: MethodSampleWitness, source: LocalMethodSource,
  parameters: MethodProofContext['parameters'] = {}, runOptions?: LocalMethodRunOptions, client: SampleTrialClientOptions = {}): Promise<MethodSampleTrial | null> {
  const { signal } = client;
  const inThread = () => runMethodSampleTrial(version, witness, source, parameters, runOptions);
  if (signal?.aborted) return null;
  if (runOptions) return inThread();
  const pool = client.pool ?? (client.createWorker ? oneShotPool(client.createWorker) : defaultPool());
  let worker: SampleTrialWorker | null;
  try { worker = pool.checkout(); } catch { worker = null; }
  if (!worker) return inThread();
  let reusable = false;
  try {
    const reply = await new Promise<SampleTrialReply | 'aborted' | 'failed'>(resolve => {
      const finish = (value: SampleTrialReply | 'aborted' | 'failed') => {
        signal?.removeEventListener('abort', onAbort);
        worker!.onmessage = worker!.onerror = worker!.onmessageerror = null;
        resolve(value);
      };
      const onAbort = () => finish('aborted');
      signal?.addEventListener('abort', onAbort, { once: true });
      worker!.onmessage = event => finish(event.data);
      worker!.onerror = event => { event.preventDefault?.(); finish('failed'); };
      worker!.onmessageerror = () => finish('failed');
      // The caller keeps reading `source`, so the worker receives its own copy of the pixels.
      const rgba = source.rgba.slice();
      try { worker!.postMessage({ version, witness, source: { ...source, rgba }, parameters }, [rgba.buffer]); }
      catch { finish('failed'); }
    });
    if (reply === 'aborted' || signal?.aborted) return null;
    if (reply === 'failed' || !reply || typeof reply !== 'object' || 'error' in reply || !('trial' in reply)) return inThread();
    if (reply.trial === null) { reusable = true; return null; }
    const admitted = await admitWorkerMethodSampleTrial(version, witness, source, parameters, reply.trial);
    if (signal?.aborted) return null;
    if (!admitted) return inThread();
    reusable = true;
    return admitted;
  } finally {
    pool.release(worker, reusable && !signal?.aborted);
  }
}
