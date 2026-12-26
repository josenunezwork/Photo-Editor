import workerUrl from './coloringPage.worker?worker&url';
import { buildColoringPage } from './coloringPageVector';
import { ColoringPageCancelledError, type ColoringPageOptions, type ColoringPageResult, type ColoringPageSubjectGuide } from './coloringPageTypes';
import type { ColoringPageWorkerRequest, ColoringPageWorkerResponse } from './coloringPage.worker';

export interface ColoringPageSession {
  run(input: Readonly<{ photoKey: string; rgba: Uint8Array; width: number; height: number; guide: ColoringPageSubjectGuide | null; options: ColoringPageOptions; signal?: AbortSignal; onProgress?: (p: number) => void }>): Promise<ColoringPageResult>;
  dispose(): void;
}

export function createColoringPageSession(): ColoringPageSession {
  let worker: Worker | null = null; let sentKey = ''; let nextId = 0; let activeReject: ((e: Error) => void) | null = null;
  const stop = () => { if (worker) { worker.terminate(); worker = null; } sentKey = ''; const r = activeReject; activeReject = null; r?.(new ColoringPageCancelledError()); };
  return {
    run({ photoKey, rgba, width, height, guide, options, signal, onProgress }) {
      if (signal?.aborted) return Promise.reject(new ColoringPageCancelledError());
      if (typeof Worker === 'undefined') return Promise.resolve(buildColoringPage(rgba, width, height, options, guide, { ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}) }));
      if (activeReject) stop();
      const w = (worker ??= new Worker(workerUrl, { type: 'module', name: 'coloring-page' }));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        activeReject = reject;
        const cleanup = () => { signal?.removeEventListener('abort', onAbort); activeReject = null; };
        const onAbort = () => { cleanup(); stop(); reject(new ColoringPageCancelledError()); };
        signal?.addEventListener('abort', onAbort, { once: true });
        w.onmessage = ({ data }: MessageEvent<ColoringPageWorkerResponse>) => {
          if (data.id !== id) return;
          if (data.kind === 'progress') { onProgress?.(data.progress); return; }
          cleanup(); if (data.kind === 'error') reject(new Error(data.message)); else resolve(data.result);
        };
        w.onerror = () => { cleanup(); stop(); reject(new Error('Coloring page worker stopped unexpectedly.')); };
        const copy = sentKey !== photoKey ? new Uint8Array(rgba) : undefined;
        if (copy) sentKey = photoKey;
        w.postMessage({ id, photoKey, ...(copy ? { rgba: copy } : {}), width, height, guide, options } satisfies ColoringPageWorkerRequest, copy ? [copy.buffer] : []);
      });
    },
    dispose: stop,
  };
}
