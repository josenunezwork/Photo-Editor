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
  readonly createWorker?: () => SampleTrialWorker;
}

function defaultWorker(): SampleTrialWorker | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./projectMethodSampleTrial.worker.ts', import.meta.url), { type: 'module' }) as unknown as SampleTrialWorker;
}

/**
 * Runs one sample trial off the page. The page keeps every acceptance decision: a worker reply is admitted only after
 * `admitWorkerMethodSampleTrial` recomputes its digests. Live run options (sandbox sessions) cannot cross threads, so those
 * runs, a missing `Worker`, a failed worker and a refused reply all use the unchanged in-thread trial. Abort terminates the
 * worker and returns null without admitting anything.
 */
export async function runProjectMethodSampleTrial(version: GeneralImageMethodVersion, witness: MethodSampleWitness, source: LocalMethodSource,
  parameters: MethodProofContext['parameters'] = {}, runOptions?: LocalMethodRunOptions, client: SampleTrialClientOptions = {}): Promise<MethodSampleTrial | null> {
  const { signal } = client;
  const inThread = () => runMethodSampleTrial(version, witness, source, parameters, runOptions);
  if (signal?.aborted) return null;
  if (runOptions) return inThread();
  let worker: SampleTrialWorker | null;
  try { worker = client.createWorker ? client.createWorker() : defaultWorker(); } catch { worker = null; }
  if (!worker) return inThread();
  const reply = await new Promise<SampleTrialReply | 'aborted'>(resolve => {
    const finish = (value: SampleTrialReply | 'aborted') => {
      signal?.removeEventListener('abort', onAbort);
      worker!.onmessage = worker!.onerror = worker!.onmessageerror = null;
      worker!.terminate();
      resolve(value);
    };
    const onAbort = () => finish('aborted');
    signal?.addEventListener('abort', onAbort, { once: true });
    worker!.onmessage = event => finish(event.data);
    worker!.onerror = event => { event.preventDefault?.(); finish({ error: true }); };
    worker!.onmessageerror = () => finish({ error: true });
    // The caller keeps reading `source`, so the worker receives its own copy of the pixels.
    const rgba = source.rgba.slice();
    try { worker!.postMessage({ version, witness, source: { ...source, rgba }, parameters }, [rgba.buffer]); }
    catch { finish({ error: true }); }
  });
  if (reply === 'aborted' || signal?.aborted) return null;
  if (!reply || typeof reply !== 'object' || 'error' in reply || !('trial' in reply)) return inThread();
  if (reply.trial === null) return null;
  const admitted = await admitWorkerMethodSampleTrial(version, witness, source, parameters, reply.trial);
  if (signal?.aborted) return null;
  return admitted ?? inThread();
}
