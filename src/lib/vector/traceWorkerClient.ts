import type { VectorContent } from '@/model/VectorContent';

import {
  preparePictureForTrace,
  tracePreparedPicture,
  type PreparedTracePicture,
} from './tracePicture';
import {
  TRACE_MAX_WORKING_PIXELS,
  TraceCancelledError,
  type TraceOptions,
  type TracePictureAnalysis,
  type TraceResult,
} from './traceTypes';
import type { TraceWorkerRequest, TraceWorkerResponse } from './traceShapes.worker';

export interface TraceWorkerSession {
  /** Prepares the picture once off the main thread and returns its auto-detected starting point. */
  prepare(
    rgba: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    options?: Readonly<{
      signal?: AbortSignal;
      maxWorkingPixels?: number;
    }>,
  ): Promise<TracePictureAnalysis>;
  /** Traces the prepared picture with the given settings; aborting interrupts work immediately. */
  trace(
    options: TraceOptions,
    control?: Readonly<{
      signal?: AbortSignal;
      onProgress?: (progress: number) => void;
      previewMaxPixels?: number;
    }>,
  ): Promise<TraceResult>;
  /** Rasterizes a traced solid-fill vector layer off the main thread (`null` if OffscreenCanvas is unavailable). */
  rasterize(
    content: VectorContent,
    width: number,
    height: number,
    originX: number,
    originY: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null>;
  /** Terminates the worker and frees all cached buffers. */
  dispose(): void;
}

interface CachedSource {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly maxWorkingPixels: number;
  analysis: TracePictureAnalysis | null;
}

function markCancelledJob(view: Int32Array, jobId: number): void {
  let prev = Atomics.load(view, 0);
  while (jobId > prev) {
    const exchanged = Atomics.compareExchange(view, 0, prev, jobId);
    if (exchanged === prev) return;
    prev = exchanged;
  }
}

function createSharedCancelToken(): { readonly buffer: SharedArrayBuffer; readonly view: Int32Array } | null {
  if (
    typeof SharedArrayBuffer === 'undefined'
    || typeof Atomics === 'undefined'
    || (typeof globalThis.crossOriginIsolated === 'boolean' && !globalThis.crossOriginIsolated)
  ) {
    return null;
  }
  try {
    const buffer = new SharedArrayBuffer(4);
    return { buffer, view: new Int32Array(buffer) };
  } catch {
    return null;
  }
}

function spawnTraceWorker(): {
  readonly worker: Worker;
  readonly cancelView: Int32Array | null;
} | null {
  if (typeof Worker === 'undefined') return null;
  try {
    const worker = new Worker(new URL('./traceShapes.worker.ts', import.meta.url), { type: 'module' });
    const shared = createSharedCancelToken();
    if (shared) {
      try {
        worker.postMessage({ type: 'initCancelBuffer', buffer: shared.buffer } satisfies TraceWorkerRequest);
        return { worker, cancelView: shared.view };
      } catch {
        return { worker, cancelView: null };
      }
    }
    return { worker, cancelView: null };
  } catch {
    return null;
  }
}

/**
 * Owns one dedicated Web Worker for an open Turn into Shapes sheet so inspecting, tracing, and
 * rasterizing a 24 MP photo never freezes the window and Cancel interrupts in-flight work
 * immediately (via atomic shared memory when cross-origin isolated, or instant worker termination
 * and automatic re-hydration otherwise).
 */
export function createTraceWorkerSession(): TraceWorkerSession {
  let worker: Worker | null = null;
  let cancelView: Int32Array | null = null;
  let workerHydrated = false;
  let nextJobId = 1;
  let cachedSource: CachedSource | null = null;
  let fallbackPrepared: PreparedTracePicture | null = null;

  const terminateWorker = () => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    cancelView = null;
    workerHydrated = false;
  };

  const ensureWorker = (): Worker | null => {
    if (worker) return worker;
    const spawned = spawnTraceWorker();
    if (!spawned) return null;
    worker = spawned.worker;
    cancelView = spawned.cancelView;
    workerHydrated = false;
    return worker;
  };

  const sendPrepare = (
    activeWorker: Worker,
    source: CachedSource,
    signal?: AbortSignal,
  ): Promise<TracePictureAnalysis> => {
    if (signal?.aborted) return Promise.reject(new TraceCancelledError());
    const jobId = nextJobId++;
    return new Promise<TracePictureAnalysis>((resolve, reject) => {
      let settled = false;
      const finish = () => {
        if (settled) return false;
        settled = true;
        activeWorker.removeEventListener('message', onMessage);
        activeWorker.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
        return true;
      };
      const onAbort = () => {
        if (!finish()) return;
        if (cancelView) {
          markCancelledJob(cancelView, jobId);
        } else {
          terminateWorker();
        }
        reject(new TraceCancelledError());
      };
      const onMessage = (event: MessageEvent<TraceWorkerResponse>) => {
        const data = event.data;
        if (!data || data.jobId !== jobId) return;
        if (!finish()) return;
        if (data.type === 'prepared') {
          workerHydrated = true;
          source.analysis = data.analysis;
          resolve(data.analysis);
        } else if (data.type === 'cancelled') {
          reject(new TraceCancelledError());
        } else {
          reject(new Error(data.type === 'error' ? data.message : 'Unexpected worker reply.'));
        }
      };
      const onError = (err: ErrorEvent) => {
        if (!finish()) return;
        terminateWorker();
        reject(new Error(err.message || 'Trace worker failed.'));
      };

      activeWorker.addEventListener('message', onMessage);
      activeWorker.addEventListener('error', onError);
      signal?.addEventListener('abort', onAbort, { once: true });

      // Transfer a copy so `cachedSource.rgba` stays intact for instant re-hydration after hard cancellation.
      const copy = new Uint8ClampedArray(source.rgba);
      const rgbaBuffer = copy.buffer;
      const request: TraceWorkerRequest = {
        type: 'prepare',
        jobId,
        width: source.width,
        height: source.height,
        rgbaBuffer,
        maxWorkingPixels: source.maxWorkingPixels,
        ...(source.analysis ? { cachedAnalysis: source.analysis } : {}),
      };
      activeWorker.postMessage(request, [rgbaBuffer]);
    });
  };

  return {
    prepare(rgba, width, height, options) {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(new TraceCancelledError());

      const maxWorkingPixels = options?.maxWorkingPixels ?? TRACE_MAX_WORKING_PIXELS;
      const source: CachedSource = {
        rgba: new Uint8ClampedArray(rgba),
        width,
        height,
        maxWorkingPixels,
        analysis: null,
      };
      cachedSource = source;
      workerHydrated = false;

      const activeWorker = ensureWorker();
      if (!activeWorker) {
        return new Promise<TracePictureAnalysis>((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            if (signal?.aborted) {
              reject(new TraceCancelledError());
              return;
            }
            try {
              fallbackPrepared = preparePictureForTrace(source.rgba, width, height, maxWorkingPixels);
              source.analysis = fallbackPrepared.analysis;
              resolve(fallbackPrepared.analysis);
            } catch (error) {
              reject(error);
            }
          }, 0);
          signal?.addEventListener('abort', () => {
            globalThis.clearTimeout(timer);
            reject(new TraceCancelledError());
          }, { once: true });
        });
      }

      return sendPrepare(activeWorker, source, signal);
    },

    async trace(options, control) {
      const signal = control?.signal;
      if (signal?.aborted) throw new TraceCancelledError();

      if (!cachedSource) {
        throw new Error('Picture is not prepared yet.');
      }

      const activeWorker = ensureWorker();
      if (!activeWorker) {
        if (!fallbackPrepared) {
          fallbackPrepared = preparePictureForTrace(
            cachedSource.rgba,
            cachedSource.width,
            cachedSource.height,
            cachedSource.maxWorkingPixels,
            cachedSource.analysis ?? undefined,
          );
        }
        const prepared = fallbackPrepared;
        return new Promise<TraceResult>((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            if (signal?.aborted) {
              reject(new TraceCancelledError());
              return;
            }
            try {
              resolve(tracePreparedPicture(prepared, options, { signal, onProgress: control?.onProgress }));
            } catch (error) {
              reject(error);
            }
          }, 0);
          signal?.addEventListener('abort', () => {
            globalThis.clearTimeout(timer);
            reject(new TraceCancelledError());
          }, { once: true });
        });
      }

      if (!workerHydrated) {
        await sendPrepare(activeWorker, cachedSource, signal);
        if (signal?.aborted || worker !== activeWorker) throw new TraceCancelledError();
      }

      const jobId = nextJobId++;
      return new Promise<TraceResult>((resolve, reject) => {
        let settled = false;
        const finish = () => {
          if (settled) return false;
          settled = true;
          activeWorker.removeEventListener('message', onMessage);
          activeWorker.removeEventListener('error', onError);
          signal?.removeEventListener('abort', onAbort);
          return true;
        };
        const onAbort = () => {
          if (!finish()) return;
          // Interrupt running worker immediately: atomic shared flag when available (keeps warm
          // prepared buffers), otherwise hard worker termination so no stale job ever queues.
          if (cancelView) {
            markCancelledJob(cancelView, jobId);
          } else {
            terminateWorker();
          }
          reject(new TraceCancelledError());
        };
        const onMessage = (event: MessageEvent<TraceWorkerResponse>) => {
          const data = event.data;
          if (!data || data.jobId !== jobId) return;
          if (data.type === 'progress') {
            control?.onProgress?.(data.progress);
            return;
          }
          if (!finish()) return;
          if (data.type === 'traced') resolve(data.result);
          else if (data.type === 'cancelled') reject(new TraceCancelledError());
          else reject(new Error(data.type === 'error' ? data.message : 'Unexpected worker reply.'));
        };
        const onError = (err: ErrorEvent) => {
          if (!finish()) return;
          terminateWorker();
          reject(new Error(err.message || 'Trace worker failed.'));
        };

        activeWorker.addEventListener('message', onMessage);
        activeWorker.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });

        const request: TraceWorkerRequest = {
          type: 'trace',
          jobId,
          options,
          previewMaxPixels: control?.previewMaxPixels,
        };
        activeWorker.postMessage(request);
      });
    },

    rasterize(content, width, height, originX, originY, signal) {
      if (signal?.aborted) return Promise.reject(new TraceCancelledError());
      const activeWorker = ensureWorker();
      if (!activeWorker) return Promise.resolve(null);

      const jobId = nextJobId++;
      return new Promise<Uint8Array | null>((resolve, reject) => {
        let settled = false;
        const finish = () => {
          if (settled) return false;
          settled = true;
          activeWorker.removeEventListener('message', onMessage);
          activeWorker.removeEventListener('error', onError);
          signal?.removeEventListener('abort', onAbort);
          return true;
        };
        const onAbort = () => {
          if (!finish()) return;
          if (cancelView) {
            markCancelledJob(cancelView, jobId);
          } else {
            terminateWorker();
          }
          reject(new TraceCancelledError());
        };
        const onMessage = (event: MessageEvent<TraceWorkerResponse>) => {
          const data = event.data;
          if (!data || data.jobId !== jobId) return;
          if (!finish()) return;
          if (data.type === 'rasterized') resolve(new Uint8Array(data.rgbaBuffer));
          else if (data.type === 'rasterizeUnavailable') resolve(null);
          else if (data.type === 'cancelled') reject(new TraceCancelledError());
          else reject(new Error(data.type === 'error' ? data.message : 'Could not rasterize vector layer.'));
        };
        const onError = (err: ErrorEvent) => {
          if (!finish()) return;
          terminateWorker();
          reject(new Error(err.message || 'Trace worker failed.'));
        };

        activeWorker.addEventListener('message', onMessage);
        activeWorker.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });

        const request: TraceWorkerRequest = {
          type: 'rasterize',
          jobId,
          content,
          width,
          height,
          originX,
          originY,
        };
        activeWorker.postMessage(request);
      });
    },

    dispose() {
      terminateWorker();
      cachedSource = null;
      fallbackPrepared = null;
    },
  };
}

/**
 * Spawns one short-lived worker to rasterize a sequence of traced vector layers off the main thread
 * (used by non-blocking Redo on large documents after the Turn into Shapes dialog has closed).
 */
export function createVectorRasterWorker(): {
  rasterize: TraceWorkerSession['rasterize'];
  dispose: () => void;
} {
  const session = createTraceWorkerSession();
  return {
    rasterize: session.rasterize,
    dispose: session.dispose,
  };
}
