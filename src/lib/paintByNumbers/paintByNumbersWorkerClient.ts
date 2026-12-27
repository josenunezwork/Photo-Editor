import workerUrl from './paintByNumbers.worker?worker&url';
import { buildPaintByNumbers } from './paintByNumbersVector';
import { PaintByNumbersCancelledError, type PaintByNumbersOptions, type PaintByNumbersResult, type PaintByNumbersSubjectGuide } from './paintByNumbersTypes';
import type { PaintByNumbersWorkerRequest, PaintByNumbersWorkerResponse } from './paintByNumbers.worker';

export interface PaintByNumbersSession {
  run(input: Readonly<{ photoKey: string; rgba: Uint8Array; width: number; height: number; guide: PaintByNumbersSubjectGuide | null; options: PaintByNumbersOptions; signal?: AbortSignal; onProgress?: (p: number) => void }>): Promise<PaintByNumbersResult>;
  dispose(): void;
}

export function createPaintByNumbersSession(): PaintByNumbersSession {
  let worker: Worker | null = null; let sentKey = ''; let nextId = 0; let activeReject: ((e: Error) => void) | null = null;
  const stop = () => { if (worker) { worker.terminate(); worker = null; } sentKey = ''; const r = activeReject; activeReject = null; r?.(new PaintByNumbersCancelledError()); };
  return {
    run({ photoKey, rgba, width, height, guide, options, signal, onProgress }) {
      if (signal?.aborted) return Promise.reject(new PaintByNumbersCancelledError());
      if (typeof Worker === 'undefined') return Promise.resolve(buildPaintByNumbers(rgba, width, height, options, guide, { ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}) }));
      if (activeReject) stop();
      const w = (worker ??= new Worker(workerUrl, { type: 'module', name: 'paint-by-numbers' }));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        activeReject = reject;
        const cleanup = () => { signal?.removeEventListener('abort', onAbort); activeReject = null; };
        const onAbort = () => { cleanup(); stop(); reject(new PaintByNumbersCancelledError()); };
        signal?.addEventListener('abort', onAbort, { once: true });
        w.onmessage = ({ data }: MessageEvent<PaintByNumbersWorkerResponse>) => {
          if (data.id !== id) return;
          if (data.kind === 'progress') { onProgress?.(data.progress); return; }
          cleanup(); if (data.kind === 'error') reject(new Error(data.message)); else resolve(data.result);
        };
        w.onerror = () => { cleanup(); stop(); reject(new Error('Paint by Numbers worker stopped unexpectedly.')); };
        const copy = sentKey !== photoKey ? new Uint8Array(rgba) : undefined;
        if (copy) sentKey = photoKey;
        w.postMessage({ id, photoKey, ...(copy ? { rgba: copy } : {}), width, height, guide, options } satisfies PaintByNumbersWorkerRequest, copy ? [copy.buffer] : []);
      });
    },
    dispose: stop,
  };
}
