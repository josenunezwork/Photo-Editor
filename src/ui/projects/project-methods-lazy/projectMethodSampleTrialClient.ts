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
  return {
    checkout() {
      if (idle) {
        const worker = idle;
        idle = null;
        clearTimer();
        return worker;
      }
      const worker = create();
      if (worker) listen();
      return worker;
    },
    release(worker, reusable) {
      if (!reusable || idle) { worker.terminate(); return; }
      idle = worker;
      clearTimer();
      timer = setTimeout(dispose, idleMs);
    },
    dispose,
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
