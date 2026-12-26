import type { AddedLightLamp } from '@/model/AddedLight';

import {
  analyzePhotoForLight,
  computeLampMasks,
  LightFieldCancelledError,
  type LightPhotoAnalysis,
} from './lightField';
import type { LightWorkerRequest, LightWorkerResponse } from './lightField.worker';

export interface LightFieldSession {
  /** Analyses the composite pixels off the main thread and keeps the pixels in the worker for full-res masks. */
  analyze(
    rgba: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    options?: Readonly<{
      signal?: AbortSignal;
      onProgress?: (progress: number) => void;
      /** Transfer `rgba.buffer` directly with zero copy when the caller exclusively owns it. */
      transfer?: boolean;
    }>,
  ): Promise<LightPhotoAnalysis>;
  /**
   * Generates full-resolution lamp masks off the main thread for settled 100% preview and Keep.
   * Cooperative cancellation aborts without terminating the worker so cached full-res pixels remain reusable.
   */
  renderFullMasks(
    lamps: readonly AddedLightLamp[],
    targetWidth: number,
    targetHeight: number,
    options?: Readonly<{
      signal?: AbortSignal;
      onProgress?: (progress: number) => void;
      terminateOnAbort?: boolean;
    }>,
  ): Promise<ReadonlyMap<string, Uint8Array>>;
  /** Terminates the worker and releases any retained pixel buffer immediately. */
  dispose(): void;
}

function canTransferWholeBuffer(view: Uint8Array | Uint8ClampedArray): boolean {
  if (typeof SharedArrayBuffer !== 'undefined' && view.buffer instanceof SharedArrayBuffer) return false;
  return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength;
}

/**
 * Owns one dedicated Web Worker for an open Add Light sheet. Keeping the full-resolution
 * composite inside the worker lets 24 MP analysis, settled preview refinement, and Keep mask
 * generation run off-thread with zero repeated copies.
 */
export function createLightFieldSession(): LightFieldSession {
  let worker: Worker | null = null;
  let nextJobId = 1;
  let fallbackCache: { rgba: Uint8ClampedArray; width: number; height: number; analysis: LightPhotoAnalysis } | null = null;

  const terminateWorker = () => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
  };

  const ensureWorker = (): Worker | null => {
    if (worker) return worker;
    if (typeof Worker === 'undefined') return null;
    try {
      worker = new Worker(new URL('./lightField.worker.ts', import.meta.url), { type: 'module' });
      return worker;
    } catch {
      return null;
    }
  };

  return {
    analyze(rgba, width, height, options) {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(new LightFieldCancelledError());

      const activeWorker = ensureWorker();
      if (!activeWorker) {
        return new Promise<LightPhotoAnalysis>((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            if (signal?.aborted) {
              reject(new LightFieldCancelledError());
              return;
            }
            try {
              const copy = new Uint8ClampedArray(rgba);
              const analysis = analyzePhotoForLight(copy, width, height, options);
              fallbackCache = { rgba: copy, width, height, analysis };
              resolve(analysis);
            } catch (error) {
              reject(error);
            }
          }, 0);
          signal?.addEventListener('abort', () => {
            globalThis.clearTimeout(timer);
            reject(new LightFieldCancelledError());
          }, { once: true });
        });
      }

      const jobId = nextJobId++;
      return new Promise<LightPhotoAnalysis>((resolve, reject) => {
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
          terminateWorker();
          reject(new LightFieldCancelledError());
        };
        const onMessage = (event: MessageEvent<LightWorkerResponse>) => {
          const data = event.data;
          if (!data || data.jobId !== jobId) return;
          if (data.type === 'progress') {
            options?.onProgress?.(data.progress);
            return;
          }
          if (!finish()) return;
          if (data.type === 'analyzed') resolve(data.analysis);
          else if (data.type === 'cancelled') reject(new LightFieldCancelledError());
          else reject(new Error(data.type === 'error' ? data.message : 'Unexpected worker reply.'));
        };
        const onError = (err: ErrorEvent) => {
          if (!finish()) return;
          terminateWorker();
          reject(new Error(err.message || 'Light worker failed.'));
        };

        activeWorker.addEventListener('message', onMessage);
        activeWorker.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });

        const rgbaBuffer: ArrayBuffer = options?.transfer && canTransferWholeBuffer(rgba)
          ? (rgba.buffer as ArrayBuffer)
          : new Uint8ClampedArray(rgba).buffer;
        const request: LightWorkerRequest = {
          type: 'analyze',
          jobId,
          width,
          height,
          rgbaBuffer,
        };
        activeWorker.postMessage(request, [rgbaBuffer]);
      });
    },

    renderFullMasks(lamps, targetWidth, targetHeight, options) {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(new LightFieldCancelledError());

      const activeWorker = worker;
      if (!activeWorker) {
        if (!fallbackCache) return Promise.reject(new Error('Light analysis is not ready.'));
        const cached = fallbackCache;
        return new Promise<ReadonlyMap<string, Uint8Array>>((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            if (signal?.aborted) {
              reject(new LightFieldCancelledError());
              return;
            }
            try {
              const { alpha8ByLampId } = computeLampMasks({
                analysis: cached.analysis,
                lamps,
                targetWidth,
                targetHeight,
                sourceRgba: cached.rgba,
                signal,
                onProgress: options?.onProgress,
              });
              resolve(alpha8ByLampId);
            } catch (error) {
              reject(error);
            }
          }, 0);
          signal?.addEventListener('abort', () => {
            globalThis.clearTimeout(timer);
            reject(new LightFieldCancelledError());
          }, { once: true });
        });
      }

      const jobId = nextJobId++;
      return new Promise<ReadonlyMap<string, Uint8Array>>((resolve, reject) => {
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
          if (options?.terminateOnAbort) {
            terminateWorker();
          } else {
            try {
              activeWorker.postMessage({ type: 'cancel', jobId } satisfies LightWorkerRequest);
            } catch {
              terminateWorker();
            }
          }
          reject(new LightFieldCancelledError());
        };
        const onMessage = (event: MessageEvent<LightWorkerResponse>) => {
          const data = event.data;
          if (!data || data.jobId !== jobId) return;
          if (data.type === 'progress') {
            options?.onProgress?.(data.progress);
            return;
          }
          if (!finish()) return;
          if (data.type === 'masks') {
            const map = new Map<string, Uint8Array>();
            for (const entry of data.masks) {
              map.set(entry.lampId, new Uint8Array(entry.alpha8Buffer));
            }
            resolve(map);
          } else if (data.type === 'cancelled') {
            reject(new LightFieldCancelledError());
          } else {
            reject(new Error(data.type === 'error' ? data.message : 'Unexpected worker reply.'));
          }
        };
        const onError = (err: ErrorEvent) => {
          if (!finish()) return;
          terminateWorker();
          reject(new Error(err.message || 'Light worker failed.'));
        };

        activeWorker.addEventListener('message', onMessage);
        activeWorker.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });

        const request: LightWorkerRequest = {
          type: 'render-masks',
          jobId,
          lamps,
          targetWidth,
          targetHeight,
        };
        activeWorker.postMessage(request);
      });
    },

    dispose() {
      terminateWorker();
      fallbackCache = null;
    },
  };
}
